import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeEase, Handle } from '../ir/types.ts';
import { DEFAULT_INFLUENCE, aeToHandles, handlesToAe, round3, spatialLength } from './ease.ts';
import type { AeSegment, EaseKind, HandleSegment } from './types.ts';

const EPS = 1e-3;

function approx(a: number, b: number, eps: number = EPS, msg: string = ''): void {
  assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b}, got ${a}`);
}

function nums(h: Handle, key: 'x' | 'y'): number[] { const v = h[key]; return Array.isArray(v) ? v : [v]; }

function roundTrip(seg: HandleSegment, kind: EaseKind, arity: number): { out: Handle; in: Handle; easeOut: AeEase[]; easeIn: AeEase[] } {
  const easeOut = handlesToAe({ ...seg, side: 'out' }, arity, kind);
  const easeIn = handlesToAe({ ...seg, side: 'in' }, arity, kind);
  const back = aeToHandles({ from: seg.from, to: seg.to, dur: seg.dur, kind, interpOut: 'BEZIER', interpIn: 'BEZIER', easeOut, easeIn, tanOut: seg.tanOut, tanIn: seg.tanIn });
  return { out: back.out, in: back.in, easeOut, easeIn };
}

const clampX = (x: number): number => Math.min(0.99, Math.max(0.01, x));

// easings.net canonical table (research-digest, verified): [x1, y1, x2, y2] = Lottie o and i.
const PENNER: Record<string, [number, number, number, number]> = {
  easeInSine: [0.12, 0, 0.39, 0], easeOutSine: [0.61, 1, 0.88, 1], easeInOutSine: [0.37, 0, 0.63, 1],
  easeInQuad: [0.11, 0, 0.5, 0], easeOutQuad: [0.5, 1, 0.89, 1], easeInOutQuad: [0.45, 0, 0.55, 1],
  easeInCubic: [0.32, 0, 0.67, 0], easeOutCubic: [0.33, 1, 0.68, 1], easeInOutCubic: [0.65, 0, 0.35, 1],
  easeInQuart: [0.5, 0, 0.75, 0], easeOutQuart: [0.25, 1, 0.5, 1], easeInOutQuart: [0.76, 0, 0.24, 1],
  easeInQuint: [0.64, 0, 0.78, 0], easeOutQuint: [0.22, 1, 0.36, 1], easeInOutQuint: [0.83, 0, 0.17, 1],
  easeInExpo: [0.7, 0, 0.84, 0], easeOutExpo: [0.16, 1, 0.3, 1], easeInOutExpo: [0.87, 0, 0.13, 1],
  easeInCirc: [0.55, 0, 1, 0.45], easeOutCirc: [0, 0.55, 0.45, 1], easeInOutCirc: [0.85, 0, 0.15, 1],
  easeInBack: [0.36, 0, 0.66, -0.56], easeOutBack: [0.34, 1.56, 0.64, 1], easeInOutBack: [0.68, -0.6, 0.32, 1.6],
};

test('Easy Ease: speed 0 and influence 33.33 on both sides, and back', () => {
  const seg: HandleSegment = { from: 0, to: 100, dur: 1, easeOut: { x: [1 / 3], y: [0] }, easeIn: { x: [2 / 3], y: [1] } };
  const r = roundTrip(seg, 'oneD', 1);
  approx(r.easeOut[0]!.speed, 0, 1e-9);
  approx(r.easeOut[0]!.influence, 33.3333, 1e-3);
  approx(r.easeIn[0]!.speed, 0, 1e-9);
  approx(r.easeIn[0]!.influence, 33.3333, 1e-3);
  approx(nums(r.out, 'x')[0]!, 1 / 3); approx(nums(r.out, 'y')[0]!, 0);
  approx(nums(r.in, 'x')[0]!, 2 / 3); approx(nums(r.in, 'y')[0]!, 1);
});

test('linear: absent or diagonal handles read as LINEAR with the average speed and influence 16.667', () => {
  const seg: HandleSegment = { from: 0, to: 100, dur: 1 };
  const out = handlesToAe({ ...seg, side: 'out' }, 1, 'oneD');
  assert.deepEqual(out, [{ speed: 100, influence: DEFAULT_INFLUENCE }]);
  const back = aeToHandles({ from: 0, to: 100, dur: 1, kind: 'oneD', interpOut: 'LINEAR', interpIn: 'LINEAR', easeOut: out, easeIn: handlesToAe({ ...seg, side: 'in' }, 1, 'oneD') });
  assert.deepEqual(back.out, { x: [DEFAULT_INFLUENCE / 100], y: [DEFAULT_INFLUENCE / 100] });
  assert.deepEqual(back.in, { x: [1 - DEFAULT_INFLUENCE / 100], y: [1 - DEFAULT_INFLUENCE / 100] });
  assert.equal(back.hold, false);
  // the diagonal handles Bodymovin writes for a linear segment compile back to the same LINEAR ease
  const again = handlesToAe({ ...seg, easeOut: back.out, easeIn: back.in, side: 'out' }, 1, 'oneD');
  assert.deepEqual(again, out);
  // measured p04: opacity 0 -> 100 over 1 s reads 100, 100 -> 50 over 2 s reads -25
  assert.equal(handlesToAe({ from: 100, to: 50, dur: 2, side: 'out' }, 1, 'oneD')[0]!.speed, -25);
});

test('the easings.net Penner table round-trips within 1e-3 (x clamped to [0.01, 0.99])', () => {
  for (const [name, [x1, y1, x2, y2]] of Object.entries(PENNER)) {
    const seg: HandleSegment = { from: 20, to: 120, dur: 0.5, easeOut: { x: [x1], y: [y1] }, easeIn: { x: [x2], y: [y2] } };
    const r = roundTrip(seg, 'oneD', 1);
    approx(nums(r.out, 'x')[0]!, clampX(x1), EPS, `${name} o.x`);
    approx(nums(r.out, 'y')[0]!, y1, EPS, `${name} o.y`);
    approx(nums(r.in, 'x')[0]!, clampX(x2), EPS, `${name} i.x`);
    approx(nums(r.in, 'y')[0]!, y2, EPS, `${name} i.y`);
    for (const e of [...r.easeOut, ...r.easeIn]) {
      assert.ok(e.influence >= 0.1 && e.influence <= 100, `${name} influence ${e.influence}`);
    }
    // the second pass is exact: clamped handles are a fixed point
    const r2 = roundTrip({ ...seg, easeOut: r.out, easeIn: r.in }, 'oneD', 1);
    approx(r2.easeOut[0]!.speed, r.easeOut[0]!.speed, 1e-9, `${name} speed out`);
    approx(r2.easeIn[0]!.influence, r.easeIn[0]!.influence, 1e-9, `${name} influence in`);
  }
});

test('overshoot and per-dimension handles round-trip on a multi-dimensional property', () => {
  const seg: HandleSegment = { from: [100, 100], to: [150, 50], dur: 1.5, easeOut: { x: [0.2, 0.4], y: [1.5, 0.1] }, easeIn: { x: [0.8, 0.6], y: [1.0, -0.3] } };
  const r = roundTrip(seg, 'multiD', 3);
  assert.equal(r.easeOut.length, 3);
  for (let k = 0; k < 2; k += 1) {
    approx(nums(r.out, 'x')[k]!, nums(seg.easeOut!, 'x')[k]!, EPS, `o.x[${k}]`);
    approx(nums(r.out, 'y')[k]!, nums(seg.easeOut!, 'y')[k]!, EPS, `o.y[${k}]`);
    approx(nums(r.in, 'x')[k]!, nums(seg.easeIn!, 'x')[k]!, EPS, `i.x[${k}]`);
    approx(nums(r.in, 'y')[k]!, nums(seg.easeIn!, 'y')[k]!, EPS, `i.y[${k}]`);
  }
  // the padded third ease (layer Scale z) has no delta: speed 0
  assert.equal(r.easeOut[2]!.speed, 0);
  // negative out-speed on OneD is allowed (overshoot going the other way)
  const back = handlesToAe({ from: 0, to: 100, dur: 1, easeOut: { x: 0.3, y: -0.2 }, easeIn: { x: 0.7, y: 1 }, side: 'out' }, 1, 'oneD');
  assert.ok(back[0]!.speed < 0);
});

test('spatial keys use one scalar ease over the Bodymovin cubic length and never a negative speed', () => {
  const seg: HandleSegment = { from: [0, 0], to: [100, 0], dur: 2, tanOut: [30, -40], tanIn: [-30, -40], easeOut: { x: 0.3, y: 0.1 }, easeIn: { x: 0.7, y: 0.9 } };
  const L = spatialLength(seg);
  assert.ok(L > 100);
  const r = roundTrip(seg, 'spatial', 1);
  approx(r.easeOut[0]!.speed, (0.1 * L) / (0.3 * 2), 1e-9);
  approx(r.easeOut[0]!.influence, 30, 1e-9);
  approx(r.easeIn[0]!.speed, (0.1 * L) / (0.3 * 2), 1e-9);
  approx(r.easeIn[0]!.influence, 30, 1e-9);
  approx(r.out.x as number, 0.3); approx(r.out.y as number, 0.1);
  approx(r.in.x as number, 0.7); approx(r.in.y as number, 0.9);
  // measured p04: 0 -> 100 px over 2 s reads 50 on a LINEAR key
  assert.deepEqual(handlesToAe({ from: [0, 0], to: [100, 0], dur: 2, side: 'out' }, 1, 'spatial'), [{ speed: 50, influence: DEFAULT_INFLUENCE }]);
  // an undershooting spatial handle would ask for a negative speed; AE clamps to 0 and so do we
  const neg = handlesToAe({ from: [0, 0], to: [100, 0], dur: 1, easeOut: { x: 0.3, y: -0.2 }, easeIn: { x: 0.7, y: 1 }, side: 'out' }, 1, 'spatial');
  assert.equal(neg[0]!.speed, 0);
  // the Bodymovin influence pre-clamp keeps y within 1 when AE stored an overflow (300 px/s, influence 100 on 100 px over 2 s)
  const over = aeToHandles({ from: [0, 0], to: [100, 0], dur: 2, kind: 'spatial', interpOut: 'BEZIER', interpIn: 'BEZIER', easeOut: [{ speed: 300, influence: 100 }], easeIn: [{ speed: 0, influence: 33 }] });
  approx(over.out.y as number, 1, 1e-9);
  approx(over.out.x as number, 100 / 600, 1e-9);
  // zero-length spatial segment: y follows x
  const zero = aeToHandles({ from: [5, 5], to: [5, 5], dur: 1, kind: 'spatial', interpOut: 'BEZIER', interpIn: 'BEZIER', easeOut: [{ speed: 0, influence: 40 }], easeIn: [{ speed: 0, influence: 60 }] });
  assert.deepEqual(zero.out, { x: 0.4, y: 0.4 });
  assert.deepEqual(zero.in, { x: 0.4, y: 0.4 });
});

test('measured AE units: COLOR is 255 x the RGBA delta norm, SHAPE is 1 per segment, influence stays within [0.1, 100]', () => {
  const c1 = handlesToAe({ from: [0, 0, 0, 1], to: [1, 0.5, 0, 1], dur: 1, side: 'out' }, 1, 'color');
  approx(c1[0]!.speed, 285.099, 1e-2);
  const c2 = handlesToAe({ from: [0, 0, 0, 1], to: [1, 0.5, 0, 1], dur: 2, side: 'out' }, 1, 'color');
  approx(c2[0]!.speed, 142.549, 1e-2);
  const alpha = handlesToAe({ from: [0, 0, 0, 1], to: [0, 0, 0, 0], dur: 1, side: 'in' }, 1, 'color');
  approx(alpha[0]!.speed, 255, 1e-9);
  // an eased color round-trips on its single scalar ease
  const seg: HandleSegment = { from: [1, 0, 0], to: [0, 0, 1], dur: 1, easeOut: { x: [0.25], y: [0.05] }, easeIn: { x: [0.75], y: [0.95] } };
  const r = roundTrip(seg, 'color', 1);
  approx(nums(r.out, 'x')[0]!, 0.25); approx(nums(r.out, 'y')[0]!, 0.05);
  approx(nums(r.in, 'x')[0]!, 0.75); approx(nums(r.in, 'y')[0]!, 0.95);
  const path = { closed: true, v: [[0, 0], [10, 0]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };
  for (const dur of [1, 2]) {
    assert.deepEqual(handlesToAe({ from: path, to: path, dur, side: 'out' }, 1, 'shape'), [{ speed: 1, influence: DEFAULT_INFLUENCE }]);
  }
  const shaped = roundTrip({ from: path, to: path, dur: 2, easeOut: { x: 0.5, y: 0.2 }, easeIn: { x: 0.5, y: 0.8 } }, 'shape', 1);
  approx(shaped.easeOut[0]!.speed, 0.4, 1e-9);
  approx(shaped.easeOut[0]!.influence, 50, 1e-9);
  approx(shaped.out.x as number, 0.5); approx(shaped.out.y as number, 0.2);
  approx(shaped.in.x as number, 0.5); approx(shaped.in.y as number, 0.8);
  // influence clamp and handle x clamp: x = 1 lands at 99, x = 0 at 1; nothing escapes [0.1, 100]
  const edge = handlesToAe({ from: 0, to: 1, dur: 1, easeOut: { x: 1, y: 0.5 }, easeIn: { x: 0, y: 0.5 }, side: 'out' }, 1, 'oneD');
  approx(edge[0]!.influence, 99, 1e-9);
  const edgeIn = handlesToAe({ from: 0, to: 1, dur: 1, easeOut: { x: 1, y: 0.5 }, easeIn: { x: 0, y: 0.5 }, side: 'in' }, 1, 'oneD');
  approx(edgeIn[0]!.influence, 99, 1e-9);
  let seed = 7;
  const rnd = (): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let n = 0; n < 500; n += 1) {
    const h = { from: rnd() * 10, to: rnd() * 10, dur: rnd() * 3 + 0.01, easeOut: { x: rnd() * 2 - 0.5, y: rnd() * 4 - 2 }, easeIn: { x: rnd() * 2 - 0.5, y: rnd() * 4 - 2 } };
    for (const side of ['out', 'in'] as const) {
      for (const e of handlesToAe({ ...h, side }, 1, 'oneD')) {
        assert.ok(e.influence >= 0.1 && e.influence <= 100 && Number.isFinite(e.speed));
      }
    }
  }
});

test('aeToHandles reproduces Bodymovin keyframeHelper.jsx on OneD segments and marks holds', () => {
  // transcription of the OneD branch: bezierOut.x = infOut / 100, bezierIn.x = 1 - infIn / 100,
  // bezierOut.y = speedOut * infOut / 100 * dur / yNormal, bezierIn.y = 1 - speedIn * infIn / 100 * dur / yNormal
  const cases: [number, number, number, number, number, number, number][] = [
    [0, 100, 1, 0, 33.33, 0, 33.33], [100, 50, 2, -10, 75, -40, 20], [5, 5, 1, 3, 50, 3, 50], [0, 10, 0.25, 80, 100, 0, 0.1],
  ];
  for (const [from, to, dur, so, io, si, ii] of cases) {
    const seg: AeSegment = { from, to, dur, kind: 'oneD', interpOut: 'BEZIER', interpIn: 'BEZIER', easeOut: [{ speed: so, influence: io }], easeIn: [{ speed: si, influence: ii }] };
    const h = aeToHandles(seg);
    let yNormal = to - from;
    if (Math.abs(yNormal) < 1e-7) yNormal = 1;
    approx(nums(h.out, 'x')[0]!, io / 100, 1e-12);
    approx(nums(h.in, 'x')[0]!, 1 - ii / 100, 1e-12);
    approx(nums(h.out, 'y')[0]!, ((so * io) / 100) * dur / yNormal, 1e-12);
    approx(nums(h.in, 'y')[0]!, 1 - ((si * ii) / 100) * dur / yNormal, 1e-12);
  }
  const hold = aeToHandles({ from: 0, to: 1, dur: 1, kind: 'oneD', interpOut: 'HOLD', interpIn: 'LINEAR', easeOut: [], easeIn: [] });
  assert.equal(hold.hold, true);
  assert.deepEqual(round3([1.23456, -0.0004, 2]), [1.235, 0, 2]);
  assert.equal(round3(0.8335), 0.834);
});
