// L-41: `.from(v).to({ at, dur })` names no target, and P2-5 took the track's value at `at`, which is the design on a static track and the
// start of the entrance on an imported keyed one. The Motion fixture of the Figma set keys Motion Card from 0 to 18: the section 7 idiom
// wrote 0:0 24:0 on its opacity, invisible for the whole comp, and 0:[195,221] 18:[195,181] on its position, 48 px off the design, with
// no row at all, because the gate compares keys with keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ease } from '../../src/motion/ease.ts';
import { spring } from '../../src/motion/spring.ts';
import type { Keyframe, Layer, Vec2 } from '../../src/ir/types.ts';
import { session, type Session } from './api-util.ts';

/** The fixture with a Figma entrance on Hero: what `aeb import figma` writes for a keyed node. */
function imported(): Session {
  const s = session();
  const hero = s.layer('Hero');
  hero.opacity = { keys: [{ t: 0, v: 0, easeOut: { x: [0.16], y: [1] } }, { t: 18, v: 100, easeIn: { x: [0.3], y: [1] } }], owner: 'import' } as Layer['opacity'];
  hero.transform.position = { keys: [{ t: 0, v: [195, 181], easeOut: { x: 0.16, y: 1 } }, { t: 18, v: [195, 133], easeIn: { x: 0.3, y: 1 } }], owner: 'import' } as Layer['transform']['position'];
  return s;
}

const heroKeys = <T>(s: Session, field: 'opacity' | 'position'): Keyframe<T>[] => {
  const hero = s.layer('Hero');
  return ((field === 'opacity' ? hero.opacity : hero.transform.position) as unknown as { keys: Keyframe<T>[] }).keys;
};

const pairs = <T>(keys: Keyframe<T>[]): [number, T][] => keys.map((k) => [k.t, k.v]);

test('a fade longer than the imported entrance lands on what the entrance lands on, not on its first key', () => {
  const s = imported();
  s.api.sel('Hero').opacity.from(0).to({ at: 0, dur: 24, ease: ease.outCubic });
  assert.deepEqual(pairs(heroKeys<number>(s, 'opacity')), [[0, 0], [24, 100]]);
});

test('the section 7 line on a keyed position starts 40 px from where it lands, and lands on the design', () => {
  const s = imported();
  s.api.sel('Hero').position.from([0, 40], { relative: true }).to({ at: 0, dur: 18, ease: ease.outQuint });
  assert.deepEqual(pairs(heroKeys<Vec2>(s, 'position')), [[0, [195, 173]], [18, [195, 133]]]);
});

test('a spring with no dur ends where it settles on the track, so a pop over an imported entrance reaches its landing', () => {
  const s = imported();
  s.api.sel('Hero').opacity.from(0).to({ at: 0, ease: spring({ stiffness: 220, damping: 14 }) });
  const keys = heroKeys<number>(s, 'opacity');
  assert.equal(keys[keys.length - 1]?.v, 100);
  assert.ok(keys.length > 5, 'baked');
});

test('a segment that stops inside the imported move joins the track there, with no jump and the landing kept', () => {
  const s = imported();
  s.api.sel('Hero').opacity.from(0).to({ at: 0, dur: 9 });
  const keys = heroKeys<number>(s, 'opacity');
  assert.equal(keys.length, 3);
  assert.equal(keys[0]?.v, 0);
  assert.equal(keys[1]?.t, 9);
  assert.ok((keys[1]?.v as number) > 80 && (keys[1]?.v as number) < 100, `outExpo-like: past 80 at the middle, ${keys[1]?.v}`);
  assert.deepEqual([keys[2]?.t, keys[2]?.v], [18, 100], 'the imported landing stays');
});

test('an exit further down the track is not the landing: the value at the end of the segment is', () => {
  const s = imported();
  const h = s.api.sel('Hero');
  h.opacity.keys([[0, 0], [18, 100], [60, 100], [90, 0]]);
  h.opacity.from(0).to({ at: 0, dur: 24 });
  assert.deepEqual(pairs(heroKeys<number>(s, 'opacity')), [[0, 0], [24, 100], [60, 100], [90, 0]]);
});

test('the row says what was read, only when the old reading differs, and a named target reads nothing', () => {
  const s = imported();
  s.api.sel('Hero').opacity.from(0).to({ at: 0, dur: 24 });
  const row = s.report.find((i) => i.code === 'MOTION_TARGET_KEYED');
  assert.equal(row?.level, 'info');
  assert.match(row?.message ?? '', /frame 24, 100, not on the 0 of frame 0/);

  const t = session();
  t.api.sel('Hero').opacity.from(0).to({ at: 0, dur: 24 });
  assert.equal(t.report.some((i) => i.code === 'MOTION_TARGET_KEYED'), false, 'a static track reads one value');
  assert.deepEqual(pairs(heroKeys<number>(t, 'opacity')), [[0, 0], [24, 100]]);

  const u = imported();
  u.api.sel('Hero').opacity.from(0).to(50, { at: 0, dur: 24 });
  assert.equal(u.report.some((i) => i.code === 'MOTION_TARGET_KEYED'), false);
  assert.deepEqual(pairs(heroKeys<number>(u, 'opacity')), [[0, 0], [24, 50]], 'a named target is the target');

  const v = imported();
  v.api.sel('Hero').position.from([0, 40], { relative: true }).to([195, 100], { at: 0, dur: 18 });
  assert.deepEqual(pairs(heroKeys<Vec2>(v, 'position')), [[0, [195, 221]], [18, [195, 100]]], 'with a target, relative stays from where the layer stands (P2-5)');
});
