// Each tolerance against the reading that earned it (P3-5, L-53), one number each side of the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { align, atDefault, floatStep, irKeysThatDiffer, keysThatDiffer, sameBackground, sameIr, sameNumber, sameValue, timeRule } from '../../src/roundtrip/index.ts';
import { rawTypeInfo } from '../../src/shared/kinds.ts';
import type { Keyframe } from '../../src/ir/types.ts';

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

test('a key time carries the grain of its layer: 1.233e-4 s at stretch 730 is noise, and 1e-4 s is the rule below 240', () => {
  const at = (t: number): Keyframe<unknown>[] => [key(t, 1, {})];
  const wide = { ...place, stretch: 730 };
  assert.deepEqual(keysThatDiffer('OneD', at(1), at(1 + 1.233e-4), oneD, wide, 1, null), []);
  assert.deepEqual(keysThatDiffer('OneD', at(1), at(1 + 1.233e-4), oneD, place, 1, null), [0]);
  assert.equal(timeRule(place), 1e-4);
  assert.ok(Math.abs(timeRule({ ...place, stretch: -100 }) - (1e-4 + 0.01 / 30)) < 1e-12, 'a negative stretch moves keys early by 0.01 frame (p43)');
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
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 0), key(0.60005, 90)], info, place), [], '1e-4 s');
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 0), key(0.8, 90)], info, place), [1]);
  assert.deepEqual(irKeysThatDiffer([key(0, 0), key(0.6, 90)], [key(0, 1), key(0.6, 90)], info, place), [0]);
  assert.deepEqual(irKeysThatDiffer([key(0, 0, { easeOut: { x: 0.3, y: 0 } }), key(0.6, 90)], [key(0, 0, { easeOut: { x: 0.5, y: 0 } }), key(0.6, 90)], info, place), [0]);
});
