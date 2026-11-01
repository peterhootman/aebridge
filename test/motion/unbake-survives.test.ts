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

// 5.2 step 4: unbake, re-tune, `aeb motion bake`. L-31: a spring runs to its own settle frame, not the one its old parameters found
function retuned(edit: { stiffness: number; damping: number }, tail = ''): { baked: AeirProject; out: AeirProject } {
  const baked = run(`${ONE} ${tail}`);
  const doc = unbake(baked);
  const t = position(doc);
  Object.assign(t.authored as object, edit);
  return { baked, out: bake(doc) };
}

const stepAtEnd = (t: KeyedTrack<Vec2>): number => {
  const n = t.baked?.to as number;
  const last = t.keys.find((k) => k.t === n) as { v: Vec2 };
  const prev = t.keys.find((k) => k.t === n - 1) as { v: Vec2 };
  return Math.hypot(last.v[0] - prev.v[0], last.v[1] - prev.v[1]);
};

test('a softer spring re-tuned in the unbaked document runs on to its own settle frame: it does not snap at the old one', () => {
  const { baked, out } = retuned({ stiffness: 60, damping: 6 });
  const was = position(baked), now = position(out);
  assert.ok((now.baked?.to as number) > (was.baked?.to as number), `settled on ${String(now.baked?.to)}, was ${String(was.baked?.to)}`);
  assert.equal(now.baked?.settled, 'threshold');
  assert.equal((now.authored as { settleFrame: number }).settleFrame, now.baked?.to);
  const span = Math.hypot(320 - 200, 640 - 680);
  assert.ok(stepAtEnd(now) < 0.05 * span, `a last step of ${stepAtEnd(now)} px is the snap`);
  assert.deepEqual(now.keys.at(-1)?.v, [320, 640]);
});

test('softer still, the comp\'s end cuts it, and that is said: a run past the end is no settled spring', () => {
  const { out } = retuned({ stiffness: 20, damping: 1.5 });
  const t = position(out);
  assert.equal(t.baked?.settled, 'compEnd');
  assert.equal(t.baked?.to, 90);
  assert.match(out.report.find((i) => i.code === 'SPRING_CLIPPED' && i.level === 'warn')?.message ?? '', /the comp ends/);
});

test('a stiffer spring keeps its window and gains a flat tail, and nothing is reported as cut', () => {
  const { baked, out } = retuned({ stiffness: 900, damping: 60 });
  assert.equal(position(out).baked?.to, position(baked).baked?.to);
  assert.ok(stepAtEnd(position(out)) < 0.01);
  assert.deepEqual(out.report.filter((i) => i.code === 'SPRING_CLIPPED'), []);
});

test('a key in the way stops the softer spring there, and says so: the record no longer claims it settled', () => {
  const { out } = retuned({ stiffness: 20, damping: 1.5 }, 'pos.to([100, 100], { at: 55, dur: 5 });');
  const t = position(out);
  const row = out.report.find((i) => i.code === 'SPRING_CLIPPED' && i.level === 'warn');
  assert.ok(row, JSON.stringify(out.report.map((i) => i.code)));
  assert.match(row.message, /the key at frame 55 stops it/);
  assert.equal((t.authored as { clipped?: boolean }).clipped, true);
  assert.ok(t.keys.some((k) => k.t === 54), 'it runs to the frame before that key');
  assert.deepEqual(t.keys.find((k) => k.t === 55)?.v, [320, 640]);
});

test('a spring nobody edited comes back key for key: bake finds its old settle frame again', () => {
  const baked = run(TWO);
  const keyed = (d: AeirProject): unknown => position(d).keys.map((k) => [k.t, k.v]);
  assert.deepEqual(keyed(bake(unbake(baked))), keyed(baked));
  const one = run(ONE);
  assert.deepEqual(keyed(bake(unbake(one))), keyed(one));
  assert.deepEqual(bake(unbake(one)).report.filter((i) => i.code === 'SPRING_CLIPPED'), []);
});

test('a spring written over the run it was tuned from replaces it at info; a write that only crosses it still warns', () => {
  const doc = unbake(run(TWO));
  const retune = run("pos.spring({ from: [200, 680], to: [320, 640], at: 0, stiffness: 300, damping: 20 });", doc);
  const row = retune.report.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE');
  assert.deepEqual(row.map((i) => i.level), ['info']);
  assert.match(row[0]?.message ?? '', /replaced the unbaked spring/);
  const crossed = run("pos.spring({ to: [320, 640], at: 6, stiffness: 300, damping: 20 });", doc);
  assert.ok(crossed.report.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE').every((i) => i.level === 'warn'));
  const keyed = run("pos.to([100, 100], { at: 6 });", doc);
  assert.deepEqual(keyed.report.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE').map((i) => i.level), ['warn']);
});
