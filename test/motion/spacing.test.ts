// `every` and `smooth` reach what that verb baked, nothing else (L-16): a record now holds a spacing per run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeirProject, Keyframe, Layer } from '../../src/ir/types.ts';
import { bake, unbake } from '../../src/motion/bake.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

const run = (body: string): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ sel }) => { const h = sel('Fab').rotation; ${body} });
`), fixture(), { script: 'motion/test.js' });

const rotation = (d: AeirProject): { keys: Keyframe<number>[]; baked?: { source?: { runs: unknown[] } } } => (d.comps[0]?.layers.find((l) => l.name === 'Fab') as Layer).transform.rotation as never;
const FIRST = "const a = h.spring({ to: 90, at: 0, stiffness: 100, damping: 10 });";

test('a later verb with every and smooth leaves an earlier spring per frame, and warns that it baked nothing', () => {
  const plain = rotation(run(FIRST)).keys;
  const out = run(`${FIRST} h.to(0, { at: a + 5, dur: 10, ease: ease.outCubic, every: 2, smooth: true });`);
  assert.deepEqual(rotation(out).keys.slice(0, plain.length).map((k) => [k.t, k.v]), plain.map((k) => [k.t, k.v]));
  assert.equal(out.report.filter((i) => i.code === 'MOTION_EASE_IGNORED').length, 1);
});

test('a second spring with every 2 thins itself out and not the first', () => {
  const out = run(`${FIRST} h.spring({ to: 0, at: a + 5, stiffness: 100, damping: 10, every: 2 });`);
  const first = rotation(run(FIRST)).keys;
  const end = first[first.length - 1]?.t as number;
  const keys = rotation(out).keys;
  assert.deepEqual(keys.filter((k) => k.t <= end).map((k) => k.t), first.map((k) => k.t), 'every frame');
  const second = keys.filter((k) => k.t > end + 5).map((k) => k.t);
  assert.ok(second.slice(0, -1).every((t, i) => (second[i + 1] as number) - t === 2 || i === second.length - 2), second.join());
});

test('a track of two spacings goes through unbake and bake key for key', () => {
  const out = run(`${FIRST} h.spring({ to: 0, at: a + 5, stiffness: 100, damping: 10, every: 2 });`);
  assert.deepEqual(rotation(bake(unbake(out))).keys.map((k) => [k.t, k.v]), rotation(out).keys.map((k) => [k.t, k.v]));
});

test('a track of one spacing writes no per-run field: the record reads as it always did', () => {
  const out = run(`${FIRST} h.spring({ to: 0, at: a + 5, stiffness: 100, damping: 10 });`);
  assert.ok(!JSON.stringify(rotation(out).baked).includes('"every"'));
});
