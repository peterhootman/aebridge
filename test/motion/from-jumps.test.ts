// L-55: from(v).to({ at, dur }) writes only its own segment and leaves the keys around it, so a delayed one on an imported entrance plays
// the entrance twice: Motion Card's opacity 0:0 18:100 with .from(0).to({ at: 20, dur: 18 }) wrote 0:0 18:100 20:0 38:100, card visible at
// 18, gone at 24, rising again, no row, gate exit 0. The signal is the jump: a start the track does not hold, with keys in front that stay
// and a track at rest from the last of them to the start (L-59).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ease } from '../../src/motion/ease.ts';
import { runScript } from '../../src/motion/run.ts';
import { spring } from '../../src/motion/spring.ts';
import type { Layer } from '../../src/ir/types.ts';
import { EXAMPLE_JS, fixture, script, session, type Session } from './api-util.ts';

/** Hero with the Motion fixture's entrance on it, as an import writes it. */
function imported(): Session {
  const s = session();
  const hero = s.layer('Hero');
  hero.opacity = { keys: [{ t: 0, v: 0, easeOut: { x: [0.16], y: [1] } }, { t: 18, v: 100, easeIn: { x: [0.3], y: [1] } }], owner: 'import' } as Layer['opacity'];
  hero.transform.position = { keys: [{ t: 0, v: [195, 181], easeOut: { x: 0.16, y: 1 } }, { t: 18, v: [195, 133], easeIn: { x: 0.3, y: 1 } }], owner: 'import' } as Layer['transform']['position'];
  return s;
}

const jumps = (s: Session) => s.report.filter((i) => i.code === 'MOTION_FROM_JUMPS');
const opacityKeys = (s: Session): [number, number][] => (s.layer('Hero').opacity as unknown as { keys: { t: number; v: number }[] }).keys.map((k) => [k.t, k.v]);

test('a delayed from().to() on a keyed track warns with the numbers and names .keys(), on what it wrote', () => {
  const s = imported();
  s.api.sel('Hero').opacity.from(0).to({ at: 20, dur: 18, ease: ease.outCubic });
  assert.deepEqual(opacityKeys(s), [[0, 0], [18, 100], [20, 0], [38, 100]], 'the write stands: this is a warn');
  const row = jumps(s)[0];
  assert.equal(jumps(s).length, 1);
  assert.equal(row?.level, 'warn');
  assert.match(row?.message ?? '', /from\(\) starts on 0 at frame 20, where the track holds 100.*0?100 at frame 18.*\.keys\(\), which replaces it/);
  assert.deepEqual(row?.data, { at: 20, start: 0, held: 100, before: 18 });
});

test('a relative start warns on the value it starts on', () => {
  const s = imported();
  s.api.sel('Hero').position.from([0, 48], { relative: true }).to({ at: 20, dur: 18, ease: ease.outQuint });
  assert.equal(jumps(s).length, 1);
  assert.match(jumps(s)[0]?.message ?? '', /starts on \[195,181\] at frame 20, where the track holds \[195,133\]/);
});

test('a spring warns the same way, through the ease and through spring({ from })', () => {
  const a = imported();
  a.api.sel('Hero').opacity.from(0).to({ at: 20, ease: spring({ stiffness: 220, damping: 14 }) });
  assert.equal(jumps(a).length, 1);
  const b = imported();
  b.api.sel('Hero').opacity.spring({ from: 0, to: 100, at: 20, stiffness: 220, damping: 14 });
  assert.equal(jumps(b).length, 1);
  assert.match(jumps(b)[0]?.message ?? '', /spring\(\) starts on 0 at frame 20/);
});

test('the row gives the script\'s line', () => {
  const out = runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      const o = sel('Hero').opacity;
      o.keys([[0, 0], [18, 100]]);
      o.from(0).to({ at: 20, dur: 18 });
    });
  `), fixture(), { script: 'motion/test.js' });
  const row = out.report.find((i) => i.code === 'MOTION_FROM_JUMPS');
  assert.equal((row?.data as { line: number }).line, 6);
  assert.match(row?.message ?? '', /\(line 6\)$/);
});

test('control: at or before the first key, and on a static track, nothing stays in front of it', () => {
  const at = imported();
  at.api.sel('Hero').opacity.from(0).to({ at: 0, dur: 24 });
  assert.equal(jumps(at).length, 0, 'on the first key');
  const before = session();
  before.api.sel('Hero').opacity.keys([[10, 50], [20, 100]]);
  before.api.sel('Hero').opacity.from(0).to({ at: 5, dur: 3 });
  assert.equal(jumps(before).length, 0, 'before the first key');
  const flat = session();
  flat.api.sel('Hero').opacity.from(0).to({ at: 20, dur: 18 });
  assert.equal(jumps(flat).length, 0, 'a static track');
});

test('control: a chained move starts on what the track holds', () => {
  const s = imported();
  s.api.sel('Hero').opacity.from(100).to(0, { at: 30, dur: 10 });
  s.api.sel('Hero').opacity.from(0).to(100, { at: 50, dur: 10 });
  assert.equal(jumps(s).length, 0);
  // and a segment after a curve, on what the curve holds there to the third decimal
  const t = session();
  t.api.sel('Hero').opacity.keys([[0, 0], [30, 100]]);
  t.api.sel('Hero').opacity.from(33.3333).to(0, { at: 10, dur: 5 });
  assert.equal(jumps(t).length, 0);
});

test('control: a re-time the segment covers plays once, so the key in front holding the start is no jump', () => {
  const inside = imported();
  inside.api.sel('Hero').opacity.from(0).to({ at: 6, dur: 24 });
  assert.deepEqual(opacityKeys(inside), [[0, 0], [6, 0], [30, 100]]);
  assert.equal(jumps(inside).length, 0, 'the entrance is delayed 6 frames, flat from 0 to 6');
  const onKey = imported();
  onKey.api.sel('Hero').opacity.from(0).to(100, { at: 18, dur: 10 });
  assert.deepEqual(opacityKeys(onKey), [[0, 0], [18, 0], [28, 100]]);
  assert.equal(jumps(onKey).length, 0, 'the key at 18 is replaced, and frames 0 to 18 are flat');
});

test('a start inside a moving segment bends that segment into it, with no break, so it does not warn (L-59)', () => {
  const entrance = imported();
  entrance.api.sel('Hero').opacity.from(50).to({ at: 6, dur: 24 });
  assert.deepEqual(opacityKeys(entrance), [[0, 0], [6, 50], [30, 100]]);
  assert.equal(jumps(entrance).length, 0, 'L-55 warned here, and pinned it: the track ramps 0 to 50 over the six frames it had');
  const long = session();
  long.api.sel('Hero').opacity.keys([[0, 0], [60, 100]]);
  long.api.sel('Hero').opacity.from(30).to(100, { at: 30, dur: 10 });
  assert.deepEqual(opacityKeys(long).slice(0, 3), [[0, 0], [30, 30], [40, 100]]);
  assert.equal(jumps(long).length, 0, 'a ramp of 30 frames');
});

test('a start on a key the segment replaces ends the segment before it on the new value, with no break (L-59)', () => {
  const s = session();
  s.api.sel('Hero').opacity.keys([[0, 0], [20, 100], [40, 50]]);
  s.api.sel('Hero').opacity.from(30).to(10, { at: 20, dur: 10 });
  assert.deepEqual(opacityKeys(s).slice(0, 3), [[0, 0], [20, 30], [30, 10]]);
  assert.equal(jumps(s).length, 0);
  const chained = session();
  const p = chained.api.sel('Hero').position;
  p.from([0, 48], { relative: true }).to({ at: 0, dur: 18 });
  p.from([0, -20], { relative: true }).to({ at: 18, dur: 12 });
  const keys = (chained.layer('Hero').transform.position as unknown as { keys: { t: number; v: number[] }[] }).keys;
  assert.deepEqual(keys.map((k) => [k.t, k.v]), [[0, [200, 236]], [18, [200, 168]], [30, [200, 188]]], 'an overshoot, the first segment landing on the start of the second');
  assert.equal(jumps(chained).length, 0);
});

test('a track at rest still warns on a start it does not hold, and the row says how long the move is', () => {
  const held = session();
  held.api.sel('Hero').opacity.hold(0, 0);
  held.api.sel('Hero').opacity.hold(10, 100);
  held.api.sel('Hero').opacity.from(50).to(0, { at: 5, dur: 3 });
  assert.equal(jumps(held).length, 1, 'a hold is at rest whatever its next key says');
  assert.equal((held.layer('Hero').opacity as unknown as { keys: { t: number; hold?: boolean }[] }).keys.find((k) => k.t === 0)?.hold, true, 'and it holds to the start, so this one is a jump');
  assert.match(jumps(held)[0]?.message ?? '', /plays them and then jumps to 50\. To re-time/);
  const delayed = imported();
  delayed.api.sel('Hero').opacity.from(0).to({ at: 20, dur: 18 });
  assert.match(jumps(delayed)[0]?.message ?? '', /plays them and then moves to 0 in 2 frames\. To re-time/);
  const next = imported();
  next.api.sel('Hero').opacity.from(0).to({ at: 19, dur: 18 });
  assert.match(jumps(next)[0]?.message ?? '', /moves to 0 in 1 frame\. To re-time/);
});

test('a wanted pulse has the shape of a delayed entrance, so it warns, and the row reads true for it: a move of 22 frames, not a jump', () => {
  const s = session();
  s.api.sel('Hero').scale.keys([[0, [90, 90]], [18, [100, 100]]]);
  s.api.sel('Hero').scale.from([10, 10], { relative: true }).to({ at: 40, dur: 10 });
  assert.equal(jumps(s).length, 1);
  assert.match(jumps(s)[0]?.message ?? '', /moves to \[110,110\] in 22 frames/);
  assert.doesNotMatch(jumps(s)[0]?.message ?? '', /jumps/);
});

test('control: the section 7 example and the reveal start every from() on what the track holds', () => {
  const example = runScript(EXAMPLE_JS, fixture(), { script: 'motion/example.js' });
  assert.equal(example.report.filter((i) => i.code === 'MOTION_FROM_JUMPS').length, 0);
  const reveal = path.resolve(import.meta.dirname, 'text-reveal.js');
  assert.ok(readFileSync(reveal, 'utf8').includes('text.range.start.keys'));
  assert.equal(runScript(reveal, fixture(), { script: 'motion/text-reveal.js' }).report.filter((i) => i.code === 'MOTION_FROM_JUMPS').length, 0);
});
