// The merge rules on hand-built triples, one row per rule of 11.3 and per amendment of the contract. Every expected value below is written by hand and
// none is derived from the code: a test judged by what the merge computed passes nothing (P3-6, section 4 of docs/dev-notes/phase3-contracts.md).
// test/roundtrip/merge-mutants.test.ts runs this file against broken copies of merge.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { validate, type AeirProject, type Comp, type GradientStops, type Keyframe, type Layer, type Marker, type MergeChange, type PlanDecision, type ReportItem } from '../../src/ir/index.ts';
import { merge, type MergeOptions, type MergeResult } from '../../src/roundtrip/index.ts';

const template = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as AeirProject;
const COMP = 'fig:1:1';

function shape(id: string, over: Record<string, unknown> = {}): Layer {
  return {
    kind: 'shape',
    id,
    name: id,
    role: 'content',
    inPoint: 0,
    outPoint: 60,
    startTime: 0,
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [10, 20] } },
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
    contents: [{ id: `${id}#fill`, name: 'Fill 1', enabled: true, kind: 'fill', color: { k: [1, 0, 0] }, opacity: { k: 100 }, fillRule: 1 }],
    ...over,
  } as unknown as Layer;
}

function comp(layers: Layer[], over: Partial<Comp> = {}): Comp {
  return { id: COMP, name: 'Home', width: 400, height: 300, fps: 30, durationFrames: 60, bgColor: [0, 0, 0], hideShyLayers: false, layers, markers: [], ...over };
}

function project(...layers: Layer[]): AeirProject {
  return { ...structuredClone(template), comps: [comp(layers)], fonts: [], plan: [], report: [] };
}

/** What aeb ae ingest leaves of a document: the same body, from After Effects. */
function fromAe(doc: AeirProject, base = 'B1'): AeirProject {
  const out = structuredClone(doc);
  delete out.merge;
  out.meta.source = { kind: 'ae', appVersion: '26.5', exportedAt: '', base, from: doc.meta.source };
  for (const c of out.comps) for (const l of c.layers) l.markers = l.markers.filter((m) => !/^(aeb conflict:|needs-human:)/.test(m.comment));
  return out;
}

const layerOf = (doc: AeirProject, id: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const stack = (doc: AeirProject, c = COMP): string[] => (doc.comps.find((x) => x.id === c) as Comp).layers.map((l) => l.id);
const codes = (r: MergeResult, level?: ReportItem['level']): string[] => r.items.filter((i) => level === undefined || i.level === level).map((i) => i.code);
const row = (r: MergeResult, code: string): ReportItem => r.items.find((i) => i.code === code) as ReportItem;
const change = (r: MergeResult, key: string): MergeChange => r.doc.merge?.changed[key] as MergeChange;
const k = (t: number, v: unknown, ae?: Keyframe<unknown>['ae']): Keyframe<unknown> => (ae === undefined ? { t, v } : { t, v, ae });
const keyed = (...keys: Keyframe<unknown>[]): { keys: Keyframe<unknown>[] } => ({ keys });
const times = (track: unknown): number[] => (track as { keys: { t: number }[] }).keys.map((x) => x.t);
const LEAF = 'L';

/** One leaf's three values on a layer that is otherwise the same everywhere. */
function leafCase(a: unknown, h: unknown, n: unknown, opts: MergeOptions = {}): MergeResult {
  const on = (v: unknown): Layer => {
    const l = shape(LEAF);
    (l.transform as { rotation: unknown }).rotation = v;
    return l;
  };
  return merge(project(on(a)), fromAe(project(on(h))), project(on(n)), opts);
}
const held = (r: MergeResult): unknown => layerOf(r.doc, LEAF).transform.rotation;
const KEY = `${LEAF}/transform/rotation`;

interface Row {
  rule: string;
  a: unknown;
  h: unknown;
  n: unknown;
  opts?: MergeOptions;
  value: unknown;
  ae: boolean;
  next: boolean;
  result: MergeChange['result'] | null; // null: no entry at all
  other?: unknown;
  keys?: number[];
  codes?: string[];
  marker?: boolean;
}

const STATIC: Row[] = [
  { rule: '11.3 unchanged in both: the ancestor', a: { k: 0 }, h: { k: 0 }, n: { k: 0 }, value: { k: 0 }, ae: false, next: false, result: null },
  { rule: '11.3 changed only in ae: ae wins', a: { k: 0 }, h: { k: 30 }, n: { k: 0 }, value: { k: 30 }, ae: true, next: false, result: 'ae' },
  { rule: '11.3 changed only in next: next wins', a: { k: 0 }, h: { k: 0 }, n: { k: 45 }, value: { k: 45 }, ae: false, next: true, result: 'next' },
  { rule: '11.3 static on both: next wins and the marker carries ae', a: { k: 0 }, h: { k: 30 }, n: { k: 45 }, value: { k: 45 }, ae: true, next: true, result: 'next', other: { k: 30 }, codes: ['MERGE_CONFLICT'], marker: true },
  { rule: '11.3 --prefer ae flips a static conflict', a: { k: 0 }, h: { k: 30 }, n: { k: 45 }, opts: { prefer: 'ae' }, value: { k: 30 }, ae: true, next: true, result: 'ae', other: { k: 45 }, codes: ['MERGE_CONFLICT'], marker: true },
  { rule: '--prefer next on a static conflict is the default', a: { k: 0 }, h: { k: 30 }, n: { k: 45 }, opts: { prefer: 'next' }, value: { k: 45 }, ae: true, next: true, result: 'next', other: { k: 30 }, codes: ['MERGE_CONFLICT'], marker: true },
  { rule: 'both sides made one change: nothing to write and no conflict', a: { k: 0 }, h: { k: 30 }, n: { k: 30 }, value: { k: 30 }, ae: true, next: true, result: 'ae' },
  { rule: 'P3-5: a float32 readback is no change', a: { k: 33.3 }, h: { k: 33.29999923706055 }, n: { k: 33.3 }, value: { k: 33.29999923706055 }, ae: false, next: false, result: null },
  { rule: 'P3-5: a move past the noise is one', a: { k: 33.3 }, h: { k: 33.31 }, n: { k: 33.3 }, value: { k: 33.31 }, ae: true, next: false, result: 'ae' },
];

const KEYS: Row[] = [
  { rule: '11.3 keyed in ae, static in next: the keys win, with a marker', a: { k: 0 }, h: keyed(k(0, 0), k(18, 90)), n: { k: 45 }, value: { keys: [k(0, 0), k(18, 90)], owner: 'human' }, ae: true, next: true, result: 'ae', other: { k: 45 }, keys: [0, 1], codes: ['KEYED_NOT_UPDATED'], marker: true },
  { rule: 'keyed in ae, static in next: --prefer next does not flip it, the keys win', a: { k: 0 }, h: keyed(k(0, 0), k(18, 90)), n: { k: 45 }, opts: { prefer: 'next' }, value: { keys: [k(0, 0), k(18, 90)], owner: 'human' }, ae: true, next: true, result: 'ae', other: { k: 45 }, keys: [0, 1], codes: ['KEYED_NOT_UPDATED'], marker: true },
  { rule: '11.3 only next went static: next wins, which is how keys come off', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(18, 90)), n: { k: 45 }, value: { k: 45 }, ae: false, next: true, result: 'next' },
  { rule: '11.3 only next went keyed: next wins, static to keyed', a: { k: 0 }, h: { k: 0 }, n: keyed(k(0, 0), k(18, 90)), value: { keys: [k(0, 0), k(18, 90)] }, ae: false, next: true, result: 'next', keys: [0, 1] },
  { rule: '11.3 only ae re-keyed: ae wins and it is the human\'s', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(24, 90)), n: keyed(k(0, 0), k(18, 90)), value: { keys: [k(0, 0), k(24, 90)], owner: 'human' }, ae: true, next: false, result: 'ae', keys: [1] },
  { rule: '11.4 golden, per key: ae nudges key 1 to 24, next adds a key at 30', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(24, 90)), n: keyed(k(0, 0), k(18, 90), k(30, 120)), value: { keys: [k(0, 0), k(24, 90), k(30, 120)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [1, 2], codes: ['KEYS_MERGED'] },
  { rule: 'per key: each side changed a key of its own', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed(k(0, 5), k(18, 90), k(30, 180)), n: keyed(k(0, 0), k(18, 90), k(36, 180)), value: { keys: [k(0, 5), k(18, 90), k(36, 180)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [0, 2], codes: ['KEYS_MERGED'] },
  { rule: 'per key: additions on ae\'s side alone', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(18, 90), k(30, 120)), n: keyed(k(0, 5), k(18, 90)), value: { keys: [k(0, 5), k(18, 90), k(30, 120)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [0, 2], codes: ['KEYS_MERGED'] },
  { rule: 'per key: an end deletion on one side and a change elsewhere on the other', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed(k(0, 0), k(18, 90)), n: keyed(k(0, 5), k(18, 90), k(30, 180)), value: { keys: [k(0, 5), k(18, 90)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [0, 2], codes: ['KEYS_MERGED'] },
  // a hold and a handle are the IR's own fields of a key, the merge's per-key line goes by them as by a value, and every value here is written by hand (D-handles-hold-dropped)
  { rule: 'per key: ae made key 0 HOLD, next moved key 2', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed({ t: 0, v: 0, hold: true }, k(18, 90), k(30, 180)), n: keyed(k(0, 0), k(18, 90), k(36, 180)), value: { keys: [{ t: 0, v: 0, hold: true }, k(18, 90), k(36, 180)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [0, 2], codes: ['KEYS_MERGED'] },
  { rule: 'per key: next made key 0 HOLD, ae moved key 2', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed(k(0, 0), k(18, 90), k(36, 180)), n: keyed({ t: 0, v: 0, hold: true }, k(18, 90), k(30, 180)), value: { keys: [{ t: 0, v: 0, hold: true }, k(18, 90), k(36, 180)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [0, 2], codes: ['KEYS_MERGED'] },
  { rule: 'only ae made a key HOLD: ae wins and it is the human\'s', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed({ t: 0, v: 0, hold: true }, k(18, 90), k(30, 180)), n: keyed(k(0, 0), k(18, 90), k(30, 180)), value: { keys: [{ t: 0, v: 0, hold: true }, k(18, 90), k(30, 180)], owner: 'human' }, ae: true, next: false, result: 'ae', keys: [0] },
  { rule: 'per key: ae eased key 0 out, next moved key 2', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed({ t: 0, v: 0, easeOut: { x: 0.5, y: 0 } }, k(18, 90), k(30, 180)), n: keyed(k(0, 0), k(18, 90), k(36, 180)), value: { keys: [{ t: 0, v: 0, easeOut: { x: 0.5, y: 0 } }, k(18, 90), k(36, 180)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [0, 2], codes: ['KEYS_MERGED'] },
  { rule: 'per key: ae eased key 1 in, next moved key 2', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed(k(0, 0), { t: 18, v: 90, easeIn: { x: 0.5, y: 1 } }, k(30, 180)), n: keyed(k(0, 0), k(18, 90), k(36, 180)), value: { keys: [k(0, 0), { t: 18, v: 90, easeIn: { x: 0.5, y: 1 } }, k(36, 180)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [1, 2], codes: ['KEYS_MERGED'] },
  { rule: 'per key: an interior deletion reads by value, key 1 gone and not key 2', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed(k(0, 0), k(30, 180)), n: keyed(k(0, 0), k(18, 90), k(36, 180)), value: { keys: [k(0, 0), k(36, 180)], owner: 'human' }, ae: true, next: true, result: 'perKey', keys: [1, 2], codes: ['KEYS_MERGED'] },
  { rule: '11.3 the red team: 18 to 24 against 18 to 20 is one key changed on both sides', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(24, 90)), n: keyed(k(0, 0), k(20, 90)), value: { keys: [k(0, 0), k(24, 90)], owner: 'human' }, ae: true, next: true, result: 'ae', other: { keys: [k(0, 0), k(20, 90)] }, keys: [1], codes: ['HUMAN_KEYS_KEPT'], marker: true },
  { rule: '11.3 --prefer next flips the same case, and it is said', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(24, 90)), n: keyed(k(0, 0), k(20, 90)), opts: { prefer: 'next' }, value: { keys: [k(0, 0), k(20, 90)], owner: 'human' }, ae: true, next: true, result: 'next', other: { keys: [k(0, 0), k(24, 90)] }, keys: [1], codes: ['HUMAN_KEYS_OVERRIDDEN'], marker: true },
  { rule: '--prefer ae on a keys conflict is the default', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(24, 90)), n: keyed(k(0, 0), k(20, 90)), opts: { prefer: 'ae' }, value: { keys: [k(0, 0), k(24, 90)], owner: 'human' }, ae: true, next: true, result: 'ae', other: { keys: [k(0, 0), k(20, 90)] }, keys: [1], codes: ['HUMAN_KEYS_KEPT'], marker: true },
  { rule: '11.3 additions on both sides: wholesale', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(18, 90), k(24, 100)), n: keyed(k(0, 0), k(18, 90), k(30, 120)), value: { keys: [k(0, 0), k(18, 90), k(24, 100)], owner: 'human' }, ae: true, next: true, result: 'ae', other: { keys: [k(0, 0), k(18, 90), k(30, 120)] }, keys: [2], codes: ['HUMAN_KEYS_KEPT'], marker: true },
  { rule: '11.3 a deletion against a change of that key: wholesale', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed(k(0, 0), k(18, 90)), n: keyed(k(0, 0), k(18, 90), k(36, 180)), value: { keys: [k(0, 0), k(18, 90)], owner: 'human' }, ae: true, next: true, result: 'ae', other: { keys: [k(0, 0), k(18, 90), k(36, 180)] }, keys: [2], codes: ['HUMAN_KEYS_KEPT'], marker: true },
  { rule: 'two keys per key would land on one frame: no list AE can hold, so wholesale', a: keyed(k(0, 0), k(18, 90), k(30, 180)), h: keyed(k(0, 0), k(24, 90), k(30, 180)), n: keyed(k(0, 0), k(18, 90), k(24, 180)), value: { keys: [k(0, 0), k(24, 90), k(30, 180)], owner: 'human' }, ae: true, next: true, result: 'ae', other: { keys: [k(0, 0), k(18, 90), k(24, 180)] }, keys: [1, 2], codes: ['HUMAN_KEYS_KEPT'], marker: true },
  { rule: 'keys on both sides, one list: nothing to write and no conflict', a: keyed(k(0, 0), k(18, 90)), h: keyed(k(0, 0), k(24, 90)), n: keyed(k(0, 0), k(24, 90)), value: { keys: [k(0, 0), k(24, 90)], owner: 'human' }, ae: true, next: true, result: 'ae', keys: [1] },
  { rule: 'unspecified by 11.3, static in ae and keyed in next: the static rule, next wins with a marker', a: { k: 0 }, h: { k: 30 }, n: keyed(k(0, 0), k(18, 90)), value: { keys: [k(0, 0), k(18, 90)] }, ae: true, next: true, result: 'next', other: { k: 30 }, keys: [0, 1], codes: ['MERGE_CONFLICT'], marker: true },
  { rule: 'unspecified by 11.3, the same with --prefer ae', a: { k: 0 }, h: { k: 30 }, n: keyed(k(0, 0), k(18, 90)), opts: { prefer: 'ae' }, value: { k: 30 }, ae: true, next: true, result: 'ae', other: keyed(k(0, 0), k(18, 90)), keys: [0, 1], codes: ['MERGE_CONFLICT'], marker: true },
];

for (const r of [...STATIC, ...KEYS]) {
  test(r.rule, () => {
    const m = leafCase(r.a, r.h, r.n, r.opts ?? {});
    assert.deepEqual(held(m), r.value);
    const entry = m.doc.merge?.changed[KEY];
    if (r.result === null) assert.equal(entry, undefined);
    else {
      assert.equal(entry?.result, r.result);
      assert.equal(entry?.ae, r.ae);
      assert.equal(entry?.next, r.next);
      assert.deepEqual(entry?.other, r.other);
      assert.deepEqual(entry?.keys, r.keys);
      assert.deepEqual(Object.keys(m.doc.merge?.changed ?? {}), [KEY], 'this leaf and nothing else, its marker included');
    }
    assert.deepEqual(codes(m).filter((c) => c !== 'MERGE_SUMMARY'), r.codes ?? []);
    assert.equal(layerOf(m.doc, LEAF).markers.length, r.marker === true ? 1 : 0, 'a conflict marker, and only on a conflict');
  });
}

test('the red team, in full: nothing unions into 0, 20, 24, and the marker holds the rest of it in merge.changed', () => {
  const m = leafCase(keyed(k(0, 0), k(18, 90)), keyed(k(0, 0), k(24, 90)), keyed(k(0, 0), k(20, 90)));
  assert.deepEqual(times(held(m)), [0, 24]);
  assert.deepEqual(times(change(m, KEY).other), [0, 20]);
  const marker = layerOf(m.doc, LEAF).markers[0] as Marker;
  assert.equal(marker.comment, `aeb conflict: ${KEY}`);
  assert.equal(marker.params?.['kept'], 'ae');
  assert.equal(row(m, 'HUMAN_KEYS_KEPT').level, 'conflict');
});

test('P3-18: a marker\'s params stay short whatever the value, and merge.changed holds it whole', () => {
  const long = Array.from({ length: 40 }, (_, i) => k(i, i * 3));
  const m = leafCase({ k: 0 }, keyed(k(0, 1), k(9, 2)), { k: 45 }, {});
  assert.equal(layerOf(m.doc, LEAF).markers[0]?.t, 0, 'on the layer\'s in point');
  const big = leafCase(keyed(k(0, 0), k(18, 90)), keyed(k(0, 0), k(24, 90)), keyed(...long));
  const params = layerOf(big.doc, LEAF).markers[0]?.params as Record<string, string>;
  assert.ok((params['other'] as string).length <= 64);
  assert.equal((change(big, KEY).other as { keys: unknown[] }).keys.length, 40);
});

test('every conflict row is at level conflict, and nothing else is', () => {
  const statics = leafCase({ k: 0 }, { k: 30 }, { k: 45 });
  assert.deepEqual(codes(statics, 'conflict'), ['MERGE_CONFLICT']);
  const keys = leafCase({ k: 0 }, keyed(k(0, 0), k(18, 90)), { k: 45 });
  assert.deepEqual(codes(keys, 'conflict'), ['KEYED_NOT_UPDATED']);
  const quiet = leafCase({ k: 0 }, { k: 30 }, { k: 0 });
  assert.deepEqual(codes(quiet, 'conflict'), []);
});

test('P3-10: a key differs by its value, its time and its ease alike', () => {
  const bezier = (speed: number): Keyframe<unknown>['ae'] => ({ interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed, influence: 33.33 }], easeOut: [{ speed, influence: 33.33 }] });
  const a = keyed(k(0, 0, bezier(0)), k(18, 90, bezier(0)));
  const m = leafCase(a, a, keyed(k(0, 0, bezier(0)), k(18, 90, bezier(40))));
  assert.equal(change(m, KEY).result, 'next');
  assert.deepEqual(change(m, KEY).keys, [1]);
});

test('P3-10: a baked track is one atom, on any side: a nudge never splices into re-baked samples', () => {
  const bake = { kind: 'spring', from: 0, to: 4, everyFrame: 1, smooth: false };
  const dense = [k(0, 0), k(1, 10), k(2, 20), k(3, 30), k(4, 40)];
  const nudged = [k(0, 0), k(1, 12), k(2, 20), k(3, 30), k(4, 40)];
  const rebaked = [k(0, 0), k(1, 10), k(2, 20), k(3, 31), k(4, 40)]; // key 3 alone, so a per-key read would splice them
  const values = (m: MergeResult): number[] => (held(m) as { keys: { v: number }[] }).keys.map((x) => x.v);
  // the overlay takes `baked` off a track the human nudged, and a next may set dense samples with no bake: whichever side still says it was baked, it is one atom
  for (const on of [['ancestor'], ['ae'], ['next'], ['ancestor', 'ae', 'next']]) {
    const tr = (keys: Keyframe<unknown>[], side: string): unknown => (on.includes(side) ? { keys, baked: bake } : { keys });
    const m = leafCase(tr(dense, 'ancestor'), tr(nudged, 'ae'), tr(rebaked, 'next'));
    assert.equal(change(m, KEY).result, 'ae', on.join('+'));
    assert.deepEqual(values(m), [0, 12, 20, 30, 40], on.join('+'));
    assert.deepEqual(codes(m, 'conflict'), ['HUMAN_KEYS_KEPT'], on.join('+'));
    assert.equal(layerOf(m.doc, LEAF).markers.length, 1, on.join('+'));
    const flip = leafCase(tr(dense, 'ancestor'), tr(nudged, 'ae'), tr(rebaked, 'next'), { prefer: 'next' });
    assert.equal(change(flip, KEY).result, 'next', on.join('+'));
    assert.deepEqual(values(flip), [0, 10, 20, 31, 40], on.join('+'));
    assert.deepEqual(codes(flip, 'conflict'), ['HUMAN_KEYS_OVERRIDDEN'], on.join('+'));
  }
  const control = leafCase({ keys: dense }, { keys: nudged }, { keys: rebaked });
  assert.equal(change(control, KEY).result, 'perKey', 'control: the same lists with no bake merge per key');
  assert.deepEqual(values(control), [0, 12, 20, 31, 40]);
});

test('P3-10: a slide in AE is one change to startTime, and no key of it reads as moved', () => {
  const on = (over: Record<string, unknown>, r: unknown): Layer => {
    const l = shape(LEAF, over);
    (l.transform as { rotation: unknown }).rotation = r;
    return l;
  };
  const a = project(on({}, keyed(k(0, 0), k(18, 90))));
  const slid = fromAe(project(on({ startTime: 15, inPoint: 15, outPoint: 75 }, keyed(k(15, 0), k(33, 90)))));
  const m = merge(a, slid, project(on({}, keyed(k(0, 0), k(18, 90)))));
  assert.deepEqual(Object.keys(m.doc.merge?.changed ?? {}), [`${LEAF}/startTime`]);
  assert.equal(layerOf(m.doc, LEAF).startTime, 15);
  assert.deepEqual(times(layerOf(m.doc, LEAF).transform.rotation), [15, 33]);
  assert.equal((layerOf(m.doc, LEAF).transform.rotation as { owner?: string }).owner, undefined, 'and the track is not the human\'s for that');

  const retimed = merge(a, slid, project(on({}, keyed(k(0, 0), k(20, 90)))));
  assert.equal(change(retimed, `${LEAF}/transform/rotation`).result, 'next');
  assert.deepEqual(times(layerOf(retimed.doc, LEAF).transform.rotation), [15, 35], 'next\'s re-time lands where AE holds the layer');

  const both = merge(a, fromAe(project(on({ startTime: 15, inPoint: 15, outPoint: 75 }, keyed(k(15, 0), k(33, 90), k(45, 90))))), project(on({}, keyed(k(4, 0), k(18, 90)))));
  assert.equal(change(both, `${LEAF}/transform/rotation`).result, 'perKey');
  assert.deepEqual(times(layerOf(both.doc, LEAF).transform.rotation), [19, 33, 45], 'per key, on AE\'s place');
});

test('P3-10: a stretch in AE reads each side through its own stretch, speeds included', () => {
  const ease = (speed: number): Keyframe<unknown>['ae'] => ({ interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed, influence: 50 }], easeOut: [{ speed, influence: 50 }] });
  const on = (over: Record<string, unknown>, r: unknown): Layer => {
    const l = shape(LEAF, over);
    (l.transform as { rotation: unknown }).rotation = r;
    return l;
  };
  const track = keyed(k(0, 0, ease(0)), k(10, 90, ease(40)), k(30, 90, ease(0)));
  const stretched = keyed(k(0, 0, ease(0)), k(20, 90, ease(20)), k(60, 90, ease(0))); // 40 per comp second at 100 is 20 at 200
  const m = merge(project(on({}, track)), fromAe(project(on({ stretch: 200, outPoint: 120 }, stretched))), project(on({}, track)));
  assert.deepEqual(Object.keys(m.doc.merge?.changed ?? {}).sort(), [`${LEAF}/outPoint`, `${LEAF}/stretch`].filter((p) => !p.endsWith('outPoint')).sort());
});

test('next moving a layer takes what stands in layer time with it, as AE will', () => {
  const on = (over: Record<string, unknown>, r: unknown): Layer => {
    const l = shape(LEAF, over);
    (l.transform as { rotation: unknown }).rotation = r;
    return l;
  };
  const a = project(on({}, keyed(k(0, 0), k(18, 90))));
  const human = fromAe(project(on({}, keyed(k(0, 0), k(24, 90)))));
  const m = merge(a, human, project(on({ startTime: 10, inPoint: 10, outPoint: 70 }, keyed(k(10, 0), k(28, 90)))));
  assert.equal(change(m, `${LEAF}/startTime`).result, 'next');
  assert.equal(change(m, `${LEAF}/transform/rotation`).result, 'ae', 'the track is unchanged in next, read in layer time');
  assert.deepEqual(times(layerOf(m.doc, LEAF).transform.rotation), [10, 34]);
  assert.equal(layerOf(m.doc, LEAF).inPoint, 10);
});

test('a track whose ae keys differ from the ancestor is the human\'s, on every result, and no other track is', () => {
  const m = leafCase(keyed(k(0, 0), k(18, 90)), keyed(k(0, 0), k(24, 90)), keyed(k(0, 0), k(18, 90), k(30, 120)));
  assert.equal((held(m) as { owner?: string }).owner, 'human');
  const theirs = { keys: [k(0, 0), k(18, 90)], owner: 'motion' };
  const untouched = leafCase(theirs, theirs, theirs);
  assert.equal((held(untouched) as { owner?: string }).owner, 'motion');
  const asked = leafCase(theirs, theirs, { keys: [k(0, 0), k(20, 90)], owner: 'motion' });
  assert.equal((held(asked) as { owner?: string }).owner, 'motion', 'next\'s own change stays next\'s');
});

test('P3-4: a leaf nobody changed keeps the ancestor\'s representation exactly', () => {
  const a = { keys: [{ t: 0, v: 0, easeOut: { x: 0.3, y: 0 } }, { t: 18, v: 90, easeIn: { x: 0.7, y: 1 } }], authored: { kind: 'penner', name: 'outCubic' }, owner: 'motion' };
  const m = leafCase(a, a, a);
  assert.deepEqual(held(m), a);
});

test('11.3: `ae` fields, a rename and a reparenting come from ae, whatever next did', () => {
  const a = project(shape('p'), shape('q'), shape(LEAF));
  const h = fromAe(a);
  layerOf(h, LEAF).name = 'Human name';
  layerOf(h, LEAF).parent = 'p';
  layerOf(h, LEAF).ae.label = 3;
  const n = structuredClone(a);
  layerOf(n, LEAF).name = 'Figma name';
  layerOf(n, LEAF).parent = 'q';
  layerOf(n, LEAF).ae.label = 5;
  const m = merge(a, h, n, { prefer: 'next' });
  const l = layerOf(m.doc, LEAF);
  assert.deepEqual([l.name, l.parent, l.ae.label], ['Human name', 'p', 3]);
  for (const p of ['name', 'parent', 'ae/label']) assert.equal(change(m, `${LEAF}/${p}`).result, 'ae', p);
  assert.equal(change(m, `${LEAF}/name`).other, 'Figma name');
});

test('P3-15: only next changed, with an op: parent, timing, the label and a value write', () => {
  const a = project(shape('p'), shape(LEAF));
  const n = structuredClone(a);
  layerOf(n, LEAF).parent = 'p';
  layerOf(n, LEAF).outPoint = 50;
  layerOf(n, LEAF).ae.label = 3;
  const m = merge(a, fromAe(a), n);
  for (const p of ['parent', 'outPoint', 'ae/label']) assert.equal(change(m, `${LEAF}/${p}`).result, 'next', p);
  assert.deepEqual(codes(m, 'needs-human'), []);
});

test('P3-15: what next changed with no op stays out of the document, and it is said, naming the layer', () => {
  const a = project(shape(LEAF));
  const n = structuredClone(a);
  layerOf(n, LEAF).blend = 'MULTIPLY';
  layerOf(n, LEAF).name = 'Renamed in Figma';
  layerOf(n, LEAF).ae.shy = true;
  const m = merge(a, fromAe(a), n);
  assert.equal(layerOf(m.doc, LEAF).blend, 'NORMAL');
  assert.equal(layerOf(m.doc, LEAF).name, LEAF);
  assert.deepEqual(m.items.filter((i) => i.code === 'UPDATE_NO_OP').map((i) => [i.level, i.at]).sort(), [['needs-human', `${LEAF}/ae/shy`], ['needs-human', `${LEAF}/blend`], ['needs-human', `${LEAF}/name`]]);
  assert.deepEqual([change(m, `${LEAF}/blend`).result, change(m, `${LEAF}/blend`).other], ['base', 'MULTIPLY']);
});

test('P3-15: a parent new in next stands by the time the update sets it, as in the section 7 example\'s rig', () => {
  const a = project(shape(LEAF));
  const n = project(shape('cl:RIG'), shape(LEAF, { parent: 'cl:RIG' }));
  const m = merge(a, fromAe(a), n);
  assert.equal(layerOf(m.doc, LEAF).parent, 'cl:RIG');
  assert.equal(change(m, `${LEAF}/parent`).result, 'next');
  assert.deepEqual(codes(m, 'needs-human'), []);
});

test('P3-15: a parent the merged comp does not hold has nothing to write to', () => {
  const a = project(shape('p'), shape(LEAF));
  const h = fromAe(project(shape(LEAF)));
  const n = structuredClone(a);
  layerOf(n, LEAF).parent = 'p';
  const m = merge(a, h, n);
  assert.equal(layerOf(m.doc, LEAF).parent, undefined);
  assert.ok(codes(m, 'needs-human').includes('UPDATE_NO_OP'));
});

test('P3-15: a kind change, a new comp, a comp setting, a stack and a new item have no op', () => {
  const a = project(shape('x'), shape(LEAF));
  const n = structuredClone(a);
  (n.comps[0] as Comp).layers[0] = { ...(shape('x', { kind: 'null' }) as object), contents: undefined } as unknown as Layer;
  (n.comps[0] as Comp).durationFrames = 90;
  n.comps.push(comp([shape('in-new-comp')], { id: 'cl:NEW', name: 'New comp' }));
  (layerOf(n, LEAF) as unknown as { contents: unknown[] }).contents.push({ id: `${LEAF}#stroke`, name: 'Stroke', enabled: true, kind: 'fill', color: { k: [0, 0, 0] }, opacity: { k: 100 }, fillRule: 1 });
  const m = merge(a, fromAe(a), n);
  const said = m.items.filter((i) => i.code === 'UPDATE_NO_OP').map((i) => i.at).sort();
  assert.deepEqual(said, [`${COMP}/durationFrames`, `${LEAF}/contents`, 'cl:NEW', 'in-new-comp', 'x'].sort());
  assert.equal(layerOf(m.doc, 'x').kind, 'shape');
  assert.equal((m.doc.comps[0] as Comp).durationFrames, 60);
  assert.equal(m.doc.comps.length, 1);
  const stacked = structuredClone(a);
  (stacked.comps[0] as Comp).layers.reverse();
  const s = merge(a, fromAe(a), stacked);
  assert.deepEqual(stack(s.doc), ['x', LEAF]);
  assert.equal(change(s, `${COMP}/layers`).next, true);
  assert.deepEqual(s.items.filter((i) => i.code === 'UPDATE_NO_OP').map((i) => i.at), [`${COMP}/layers`]);
});

test('P3-15: structure drift reads doc.plan: a promotion on a layer that stands is said, and a decision about a new layer is not', () => {
  const decision = (id: string, target: string, members: string[]): PlanDecision => ({ id, kind: 'precomp', target, reason: 'ISOLATE_AUTO', params: { size: [10, 10], anchor: [0, 0], offset: [0, 0], ct: false, members } }) as unknown as PlanDecision;
  const a = project(shape('group'), shape(LEAF));
  const n = structuredClone(a);
  n.plan.push(decision('d1', 'group', [LEAF]));
  const m = merge(a, fromAe(a), n);
  assert.deepEqual(m.items.filter((i) => i.code === 'UPDATE_NO_OP').map((i) => i.at), ['group']);
  assert.deepEqual(m.doc.plan, [], 'After Effects does not hold it, so neither does the document');
  const sized = structuredClone(a);
  sized.plan.push(decision('hash-one', 'group', [LEAF]));
  const resized = structuredClone(a);
  resized.plan.push({ ...decision('hash-two', 'group', [LEAF]), params: { size: [20, 20], anchor: [0, 0], offset: [0, 0], ct: false, members: [LEAF] } } as PlanDecision);
  assert.deepEqual(codes(merge(sized, fromAe(sized), resized), 'needs-human'), [], 'a size is no structure, and a decision id changes with it');
  const fresh = structuredClone(a);
  (fresh.comps[0] as Comp).layers.push(shape('fresh'));
  fresh.plan.push(decision('d2', 'fresh', []));
  const f = merge(a, fromAe(a), fresh);
  assert.deepEqual(codes(f, 'needs-human'), []);
  assert.deepEqual(f.doc.plan.map((d) => d.id), ['d2'], 'a new layer brings its decision');
});

test('P3-16: a human-added layer is kept at its place in the stack and listed', () => {
  const a = project(shape('x'), shape('y'));
  const h = fromAe(a);
  (h.comps[0] as Comp).layers.splice(1, 0, shape('ae:HUMAN', { createdBy: { stage: 'ae' } }));
  const m = merge(a, h, structuredClone(a));
  assert.deepEqual(stack(m.doc), ['x', 'ae:HUMAN', 'y']);
  assert.deepEqual(m.doc.merge?.humanLayers, ['ae:HUMAN']);
  assert.deepEqual(change(m, 'ae:HUMAN'), { ae: true, next: false, result: 'ae' });
});

test('a new layer of next is added below the nearest layer above it that stands, and the neighbour is recorded', () => {
  const a = project(shape('w'), shape('x'), shape('y'));
  const h = fromAe(a);
  (h.comps[0] as Comp).layers.splice(2, 0, shape('ae:HUMAN'));
  const n = project(shape('w'), shape('x'), shape('cl:NEW'), shape('y'), shape('cl:LAST'));
  const m = merge(a, h, n);
  assert.deepEqual(stack(m.doc), ['w', 'x', 'cl:NEW', 'ae:HUMAN', 'y', 'cl:LAST']);
  assert.deepEqual(change(m, 'cl:NEW'), { ae: false, next: true, result: 'next', comp: COMP, after: 'x' });
  assert.deepEqual(change(m, 'cl:LAST'), { ae: false, next: true, result: 'next', comp: COMP, after: 'y' });
  const top = merge(a, fromAe(a), project(shape('cl:NEW'), shape('w'), shape('x'), shape('y')));
  assert.deepEqual(stack(top.doc), ['cl:NEW', 'w', 'x', 'y']);
  assert.equal(change(top, 'cl:NEW').after, null);
  const past = fromAe(project(shape('w'), shape('y')));
  const skipped = merge(a, past, project(shape('w'), shape('x'), shape('cl:NEW'), shape('y')));
  assert.deepEqual(stack(skipped.doc), ['w', 'cl:NEW', 'y'], 'x is deleted, so the neighbour is the one above it');
  assert.equal(change(skipped, 'cl:NEW').after, 'w');
});

test('a new layer that hangs from a layer the human deleted comes loose, and says so', () => {
  const a = project(shape('p'), shape('x'));
  const m = merge(a, fromAe(project(shape('x'))), project(shape('p'), shape('cl:NEW', { parent: 'p' }), shape('x')));
  assert.equal(layerOf(m.doc, 'cl:NEW').parent, undefined);
  assert.deepEqual(m.items.filter((i) => i.code === 'UPDATE_NO_OP').map((i) => i.at), ['cl:NEW']);
});

test('11.3: a layer gone from next is kept, disabled, Red and NODE_REMOVED, and listed so round two reads it as kept', () => {
  const a = project(shape('fig:9:9'), shape(LEAF));
  const m = merge(a, fromAe(a), project(shape(LEAF)));
  const l = layerOf(m.doc, 'fig:9:9');
  assert.equal(l.ae.enabled, false);
  assert.equal(l.ae.label, 1);
  assert.deepEqual(l.markers.map((x) => x.comment), ['needs-human: removed in Figma']);
  assert.deepEqual(m.doc.merge?.removedLayers, ['fig:9:9']);
  assert.equal(row(m, 'NODE_REMOVED').at, 'fig:9:9');
  assert.deepEqual(change(m, 'fig:9:9/ae/enabled'), { ae: false, next: true, result: 'next' });
  assert.deepEqual(change(m, 'fig:9:9/ae/label'), { ae: false, next: true, result: 'next' });
  assert.deepEqual(m.doc.merge?.humanLayers, []);
});

test('a script\'s own layer that was dropped is the same as a Figma one', () => {
  const dropped = shape('cl:SCRIPT', { createdBy: { stage: 'motion', script: 'motion/a.ts' } });
  const a = project(dropped, shape(LEAF));
  const m = merge(a, fromAe(a), project(shape(LEAF)));
  assert.equal(layerOf(m.doc, 'cl:SCRIPT').ae.label, 1);
  assert.deepEqual(m.items.filter((i) => i.code === 'NODE_REMOVED').map((i) => i.at), ['cl:SCRIPT']);
  assert.deepEqual(layerOf(m.doc, 'cl:SCRIPT').markers.map((x) => x.comment), ['needs-human: removed in the next pass']);
});

test('a planner helper goes with its owner and is no removed node: doc.plan links it where helperOf does not', () => {
  const owner = shape('fig:2:2');
  const bg = shape('cl:HELPER', { role: 'bg' }); // no helperOf: 9 of 10 lose it to a precompose
  const stroke = shape('cl:STROKE', { role: 'framestroke', helperOf: 'fig:2:2' });
  const a = project(bg, owner, stroke, shape(LEAF));
  a.plan.push({ id: 'p', kind: 'framePaints', target: 'fig:2:2', reason: 'FRAME_PAINTS_SPLIT', params: { bg: 'cl:HELPER' } } as unknown as PlanDecision);
  const m = merge(a, fromAe(a), project(shape(LEAF)));
  assert.deepEqual(m.items.filter((i) => i.code === 'NODE_REMOVED').map((i) => i.at), ['fig:2:2'], 'one removed node');
  assert.deepEqual(m.items.filter((i) => i.code === 'HELPER_REMOVED').map((i) => [i.at, (i.data as Record<string, unknown>)['owner']]).sort(), [['cl:HELPER', 'fig:2:2'], ['cl:STROKE', 'fig:2:2']]);
  for (const id of ['cl:HELPER', 'cl:STROKE']) {
    assert.equal(layerOf(m.doc, id).ae.enabled, false, id);
    assert.equal(layerOf(m.doc, id).ae.label, 8, 'not Red');
    assert.deepEqual(layerOf(m.doc, id).markers, []);
  }
  assert.deepEqual(m.doc.merge?.removedLayers.slice().sort(), ['cl:HELPER', 'cl:STROKE', 'fig:2:2']);
});

test('a Figma matte source is a node of the design, whatever its role', () => {
  const a = project(shape('fig:3:3', { role: 'matte' }), shape(LEAF));
  const m = merge(a, fromAe(a), project(shape(LEAF)));
  assert.deepEqual(m.items.filter((i) => i.code === 'NODE_REMOVED').map((i) => i.at), ['fig:3:3']);
});

test('11.3: a layer the human deleted stays deleted and listed, and next\'s changes to it are reported and dropped', () => {
  const a = project(shape('gone'), shape(LEAF));
  const n = structuredClone(a);
  (layerOf(n, 'gone').transform.rotation as { k: number }).k = 45;
  layerOf(n, 'gone').outPoint = 40;
  const m = merge(a, fromAe(project(shape(LEAF))), n);
  assert.deepEqual(stack(m.doc), [LEAF]);
  assert.deepEqual(m.doc.merge?.deletedLayers, ['gone']);
  const r = row(m, 'DELETED_LAYER_CHANGED');
  assert.deepEqual(((r.data as Record<string, unknown>)['pointers'] as string[]).slice().sort(), ['/outPoint', '/transform/rotation']);
  assert.deepEqual(change(m, 'gone').result, 'ae');
  const quiet = merge(a, fromAe(project(shape(LEAF))), structuredClone(a));
  assert.deepEqual(quiet.items.filter((i) => i.code === 'DELETED_LAYER_CHANGED'), [], 'next changed nothing there, so there is nothing to say');
});

test('a layer the human moved keeps ae\'s comp, and next\'s value changes to it merge by token', () => {
  const a = project(shape('moved'), shape('stays'));
  const h = fromAe(a);
  const taken = (h.comps[0] as Comp).layers.shift() as Layer;
  h.comps.push(comp([taken], { id: 'ae:PRE', name: 'Pre' }));
  const n = structuredClone(a);
  (layerOf(n, 'moved').transform.rotation as { k: number }).k = 45;
  const m = merge(a, h, n);
  assert.deepEqual(stack(m.doc, 'ae:PRE'), ['moved']);
  assert.deepEqual(layerOf(m.doc, 'moved').transform.rotation, { k: 45 });
  assert.equal(change(m, 'moved/transform/rotation').result, 'next');
  assert.equal(codes(m).includes('NODE_REMOVED'), false);
});

test('P3-26: a lock the ancestor did not have means no: ae stands on that layer, and it is said', () => {
  const a = project(shape(LEAF));
  const h = fromAe(a);
  layerOf(h, LEAF).ae.locked = true;
  const n = structuredClone(a);
  (layerOf(n, LEAF).transform.rotation as { k: number }).k = 45;
  layerOf(n, LEAF).outPoint = 40;
  const m = merge(a, h, n);
  assert.deepEqual(layerOf(m.doc, LEAF).transform.rotation, { k: 0 });
  assert.equal(layerOf(m.doc, LEAF).outPoint, 60);
  assert.equal(change(m, KEY).result, 'ae');
  assert.deepEqual(change(m, KEY).other, { k: 45 });
  const r = row(m, 'UPDATE_LAYER_LOCKED');
  assert.equal(r.level, 'needs-human');
  assert.deepEqual(((r.data as Record<string, unknown>)['pointers'] as string[]).slice().sort(), ['/outPoint', '/transform/rotation']);
  assert.deepEqual(layerOf(m.doc, LEAF).markers, [], 'no marker either: the lock means no');
});

test('P3-26: a lock in the ancestor is the importer\'s, and a script writes through it', () => {
  const a = project(shape(LEAF));
  layerOf(a, LEAF).ae.locked = true;
  const n = structuredClone(a);
  (layerOf(n, LEAF).transform.rotation as { k: number }).k = 45;
  const m = merge(a, fromAe(a), n);
  assert.deepEqual(layerOf(m.doc, LEAF).transform.rotation, { k: 45 });
  assert.deepEqual(codes(m, 'needs-human'), []);
});

test('P3-26: a layer next no longer holds keeps its human lock, and stays on', () => {
  const a = project(shape('fig:9:9'), shape(LEAF));
  const h = fromAe(a);
  layerOf(h, 'fig:9:9').ae.locked = true;
  const m = merge(a, h, project(shape(LEAF)));
  assert.equal(layerOf(m.doc, 'fig:9:9').ae.enabled, true);
  assert.deepEqual(codes(m, 'needs-human'), ['UPDATE_LAYER_LOCKED']);
  assert.deepEqual(m.doc.merge?.removedLayers, []);
});

test('expressions: ae\'s stays, with a row per property, and a next that re-keys it does not take it away', () => {
  const m = leafCase({ k: 0, expression: 'wiggle(1, 2)' }, { k: 0, expression: 'wiggle(1, 2)' }, { k: 45 });
  assert.deepEqual(held(m), { k: 45, expression: 'wiggle(1, 2)' });
  assert.ok(codes(m).includes('EXPRESSION_KEPT'));
  assert.ok(codes(m, 'needs-human').includes('UPDATE_NO_OP'), 'next dropped it, which no op does');
  const human = leafCase({ k: 0 }, { k: 0, expression: 'time' }, { k: 0 });
  assert.deepEqual(held(human), { k: 0, expression: 'time' });
  assert.deepEqual(change(human, KEY), { ae: true, next: false, result: 'ae', path: ['ADBE Transform Group', 'ADBE Rotate Z'] });
});

test('gradient stops: the human\'s when they changed, and no op writes next\'s (11.3, P3-15)', () => {
  const stops = (r: number): GradientStops => ({ color: [{ pos: 0, mid: 0.5, rgb: [r, 0, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }] });
  const on = (s: GradientStops): Layer => shape(LEAF, { contents: [{ id: `${LEAF}#g`, name: 'G', enabled: true, kind: 'gradientFill', type: 'linear', start: { k: [0, 0] }, end: { k: [10, 0] }, stops: s, opacity: { k: 100 }, fillRule: 1 }] });
  const at = `${LEAF}/contents/0/stops`;
  const human = merge(project(on(stops(1))), fromAe(project(on(stops(0.5)))), project(on(stops(1))));
  assert.equal(change(human, at).result, 'ae');
  const noise = merge(project(on(stops(0.5))), fromAe(project(on(stops(0.50000001)))), project(on(stops(0.5))));
  assert.deepEqual(noise.doc.merge?.changed, {}, 'P3-17: 94 of 94 streams read within 2e-8');
  const asked = merge(project(on(stops(1))), fromAe(project(on(stops(1)))), project(on(stops(0.25))));
  assert.deepEqual(((layerOf(asked.doc, LEAF) as unknown as { contents: { stops: GradientStops }[] }).contents[0]?.stops.color[0]?.rgb), [1, 0, 0]);
  assert.deepEqual(codes(asked, 'needs-human'), ['UPDATE_NO_OP']);
});

test('expressions: one a human took off reads as the human\'s, and stays off', () => {
  const m = leafCase({ k: 0, expression: 'time' }, { k: 0 }, { k: 0, expression: 'time' });
  assert.deepEqual(held(m), { k: 0 });
  assert.equal(change(m, KEY).ae, true);
  assert.equal(change(m, KEY).result, 'ae');
});

test('`extra` passes through from ae, and says so once', () => {
  const a = project(shape(LEAF));
  const h = fromAe(a);
  layerOf(h, LEAF).extra = [{ mn: 'ADBE Effect Parade', children: [] }];
  const m = merge(a, h, structuredClone(a));
  assert.deepEqual(layerOf(m.doc, LEAF).extra, [{ mn: 'ADBE Effect Parade', children: [] }]);
  assert.equal(change(m, `${LEAF}/extra`).result, 'ae');
});

test('markers add up: a human\'s stays and what next added joins it', () => {
  const a = project(shape(LEAF));
  const h = fromAe(a);
  layerOf(h, LEAF).markers.push({ t: 5, comment: 'human note' });
  const n = structuredClone(a);
  layerOf(n, LEAF).markers.push({ t: 9, comment: 'cue' });
  const m = merge(a, h, n);
  assert.deepEqual(layerOf(m.doc, LEAF).markers, [{ t: 5, comment: 'human note' }, { t: 9, comment: 'cue' }]);
  assert.equal(change(m, `${LEAF}/markers`).result, 'next');
  const cue = structuredClone(a);
  (cue.comps[0] as Comp).markers.push({ t: 0, comment: 'intro', duration: 30 });
  const c = merge(a, fromAe(a), cue);
  assert.deepEqual((c.doc.comps[0] as Comp).markers, [{ t: 0, comment: 'intro', duration: 30 }]);
  assert.equal(change(c, `${COMP}/markers`).result, 'next');
});

test('P3-9: a changed leaf names the live AE path, past a human\'s item that shifted its neighbours', () => {
  const a = project(shape(LEAF));
  const h = fromAe(a);
  (layerOf(h, LEAF) as unknown as { contents: { opacity: { k: number } }[] }).contents[0 as number] = { ...(layerOf(h, LEAF) as unknown as { contents: { opacity: { k: number } }[] }).contents[0], opacity: { k: 50 } } as { opacity: { k: number } };
  (h.meta.source as { shifted?: unknown }).shifted = { [LEAF]: { 'ADBE Root Vectors Group/ADBE Vector Graphic - Fill:1': ['ADBE Root Vectors Group', 'ADBE Vector Graphic - Fill:2'] } };
  const m = merge(a, h, structuredClone(a));
  assert.deepEqual(change(m, `${LEAF}/contents/0/opacity`).path, ['ADBE Root Vectors Group', 'ADBE Vector Graphic - Fill:2', 'ADBE Vector Fill Opacity']);
  const plain = merge(a, fromAe(a), structuredClone(a));
  assert.equal(plain.doc.meta.source.kind === 'ae' && plain.doc.meta.source.shifted, undefined, 'the merged document says it per entry, and carries no map');
  const moved = leafCase({ k: 0 }, { k: 30 }, { k: 0 });
  assert.deepEqual(change(moved, KEY).path, ['ADBE Transform Group', 'ADBE Rotate Z']);
  assert.deepEqual(Object.keys(change(leafCase({ k: 0 }, { k: 0 }, { k: 45 }), KEY)).sort(), ['ae', 'next', 'path', 'result'], 'on next\'s side as well');
});

test('P3-15: a layer style is a property: next writes it, by the path typed-map gives it', () => {
  const style = (distance: number): Layer => shape(LEAF, { styles: [{ kind: 'dropShadow', color: [0, 0, 0], opacity: 0.5, angle: 90, distance, size: 4, spread: 0 }] });
  const m = merge(project(style(4)), fromAe(project(style(4))), project(style(8)));
  assert.equal((layerOf(m.doc, LEAF).styles[0] as { distance: number }).distance, 8);
  assert.deepEqual(change(m, `${LEAF}/styles/0/distance`), { ae: false, next: true, result: 'next', path: ['ADBE Layer Styles', 'dropShadow/enabled', 'dropShadow/distance'] });
});

test('two-way: no next keeps ae, says what changed, and writes nothing', () => {
  const a = project(shape('gone'), shape(LEAF));
  const h = fromAe(project(shape(LEAF)));
  (layerOf(h, LEAF).transform.rotation as { k: number }).k = 30;
  const m = merge(a, h, null);
  assert.deepEqual(layerOf(m.doc, LEAF).transform.rotation, { k: 30 });
  assert.equal(change(m, KEY).result, 'ae');
  assert.deepEqual(m.doc.merge?.deletedLayers, ['gone']);
  assert.deepEqual(m.doc.merge?.removedLayers, [], 'no next, so nothing is gone from it');
  assert.equal(m.doc.meta.source.kind === 'ae' && m.doc.meta.source.next, undefined, 'P3-2: the ancestor stays what it was');
});

test('the merged document: source, the merge block, its report, and meta.layerBudgetForced', () => {
  const a = project(shape(LEAF));
  a.meta.buildId = 'B1';
  const from = a.meta.source;
  const n = structuredClone(a);
  n.meta.layerBudgetForced = true;
  const m = merge(a, fromAe(a), n, { base: 'B1', aeSha256: 'abc', next: '../work/v2.aeir.json' });
  assert.deepEqual(m.doc.meta.source, { kind: 'ae', appVersion: '26.5', exportedAt: '', base: 'B1', next: '../work/v2.aeir.json', from });
  assert.equal(m.doc.meta.layerBudgetForced, true);
  assert.deepEqual(m.doc.merge, { base: 'B1', aeSha256: 'abc', changed: {}, humanLayers: [], deletedLayers: [], removedLayers: [] });
  assert.ok(m.doc.report.some((i) => i.code === 'MERGE_SUMMARY' && i.stage === 'merge'));
  assert.deepEqual(validate(m.doc, 'merge').filter((i) => i.level === 'error'), []);
  const forced = structuredClone(a);
  forced.meta.layerBudgetForced = true;
  assert.equal(merge(forced, fromAe(forced), structuredClone(a)).doc.meta.layerBudgetForced, true, 'on the ae side too');
  const plain = merge(a, fromAe(a), structuredClone(a));
  assert.equal(plain.doc.merge?.base, 'B1', 'the ae document names its build');
  assert.match(plain.doc.merge?.aeSha256 ?? '', /^[0-9a-f]{64}$/);
});

test('a conflict leaves a document the schema takes, with its markers', () => {
  const m = leafCase(keyed(k(0, 0), k(18, 90)), keyed(k(0, 0), k(24, 90)), keyed(k(0, 0), k(20, 90)));
  assert.deepEqual(validate(m.doc, 'merge').filter((i) => i.level === 'error'), []);
});

// ---------------------------------------------------------------------------- rounds

const HUMAN_LEAF = 'hero/transform/rotation';

interface Round {
  a0: AeirProject;
  ae1: AeirProject;
  n1: AeirProject;
}

/** Round one: the human turned hero (a static), deleted `gone` and added a layer; next re-times nothing of those and fades `other`. */
function roundOne(): Round {
  const a0 = project(shape('hero'), shape('gone'), shape('other'));
  const ae1 = fromAe(project(shape('hero'), shape('other')));
  (layerOf(ae1, 'hero').transform.rotation as { k: number }).k = 30;
  (ae1.comps[0] as Comp).layers.push(shape('ae:HUMAN', { createdBy: { stage: 'ae' } }));
  const n1 = structuredClone(a0);
  (layerOf(n1, 'other').opacity as { k: number }).k = 50;
  return { a0, ae1, n1 };
}

test('two rounds: M1, then ancestor N1, an ae holding M1\'s state and N2: the human\'s value stands and a deletion stays, with no state carried', () => {
  const { a0, ae1, n1 } = roundOne();
  const m1 = merge(a0, ae1, n1, { base: 'B1' }).doc;
  assert.deepEqual(layerOf(m1, 'hero').transform.rotation, { k: 30 });
  assert.deepEqual(layerOf(m1, 'other').opacity, { k: 50 });
  // what AE holds after the update, read against the new ancestor; next leaves the human's leaf alone and changes another
  const ae2 = fromAe(m1, 'B2');
  const n2 = structuredClone(n1);
  (layerOf(n2, 'other').transform.rotation as { k: number }).k = 15;
  const m2 = merge(n1, ae2, n2);
  assert.deepEqual(layerOf(m2.doc, 'hero').transform.rotation, { k: 30 }, 'round two does not revert round one');
  assert.deepEqual(change(m2, HUMAN_LEAF), { ae: true, next: false, result: 'ae', path: ['ADBE Transform Group', 'ADBE Rotate Z'] });
  assert.deepEqual(stack(m2.doc), ['hero', 'other', 'ae:HUMAN'], 'the deletion stays and nothing added it back, though N1 and N2 hold the layer');
  assert.deepEqual(m2.doc.merge?.deletedLayers, ['gone']);
  assert.deepEqual(m2.doc.merge?.humanLayers, ['ae:HUMAN']);
  assert.deepEqual(layerOf(m2.doc, 'other').opacity, { k: 50 }, 'what the update wrote is the ancestor\'s now, and nobody\'s change');
  assert.equal(m2.doc.merge?.changed['other/opacity'], undefined);
  assert.deepEqual(layerOf(m2.doc, 'other').transform.rotation, { k: 15 });
  assert.equal(change(m2, 'other/transform/rotation').result, 'next');
  assert.deepEqual(codes(m2, 'conflict'), []);
});

test('two rounds, a keyed track: the human\'s keys stand, are the human\'s again, and next\'s own stay next\'s', () => {
  const a0 = project(shape('hero', { opacity: keyed(k(0, 0), k(18, 100)) }));
  const ae1 = fromAe(project(shape('hero', { opacity: { keys: [k(0, 0), k(24, 100)], owner: 'human' } })));
  const n1 = structuredClone(a0);
  layerOf(n1, 'hero').transform.scale = keyed(k(0, [80, 80]), k(12, [100, 100])) as Layer['transform']['scale'];
  const m1 = merge(a0, ae1, n1).doc;
  const n2 = structuredClone(n1);
  const m2 = merge(n1, fromAe(m1, 'B2'), n2);
  assert.deepEqual(times(layerOf(m2.doc, 'hero').opacity), [0, 24]);
  assert.equal((layerOf(m2.doc, 'hero').opacity as { owner?: string }).owner, 'human');
  assert.equal(m2.doc.merge?.changed['hero/transform/scale'], undefined, 'Claude\'s keys from update 1 are nobody\'s change in round two');
});

test('two rounds, --prefer ae on a round-one conflict: the human\'s value stands through round two with no conflict left', () => {
  const a0 = project(shape('hero'));
  const ae1 = fromAe(a0);
  (layerOf(ae1, 'hero').transform.rotation as { k: number }).k = 30;
  const n1 = structuredClone(a0);
  (layerOf(n1, 'hero').transform.rotation as { k: number }).k = 45;
  const first = merge(a0, ae1, n1, { prefer: 'ae' });
  assert.deepEqual(layerOf(first.doc, 'hero').transform.rotation, { k: 30 });
  assert.deepEqual(codes(first, 'conflict'), ['MERGE_CONFLICT']);
  const m2 = merge(n1, fromAe(first.doc, 'B2'), structuredClone(n1));
  assert.deepEqual(layerOf(m2.doc, 'hero').transform.rotation, { k: 30 });
  assert.deepEqual(change(m2, HUMAN_LEAF), { ae: true, next: false, result: 'ae', path: ['ADBE Transform Group', 'ADBE Rotate Z'] });
  assert.deepEqual(codes(m2, 'conflict'), []);
});

test('two rounds, control: without --prefer next won round one, AE holds next\'s, and round two has nothing to say', () => {
  const a0 = project(shape('hero'));
  const ae1 = fromAe(a0);
  (layerOf(ae1, 'hero').transform.rotation as { k: number }).k = 30;
  const n1 = structuredClone(a0);
  (layerOf(n1, 'hero').transform.rotation as { k: number }).k = 45;
  const m1 = merge(a0, ae1, n1).doc;
  const m2 = merge(n1, fromAe(m1, 'B2'), structuredClone(n1));
  assert.deepEqual(m2.doc.merge?.changed, {});
});

test('two rounds, removedLayers: what the last merge disabled reads as kept, not as a human\'s, and stays listed', () => {
  const a0 = project(shape('fig:9:9'), shape('hero'));
  const n1 = project(shape('hero'));
  const m1 = merge(a0, fromAe(a0), n1).doc;
  assert.deepEqual(m1.merge?.removedLayers, ['fig:9:9']);
  const ae2 = fromAe(m1, 'B2');
  const m2 = merge(n1, ae2, structuredClone(n1), { removedLayers: m1.merge?.removedLayers as string[] });
  assert.deepEqual(m2.doc.merge?.humanLayers, []);
  assert.deepEqual(m2.doc.merge?.removedLayers, ['fig:9:9']);
  assert.equal(layerOf(m2.doc, 'fig:9:9').ae.enabled, false);
  assert.deepEqual(m2.doc.merge?.changed, {});
  const without = merge(n1, ae2, structuredClone(n1));
  assert.deepEqual(without.doc.merge?.humanLayers, ['fig:9:9'], 'control: without the list it reads as a human\'s, which is why it travels');
});

test('two rounds, removedLayers: a layer next brings back stands in AE, so nothing adds it twice, and it is said', () => {
  const a0 = project(shape('fig:9:9'), shape('hero'));
  const n1 = project(shape('hero'));
  const m1 = merge(a0, fromAe(a0), n1).doc;
  const n2 = project(shape('fig:9:9'), shape('hero'));
  const m2 = merge(n1, fromAe(m1, 'B2'), n2, { removedLayers: ['fig:9:9'] });
  assert.deepEqual(stack(m2.doc), ['fig:9:9', 'hero']);
  assert.deepEqual(m2.doc.merge?.removedLayers, []);
  assert.deepEqual(m2.items.filter((i) => i.code === 'UPDATE_NO_OP').map((i) => i.at), ['fig:9:9']);
});

test('P3-2: ae against the ancestor shows it all on any round: a change the human made after round one reads the same as one before it', () => {
  const { a0, ae1, n1 } = roundOne();
  const m1 = merge(a0, ae1, n1).doc;
  const ae2 = fromAe(m1, 'B2');
  layerOf(ae2, 'other').ae.label = 3;
  const m2 = merge(n1, ae2, structuredClone(n1));
  assert.deepEqual(Object.keys(m2.doc.merge?.changed ?? {}).sort(), ['ae:HUMAN', 'gone', 'hero/transform/rotation', 'other/ae/label']);
});

// ---------------------------------------------------------------------------- what the document cannot hold (P3-30, P3-41), and a person's answers (section 6)

/** An ae document whose second read left rows: AE holds a human's value at each pointer that the document cannot say. */
function notHeldAt(doc: AeirProject, rows: { id: string; pointer: string; members?: string[] }[]): AeirProject {
  (doc.meta.source as { notHeld?: unknown }).notHeld = rows;
  return doc;
}
const rotated = (v: unknown): Layer => {
  const l = shape(LEAF);
  (l.transform as { rotation: unknown }).rotation = v;
  return l;
};

test('P3-30: next over a value the document cannot hold is a conflict kept as AE, on a static and on a track, and --prefer next flips it', () => {
  for (const [a, n] of [[{ k: 0 }, { k: 45 }], [keyed(k(0, 0), k(18, 90)), keyed(k(0, 0), k(20, 90))]] as [unknown, unknown][]) {
    const ae = (): AeirProject => notHeldAt(fromAe(project(rotated(a))), [{ id: LEAF, pointer: '/transform/rotation' }]);
    const kept = merge(project(rotated(a)), ae(), project(rotated(n)));
    assert.deepEqual(held(kept), a, 'AE\'s, which the document reads as the ancestor\'s');
    assert.deepEqual(change(kept, KEY), { ae: true, next: true, result: 'ae', other: n, path: ['ADBE Transform Group', 'ADBE Rotate Z'] });
    assert.deepEqual(codes(kept, 'conflict'), ['MERGE_CONFLICT']);
    assert.equal(layerOf(kept.doc, LEAF).markers.length, 1);
    assert.deepEqual(held(merge(project(rotated(a)), ae(), project(rotated(n)), { prefer: 'ae' })), a, '--prefer ae is the default here');
    const flipped = merge(project(rotated(a)), ae(), project(rotated(n)), { prefer: 'next' });
    assert.deepEqual(held(flipped), n);
    assert.deepEqual(change(flipped, KEY), { ae: true, next: true, result: 'next', other: a, path: ['ADBE Transform Group', 'ADBE Rotate Z'] });
    assert.deepEqual(codes(flipped, 'conflict'), ['MERGE_CONFLICT']);
    assert.match(row(flipped, 'MERGE_CONFLICT').message, /what the human did there is lost/);
    const quiet = merge(project(rotated(a)), ae(), project(rotated(a)));
    assert.deepEqual(change(quiet, KEY), { ae: true, next: false, result: 'ae', path: ['ADBE Transform Group', 'ADBE Rotate Z'] }, 'next left it: the human\'s, with no row');
    assert.deepEqual(codes(quiet, 'conflict'), []);
  }
});

test('P3-41: a row on a field only next holds, a leaf no build wrote, keeps AE\'s too, and the merge finds it by the document\'s pointer alone', () => {
  const grouped = (blend?: string): Layer => shape(LEAF, { contents: [{ id: `${LEAF}#g`, name: 'Group 1', enabled: true, kind: 'group', ...(blend !== undefined ? { blend } : {}), items: [{ id: `${LEAF}#fill`, name: 'Fill 1', enabled: true, kind: 'fill', color: { k: [1, 0, 0] }, opacity: { k: 100 }, fillRule: 1 }] }] });
  const at = `${LEAF}/contents/0/blend`;
  const m = merge(project(grouped()), notHeldAt(fromAe(project(grouped())), [{ id: LEAF, pointer: '/contents/0/blend' }]), project(grouped('MULTIPLY')));
  assert.equal((layerOf(m.doc, LEAF) as unknown as { contents: { blend?: string }[] }).contents[0]?.blend, undefined);
  assert.deepEqual(change(m, at), { ae: true, next: true, result: 'ae', other: 'MULTIPLY', path: ['ADBE Root Vectors Group', 'ADBE Vector Group:1', 'ADBE Vector Blend Mode'] });
  const matchPath = merge(project(grouped()), notHeldAt(fromAe(project(grouped())), [{ id: LEAF, pointer: 'ADBE Root Vectors Group/ADBE Vector Group:1/ADBE Vector Blend Mode' }]), project(grouped('MULTIPLY')));
  assert.equal(change(matchPath, at).result, 'next', 'control: a row on its match path is one the merge never finds, which is why the read names the document\'s pointer');
});

/** A text layer whose document is `doc` on one side: the members a lock can name, and the rest. */
const DOC = { text: 'Hello', font: 'font:inter-regular', size: 24, tracking: 0, leading: 30, justification: 0, runs: [] };
const texted = (over: Record<string, unknown> = {}, track?: unknown): Layer => ({ ...shape(LEAF), kind: 'text', contents: undefined, doc: track ?? { k: { ...DOC, ...over } } }) as unknown as Layer;
const docOf = (r: MergeResult): unknown => (layerOf(r.doc, LEAF) as unknown as { doc: unknown }).doc;
const DOC_AT = `${LEAF}/doc`;

interface Lock {
  rule: string;
  members?: string[];
  h?: Record<string, unknown>; // what AE holds of the document that the IR does say, as the overlay typed it
  n: Record<string, unknown>;
  prefer?: 'ae' | 'next';
  through: boolean; // next's members land, the human's stay in AE
  value: Record<string, unknown>;
}

const LOCKS: Lock[] = [
  { rule: 'Auto Leading locks leading: next\'s text change lands', members: ['autoLeading'], n: { text: 'Hello world' }, through: true, value: { text: 'Hello world' } },
  { rule: 'Auto Leading locks leading: next\'s leading is a conflict', members: ['autoLeading'], n: { leading: 32 }, through: false, value: {} },
  { rule: 'Auto Leading and a leading next changed beside its text: the conflict takes the whole', members: ['autoLeading'], n: { text: 'Hello world', leading: 32 }, through: false, value: {} },
  { rule: 'a box member locks the box: next\'s text change lands', members: ['boxTextSize'], n: { text: 'Hello world' }, through: true, value: { text: 'Hello world' } },
  { rule: 'a box member locks the box: next\'s box is a conflict', members: ['boxAutoFitPolicy'], n: { box: { size: [100, 40], vAlign: 'TOP' } }, through: false, value: {} },
  { rule: 'a member the IR has no field for and no rule couples locks the whole', members: ['fauxBold'], n: { text: 'Hello world' }, through: false, value: {} },
  { rule: 'a row with no members locks the whole', n: { text: 'Hello world' }, through: false, value: {} },
  { rule: 'the human typed a change to the member next changed too: a conflict', members: ['autoLeading'], h: { text: 'Hi' }, n: { text: 'Hello world' }, through: false, value: { text: 'Hi' } },
  { rule: 'the human typed another member: both stand, next\'s and AE\'s', members: ['autoLeading'], h: { size: 30 }, n: { text: 'Hello world' }, through: true, value: { size: 30, text: 'Hello world' } },
  { rule: '--prefer next flips a locked member\'s conflict to next\'s document', members: ['autoLeading'], n: { leading: 32 }, prefer: 'next', through: false, value: { leading: 32 } },
];

for (const l of LOCKS) {
  test(`P3-41, a row on a text document locks what it names: ${l.rule}`, () => {
    const ae = notHeldAt(fromAe(project(texted(l.h))), [{ id: LEAF, pointer: '/doc', ...(l.members !== undefined ? { members: l.members } : {}) }]);
    const m = merge(project(texted()), ae, project(texted(l.n)), l.prefer !== undefined ? { prefer: l.prefer } : {});
    assert.deepEqual(docOf(m), { k: { ...DOC, ...l.value } });
    const entry = change(m, DOC_AT);
    assert.equal(entry.ae, true, 'the human changed it, whatever the document can say');
    assert.equal(entry.next, true);
    if (l.through) {
      assert.equal(entry.result, 'next');
      assert.deepEqual(codes(m, 'conflict'), []);
      assert.equal(row(m, 'HUMAN_MEMBERS_KEPT').level, 'info');
      assert.deepEqual(layerOf(m.doc, LEAF).markers, []);
    } else {
      assert.equal(entry.result, l.prefer === 'next' ? 'next' : 'ae');
      assert.deepEqual(codes(m, 'conflict'), ['MERGE_CONFLICT']);
      assert.equal(codes(m).includes('HUMAN_MEMBERS_KEPT'), false);
    }
  });
}

interface Members {
  rule: string;
  h: Record<string, unknown>; // what the human typed, as the overlay read it
  n: Record<string, unknown>;
  prefer?: 'ae' | 'next';
  merged: boolean; // each side's members stand, and no conflict
  value: Record<string, unknown>;
}

const RUN = [{ start: 0, end: 2, size: 30 }];
const MEMBERS: Members[] = [
  { rule: 'the human\'s size and next\'s words both stand', h: { size: 30 }, n: { text: 'Hello world' }, merged: true, value: { size: 30, text: 'Hello world' } },
  { rule: 'the human\'s tracking and next\'s leading and justification all stand', h: { tracking: 50 }, n: { leading: 32, justification: 2 }, merged: true, value: { tracking: 50, leading: 32, justification: 2 } },
  { rule: 'the human\'s words and next\'s size both stand', h: { text: 'Hi' }, n: { size: 30 }, merged: true, value: { text: 'Hi', size: 30 } },
  { rule: 'a member the human added and one next added both stand', h: { caps: 'ALL' }, n: { fill: [1, 0, 0] }, merged: true, value: { caps: 'ALL', fill: [1, 0, 0] } },
  { rule: '--prefer ae finds no conflict to flip where the members are apart', h: { size: 30 }, n: { text: 'Hello world' }, prefer: 'ae', merged: true, value: { size: 30, text: 'Hello world' } },
  { rule: 'one member changed on both sides: one conflict, next\'s document whole', h: { text: 'Hi' }, n: { text: 'Hello world' }, merged: false, value: { text: 'Hello world' } },
  { rule: 'one member on both sides beside members apart: the conflict takes the whole, the human\'s size with it', h: { text: 'Hi', size: 30 }, n: { text: 'Hello world' }, merged: false, value: { text: 'Hello world' } },
  { rule: 'the human styled part of the text and next changed the words: one conflict', h: { runs: RUN }, n: { text: 'Hello world' }, merged: false, value: { text: 'Hello world' } },
  { rule: 'the human changed the words and next styled part of the text: one conflict', h: { text: 'Hi' }, n: { runs: RUN }, merged: false, value: { runs: RUN } },
  { rule: '--prefer ae flips a conflict of one member to the human\'s document whole', h: { text: 'Hi', size: 30 }, n: { text: 'Hello world' }, prefer: 'ae', merged: false, value: { text: 'Hi', size: 30 } },
];

for (const c of MEMBERS) {
  test(`P3-73, a text document both sides changed: ${c.rule}`, () => {
    const m = merge(project(texted()), fromAe(project(texted(c.h))), project(texted(c.n)), c.prefer !== undefined ? { prefer: c.prefer } : {});
    assert.deepEqual(docOf(m), { k: { ...DOC, ...c.value } });
    const entry = change(m, DOC_AT);
    assert.deepEqual([entry.ae, entry.next], [true, true]);
    if (c.merged) {
      assert.equal(entry.result, 'next');
      assert.equal(entry.other, undefined);
      assert.deepEqual(codes(m, 'conflict'), []);
      assert.deepEqual(layerOf(m.doc, LEAF).markers, []);
      assert.deepEqual(m.items.filter((i) => i.code === 'TEXT_MEMBERS_MERGED').map((i) => [i.level, i.at, i.data]), [['info', DOC_AT, { ae: Object.keys(c.h).sort(), next: Object.keys(c.n).sort() }]]);
    } else {
      assert.equal(entry.result, c.prefer === 'ae' ? 'ae' : 'next');
      assert.deepEqual(codes(m, 'conflict'), ['MERGE_CONFLICT']);
      assert.equal(codes(m).includes('TEXT_MEMBERS_MERGED'), false);
    }
  });
}

test('P3-73: an expression on the document, keys on it, or a member the IR does not type keep it one value', () => {
  const expr = (over: Record<string, unknown>): unknown => ({ k: { ...DOC, ...over }, expression: 'value' });
  const withExpression = merge(project(texted({}, expr({}))), fromAe(project(texted({}, expr({ size: 30 })))), project(texted({}, expr({ text: 'Hello world' }))));
  assert.equal(codes(withExpression).includes('TEXT_MEMBERS_MERGED'), false, 'an expression');
  const keys = (over: Record<string, unknown>): unknown => ({ keys: [k(0, { ...DOC }), k(30, { ...DOC, ...over })] });
  const keyed = merge(project(texted({}, keys({}))), fromAe(project(texted({}, keys({ size: 30 })))), project(texted({}, keys({ text: 'Hello world' }))));
  assert.equal(codes(keyed).includes('TEXT_MEMBERS_MERGED'), false, 'keys');
  const untyped = merge(project(texted()), fromAe(project(texted({ size: 30 }))), project(texted({ text: 'Hello world', wobble: 1 })));
  assert.equal(codes(untyped).includes('TEXT_MEMBERS_MERGED'), false, 'a member no TEXT_FIELDS names');
  assert.deepEqual(codes(untyped, 'conflict'), ['MERGE_CONFLICT']);
});

test('P3-41: keys on a text document lock the whole of it, whatever a row names', () => {
  const keys = { keys: [k(0, { ...DOC }), k(30, { ...DOC, text: 'Bye' })] };
  const ae = notHeldAt(fromAe(project(texted({}, keys))), [{ id: LEAF, pointer: '/doc', members: ['autoLeading'] }]);
  const m = merge(project(texted({}, keys)), ae, project(texted({}, { keys: [k(0, { ...DOC, text: 'Hello world' }), k(30, { ...DOC, text: 'Bye' })] })));
  assert.deepEqual(codes(m, 'conflict'), ['MERGE_CONFLICT']);
  assert.equal(change(m, DOC_AT).result, 'ae');
});

test('section 6: --resolve answers a conflict by its pointer, beside --prefer, on every kind of conflict', () => {
  const two = (rotation: unknown, opacity: unknown): Layer => {
    const l = rotated(rotation);
    l.opacity = opacity as Layer['opacity'];
    return l;
  };
  const a = project(two({ k: 0 }, { k: 100 }));
  const h = fromAe(project(two({ k: 30 }, { k: 50 })));
  const n = project(two({ k: 45 }, { k: 80 }));
  const m = merge(a, h, n, { resolve: { [KEY]: 'ae' } });
  assert.deepEqual(held(m), { k: 30 }, 'the answer');
  assert.deepEqual(layerOf(m.doc, LEAF).opacity, { k: 80 }, 'the default for the one not answered');
  assert.deepEqual(m.items.filter((i) => i.level === 'conflict').map((i) => [i.at, (i.data as { kept: string }).kept]).sort(), [[`${LEAF}/opacity`, 'next'], [KEY, 'ae']]);
  const both = merge(a, h, n, { prefer: 'ae', resolve: { [`${LEAF}/opacity`]: 'next' } });
  assert.deepEqual([held(both), layerOf(both.doc, LEAF).opacity], [{ k: 30 }, { k: 80 }], 'an answer beats --prefer, and --prefer takes the rest');
  // what --prefer cannot flip, an answer does: a human's label (11.3), keys against a static, the same keys on both sides, a value the document cannot hold
  const labeled = fromAe(project(shape(LEAF)));
  layerOf(labeled, LEAF).ae.label = 3;
  const relabeled = project(shape(LEAF));
  layerOf(relabeled, LEAF).ae.label = 5;
  assert.equal(layerOf(merge(project(shape(LEAF)), labeled, relabeled, { prefer: 'next' }).doc, LEAF).ae.label, 3, '--prefer does not flip the human\'s');
  const rename = merge(project(shape(LEAF)), labeled, relabeled, { resolve: { [`${LEAF}/ae/label`]: 'next' } });
  assert.equal(layerOf(rename.doc, LEAF).ae.label, 5);
  assert.equal(change(rename, `${LEAF}/ae/label`).other, 3);
  const keyedStatic = leafCase({ k: 0 }, keyed(k(0, 0), k(18, 90)), { k: 45 }, { resolve: { [KEY]: 'next' } });
  assert.deepEqual(held(keyedStatic), { k: 45 });
  assert.deepEqual(codes(keyedStatic, 'conflict'), ['HUMAN_KEYS_OVERRIDDEN']);
  const sameKeys = leafCase(keyed(k(0, 0), k(18, 90)), keyed(k(0, 0), k(24, 90)), keyed(k(0, 0), k(20, 90)), { resolve: { [KEY]: 'next' } });
  assert.deepEqual(times(held(sameKeys)), [0, 20]);
  const lockedDoc = merge(project(texted()), notHeldAt(fromAe(project(texted())), [{ id: LEAF, pointer: '/doc' }]), project(texted({ text: 'Hello world' })), { resolve: { [DOC_AT]: 'next' } });
  assert.deepEqual(docOf(lockedDoc), { k: { ...DOC, text: 'Hello world' } });
  for (const r of [m, both, rename, keyedStatic, sameKeys, lockedDoc]) assert.deepEqual(codes(r, 'error'), []);
});

test('section 6: an answer to a pointer that is no conflict of this merge is refused, naming the conflicts there are', () => {
  const m = leafCase({ k: 0 }, { k: 30 }, { k: 45 }, { resolve: { [`${LEAF}/opacity`]: 'ae', [KEY]: 'next' } });
  assert.deepEqual(m.items.filter((i) => i.level === 'error').map((i) => [i.code, i.at]), [['MERGE_RESOLVE_INVALID', `${LEAF}/opacity`]]);
  assert.deepEqual((row(m, 'MERGE_RESOLVE_INVALID').data as { conflicts: string[] }).conflicts, [KEY]);
  const quiet = leafCase({ k: 0 }, { k: 30 }, { k: 0 }, { resolve: { [KEY]: 'next' } });
  assert.deepEqual(codes(quiet, 'error'), ['MERGE_RESOLVE_INVALID'], 'a leaf only one side changed is no conflict');
});

// ---------------------------------------------------------------------------- group E of attack-2: rules no test held

test('11.3 keys pair by ordinal: a key moved to its neighbour\'s value on a list of one length is no deletion, on either side and at every key', () => {
  const ANC = [0, 50, 100, 150];
  const list = (vals: (number | null)[]): { keys: Keyframe<unknown>[] } => keyed(...vals.flatMap((v, i) => (v === null ? [] : [k(i * 10, v)])));
  for (const collider of ['ae', 'next'] as const) {
    for (let i = 0; i <= 2; i++) {
      for (let j = 0; j <= 3; j++) {
        if (j === i) continue;
        const c = ANC.map((v, x) => (x === i ? (ANC[i + 1] as number) : v)), o = ANC.map((v, x) => (x === j ? v + 7 : v));
        const want = ANC.map((v, x) => (x === i ? (ANC[i + 1] as number) : x === j ? v + 7 : v));
        const [h, n] = collider === 'ae' ? [c, o] : [o, c];
        const m = leafCase(list(ANC), list(h), list(n));
        const label = `${collider} sets key ${i} to key ${i + 1}'s value, the other moves key ${j}`;
        assert.equal(change(m, KEY).result, 'perKey', label);
        assert.deepEqual(codes(m).filter((x) => x !== 'MERGE_SUMMARY'), ['KEYS_MERGED'], label);
        assert.deepEqual(held(m), { ...list(want), owner: 'human' }, label);
      }
    }
  }
  // one key fewer is a real deletion, read by value: the side that deleted key i keeps it deleted, and the other side's key 0 lands
  for (const deleter of ['ae', 'next'] as const) {
    for (const i of [1, 2]) {
      const d = ANC.map((v, x) => (x === i ? null : v)), o = ANC.map((v, x) => (x === 0 ? v + 7 : v));
      const [h, n] = deleter === 'ae' ? [d, o] : [o, d];
      const m = leafCase(list(ANC), list(h), list(n));
      assert.equal(change(m, KEY).result, 'perKey', `${deleter} deletes key ${i}`);
      assert.deepEqual(times(held(m)), [0, 10, 20, 30].filter((_, x) => x !== i), `${deleter} deletes key ${i}`);
      assert.deepEqual((held(m) as { keys: { v: number }[] }).keys.map((x) => x.v), [7, 50, 100, 150].filter((_, x) => x !== i), `${deleter} deletes key ${i}`);
    }
  }
  // a hold, two keys of one value: an end deletion stays one, and the key that holds its own value is no interior deletion
  const HOLD = [0, 50, 50, 150];
  const m = leafCase(list(HOLD), list([0, 50, 50, null]), list([0, 57, 50, 150]));
  assert.equal(change(m, KEY).result, 'perKey', 'next\'s key 1 and the human\'s end deletion are apart');
  assert.deepEqual((held(m) as { keys: Keyframe<number>[] }).keys.map((x) => [x.t, x.v]), [[0, 0], [10, 57], [20, 50]]);
});

test('P3-9: a raw effect\'s param names its live path by its place among the effects, as AE counts them from 1', () => {
  const raw = (v: number): unknown => ({ kind: 'raw', matchName: 'ADBE Gaussian Blur 2', params: [{ matchName: 'ADBE Gaussian Blur 2-0001', value: { k: v } }] });
  const fill = (v: number): unknown => ({ kind: 'fill', color: { k: [1, 0, 0] }, opacity: { k: v } });
  const on = (effects: unknown[]): Layer => shape(LEAF, { effects });
  const first = merge(project(on([raw(5)])), fromAe(project(on([raw(5)]))), project(on([raw(9)])));
  assert.deepEqual(change(first, `${LEAF}/effects/0/params/0/value`).path, ['ADBE Effect Parade', 'ADBE Gaussian Blur 2:1', 'ADBE Gaussian Blur 2-0001']);
  const below = merge(project(on([fill(1), raw(5)])), fromAe(project(on([fill(1), raw(5)]))), project(on([fill(1), raw(9)])));
  assert.deepEqual(change(below, `${LEAF}/effects/1/params/0/value`).path, ['ADBE Effect Parade', 'ADBE Gaussian Blur 2:2', 'ADBE Gaussian Blur 2-0001'], 'next\'s side');
  const human = merge(project(on([fill(1), raw(5)])), fromAe(project(on([fill(1), raw(7)]))), project(on([fill(1), raw(5)])));
  assert.deepEqual(change(human, `${LEAF}/effects/1/params/0/value`).path, ['ADBE Effect Parade', 'ADBE Gaussian Blur 2:2', 'ADBE Gaussian Blur 2-0001'], 'ae\'s side');
  const typed = merge(project(on([raw(5), fill(1)])), fromAe(project(on([raw(5), fill(1)]))), project(on([raw(5), fill(0.5)])));
  assert.deepEqual(change(typed, `${LEAF}/effects/1/opacity`).path, ['ADBE Effect Parade', 'ADBE Fill:2', 'ADBE Fill-0005'], 'a typed effect second, the same count');
});

test('a separated Position against a joint one, either way round, and both separated over a joint ancestor read per axis', () => {
  const on = (position: unknown): Layer => shape(LEAF, { transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position } });
  const at = `${LEAF}/transform/position`;
  const pos = (m: MergeResult): unknown => layerOf(m.doc, LEAF).transform.position;
  const sepX = { separated: true, x: keyed(k(0, 10), k(20, 200)), y: { k: 20 } };
  // (a) the human separated and keyed X, next moved the joint value
  const a = merge(project(on({ k: [10, 20] })), fromAe(project(on(sepX))), project(on({ k: [30, 20] })));
  assert.deepEqual(pos(a), sepX);
  assert.deepEqual(change(a, at), { ae: true, next: true, result: 'ae', other: { k: [30, 20] }, path: ['ADBE Transform Group', 'ADBE Position'] });
  assert.deepEqual(a.items.filter((i) => i.code !== 'MERGE_SUMMARY').map((i) => [i.level, i.code, i.at]), [['needs-human', 'UPDATE_NO_OP', at]]);
  assert.deepEqual(layerOf(a.doc, LEAF).markers, []);
  // (b) the human moved the joint value, next separated
  const b = merge(project(on({ k: [10, 20] })), fromAe(project(on({ k: [40, 20] }))), project(on({ separated: true, x: { k: 10 }, y: { k: 20 } })));
  assert.deepEqual(pos(b), { k: [40, 20] });
  assert.equal(change(b, at).result, 'ae');
  assert.deepEqual(codes(b, 'needs-human'), ['UPDATE_NO_OP']);
  // (c) next separated, the human left it
  const c = merge(project(on({ k: [10, 20] })), fromAe(project(on({ k: [10, 20] }))), project(on({ separated: true, x: { k: 30 }, y: { k: 20 } })));
  assert.deepEqual(pos(c), { k: [10, 20] });
  assert.equal(change(c, at).result, 'base');
  assert.deepEqual(codes(c, 'needs-human'), ['UPDATE_NO_OP']);
  // (d) both separated over a joint ancestor: each axis as the all-separated path reads it, so the human's keyed X stands (alsoFound 1)
  const d1 = merge(project(on({ k: [10, 20] })), fromAe(project(on(sepX))), project(on({ separated: true, x: { k: 30 }, y: { k: 20 } })));
  assert.deepEqual((pos(d1) as { x: unknown }).x, { keys: [k(0, 10), k(20, 200)], owner: 'human' });
  assert.deepEqual(d1.items.filter((i) => i.level === 'conflict').map((i) => [i.code, i.at]), [['KEYED_NOT_UPDATED', `${at}/x`]]);
  const d2 = merge(project(on({ k: [10, 20] })), fromAe(project(on(sepX))), project(on({ separated: true, x: keyed(k(0, 10), k(20, 150)), y: { k: 20 } })));
  assert.deepEqual((pos(d2) as { x: unknown }).x, { keys: [k(0, 10), k(20, 200)], owner: 'human' });
  assert.deepEqual(d2.items.filter((i) => i.level === 'conflict').map((i) => [i.code, i.at]), [['HUMAN_KEYS_KEPT', `${at}/x`]]);
  const d3 = merge(project(on({ k: [10, 20] })), fromAe(project(on({ separated: true, x: { k: 10 }, y: { k: 20 } }))), project(on({ separated: true, x: { k: 10 }, y: { k: 50 } })));
  assert.deepEqual(pos(d3), { separated: true, x: { k: 10 }, y: { k: 50 } }, 'the human only separated, next moved Y: next\'s Y lands');
  assert.equal(change(d3, `${at}/y`).result, 'next');
  // control: all three separated reads per axis, as it did
  const sep = (x: unknown, y: unknown): unknown => ({ separated: true, x, y });
  const all = merge(project(on(sep({ k: 10 }, { k: 20 }))), fromAe(project(on(sepX))), project(on(sep({ k: 30 }, { k: 20 }))));
  assert.deepEqual(all.items.filter((i) => i.level === 'conflict').map((i) => [i.code, i.at]), [['KEYED_NOT_UPDATED', `${at}/x`]]);
});

/** A comp's settings by hand: each of them and the value a side moves it to. */
const COMP_SETTINGS: [keyof Comp, unknown][] = [
  ['name', 'Renamed'],
  ['folder', 'cl:FOLDER2'],
  ['comment', 'a note'],
  ['label', 4],
  ['width', 640],
  ['height', 480],
  ['fps', 24],
  ['durationFrames', 90],
  ['bgColor', [1, 1, 1]],
  ['workArea', [0, 30]],
  ['hideShyLayers', true],
];

test('P3-15: every comp setting next changes is said and kept from AE, every one AE changed is AE\'s, and the table holds the schema\'s every one', () => {
  const schema = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', '..', 'src', 'ir', 'schema.json'), 'utf8')) as { $defs: Record<string, { properties: Record<string, unknown> }> };
  const fields = Object.keys(schema.$defs['Comp']?.properties ?? {}).filter((f) => !['id', 'layers', 'markers', 'origin', 'extra'].includes(f)).sort();
  assert.deepEqual(COMP_SETTINGS.map(([f]) => f).sort(), fields, 'a setting the schema added is one this table and the merge must name');
  const base = (): AeirProject => project(shape(LEAF));
  const set = (doc: AeirProject, f: keyof Comp, v: unknown): AeirProject => {
    (doc.comps[0] as unknown as Record<string, unknown>)[f] = v;
    return doc;
  };
  for (const [f, v] of COMP_SETTINGS) {
    const at = `${COMP}/${f}`;
    const asked = merge(base(), fromAe(base()), set(base(), f, v));
    assert.deepEqual((asked.doc.comps[0] as unknown as Record<string, unknown>)[f], (base().comps[0] as unknown as Record<string, unknown>)[f], `${f}: AE keeps its own`);
    assert.deepEqual(change(asked, at), { ae: false, next: true, result: 'base', other: v }, f);
    assert.deepEqual(asked.items.filter((i) => i.level === 'needs-human').map((i) => [i.code, i.at]), [['UPDATE_NO_OP', at]], f);
    const human = merge(base(), fromAe(set(base(), f, v)), base());
    assert.deepEqual(change(human, at), { ae: true, next: false, result: 'ae' }, f);
    assert.deepEqual(codes(human, 'needs-human'), [], f);
    const other = f === 'name' || f === 'comment' || f === 'folder' ? `${String(v)}2` : typeof v === 'number' ? v + 1 : typeof v === 'boolean' ? v : Array.isArray(v) ? v.map((x) => (x as number) / 2) : v;
    if (typeof v !== 'boolean') {
      const both = merge(base(), fromAe(set(base(), f, v)), set(base(), f, other));
      assert.deepEqual(change(both, at), { ae: true, next: true, result: 'ae', other }, f);
      assert.deepEqual(codes(both, 'needs-human'), ['UPDATE_NO_OP'], f);
    }
    const same = merge(base(), fromAe(set(base(), f, v)), set(base(), f, v));
    assert.deepEqual(change(same, at), { ae: true, next: true, result: 'ae' }, `${f}: both made one change, so nothing is owed (alsoFound 2b)`);
    assert.deepEqual(codes(same, 'needs-human'), [], f);
  }
});

test('markers add up: one both sides added is held once, on a layer, on a comp and on a layer the human slid, and one the human deleted stays deleted', () => {
  const a = project(shape(LEAF));
  const h = fromAe(a);
  layerOf(h, LEAF).markers.push({ t: 9, comment: 'cue' });
  const n = structuredClone(a);
  layerOf(n, LEAF).markers.push({ t: 9, comment: 'cue' });
  const m = merge(a, h, n);
  assert.deepEqual(layerOf(m.doc, LEAF).markers, [{ t: 9, comment: 'cue' }]);
  assert.equal(change(m, `${LEAF}/markers`).result, 'ae');
  const hc = fromAe(a);
  (hc.comps[0] as Comp).markers.push({ t: 3, comment: 'intro' });
  const nc = structuredClone(a);
  (nc.comps[0] as Comp).markers.push({ t: 3, comment: 'intro' });
  const c = merge(a, hc, nc);
  assert.deepEqual((c.doc.comps[0] as Comp).markers, [{ t: 3, comment: 'intro' }]);
  assert.equal(change(c, `${COMP}/markers`).result, 'ae');
  const slid = fromAe(project(shape(LEAF, { startTime: 15, inPoint: 15, outPoint: 75, markers: [{ t: 24, comment: 'cue' }] })));
  const s = merge(a, slid, n);
  assert.deepEqual(layerOf(s.doc, LEAF).markers, [{ t: 24, comment: 'cue' }], 'the human\'s, where the human holds it');
  const old = project(shape(LEAF, { markers: [{ t: 4, comment: 'old' }] }));
  const kept = structuredClone(old);
  layerOf(kept, LEAF).markers.push({ t: 12, comment: 'new' });
  const d = merge(old, fromAe(project(shape(LEAF))), kept);
  assert.deepEqual(layerOf(d.doc, LEAF).markers, [{ t: 12, comment: 'new' }], 'old is not back, and new joins');
  // both removed one marker: nothing to write, so nothing owed (alsoFound 2c)
  const gone = merge(old, fromAe(project(shape(LEAF))), project(shape(LEAF)));
  assert.deepEqual(codes(gone, 'needs-human'), []);
  assert.deepEqual(change(gone, `${LEAF}/markers`), { ae: true, next: true, result: 'ae' });
  const onlyNext = merge(old, fromAe(old), project(shape(LEAF)));
  assert.deepEqual(onlyNext.items.filter((i) => i.code === 'UPDATE_NO_OP').map((i) => i.at), [`${LEAF}/markers`], 'control: next alone removed it, which no op does');
});

test('P3-10: next\'s keys on a layer the human stretched carry speeds per comp second, both ways, and next\'s stretch carries the human\'s', () => {
  const ease = (speed: number): Keyframe<unknown>['ae'] => ({ interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed, influence: 33 }], easeOut: [{ speed, influence: 33 }] });
  const on = (over: Record<string, unknown>, r: unknown): Layer => {
    const l = shape(LEAF, over);
    (l.transform as { rotation: unknown }).rotation = r;
    return l;
  };
  const anc = keyed(k(0, 0, ease(0)), k(30, 90, ease(20)), k(60, 180, ease(0)));
  for (const stretch of [200, 50]) {
    const r = stretch / 100;
    const stretched = (s1: number, v0 = 0): unknown => keyed(k(0, v0, ease(0)), k(30 * r, 90, ease(s1 / r)), k(60 * r, 180, ease(0)));
    const ae = fromAe(project(on({ stretch, outPoint: 60 * r }, stretched(20))));
    const next = project(on({}, keyed(k(0, 0, ease(0)), k(30, 90, ease(40)), k(60, 180, ease(0)))));
    const m = merge(project(on({}, anc)), ae, next);
    assert.equal(change(m, KEY).result, 'next', `stretch ${stretch}`);
    const key1 = (held(m) as { keys: Keyframe<unknown>[] }).keys[1] as Keyframe<unknown>;
    assert.equal(key1.t, 30 * r, `stretch ${stretch}`);
    assert.equal(key1.ae?.easeIn[0]?.speed, 40 / r, `stretch ${stretch}: 40 per comp second on a layer at ${stretch}`);
    const both = merge(project(on({}, anc)), fromAe(project(on({ stretch, outPoint: 60 * r }, stretched(20, 5)))), next);
    assert.equal(change(both, KEY).result, 'perKey', `stretch ${stretch}, per key`);
    assert.equal(((held(both) as { keys: Keyframe<unknown>[] }).keys[1] as Keyframe<unknown>).ae?.easeIn[0]?.speed, 40 / r, `stretch ${stretch}, per key`);
  }
  // the human re-eased key 1 at 100, and next stretched the layer to 200: the human's key goes with the layer, its speed per comp second halved
  const human = fromAe(project(on({}, keyed(k(0, 0, ease(0)), k(30, 90, ease(60)), k(60, 180, ease(0))))));
  const m = merge(project(on({}, anc)), human, project(on({ stretch: 200, outPoint: 120 }, keyed(k(0, 0, ease(0)), k(60, 90, ease(10)), k(120, 180, ease(0))))));
  assert.equal(change(m, `${LEAF}/stretch`).result, 'next');
  assert.equal(change(m, KEY).result, 'ae');
  const k1 = (held(m) as { keys: Keyframe<unknown>[] }).keys[1] as Keyframe<unknown>;
  assert.deepEqual([k1.t, k1.ae?.easeIn[0]?.speed], [60, 30]);
});

test('P3-15: next\'s parent, set, changed or taken off, writes, and a human\'s stands', () => {
  const trio = (parent?: string): AeirProject => project(shape('p'), shape('q'), shape(LEAF, parent !== undefined ? { parent } : {}));
  for (const [from, to] of [[undefined, 'p'], ['p', 'q'], ['p', undefined]] as [string | undefined, string | undefined][]) {
    const m = merge(trio(from), fromAe(trio(from)), trio(to));
    assert.equal(layerOf(m.doc, LEAF).parent, to, `${from ?? 'none'} to ${to ?? 'none'}`);
    assert.deepEqual(change(m, `${LEAF}/parent`), { ae: false, next: true, result: 'next' }, `${from ?? 'none'} to ${to ?? 'none'}`);
    assert.deepEqual(codes(m, 'needs-human'), [], `${from ?? 'none'} to ${to ?? 'none'}`);
  }
  const human = merge(trio('p'), fromAe(trio('q')), trio(undefined));
  assert.equal(layerOf(human.doc, LEAF).parent, 'q', 'a human\'s reparenting is the human\'s (11.3)');
  assert.equal(change(human, `${LEAF}/parent`).result, 'ae');
});

test('alsoFound 2: one change on both sides is nothing to write, so no no-op is owed: a blend and an expression', () => {
  const a = project(shape(LEAF));
  const h = fromAe(a);
  layerOf(h, LEAF).blend = 'MULTIPLY';
  const n = structuredClone(a);
  layerOf(n, LEAF).blend = 'MULTIPLY';
  const blend = merge(a, h, n);
  assert.deepEqual(change(blend, `${LEAF}/blend`), { ae: true, next: true, result: 'ae' });
  assert.deepEqual(codes(blend, 'needs-human'), []);
  const expr = leafCase({ k: 0 }, { k: 0, expression: 'time * 10' }, { k: 0, expression: 'time * 10' });
  assert.deepEqual(change(expr, KEY), { ae: true, next: true, result: 'ae', path: ['ADBE Transform Group', 'ADBE Rotate Z'] });
  assert.deepEqual(codes(expr, 'needs-human'), []);
  const differ = leafCase({ k: 0 }, { k: 0, expression: 'time * 10' }, { k: 0, expression: 'time * 20' });
  assert.deepEqual(codes(differ, 'needs-human'), ['UPDATE_NO_OP'], 'control: two expressions, and no op writes next\'s');
});
