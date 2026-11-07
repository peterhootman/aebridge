// Each tolerance against the reading that earned it (P3-5, L-53), one number each side of the line.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { align, atDefault, floatStep, irKeysThatDiffer, keysThatDiffer, sameBackground, sameIr, sameNumber, sameStops, sameValue, timeRule } from '../../src/roundtrip/index.ts';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { FROM_BUILD, FROM_EXPORT, RATE_TICK, textDiff, wholeFrames } from '../../src/roundtrip/tolerance.ts';
import { derivedNoise } from '../../src/motion/check.ts';
import { KEY_TICK } from '../../src/motion/played.ts';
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
  // each field the IR alone holds of a key, on key 0 and on an interior one, on either side; a hold false is no hold (D-handles-hold-dropped)
  const three = (at: number, extra: Record<string, unknown>): Keyframe<unknown>[] => [key(0, 0), key(0.6, 90), key(1, 10)].map((k, i) => (i === at ? { ...k, ...extra } : k));
  for (const field of [{ hold: true }, { easeIn: { x: 0.5, y: 1 } }, { easeOut: { x: 0.5, y: 0 } }]) {
    for (const at of [0, 1]) {
      assert.deepEqual(irKeysThatDiffer(three(-1, {}), three(at, field), info, place), [at], `${JSON.stringify(field)} on key ${at}, ae's side`);
      assert.deepEqual(irKeysThatDiffer(three(at, field), three(-1, {}), info, place), [at], `${JSON.stringify(field)} on key ${at}, the other side`);
    }
  }
  assert.deepEqual(irKeysThatDiffer(three(0, { hold: false }), three(-1, {}), info, place), []);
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

test('exempt audit, boxAutoFitPolicy: every policy but NONE fits a box\'s height to its text, so the height is no change there and the policy is, and one AE names that the IR cannot is a row', () => {
  const base = { text: 'x', font: 'F', size: 12, tracking: 0, leading: 14, justification: 0, runs: [] };
  const box = (autoFit: string | undefined, h: number): Record<string, unknown> => ({ ...base, box: { size: [139, h], vAlign: 'TOP', ...(autoFit === undefined ? {} : { autoFit }) } });
  for (const fit of ['HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE']) {
    assert.deepEqual(textDiff(box(fit, 30.8351402282715), box(fit, 45)), { fields: [], notHeld: [] }, `${fit}: AE fits the height`);
    assert.deepEqual(textDiff(box(fit, 45), box('NONE', 45)), { fields: ['box'], notHeld: [] }, `${fit} against NONE`);
    for (const other of ['HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE']) if (other !== fit) assert.deepEqual(textDiff(box(other, 45), box(fit, 45)).fields, ['box'], `${other} against ${fit}`);
  }
  for (const fit of ['NONE', undefined]) assert.deepEqual(textDiff(box(fit, 30), box('NONE', 45)), { fields: ['box'], notHeld: [] }, `${String(fit)}: a box that does not fit keeps its height`);
  assert.deepEqual(textDiff(box('HEIGHT_SOMETHING_NEW', 45), box('HEIGHT', 45)), { fields: [], notHeld: ['box'] }, 'a policy the exporter\'s table does not know is one the IR cannot hold');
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
  // snapped up, whatever the fraction: one under a half goes up as one over it does, and a product just past FRAME_NOISE above a frame is the next frame (D-whole-frames-round)
  assert.equal(wholeFrames(2.1, 24), 51, '50.4 frames');
  assert.equal(wholeFrames(0.1, 24), 3, '2.4 frames, the kitchen\'s work area start at 24');
  assert.equal(wholeFrames(1.8, 24), 44, '43.2 frames, the kitchen\'s work area length at 24');
  assert.equal(wholeFrames(2.1, 30), 63, 'on a frame stays on it');
  assert.equal(wholeFrames((40 + 3e-6) / 30, 30), 41, 'past FRAME_NOISE above a frame');
  assert.equal(wholeFrames((40 + 5e-7) / 30, 30), 40, 'inside FRAME_NOISE');
});

test('P3-37: a key on a comp whose rate moved gains a tick, read at the rate it was built at', () => {
  assert.equal(timeRule({ fps: 30, stretch: 100, startTime: 0 }), 1 / 23976);
  assert.ok(Math.abs(timeRule({ fps: 24, stretch: 100, startTime: 0, builtAt: 30 }) - 2 / 23976) < 1e-12);
  const reversed = timeRule({ fps: 60, stretch: -200, startTime: 0, builtAt: 30 });
  assert.ok(reversed > 6.67e-4, 'the keys of a reversed layer sit where its own rate put them, 6.67e-4 s off at -200 and 30 (sabotage [17])');
  assert.ok(timeRule({ fps: 60, stretch: -200, startTime: 0 }) < 6.67e-4);
  assert.ok(RATE_TICK >= 3.26e-5 && RATE_TICK >= 2.07e-5, 'the widest p54 reads: a trip back to 30, and half of 29.97\'s tick on the way');
});

test('a rate AE reads back as float32 is the rate it was built at: no tick gained, and a key 1.5 ticks off is a human\'s (D-rate-tick-float32)', () => {
  // AE reads 29.97 as 29.9700012207031 and 23.976 as 23.9759979248047 (REPORT.md line 98): what the overlay hands timeRule beside the expected comp's double
  for (const r of [29.97, 23.976, 59.94, 25, 30]) {
    for (const stretch of [100, 730, -100]) {
      const plain = timeRule({ fps: r, stretch, startTime: 0 });
      assert.ok(Math.abs(timeRule({ fps: Math.fround(r), stretch, startTime: 0, builtAt: r }) - plain) < 1e-9, `${r} read as float32, built at ${r}, stretch ${stretch}`);
      assert.ok(Math.abs(timeRule({ fps: r, stretch, startTime: 0, builtAt: Math.fround(r) }) - plain) < 1e-9, `${r}, built at its float32, stretch ${stretch}`);
    }
    const at = (t: number): Keyframe<unknown>[] => [key(t, 1, {})];
    assert.deepEqual(keysThatDiffer('OneD', at(1), at(1 + 1.5 / 23976), oneD, { fps: Math.fround(r), stretch: 100, startTime: 0, builtAt: r }, 1, null), [0], `1.5 ticks at ${r}`);
  }
  assert.ok(Math.abs(timeRule({ fps: 24, stretch: 100, startTime: 0, builtAt: 30 }) - (KEY_TICK + RATE_TICK)) < 1e-12, 'a rate that truly moved still gains its tick');
});

test('L-47: an auto-Bezier speed takes the length share of both segments beside its key, and of no other (D-lengthshare-one-segment)', () => {
  const auto = (t: number, v: number, sIn: number, sOut: number): Keyframe<unknown> => key(t, v, { interpIn: 'BEZIER', interpOut: 'BEZIER', temporalAutoBezier: true, easeIn: [{ speed: sIn, influence: 33 }], easeOut: [{ speed: sOut, influence: 33 }] });
  const where = { fps: 30, stretch: 730, startTime: 0 };
  const want = [auto(0, 0, 0, 50), auto(1, 50, 50, 50), auto(2, 100, 50, 50), auto(3, 150, 50, 0)];
  const drift = 0.6 * timeRule(where); // a key AE's ticks moved inside the rule
  const share = drift / (1 - drift); // the length share of a 1 s segment that drift changes
  const got = (drifted: number, side: 'easeIn' | 'easeOut', by: number): Keyframe<unknown>[] => {
    const out = structuredClone(want);
    (out[drifted] as Keyframe<unknown>).t += drift;
    ((out[1] as Keyframe<unknown>).ae as NonNullable<Keyframe<unknown>['ae']>)[side] = [{ speed: 50 * (1 + by), influence: 33 }];
    return out;
  };
  for (const side of ['easeIn', 'easeOut'] as const) {
    for (const drifted of [0, 1, 2]) assert.deepEqual(keysThatDiffer('OneD', want, got(drifted, side, share + 0.9e-3), oneD, where, 1, null), [], `key ${drifted} drifted, key 1's ${side}: a segment beside key 1`);
    assert.deepEqual(keysThatDiffer('OneD', want, got(3, side, share + 0.9e-3), oneD, where, 1, null), [1], `key 3 drifted, key 1's ${side}: no segment beside key 1`);
    assert.deepEqual(keysThatDiffer('OneD', want, got(0, side, share + 1.1e-3), oneD, where, 1, null), [1], `key 0 drifted, key 1's ${side} past the share and the chord`);
  }
});

test('a path with one vertex more or fewer is another path, on either side and by any reading (D-path-appended-vertex)', () => {
  const zero = (n: number): number[][] => Array.from({ length: n }, () => [0, 0]);
  for (const closed of [true, false]) {
    const three = { closed, v: [[0, 0], [10, 0], [5, 5]], i: zero(3), o: zero(3) };
    const others = [
      { closed, v: [...three.v, [12, 7]], i: zero(4), o: zero(4) }, // appended at the end, as the pen tool on the last segment or an open path extended
      { closed, v: [[-3, -3], ...three.v], i: zero(4), o: zero(4) }, // inserted at 0
      { closed, v: three.v.slice(0, 2), i: zero(2), o: zero(2) }, // the last dropped
      { ...three, i: zero(4) }, // a tangent list alone one longer
      { ...three, o: zero(4) },
    ];
    for (const [n, other] of others.entries()) {
      for (const [a, b] of [[three, other], [other, three]]) {
        assert.equal(sameValue('Shape', a, b, FROM_EXPORT), false, `${closed ? 'closed' : 'open'} ${n}, as the export reads`);
        assert.equal(sameValue('Shape', a, b, FROM_BUILD), false, `${closed ? 'closed' : 'open'} ${n}, as the second read reads`);
        assert.equal(sameIr(a, b), false, `${closed ? 'closed' : 'open'} ${n}, as the merge reads`);
      }
    }
  }
});

test('a style on any one character is a change of runs, the last one too, with or without the closing CR (D-text-last-char)', () => {
  for (const text of ['Hello', 'Hello\r']) {
    const base = { text, font: 'F', size: 20, tracking: 0, leading: 24, justification: 0, fill: [0, 0, 0], runs: [] as unknown[] };
    for (const style of [{ size: 30 }, { font: 'G' }, { fill: [1, 0, 0] }, { tracking: 50 }]) {
      for (const at of [0, 2, 4]) {
        const actual = { ...base, runs: [{ start: at, end: at + 1, ...style }] };
        const said = `${JSON.stringify(style)} on character ${at} of ${JSON.stringify(text)}`;
        assert.ok(textDiff(actual, base).fields.includes('runs'), said);
        assert.equal(sameIr(actual, base), false, said);
        assert.equal(sameIr(base, actual), false, said);
        assert.deepEqual(keysThatDiffer('TextDocument', [key(0, base, {})], [key(0, actual, {})], rawTypeInfo('TextDocument'), place, 1, null), [0], said);
      }
    }
  }
});

test('a derived speed\'s slack is the derived noise over the size of the unit the export\'s speeds are in, whatever its size and sign (D-slack-unit-inverted)', () => {
  const A = (t: number, v: unknown, out: number): Keyframe<unknown> => key(t, v, { interpIn: 'BEZIER', interpOut: 'BEZIER', temporalAutoBezier: true, easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed: out, influence: 33 }] });
  // a large point unit (an effect Point on a shape layer, in comp heights), a small one (stretch 730), a negative one (stretch -200) and a colour track
  for (const [type, a, b, unit, compSpeed] of [['TwoDSpatial', [100, 100], [200, 100], 800, 50], ['TwoDSpatial', [100, 100], [200, 100], 100 / 730, 50], ['OneD', 0, 100, -0.5, 50], ['Color', [0, 0, 1, 1], [1, 0, 0, 1], 2, 300]] as const) {
    const info = rawTypeInfo(type);
    const w = compSpeed / unit;
    const keys = (s: number): Keyframe<unknown>[] => [A(0, a, s), A(2, b, 0)];
    const noise = derivedNoise(info.kind, keys(w) as never, 0) / Math.abs(unit);
    const rule = 1e-3 * Math.max(1, Math.abs(w)) + noise;
    const h = 0.01 * noise;
    assert.ok(h > 0, `${type} at ${unit} has a noise to scale`);
    assert.deepEqual(keysThatDiffer(type, keys(w), keys(w + Math.sign(w) * (rule - h)), info, place, unit, null), [], `${type} at unit ${unit}, inside`);
    assert.deepEqual(keysThatDiffer(type, keys(w), keys(w + Math.sign(w) * (rule + h)), info, place, unit, null), [0], `${type} at unit ${unit}, past`);
  }
});

test('p43: a reversed layer\'s keys sit 0.01 frame x |S|/100 early, read at -50, -100 and -200 (D-reversed-early-floor)', () => {
  const p43 = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', '..', 'probes', 'results', '26.5-mac', 'p43_stretched.json'), 'utf8')) as Record<string, { timing: { stretch: number }; stretched: { t: number }[] }>;
  for (const name of ['neg50_before_same', 'neg100_before_same', 'neg200_before_same']) {
    const run = p43[name] as { timing: { stretch: number }; stretched: { t: number }[] };
    const S = run.timing.stretch;
    // written on the comp's whole seconds (T1 1 s and T2 2 s at 30 fps) before the stretch, and read back early by what the stretch did
    for (const k of run.stretched) {
      const early = Math.round(k.t) - k.t;
      assert.ok(Math.abs(timeRule({ fps: 30, stretch: S, startTime: 0 }) - Math.max(1, Math.abs(S) / 100) * KEY_TICK - early) < 1e-9, `${name}: ${early} s early`);
    }
  }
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
  for (const [stretch, rule] of [[100, 1 / 23976], [730, 7.3 / 23976], [-100, 1 / 23976 + 0.01 / 30], [-200, 2 / 23976 + 0.02 / 30], [-50, 1 / 23976 + 0.005 / 30], [-25, 1 / 23976 + 0.0025 / 30]] as const) {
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
  // under 1 unit/s the chord is absolute: 1e-3, not 1e-3 of the speed (L-4, D-derived-speed-floor), on both sides of a slow key, a still one and a backwards one, and relative above it
  const slow = (speed: number, influence = 33): Keyframe<unknown>[] => [key(0, 0, { interpOut: 'BEZIER', interpIn: 'BEZIER', temporalAutoBezier: true, easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed, influence }] }), key(2, 0.4, { interpIn: 'BEZIER', interpOut: 'BEZIER', temporalAutoBezier: true, easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed: 0, influence: 33 }] })];
  for (const want of [0, 0.2, 0.5, -0.5, 2]) {
    const chord = 1e-3 * Math.max(1, Math.abs(want)) + derivedNoise('oneD', slow(want) as never, 0);
    for (const sign of [1, -1]) {
      assert.deepEqual(keysThatDiffer('OneD', slow(want), slow(want + sign * (chord - 1e-7)), oneD, place, 1, null), [], `${want} ${sign > 0 ? '+' : '-'} inside`);
      assert.deepEqual(keysThatDiffer('OneD', slow(want), slow(want + sign * (chord + 1e-7)), oneD, place, 1, null), [0], `${want} ${sign > 0 ? '+' : '-'} past`);
    }
  }
  assert.deepEqual(keysThatDiffer('OneD', slow(0.2, 0.5), slow(0.2, 0.5 + 1e-3 - 1e-7), oneD, place, 1, null), [], 'an influence under 1 is held to 1e-3 of 1');
  assert.deepEqual(keysThatDiffer('OneD', slow(0.2, 0.5), slow(0.2, 0.5 + 1e-3 + 1e-7), oneD, place, 1, null), [0]);
  // a value AE keeps: one float32 step
  assert.equal(sameNumber(1 + 2 ** -23, 1), true);
  assert.equal(sameNumber(1 + 2 ** -22, 1), false);
});
