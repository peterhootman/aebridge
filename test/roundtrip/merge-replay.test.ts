// The merge on real exports (P3-6, section 4 of docs/dev-notes/phase3-contracts.md). The control: an untouched export with next equal to the ancestor
// gives an empty changed and the ancestor's body, and a next that re-times one key names exactly that key. The replay: the project a script edited on
// real After Effects (test/fixtures/export-corpus/edited), with a next that re-times one track and moves one static.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { lookup } from '../../src/ae/matchnames.ts';
import { fromMatchPath, plainPointer, TypedMapError } from '../../src/ae/typed-map.ts';
import type { AeirProject, IdMap, Keyframe, Layer, MergeChange } from '../../src/ir/types.ts';
import { validate } from '../../src/ir/index.ts';
import { merge, readExport, type MergeResult } from '../../src/roundtrip/index.ts';
import { walkTracks } from '../../src/shared/compile.ts';
import { corpus, CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';

const body = (doc: AeirProject): Omit<AeirProject, 'meta' | 'report' | 'merge'> => {
  const { meta: _meta, report: _report, merge: _merge, ...rest } = doc;
  return rest;
};
const ae = (e: CorpusEntry): AeirProject => readExport(e.snapshot.doc, e.expected, e.export, e.gradients).doc;
const layers = (doc: AeirProject): Layer[] => doc.comps.flatMap((c) => c.layers);
const layerOf = (doc: AeirProject, id: string): Layer => layers(doc).find((l) => l.id === id) as Layer;
const compOf = (doc: AeirProject, id: string): string => doc.comps.find((c) => c.layers.some((l) => l.id === id))?.id as string;
const changed = (m: MergeResult): Record<string, MergeChange> => m.doc.merge?.changed as Record<string, MergeChange>;

/** The first keyed track that is not baked, with a free frame to move its second key to. */
function trackToRetime(doc: AeirProject): { layer: Layer; pointer: string; keys: Keyframe<unknown>[] } | null {
  for (const layer of layers(doc)) {
    let hit: { layer: Layer; pointer: string; keys: Keyframe<unknown>[] } | null = null;
    walkTracks(layer, (track, pointer) => {
      const k = track.keys;
      if (hit === null && !('baked' in track) && k.length >= 2 && (k[1] as Keyframe<unknown>).t - (k[0] as Keyframe<unknown>).t >= 4 && (k[1] as Keyframe<unknown>).ae?.roving !== true) hit = { layer, pointer, keys: k };
    });
    if (hit !== null) return hit;
  }
  return null;
}

for (const e of corpus()) {
  test(`control ${e.name}: untouched, with next equal to the ancestor, nothing changed and the body is the ancestor's`, () => {
    const m = merge(e.snapshot.doc, ae(e), structuredClone(e.snapshot.doc));
    assert.deepEqual(changed(m), {});
    assert.deepEqual(m.doc.merge?.humanLayers, []);
    assert.deepEqual(m.doc.merge?.deletedLayers, []);
    assert.deepEqual(m.doc.merge?.removedLayers, []);
    assert.deepEqual(m.items.filter((i) => !['MERGE_SUMMARY', 'EXPRESSION_KEPT'].includes(i.code)), []);
    assert.deepEqual(body(m.doc), body(e.snapshot.doc));
  });

  test(`control ${e.name}: a next that re-times one key names exactly that key`, (t) => {
    const next = structuredClone(e.snapshot.doc);
    const hit = trackToRetime(next);
    if (hit === null) {
      t.skip('this build holds no plain keyed track');
      return;
    }
    (hit.keys[1] as Keyframe<unknown>).t -= 2;
    const m = merge(e.snapshot.doc, ae(e), next);
    const at = `${hit.layer.id}${hit.pointer}`;
    assert.deepEqual(Object.keys(changed(m)), [at]);
    assert.equal(changed(m)[at]?.result, 'next');
    assert.equal(changed(m)[at]?.ae, false);
    assert.deepEqual(changed(m)[at]?.keys, [1]);
    assert.ok((changed(m)[at]?.path as string[]).length > 0, 'and where AE holds it');
    assert.deepEqual(m.items.filter((i) => i.level !== 'info'), []);
  });
}

const edited = readEntry(path.join(CORPUS_DIR, 'edited', 'live-section7.json.gz'));
const HERO = 'fig:12:50', CLOSE = 'fig:12:21', MENU = 'fig:12:20', FAB = 'fig:12:40', BAR = 'fig:12:11', HOME = 'fig:12:1';

/** A next from the same scene: Hero's scale re-timed, and Header bar moved 5 px. */
function nextPass(): AeirProject {
  const next = structuredClone(edited.snapshot.doc);
  (layerOf(next, HERO).transform.scale as { keys: Keyframe<unknown>[] }).keys[1] = { ...(layerOf(next, HERO).transform.scale as { keys: Keyframe<unknown>[] }).keys[1] as Keyframe<unknown>, t: 48 };
  (layerOf(next, BAR).transform.position as { k: [number, number] }).k = [205, 32];
  return next;
}

const replayed = (): MergeResult => merge(edited.snapshot.doc, readExport(edited.snapshot.doc, edited.expected, edited.export, edited.gradients, { records: edited.records as IdMap }).doc, nextPass());

test('the replay: the rename stands, Figma\'s name stays beside it', () => {
  const m = replayed();
  assert.equal(layerOf(m.doc, HERO).name, 'Hero renamed in AE');
  assert.equal(layerOf(m.doc, HERO).figmaName, 'Hero');
  assert.deepEqual(changed(m)[`${HERO}/name`], { ae: true, next: false, result: 'ae' });
});

test('the replay: the static move stands, on its path', () => {
  const m = replayed();
  assert.deepEqual(layerOf(m.doc, CLOSE).transform.position, { k: [68, 20] });
  assert.deepEqual(changed(m)[`${CLOSE}/transform/position`], { ae: true, next: false, result: 'ae', path: ['ADBE Transform Group', 'ADBE Position'] });
});

test('the replay: the added shape, the duplicate and the layer a precompose left are the human\'s, each at its place in the stack', () => {
  const m = replayed();
  const home = m.doc.comps.find((c) => c.id === HOME) as AeirProject['comps'][number];
  assert.deepEqual(home.layers.map((l) => l.name), ['Human shape', 'Close', 'Pre Hero', 'Header', 'Fab 2', 'Fab', 'Spinner', 'Item 4', 'Item 3', 'Item 2', 'List ctrl', 'Item 1', 'Card', 'Dim', '■ BG']);
  const named = (name: string): Layer => home.layers.find((l) => l.name === name) as Layer;
  assert.deepEqual(m.doc.merge?.humanLayers.slice().sort(), [named('Human shape').id, named('Fab 2').id, named('Pre Hero').id].sort());
  for (const name of ['Human shape', 'Fab 2', 'Pre Hero']) {
    assert.deepEqual(changed(m)[named(name).id], { ae: true, next: false, result: 'ae' }, name);
    assert.match(named(name).id, /^ae:[0-9A-Z]{26}$/);
    assert.equal(named(name).createdBy?.stage, 'ae');
  }
  assert.equal(named('Pre Hero').kind, 'precomp');
  assert.equal(layerOf(m.doc, FAB).name, 'Fab', 'the original keeps its token and its keys');
});

test('the replay: the precompose keeps ae\'s comp, the new comp is the human\'s, and nothing reads as deleted or removed', () => {
  const m = replayed();
  const pre = m.doc.comps.find((c) => c.name === 'Pre Hero') as AeirProject['comps'][number];
  assert.deepEqual(pre.layers.map((l) => l.id), [MENU, HERO]);
  assert.equal(compOf(m.doc, HERO), pre.id);
  assert.equal(changed(m)[pre.id]?.result, 'ae');
  assert.deepEqual(m.doc.merge?.deletedLayers, []);
  assert.deepEqual(m.doc.merge?.removedLayers, []);
});

test('the replay: next\'s re-time reaches Hero in the comp the human moved it to, by token, and it names that key', () => {
  const m = replayed();
  assert.deepEqual((layerOf(m.doc, HERO).transform.scale as { keys: { t: number }[] }).keys.map((k) => k.t), [0, 48]);
  assert.deepEqual(changed(m)[`${HERO}/transform/scale`], { ae: false, next: true, result: 'next', keys: [1], path: ['ADBE Transform Group', 'ADBE Scale'] });
  assert.deepEqual(layerOf(m.doc, BAR).transform.position, { k: [205, 32] });
  assert.deepEqual(changed(m)[`${BAR}/transform/position`], { ae: false, next: true, result: 'next', path: ['ADBE Transform Group', 'ADBE Position'] });
});

test('the replay: that is everything it says, and the document passes its schema', () => {
  const m = replayed();
  const home = m.doc.comps.find((c) => c.id === HOME) as AeirProject['comps'][number];
  const human = ['Human shape', 'Fab 2', 'Pre Hero'].map((n) => home.layers.find((l) => l.name === n)?.id as string);
  const pre = m.doc.comps.find((c) => c.name === 'Pre Hero')?.id as string;
  assert.deepEqual(Object.keys(changed(m)).sort(), [...human, pre, `${HERO}/name`, `${CLOSE}/transform/position`, 'fig:12:34/ae/comment', `${HERO}/transform/scale`, `${BAR}/transform/position`].sort());
  assert.deepEqual(m.items.filter((i) => i.level !== 'info'), []);
  assert.deepEqual(validate(m.doc, 'merge').filter((i) => i.level === 'error'), []);
  assert.equal(m.doc.meta.source.kind, 'ae');
  assert.equal(m.doc.meta.source.kind === 'ae' ? m.doc.meta.source.base : '', edited.snapshot.buildId);
});

test('the replay, a conflict: next moves the layer the human moved, next wins, and the marker carries the human\'s', () => {
  const next = nextPass();
  (layerOf(next, CLOSE).transform.position as { k: [number, number] }).k = [30, 30];
  const m = merge(edited.snapshot.doc, readExport(edited.snapshot.doc, edited.expected, edited.export, edited.gradients, { records: edited.records as IdMap }).doc, next);
  assert.deepEqual(layerOf(m.doc, CLOSE).transform.position, { k: [30, 30] });
  const key = `${CLOSE}/transform/position`;
  assert.deepEqual(changed(m)[key], { ae: true, next: true, result: 'next', other: { k: [68, 20] }, path: ['ADBE Transform Group', 'ADBE Position'] });
  assert.deepEqual(layerOf(m.doc, CLOSE).markers.at(-1)?.comment, `aeb conflict: ${key}`);
  assert.deepEqual(m.items.filter((i) => i.level === 'conflict').map((i) => i.at), [key]);
});

test('the replay, read twice: the second round starts from ae against the new ancestor, and the human\'s work is all there', () => {
  const round1 = replayed();
  const n1 = nextPass();
  const ae2 = structuredClone(round1.doc);
  delete ae2.merge;
  const m2 = merge(n1, ae2, structuredClone(n1));
  assert.equal(m2.doc.merge?.humanLayers.length, 3);
  assert.equal(changed(m2)[`${HERO}/name`]?.result, 'ae');
  assert.equal(changed(m2)[`${CLOSE}/transform/position`]?.result, 'ae');
  assert.equal(changed(m2)[`${HERO}/transform/scale`], undefined, 'Claude\'s key is the ancestor\'s now');
  assert.equal(changed(m2)[`${BAR}/transform/position`], undefined);
});

// ---------------------------------------------------------------------------- P3-9 on every corpus entry: the live path a change names

const MATERIALS = 'ADBE Vector Materials Group';
type Node = { mn: string; children?: Node[]; value?: unknown; keys?: unknown[] };
const kidsOf = (g: Node): Node[] => (g.children ?? []).filter((c) => c.mn !== 'ADBE Marker' && c.mn !== MATERIALS);
const segOf = (g: Node, c: Node): string => (lookup(g.mn)?.indexed === true ? `${c.mn}:${kidsOf(g).indexOf(c) + 1}` : c.mn);
function* walkedLeaves(g: Node, p: string[] = []): Generator<{ node: Node; path: string[] }> {
  for (const c of kidsOf(g)) {
    const next = [...p, segOf(g, c)];
    if (Array.isArray(c.children)) yield* walkedLeaves(c, next);
    else yield { node: c, path: next };
  }
}
/** The document's pointer of an export path, by typed-map, and by hand for a raw effect: ADBE Effect Parade / <mn>:<n> / <param> is effect n-1, its param by matchName. */
function pointerAt(layer: Layer, p: string[]): string | null {
  const raw = p.length === 3 && p[0] === 'ADBE Effect Parade' ? /^(.*):(\d+)$/.exec(p[1] as string) : null;
  if (raw !== null) {
    const fx = layer.effects[Number(raw[2]) - 1];
    if (fx?.kind === 'raw') {
      if (fx.matchName !== raw[1]) return null;
      const j = fx.params.findIndex((x) => x.matchName === p[2]);
      return j < 0 ? null : `/effects/${Number(raw[2]) - 1}/params/${j}/value`;
    }
  }
  try {
    return plainPointer(fromMatchPath(p)).replace(/^\/styles\/([A-Za-z]+)/, (w, kind: string) => {
      const i = layer.styles.findIndex((s) => s.kind === kind);
      return i < 0 ? w : `/styles/${i}`;
    });
  } catch (err) {
    if (err instanceof TypedMapError) return null;
    throw err;
  }
}
function trackAt(layer: Layer, pointer: string): { k: number } | null {
  let cur: unknown = layer;
  for (const seg of pointer.split('/').slice(1)) cur = cur !== null && typeof cur === 'object' ? (cur as Record<string, unknown>)[seg] : undefined;
  const t = cur as { k?: unknown; expression?: unknown; keys?: unknown } | undefined;
  return t !== undefined && t !== null && typeof t.k === 'number' && t.expression === undefined && t.keys === undefined ? (t as { k: number }) : null;
}
const asAe = (d: AeirProject): AeirProject => {
  const o = structuredClone(d);
  o.meta.source = { kind: 'ae', appVersion: '26.5', exportedAt: '', base: 'B1', from: d.meta.source };
  return o;
};

test('P3-9: on every corpus entry, a static leaf moved on either side names, in merge.changed, the path the export holds it at, effects past the first included', () => {
  let tried = 0, raw = 0, later = 0;
  const bad: string[] = [];
  for (const e of corpus()) {
    const doc = e.snapshot.doc;
    const seen = new Set<string>();
    for (const el of e.expected.comps.flatMap((c) => c.layers)) {
      const id = el.identity.token.slice(4);
      const layer = layers(doc).find((l) => l.id === id);
      if (layer === undefined) continue;
      for (const { node, path: p } of walkedLeaves(el.props as Node)) {
        if (node.keys !== undefined || typeof node.value !== 'number') continue;
        // one leaf per kind of layer and shape of path, an effect's place kept, so the first effect and the ones past it are both held
        const shape = `${layer.kind}|${p.map((s, i) => (p[0] === 'ADBE Effect Parade' && i === 1 ? s : s.replace(/:\d+$/, ':n'))).join('/')}`;
        if (seen.has(shape)) continue;
        const pointer = pointerAt(layer, p);
        if (pointer === null || trackAt(layer, pointer) === null) continue;
        seen.add(shape);
        tried++;
        if (pointer.includes('/params/')) raw++;
        if (p[0] === 'ADBE Effect Parade' && !/:1$/.test(p[1] as string)) later++;
        for (const side of ['next', 'ae'] as const) {
          const moved = structuredClone(doc);
          const t = trackAt(layers(moved).find((l) => l.id === id) as Layer, pointer) as { k: number };
          t.k += 1;
          const m = side === 'next' ? merge(doc, asAe(doc), moved) : merge(doc, asAe(moved), structuredClone(doc));
          const keys = Object.keys(changed(m));
          const entry = changed(m)[`${id}${pointer}`];
          if (keys.length !== 1 || entry === undefined) bad.push(`${e.name} ${side} ${id}${pointer}: ${keys.join(', ')}`);
          else if (entry.result !== side || JSON.stringify(entry.path) !== JSON.stringify(p)) bad.push(`${e.name} ${side} ${id}${pointer}: ${entry.result} ${JSON.stringify(entry.path)} against ${JSON.stringify(p)}`);
        }
      }
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(tried > 200, `${tried} leaves`);
  assert.ok(raw > 0 && later > 0, `${raw} raw effect params and ${later} effects past the first`);
});
