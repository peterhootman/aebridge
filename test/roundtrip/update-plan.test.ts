// updatePlan, piece 1 (docs/dev-notes/phase3-update-plan.md): a real export through the ingest and the merge against a next, and the ops that come out. Every
// value an op carries is held to the merged document's expected export, every target to the Layer.id export A read, and every refusal empties the plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { matchPath } from '../../src/ae/typed-map.ts';
import { toBuildDoc } from '../../src/build/build-doc.ts';
import { expectedExport } from '../../src/build/expected.ts';
import { leafAt, updatePlan } from '../../src/build/update.ts';
import type { AeirProject, BezierPath, Comp, ExportDoc, ExportLayer, Keyframe, Layer, RawProperty, UpdateOp, UpdateOps } from '../../src/ir/types.ts';
import { ingestExport, merge } from '../../src/roundtrip/index.ts';
import { compileAe, walkTracks } from '../../src/shared/compile.ts';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';
import { recordsOf } from './mutate.ts';

const NEW = '01JBUPDATE0000000000000000';
const entry = (name: string): CorpusEntry => readEntry(path.join(CORPUS_DIR, `${name}.json.gz`));
const layers = (doc: AeirProject): Layer[] => doc.comps.flatMap((c) => c.layers);
const exported = (x: ExportDoc, id: string): ExportLayer => x.comps.flatMap((c) => c.layers).find((l) => l.identity.token === `aeb:${id}`) as ExportLayer;
const leaf = (x: ExportDoc, id: string, mn: string): RawProperty => leafAt(exported(x, id).props, ['ADBE Transform Group', mn]) as RawProperty;

interface Planned {
  plan: UpdateOps;
  merged: AeirProject;
  exportA: ExportDoc;
  expected: ExportDoc;
}

/** Export A edited by a human, a next edited by Claude, the merge between them, and the plan from the base snapshot. */
function planFor(e: CorpusEntry, human: (x: ExportDoc) => void, claude: (d: AeirProject) => void, alter: (merged: AeirProject) => void = () => {}): Planned {
  const exportA = structuredClone(e.export);
  human(exportA);
  const read = ingestExport(e.snapshot.doc, e.expected, exportA, e.gradients, { records: recordsOf(e.export) });
  const next = structuredClone(e.snapshot.doc);
  claude(next);
  const merged = merge(e.snapshot.doc, read.doc, next).doc;
  alter(merged);
  const human_ = new Set(merged.merge?.humanLayers ?? []);
  const typed = structuredClone(merged);
  for (const c of typed.comps) c.layers = c.layers.filter((l) => !human_.has(l.id));
  const build = toBuildDoc(compileAe(typed, { kindOf: trackInfoOf }), { buildId: NEW, allowExpressions: true });
  const expected = expectedExport(build, { aeTarget: merged.meta.aeTarget ?? '26.5', os: 'mac' });
  return { plan: updatePlan(e.snapshot, merged, { build, expected, newBuildId: NEW, exportA }), merged, exportA, expected };
}

const E = entry('motion-example-80');
const STATIC = layers(E.snapshot.doc).find((l) => 'k' in l.opacity && (l.opacity as { k: number }).k === 100 && !('keys' in l.transform.rotation)) as Layer;
const KEYED = layers(E.snapshot.doc).find((l) => 'keys' in l.transform.rotation) as Layer;
const RECORDS = recordsOf(E.export);
const RECORDS_OF = (e: CorpusEntry): ReturnType<typeof recordsOf> => recordsOf(e.export);
const kinds = (p: UpdateOps): string[] => p.ops.map((o) => o.op);
const errors = (p: UpdateOps): string[] => p.report.filter((r) => r.level === 'error').map((r) => `${r.code} ${r.at ?? ''}`);
const opAt = (p: UpdateOps, at: string): Extract<UpdateOp, { at: string }> => p.ops.find((o) => 'at' in o && o.at === at) as Extract<UpdateOp, { at: string }>;

test('piece 1: an untouched export and a next that changed nothing plans setBuildId alone', () => {
  const { plan } = planFor(E, () => {}, () => {});
  assert.deepEqual(errors(plan), []);
  assert.deepEqual(plan.ops, [{ op: 'setBuildId', value: NEW }]);
  assert.equal(plan.buildId, E.snapshot.buildId);
});

test('piece 1: next\'s static over an untouched static is setStatic, in AE units, on the Layer.id export A read, with what export A read there', () => {
  const { plan, exportA, expected } = planFor(E, () => {}, (d) => void ((layers(d).find((l) => l.id === STATIC.id) as Layer).opacity = { k: 50 }));
  assert.deepEqual(errors(plan), []);
  assert.deepEqual(kinds(plan), ['setStatic', 'setBuildId']);
  const op = opAt(plan, `${STATIC.id}/opacity`) as Extract<UpdateOp, { op: 'setStatic' }>;
  assert.equal(op.target.layer, RECORDS.layers[STATIC.id]);
  assert.equal(op.target.token, `aeb:${STATIC.id}`);
  assert.deepEqual(op.path, ['ADBE Transform Group', 'ADBE Opacity']);
  assert.deepEqual(op.value, leaf(expected, STATIC.id, 'ADBE Opacity').value);
  assert.equal(op.value, 50);
  assert.deepEqual(op.was, { value: leaf(exportA, STATIC.id, 'ADBE Opacity').value });
});

test('piece 1: next re-keying a track is setKeys KEYS_REPLACED, the whole track as the expected export holds it, times in comp seconds', () => {
  const { plan, expected } = planFor(E, () => {}, (d) => {
    const track = (layers(d).find((l) => l.id === KEYED.id) as Layer).transform.rotation as unknown as { keys: Keyframe<number>[] };
    (track.keys[1] as Keyframe<number>).v = 10;
  });
  assert.deepEqual(errors(plan), []);
  const op = opAt(plan, `${KEYED.id}/transform/rotation`) as Extract<UpdateOp, { op: 'setKeys' }>;
  assert.equal(op.op, 'setKeys');
  assert.equal(op.code, 'KEYS_REPLACED');
  assert.deepEqual(op.keys, leaf(expected, KEYED.id, 'ADBE Rotate Z').keys);
  assert.equal(op.keys[1]?.v, 10);
  assert.equal(op.keys[1]?.t, (KEYED.transform.rotation as unknown as { keys: Keyframe<number>[] }).keys[1]!.t / E.snapshot.doc.comps[0]!.fps, 'comp seconds');
  assert.ok(op.keys.every((k) => k.ae !== undefined), 'every ease restated');
  assert.deepEqual(plan.report.filter((r) => r.code === 'KEYS_REPLACED').map((r) => r.at), [`${KEYED.id}/transform/rotation`]);
});

test('piece 1: next taking a keyed track to a static, AE untouched, is clearKeys with the static', () => {
  const { plan } = planFor(E, () => {}, (d) => void ((layers(d).find((l) => l.id === KEYED.id) as Layer).transform.rotation = { k: 5 }));
  assert.deepEqual(errors(plan), []);
  const op = opAt(plan, `${KEYED.id}/transform/rotation`) as Extract<UpdateOp, { op: 'clearKeys' }>;
  assert.deepEqual([op.op, op.value], ['clearKeys', 5]);
  assert.ok(Array.isArray(op.was?.keys), 'export A read keys there');
});

test('piece 1: next keying a static, AE untouched, is setKeys', () => {
  const { plan } = planFor(E, () => {}, (d) => void ((layers(d).find((l) => l.id === STATIC.id) as Layer).opacity = { keys: [{ t: 0, v: 0 }, { t: 15, v: 100 }] } as Layer['opacity']));
  assert.deepEqual(errors(plan), []);
  const op = opAt(plan, `${STATIC.id}/opacity`) as Extract<UpdateOp, { op: 'setKeys' }>;
  assert.deepEqual([op.op, op.code, op.keys.map((k) => [k.t, k.v])], ['setKeys', 'KEYS_REPLACED', [[0, 0], [0.5, 100]]]);
});

test('piece 1: a static both sides changed is next\'s by 11.3, setStatic, and `was` holds the human\'s value it writes over', () => {
  const { plan } = planFor(E, (x) => void (leaf(x, STATIC.id, 'ADBE Opacity').value = 70), (d) => void ((layers(d).find((l) => l.id === STATIC.id) as Layer).opacity = { k: 50 }));
  assert.deepEqual(errors(plan), []);
  const op = opAt(plan, `${STATIC.id}/opacity`) as Extract<UpdateOp, { op: 'setStatic' }>;
  assert.deepEqual([op.op, op.value, op.was], ['setStatic', 50, { value: 70 }]);
});

test('piece 1: a human\'s key nudge beside a key next added merges per key, setKeys KEYS_MERGED, the human\'s value kept', () => {
  const { plan, merged } = planFor(
    E,
    (x) => void ((leaf(x, KEYED.id, 'ADBE Rotate Z').keys as Keyframe<number>[])[0]!.v = -12),
    (d) => {
      const track = (layers(d).find((l) => l.id === KEYED.id) as Layer).transform.rotation as unknown as { keys: Keyframe<number>[] };
      track.keys.push({ ...structuredClone(track.keys[track.keys.length - 1] as Keyframe<number>), t: 48, v: 20 });
    },
  );
  assert.equal(merged.merge?.changed[`${KEYED.id}/transform/rotation`]?.result, 'perKey');
  assert.deepEqual(errors(plan), []);
  const op = opAt(plan, `${KEYED.id}/transform/rotation`) as Extract<UpdateOp, { op: 'setKeys' }>;
  assert.equal(op.code, 'KEYS_MERGED');
  assert.deepEqual(op.keys.map((k) => k.v), [-12, 0, 20]);
});

test('piece 1: a static the human alone changed writes nothing (P3-11)', () => {
  const { plan, merged } = planFor(E, (x) => void (leaf(x, STATIC.id, 'ADBE Opacity').value = 70), () => {});
  assert.equal(merged.merge?.changed[`${STATIC.id}/opacity`]?.result, 'ae');
  assert.deepEqual(plan.ops, [{ op: 'setBuildId', value: NEW }]);
});

test('a plan refuses whole, ops empty, on a merge of another build and on no Layer.id; a comp setting never reaches it', () => {
  const opacity = (d: AeirProject): void => void ((layers(d).find((l) => l.id === STATIC.id) as Layer).opacity = { k: 50 });
  const other = planFor(E, () => {}, opacity, (m) => void ((m.merge as { base: string }).base = 'ANOTHER'));
  assert.deepEqual([other.plan.ops, errors(other.plan)], [[], ['BUILD_ID_MISMATCH ']]);
  const noIds = planFor(E, () => {}, opacity, (m) => void delete (m.meta.source as { ids?: unknown }).ids);
  assert.deepEqual([noIds.plan.ops, errors(noIds.plan)], [[], [`UPDATE_TARGET_MISSING ${STATIC.id}/opacity`]]);
  // the merge gives every comp setting to AE with UPDATE_NO_OP, since no op writes one (P3-15)
  const comp = planFor(E, () => {}, (d) => void (d.comps[0]!.durationFrames += 30));
  assert.equal(comp.merged.merge?.changed[`${E.snapshot.doc.comps[0]!.id}/durationFrames`]?.result, 'base');
  assert.deepEqual(comp.plan.ops, [{ op: 'setBuildId', value: NEW }]);
});

// ---------------------------------------------------------------------------- piece 2: layer fields, removal, markers

const layerOf = (d: AeirProject, id: string): Layer => layers(d).find((l) => l.id === id) as Layer;
const onLayer = (p: UpdateOps, id: string): UpdateOp[] => p.ops.filter((o) => 'target' in o && o.target.token === `aeb:${id}`);
const HERO = 'fig:12:50', CTRL = 'cl:2B1D8JT4MJWXM6PTVW57JQZ08C', ITEM = 'fig:12:34';

test('piece 2: next\'s label is relabel, with the label export A read', () => {
  const was = layerOf(E.snapshot.doc, STATIC.id).ae.label;
  const to = was === 5 ? 6 : 5;
  const { plan, exportA } = planFor(E, () => {}, (d) => void (layerOf(d, STATIC.id).ae.label = to));
  assert.deepEqual(errors(plan), []);
  assert.deepEqual(plan.ops, [
    { op: 'relabel', target: { layer: RECORDS.layers[STATIC.id], token: `aeb:${STATIC.id}`, name: STATIC.name }, at: `${STATIC.id}/ae/label`, value: to, was: { value: exported(exportA, STATIC.id).flags.label } },
    { op: 'setBuildId', value: NEW },
  ]);
});

test('piece 2: a layer next no longer holds is relabeled Red, switched off and marked, in that order, and never removed (P3-14)', () => {
  const { plan } = planFor(E, () => {}, (d) => void (d.comps[0]!.layers = d.comps[0]!.layers.filter((l) => l.id !== HERO)));
  assert.deepEqual(errors(plan), []);
  const ops = onLayer(plan, HERO);
  assert.deepEqual(ops.map((o) => o.op), ['relabel', 'disableLayer', 'marker']);
  assert.equal((ops[0] as Extract<UpdateOp, { op: 'relabel' }>).value, 1, 'Red');
  assert.deepEqual((ops[1] as Extract<UpdateOp, { op: 'disableLayer' }>).was, { value: true });
  assert.match((ops[2] as Extract<UpdateOp, { op: 'marker' }>).value.comment, /^needs-human: removed in Figma/);
  assert.ok(!plan.ops.some((o) => o.op === 'addLayer'), 'and nothing is added for it');
});

test('piece 2: next\'s parent is setParent, to a layer export A read or to none, with the reference export A held', () => {
  const { plan, exportA } = planFor(E, () => {}, (d) => {
    layerOf(d, HERO).parent = STATIC.id;
    delete layerOf(d, ITEM).parent;
  });
  assert.deepEqual(errors(plan), []);
  const to = onLayer(plan, HERO).find((o) => o.op === 'setParent') as Extract<UpdateOp, { op: 'setParent' }>;
  assert.deepEqual([to.value, to.was], [{ layer: RECORDS.layers[STATIC.id] }, { value: exported(exportA, HERO).flags.parent }]);
  const off = onLayer(plan, ITEM).find((o) => o.op === 'setParent') as Extract<UpdateOp, { op: 'setParent' }>;
  assert.deepEqual([off.value, off.was], [null, { value: exported(exportA, ITEM).flags.parent }]);
  assert.equal(off.was?.value, `aeb:${CTRL}`);
});

test('piece 2: next sliding a layer is one setTiming of the fields it changed, in comp seconds, first on its layer, and its keys follow with no op', () => {
  const slide = (d: AeirProject, keysToo: boolean): void => {
    const l = layerOf(d, KEYED.id);
    l.startTime = 6;
    l.inPoint = 6;
    l.opacity = { k: 40 };
    if (keysToo) walkTracks(l, (track) => void (track.keys = track.keys.map((k) => ({ ...k, t: k.t + 6 }))));
  };
  const { plan } = planFor(E, () => {}, (d) => slide(d, true));
  assert.deepEqual(errors(plan), []);
  const ops = onLayer(plan, KEYED.id);
  assert.deepEqual(ops.map((o) => o.op), ['setTiming', 'setStatic'], 'timing first, and no setKeys: the keys stand in the layer\'s own time');
  const timing = ops[0] as Extract<UpdateOp, { op: 'setTiming' }>;
  // in and out read in the layer's own time, as AE moves them with its start: the in point slid with it, the out point next held at frame 60 did not
  assert.deepEqual(timing.value, { startTime: 0.2, outPoint: 2 });
  assert.deepEqual(timing.was, { value: { startTime: 0, outPoint: 2 } });
  assert.equal(timing.at, KEYED.id);
  // keys next left where they stood in the comp moved in the layer's own time: they are rewritten after the timing, at comp seconds of the new place
  const held = planFor(E, () => {}, (d) => slide(d, false));
  assert.deepEqual(errors(held.plan), []);
  const after = onLayer(held.plan, KEYED.id).map((o) => o.op);
  assert.equal(after[0], 'setTiming');
  assert.ok(after.slice(1).includes('setKeys'), after.join());
});

test('piece 2: a marker next added, and a conflict\'s, are added by difference with export A; one export A holds is not added again', () => {
  const { plan } = planFor(
    E,
    (x) => void (leaf(x, STATIC.id, 'ADBE Opacity').value = 70),
    (d) => {
      layerOf(d, STATIC.id).opacity = { k: 50 };
      layerOf(d, KEYED.id).markers.push({ t: 15, comment: 'beat' });
      d.comps[0]!.markers.push({ t: 30, comment: 'section two' });
    },
  );
  assert.deepEqual(errors(plan), []);
  const marks = plan.ops.filter((o) => o.op === 'marker') as Extract<UpdateOp, { op: 'marker' }>[];
  // the conflict's marker stands at the layer's in point, frame 0, which the `aeb` marker holds, so the build moves it a frame on, as it does every cue there
  assert.deepEqual(marks.map((m) => [m.target.token, m.value.comment, m.value.t]).sort(), [[`aeb:${KEYED.id}`, 'beat', 0.5], [`aeb:${STATIC.id}`, `aeb conflict: ${STATIC.id}/opacity`, 1 / 30]].sort());
  const comp = plan.ops.filter((o) => o.op === 'compMarker') as Extract<UpdateOp, { op: 'compMarker' }>[];
  assert.deepEqual(comp.map((m) => [m.comp.token, m.value.comment, m.value.t]), [[`aeb:${E.snapshot.doc.comps[0]!.id}`, 'section two', 1]], 'the comp\'s own intro marker stands in AE already');
  assert.deepEqual(plan.ops.slice(-2).map((o) => o.op), ['compMarker', 'setBuildId']);
});

test('piece 2: on a layer the importer locked the target says so, for the run to unlock around timing and parent (P3-26)', () => {
  const bg = layers(E.snapshot.doc).find((l) => l.ae.locked) as Layer;
  const { plan } = planFor(E, () => {}, (d) => void (layerOf(d, bg.id).inPoint = 3));
  assert.deepEqual(errors(plan), []);
  const timing = onLayer(plan, bg.id)[0] as Extract<UpdateOp, { op: 'setTiming' }>;
  assert.deepEqual([timing.op, timing.target.locked], ['setTiming', true]);
});

// ---------------------------------------------------------------------------- piece 2: new layers, text, the refusals before any write

/** A copy of a layer of the document under another id, every id inside it moved with it. */
const copyAs = (layer: Layer, id: string, name: string): Layer => ({ ...(JSON.parse(JSON.stringify(layer).split(layer.id).join(id)) as Layer), name });

test('piece 2: a layer new in next is addLayer, before any op on a layer that stands, below what it follows, with the paths and the ids it names', () => {
  const { plan } = planFor(E, () => {}, (d) => {
    const home = d.comps[0]!;
    const at = home.layers.findIndex((l) => l.id === STATIC.id);
    const one = { ...copyAs(layerOf(d, STATIC.id), 'fig:12:98', 'New one'), parent: CTRL };
    const two = copyAs(layerOf(d, STATIC.id), 'fig:12:99', 'New two');
    home.layers.splice(at + 1, 0, one, two);
    layerOf(d, STATIC.id).opacity = { k: 50 };
  });
  assert.deepEqual(errors(plan), []);
  const adds = plan.ops.filter((o) => o.op === 'addLayer') as Extract<UpdateOp, { op: 'addLayer' }>[];
  assert.deepEqual(plan.ops.slice(0, 2), adds, 'new layers first');
  assert.deepEqual(adds.map((a) => [a.at, a.value.id, a.after]), [
    ['fig:12:98', 'fig:12:98', { layer: RECORDS.layers[STATIC.id] }],
    ['fig:12:99', 'fig:12:99', { added: 'aeb:fig:12:98' }],
  ]);
  assert.deepEqual(adds[0]?.comp, { token: `aeb:${E.snapshot.doc.comps[0]!.id}`, name: E.snapshot.doc.comps[0]!.name });
  assert.deepEqual(adds[0]?.refs, { [CTRL]: RECORDS.layers[CTRL] });
  assert.equal(adds[0]?.value.parent, CTRL);
  const named = JSON.stringify(adds[0]?.value).match(/"ref":"[^"]+"/g) ?? [];
  assert.ok(named.length > 0 && named.every((r) => Object.hasOwn(adds[0]!.defs, JSON.parse(`{${r}}`).ref as string)), 'every path it names travels with it');
  assert.equal(opAt(plan, `${STATIC.id}/opacity`).op, 'setStatic');
});

const TEXT = 'fig:12:12';
const textLeaf = (x: ExportDoc): RawProperty => leafAt(exported(x, TEXT).props, ['ADBE Text Properties', 'ADBE Text Document']) as RawProperty;
const words = (d: AeirProject, text: string): void => void ((layerOf(d, TEXT) as unknown as { doc: { k: { text: string } } }).doc.k.text = text);
const setText = (p: UpdateOps): Extract<UpdateOp, { op: 'setText' }> => opAt(p, `${TEXT}/doc`) as Extract<UpdateOp, { op: 'setText' }>;

test('piece 2: next\'s words on a text nobody touched in AE are setText of the text alone, with the placement the run solves again (10.13)', () => {
  const { plan } = planFor(E, () => {}, (d) => words(d, 'Home page'));
  assert.deepEqual(errors(plan), []);
  const op = setText(plan);
  assert.deepEqual([op.op, op.path, op.members], ['setText', ['ADBE Text Properties', 'ADBE Text Document'], { text: 'Home page' }]);
  assert.deepEqual(op.place, (layerOf(E.snapshot.doc, TEXT) as unknown as { place: unknown }).place);
  assert.equal((op.was?.value as { text: string }).text, 'Home');
});

test('piece 2: the human\'s size beside next\'s words writes the words alone, which is what P3-73 merged', () => {
  const { plan } = planFor(E, (x) => void ((textLeaf(x).value as { size: number }).size = 30), (d) => words(d, 'Home page'));
  assert.deepEqual(errors(plan), []);
  assert.deepEqual(setText(plan).members, { text: 'Home page' });
});

test('piece 2: a member a notHeld row keeps for the human is never written, unless next won a conflict over it (P3-52)', () => {
  const autoLeading = (x: ExportDoc): void => void ((textLeaf(x).value as { ae: { autoLeading: boolean } }).ae.autoLeading = true);
  const leading = (m: AeirProject): void => void ((layerOf(m, TEXT) as unknown as { doc: { k: { leading: number } } }).doc.k.leading = 40);
  const locked = planFor(E, autoLeading, (d) => words(d, 'Home page'), leading);
  assert.deepEqual(errors(locked.plan), []);
  assert.ok(locked.merged.meta.source.kind === 'ae' && (locked.merged.meta.source.notHeld ?? []).some((r) => r.id === TEXT && r.pointer === '/doc'), 'the ingest read the human\'s Auto Leading as a row');
  assert.deepEqual(setText(locked.plan).members, { text: 'Home page' }, 'leading stays the human\'s Auto Leading');
  const free = planFor(E, () => {}, (d) => words(d, 'Home page'), leading);
  assert.deepEqual(setText(free.plan).members, { text: 'Home page', leading: 40 }, 'the control: with no row the same leading is written');
});

const SPINNER = 'fig:12:60';
const remap = (d: AeirProject): { keys: Keyframe<number>[] } => (layerOf(d, SPINNER) as unknown as { timeRemap: { keys: Keyframe<number>[] } }).timeRemap;

test('piece 2: a remap value outside the nested comp refuses the update before any write (p50)', () => {
  const later = (d: AeirProject): void => void (remap(d).keys[remap(d).keys.length - 1]!.v = 45);
  const fits = planFor(E, () => {}, later);
  assert.deepEqual(errors(fits.plan), [], 'the control: 1.5 s inside the 3 s of the nested comp');
  assert.equal(opAt(fits.plan, `${SPINNER}/timeRemap`).op, 'setKeys');
  const nested = (layerOf(E.snapshot.doc, SPINNER) as unknown as { comp: string }).comp;
  const short = planFor(E, () => {}, later, (m) => void ((m.comps.find((c) => c.id === nested) as Comp).durationFrames = 30));
  assert.deepEqual([short.plan.ops, errors(short.plan)], [[], [`UPDATE_REMAP_OUT_OF_RANGE ${SPINNER}/timeRemap`]]);
});

test('piece 2: a path key of 0, 1 or 2 vertices after a key of another count refuses the update, since AE rewrites the key before it (p51)', () => {
  const at = '/contents/0/items/0/path';
  const keyed = (d: AeirProject): void => {
    const item = (layerOf(d, STATIC.id) as unknown as { contents: { items: { path: { k?: BezierPath; keys?: Keyframe<BezierPath>[] } }[] }[] }).contents[0]!.items[0]!;
    const p = item.path.k as BezierPath;
    item.path = { keys: [{ t: 0, v: p }, { t: 15, v: structuredClone(p) }] };
  };
  const whole = planFor(E, () => {}, keyed);
  assert.deepEqual(errors(whole.plan), [], 'the control: two keys of one count');
  assert.equal(opAt(whole.plan, `${STATIC.id}${at}`).op, 'setKeys');
  const two = planFor(E, () => {}, keyed, (m) => {
    const track = (layerOf(m, STATIC.id) as unknown as { contents: { items: { path: { keys: Keyframe<BezierPath>[] } }[] }[] }).contents[0]!.items[0]!.path;
    const v = track.keys[1]!.v;
    track.keys[1]!.v = { closed: v.closed, v: v.v.slice(0, 2), i: v.i.slice(0, 2), o: v.o.slice(0, 2) };
  });
  assert.deepEqual([two.plan.ops, errors(two.plan)], [[], [`UPDATE_PATH_KEY_REWRITTEN ${STATIC.id}${at}`]]);
});

test('piece 2: a value next takes back to AE\'s default, which a build leaves out, is written as that default (P3-29\'s reading)', () => {
  const blend = (to: string | undefined) => (d: AeirProject): void => {
    const group = (layerOf(d, STATIC.id) as unknown as { contents: { blend?: string }[] }).contents[0]!;
    if (to === undefined) delete group.blend;
    else group.blend = to;
  };
  const at = `${STATIC.id}/contents/0/blend`;
  const set = planFor(E, () => {}, blend('MULTIPLY'));
  assert.deepEqual(errors(set.plan), []);
  const multiply = opAt(set.plan, at) as Extract<UpdateOp, { op: 'setStatic' }>;
  assert.deepEqual([multiply.op, multiply.path], ['setStatic', ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vector Blend Mode']]);
  const back = planFor(E, () => {}, blend('MULTIPLY'), blend(undefined));
  assert.deepEqual(errors(back.plan), []);
  const normal = opAt(back.plan, at) as Extract<UpdateOp, { op: 'setStatic' }>;
  assert.equal(normal.op, 'setStatic');
  assert.notDeepEqual(normal.value, multiply.value);
  assert.equal(normal.value, 1, 'NORMAL, the matchName table\'s default');
});

// ---------------------------------------------------------------------------- every corpus entry

/** The plan's control (P3-6 for the update): an export nobody touched, merged against a next that changed nothing, plans setBuildId alone on every corpus entry. */
const CORPUS = readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.json.gz')).map((f) => f.replace(/\.json\.gz$/, ''));

test('the plan\'s control: every corpus entry, untouched on both sides, plans setBuildId alone (a marker an export writes to 14 decimals is no new marker)', () => {
  assert.ok(CORPUS.length >= 11, CORPUS.join());
  for (const name of CORPUS) {
    const { plan } = planFor(entry(name), () => {}, () => {});
    assert.deepEqual([name, errors(plan), plan.ops], [name, [], [{ op: 'setBuildId', value: NEW }]]);
  }
});

/** Next changing one kind of field on every layer of every entry plans with no refusal, an op on each layer it changed, and each op's value the build's. */
const KINDS: [string, (l: Layer) => boolean][] = [
  ['opacity', (l) => {
    if (!('k' in l.opacity)) return false;
    l.opacity = { k: (l.opacity as { k: number }).k === 50 ? 60 : 50 };
    return true;
  }],
  ['label', (l) => {
    l.ae.label = l.ae.label === 5 ? 6 : 5;
    return true;
  }],
  ['text', (l) => {
    const doc = (l as unknown as { doc?: { k?: { text: string } } }).doc;
    if (l.kind !== 'text' || doc?.k === undefined) return false;
    doc.k.text = `${doc.k.text} x`;
    return true;
  }],
];

for (const [kind, edit] of KINDS) {
  test(`every corpus entry, next changing ${kind} on every layer: no refusal, one op a layer it changed, and the build's value`, () => {
    for (const name of CORPUS) {
      const e = entry(name);
      const changed = new Set<string>();
      const { plan, expected } = planFor(e, () => {}, (d) => {
        for (const l of layers(d)) if (edit(l)) changed.add(l.id);
      });
      assert.deepEqual([name, errors(plan)], [name, []]);
      const ops = plan.ops.filter((o): o is Extract<UpdateOp, { target: unknown }> => 'target' in o);
      // a layer a human locked keeps AE's (P3-26), and a layer AE does not hold has nothing to write to
      const written = new Set(ops.map((o) => o.target.token.slice(4)));
      for (const id of changed) if (RECORDS_OF(e).layers[id] !== undefined && !layerOf(e.snapshot.doc, id).ae.locked) assert.ok(written.has(id), `${name} ${kind}: ${id} has no op`);
      for (const op of ops) {
        if (op.op === 'setStatic') assert.deepEqual(op.value, leafAt(exported(expected, op.target.token.slice(4)).props, matchPath(layerOf(e.snapshot.doc, op.target.token.slice(4)), op.at.slice(op.at.indexOf('/'))))?.value, `${name} ${op.at}`);
      }
    }
  });
}
