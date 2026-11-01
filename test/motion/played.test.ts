// L-39: the played tier. Every other tier compares what AE stored with numbers from the same build, and AE stores what it is given, so a
// wrong unit agrees with itself. This one reads what AE works out for itself between the keys and holds it to the IR's handles.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Comp, Effect, ExportDoc, Keyframe, Layer, PlayedReadings, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, type EaseCheckResult, type PlayedSample } from '../../src/motion/check.ts';
import { cubicAt, playedSlack, SPATIAL_SHARE, SPATIAL_SLACK } from '../../src/motion/played.ts';
import { runScript } from '../../src/motion/run.ts';
import { bezierEasing } from '../../src/shared/cubic.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';
import { buildEaseMatrix } from './build-ease-matrix.ts';

const TILE = 'ADBE Tile-0001';
const HEIGHT = 800;

const TILED = ['Hero', 'Fab', 'Close', 'Label', 'Plate', 'Spinner'];

function scene(): AeirProject {
  const doc = runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ comp }) => {
      comp.add.text('Label', { text: 'Tile' }, { at: [40, 100] });
      comp.add.solid('Plate', '#ff0000', { size: [200, 100] });
    });
  `), fixture(), { script: 'motion/scene.js' });
  for (const layer of (doc.comps[0] as Comp).layers) {
    if (TILED.includes(layer.name)) layer.effects.push({ kind: 'motionTile', outputWidth: { k: 100 }, outputHeight: { k: 100 }, tileCenter: { k: [200, 200] }, tileWidth: { k: 100 }, tileHeight: { k: 100 } } as Effect);
  }
  return doc;
}

const KEYS = '[[0, [100, 100]], [30, [150, 160]]]';
const EASED = (): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ sel }) => {
    const k = ${KEYS};
    sel('Hero').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
    sel('Fab').effect('Motion Tile').tileCenter.keys(k);
    sel('Close').effect('Motion Tile').tileCenter.keys(k, { ease: ease.ae(0, 33, 120, 50) });
    sel('Label').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
    sel('Plate').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
    sel('Spinner:precomp').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
    sel('Hero').rotation.keys([[0, 0], [20, 1080], [40, 720]], { ease: ease.inOutCubic });
    sel('Hero').opacity.to(0, { at: 10, dur: 20, ease: ease.outBack });
    sel('Fab').position.to([200, 300], { at: 5, dur: 25, ease: ease.outBack });
    sel('Hero').scale.keys([[0, [50, 50]], [30, [100, 150]]], { ease: ease.outQuint });
    sel('Close').rotation.spring({ from: 0, to: 90, at: 0, stiffness: 180, damping: 14 });
  });
`), scene(), { script: 'motion/test.js' });

let built: BuiltRun;
before(() => {
  built = buildAndRun(EASED());
});
after(() => built.cleanup());

const check = (run: BuiltRun, actual?: ExportDoc, snapshot = run.snapshot, expected = run.expected): EaseCheckResult => checkEases({ snapshot, expected, actual: actual ?? channelPrecision(run.run.export), run: run.run.run });

function leaf(doc: ExportDoc, name: string, mn: string): RawProperty {
  const l = doc.comps.flatMap((c) => c.layers).find((x) => x.identity.name === name);
  assert.ok(l, name);
  const stack: PropertyGroup[] = [l.props];
  while (stack.length > 0) {
    for (const c of (stack.pop() as PropertyGroup).children) {
      if (c.mn === mn) return c as RawProperty;
      if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
    }
  }
  throw new Error(`no ${mn} on ${name}`);
}

test('cubicAt is the cubic the rest of the bridge plays, tighter', () => {
  assert.equal(cubicAt({ x: 0.3, y: 0.3 }, { x: 0.7, y: 0.7 }, 0.4).toFixed(9), '0.400000000');
  for (const x of [0.1, 0.25, 0.5, 0.75, 0.9]) assert.ok(Math.abs(cubicAt({ x: 0.42, y: 0 }, { x: 0.58, y: 1 }, x) - bezierEasing(0.42, 0, 0.58, 1, x)) < 1e-6);
  assert.equal(cubicAt({ x: 0.42, y: 0 }, { x: 0.58, y: 1 }, 0), 0);
  assert.equal(cubicAt({ x: 0.42, y: 0 }, { x: 0.58, y: 1 }, 1), 1);
});

test('a correct build passes, and the counts say how much was compared', () => {
  const r = check(built);
  assert.deepEqual(r.failures.slice(0, 3), []);
  assert.equal(r.pass, true);
  assert.ok(r.played.segments > 20, JSON.stringify(r.played));
  assert.equal(r.played.judged + r.played.skipped, r.played.segments);
  assert.equal(r.played.readings, r.played.judged * 3);
  assert.ok(r.byTier.played > r.played.readings, 'each key is placed against the IR too');
});

/** The bug L-38 found: speeds on a shape or text layer's Point param go out in px per second, where AE draws comp heights per second. */
function writePx(dir: string): void {
  const file = path.join(dir, 'lib', 'aeb-runtime.jsx');
  const text = readFileSync(file, 'latin1');
  const anchor = "(typeof info.scale === 'number' ? info.scale : 1), inf)";
  assert.ok(text.includes(anchor), 'the anchor is gone from aeb-runtime.jsx: update this test');
  writeFileSync(file, text.replace(anchor, `(typeof info.scale === 'number' ? info.scale : 1) * ((info.layer.kind === 'shape' || info.layer.kind === 'text') && info.path.join('/').indexOf('${TILE}') >= 0 ? ${HEIGHT} : 1), inf)`), 'latin1');
}

test('the L-38 bug, a speed in px on a shape or a text layer, fails this tier: the curve is tens of px off', () => {
  const wrong = buildAndRun(EASED(), { patch: writePx });
  try {
    const rows = check(wrong).failures.filter((f) => f.tier === 'played');
    assert.ok(rows.length > 0, 'no played row failed');
    for (const name of ['Hero', 'Label']) assert.ok(leaf(wrong.run.export, name, TILE), name);
    const worst = Math.max(...rows.map((f) => Math.abs((f.actual as number) - (f.expected as number))));
    assert.ok(worst > 10, `worst ${worst} px`);
    assert.ok(rows.every((f) => f.pointer.includes('tileCenter')), JSON.stringify(rows.slice(0, 2)));
  } finally {
    wrong.cleanup();
  }
});

test('a key that landed a frame late fails here, though `expected` came from the same build and every other tier agrees with it', () => {
  const late = EASED();
  const hero = (late.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
  const rotation = hero.transform.rotation;
  assert.ok('keys' in rotation);
  for (const key of rotation.keys) key.t += 1;
  const shifted = buildAndRun(late);
  try {
    const r = check(shifted, undefined, built.snapshot);
    assert.equal(r.pass, false);
    assert.deepEqual([...new Set(r.failures.map((f) => f.tier))], ['played'], JSON.stringify(r.failures.slice(0, 2)));
    assert.ok(r.failures.every((f) => f.pointer === '/transform/rotation'));
  } finally {
    shifted.cleanup();
  }
});

test('a hold that landed a frame late fails too: no reading is taken inside a hold, so the key itself is held to the IR', () => {
  const late = EASED();
  const hero = (late.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
  hero.transform.rotation = { keys: [{ t: 0, v: 0, hold: true }, { t: 21, v: 90 }] };
  const base = EASED();
  ((base.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer).transform.rotation = { keys: [{ t: 0, v: 0, hold: true }, { t: 20, v: 90 }] };
  const right = buildAndRun(base), wrong = buildAndRun(late);
  try {
    assert.equal(check(right).pass, true);
    const r = check(wrong, undefined, right.snapshot);
    assert.deepEqual(r.failures.map((f) => [f.field, f.tier, f.key]), [['keyTime', 'played', 1]]);
  } finally {
    right.cleanup();
    wrong.cleanup();
  }
});

test('an export with no readings fails: a gate that did not look does not pass', () => {
  const actual = channelPrecision(structuredClone(built.run.export));
  delete leaf(actual, 'Hero', 'ADBE Rotate Z').played;
  const r = check(built, actual);
  assert.equal(r.pass, false);
  assert.deepEqual(r.failures.map((f) => [f.field, f.tier, f.actual]).slice(0, 1), [['played', 'played', 'none']]);
  assert.ok(r.failures.every((f) => f.pointer === '/transform/rotation'));
});

test('a reading off the curve by more than the slack fails, on every kind of value', () => {
  for (const [name, mn] of [['Hero', 'ADBE Rotate Z'], ['Hero', 'ADBE Scale'], ['Fab', 'ADBE Position_0'], ['Hero', TILE]] as const) {
    const actual = channelPrecision(structuredClone(built.run.export));
    const p = leaf(actual, name, mn).played as PlayedReadings;
    const row = p.rows[0] as unknown[];
    const v = row[2];
    row[2] = Array.isArray(v) ? v.map((x: number, n) => (n === 0 ? x + 0.5 : x)) : (v as number) + 0.5;
    const r = check(built, actual);
    assert.equal(r.pass, false, `${name} ${mn}`);
    assert.deepEqual(r.failures.map((f) => [f.field, f.tier]), [['played[0.5]', 'played']], `${name} ${mn}`);
  }
});

test('a reading of the wrong length fails: nothing else would hold a dimension that went missing', () => {
  const actual = channelPrecision(structuredClone(built.run.export));
  const row = (leaf(actual, 'Hero', 'ADBE Scale').played as PlayedReadings).rows[0] as unknown[];
  row[2] = (row[2] as number[]).slice(0, 2);
  assert.deepEqual(check(built, actual).failures.map((f) => [f.field, f.tier]), [['played[0.5]', 'played']]);
});

test('a literal ease.ae is judged by its own numbers in the IR, not by what the build made of them', () => {
  const snapshot = structuredClone(built.snapshot);
  const close = (snapshot.doc.comps[0] as Comp).layers.find((l) => l.name === 'Close') as Layer;
  const fx = close.effects.find((e) => e.kind === 'motionTile');
  assert.ok(fx?.kind === 'motionTile' && 'keys' in fx.tileCenter);
  const ae = (fx.tileCenter.keys[0] as { ae: { easeOut: { speed: number }[] } }).ae;
  (ae.easeOut[0] as { speed: number }).speed *= 0.25;
  const r = check(built, undefined, snapshot);
  assert.ok(r.failures.some((f) => f.tier === 'played' && f.pointer.includes('tileCenter')), JSON.stringify(r.failures.slice(0, 2)));
});

test('a track past 3,000 segments is read every n segments: under the array rule, and the rest are counted, not lost', () => {
  const doc = EASED();
  const comp = doc.comps[0] as Comp;
  comp.durationFrames = 3200;
  comp.workArea = [0, 3200];
  const hero = comp.layers.find((l) => l.name === 'Hero') as Layer;
  hero.outPoint = 3200;
  hero.transform.rotation = { keys: Array.from({ length: 3102 }, (_, t) => ({ t, v: t * 0.5 })) };
  const long = buildAndRun(doc);
  try {
    const p = leaf(long.run.export, 'Hero', 'ADBE Rotate Z').played as PlayedReadings;
    assert.equal(p.every, 2);
    assert.equal(p.rows.length, 1551);
    assert.equal((p.rows[1] as unknown[])[0], 2);
    const r = check(long);
    assert.deepEqual(r.failures.slice(0, 2), []);
    assert.equal(r.skipped.filter((s) => s.field === 'played' && s.pointer === '/transform/rotation').length, 1550);
    assert.equal(r.played.judged + r.played.skipped, r.played.segments);
    // a segment the sampling reads and no row holds is a segment nobody looked at, on a long track as on a short one
    const actual = channelPrecision(structuredClone(long.run.export));
    (leaf(actual, 'Hero', 'ADBE Rotate Z').played as PlayedReadings).rows.splice(1, 1);
    const gap = check(long, actual);
    assert.deepEqual(gap.failures.map((f) => [f.key, f.field, f.actual]), [[2, 'played', 'none']]);
  } finally {
    long.cleanup();
  }
});

test('a time remap that dips below 0 plays at 0, as a curve past any range plays at its edge', () => {
  const doc = runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Spinner:precomp').timeRemap.keys([[0, 0], [30, 45]], { ease: ease.cubic(0.36, 0, 0.66, -0.56) });
    });
  `), fixture(), { script: 'motion/test.js' });
  const remap = buildAndRun(doc);
  try {
    const seen: PlayedSample[] = [];
    const r = checkEases({ snapshot: remap.snapshot, expected: remap.expected, actual: channelPrecision(remap.run.export), observe: (s) => seen.push(s) });
    assert.deepEqual(r.failures.slice(0, 2), []);
    assert.equal(seen.find((s) => s.at === 0.25)?.want[0], 0);
  } finally {
    remap.cleanup();
  }
});

test('observe sees each reading with the curve it was held to', () => {
  const seen: PlayedSample[] = [];
  checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run, observe: (s) => seen.push(s) });
  const first = seen[0] as PlayedSample;
  assert.deepEqual(first.curve(first.frame), first.want);
  assert.equal(seen.length, check(built).played.readings);
});

const CELLS = ['Roving extra', 'Smooth bake extra', 'SHAPE Path ae', 'SHAPE Path cubic inExpo', 'Morph extra', 'Effect Shadow Opacity ae', 'Effect Fill Opacity ae', 'Scale ae', 'Time Remap ae', 'Spatial Position cubic inExpo', 'COLOR Fill custom', 'Selector Start ae', 'Hold one side, BEZIER in extra', 'LINEAR in BEZIER out extra', 'Asymmetric flags extra', 'Zero-delta dimension extra', '1D Opacity outBounce'];

test('every route the matrix holds is judged: nothing here goes to skipped', () => {
  const doc = buildEaseMatrix();
  const comp = doc.comps[0] as Comp;
  comp.layers = comp.layers.filter((l) => CELLS.includes(l.name));
  assert.equal(comp.layers.length, CELLS.length);
  const cells = buildAndRun(doc);
  try {
    const r = check(cells);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.played.skipped, 0);
    assert.equal(r.played.judged, r.played.segments);
    assert.ok(r.played.segments > 50, JSON.stringify(r.played));
    // the literal rows are the ones whose cubic leaves the property's range or its own end: AE's answers, 255 and 1 and the shortened SHAPE side
    const seen: PlayedSample[] = [];
    checkEases({ snapshot: cells.snapshot, expected: cells.expected, actual: channelPrecision(cells.run.export), observe: (s) => seen.push(s) });
    assert.equal(seen.find((s) => s.layer === 'Effect Shadow Opacity ae' && s.at === 0.5)?.want[0], 255);
    assert.equal(seen.find((s) => s.layer === 'Effect Fill Opacity ae' && s.at === 0.5)?.want[0], 1);
    const z = seen.filter((s) => s.layer === 'Scale ae').map((s) => s.got[2]);
    assert.deepEqual([...new Set(z)], [100], 'a dimension that does not move plays flat, whatever speed it holds');
  } finally {
    cells.cleanup();
  }
});

test('a path is held on its tangents too, not only its vertices', () => {
  const doc = buildEaseMatrix();
  const comp = doc.comps[0] as Comp;
  comp.layers = comp.layers.filter((l) => l.name === 'SHAPE Path cubic inExpo');
  const cell = buildAndRun(doc);
  try {
    assert.equal(check(cell).pass, true);
    for (const field of ['i', 'o'] as const) {
      const actual = channelPrecision(structuredClone(cell.run.export));
      const l = actual.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'SHAPE Path cubic inExpo') as ExportDoc['comps'][number]['layers'][number];
      const stack: PropertyGroup[] = [l.props];
      let path_: RawProperty | undefined;
      while (stack.length > 0 && path_ === undefined) {
        for (const c of (stack.pop() as PropertyGroup).children) {
          if ((c as RawProperty).played !== undefined) path_ = c as RawProperty;
          else if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
        }
      }
      assert.ok(path_, 'no leaf holds readings');
      const reading = ((path_.played as PlayedReadings).rows[0] as unknown[])[2] as Record<'i' | 'o', number[][]>;
      ((reading[field][0] as number[])[0] as number) += 0.5;
      assert.deepEqual(check(cell, actual).failures.map((f) => [f.field, f.tier]), [['played[0.5]', 'played']], field);
    }
  } finally {
    cell.cleanup();
  }
});

const LITERAL = { temporalContinuous: false, temporalAutoBezier: false };

test('a literal HOLD key asks nothing to play, as a hold: true key does', () => {
  const doc = EASED();
  const hero = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
  const flat = [{ speed: 0, influence: 16.67 }];
  hero.transform.rotation = { keys: [{ t: 0, v: 0, ae: { interpIn: 'LINEAR', interpOut: 'HOLD', easeIn: flat, easeOut: flat, ...LITERAL } }, { t: 20, v: 90, ae: { interpIn: 'HOLD', interpOut: 'LINEAR', easeIn: flat, easeOut: flat, ...LITERAL } }] };
  const held = buildAndRun(doc);
  try {
    const r = check(held);
    assert.deepEqual(r.failures.slice(0, 2), []);
    assert.equal(r.pass, true);
    assert.deepEqual((leaf(held.run.export, 'Hero', 'ADBE Rotate Z').played as PlayedReadings).rows, [], 'nothing was read in a hold');
  } finally {
    held.cleanup();
  }
});

test('a literal ease on a curved Position walks the block\'s own tangents, and its speed is a share of that path', () => {
  const doc = EASED();
  const fab = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Fab') as Layer;
  const block = (speedIn: number, speedOut: number, tanIn: number[], tanOut: number[]): NonNullable<Keyframe<unknown>['ae']> => ({ interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: speedIn, influence: 40 }], easeOut: [{ speed: speedOut, influence: 40 }], tanIn, tanOut, ...LITERAL });
  fab.transform.position = { keys: [{ t: 0, v: [100, 100], ae: block(0, 300, [0, 0], [120, 0]) }, { t: 30, v: [300, 300], ae: block(150, 0, [0, -120], [0, 0]) }] };
  const curved = buildAndRun(doc);
  try {
    const r = check(curved);
    assert.deepEqual(r.failures.slice(0, 2), []);
    assert.equal(r.pass, true);
    const seen: PlayedSample[] = [];
    checkEases({ snapshot: curved.snapshot, expected: curved.expected, actual: channelPrecision(curved.run.export), observe: (s) => seen.push(s) });
    const mid = seen.find((s) => s.layer === 'Fab' && s.pointer === '/transform/position' && s.at === 0.5) as PlayedSample;
    const chord = (mid.from[0] as number) + ((mid.to[0] as number) - (mid.from[0] as number)) * ((mid.want[1] as number) - (mid.from[1] as number)) / ((mid.to[1] as number) - (mid.from[1] as number));
    assert.ok(Math.abs((mid.want[0] as number) - chord) > 20, `the curve should stand off the chord: ${mid.want[0]} and ${chord}`);
  } finally {
    curved.cleanup();
  }
});

test('the slack is what L-39 says, kind by kind, and one step past it fails', () => {
  assert.equal(playedSlack('oneD', [0], [100], 0), 2 * 2 ** (6 - 23));
  assert.equal(playedSlack('color', [0.2], [0.75], 0), 2 * 2 ** (-1 - 23));
  assert.equal(playedSlack('oneD', [99.3], [99.2], 0, 17), 19 * 2 ** (6 - 23), 'L-32: a settling spring stands its handles far from a tiny delta');
  assert.equal(playedSlack('spatial', [0, 0], [1, 1], 0), SPATIAL_SLACK);
  assert.equal(playedSlack('spatial', [0, 0], [1, 1], 0, 0, 3000), SPATIAL_SLACK + 0.3, 'AE walks a long path less closely');
  assert.equal(playedSlack('shape', [0, 0], [0.5, 0.25], 0), 2 ** -15 + 2 * 2 ** -24);
  assert.equal(playedSlack('shape', [17, 1000], [18, 1500], 0), 2 ** -15 + 2 * 2 ** (10 - 23), 'a large path is limited by its float32 first, on every coordinate');
  const off = (name: string, mn: string, by: number): EaseCheckResult => {
    const actual = channelPrecision(structuredClone(built.run.export));
    const row = (leaf(actual, name, mn).played as PlayedReadings).rows[0] as unknown[];
    const v = row[1];
    row[1] = Array.isArray(v) ? v.map((x: number, n) => (n === 0 ? x + by : x)) : (v as number) + by;
    return check(built, actual);
  };
  const tile = SPATIAL_SLACK + SPATIAL_SHARE * Math.hypot(50, 60);
  assert.equal(off('Hero', TILE, tile * 0.9).pass, true);
  assert.equal(off('Hero', TILE, tile * 1.1).pass, false);
  assert.equal(off('Hero', 'ADBE Rotate Z', 2 ** -13).pass, true, 'inside two ulps of 1080');
  assert.equal(off('Hero', 'ADBE Rotate Z', 2 ** -11).pass, false);
});
