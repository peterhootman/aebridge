import { test } from 'node:test';
import assert from 'node:assert/strict';
import { springSample, springSettle } from './spring.ts';
import type { SpringParams } from './types.ts';

// RK4 integration of m x'' + c x' + k (x - to) = 0 as the oracle for the closed form.
function integrate(p: { mass: number; stiffness: number; damping: number; from: number; to: number; velocity: number }, t: number, h: number = 1e-4): number {
  let x = p.from, v = p.velocity, s = 0;
  const acc = (xx: number, vv: number): number => (-p.stiffness * (xx - p.to) - p.damping * vv) / p.mass;
  while (s < t - 1e-12) {
    const dt = Math.min(h, t - s);
    const k1x = v, k1v = acc(x, v);
    const k2x = v + 0.5 * dt * k1v, k2v = acc(x + 0.5 * dt * k1x, v + 0.5 * dt * k1v);
    const k3x = v + 0.5 * dt * k2v, k3v = acc(x + 0.5 * dt * k2x, v + 0.5 * dt * k2v);
    const k4x = v + dt * k3v, k4v = acc(x + dt * k3x, v + dt * k3v);
    x += (dt / 6) * (k1x + 2 * k2x + 2 * k3x + k4x);
    v += (dt / 6) * (k1v + 2 * k2v + 2 * k3v + k4v);
    s += dt;
  }
  return x;
}

function params(zeta: number, stiffness: number = 100, mass: number = 1): { mass: number; stiffness: number; damping: number } {
  return { mass, stiffness, damping: 2 * zeta * Math.sqrt(stiffness * mass) };
}

test('springSample matches a numeric integration at damping ratios 0.3, 0.7, 1.0 and 1.2', () => {
  for (const zeta of [0.3, 0.7, 1.0, 1.2]) {
    const base = params(zeta);
    const p = { ...base, from: 0, to: 100, velocity: 40 };
    for (let t = 0; t <= 2; t += 0.1) {
      const closed = springSample({ ...base, from: p.from, to: p.to, velocity: p.velocity }, t) as number;
      const numeric = integrate(p, t);
      assert.ok(Math.abs(closed - numeric) < 1e-5, `zeta ${zeta} t ${t.toFixed(1)}: closed ${closed} numeric ${numeric}`);
    }
  }
});

test('springSample honours the initial conditions and samples vectors per component', () => {
  const p: SpringParams = { stiffness: 80, damping: 6, from: [10, -5], to: [0, 20], velocity: [0, 30] };
  assert.deepEqual(springSample(p, 0), [10, -5]);
  assert.deepEqual(springSample(p, -1), [10, -5]);
  const h = 1e-6;
  const x0 = springSample(p, 0) as number[], x1 = springSample(p, h) as number[];
  assert.ok(Math.abs((x1[0]! - x0[0]!) / h - 0) < 1e-3);
  assert.ok(Math.abs((x1[1]! - x0[1]!) / h - 30) < 1e-3);
  const late = springSample(p, 20) as number[];
  assert.ok(Math.abs(late[0]! - 0) < 1e-6 && Math.abs(late[1]! - 20) < 1e-6);
  assert.equal(typeof springSample({ stiffness: 50, damping: 5, from: 1, to: 2 }, 0.5), 'number');
  // mass defaults to 1, velocity to 0
  const a = springSample({ stiffness: 100, damping: 10, from: 0, to: 1 }, 0.3);
  const b = springSample({ mass: 1, stiffness: 100, damping: 10, from: 0, to: 1, velocity: 0 }, 0.3);
  assert.equal(a, b);
});

test('springSettle applies the three-consecutive-frames rule and is monotone over the underdamped range', () => {
  const fps = 30;
  const frames = [0.2, 0.4, 0.6, 0.8].map((zeta) => springSettle({ ...params(zeta), from: 0, to: 100 }, fps).frame);
  for (let i = 1; i < frames.length; i += 1) assert.ok(frames[i]! < frames[i - 1]!, `settle frames ${frames.join(', ')} not decreasing`);
  const p: SpringParams = { ...params(0.4), from: 0, to: 100 };
  const r = springSettle(p, fps);
  assert.equal(r.settled, 'threshold');
  const tol = 0.1;
  const at = (f: number): number => springSample(p, f / fps) as number;
  const ok = (f: number): boolean => Math.abs(at(f) - 100) <= tol && Math.abs(at(f) - at(f - 1)) <= tol;
  assert.ok(ok(r.frame) && ok(r.frame + 1) && ok(r.frame + 2));
  let earlier = false;
  for (let f = 1; f < r.frame; f += 1) if (ok(f) && ok(f + 1) && ok(f + 2)) earlier = true;
  assert.equal(earlier, false, 'an earlier frame satisfied the rule');
  assert.deepEqual(springSettle({ stiffness: 100, damping: 5, from: [3, 4], to: [3, 4] }, fps), { frame: 0, settled: 'threshold' });
  // an undamped spring never settles: the comp end stops it
  assert.deepEqual(springSettle({ stiffness: 100, damping: 0, from: 0, to: 1 }, fps, 120), { frame: 120, settled: 'compEnd' });
});
