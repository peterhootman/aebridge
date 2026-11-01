// L-44: an effect's opacity is the IR's 0 to 1, where every other opacity in the API is percent. s.opacity.keys([[0, 0], [30, 100]]) passed
// aeb motion run and aeb render, then aeb build ae failed with 'ADBE Drop Shadow-0002 = 25500', a number the script never wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Effect } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { session, type Session } from './api-util.ts';

function shadowed(): Session {
  const s = session();
  s.layer('Hero').effects.push(
    { kind: 'dropShadow', color: { k: [0, 0, 0] }, opacity: { k: 0.5 }, direction: { k: 90 }, distance: { k: 8 }, softness: { k: 4 } } as Effect,
    { kind: 'fill', color: { k: [1, 0, 0] }, opacity: { k: 1 } } as Effect,
  );
  return s;
}

test('percent on an effect opacity refuses at the verb, with the unit and the number to write', () => {
  const s = shadowed();
  const h = s.api.sel('Hero');
  for (const [name, handle] of [['Drop Shadow', h.effect('Drop Shadow')], ['Fill', h.effect('Fill')]] as const) {
    assert.throws(() => handle['opacity']?.keys([[0, 0], [30, 100]]), (e: unknown) => {
      assert.ok(e instanceof MotionError, String(e));
      assert.equal(e.code, 'MOTION_SCRIPT_INVALID');
      assert.match(e.message, /runs from 0 to 1, not in percent.*write 1/);
      return true;
    }, name);
  }
});

test('the IR units still pass, on every verb, and a relative step down stays legal', () => {
  const s = shadowed();
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'];
  o?.keys([[0, 0], [30, 1]]);
  o?.to(0.25, { at: 40, dur: 10 });
  o?.from(-0.25, { relative: true } as never).to({ at: 60, dur: 10 });
  assert.equal(s.report.some((i) => i.level === 'error'), false);
});

test('L-56: below 0 refuses at the verb, on every verb, where it used to fail the build as a number the script never wrote', () => {
  const s = shadowed();
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'];
  const verbs: [string, () => unknown][] = [
    ['keys', () => o?.keys([[0, -0.5], [30, 1]])],
    ['to', () => o?.to(-0.5, { at: 40, dur: 10 })],
    ['hold', () => o?.hold(40, -0.5)],
    ['from', () => o?.from(-0.5).to({ at: 40, dur: 10 })],
    ['spring', () => o?.spring({ to: -0.5, at: 40, stiffness: 200, damping: 20 })],
  ];
  for (const [name, verb] of verbs) {
    assert.throws(verb, (e: unknown) => {
      assert.ok(e instanceof MotionError, String(e));
      assert.equal(e.code, 'MOTION_SCRIPT_INVALID');
      assert.match(e.message, /runs from 0 to 1, so -0\.5 is below none at all; write 0/);
      return true;
    }, name);
  }
});

test('the number to write is a number that passes: 1 for a slip past the end, not 0.0101, and never past 1', () => {
  const s = shadowed();
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'];
  for (const [value, write] of [[1.01, '1'], [1.99, '1'], [2, '0.02'], [50, '0.5'], [100, '1'], [150, '1']] as const) {
    assert.throws(() => o?.to(value, { at: 40, dur: 10 }), (e: unknown) => {
      assert.match((e as Error).message, new RegExp(`past full strength; write ${write.replace('.', '\\.')}$`), String(value));
      return true;
    });
  }
});

test('a relative start is judged where it lands: a step up past full strength refuses, and a step down to 0 does not', () => {
  const s = shadowed();
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'];
  assert.throws(() => o?.from(0.75, { relative: true } as never).to({ at: 40, dur: 10 }), /past full strength; write 1/, '0.5 and 0.75 is 1.25');
  assert.throws(() => o?.from(-0.75, { relative: true } as never).to({ at: 40, dur: 10 }), /below none at all/, '0.5 less 0.75 is -0.25');
  o?.from(-0.5, { relative: true } as never).to({ at: 40, dur: 10 });
});

test('a percent field on an effect is not touched: Tint Amount and Blurriness take their own numbers', () => {
  const s = session();
  s.layer('Hero').effects.push({ kind: 'gaussianBlur', blurriness: { k: 0 } } as Effect);
  s.api.sel('Hero').effect('Gaussian Blur')['blurriness']?.keys([[0, 60], [30, 0]]);
  assert.ok('keys' in (s.layer('Hero').effects[0] as Extract<Effect, { kind: 'gaussianBlur' }>).blurriness);
});
