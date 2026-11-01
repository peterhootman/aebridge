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

test('a percent field on an effect is not touched: Tint Amount and Blurriness take their own numbers', () => {
  const s = session();
  s.layer('Hero').effects.push({ kind: 'gaussianBlur', blurriness: { k: 0 } } as Effect);
  s.api.sel('Hero').effect('Gaussian Blur')['blurriness']?.keys([[0, 60], [30, 0]]);
  assert.ok('keys' in (s.layer('Hero').effects[0] as Extract<Effect, { kind: 'gaussianBlur' }>).blurriness);
});
