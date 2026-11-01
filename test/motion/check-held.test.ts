// L-19 clause 1 must not lean on the compile: `held` read HOLD from `expected`, so an eased segment built as HOLD counted as held and
// passed, and a straight segment written BEZIER at the wrong speed was skipped. Here the snapshot's handles and a build that lost them
// disagree by hand, the way a compile fault would leave them; both documents agree with each other, as a real fault's would.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeKeyData, ExportDoc, Keyframe, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const EASED = ['Hero', 'ADBE Rotate Z'] as const;
const STRAIGHT = ['Fab', 'ADBE Rotate Z'] as const;
let built: BuiltRun;

before(() => {
  built = buildAndRun(runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Hero').rotation.keys([[0, 0], [20, 90]], { ease: ease.inOutCubic });
      sel('Fab').rotation.keys([[0, 0], [20, 90]]);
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
