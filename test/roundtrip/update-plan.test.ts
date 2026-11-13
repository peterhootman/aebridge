// updatePlan, piece 1 (docs/dev-notes/phase3-update-plan.md): a real export through the ingest and the merge against a next, and the ops that come out. Every
// value an op carries is held to the merged document's expected export, every target to the Layer.id export A read, and every refusal empties the plan.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { toBuildDoc } from '../../src/build/build-doc.ts';
import { expectedExport } from '../../src/build/expected.ts';
import { leafAt, updatePlan } from '../../src/build/update.ts';
import type { AeirProject, ExportDoc, ExportLayer, Keyframe, Layer, RawProperty, UpdateOp, UpdateOps } from '../../src/ir/types.ts';
import { ingestExport, merge } from '../../src/roundtrip/index.ts';
import { compileAe } from '../../src/shared/compile.ts';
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
  const expected = expectedExport(toBuildDoc(compileAe(typed, { kindOf: trackInfoOf }), { buildId: NEW, allowExpressions: true }), { aeTarget: merged.meta.aeTarget ?? '26.5', os: 'mac' });
  return { plan: updatePlan(e.snapshot, merged, { expected, newBuildId: NEW, exportA }), merged, exportA, expected };
}

const E = entry('motion-example-80');
const STATIC = layers(E.snapshot.doc).find((l) => 'k' in l.opacity && (l.opacity as { k: number }).k === 100 && !('keys' in l.transform.rotation)) as Layer;
const KEYED = layers(E.snapshot.doc).find((l) => 'keys' in l.transform.rotation) as Layer;
const RECORDS = recordsOf(E.export);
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

test('piece 1: a plan refuses whole, ops empty, on a merge of another build, on no Layer.id, and on what this piece does not plan yet', () => {
  const other = planFor(E, () => {}, (d) => void ((layers(d).find((l) => l.id === STATIC.id) as Layer).opacity = { k: 50 }), (m) => void ((m.merge as { base: string }).base = 'ANOTHER'));
  assert.deepEqual([other.plan.ops, errors(other.plan)], [[], ['BUILD_ID_MISMATCH ']]);
  const noIds = planFor(E, () => {}, (d) => void ((layers(d).find((l) => l.id === STATIC.id) as Layer).opacity = { k: 50 }), (m) => void delete (m.meta.source as { ids?: unknown }).ids);
  assert.deepEqual([noIds.plan.ops, errors(noIds.plan)], [[], [`UPDATE_TARGET_MISSING ${STATIC.id}/opacity`]]);
  const later = planFor(E, () => {}, (d) => {
    const l = layers(d).find((x) => x.id === STATIC.id) as Layer;
    l.opacity = { k: 50 };
    l.ae.label = l.ae.label === 5 ? 6 : 5;
  });
  assert.equal(later.merged.merge?.changed[`${STATIC.id}/ae/label`]?.result, 'next');
  assert.deepEqual(later.plan.ops, [], 'the opacity it could write waits for the label');
  assert.deepEqual(errors(later.plan), [`UPDATE_UNSUPPORTED ${STATIC.id}/ae/label`]);
  // a comp setting never reaches the plan: the merge gives it to AE with UPDATE_NO_OP, since no op writes one (P3-15)
  const comp = planFor(E, () => {}, (d) => void (d.comps[0]!.durationFrames += 30));
  assert.deepEqual(comp.plan.ops, [{ op: 'setBuildId', value: NEW }]);
  assert.equal(comp.merged.merge?.changed[`${E.snapshot.doc.comps[0]!.id}/durationFrames`]?.result, 'base');
});
