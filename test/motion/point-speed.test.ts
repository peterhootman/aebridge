// L-38: an effect's Point param on a shape or a text layer reads a speed in comp heights per second, and AE draws what it reads. p37 on
// 26.5: a BEZIER speed of 156.2 px/s written as it stands drew a curve 24.7 px off a Position with the same keys, on a 78 px move, and
// 156.2 / 300 in a 500x300 comp drew it within 0.0065 px. AE stores whatever it is given, so the speed tiers passed the wrong number and
// only the LINEAR sides, which AE derives, gave it away, 400 times low on the 400x400 matrix.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeirProject, AeKeyData, Comp, Effect, ExportDoc, Keyframe, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { pointSpeedTrip, pointSpeedUnit } from '../../src/ae/track-info.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, snippet, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const TILE = 'ADBE Tile-0001';
const KEYS = '[[0, [100, 100]], [30, [150, 160]]]';
let built: BuiltRun;

const TILED = ['Hero', 'Fab', 'Close', 'Label', 'Plate', 'Spinner'];

/** A scene whose shape, text, solid and precomp layers each hold a Motion Tile: the API keys an effect, it does not add one. */
function scene(): AeirProject {
  const doc = runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ comp }) => {
      comp.add.text('Label', { text: 'Tile' }, { at: [40, 100] });
      comp.add.solid('Plate', '#ff0000', { size: [200, 100] });
    });
  `), fixture(), { script: 'motion/scene.js' });
  for (const layer of (doc.comps[0] as Comp).layers) {
    if (!TILED.includes(layer.name)) continue;
    layer.effects.push({ kind: 'motionTile', outputWidth: { k: 100 }, outputHeight: { k: 100 }, tileCenter: { k: [200, 200] }, tileWidth: { k: 100 }, tileHeight: { k: 100 } } as Effect);
  }
  return doc;
}

before(() => {
  built = buildAndRun(runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      const k = ${KEYS};
      sel('Hero').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
      sel('Fab').effect('Motion Tile').tileCenter.keys(k);
      sel('Close').effect('Motion Tile').tileCenter.keys(k, { ease: ease.ae(0, 33, 120, 50) });
      sel('Label').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
      sel('Plate').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
      sel('Spinner:precomp').effect('Motion Tile').tileCenter.keys(k, { ease: ease.outExpo });
    });
  `), scene(), { script: 'motion/test.js' }));
});
after(() => built.cleanup());

function point(doc: ExportDoc, name: string): RawProperty {
  const l = doc.comps.flatMap((c) => c.layers).find((x) => x.identity.name === name);
  assert.ok(l, name);
  const stack: PropertyGroup[] = [l.props];
  while (stack.length > 0) {
    for (const c of (stack.pop() as PropertyGroup).children) {
      if (c.mn === TILE) return c as RawProperty;
      if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
    }
  }
  throw new Error(`no ${TILE} on ${name}`);
}

const key = (l: RawProperty, k: number): AeKeyData => (l.keys as (Keyframe<unknown> & { ae: AeKeyData })[])[k]?.ae as AeKeyData;
const firstSpeed = (name: string): number => key(point(built.expected, name), 0).easeOut[0]?.speed as number;
const HEIGHT = 800;

test('the run passes, and every layer kind holds the speed AE draws', () => {
  const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run });
  assert.deepEqual(r.failures.slice(0, 3), []);
  assert.equal(r.pass, true);
  // the eased cells share an ease, so the same px/s reaches each, and only the two with no source divide it by the comp's height
  const px = firstSpeed('Plate');
  assert.ok(px > 100, `outExpo starts fast, ${px}`);
  assert.equal(firstSpeed('Hero'), px / HEIGHT);
  assert.equal(firstSpeed('Label'), px / HEIGHT);
  assert.equal(firstSpeed('Spinner'), px);
});

test('a LINEAR segment on a shape layer reads the chord in comp heights, what AE derives, and it passes the readback', () => {
  const speed = key(point(built.run.export, 'Fab'), 0).easeOut[0]?.speed as number;
  assert.ok(Math.abs(speed - Math.hypot(50, 60) / HEIGHT) < 1e-9, String(speed));
});

test('a build that wrote px on a shape layer fails at the handle tier, though AE stores it and every speed compare agrees', () => {
  const expected = structuredClone(built.expected);
  const actual = channelPrecision(structuredClone(built.run.export));
  for (const doc of [expected, actual]) {
    const l = point(doc, 'Hero');
    for (const k of [0, 1]) for (const e of [...key(l, k).easeIn, ...key(l, k).easeOut]) e.speed *= HEIGHT;
  }
  const r = checkEases({ snapshot: built.snapshot, expected, actual, run: built.run.run });
  assert.equal(r.pass, false);
  assert.ok(r.failures.some((f) => f.tier === 'handle' && f.field.startsWith('handleOut')), JSON.stringify(r.failures.slice(0, 3)));
  assert.equal(r.failures.some((f) => /^speed(In|Out)\[/.test(f.field)), false, 'the compare with `expected` cannot see it: both moved together');
});

test('a literal ae key has no handle for that tier, so `expected` is held to the IR: px on it fails too', () => {
  const expected = structuredClone(built.expected);
  const actual = channelPrecision(structuredClone(built.run.export));
  for (const doc of [expected, actual]) {
    const l = point(doc, 'Close');
    for (const k of [0, 1]) for (const e of [...key(l, k).easeIn, ...key(l, k).easeOut]) e.speed *= HEIGHT;
  }
  const r = checkEases({ snapshot: built.snapshot, expected, actual, run: built.run.run });
  assert.equal(r.pass, false);
  assert.deepEqual(r.failures.map((f) => [f.field, f.tier]), [['speedUnitOut[0]', 'bit']], JSON.stringify(r.failures.slice(0, 3)));
  assert.equal(r.failures.some((f) => f.tier === 'handle'), false, 'no handle here');
});

test('a written speed trips through the source\'s height on a layer that has one: one ulp, and only that one', () => {
  const x = 488.14060474416596;
  assert.equal((x / 40) * 40, 488.1406047441659, 'Spinner, the reading that found this');
  assert.equal(firstSpeed('Spinner'), x);
  const once = (speed: number): ReturnType<typeof checkEases> => {
    const actual = channelPrecision(structuredClone(built.run.export));
    key(point(actual, 'Spinner'), 0).easeOut[0]!.speed = speed;
    return checkEases({ snapshot: built.snapshot, expected: built.expected, actual, run: built.run.run });
  };
  const speedRows = (r: ReturnType<typeof checkEases>) => r.failures.filter((f) => f.field === 'speedOut[0]');
  assert.deepEqual(speedRows(once(488.1406047441659)), [], 'the trip passes');
  assert.equal(speedRows(once(488.14060474416602)).length, 1, 'an ulp the other way does not');
  assert.equal(pointSpeedTrip('/effects/0/tileCenter', (built.snapshot.doc.comps[0] as Comp).layers.find((l) => l.name === 'Spinner') as never, built.snapshot.doc), 40);
  assert.equal(pointSpeedTrip('/effects/0/tileCenter', (built.snapshot.doc.comps[0] as Comp).layers.find((l) => l.name === 'Plate') as never, built.snapshot.doc), 100);
  assert.equal(pointSpeedTrip('/effects/0/tileCenter', (built.snapshot.doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as never, built.snapshot.doc), null, 'no source, no trip');
  assert.equal(pointSpeedTrip('/effects/0/tileWidth', (built.snapshot.doc.comps[0] as Comp).layers.find((l) => l.name === 'Plate') as never, built.snapshot.doc), null, 'a scalar has none');
});

test('only a 2D point on an effect, on a layer with no source', () => {
  const layer = (kind: string): never => ({ kind, effects: [{ kind: 'motionTile' }] }) as never;
  assert.equal(pointSpeedUnit('/effects/0/tileCenter', layer('shape'), 360), 360);
  assert.equal(pointSpeedUnit('/effects/0/tileCenter', layer('text'), 360), 360);
  for (const kind of ['solid', 'precomp', 'footage']) assert.equal(pointSpeedUnit('/effects/0/tileCenter', layer(kind), 360), 1, kind);
  assert.equal(pointSpeedUnit('/effects/0/tileWidth', layer('shape'), 360), 1, 'a scalar is its own unit');
  assert.equal(pointSpeedUnit('/transform/position', layer('shape'), 360), 1);
});

test('the fake reads p37: the divisor is the comp\'s height, and a speed there draws the control\'s curve only when it is in that unit', () => {
  const { value } = snippet(
    "var mk = function (c, shape) { var l = shape ? c.layers.addShape() : c.layers.addSolid([1, 0, 0], 's', 400, 300, 1, 2); return l.property('ADBE Effect Parade').addProperty('ADBE Tile').property('ADBE Tile-0001'); };" +
      " var wide = app.project.items.addComp('w', 500, 300, 1, 2, 30), tall = app.project.items.addComp('t', 300, 500, 1, 2, 30);" +
      " var A = [100, 100], B = [150, 160], C = Math.sqrt(6100), E = function (s, i) { return new KeyframeEase(s, i); };" +
      " var read = function (p) { p.setValuesAtTimes([0, 1], [A, B]); return p.keyOutTemporalEase(1)[0].speed; };" +
      " var eased = function (p, s) { p.setValuesAtTimes([0, 1], [A, B]); p.setTemporalEaseAtKey(1, [E(0, 33)], [E(s, 50)]); p.setTemporalEaseAtKey(2, [E(0, 50)], [E(0, 33)]); return p.valueAtTime(0.4, false)[0]; };" +
      " var ctl = wide.layers.addNull(2).property('ADBE Transform Group').property('ADBE Position');" +
      " [read(mk(wide, true)), read(mk(tall, true)), read(mk(wide, false)), eased(ctl, C * 2), eased(mk(wide, false), C * 2), eased(mk(wide, true), C * 2 / 300), eased(mk(wide, true), C * 2)]",
  );
  const [wide, tall, solid, control, onSolid, inHeights, inPx] = value as number[];
  assert.ok(Math.abs((wide as number) - Math.hypot(50, 60) / 300) < 1e-9);
  assert.ok(Math.abs((tall as number) - Math.hypot(50, 60) / 500) < 1e-9);
  assert.ok(Math.abs((solid as number) - Math.hypot(50, 60)) < 1e-9);
  assert.ok(Math.abs((onSolid as number) - (control as number)) < 1e-6, 'a solid reads px');
  assert.ok(Math.abs((inHeights as number) - (control as number)) < 1e-6, 'a shape layer, in comp heights');
  assert.ok(Math.abs((inPx as number) - (control as number)) > 1, 'a shape layer, in px, is another curve');
});

test('the fake trips a written speed as p37 counted: through the height on a solid and a precomp, not at all on a shape or a Position', () => {
  const { value } = snippet(
    "var c = app.project.items.addComp('c', 500, 300, 1, 2, 30), n = app.project.items.addComp('n', 41, 59, 1, 2, 30), E = function (s, i) { return new KeyframeEase(s, i); };" +
      " var fx = function (l) { return l.property('ADBE Effect Parade').addProperty('ADBE Tile').property('ADBE Tile-0001'); };" +
      " var count = function (p, h) { var i, x, got, same = 0, trip = 0; p.setValuesAtTimes([0, 1], [[100, 100], [150, 160]]);" +
      " for (i = 1; i <= 400; i++) { x = (i * 37.123456789) / 7 + i / 3; p.setTemporalEaseAtKey(1, [E(0, 33)], [E(x, 16)]); got = p.keyOutTemporalEase(1)[0].speed; if (got === x) { same++; } if (got === (x / h) * h) { trip++; } } return [same, trip]; };" +
      " [count(fx(c.layers.addSolid([1, 0, 0], 's', 37, 113, 1, 2)), 113), count(fx(c.layers.add(n)), 59), count(fx(c.layers.addShape()), 300), count(c.layers.addNull(2).property('ADBE Transform Group').property('ADBE Position'), 300)]",
  );
  const [solid, precomp, shape, position] = value as number[][];
  assert.deepEqual(solid, [369, 400], 'p37 trip_solid_37x113');
  assert.deepEqual(precomp, [374, 400], 'p37 trip_precomp_41x59');
  assert.equal(shape?.[0], 400);
  assert.equal(position?.[0], 400);
});
