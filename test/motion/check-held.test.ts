// L-19 clause 1 must not lean on the compile: `held` read HOLD from `expected`, so an eased segment built as HOLD counted as held and
// passed, and a straight segment written BEZIER at the wrong speed was skipped. Here the snapshot's handles and a build that lost them
// disagree by hand, the way a compile fault would leave them; both documents agree with each other, as a real fault's would.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeKeyData, ExportDoc, Keyframe, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, handleNoise } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const EASED = ['Hero', 'ADBE Rotate Z'] as const;
const STRAIGHT = ['Fab', 'ADBE Rotate Z'] as const;
// a straight segment beside an eased key: 6.5 step 6 names it BEZIER on that key's side and leaves its far end LINEAR
const MIXED = ['Menu', 'ADBE Rotate Z'] as const;
let built: BuiltRun;

before(() => {
  built = buildAndRun(runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Hero').rotation.keys([[0, 0], [20, 90]], { ease: ease.inOutCubic });
      sel('Fab').rotation.keys([[0, 0], [20, 90]]);
      sel('Menu').rotation.keys([[0, 0, ease.linear], [20, 90, ease.inOutCubic], [40, 180]]);
    });
  `), fixture(), { script: 'motion/test.js' }));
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

const ae = (l: RawProperty, k: number): AeKeyData => (l.keys as (Keyframe<unknown> & { ae: AeKeyData })[])[k]?.ae as AeKeyData;

function faulted(at: readonly [string, string], fault: (first: AeKeyData, second: AeKeyData) => void): ReturnType<typeof checkEases> {
  const expected = structuredClone(built.expected);
  const actual = channelPrecision(structuredClone(built.run.export));
  for (const doc of [expected, actual]) fault(ae(leaf(doc, at), 0), ae(leaf(doc, at), 1));
  return checkEases({ snapshot: built.snapshot, expected, actual, run: built.run.run });
}

test('the run they start from passes', () => {
  assert.equal(checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run }).pass, true);
});

test('an eased segment the compile turned into HOLD fails: the build saying HOLD does not make it one', () => {
  const c = faulted(EASED, (a, b) => {
    a.interpOut = 'HOLD';
    b.interpIn = 'HOLD';
  });
  assert.equal(c.pass, false);
  assert.ok(c.failures.some((f) => f.field === 'handle' && f.expected === 'BEZIER'), JSON.stringify(c.failures.slice(0, 3)));
});

test('a straight segment written BEZIER at speed 0 fails on the diagonal, though the build and the export agree on it', () => {
  const c = faulted(STRAIGHT, (a, b) => {
    a.interpOut = 'BEZIER';
    b.interpIn = 'BEZIER';
    a.easeOut = a.easeOut.map((e) => ({ ...e, speed: 0 }));
    b.easeIn = b.easeIn.map((e) => ({ ...e, speed: 0 }));
  });
  assert.equal(c.pass, false);
  assert.ok(c.failures.some((f) => f.field.includes('.diagonal[')), JSON.stringify(c.failures.slice(0, 3)));
});

test('a straight segment BEZIER at its own average speed is on the diagonal, and passes: the rule of 6.5 step 6 asks for it', () => {
  const c = faulted(STRAIGHT, (a, b) => {
    a.interpOut = 'BEZIER';
    b.interpIn = 'BEZIER';
  });
  assert.deepEqual(c.failures.filter((f) => f.field.includes('.diagonal[')), []);
});

test('a straight segment the compile turned into HOLD fails: a line that holds and then cuts is no line', () => {
  const c = faulted(STRAIGHT, (a, b) => {
    a.interpOut = 'HOLD';
    b.interpIn = 'HOLD';
  });
  assert.equal(c.pass, false);
  assert.ok(c.failures.some((f) => f.field === 'handle' && f.expected === 'BEZIER'), JSON.stringify(c.failures.slice(0, 3)));
});

test('the segment beside an eased key is the shape the rule writes: the run reads it BEZIER on one side, and passes', () => {
  const k0 = ae(leaf(built.expected, MIXED), 0), k1 = ae(leaf(built.expected, MIXED), 1);
  assert.equal(k0.interpOut, 'LINEAR');
  assert.equal(k1.interpIn, 'BEZIER');
  assert.equal(checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run }).failures.length, 0);
});

test('its BEZIER side at half the segment\'s speed, or at 0, fails on the diagonal, though the build and the export agree on it', () => {
  for (const factor of [0.5, 0]) {
    const c = faulted(MIXED, (_, b) => {
      b.easeIn = b.easeIn.map((e) => ({ ...e, speed: e.speed * factor }));
    });
    assert.equal(c.pass, false, `speed x${factor}`);
    assert.ok(c.failures.some((f) => f.field === 'handleIn.diagonal[0]'), JSON.stringify(c.failures.slice(0, 3)));
  }
});

test('the other way round, BEZIER on the out side and LINEAR on the far end, is held the same way', () => {
  const c = faulted(MIXED, (a, b) => {
    a.interpOut = 'BEZIER';
    a.easeOut = a.easeOut.map((e) => ({ ...e, speed: e.speed * 0.5 }));
    b.interpIn = 'LINEAR';
  });
  assert.equal(c.pass, false);
  assert.ok(c.failures.some((f) => f.field === 'handleOut.diagonal[0]'), JSON.stringify(c.failures.slice(0, 3)));
});

test('a mixed segment turned into HOLD fails, and a literal HOLD a key asks for stays a hold', () => {
  const c = faulted(MIXED, (a, b) => {
    a.interpOut = 'HOLD';
    b.interpIn = 'HOLD';
  });
  assert.ok(c.failures.some((f) => f.field === 'handle'), JSON.stringify(c.failures.slice(0, 3)));
  const snapshot = structuredClone(built.snapshot);
  const fab = snapshot.doc.comps.flatMap((x) => x.layers).find((l) => l.name === 'Fab') as Layer;
  const first = (fab.transform.rotation as { keys: Keyframe<number>[] }).keys[0] as Keyframe<number>;
  delete first.easeOut;
  (first.ae as AeKeyData).interpOut = 'HOLD';
  const expected = structuredClone(built.expected);
  const actual = channelPrecision(structuredClone(built.run.export));
  for (const doc of [expected, actual]) {
    ae(leaf(doc, STRAIGHT), 0).interpOut = 'HOLD';
    ae(leaf(doc, STRAIGHT), 1).interpIn = 'HOLD';
  }
  assert.deepEqual(checkEases({ snapshot, expected, actual, run: built.run.run }).failures.filter((f) => f.field === 'handle'), []);
});

test('an easeIn alone makes a segment eased: a build that lost it fails too', () => {
  const snapshot = structuredClone(built.snapshot);
  const hero = snapshot.doc.comps.flatMap((x) => x.layers).find((l) => l.name === 'Hero') as Layer;
  delete (hero.transform.rotation as { keys: Keyframe<number>[] }).keys[0]?.easeOut;
  const expected = structuredClone(built.expected);
  const actual = channelPrecision(structuredClone(built.run.export));
  for (const doc of [expected, actual]) {
    ae(leaf(doc, EASED), 0).interpOut = 'LINEAR';
    ae(leaf(doc, EASED), 1).interpIn = 'LINEAR';
  }
  const c = checkEases({ snapshot, expected, actual, run: built.run.run });
  assert.ok(c.failures.some((f) => f.field === 'handle' && f.expected === 'BEZIER'), JSON.stringify(c.failures.slice(0, 3)));
});

// L-32: the handle tier divides by the segment's delta, and AE's values are float32
test('a near-flat segment reads its y within what one ulp of its values can move it; a y off by more still fails', () => {
  assert.equal(handleNoise('oneD', { from: 99.325302, to: 99.32308 }, 17.28, -0.002222), 17.28 * 2 ** -17 / 0.002222);
  assert.ok(handleNoise('oneD', { from: 0, to: 100 }, 1, 100) < 1e-6, 'on a plain segment it is nothing');
  assert.equal(handleNoise('shape', { from: 0, to: 1 }, 1, 1), 0);
  assert.ok(handleNoise('oneD', { from: 99.325302, to: 99.32308 }, 17.28, -0.002222) < 0.06, 'and it is never the whole of a wrong speed');
});

test('a smooth spring followed by comp.fps passes on a correct build: the settling tail is near flat, and that y is not noise to fail on', () => {
  const rerated = buildAndRun(runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => {
      sel('Fab').opacity.spring({ from: 0, to: 100, at: 10, stiffness: 120, damping: 8, every: 2, smooth: true });
      comp.fps(60);
    });
  `), fixture(), { script: 'motion/test.js' }));
  try {
    const c = checkEases({ snapshot: rerated.snapshot, expected: rerated.expected, actual: channelPrecision(rerated.run.export), run: rerated.run.run });
    assert.deepEqual(c.failures, []);
    assert.ok(c.byTier.handle > 20, 'the handle tier read them');
  } finally {
    rerated.cleanup();
  }
});
