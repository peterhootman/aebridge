// The ease matrix of docs/dev-notes/phase2-contracts.md section 4, end to end through the fake AE: buildAe, the runtime's own
// keyframe code, the real exporter, the folder channel read back through src/ae/rifx.ts, and checkEases on the numbers the live
// channel would carry. Key times run in the model AE 26.5 measured (p33). The fake is not AE: the live stage runs
// the same fixture through the same harness (contract section 4); what the fake assumes is tagged in test/fake-ae/traps.json.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compareExports } from '../fake-ae/compare.ts';
import { buildAndRun, validatorFor, type BuiltRun } from '../fake-ae/test-helpers.ts';
import type { AeKeyData, AeirProject, Animated, ExportDoc, Keyframe, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, type EaseCheckResult } from '../../src/motion/check.ts';
import { PENNER_BAKED, PENNER_CUBIC, PENNER_OVERSHOOT } from '../../src/motion/penner.ts';
import { walkTracks } from '../../src/shared/compile.ts';
import { buildEaseMatrix, MATRIX_CELLS, MATRIX_PATH } from './build-ease-matrix.ts';

const fixture = (): AeirProject => JSON.parse(readFileSync(MATRIX_PATH, 'utf8')) as AeirProject;

let built: BuiltRun;
let actual: ExportDoc;
let result: EaseCheckResult;

before(() => {
  built = buildAndRun(fixture(), { buildId: '01JBEASEMATRIX000000000000' });
  actual = channelPrecision(built.run.export);
  result = checkEases({ snapshot: built.snapshot, expected: built.expected, actual, run: built.run.run });
});
after(() => built.cleanup());

/**
 * Every place two JSON values differ, by path. Numbers compare at 1e-12 relative, because Math.sin and ** can differ in the last
 * bit between V8 versions and the committed file was written on one of them: byte equality failed on Node 22.12 alone.
 */
function jsonDiffs(a: unknown, b: unknown, at: string, out: string[]): string[] {
  if (typeof a === 'number' && typeof b === 'number') {
    if (Math.abs(a - b) > 1e-12 * Math.max(1, Math.abs(a), Math.abs(b))) out.push(`${at}: ${a} against ${b}`);
  } else if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
    a.forEach((v, i) => jsonDiffs(v, b[i], `${at}/${i}`, out));
  } else if (a !== null && b !== null && typeof a === 'object' && typeof b === 'object' && !Array.isArray(a) && !Array.isArray(b)) {
    const left = a as Record<string, unknown>;
    const right = b as Record<string, unknown>;
    for (const key of new Set([...Object.keys(left), ...Object.keys(right)])) jsonDiffs(left[key], right[key], `${at}/${key}`, out);
  } else if (a !== b) out.push(`${at}: ${JSON.stringify(a)} against ${JSON.stringify(b)}`);
  return out;
}

test('the committed fixture is what the generator writes (apart from the calibration hash)', () => {
  const doc = buildEaseMatrix();
  const committed = fixture();
  committed.calibration.sha256 = doc.calibration.sha256;
  assert.deepEqual(jsonDiffs(committed, doc, '', []).slice(0, 20), []);
});

test('jsonDiffs ignores a last-bit difference and names anything larger', () => {
  assert.deepEqual(jsonDiffs({ a: [0.30000000000000004] }, { a: [0.3] }, '', []), []);
  assert.deepEqual(jsonDiffs({ a: [0.3001] }, { a: [0.3] }, '', []), ['/a/0: 0.3001 against 0.3']);
  assert.deepEqual(jsonDiffs({ a: 1 }, { b: 1 }, '', []), ['/a: 1 against undefined', '/b: undefined against 1']);
  assert.deepEqual(jsonDiffs({ a: [1] }, { a: [1, 2] }, '', []), ['/a: [1] against [1,2]']);
});

// The contract's table: columns linear, hold, Penner cubic, Back, Elastic and Bounce, custom cubic, ae, aeEasyEase, spring ease, .spring.
const TABLE: Record<string, string> = {
  '1D Rotation': 'L O H H B H A A B B',
  '1D Opacity': 'L O H H B H A A B B',
  '2D Rect Size': 'L O H H B H A A B B',
  'Spatial Position': 'L O H S B H A A B B',
  'Spatial Anchor': 'L O H B B H A A B B',
  'Spatial Group Position': 'L O H B B H A A B B',
  'Separated Position': 'L O H H B H A A B B',
  Scale: 'L O H H B H A A B B',
  'COLOR Fill': 'L O H B B H A A B B',
  'SHAPE Path': 'L O H B B H A A B n',
  'Time Remap': 'L O H H B H A A B B',
  'Effect Shadow Opacity': 'L O H H B H A A B B',
  'Animator Tracking': 'L O H H B H A A B B',
  'Animator Position': 'L O H B B H A A B B',
  'Animator Scale': 'L O H H B H A A B B',
  'Animator Fill': 'L O H B B H A A B B',
  'Selector Start': 'L O H H B H A A B B',
  'Selector End': 'L O H H B H A A B B',
  'Selector Offset': 'L O H H B H A A B B',
};

function familyOf(column: string): number {
  if (column === 'linear') return 0;
  if (column === 'hold') return 1;
  if (column.startsWith('cubic ')) return 2;
  if (column.startsWith('back ')) return 3;
  if ((PENNER_BAKED as readonly string[]).includes(column)) return 4;
  return ['custom', 'ae', 'aeEasyEase', 'spring ease', '.spring'].indexOf(column) + 5;
}

test('every cell of the contract table has its layer and its route; every family runs where the contract says', () => {
  for (const [row, routes] of Object.entries(TABLE)) {
    const cells = MATRIX_CELLS.filter((c) => c.row === row);
    const want = routes.split(' ');
    for (let f = 0; f < want.length; f++) {
      const got = [...new Set(cells.filter((c) => familyOf(c.column) === f).map((c) => c.route))];
      assert.deepEqual(got, want[f] === 'n' ? [] : [want[f]], `${row}, column ${f}`);
    }
    const oneD = row.startsWith('1D ');
    assert.equal(cells.filter((c) => c.column.startsWith('cubic ')).length, oneD ? Object.keys(PENNER_CUBIC).length - PENNER_OVERSHOOT.length : 8, row);
    assert.equal(cells.filter((c) => c.column.startsWith('back ')).length, 3, row);
    assert.equal(cells.filter((c) => familyOf(c.column) === 4).length, oneD ? PENNER_BAKED.length : 2, row);
  }
  assert.deepEqual(MATRIX_CELLS.filter((c) => c.row === 'TEXT_DOCUMENT'), [{ row: 'TEXT_DOCUMENT', column: 'hold', route: 'O' }]);
  const extras = MATRIX_CELLS.filter((c) => c.column === 'extra').map((c) => c.row);
  for (const row of ['Roving', 'Morph', 'Selector Words', 'Hold both sides', 'Hold one side, BEZIER in', 'Hold one side, BEZIER out', 'LINEAR in BEZIER out', 'Asymmetric flags', 'Zero-delta dimension', 'Baked spring', 'Smooth bake']) assert.ok(extras.includes(row), row);
  assert.equal(built.snapshot.doc.comps[0]!.layers.length, MATRIX_CELLS.length);
});

test('the build is clean: no violation, no failed layer, no arity adjustment, nothing the measured order forbids', () => {
  const { calls, run } = built.run;
  assert.deepEqual([calls.violations, calls.internalErrors, calls.uncaught, calls.unmodeled], [[], [], [], []]);
  assert.deepEqual(Object.entries(run.layers).filter(([, l]) => l.failed).map(([k]) => k), []);
  assert.deepEqual(run.easeArityAdjusted, []);
  for (const trap of ['linear-reassert-discards-ease', 'separate-discards-eases', 'ease-arity', 'influence-range', 'spatial-negative-speed', 'selector-hidden-triple', 'text-document-hold-only']) assert.equal(calls.traps[trap], undefined, trap);
  assert.equal(calls.traps['time-remap-two-keys'], MATRIX_CELLS.filter((c) => c.row === 'Time Remap').length);
});

test('the export came through the folder channel, split in parts, and both documents match their contract schemas', () => {
  assert.equal(built.run.export.channel, 'folders');
  const parts = built.run.fake._vfs.files().filter((f) => /\/EVIDENCE\/export-01\.\d+\.aep$/.test(f.path));
  assert.ok(parts.length >= 2, `${parts.length} parts`);
  assert.ok(Buffer.byteLength(built.run.channels['export'] as string) > 1e6);
  const exportOk = validatorFor('ExportDoc');
  assert.ok(exportOk(built.run.export), JSON.stringify(exportOk.errors).slice(0, 800));
  const runOk = validatorFor('RunJson');
  assert.ok(runOk(built.run.run), JSON.stringify(runOk.errors).slice(0, 800));
});

test('the export holds what the build expected, under the 11.3 tolerances (the roving key alone moves)', () => {
  const diffs = compareExports(built.run.export, built.expected);
  assert.deepEqual(diffs.map((d) => d.at.split('/').pop() + ' ' + d.why.replace(/:.*/, '')), ['ADBE Position keys[1].t']);
});

test('every ease round-trips: bit-exact through the ae block, handles within 1e-3, every tier exercised', () => {
  assert.deepEqual(result.failures.slice(0, 10), []);
  assert.equal(result.pass, true);
  assert.ok(result.tracks >= MATRIX_CELLS.length);
  assert.ok(result.byTier.bit > 5000, `bit ${result.byTier.bit}`);
  assert.ok(result.byTier.handle > 800, `handle ${result.byTier.handle}`);
  const reasons = new Set(result.skipped.map((s) => s.reason.replace(/:.*/, '')));
  assert.deepEqual([...reasons].sort(), [
    'AE assigns a roving key its time (6.5 step 8)', 'AE assigns the eases of a roving key with its time (p16 h)', 'TEXT_DOCUMENT keys take no ease (measured p04)',
    'a roving key has no handle of its own (p16 h)', 'a zero-delta dimension', 'no handles',
  ]);
});

function actualLeaves(layer: string): Map<string, RawProperty> {
  const l = actual.comps[0]!.layers.find((x) => x.identity.name === layer);
  assert.ok(l, layer);
  const out = new Map<string, RawProperty>();
  const stack: PropertyGroup[] = [l.props];
  while (stack.length > 0) {
    for (const c of (stack.pop() as PropertyGroup).children) {
      if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
      else out.set(c.mn, c as RawProperty);
    }
  }
  return out;
}

const LAYERS = (): Map<string, Layer> => new Map(built.snapshot.doc.comps[0]!.layers.map((l) => [l.name, l]));

test('each cell took the route the table names, seen in the compiled document and in what AE reads back', () => {
  const layers = LAYERS();
  const keyedOf = (l: Layer): Keyframe<unknown>[][] => {
    const out: Keyframe<unknown>[][] = [];
    walkTracks(l, (t) => out.push(t.keys));
    return out;
  };
  const interp = (k: Keyframe<unknown>): AeKeyData => k.ae as AeKeyData;
  for (const c of MATRIX_CELLS.filter((x) => x.column !== 'extra' && x.row !== 'TEXT_DOCUMENT')) {
    const name = `${c.row} ${c.column}`;
    const l = layers.get(name);
    assert.ok(l, name);
    const tracks = keyedOf(l);
    assert.ok(tracks.length >= 1, name);
    for (const keys of tracks) {
      const first = keys[0] as Keyframe<unknown>;
      const last = keys[keys.length - 1] as Keyframe<unknown>;
      if (c.route === 'L') assert.deepEqual([interp(first).interpOut, interp(last).interpIn, keys.length], ['LINEAR', 'LINEAR', 2], name);
      if (c.route === 'O') assert.deepEqual([interp(first).interpOut, interp(last).interpIn], ['HOLD', 'HOLD'], name);
      if (c.route === 'H' || c.route === 'S') assert.ok(first.easeOut && last.easeIn && interp(first).interpOut === 'BEZIER', name);
      if (c.route === 'A') assert.ok(!first.easeOut && !last.easeIn && interp(first).interpOut === 'BEZIER', name);
      if (c.route === 'B') assert.ok(keys.length > 2 && keys.every((k) => interp(k).interpOut === 'LINEAR'), name);
    }
    if (c.route === 'S') assert.equal((l.transform.position as { separated?: boolean }).separated, true, name);
    if (c.route === 'B') {
      walkTracks(l, (t) => assert.ok((t as unknown as Animated<unknown> & { baked?: unknown }).baked, `${name}: baked kept in the snapshot`));
    }
  }
  assert.equal(actual.comps[0]!.layers.find((x) => x.identity.name === 'Spatial Position back inBack')?.flags.dimensionsSeparated, true);
});

test('the exporter leaves out the animator properties nobody added, or 103 leaves would go out per animator (p16 f, p17 e_props)', () => {
  const l = actual.comps[0]!.layers.find((x) => x.identity.name === 'Animator Tracking ae');
  assert.ok(l);
  const groups: PropertyGroup[] = [l.props];
  const found: string[][] = [];
  while (groups.length > 0) {
    const g = groups.pop() as PropertyGroup;
    if (g.mn === 'ADBE Text Animator Properties') found.push(g.children.map((c) => c.mn));
    for (const c of g.children) if (Array.isArray((c as PropertyGroup).children)) groups.push(c as PropertyGroup);
  }
  assert.deepEqual(found, [['ADBE Text Tracking Amount']]);
});

test('literal ae numbers are read back as typed: scaled by the emitter on time remap and effect opacity, per element on Scale', () => {
  const ae = (layer: string, mn: string, k: number): AeKeyData => (actualLeaves(layer).get(mn)?.keys as Keyframe<unknown>[])[k]?.ae as AeKeyData;
  assert.deepEqual(ae('Scale ae', 'ADBE Scale', 0).easeOut, new Array(3).fill({ speed: 12.5, influence: 75 }));
  assert.deepEqual(ae('2D Rect Size ae', 'ADBE Vector Rect Size', 1).easeIn, new Array(2).fill({ speed: 7.25, influence: 33.33 }));
  assert.deepEqual(ae('Animator Scale ae', 'ADBE Text Scale 3D', 0).easeOut, new Array(3).fill({ speed: 12.5, influence: 75 }));
  assert.deepEqual(ae('1D Rotation aeEasyEase', 'ADBE Rotate Z', 0).easeOut, [{ speed: 0, influence: 33.33 }]);
  assert.equal(ae('Time Remap ae', 'ADBE Time Remapping', 0).easeOut[0]?.speed, 12.5 * (1 / 30), 'exact: speeds cross the channel whole (ruling L-1)');
  assert.equal(ae('Effect Shadow Opacity ae', 'ADBE Drop Shadow-0002', 0).easeOut[0]?.speed, 12.5 * 255);
});

test('the extra rows: holds, one-sided keys, flags, the spring marker and the smooth bake', () => {
  const keys = (layer: string, mn: string): (Keyframe<unknown> & { ae: AeKeyData })[] => actualLeaves(layer).get(mn)?.keys as (Keyframe<unknown> & { ae: AeKeyData })[];
  const sides = (k: { ae: AeKeyData }): string[] => [k.ae.interpIn, k.ae.interpOut];
  const both = keys('Hold both sides extra', 'ADBE Rotate Z');
  assert.deepEqual(both.map(sides), [['LINEAR', 'LINEAR'], ['LINEAR', 'HOLD'], ['HOLD', 'LINEAR']]);
  assert.deepEqual(both.map((k) => k.v), [-20, 10, 40]);
  assert.deepEqual(keys('Hold one side, BEZIER in extra', 'ADBE Rotate Z').map(sides)[1], ['BEZIER', 'HOLD']);
  assert.deepEqual(keys('Hold one side, BEZIER out extra', 'ADBE Rotate Z').map(sides)[1], ['HOLD', 'BEZIER']);
  assert.deepEqual(keys('LINEAR in BEZIER out extra', 'ADBE Rotate Z').map(sides)[1], ['BEZIER', 'BEZIER']);
  assert.ok(built.run.calls.traps['one-sided-hold'], 'the one-sided HOLD went through the measured path (p16 c)');
  const flags = keys('Asymmetric flags extra', 'ADBE Position')[1]?.ae;
  assert.deepEqual([flags?.temporalContinuous, flags?.spatialContinuous, flags?.easeOut[0], flags?.easeIn[0]], [true, true, { speed: 20, influence: 60 }, { speed: 10, influence: 40 }]);
  assert.ok(built.run.calls.traps['continuous-equalizes-speeds'], 'the flag copied the in speed, the runtime wrote the ease again (p16 g)');

  const spring = actualLeaves('Baked spring extra');
  const skeys = spring.get('ADBE Position')?.keys as Keyframe<number[]>[];
  assert.ok(skeys.length > 10);
  assert.ok(Math.abs((skeys[0] as Keyframe<number[]>).t - 12 / 30) < 1e-4, 'the spring starts at frame 12');
  const markers = spring.get('ADBE Marker')?.value as { t: number; comment: string }[];
  assert.ok(markers.some((m) => /^spring k=220 c=18 m=1 v=0 settle=\d+$/.test(m.comment) && Math.abs(m.t - 12 / 30) < 1e-4), JSON.stringify(markers));

  const smooth = keys('Smooth bake extra', 'ADBE Rotate Z');
  assert.equal(smooth.length, 16);
  assert.ok(smooth.every((k) => k.ae.temporalAutoBezier === true && k.ae.interpOut === 'BEZIER'));
  assert.ok(built.run.calls.traps['auto-bezier-end-key'], 'the fake recorded that it modeled the end keys');
  assert.ok(built.run.calls.traps['animator-keys-unmeasured'], 'the fake recorded that animator keys are unmeasured');
});

test('roving reproduces the re-time and matches run.json; selectors key under both Units', () => {
  const k = actualLeaves('Roving extra').get('ADBE Position')?.keys as (Keyframe<unknown> & { ae: AeKeyData })[];
  assert.equal(k[1]?.ae.roving, true);
  assert.ok((k[1]?.t as number) > 0 && (k[1]?.t as number) < 2, 'AE moved it off 2 s');
  assert.ok(result.byTier.readback > 0);
  const percent = actualLeaves('Selector Percent Start extra').get('ADBE Text Percent Start')?.keys as Keyframe<number>[];
  assert.deepEqual(percent.map((x) => x.v), [0, 100]);
  const index = actualLeaves('Selector Index Start extra');
  assert.deepEqual((index.get('ADBE Text Index Start')?.keys as Keyframe<number>[]).map((x) => x.v), [0, 2]);
  assert.equal(index.get('ADBE Text Range Units')?.value, 2);
  assert.equal(index.get('ADBE Text Index End')?.value, 2);
  const words = actualLeaves('Selector Words extra');
  assert.deepEqual([words.get('ADBE Text Range Type2')?.value, words.get('ADBE Text Percent End')?.value, words.get('ADBE Text Opacity')?.value], [3, 80, 0], 'static, off the defaults');
});

test('a non-integer frame rate: the same cells at 29.97 fps pass, as they do on AE (handoff/m2997-01, p33)', () => {
  const doc = fixture();
  doc.comps[0]!.fps = 29.97;
  doc.comps[0]!.layers = doc.comps[0]!.layers.filter((l) => /(cubic (inSine|outCirc)|custom|back inBack|Roving|Asymmetric)/.test(l.name));
  // the fixture's speeds are per second at 30 fps: every key compiles again at the new rate, but for the two rows whose literal
  // ae blocks stand at any rate
  for (const l of doc.comps[0]!.layers) {
    if (/Roving|Asymmetric/.test(l.name)) continue;
    walkTracks(l, (t) => {
      for (const k of t.keys) delete k.ae;
    });
  }
  const b = buildAndRun(doc, { buildId: '01JBEASEMATRIX2997000000000' });
  try {
    const r = checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export), run: b.run.run });
    assert.deepEqual(r.failures.slice(0, 5), []);
    assert.equal(r.pass, true);
  } finally {
    b.cleanup();
  }
});
