// What `aeb motion unbake` left stays until a write crosses it (ruling L-24, replacing section 21 item 7's "any key write drops
// unbaked"): one later key used to ship a spring as a straight line, with every command ok and no warning.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, Layer, Vec2 } from '../../src/ir/types.ts';
import { bake, unbake } from '../../src/motion/bake.ts';
import type { KeyedTrack } from '../../src/motion/keys.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

const run = (body: string, scene: AeirProject = fixture()): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ comp, sel }) => {
    const pos = sel('Fab').position;
    ${body}
  });
`), scene, { script: 'motion/retune.js' });

const position = (d: AeirProject): KeyedTrack<Vec2> => (d.comps.flatMap((c) => c.layers).find((l) => l.name === 'Fab') as Layer).transform.position as KeyedTrack<Vec2>;
const ONE = "pos.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12 });";
const TWO = "const a = pos.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 0 }); pos.spring({ to: [100, 640], stiffness: 300, damping: 20, at: a + 5 });";

test('a key written after the settle leaves the spring to come back: the segment is not a straight line', () => {
  const baked = run(ONE);
  const before = position(baked);
  const later = run("pos.to([100, 100], { at: 50 });", unbake(baked));
  const after = position(later);
  assert.ok(after.keys.length > 10, `${after.keys.length} keys: the two end keys and a line is what shipped`);
  assert.deepEqual(after.keys.slice(0, before.keys.length).map((k) => [k.t, k.v]), before.keys.map((k) => [k.t, k.v]), 'key for key the spring it was');
  assert.equal(after.unbaked, undefined, 'bake took it back');
  assert.equal(later.report.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE').length, 0);
});

test('two springs, unbake, re-tune the first: the second comes back unchanged', () => {
  const baked = run(TWO);
  const second = position(baked).baked?.source?.runs[1];
  assert.ok(second);
  const keysOf = (d: AeirProject): [number, Vec2][] => position(d).keys.filter((k) => k.t >= (second as { from: number }).from).map((k) => [k.t, k.v]);
  const retuned = run("pos.spring({ to: [320, 640], stiffness: 400, damping: 30, at: 0 });", unbake(baked));
  assert.deepEqual(keysOf(retuned), keysOf(baked));
  assert.equal(position(retuned).baked?.source?.runs.length, 2);
  assert.equal(position(retuned).unbaked, undefined);
});

test('a write that crosses an unbaked run takes it, and says so at warn: nothing can bake it back', () => {
  const baked = run(ONE);
  const out = run("pos.to([100, 100], { at: 20, dur: 5 });", unbake(baked));
  const rows = out.report.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.level, 'warn');
  assert.match(rows[0]?.message ?? '', /crossed the unbaked spring on frames 12 to \d+/);
  assert.equal(position(out).unbaked, undefined);
  assert.equal(position(out).baked, undefined);
});

test('keys() replaces the whole track, an unbaked run with it, and says so', () => {
  const out = run("pos.keys([[0, [1, 1]], [10, [2, 2]]]);", unbake(run(ONE)));
  assert.equal(out.report.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE' && i.level === 'warn').length, 1);
});

test('.bake() on an unbaked track bakes the spring, not the straight line between its ends', () => {
  const baked = run(ONE);
  assert.deepEqual(position(run('pos.bake();', unbake(baked))).keys.map((k) => [k.t, k.v]), position(baked).keys.map((k) => [k.t, k.v]));
});

test('what is left stays visible: a track written and not baked again still warns TRACK_UNBAKED, and aeb motion bake restores it', () => {
  const d = unbake(run(ONE));
  const layer = d.comps.flatMap((c) => c.layers).find((l) => l.name === 'Fab') as Layer;
  const track = layer.transform.position as KeyedTrack<Vec2>;
  // a later key by hand, as a verb leaves it: the record stays
  track.keys.push({ t: 200, v: [100, 100] });
  assert.equal(lint(d, 'ae').filter((i) => i.code === 'TRACK_UNBAKED').length, 1);
  assert.ok(position(bake(d)).keys.length > 10);
});

test('a track holding a bake and an unbaked run goes through unbake and bake again key for key', () => {
  const baked = run(TWO);
  const once = run("pos.spring({ to: [320, 640], stiffness: 400, damping: 30, at: 0 });", unbake(baked));
  const twice = position(bake(unbake(once)));
  assert.deepEqual(twice.keys.map((k) => [k.t, k.v]), position(once).keys.map((k) => [k.t, k.v]));
});
