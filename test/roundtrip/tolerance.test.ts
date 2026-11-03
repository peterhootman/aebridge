// Each tolerance against the reading that earned it (P3-5, L-53), one number each side of the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { align, atDefault, floatStep, irKeysThatDiffer, keysThatDiffer, sameBackground, sameIr, sameNumber, sameStops, sameValue, timeRule } from '../../src/roundtrip/index.ts';
import { FROM_BUILD, RATE_TICK, textDiff, wholeFrames } from '../../src/roundtrip/tolerance.ts';
import { derivedNoise } from '../../src/motion/check.ts';
import { rawTypeInfo } from '../../src/shared/kinds.ts';
import type { GradientStops, Keyframe } from '../../src/ir/types.ts';

const place = { fps: 30, stretch: 100, startTime: 0 };
const key = (t: number, v: unknown, ae: Partial<NonNullable<Keyframe<unknown>['ae']>>): Keyframe<unknown> => ({ t, v, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.667 }], easeOut: [{ speed: 0, influence: 16.667 }], ...ae } });
const oneD = rawTypeInfo('OneD');

test('a value AE keeps is float32 against a double: half an ulp reads the same, two do not', () => {
  assert.equal(sameNumber(117.61799621582, 117.618), true, 'final-offgrid-02');
  assert.equal(sameNumber(305.899810791016, 305.899821), true, 'ui-card-80');
  assert.equal(sameNumber(300.0001, 300), false, 'a thousandth of a pixel on a human nudge, which 11.3 would have lost at 1e-3 relative');
  assert.equal(sameNumber(0, 0), true);
  assert.equal(floatStep(1, 1), 2 ** -23);
});

test('a comp background reads 8 bits, and a colour off by one step is a change', () => {
  assert.equal(sameBackground([0.96862745098039], [0.97]), true);
  assert.equal(sameBackground([0.96862745098039], [0.975]), false);
});

test('a path reads its 3-decimal number to 3.3e-5, near zero too', () => {
  const p = (x: number): unknown => ({ closed: true, v: [[x, 0]], i: [[0, 0]], o: [[0, 0]] });
  assert.equal(sameValue('Shape', p(0.33500671386719), p(0.335)), true);
  assert.equal(sameValue('Shape', p(0.3352), p(0.335)), false);
  assert.equal(sameValue('Shape', { ...(p(1) as object), closed: false }, p(1)), false);
});

test('text: exact where it is a string, its fill to 5e-6, and one style over two runs is no change', () => {
  const doc = { text: 'Hello', font: 'Inter-Regular', size: 20, tracking: 0, leading: 24, fill: [0.086275, 0, 0], runs: [] };
  assert.equal(sameValue('TextDocument', { ...doc, fill: [0.08627999573946, 0, 0], ae: { x: 1 } }, doc), true);
  assert.equal(sameValue('TextDocument', { ...doc, text: 'Hello!' }, doc), false);
  assert.equal(sameValue('TextDocument', { ...doc, size: 21 }, doc), false);
  const split = { ...doc, runs: [{ start: 0, end: 2, size: 20 }, { start: 2, end: 5, size: 20 }] };
  assert.equal(sameValue('TextDocument', split, doc), true);
  assert.equal(sameValue('TextDocument', { ...doc, runs: [{ start: 0, end: 2, size: 30 }, { start: 2, end: 5, size: 20 }] }, doc), false);
});

test('a key: a roving one has no time of its own, a LINEAR side no speed, and a BEZIER speed is the number written', () => {
  const k = (t: number, speed: number, ae = {}): Keyframe<unknown>[] => [key(0, 0, { interpOut: 'BEZIER', easeOut: [{ speed, influence: 33 }], ...ae }), key(t, 100, {})];
  assert.deepEqual(keysThatDiffer('OneD', k(2, 50), k(2, 50), oneD, place, 1, null), []);
  assert.deepEqual(keysThatDiffer('OneD', k(2, 50), k(2, 50.0001), oneD, place, 1, null), [0], 'a written speed is held to its bits (L-1)');
  assert.deepEqual(keysThatDiffer('OneD', k(2, 50), k(2.01, 50), oneD, place, 1, null), [1]);
  const linear = (speed: number): Keyframe<unknown>[] => [key(0, 0, { easeOut: [{ speed, influence: 16.667 }] }), key(10, 100, {})];
  assert.deepEqual(keysThatDiffer('OneD', linear(0.72636), linear(0.72736), oneD, place, 1, null), [], 'longbake-02, a LINEAR side AE derives');
  const roving = (t: number): Keyframe<unknown>[] => [key(0, 0, {}), key(t, 1, { roving: true }), key(4, 2, {})];
  assert.deepEqual(keysThatDiffer('OneD', roving(2), roving(0.4977), oneD, place, 1, null), [], 'a roving key reads 0.4977 against 2');
  assert.deepEqual(keysThatDiffer('OneD', k(2, 50), [key(0, 0, {})], oneD, place, 1, null), [0, 1], 'every ordinal where the counts differ');
});

test('a key time carries the grain of its layer: 1.233e-4 s at stretch 730 is noise, and one tick of AE\'s is the rule at 100', () => {
  const at = (t: number): Keyframe<unknown>[] => [key(t, 1, {})];
  const wide = { ...place, stretch: 730 };
  assert.deepEqual(keysThatDiffer('OneD', at(1), at(1 + 1.233e-4), oneD, wide, 1, null), []);
  assert.deepEqual(keysThatDiffer('OneD', at(1), at(1 + 1.233e-4), oneD, place, 1, null), [0]);
  assert.equal(timeRule(place), 1 / 23976, 'one tick (p33): 1e-4 s, the rule before, let a move of two ticks through');
  assert.ok(Math.abs(timeRule({ ...place, stretch: -100 }) - (1 / 23976 + 0.01 / 30)) < 1e-12, 'a negative stretch moves keys early by 0.01 frame (p43)');
});

test('what no build writes is read against AE\'s default', () => {
  assert.equal(atDefault('ADBE Vector Stroke Taper Start Length', 'OneD', 0, 0), true);
  assert.equal(atDefault('ADBE Vector Stroke Taper Start Length', 'OneD', 3, 0), false);
  assert.equal(atDefault('innerShadow/mode2', 'OneD', 5, null), true);
  assert.equal(atDefault('innerShadow/mode2', 'OneD', 6, null), false);
  assert.equal(atDefault('ADBE Fill-0001', 'MaskIndex', null, 0), true, 'a mask index that names nothing');
  assert.equal(atDefault('Some Param', 'OneD', 1, null), undefined, 'neither table says');
});

test('P3-9: pairing goes by matchName and name, and a fill a human added shifts nothing', () => {
  const fill = (name: string): { mn: string; name: string } => ({ mn: 'ADBE Vector Graphic - Fill', name });
  const path = { mn: 'ADBE Vector Shape - Group', name: 'Path 1' };
  const a = align([path, fill('Fill 1')], [fill('Human'), path, fill('Fill 1')]);
  assert.deepEqual(a.pairs, [[0, 1], [1, 2]]);
  assert.deepEqual(a.added, [0]);
  assert.deepEqual(a.removed, []);
  const renamed = align([path, fill('Fill 1')], [path, fill('Renamed')]);
  assert.deepEqual(renamed.pairs, [[0, 0], [1, 1]], 'what is left pairs by matchName, in order');
  const gone = align([path, fill('Fill 1')], [fill('Fill 1')]);
  assert.deepEqual([gone.pairs, gone.removed], [[[1, 0]], [0]]);
  const repeated = align([{ mn: 'X' }, { mn: 'X' }], [{ mn: 'X' }]);
  assert.deepEqual([repeated.pairs, repeated.removed], [[[0, 0]], [1]]);
});

test('sameIr: float32 on numbers, the path, text and stop rules on what says it is one, and an absent flag reads false', () => {
  assert.equal(sameIr(33.3, 33.29999923706055), true);
  assert.equal(sameIr(33.3, 33.31), false);
  assert.equal(sameIr([1, 2], [1, 2.5]), false);
  assert.equal(sameIr([1, 2], [1, 2, 3]), false);
  assert.equal(sameIr({ closed: true, v: [[0.335, 0]], i: [[0, 0]], o: [[0, 0]] }, { closed: true, v: [[0.33500671, 0]], i: [[0, 0]], o: [[0, 0]] }), true, 'PATH_NOISE');
  assert.equal(sameIr({ closed: true, v: [[1, 0]], i: [[0, 0]], o: [[0, 0]] }, { closed: true, v: [[1.1, 0]], i: [[0, 0]], o: [[0, 0]] }), false);
  const stops = (r: number): unknown => ({ color: [{ pos: 0, mid: 0.5, rgb: [r, 0, 0] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }] });
  assert.equal(sameIr(stops(0.5), stops(0.50000001)), true, 'STOP_NOISE');
  assert.equal(sameIr(stops(0.5), stops(0.51)), false);
  assert.equal(sameIr({ text: 'a', size: 12, fill: [0.086275, 0, 0] }, { text: 'a', size: 12, fill: [0.08627999573946, 0, 0] }), true, 'TEXT_FILL_NOISE');
  assert.equal(sameIr({ text: 'a', size: 12 }, { text: 'b', size: 12 }), false);
  assert.equal(sameIr(undefined, false), true);
  assert.equal(sameIr(undefined, true), false);
  assert.equal(sameIr({ source: 'a', type: 'ALPHA' }, { source: 'a', type: 'LUMA' }), false);
});

test('irKeysThatDiffer: the export\'s rule in seconds, and handles where a key has no ae block', () => {
  const info = { kind: 'oneD', arity: 1 } as const;
  const place = { fps: 30, stretch: 100, startTime: 0 };
  const key = (t: number, v: number, extra = {}): Keyframe<unknown> => ({ t, v, ...extra });
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 0), key(0.6, 90)], info, place), []);
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 0), key(0.60004, 90)], info, place), [], 'inside one tick');
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 0), key(0.60005, 90)], info, place), [1], 'past one tick');
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 0), key(0.8, 90)], info, place), [1]);
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 1), key(0.6, 90)], info, place), [0]);
  assert.deepEqual(irKeysThatDiffer([key(0, 0, { easeOut: { x: 0.3, y: 0 } }), key(0.6, 90)], [key(0, 0, { easeOut: { x: 0.5, y: 0 } }), key(0.6, 90)], info, place), [0]);
});

test('a text document is read by the union of what either side lists, an absent attribute held to AE\'s default', () => {
  const base = { text: 'a', font: 'F', size: 12, tracking: 0, leading: 14, justification: 0, runs: [] };
  const textFieldsThatDiffer = (a: Record<string, unknown>, b: Record<string, unknown>): string[] => {
    const d = textDiff(a, b);
    return [...d.fields, ...d.notHeld];
  };
  assert.deepEqual(textFieldsThatDiffer({ ...base, baselineShift: 0, spaceAfter: 0, spaceBefore: 0, caps: 'NORMAL' }, base), [], 'AE lists its defaults, and the build does not');
  assert.deepEqual(textFieldsThatDiffer({ ...base, caps: 'ALL' }, base), ['caps']);
  assert.deepEqual(textFieldsThatDiffer({ ...base, stroke: { color: [1, 0, 0], width: 2, overFill: false } }, base), ['stroke']);
  assert.deepEqual(textFieldsThatDiffer(base, { ...base, stroke: { color: [1, 0, 0], width: 2, overFill: false } }), ['stroke'], 'and the other way');
  assert.deepEqual(textFieldsThatDiffer({ ...base, box: { size: [10, 10], vAlign: 'TOP' } }, base), ['box']);
  assert.deepEqual(textFieldsThatDiffer({ ...base, box: { size: [10, 10], vAlign: 'TOP', autoFit: 'NONE' } }, { ...base, box: { size: [10, 10], vAlign: 'TOP' } }), []);
  assert.deepEqual(textFieldsThatDiffer({ ...base, box: { size: [10, 10], vAlign: 'TOP', autoFit: 'HEIGHT' } }, { ...base, box: { size: [10, 10], vAlign: 'TOP' } }), ['box']);
  assert.deepEqual(textFieldsThatDiffer({ ...base, ae: { autoLeading: true } }, base), ['autoLeading']);
  assert.deepEqual(textFieldsThatDiffer({ ...base, ae: { autoLeading: false, composedLineCount: 3 } }, base), [], 'the rest of `ae` is AE\'s reading of the same document');
});

test('P3-39: a box in its layer is held to the middle of the size a build wrote, and P3-37: a duration goes up to whole frames with its noise', () => {
  const base = { text: 'x', font: 'F', size: 12, tracking: 0, leading: 14, justification: 0, runs: [], box: { size: [139, 45], vAlign: 'TOP', autoFit: 'HEIGHT' } };
  // what lc-remap-03 reads: AE fits the height, and the box stays where the build centred it, on 4 of 4 box texts
  const real = { ...base, box: { size: [139, 30.8351402282715], vAlign: 'TOP', autoFit: 'HEIGHT' }, ae: { boxTextPos: [-69.5, -22.5] } };
  assert.deepEqual(textDiff(real, base), { fields: [], notHeld: [] });
  assert.deepEqual(textDiff({ ...real, ae: { boxTextPos: [-189.5, -102.5] } }, base), { fields: [], notHeld: ['boxTextPos'] }, 'p49: a position other than [0, 0] takes, and the text moves');
  assert.equal(wholeFrames(10, 29.97), 300, 'p54: 10 s reads 300 frames');
  assert.equal(wholeFrames(10, 24), 240);
  assert.equal(wholeFrames(4 / 3, 30), 40, 'and a product a double puts past the frame stays on it');
  assert.equal(wholeFrames(0, 30), 0);
});

test('P3-37: a key on a comp whose rate moved gains a tick, read at the rate it was built at', () => {
  assert.equal(timeRule({ fps: 30, stretch: 100, startTime: 0 }), 1 / 23976);
  assert.ok(Math.abs(timeRule({ fps: 24, stretch: 100, startTime: 0, builtAt: 30 }) - 2 / 23976) < 1e-12);
  const reversed = timeRule({ fps: 60, stretch: -200, startTime: 0, builtAt: 30 });
  assert.ok(reversed > 6.67e-4, 'the keys of a reversed layer sit where its own rate put them, 6.67e-4 s off at -200 and 30 (sabotage [17])');
  assert.ok(timeRule({ fps: 60, stretch: -200, startTime: 0 }) < 6.67e-4);
  assert.ok(RATE_TICK >= 3.26e-5 && RATE_TICK >= 2.07e-5, 'the widest p54 reads: a trip back to 30, and half of 29.97\'s tick on the way');
});

/**
 * Each constant held just past and just inside (sabotage [2]): a move in mutate.ts is ten times its noise, so a tolerance three times too wide passes every move there, and only a
 * pin at the line catches it. Each number names the constant's own value.
 */
test('every tolerance, one hair either side of its line', () => {
  const hair = 1e-9;
  // a comp background: half an 8-bit step (BG_STEP 0.5 / 255), so one step is a change
  assert.equal(sameBackground([0.5 + 0.5 / 255 - hair], [0.5]), true);
  assert.equal(sameBackground([0.5 + 0.5 / 255 + 2 * hair], [0.5]), false);
  assert.equal(sameBackground([0.5 + 1 / 255], [0.5]), false, 'one 8-bit step');
  // a path: PATH_NOISE 4e-5, and the second read's 5e-4 + 4e-5 of a build's 3 decimals
  const p = (x: number): unknown => ({ closed: true, v: [[x, 0]], i: [[0, 0]], o: [[0, 0]] });
  assert.equal(sameValue('Shape', p(10 + 4e-5 - hair), p(10)), true);
  assert.equal(sameValue('Shape', p(10 + 4e-5 + hair), p(10)), false);
  assert.equal(sameValue('Shape', p(10 + 5.4e-4 - hair), p(10), FROM_BUILD), true);
  assert.equal(sameValue('Shape', p(10 + 5.4e-4 + hair), p(10), FROM_BUILD), false);
  // a text fill: TEXT_FILL_NOISE 6e-6
  const doc = { text: 'a', font: 'f', size: 10, tracking: 0, leading: 12, fill: [0.5, 0, 0], runs: [] };
  assert.equal(sameValue('TextDocument', { ...doc, fill: [0.5 + 6e-6 - hair, 0, 0] }, doc), true);
  assert.equal(sameValue('TextDocument', { ...doc, fill: [0.5 + 6e-6 + hair, 0, 0] }, doc), false);
  // stops: STOP_NOISE 2.5e-8, near the 2e-8 the corpus reads
  const stops = (x: number): GradientStops => ({ color: [{ pos: 0, mid: 0.5, rgb: [x, 0, 0] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }] });
  assert.equal(sameStops(stops(0.5 + 2.5e-8 - 1e-10), stops(0.5)), true);
  assert.equal(sameStops(stops(0.5 + 2.5e-8 + 1e-10), stops(0.5)), false);
  for (const f of ['pos', 'mid'] as const) {
    const move = (x: number): GradientStops => ({ color: [{ pos: 0, mid: 0.5, rgb: [1, 0, 0], [f]: (f === 'pos' ? 0 : 0.5) + x }], alpha: [{ pos: 0, mid: 0.5, a: 1, [f]: (f === 'pos' ? 0 : 0.5) + x }] });
    assert.equal(sameStops(move(2.6e-8), move(0)), false, `a stop's ${f}`);
  }
  // a key's time: one tick at 100, the stretch's ticks, and 0.01 frame early on a negative stretch
  const at = (t: number): Keyframe<unknown>[] => [key(t, 1, {})];
  for (const [stretch, rule] of [[100, 1 / 23976], [730, 7.3 / 23976], [-100, 1 / 23976 + 0.01 / 30], [-200, 2 / 23976 + 0.02 / 30]] as const) {
    const where = { ...place, stretch };
    assert.deepEqual(keysThatDiffer('OneD', at(1), at(1 + rule - hair), oneD, where, 1, null), [], `inside at ${stretch}`);
    assert.deepEqual(keysThatDiffer('OneD', at(1), at(1 + rule + hair), oneD, where, 1, null), [0], `past at ${stretch}`);
  }
  // a derived speed and influence: 1e-3 of the number, with the derived noise of its keys (L-4)
  const auto = (speed: number, influence = 33): Keyframe<unknown>[] => [key(0, 0, { interpOut: 'BEZIER', interpIn: 'BEZIER', temporalAutoBezier: true, easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed, influence }] }), key(2, 100, { interpIn: 'BEZIER', interpOut: 'BEZIER', temporalAutoBezier: true, easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed: 0, influence: 33 }] })];
  const slack = derivedNoise('oneD', auto(50) as never, 0);
  assert.deepEqual(keysThatDiffer('OneD', auto(50), auto(50 + 50 * 1e-3 + slack - 1e-7), oneD, place, 1, null), []);
  assert.deepEqual(keysThatDiffer('OneD', auto(50), auto(50 + 50 * 1e-3 + slack + 1e-7), oneD, place, 1, null), [0]);
  assert.deepEqual(keysThatDiffer('OneD', auto(50, 33), auto(50, 33 + 33e-3 - 1e-7), oneD, place, 1, null), []);
  assert.deepEqual(keysThatDiffer('OneD', auto(50, 33), auto(50, 33 + 33e-3 + 1e-7), oneD, place, 1, null), [0]);
  // a value AE keeps: one float32 step
  assert.equal(sameNumber(1 + 2 ** -23, 1), true);
  assert.equal(sameNumber(1 + 2 ** -22, 1), false);
});
