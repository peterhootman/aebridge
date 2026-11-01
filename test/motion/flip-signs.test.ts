// 7.2: a flipped axis stays flipped. A key at 0 has no sign, so an entrance from nothing must not lose the flip.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeirProject, Layer, Vec2 } from '../../src/ir/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

function flipped(): AeirProject {
  const doc = fixture();
  const fab = doc.comps[0]?.layers.find((l) => l.name === 'Fab') as Layer;
  fab.transform.scale = { k: [-100, 100] };
  return doc;
}

const run = (body: string): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ sel }) => { const s = sel('Fab').scale; ${body} });
`), flipped(), { script: 'motion/test.js' });

const keys = (d: AeirProject): { t: number; v: Vec2; ae?: { easeOut: { speed: number }[] } }[] => ((d.comps[0]?.layers.find((l) => l.name === 'Fab') as Layer).transform.scale as unknown as { keys: never[] }).keys;

test('an entrance from scale 0 keeps the flip for the next verb: no run through zero the other way', () => {
  const out = run('s.keys([[0, [0, 0]], [10, [100, 100]]]); s.to([50, 50], { at: 20, dur: 10 });');
  assert.deepEqual(keys(out).map((k) => [k.t, k.v[0] + 0]), [[0, 0], [10, -100], [20, -100], [30, -50]]);
  assert.equal(out.report.filter((i) => i.code === 'FLIP_SIGN_CHANGED').length, 0);
});

test('a literal speed flips with the axis on the later verb too', () => {
  const out = run('s.keys([[0, [0, 0]], [10, [100, 100]]]); s.to([200, 200], { at: 20, dur: 10, ease: ease.ae(0, 33, 300, 50) });');
  const at20 = keys(out).find((k) => k.t === 20);
  assert.equal(at20?.ae?.easeOut[0]?.speed, -300);
  assert.equal(at20?.ae?.easeOut[1]?.speed, 300);
});

test('a track that has only ever held 0 on an axis keeps the sign the layer had when it was first keyed', () => {
  const out = run('s.keys([[0, [0, 0]], [10, [0, 0]]]); s.to([50, 50], { at: 20, dur: 10 });');
  assert.deepEqual(keys(out).at(-1)?.v, [-50, 50]);
});

test('abs() still writes the sign it is given', () => {
  const out = run('s.abs().keys([[0, [0, 0]], [10, [100, 100]]]); s.to([50, 50], { at: 20, dur: 10 });');
  assert.deepEqual(keys(out).at(-1)?.v, [50, 50]);
});
