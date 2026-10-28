// Cubic Bezier helpers: the Bodymovin 200-sample polyline length, point evaluation and extent.
import type { Vec2 } from '../ir/types.ts';

// Bodymovin's getCurveLength (keyframeHelper.jsx): a polyline through `samples` points at
// perc = k / (samples - 1), summed in any dimension. P0 and P3 are the key values, P1 = P0 + out
// tangent, P2 = P3 + in tangent (absolute control points). Exactly the exporter's number, so the
// spatial ease math round-trips against Bodymovin.
export function cubicLength(p0: number[], p1: number[], p2: number[], p3: number[], samples: number = 200): number {
  const dims = p0.length;
  let length = 0;
  let last: number[] | null = null;
  for (let k = 0; k < samples; k += 1) {
    const perc = k / (samples - 1);
    const point: number[] = [];
    let dist = 0;
    for (let i = 0; i < dims; i += 1) {
      const a = p0[i] ?? 0, b = p1[i] ?? 0, c = p2[i] ?? 0, d = p3[i] ?? 0;
      const t1 = a + (b - a) * perc;
      const t2 = b + (c - b) * perc;
      const t3 = c + (d - c) * perc;
      const l1 = t1 + (t2 - t1) * perc;
      const l2 = t2 + (t3 - t2) * perc;
      const pt = l1 + (l2 - l1) * perc;
      point.push(pt);
      if (last !== null) dist += (pt - (last[i] ?? 0)) ** 2;
    }
    length += Math.sqrt(dist);
    last = point;
  }
  return length;
}

export function cubicPoint(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, t: number): Vec2 {
  const mt = 1 - t;
  const a = mt * mt * mt, b = 3 * mt * mt * t, c = 3 * mt * t * t, d = t * t * t;
  return [a * p0[0] + b * p1[0] + c * p2[0] + d * p3[0], a * p0[1] + b * p1[1] + c * p2[1] + d * p3[1]];
}

// Axis-aligned extent of one cubic segment from its endpoints and the real roots of the derivative.
export function cubicExtent(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2): { min: Vec2; max: Vec2 } {
  const min: Vec2 = [Math.min(p0[0], p3[0]), Math.min(p0[1], p3[1])];
  const max: Vec2 = [Math.max(p0[0], p3[0]), Math.max(p0[1], p3[1])];
  for (let axis = 0; axis < 2; axis += 1) {
    const a = p0[axis] ?? 0, b = p1[axis] ?? 0, c = p2[axis] ?? 0, d = p3[axis] ?? 0;
    // derivative coefficients of the cubic: qa t^2 + qb t + qc
    const qa = -a + 3 * b - 3 * c + d;
    const qb = 2 * (a - 2 * b + c);
    const qc = b - a;
    const roots: number[] = [];
    if (Math.abs(qa) < 1e-12) {
      if (Math.abs(qb) > 1e-12) roots.push(-qc / qb);
    } else {
      const disc = qb * qb - 4 * qa * qc;
      if (disc >= 0) {
        const s = Math.sqrt(disc);
        roots.push((-qb + s) / (2 * qa), (-qb - s) / (2 * qa));
      }
    }
    for (const t of roots) {
      if (t <= 0 || t >= 1) continue;
      const pt = cubicPoint(p0, p1, p2, p3, t);
      const v = pt[axis] ?? 0;
      if (v < (min[axis] ?? 0)) min[axis] = v;
      if (v > (max[axis] ?? 0)) max[axis] = v;
    }
  }
  return { min, max };
}

// Solve a CSS-style cubic-bezier timing curve: given the x (time fraction) find the y (value fraction).
// Control points (x1, y1) and (x2, y2) are the Lottie o and i handles; the curve runs (0,0) to (1,1).
// Newton iterations with a bisection fallback, the lottie-web BezierEaser approach without its table.
export function bezierEasing(x1: number, y1: number, x2: number, y2: number, x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  if (x1 === y1 && x2 === y2) return x;   // the diagonal: linear
  const ax = 1 - 3 * x2 + 3 * x1, bx = 3 * x2 - 6 * x1, cx = 3 * x1;
  const ay = 1 - 3 * y2 + 3 * y1, by = 3 * y2 - 6 * y1, cy = 3 * y1;
  const sampleX = (t: number): number => ((ax * t + bx) * t + cx) * t;
  const sampleY = (t: number): number => ((ay * t + by) * t + cy) * t;
  const slopeX = (t: number): number => (3 * ax * t + 2 * bx) * t + cx;
  let t = x;
  for (let i = 0; i < 8; i += 1) {
    const err = sampleX(t) - x;
    if (Math.abs(err) < 1e-7) return sampleY(t);
    const slope = slopeX(t);
    if (Math.abs(slope) < 1e-6) break;
    t -= err / slope;
  }
  let lo = 0, hi = 1;
  t = x;
  while (hi - lo > 1e-7) {
    t = (lo + hi) / 2;
    if (sampleX(t) < x) lo = t; else hi = t;
  }
  return sampleY(t);
}
