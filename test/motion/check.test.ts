// The harness of src/motion/check.ts must be able to fail (contract section 4): every compared field is pushed past its
// tolerance here and has to fail with its name and tier, and a change inside the tolerance has to pass. The documents come from
// a real build and a real run in the fake, on a few cells of the matrix.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { buildAndRun, REPO, type BuiltRun } from '../fake-ae/test-helpers.ts';
import type { AeEase, AeKeyData, ExportDoc, Keyframe, PropertyGroup, RawProperty, Snapshot } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, clampHandle, derivedNoise, eq15, eqAeNumber, eqTangent } from '../../src/motion/check.ts';
import { buildEaseMatrix } from './build-ease-matrix.ts';

const CELLS = [
  '1D Rotation cubic inSine', '1D Rotation linear', '1D Opacity hold', 'Scale ae', 'Scale cubic inExpo', 'COLOR Fill custom', 'SHAPE Path custom', 'Spatial Position custom',
  'Spatial Group Position custom', 'Time Remap ae', 'Effect Shadow Opacity custom', 'TEXT_DOCUMENT hold', 'Roving extra', 'Asymmetric flags extra', 'Zero-delta dimension extra',
  'Smooth bake extra', 'Hold both sides extra', 'Selector Start cubic inSine', 'Selector End custom', 'Selector Offset ae',
];

let built: BuiltRun;
let actual: ExportDoc;

before(() => {
  const doc = buildEaseMatrix();
  doc.comps[0]!.layers = doc.comps[0]!.layers.filter((l) => CELLS.includes(l.name));
  assert.equal(doc.comps[0]!.layers.length, CELLS.length);
  built = buildAndRun(doc);
  actual = channelPrecision(built.run.export);
});
after(() => built.cleanup());

// the rows here move what AE stored and not what AE played, a state AE cannot be in, so the played tier stays out of this file's verdicts:
// test/motion/played.test.ts holds that tier to its own failures, and the first test below reads it whole
const check = (a: ExportDoc = actual, snapshot: Snapshot = built.snapshot, run = built.run.run): ReturnType<typeof checkEases> => {
  const r = checkEases({ snapshot, expected: built.expected, actual: a, run });
  const failures = r.failures.filter((f) => f.tier !== 'played');
  return { ...r, failures, pass: r.tracks > 0 && failures.length === 0 && r.uncompared.length === 0 };
};

function leafOf(doc: ExportDoc, layer: string, mn: string): RawProperty {
  for (const comp of doc.comps) {
    const l = comp.layers.find((x) => x.identity.name === layer);
    if (!l) continue;
    const stack: PropertyGroup[] = [l.props];
    while (stack.length > 0) {
      for (const c of (stack.pop() as PropertyGroup).children) {
        if (c.mn === mn && !Array.isArray((c as PropertyGroup).children)) return c as RawProperty;
        if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
      }
    }
  }
  throw new Error(`no leaf ${mn} on ${layer}`);
}

const key = (leaf: RawProperty, k: number): Keyframe<unknown> & { ae: AeKeyData } => (leaf.keys as (Keyframe<unknown> & { ae: AeKeyData })[])[k] as Keyframe<unknown> & { ae: AeKeyData };

test('the run it all starts from passes, and it compared every tier', () => {
  const c = checkEases({ snapshot: built.snapshot, expected: built.expected, actual, run: built.run.run });
  assert.deepEqual(c.failures, []);
  assert.equal(c.pass, true);
  for (const tier of ['bit', 'handle', 'readback', 'exact', 'played'] as const) assert.ok(c.byTier[tier] > 0, tier);
  assert.equal(c.tracks, CELLS.length);
});

const ROTATE = ['1D Rotation cubic inSine', 'ADBE Rotate Z'] as const;
const POSITION = ['Spatial Position custom', 'ADBE Position'] as const;

interface Mutation {
  name: string;
  at: readonly [string, string];
  mutate: (l: RawProperty) => void;
  field: string;
  tier: 'bit' | 'handle' | 'readback' | 'exact';
}

// every row of the "What is compared" table of contract section 4
const FAILS: Mutation[] = [
  { name: 'key count', at: ROTATE, mutate: (l) => void l.keys?.pop(), field: 'keys', tier: 'exact' },
  { name: 't past 1e-4 s', at: ROTATE, mutate: (l) => { key(l, 1).t += 2e-4; }, field: 't', tier: 'readback' },
  { name: 'v past 1e-3 relative', at: ROTATE, mutate: (l) => { key(l, 1).v = 40 * 1.0011; }, field: 'v', tier: 'readback' },
  { name: 'a color past 1/255', at: ['COLOR Fill custom', 'ADBE Vector Fill Color'], mutate: (l) => { (key(l, 1).v as number[])[0]! += 2 / 255; }, field: 'v', tier: 'readback' },
  { name: 'a path vertex past 1e-3', at: ['SHAPE Path custom', 'ADBE Vector Shape'], mutate: (l) => { (key(l, 1).v as { v: number[][] }).v[2]![0]! += 2e-3; }, field: 'v', tier: 'readback' },
  { name: 'a path tangent past 1e-3', at: ['SHAPE Path custom', 'ADBE Vector Shape'], mutate: (l) => { (key(l, 1).v as { o: number[][] }).o[1]![1]! += 2e-3; }, field: 'v', tier: 'readback' },
  { name: 'the text of a document', at: ['TEXT_DOCUMENT hold', 'ADBE Text Document'], mutate: (l) => { (key(l, 1).v as { text: string }).text = 'Tw0'; }, field: 'v', tier: 'readback' },
  { name: 'interpIn', at: ROTATE, mutate: (l) => { key(l, 1).ae.interpIn = 'LINEAR'; }, field: 'interpIn', tier: 'exact' },
  { name: 'interpOut', at: ROTATE, mutate: (l) => { key(l, 0).ae.interpOut = 'HOLD'; }, field: 'interpOut', tier: 'exact' },
  { name: 'hold: true read as LINEAR', at: ['1D Opacity hold', 'ADBE Opacity'], mutate: (l) => { key(l, 0).ae.interpOut = 'LINEAR'; }, field: 'hold', tier: 'exact' },
  { name: 'ease list length', at: ['Scale ae', 'ADBE Scale'], mutate: (l) => void key(l, 0).ae.easeOut.pop(), field: 'easeOut.length', tier: 'exact' },
  { name: 'BEZIER speed in the 15th digit', at: ['Scale ae', 'ADBE Scale'], mutate: (l) => { key(l, 0).ae.easeOut[2]!.speed = 12.5000000000001; }, field: 'speedOut[2]', tier: 'bit' },
  { name: 'BEZIER influence in the 15th digit', at: ROTATE, mutate: (l) => { key(l, 1).ae.easeIn[0]!.influence += 1e-11; }, field: 'influenceIn[0]', tier: 'bit' },
  { name: 'BEZIER influence one ulp off that AE\'s percent trip does not explain', at: ['Scale ae', 'ADBE Scale'], mutate: (l) => { const e = key(l, 0).ae.easeOut[2]!; e.influence = e.influence * (1 + 2 ** -51); }, field: 'influenceOut[2]', tier: 'bit' },
  { name: 'a written side beside a roving key: roving on leaves it alone (p16 h)', at: ['Roving extra', 'ADBE Position'], mutate: (l) => { key(l, 0).ae.easeOut[0]!.influence = 19.637; }, field: 'influenceOut[0]', tier: 'bit' },
  { name: 'a LINEAR side past 1e-3 relative', at: ['1D Rotation linear', 'ADBE Rotate Z'], mutate: (l) => { key(l, 0).ae.easeOut[0]!.speed = 60 * 1.0011; }, field: 'speedOut[0]', tier: 'readback' },
  { name: 'a HOLD side influence', at: ['1D Opacity hold', 'ADBE Opacity'], mutate: (l) => { key(l, 0).ae.easeOut[0]!.influence = 40; }, field: 'influenceOut[0]', tier: 'readback' },
  { name: 'tanOut, one float32 step off', at: POSITION, mutate: (l) => { key(l, 0).ae.tanOut![1]! += 1e-5; }, field: 'tanOut[1]', tier: 'bit' },
  { name: 'tanIn, one float32 step off', at: POSITION, mutate: (l) => { key(l, 1).ae.tanIn![0]! += 1e-5; }, field: 'tanIn[0]', tier: 'bit' },
  { name: 'temporalContinuous', at: ['Asymmetric flags extra', 'ADBE Position'], mutate: (l) => { key(l, 1).ae.temporalContinuous = false; }, field: 'temporalContinuous', tier: 'exact' },
  { name: 'temporalAutoBezier', at: ['Smooth bake extra', 'ADBE Rotate Z'], mutate: (l) => { key(l, 3).ae.temporalAutoBezier = false; }, field: 'temporalAutoBezier', tier: 'exact' },
  { name: 'spatialContinuous', at: ['Asymmetric flags extra', 'ADBE Position'], mutate: (l) => { key(l, 1).ae.spatialContinuous = false; }, field: 'spatialContinuous', tier: 'exact' },
  { name: 'spatialAutoBezier', at: POSITION, mutate: (l) => { key(l, 0).ae.spatialAutoBezier = true; }, field: 'spatialAutoBezier', tier: 'exact' },
  { name: 'roving', at: ['Roving extra', 'ADBE Position'], mutate: (l) => { key(l, 1).ae.roving = false; }, field: 'roving', tier: 'exact' },
  { name: 'the side of a roving row that faces away from it', at: ['Roving extra', 'ADBE Position'], mutate: (l) => { key(l, 0).ae.easeIn[0]!.influence = 7; }, field: 'influenceIn[0]', tier: 'bit' },
  { name: 'an AE-derived speed on an auto-Bezier key', at: ['Smooth bake extra', 'ADBE Rotate Z'], mutate: (l) => { key(l, 3).ae.easeOut[0]!.speed += 5; }, field: 'speedOut[0]', tier: 'readback' },
  { name: 'a scaled track (time remap)', at: ['Time Remap ae', 'ADBE Time Remapping'], mutate: (l) => { key(l, 0).ae.easeOut[0]!.speed *= 30; }, field: 'speedOut[0]', tier: 'bit' },
  { name: 'a scaled track (effect opacity)', at: ['Effect Shadow Opacity custom', 'ADBE Drop Shadow-0002'], mutate: (l) => { key(l, 1).v = (key(l, 1).v as number) / 255; }, field: 'v', tier: 'readback' },
];

for (const m of FAILS) {
  test(`fails on ${m.name}`, () => {
    const a = structuredClone(actual);
    m.mutate(leafOf(a, m.at[0], m.at[1]));
    const c = check(a);
    assert.equal(c.pass, false);
    assert.ok(c.failures.some((f) => f.field === m.field && f.tier === m.tier), JSON.stringify(c.failures.slice(0, 4)));
  });
}

const PASSES: Omit<Mutation, 'field' | 'tier'>[] = [
  { name: 't inside 1e-4 s (the float32 keyTime drift measured p04)', at: ROTATE, mutate: (l) => { key(l, 1).t += 5e-5; } },
  { name: 'v inside 1e-3 relative', at: ROTATE, mutate: (l) => { key(l, 1).v = 40 * 1.0005; } },
  { name: 'a color inside 1/255', at: ['COLOR Fill custom', 'ADBE Vector Fill Color'], mutate: (l) => { (key(l, 1).v as number[])[0]! += 0.5 / 255; } },
  { name: 'a LINEAR side reading 16.667 for 100/6', at: ['1D Rotation linear', 'ADBE Rotate Z'], mutate: (l) => { key(l, 0).ae.easeOut[0]!.influence = 16.667; } },
  { name: 'the eases of a roving key, which AE assigns', at: ['Roving extra', 'ADBE Position'], mutate: (l) => { key(l, 1).ae.easeOut[0]!.influence = 9; } },
  { name: 'a tangent as AE stores it, float32 (ruling L-2)', at: POSITION, mutate: (l) => { const t = key(l, 0).ae.tanOut!; t[1] = Math.fround(t[1]! + 1e-9); } },
];

for (const m of PASSES) {
  test(`passes with ${m.name}`, () => {
    const a = structuredClone(actual);
    m.mutate(leafOf(a, m.at[0], m.at[1]));
    assert.deepEqual(check(a).failures, []);
  });
}

function irLayer(s: Snapshot, name: string): Record<string, unknown> {
  return s.doc.comps[0]!.layers.find((l) => l.name === name) as unknown as Record<string, unknown>;
}

test('the handle tier compares the IR handle with what the exported speeds recover: x and y, out and in, each dimension', () => {
  const nudge = (at: 'easeOut' | 'easeIn', axis: 'x' | 'y', by: number): ReturnType<typeof check> => {
    const s = structuredClone(built.snapshot);
    const track = (irLayer(s, '1D Rotation cubic inSine')['transform'] as { rotation: { keys: Keyframe<number>[] } }).rotation;
    const k = track.keys[at === 'easeOut' ? 0 : 1] as Keyframe<number>;
    (k[at] as { x: number[]; y: number[] })[axis][0]! += by;
    return check(actual, s);
  };
  for (const at of ['easeOut', 'easeIn'] as const) {
    for (const axis of ['x', 'y'] as const) {
      const c = nudge(at, axis, 2e-3);
      assert.deepEqual(c.failures.map((f) => [f.field, f.tier]), [[`handle${at === 'easeOut' ? 'Out' : 'In'}.${axis}[0]`, 'handle']]);
      assert.equal(nudge(at, axis, 5e-4).pass, true);
    }
  }
});

test('the handle reference is the clamped handle: an x of 0 compiled to 0.01 is not a failure (P2-29)', () => {
  assert.deepEqual(clampHandle({ x: [0, 1], y: [0.5, 0.5] }), { x: [0.01, 0.99], y: [0.5, 0.5] });
  assert.deepEqual(clampHandle({ x: 0.3, y: -0.5 }), { x: 0.3, y: -0.5 });
});

test('a zero-delta dimension skips its handle and keeps the bit tier; only y is compared on the zero-delta Scale', () => {
  const c = check();
  const skipped = c.skipped.filter((s) => s.pointer === '/transform/scale' && s.field.startsWith('handle[')).map((s) => s.field);
  assert.ok(skipped.includes('handle[0]') && skipped.includes('handle[2]') && !skipped.includes('handle[1]'), skipped.join());
  const a = structuredClone(actual);
  key(leafOf(a, 'Zero-delta dimension extra', 'ADBE Scale'), 0).ae.easeOut[0]!.speed = 1;
  assert.deepEqual(check(a).failures.map((f) => f.field), ['speedOut[0]']);
});

test('roving keys: t and eases are skipped, and rovingTimes is the check when run.json is given', () => {
  const c = check();
  assert.ok(c.skipped.some((s) => s.key === 1 && s.field === 't'));
  assert.ok(c.skipped.some((s) => s.key === 1 && s.field === 'eases'));
  const a = structuredClone(actual);
  key(leafOf(a, 'Roving extra', 'ADBE Position'), 1).t += 0.5;
  assert.deepEqual(check(a).failures.map((f) => [f.field, f.tier]), [['rovingTime', 'readback']]);
  const noRun = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: a });
  assert.deepEqual(noRun.failures.filter((f) => f.tier !== 'played'), [], 'without run.json only the readings can judge a roving time');
});

test('a missing leaf, a missing layer and a missing comp fail; a document with no keyed track never reads as passed', () => {
  const a = structuredClone(actual);
  const layer = a.comps[0]!.layers.find((l) => l.identity.name === '1D Rotation linear')!;
  layer.props.children = layer.props.children.filter((c) => c.mn !== 'ADBE Transform Group');
  assert.ok(check(a).failures.some((f) => f.field === 'keys' && f.actual === 'leaf missing'));
  const b = structuredClone(actual);
  b.comps[0]!.layers = b.comps[0]!.layers.filter((l) => l.identity.name !== '1D Rotation linear');
  assert.ok(check(b).failures.some((f) => f.field === 'keys' && f.actual === 'leaf missing'));
  const d = structuredClone(actual);
  d.comps = [];
  assert.ok(check(d).failures.length >= CELLS.length);
  const s = structuredClone(built.snapshot);
  s.doc.comps = [];
  const empty = check(actual, s);
  assert.deepEqual([empty.tracks, empty.failures.length, empty.pass], [0, 0, false]);
});

test('a speed cut to float32 fails the bit tier and nothing else: AE keeps doubles, so the tier can hold to them (p17 b_stored, ruling L-1)', () => {
  const a = JSON.parse(JSON.stringify(built.run.export), (k, v: unknown) => (k === 'speed' && typeof v === 'number' ? Math.fround(v) : v)) as ExportDoc;
  const c = check(channelPrecision(a));
  assert.ok(c.failures.length > 0);
  assert.deepEqual([...new Set(c.failures.map((f) => f.tier))], ['bit']);
});

test('channelPrecision carries speeds and influences whole and cuts the rest, which is what the exporter sends (ruling L-1)', () => {
  const doc = { speed: 8.333333333333334, influence: 100 / 6, v: 8.333333333333334 } as unknown as ExportDoc;
  assert.deepEqual(channelPrecision(doc), { speed: 8.333333333333334, influence: 100 / 6, v: 8.33333333333333 });
});

test('eqAeNumber is equality of doubles plus the percent trip AE really makes: the numbers p16 b and p17 b_stored read', () => {
  assert.ok(eqAeNumber(8.333333333333334, 8.333333333333334));
  assert.ok(!eqAeNumber(8.333333333333332, 8.333333333333334), 'one ulp the trip does not explain fails');
  assert.ok(eqAeNumber(1.7180339887498948, 1.718033988749895));
  assert.ok(eqAeNumber(22.752475842498534, 22.75247584249853), 'x / 100 * 100 would not reach this one, x * 0.01 * 100 does');
  assert.ok(eqAeNumber(3.1381142857142859, 3.1381142857142854));
  assert.ok(eqAeNumber(12345.678901234567 * 0.01 * 100, 12345.678901234567));
  // and every value p17 swept lands on what the probe counted: 19 of 120 influences move, 20 of 120 speeds
  let influences = 0;
  let speeds = 0;
  for (let i = 1; i <= 120; i++) {
    const s = i * i * 0.7131 + i / 7;
    const f = 0.1 + (i * 1.6180339887498949) % 99.8;
    if (f * 0.01 * 100 !== f) influences++;
    if (s * 0.01 * 100 !== s) speeds++;
  }
  assert.deepEqual([influences, speeds], [19, 20]);
});

test('eqTangent compares what AE can hold, float32 (ruling L-2): the p17 reading passes, a real difference fails', () => {
  assert.ok(eqTangent(0.3333333432674408, 1 / 3));
  assert.ok(eqTangent(8.3333330154418945, 8.333333333333334));
  assert.ok(eqTangent(Number((0.3333333432674408).toFixed(14)), 1 / 3), 'through the 15-digit channel');
  assert.ok(!eqTangent(0.33333337306976318, 1 / 3), 'the next float32 up');
});

test('derivedNoise is one float32 ulp over the segment, in the units of the track (ruling L-4)', () => {
  const key = (t: number, v: unknown): { t: number; v: unknown } => ({ t, v });
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-12;
  const ulp300 = 2 ** (8 - 23);
  assert.ok(near(derivedNoise('oneD', [key(0, 300), key(1 / 30, 301)], 0), ulp300 * 30));
  assert.ok(near(derivedNoise('spatial', [key(0, [300, 0, 0]), key(1 / 30, [301, 0, 0])], 0), ulp300 * 30 * Math.sqrt(3)));
  assert.ok(near(derivedNoise('color', [key(0, [0.9, 0, 0, 1]), key(1, [0.1, 0, 0, 1])], 1), (2 ** -24 * 255 * 2) / 1 * 2));
  assert.equal(derivedNoise('shape', [key(0, { v: [] }), key(1, { v: [] })], 0), 0, 'a SHAPE speed is 1 whatever the values');
  assert.ok(derivedNoise('oneD', [key(0, 10), key(1, 20)], 0) < 2e-6, 'on a plain segment it is nothing next to the tolerance');
});

test('eq15 and channelPrecision hold what ExtendScript String(number) writes, the whole table p17 a_forms printed', () => {
  const p17 = JSON.parse(readFileSync(path.join(REPO, 'probes', 'ae-26.5-macos', 'results', 'p17_precision.json'), 'utf8')) as { a_forms: { stringRule: [number, string, string, string][] } };
  const cut = (n: number): number => (channelPrecision({ n } as unknown as ExportDoc) as unknown as { n: number }).n;
  for (const [p, a, b, c] of p17.a_forms.stringRule) {
    if (p > 14) continue; // from 1e15 up String prints integers in its own way, and nothing the bridge writes lands there
    assert.equal(cut(1.2345678901234567 * 10 ** p), Number(a), `10^${p}`);
    assert.equal(cut(-1.2345678901234567 * 10 ** p), Number(b), `-10^${p}`);
    assert.equal(cut(9.876543210987654 * 10 ** p), Number(c), `9.87 x 10^${p}`);
  }
});

test('eq15 and channelPrecision hold what ExtendScript String(number) writes: 15 significant digits and 14 decimals (probe p04 drift)', () => {
  const p04 = JSON.parse(readFileSync(path.join(REPO, 'probes', 'ae-26.5-macos', 'results', 'p04_ease.json'), 'utf8')) as { drift: Record<string, { frameRate_read: number; frameDuration_read: number }> };
  const cut = (n: number): number => (channelPrecision({ n } as unknown as ExportDoc) as unknown as { n: number }).n;
  // the printed numbers below 1 have 13 significant digits, not 15: all five rates, 14 decimals
  for (const [fps, row] of Object.entries(p04.drift)) {
    const rate = Number(fps.replace('fps_', ''));
    assert.equal(cut(1 / rate), row.frameDuration_read, fps);
    assert.ok(eq15(1 / rate, row.frameDuration_read), fps);
    assert.equal(cut(row.frameRate_read), row.frameRate_read, `${fps}: a printed number survives the cut`);
  }
  assert.equal(cut(1 / 3), 0.33333333333333);
  assert.equal(cut(1000 / 3), 333.333333333333);
  assert.equal(cut(-3e-7), -3e-7);
  assert.equal(cut(cut(1 / 7)), cut(1 / 7), 'idempotent');
  assert.ok(eq15(33.33, 33.33));
  assert.ok(!eq15(33.33, 33.3300000000001));
  assert.ok(!eq15(0.1, 0.10000000000002));
});

const CLONE = <T>(v: T): T => structuredClone(v);

test('a segment the IR eases that comes through LINEAR fails, though the compile that lost it agrees with itself (L-19)', () => {
  // `expected` and the export both come from the compile, so only the snapshot can tell: its handles say eased, both say LINEAR
  const snapshot = CLONE(built.snapshot);
  const layer = snapshot.doc.comps[0]?.layers.find((l) => l.name === '1D Rotation linear');
  const track = layer?.transform.rotation as { keys: Keyframe<unknown>[] };
  (track.keys[0] as Keyframe<unknown>).easeOut = { x: [0.6], y: [0] };
  const c = check(actual, snapshot);
  assert.equal(c.pass, false);
  assert.deepEqual(c.failures.map((f) => [f.field, f.tier, f.expected, f.actual]), [['handle', 'exact', 'BEZIER', 'LINEAR then LINEAR']]);
  // a hold is no lost ease: its handles mean nothing once the key holds
  const held = CLONE(built.snapshot);
  const hold = held.doc.comps[0]?.layers.find((l) => l.name === '1D Opacity hold');
  const first = (hold?.opacity as { keys: Keyframe<unknown>[] }).keys[0] as Keyframe<unknown>;
  first.easeOut = { x: [0.6], y: [0] };
  assert.equal(check(actual, held).pass, true);
});

test('a keyed comp the export never reaches fails the gate by name; it is not a skipped row (L-19)', () => {
  const snapshot = CLONE(built.snapshot);
  const comp = CLONE(snapshot.doc.comps[0]) as Snapshot['doc']['comps'][number];
  comp.id = 'cl:0ORPHAN0000000000000000A';
  comp.name = 'Second';
  snapshot.doc.comps.push(comp);
  const c = check(actual, snapshot);
  assert.deepEqual(c.failures, []);
  assert.equal(c.pass, false);
  assert.ok(c.uncompared.length > 0);
  assert.equal(c.uncompared[0]?.comp, comp.id);
  assert.match(c.uncompared[0]?.reason ?? '', /not reached from comps\[0\]/);
});

test('keys on a property the IR holds static fail: the walk starts from the IR, so it has to look at the export as well', () => {
  const a = CLONE(actual);
  const layer = a.comps[0]?.layers.find((l) => l.identity.name === ROTATE[0]);
  assert.ok(layer);
  const stack: PropertyGroup[] = [layer.props];
  let opacity: RawProperty | undefined;
  while (stack.length > 0) {
    for (const c of (stack.pop() as PropertyGroup).children) {
      if (c.mn === 'ADBE Opacity') opacity = c as RawProperty;
      else if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
    }
  }
  assert.ok(opacity);
  opacity.keys = [{ t: 0, v: 100 }, { t: 3, v: 0 }] as never;
  const c = check(a);
  assert.equal(c.pass, false);
  assert.deepEqual(c.failures.map((f) => [f.field, f.tier, f.pointer.endsWith('ADBE Opacity')]), [['unbuilt keys', 'exact', true]]);
});

const START = ['Selector Start cubic inSine', 'ADBE Text Percent Start'] as const;

test('a selector track is compared like any other: a wrong key on Start, End or Offset fails, and none of them is skipped (L-22)', () => {
  const c = check();
  const pointers = ['start', 'end', 'offset'].map((f) => `/animators/0/selectors/0/${f}`);
  assert.ok(pointers.every((p) => !c.skipped.some((s) => s.pointer === p && !/zero-delta|no handles/.test(s.reason))), JSON.stringify(c.skipped.filter((s) => s.pointer.includes('selectors'))));
  const fails = (mn: readonly [string, string], edit: (k: Keyframe<unknown> & { ae: AeKeyData }) => void): [string, string][] => {
    const a = CLONE(actual);
    edit(key(leafOf(a, mn[0], mn[1]), 1));
    return check(a).failures.map((f) => [f.pointer, f.field]);
  };
  assert.deepEqual(fails(START, (k) => { k.v = 71; }).slice(0, 1), [['/animators/0/selectors/0/start', 'v']]);
  assert.ok(fails(START, (k) => { (k.ae.easeIn[0] as AeEase).speed += 1; }).some(([, f]) => f === 'speedIn[0]'));
  assert.ok(fails(START, (k) => { k.t += 0.1; }).some(([, f]) => f === 't'));
  assert.deepEqual(fails(['Selector End custom', 'ADBE Text Percent End'], (k) => { k.v = 31; }).slice(0, 1), [['/animators/0/selectors/0/end', 'v']]);
  assert.deepEqual(fails(['Selector Offset ae', 'ADBE Text Percent Offset'], (k) => { (k.ae.easeIn[0] as AeEase).influence = 40; }), [['/animators/0/selectors/0/offset', 'influenceIn[0]']]);
  const a = CLONE(actual);
  delete leafOf(a, ...START).keys;
  assert.deepEqual(check(a).failures.map((f) => [f.pointer, f.field]), [['/animators/0/selectors/0/start', 'keys']]);
});

test('what a reveal holds with no key is compared too: an opacity that stayed at 100 or a Based On that never arrived fails (L-22)', () => {
  const fails = (mn: string, value: unknown): [string, string][] => {
    const a = CLONE(actual);
    leafOf(a, START[0], mn).value = value as never;
    return check(a).failures.map((f) => [f.pointer, f.field]);
  };
  assert.deepEqual(fails('ADBE Text Opacity', 100), [['/animators/0/props/opacity', 'static']]);
  assert.deepEqual(fails('ADBE Text Range Type2', 3), [['/animators/0/selectors/0/basedOn', 'static']]);
  assert.deepEqual(fails('ADBE Text Percent End', 50), [['/animators/0/selectors/0/end', 'static']]);
  const a = CLONE(actual);
  const group = a.comps[0]?.layers.find((l) => l.identity.name === START[0])?.props as PropertyGroup;
  const drop = (g: PropertyGroup): void => {
    g.children = g.children.filter((c) => c.mn !== 'ADBE Text Range Type2');
    for (const c of g.children) if (Array.isArray((c as PropertyGroup).children)) drop(c as PropertyGroup);
  };
  drop(group);
  assert.deepEqual(check(a).failures.map((f) => [f.pointer, f.actual]), [['/animators/0/selectors/0/basedOn', 'leaf missing']]);
});

test('a keyed raw effect is compared by its matchNames, on the fake from script to export', async () => {
  const { fixture, script } = await import('./api-util.ts');
  const { runScript } = await import('../../src/motion/run.ts');
  const { backgroundBlurEffect } = await import('../../src/shared/index.ts');
  const scene = fixture();
  const fab = scene.comps[0]?.layers.find((l) => (l.figmaName ?? l.name) === 'Fab') as Snapshot['doc']['comps'][number]['layers'][number];
  fab.effects.push(backgroundBlurEffect(12, 'Gaussian Blur (Legacy)'));
  const param = (fab.effects[0] as { params: { matchName: string }[] }).params[0]?.matchName as string;
  const name = (fab.effects[0] as { matchName: string }).matchName;
  const file = script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Fab').effect(${JSON.stringify(name)})[${JSON.stringify(param)}].keys([[0, 0], [10, 12]]);
    });
  `);
  const out = runScript(file, scene, { script: 'motion/test.js' });
  const b = buildAndRun(out);
  try {
    const c = checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export), run: b.run.run });
    assert.deepEqual(c.failures, []);
    assert.deepEqual(c.uncompared, []);
    assert.equal(c.tracks, 2, 'the scene keys its Spinner dot, and this is the other');
    assert.ok(c.byTier.exact > 0);
    assert.deepEqual(c.skipped.filter((r) => r.field === 'track'), []);
    assert.equal(c.pass, true);
    // and it is really looked at: its key count changes, the gate fails
    const a = CLONE(channelPrecision(b.run.export));
    const leafAt = (g: PropertyGroup): RawProperty | undefined => {
      for (const child of g.children) {
        if (child.mn === param) return child as RawProperty;
        const deep = Array.isArray((child as PropertyGroup).children) ? leafAt(child as PropertyGroup) : undefined;
        if (deep) return deep;
      }
      return undefined;
    };
    leafAt(a.comps[0]?.layers.find((l) => l.identity.name.includes('Fab'))?.props as PropertyGroup)?.keys?.pop();
    assert.equal(checkEases({ snapshot: b.snapshot, expected: b.expected, actual: a, run: b.run.run }).pass, false);
  } finally {
    b.cleanup();
  }
});

test('L-5: the side past an end key compares with speed 0, whatever a hand-written block asked for', () => {
  const name = '1D Rotation cubic inSine';
  const snapshot = CLONE(built.snapshot);
  const expected = CLONE(built.expected);
  const leaf = leafOf(expected, name, 'ADBE Rotate Z');
  const last = (leaf.keys as (Keyframe<unknown> & { ae: AeKeyData })[]).length - 1;
  (key(leaf, 0).ae.easeIn[0] as AeEase).speed = 75; // AE reads 0 there, measured p19
  (key(leaf, last).ae.easeOut[0] as AeEase).speed = -40;
  const c = checkEases({ snapshot, expected, actual, run: built.run.run });
  assert.deepEqual(c.failures, []);
  // the rule is the end key's: the same number on an inner side fails
  const inner = CLONE(built.expected);
  (key(leafOf(inner, name, 'ADBE Rotate Z'), 0).ae.easeOut[0] as AeEase).speed += 1;
  assert.equal(checkEases({ snapshot, expected: inner, actual, run: built.run.run }).pass, false);
});

test('L-6: a LINEAR side facing a roving key is listed in skipped, and a BEZIER side there is compared', () => {
  const expected = CLONE(built.expected);
  const leaf = leafOf(expected, 'Roving extra', 'ADBE Position');
  const k = (leaf.keys as (Keyframe<unknown> & { ae: AeKeyData })[]).findIndex((x) => x.ae.roving === true);
  assert.ok(k > 0);
  const gotten = CLONE(actual);
  const got = leafOf(gotten, 'Roving extra', 'ADBE Position');
  key(leaf, k - 1).ae.interpOut = 'LINEAR';
  key(got, k - 1).ae.interpOut = 'LINEAR';
  (key(got, k - 1).ae.easeOut[0] as AeEase).speed += 50; // the segment AE re-timed: nobody can hold it to anything
  const c = checkEases({ snapshot: built.snapshot, expected, actual: gotten, run: built.run.run });
  assert.deepEqual(c.failures, []);
  assert.ok(c.skipped.some((r) => r.field === 'easeOut' && r.key === k - 1 && /roving/.test(r.reason)), 'listed, with its rule');
  // the same speed on the BEZIER side of the untouched neighbour fails
  const bezier = CLONE(actual);
  (key(leafOf(bezier, 'Roving extra', 'ADBE Position'), k - 1).ae.easeOut[0] as AeEase).speed += 1e-9;
  assert.equal(check(bezier).pass, false);
});

test('L-4: the slack a derived speed gets through checkEases is the bound, and no more', () => {
  const name = '1D Rotation linear';
  const expected = built.expected;
  const leaf = leafOf(expected, name, 'ADBE Rotate Z');
  const want = (key(leaf, 0).ae.easeOut[0] as AeEase).speed;
  const noise = derivedNoise('oneD', leaf.keys as { t: number; v: unknown }[], 0);
  assert.ok(noise > 0);
  const tolerance = 1e-3 * Math.max(1, Math.abs(want));
  for (const [over, pass] of [[tolerance + noise * 0.5, true], [tolerance + noise * 2, false]] as [number, boolean][]) {
    const a = CLONE(actual);
    (key(leafOf(a, name, 'ADBE Rotate Z'), 0).ae.easeOut[0] as AeEase).speed = want + over;
    assert.equal(check(a).pass, pass, `${over} past ${want}`);
  }
});

test('the percent trip holds on the speeds it was read on, Anchor Point among them: L-1 as widened by L-20', () => {
  // the live ease matrix reads 2 of 22 Anchor Point speeds one trip off, and Anchor Point is no percent property
  for (const x of [7.249999999999999, 12.999999999999998]) assert.equal(eqAeNumber(x * 0.01 * 100, x), true);
  assert.equal(eqAeNumber(7.25 + 8.9e-16, 7.25), false, 'one ulp the trip does not explain');
});
