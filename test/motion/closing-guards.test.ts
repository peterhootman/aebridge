// Guards with no test before the fourth review round: each case here is a mutation of a ruling's code that passed every focused test.
// The code was right where the review read it; a guard nobody tests is the kind of line a later fix removes.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { pointSpeedTrip, pointSpeedUnit } from '../../src/ae/track-info.ts';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, AeKeyData, Comp, Effect, ExportDoc, Keyframe, Layer, PropertyGroup, RawProperty, Vec2 } from '../../src/ir/types.ts';
import { bake, unbake } from '../../src/motion/bake.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import type { KeyedTrack } from '../../src/motion/keys.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script, session } from './api-util.ts';

const run = (body: string, scene: AeirProject = fixture()): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ comp, sel }) => {
    ${body}
  });
`), scene, { script: 'motion/guard.js' });

const layerOf = (d: AeirProject, name: string): Layer => d.comps.flatMap((c) => c.layers).find((l) => (l.figmaName ?? l.name) === name) as Layer;
const rebaseAt = (doc: AeirProject): number[] => doc.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').map((i) => (i.data as { at: number }).at);

// ---------------------------------------------------------------------------------------------------- L-38's height

test('a precomp\'s trip reads the nested comp\'s height, on a comp that is not square (p37: 41x59 read 400 of 400 through its height)', () => {
  const layer = { kind: 'precomp', comp: 'c', effects: [{ kind: 'motionTile' }] } as never;
  const doc = { comps: [{ id: 'c', width: 41, height: 59 }], footage: [] } as never;
  assert.equal(pointSpeedTrip('/effects/0/tileCenter', layer, doc), 59);
});

test('an adjustment layer has a source, so it trips as a solid does', () => {
  const layer = { kind: 'adjustment', footage: 'f', effects: [{ kind: 'motionTile' }] } as never;
  const doc = { comps: [], footage: [{ id: 'f', source: { width: 33, height: 77 } }] } as never;
  assert.equal(pointSpeedTrip('/effects/0/tileCenter', layer, doc), 77);
});

test('a comp height AE rounds is the height it reads: 40-project builds a whole height of at least 4', () => {
  const layer = (kind: string): never => ({ kind, effects: [{ kind: 'motionTile' }] }) as never;
  assert.equal(pointSpeedUnit('/effects/0/tileCenter', layer('shape'), 40.5), 41);
  assert.equal(pointSpeedUnit('/effects/0/tileCenter', layer('text'), 33.4), 33);
  assert.equal(pointSpeedUnit('/effects/0/tileCenter', layer('shape'), 2.4), 4);
  assert.equal(pointSpeedUnit('/effects/0/tileCenter', layer('shape'), 1), 4);
  const precomp = { kind: 'precomp', comp: 'c', effects: [{ kind: 'motionTile' }] } as never;
  assert.equal(pointSpeedTrip('/effects/0/tileCenter', precomp, { comps: [{ id: 'c', width: 40, height: 40.5 }], footage: [] } as never), 41);
});

test('an eased Point on a shape in a nested comp of a fractional height plays the IR\'s curve', () => {
  const scene = fixture();
  (scene.comps[1] as Comp).height = 40.5;
  delete (layerOf(scene, 'Spinner') as { origin?: unknown }).origin;
  delete (scene.comps[1] as { origin?: unknown }).origin;
  layerOf(scene, 'Spinner dot').effects.push({
    kind: 'motionTile', outputWidth: { k: 100 }, outputHeight: { k: 100 }, tileWidth: { k: 100 }, tileHeight: { k: 100 },
    tileCenter: { keys: [{ t: 0, v: [10, 10], easeOut: { x: 0.16, y: 1 } }, { t: 30, v: [60, 70], easeIn: { x: 0.3, y: 1 } }] },
  } as unknown as Effect);
  const built = buildAndRun(scene);
  try {
    const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run });
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  } finally {
    built.cleanup();
  }
});

// ------------------------------------------------------------------------------------------------ the two speed tiers

let built: BuiltRun;
const FAB = ['Fab', 'ADBE Tile-0001'] as const;
const MENU = ['Menu', 'ADBE Rotate Z'] as const;

before(() => {
  const scene = fixture();
  layerOf(scene, 'Fab').effects.push({ kind: 'motionTile', outputWidth: { k: 100 }, outputHeight: { k: 100 }, tileCenter: { k: [200, 200] }, tileWidth: { k: 100 }, tileHeight: { k: 100 } } as Effect);
  built = buildAndRun(run(`
    sel('Fab').effect('Motion Tile').tileCenter.keys([[0, [100, 100]], [30, [150, 160]]]);
    sel('Menu').rotation.keys([[0, 0, ease.linear], [20, 90, ease.inOutCubic], [40, 180]]);
  `, scene));
});
after(() => built.cleanup());

function leaf(doc: ExportDoc, [layer, mn]: readonly [string, string]): RawProperty {
  const l = doc.comps.flatMap((c) => c.layers).find((x) => x.identity.name === layer);
  assert.ok(l);
  const stack: PropertyGroup[] = [l.props];
  while (stack.length > 0) {
    for (const c of (stack.pop() as PropertyGroup).children) {
      if (c.mn === mn && !Array.isArray((c as PropertyGroup).children)) return c as RawProperty;
      if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
    }
  }
  throw new Error(`no ${mn}`);
}

const aeOf = (l: RawProperty, k: number): AeKeyData => (l.keys as (Keyframe<unknown> & { ae: AeKeyData })[])[k]?.ae as AeKeyData;

test('L-4\'s float32 allowance is in the unit the track reads: at 800 px high a LINEAR side gets 800 times less of it', () => {
  const actual = channelPrecision(structuredClone(built.run.export));
  const side = aeOf(leaf(actual, FAB), 0).easeOut[0] as { speed: number };
  // just past the 1e-3 of 11.3: inside what one ulp of a 160 px value allows in px per second, far outside it in comp heights
  side.speed += 1.01e-3;
  const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual, run: built.run.run });
  assert.ok(r.failures.some((f) => f.field === 'speedOut[0]'), JSON.stringify(r.failures.slice(0, 2)));
});

test('a literal HOLD on the far key is a hold the key asks for: L-19 clause 1 reads it from the IR', () => {
  const snapshot = structuredClone(built.snapshot);
  const expected = structuredClone(built.expected);
  const actual = channelPrecision(structuredClone(built.run.export));
  const menu = (snapshot.doc.comps[0] as Comp).layers.find((l) => (l.figmaName ?? l.name) === 'Menu') as Layer;
  const keys = (menu.transform.rotation as KeyedTrack<number>).keys;
  const far = keys[1] as Keyframe<number>;
  delete far.easeIn;
  delete (keys[0] as Keyframe<number>).easeOut;
  far.ae = { ...aeOf(leaf(built.expected, MENU), 1), interpIn: 'HOLD' };
  for (const doc of [expected, actual]) aeOf(leaf(doc, MENU), 1).interpIn = 'HOLD';
  const r = checkEases({ snapshot, expected, actual, run: built.run.run });
  assert.deepEqual(r.failures.filter((f) => f.field === 'handle'), []);
});

test('a straight segment with one BEZIER side compares that side alone: a LINEAR side has no handle to read', () => {
  const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run });
  assert.equal(r.pass, true);
  assert.equal(r.byTier.handle, 4 + 1, 'Fab has no BEZIER side; Menu: x and y of the two sides of 20 to 40, and the one BEZIER side of 0 to 20');
});

// ------------------------------------------------------------------------------------------------------------- L-30

const NODE = "const it = comp.add.squircle('Dot', { size: [20, 20], radii: 2, smoothing: 0, at: [X, 400] }); const rig = comp.add.null('Rig');";

test('a rebase at the far end that would start the layer off the comp is an exit, whatever the other two readings say', () => {
  const out = run(`${NODE.replace('X', '350')} rig.position.keys([[0, [200, 400]], [30, [-100, 400]]]); it.parentTo(rig);`);
  assert.deepEqual(rebaseAt(out), [0], 'at the far end it would sit at 650 on frame 0');
});

test('a rebase on the design that would carry the layer off the comp at the end is an exit, with the two other readings on the comp', () => {
  const out = run(`${NODE.replace('X', '300')} rig.position.keys([[0, [200, 400]], [30, [400, 400]]]); it.parentTo(rig);`);
  assert.deepEqual(rebaseAt(out), [0], 'carried to 500 at the end, in a comp 400 wide');
});

test('a null reads as the point it sits on, and the comp\'s edge is on the comp', () => {
  const out = run(`const n = comp.add.null('N'); const rig = comp.add.null('Rig'); rig.position.keys([[0, [200, 400]], [30, [400, 400]]]); n.parentTo(rig);`);
  assert.deepEqual(rebaseAt(out), [30], 'from 0 to 400, both edges of the comp, so it stays on and it is a move');
});

// ------------------------------------------------------------------------------------------------------------- L-31

const position = (d: AeirProject): KeyedTrack<Vec2> => layerOf(d, 'Fab').transform.position as KeyedTrack<Vec2>;
const ONE = "const pos = sel('Fab').position; pos.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12 });";

function retuned(edit: { stiffness: number; damping: number }, tail: string): AeirProject {
  const doc = unbake(run(`${ONE} ${tail}`));
  Object.assign(position(doc).authored as object, edit);
  return bake(doc);
}

test('two springs that share a key after comp.fps keep that key, the first one settled, and nothing warns: the same spring is the same spring', () => {
  const two = `const o = sel('Fab').opacity; o.spring({ from: 0, to: 100, stiffness: 200, damping: 10, at: 10 }); o.spring({ to: 20, stiffness: 120, damping: 9, at: 50 });`;
  for (const rate of [15, 12, 10]) {
    const a = run(`${two} comp.fps(${rate});`);
    const b = bake(unbake(a));
    const track = (d: AeirProject): KeyedTrack<number> => ((layerOf(d, 'Fab') as Extract<Layer, { kind: 'shape' }>).contents[0] as unknown as { transform: { opacity: KeyedTrack<number> } }).transform.opacity;
    const runs = (d: AeirProject): unknown[] => (track(d).baked?.source?.runs ?? []).map((r) => [r.from, r.to, r.settled]);
    assert.ok(runs(a).length === 2, `rate ${rate}`);
    assert.deepEqual(runs(b), runs(a), `rate ${rate}: the record stands`);
    assert.equal((runs(b)[0] as unknown[])[2], 'threshold', `rate ${rate}`);
    assert.deepEqual(b.report.filter((i) => i.code === 'SPRING_CLIPPED' && i.level === 'warn'), [], `rate ${rate}: the spring reached its target, and nothing snaps`);
  }
});

test('a softer first spring stops on the key it shares with the next one, and says so: that key is the next spring\'s start', () => {
  const baked = run("const pos = sel('Fab').position; const a = pos.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 0 }); pos.spring({ to: [100, 640], stiffness: 300, damping: 20, at: a });");
  const was = position(baked).baked?.source?.runs ?? [];
  assert.equal(was.length, 2);
  assert.equal(was[0]?.to, was[1]?.from, 'the two runs share a key');
  const doc = unbake(baked);
  Object.assign((position(doc).unbaked?.source?.runs[0] as { authored: object }).authored, { stiffness: 30, damping: 3 });
  const out = bake(doc);
  const now = position(out).baked?.source?.runs ?? [];
  assert.deepEqual(now.map((r) => [r.from, r.to]), was.map((r) => [r.from, r.to]));
  assert.equal(now[0]?.settled, 'clipped');
  assert.match(out.report.find((i) => i.code === 'SPRING_CLIPPED' && i.level === 'warn')?.message ?? '', /stops it/);
});

test('a softer spring stops the frame before the key in its way, so no two keys share a frame', () => {
  const t = position(retuned({ stiffness: 20, damping: 1.5 }, 'pos.to([100, 100], { at: 55, dur: 5 });'));
  const frames = t.keys.map((k) => k.t);
  assert.deepEqual(frames, [...new Set(frames)].sort((a, b) => a - b));
});

test('the key after a spring that ran on loses the speed of the shorter segment', () => {
  const tail = 'pos.to([100, 100], { at: 55 }); pos.to([0, 0], { at: 70, ease: ease.ae(0, 33, 0, 33) });';
  const was = position(run(`${ONE} ${tail}`)).keys.find((k) => k.t === 55);
  assert.ok(was?.ae, 'the literal side seals a block on the key');
  const now = position(retuned({ stiffness: 20, damping: 1.5 }, tail)).keys.find((k) => k.t === 55);
  const speed = now?.ae?.easeIn[0]?.speed as number;
  const chord = Math.hypot(320 - 100, 640 - 100);
  assert.ok(Math.abs(speed - chord * 30) < 1e-6, `the segment arriving at it is one frame now, ${chord * 30} px/s, and the old number was ${was.ae.easeIn[0]?.speed}; read ${speed}`);
});

// ------------------------------------------------------------------------------------------------------------- L-36

test('a bake a lower rate thins out stays thinned, even where a frame is free', () => {
  const s = session();
  const hero = s.layer('Hero');
  hero.opacity = { keys: [{ t: 0, v: 0 }, { t: 20, v: 40 }, { t: 21, v: 60 }, { t: 40, v: 100 }], baked: { kind: 'foreign-dense', from: 0, to: 40, everyFrame: 1, smooth: false } } as Layer['opacity'];
  s.api.comp.fps(7.5);
  assert.deepEqual((hero.opacity as KeyedTrack<number>).keys.map((k) => k.t), [0, 5, 10]);
  assert.equal(s.report.some((i) => i.code === 'TIME_ROUNDED' && i.level === 'warn'), false);
});

// ------------------------------------------------------------------------------------------------------------- L-37

const REMAP = (remap: unknown): AeirProject => {
  const doc = fixture();
  (layerOf(doc, 'Spinner') as { timeRemap?: unknown }).timeRemap = remap;
  return doc;
};
const rangeRows = (doc: AeirProject) => lint(doc, 'ae').filter((i) => i.code === 'IR_VALUE_RANGE');

test('half a frame past either end of the nested comp refuses: the bound is the comp, not the nearest frame', () => {
  assert.equal(rangeRows(REMAP({ keys: [{ t: 0, v: 0 }, { t: 30, v: 90.5 }] })).length, 1);
  assert.equal(rangeRows(REMAP({ keys: [{ t: 0, v: -0.5 }, { t: 30, v: 30 }] })).length, 1);
  assert.deepEqual(rangeRows(REMAP({ keys: [{ t: 0, v: 0 }, { t: 30, v: 90 }] })), [], 'the end itself is legal');
});

test('L-56: a remap below 0 says raise the key, and one past the end still says lower it or lengthen the comp', () => {
  const below = rangeRows(REMAP({ keys: [{ t: 0, v: -1 }, { t: 30, v: 30 }] }))[0]?.message ?? '';
  assert.match(below, /holds frame -1 of comp Spinner.*raise the key to 0 or above/);
  assert.doesNotMatch(below, /lower the key|lengthen/);
  assert.match(rangeRows(REMAP({ keys: [{ t: 0, v: 0 }, { t: 30, v: 91 }] }))[0]?.message ?? '', /lower the key, or lengthen Spinner/);
});

test('PRECOMP_RUNS_OUT says from a frame only when the remap stays on the end, and at a frame when it leaves again', () => {
  const text = (doc: AeirProject): string => lint(doc, 'ae').find((i) => i.code === 'PRECOMP_RUNS_OUT')?.message ?? '';
  assert.match(text(REMAP({ keys: [{ t: 0, v: 90 }, { t: 30, v: 0 }] })), /goes blank at about frame 0 of comp Home/);
  assert.match(text(REMAP({ keys: [{ t: 0, v: 0 }, { t: 30, v: 90 }, { t: 40, v: 90 }] })), /goes blank from about frame 30 of comp Home/);
});

test('a static remap past the end refuses too: AE fails the layer on that one key as well', () => {
  assert.equal(rangeRows(REMAP({ k: 120 })).length, 1);
  assert.deepEqual(rangeRows(REMAP({ k: 30 })), []);
});
