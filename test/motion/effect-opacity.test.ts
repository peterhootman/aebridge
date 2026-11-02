// L-44: an effect's opacity is the IR's 0 to 1, where every other opacity in the API is percent. s.opacity.keys([[0, 0], [30, 100]]) passed
// aeb motion run and aeb render, then aeb build ae failed with 'ADBE Drop Shadow-0002 = 25500', a number the script never wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Effect, PropertyHandle } from '../../src/ir/types.ts';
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
  assert.throws(() => o?.from(0.75, { relative: true } as never).to({ at: 40, dur: 10 }), /a step of 0\.75 lands on 1\.25, past full strength; a step of 0\.5 lands on 1$/, '0.5 and 0.75 is 1.25');
  assert.throws(() => o?.from(-0.75, { relative: true } as never).to({ at: 40, dur: 10 }), /a step of -0\.75 lands on -0\.25, below none at all; a step of -0\.5 lands on 0$/, '0.5 less 0.75 is -0.25');
  o?.from(-0.5, { relative: true } as never).to({ at: 40, dur: 10 });
});

type Keys = { keys: { t: number; v: number }[] };

/** A Drop Shadow resting on `rest`, and the refusal of a relative from() of `by`, or null. */
function step(rest: number, by: number): { s: Session; o: PropertyHandle<unknown>; message: string | null } {
  const s = shadowed();
  (s.layer('Hero').effects[0] as { opacity: { k: number } }).opacity = { k: rest };
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'] as PropertyHandle<unknown>;
  try {
    o.from(by, { relative: true } as never).to({ at: 0, dur: 10 });
    return { s, o, message: null };
  } catch (e) {
    return { s, o, message: (e as Error).message };
  }
}

const printed = (message: string): number => Number(/a step of (\S+) lands on [01]$/.exec(message)?.[1]);

test('L-64: the number a step refusal prints is a step: pasted, it passes and it animates, from every rest and in both directions', () => {
  for (const rest of [0, 0.5, 1, 0.25, 0.3, 0.7, 0.07, 0.618033988749895, 1 / 3]) {
    for (const by of [0.75, -0.75, 1, -1, 1.5, -1.5, 50, -50, 100, 2]) {
      const first = step(rest, by);
      if (first.message === null) continue;
      assert.doesNotMatch(first.message, /write \d/, `rest ${rest} by ${by}: not an absolute value`);
      const again = step(rest, printed(first.message));
      assert.equal(again.message, null, `rest ${rest} by ${by}: ${first.message}`);
      const keys = ((again.s.layer('Hero').effects[0] as unknown as { opacity: Keys }).opacity).keys;
      assert.notEqual(keys[0]?.v, keys[1]?.v, `rest ${rest} by ${by}: a flat track`);
      assert.equal(keys[1]?.v, rest, 'it ends where it rests');
    }
  }
});

test('L-64: a segment that ends on the end says a step there is flat, and names the other end', () => {
  assert.match(step(1, 0.5).message ?? '', /a step of 0\.5 lands on 1\.5, past full strength; the segment ends on 1, so a step that lands there writes a flat track; a step of -1 lands on 0$/);
  assert.match(step(0, -0.5).message ?? '', /a step of -0\.5 lands on -0\.5, below none at all; the segment ends on 0, so a step that lands there writes a flat track; a step of 1 lands on 1$/);
});

/** A Drop Shadow resting on `rest`, stepped by `by` onto a named target. */
function aimed(rest: number, by: number, target: number): { s: Session; message: string | null } {
  const s = shadowed();
  (s.layer('Hero').effects[0] as { opacity: { k: number } }).opacity = { k: rest };
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'] as PropertyHandle<unknown>;
  try {
    o.from(by, { relative: true } as never).to(target, { at: 0, dur: 10 });
    return { s, message: null };
  } catch (e) {
    return { s, message: (e as Error).message };
  }
}

const aimedKeys = (s: Session): { t: number; v: number }[] => ((s.layer('Hero').effects[0] as unknown as { opacity: Keys }).opacity).keys;

test('L-67: a target is where the segment ends, so a step that lands on the target is the flat one, and the number printed animates', () => {
  assert.match(aimed(0.5, 0.75, 1).message ?? '', /a step of 0\.75 lands on 1\.25, past full strength; the segment ends on 1, so a step that lands there writes a flat track; a step of -0\.5 lands on 0$/);
  assert.match(aimed(0.5, -1, 0).message ?? '', /a step of -1 lands on -0\.5, below none at all; the segment ends on 0, so a step that lands there writes a flat track; a step of 0\.5 lands on 1$/);
});

test('L-67: a rest on the end with a target elsewhere is no flat track: the step lands on that end and animates to the target', () => {
  assert.match(aimed(1, 0.75, 0.5).message ?? '', /a step of 0\.75 lands on 1\.75, past full strength; a step of 0 lands on 1$/);
  const pasted = aimed(1, 0, 0.5);
  assert.equal(pasted.message, null);
  assert.deepEqual(aimedKeys(pasted.s).map((k) => k.v), [1, 0.5]);
});

test('L-67: the number printed passes and animates, for a target at each end and between, from every rest and in both directions', () => {
  let refused = 0;
  for (const target of [0, 1, 0.5, 0.25, 0.9999]) {
    for (const rest of [0, 0.25, 0.5, 1, 0.3, 1 / 3]) {
      for (const by of [0.75, -0.75, 1, -1, 2, -2, 1.5, -1.5, 50, -50, 100, -100]) {
        const first = aimed(rest, by, target);
        if (first.message === null) continue;
        refused += 1;
        const again = aimed(rest, printed(first.message), target);
        assert.equal(again.message, null, `rest ${rest} by ${by} to ${target}: ${first.message}`);
        const keys = aimedKeys(again.s);
        assert.ok(Math.abs((keys[0]?.v as number) - (keys[1]?.v as number)) > 1e-3, `rest ${rest} by ${by} to ${target}: a flat track, ${first.message}`);
        assert.equal(keys[1]?.v, target, 'it ends on the target');
      }
    }
  }
  assert.ok(refused > 100, `${refused} refusals read`);
});

test('L-67: a spring with a target is judged at that target too', () => {
  const s = shadowed();
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'] as PropertyHandle<unknown>;
  assert.throws(() => o.from(0.75, { relative: true } as never).to(1, { at: 0, ease: { kind: 'spring', mass: 1, stiffness: 200, damping: 20, velocity: 0 } }), /the segment ends on 1, so a step that lands there writes a flat track; a step of -0\.5 lands on 0$/);
});

test('L-67: a target that refuses speaks first, so the step is judged against a number that can be written', () => {
  const s = shadowed();
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'] as PropertyHandle<unknown>;
  assert.throws(() => o.from(2, { relative: true } as never).to(1.5, { at: 0, dur: 10 }), /so 1\.5 is past full strength; write 1$/);
});

test('control: a step that lands inside writes with a target as it did, and one that lands on the target is the script\'s own flat track', () => {
  assert.equal(aimed(0.5, 0.25, 1).message, null);
  assert.deepEqual(aimedKeys(aimed(0.5, 0.25, 1).s).map((k) => k.v), [0.75, 1]);
  const flat = aimed(0.5, 0.5, 1);
  assert.equal(flat.message, null);
  assert.deepEqual(aimedKeys(flat.s).map((k) => k.v), [1, 1]);
});

test('L-64: the numbers are the step and where it lands, never a sum to write or a percent of it', () => {
  assert.match(step(1, 1).message ?? '', /a step of 1 lands on 2, past full strength/);
  assert.match(step(0.5, 50).message ?? '', /not in percent as a layer's opacity does, so a step of 50 lands on 50\.5, past full strength; a step of 0\.5 lands on 1$/);
  assert.match(step(0.7, 0.9).message ?? '', /a step of 0\.3 lands on 1$/, 'twelve digits, where that still lands on the end');
});

test('control: a step that lands inside writes as it did, a step of 0 is a script\'s own flat track, and an absolute value keeps its text', () => {
  assert.equal(step(0.5, 0.25).message, null);
  assert.equal(step(0.5, 0.5).message, null);
  assert.equal(step(0.5, -0.5).message, null);
  assert.equal(step(0.5, 0).message, null);
  const { o } = step(0.5, 0.25);
  assert.throws(() => o.to(1.5, { at: 40, dur: 10 }), /so 1\.5 is past full strength; write 1$/);
  assert.throws(() => o.from(-0.5).to({ at: 40, dur: 10 }), /so -0\.5 is below none at all; write 0$/);
});

test('a step on a keyed track is judged at the end of its segment, and its number lands from there', () => {
  const s = shadowed();
  const o = s.api.sel('Hero').effect('Drop Shadow')['opacity'] as PropertyHandle<unknown>;
  o.keys([[0, 0.25], [30, 0.75]]);
  assert.throws(() => o.from(0.5, { relative: true } as never).to({ at: 40, dur: 10 }), /a step of 0\.5 lands on 1\.25, past full strength; a step of 0\.25 lands on 1$/);
});

test('control: a number with no ends sums as it did: rotation takes any step', () => {
  const s = session();
  s.api.sel('Hero').rotation.from(720, { relative: true } as never).to({ at: 0, dur: 10 });
  assert.equal(s.report.some((i) => i.level === 'error'), false);
});

test('a percent field on an effect is not touched: Tint Amount and Blurriness take their own numbers', () => {
  const s = session();
  s.layer('Hero').effects.push({ kind: 'gaussianBlur', blurriness: { k: 0 } } as Effect);
  s.api.sel('Hero').effect('Gaussian Blur')['blurriness']?.keys([[0, 60], [30, 0]]);
  assert.ok('keys' in (s.layer('Hero').effects[0] as Extract<Effect, { kind: 'gaussianBlur' }>).blurriness);
});

const stepOn = (rest: number, by: number): string => {
  const s = session();
  s.layer('Hero').effects.push({ kind: 'dropShadow', color: { k: [0, 0, 0] }, opacity: { k: rest }, direction: { k: 90 }, distance: { k: 8 }, softness: { k: 4 } } as Effect);
  try {
    s.api.sel('Hero').effect('Drop Shadow')['opacity']?.from(by, { relative: true } as never).to({ at: 0, dur: 10 });
    return '';
  } catch (e) {
    return (e as Error).message;
  }
};

test('a step just past an end prints where it lands in full: rounded, it would land on the end and past it in one sentence', () => {
  assert.match(stepOn(0, -0.0001), /a step of -0\.0001 lands on -0\.0001, below none at all/);
  assert.match(stepOn(1, 0.0001), /a step of 0\.0001 lands on 1\.0001, past full strength/);
});

test('control: a step well past an end prints the three decimals it did', () => {
  assert.match(stepOn(1, 0.1234567), /a step of 0\.1234567 lands on 1\.123, past full strength/);
});
