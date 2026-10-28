// The damped spring of section 7.3: closed form of m x'' + c x' + k (x - to) = 0 with x(0) = from and
// x'(0) = velocity, sampled per component, plus the settle rule the motion bake uses.
import type { SettleResult, SpringParams } from './types.ts';

const CRITICAL_EPS = 1e-9;

function components(v: number | number[]): number[] { return Array.isArray(v) ? v : [v]; }

// One component of the closed form at time t (seconds).
export function springScalar(mass: number, stiffness: number, damping: number, from: number, to: number, v0: number, t: number): number {
  if (t <= 0) return from;
  const m = mass > 0 ? mass : 1;
  const k = stiffness;
  const c = damping;
  if (!(k > 0)) {
    // No restoring force: x drifts with its initial velocity under viscous damping (degenerate input).
    if (c > 0) return from + (v0 * m / c) * (1 - Math.exp(-(c / m) * t));
    return from + v0 * t;
  }
  const w = Math.sqrt(k / m);
  const zeta = c / (2 * Math.sqrt(k * m));
  const A = from - to;
  if (Math.abs(zeta - 1) < CRITICAL_EPS) {
    // critically damped: x = to + (A + (v0 + w A) t) e^(-w t)
    return to + (A + (v0 + w * A) * t) * Math.exp(-w * t);
  }
  if (zeta < 1) {
    // underdamped: x = to + e^(-zeta w t) (A cos(wd t) + B sin(wd t)), B = (v0 + zeta w A) / wd
    const wd = w * Math.sqrt(1 - zeta * zeta);
    const B = (v0 + zeta * w * A) / wd;
    return to + Math.exp(-zeta * w * t) * (A * Math.cos(wd * t) + B * Math.sin(wd * t));
  }
  // overdamped: two real roots r1 = -w (zeta - s), r2 = -w (zeta + s), s = sqrt(zeta^2 - 1)
  const s = Math.sqrt(zeta * zeta - 1);
  const r1 = -w * (zeta - s);
  const r2 = -w * (zeta + s);
  const C2 = (v0 - r1 * A) / (r2 - r1);
  const C1 = A - C2;
  return to + C1 * Math.exp(r1 * t) + C2 * Math.exp(r2 * t);
}

// Sample the spring at time t (seconds from the start). Vectors are sampled per component; the
// result has the shape of `to` (a number for scalar springs, an array otherwise).
export function springSample(params: SpringParams, t: number): number | number[] {
  const mass = params.mass ?? 1;
  const from = components(params.from);
  const to = components(params.to);
  const vel = params.velocity === undefined ? [] : components(params.velocity);
  const n = Math.max(from.length, to.length);
  const out: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const f = from[i] ?? from[0] ?? 0;
    const g = to[i] ?? to[0] ?? 0;
    const v0 = vel[i] ?? vel[0] ?? 0;
    out.push(springScalar(mass, params.stiffness, params.damping, f, g, v0, t));
  }
  return Array.isArray(params.to) ? out : (out[0] ?? 0);
}

// The settle rule of section 7.3: the first frame s such that frames s, s + 1 and s + 2 all satisfy
// max_i |x_i - to_i| <= tol and max_i |x_i(f) - x_i(f - 1)| <= tol, tol = 0.001 max_i |to_i - from_i|.
// Frames count from the spring start. `from == to` settles at frame 0 (one hold key). When no such
// frame exists before maxFrames the result is maxFrames with settled 'compEnd'.
export function springSettle(params: SpringParams, fps: number, maxFrames: number = 10000): SettleResult {
  const from = components(params.from);
  const to = components(params.to);
  const n = Math.max(from.length, to.length);
  let span = 0;
  for (let i = 0; i < n; i += 1) span = Math.max(span, Math.abs((to[i] ?? to[0] ?? 0) - (from[i] ?? from[0] ?? 0)));
  if (span === 0) return { frame: 0, settled: 'threshold' };
  const tol = 0.001 * span;
  const limit = Math.max(0, Math.floor(maxFrames));
  const at = (f: number): number[] => components(springSample(params, f / fps));
  const ok = (cur: number[], prev: number[]): boolean => {
    for (let i = 0; i < n; i += 1) {
      const x = cur[i] ?? 0;
      if (Math.abs(x - (to[i] ?? to[0] ?? 0)) > tol) return false;
      if (Math.abs(x - (prev[i] ?? 0)) > tol) return false;
    }
    return true;
  };
  let prev = at(0);
  let run = 0;         // consecutive satisfying frames so far
  for (let f = 1; f <= limit + 2; f += 1) {
    const cur = at(f);
    if (ok(cur, prev)) {
      run += 1;
      if (run === 3) {
        const s = f - 2;
        if (s <= limit) return { frame: s, settled: 'threshold' };
        break;
      }
    } else {
      run = 0;
    }
    prev = cur;
  }
  return { frame: limit, settled: 'compEnd' };
}
