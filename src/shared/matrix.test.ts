import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decompose, fromTransform, multiply, invert, apply, identity } from './matrix.ts';
import type { Mat2x3 } from './types.ts';

const RAD = Math.PI / 180;

// Figma: rotation by theta (counter-clockwise on screen, y down) is [[cos, sin], [-sin, cos]]; a
// flip is diag(fx, fy) applied first; translation (tx, ty).
function figmaMatrix(theta: number, fx: number, fy: number, tx: number, ty: number): Mat2x3 {
  const c = Math.cos(theta * RAD), s = Math.sin(theta * RAD);
  return [[c * fx, s * fy, tx], [-s * fx, c * fy, ty]];
}

function close(a: Mat2x3, b: Mat2x3, eps: number): boolean {
  for (let r = 0; r < 2; r += 1) for (let c = 0; c < 3; c += 1) if (Math.abs((a[r] as number[])[c]! - (b[r] as number[])[c]!) > eps) return false;
  return true;
}

test('decompose round-trips all 144 rotation-by-flip cases exactly', () => {
  const flips: [number, number][] = [[1, 1], [-1, 1], [1, -1], [-1, -1]];
  let count = 0;
  for (let theta = -180; theta < 180; theta += 10) {
    for (const [fx, fy] of flips) {
      const m = figmaMatrix(theta, fx, fy, 12.5, -7);
      const d = decompose(m);
      assert.equal(d.bake, false, `theta ${theta} flip ${fx},${fy} flagged bake`);
      assert.ok(Math.abs(d.rotation) <= 180 + 1e-9);
      assert.ok(Math.abs(Math.abs(d.scale[0]) - 100) < 1e-9 && Math.abs(Math.abs(d.scale[1]) - 100) < 1e-9);
      assert.deepEqual(d.position, [12.5, -7]);
      const back = fromTransform({ anchor: [0, 0], position: d.position, scale: d.scale, rotation: d.rotation });
      assert.ok(close(back, m, 1e-9), `theta ${theta} flip ${fx},${fy}: ${JSON.stringify(d)} recomposes to ${JSON.stringify(back)} not ${JSON.stringify(m)}`);
      count += 1;
    }
  }
  assert.equal(count, 144);
});

test('decompose: the det-based rule picks the smaller rotation on flips and never reads a rotation field', () => {
  const h = decompose([[-1, 0, 280], [0, 1, 190]]);        // plain horizontal flip (Figma reports rotation -180)
  assert.deepEqual(h.scale, [-100, 100]);
  assert.equal(h.rotation, 0);
  assert.deepEqual(h.position, [280, 190]);
  const v = decompose([[1, 0, 0], [0, -1, 0]]);            // plain vertical flip
  assert.deepEqual(v.scale, [100, -100]);
  assert.equal(v.rotation, 0);
  const both = decompose([[-1, 0, 0], [0, -1, 0]]);        // double flip is a 180 degree rotation
  assert.deepEqual(both.scale, [100, 100]);
  assert.equal(Math.abs(both.rotation), 180);
  // Figma +30 degrees (counter-clockwise) is AE -30 (clockwise-positive): the REST fixture v_rot30
  const r = decompose([[0.8660254, 0.5, 180], [-0.5, 0.8660254, 60]]);
  assert.ok(Math.abs(r.rotation + 30) < 0.01, `rotation ${r.rotation}`);
  assert.deepEqual(r.scale, [100, 100]);
  assert.equal(r.bake, false);
  // a horizontal flip combined with a rotation inside +/-90 (the case AEUX mirrors)
  const m = figmaMatrix(40, -1, 1, 0, 0);
  const d = decompose(m);
  assert.ok(Math.abs(d.rotation) <= 90, `rotation ${d.rotation}`);
  const back = fromTransform({ anchor: [0, 0], position: d.position, scale: d.scale, rotation: d.rotation });
  assert.ok(close(back, m, 1e-9));
});

test('decompose flags skew and non-unit axes with bake: true', () => {
  const skewed = decompose([[1, 0.2, 0], [0, 1, 0]]);
  assert.equal(skewed.bake, true);
  assert.ok(Math.abs(skewed.skew - Math.asin(0.2 / Math.hypot(0.2, 1)) * 180 / Math.PI) < 1e-9);
  const scaled = decompose([[2, 0, 5], [0, 2, 6]]);
  assert.equal(scaled.bake, true);
  assert.deepEqual(scaled.scale, [200, 200]);
  assert.equal(scaled.rotation, 0);
  assert.deepEqual(scaled.position, [5, 6]);
  const flippedScaled = decompose([[-1.5, 0, 0], [0, 1, 0]]);
  assert.equal(flippedScaled.bake, true);
  assert.ok(Math.abs(flippedScaled.scale[0] + 150) < 1e-9);
  const line = decompose([[1, 0, 3], [0, 0, 4]]);            // a height-0 LINE node
  assert.equal(line.bake, true);
  assert.ok(Number.isFinite(line.rotation));
  const tiny = decompose([[1, 0.0005, 0], [0, 1, 0]]);         // under the 1e-3 tolerance
  assert.equal(tiny.bake, false);
});

test('matrix helpers: multiply, invert and apply agree', () => {
  const a = fromTransform({ anchor: [10, 5], position: [100, 50], scale: [200, 50], rotation: 30 });
  const b = fromTransform({ anchor: [0, 0], position: [-3, 8], scale: [100, 100], rotation: -75 });
  const p: [number, number] = [7, -2];
  const viaProduct = apply(multiply(a, b), p);
  const viaSteps = apply(a, apply(b, p));
  assert.ok(Math.abs(viaProduct[0] - viaSteps[0]) < 1e-9 && Math.abs(viaProduct[1] - viaSteps[1]) < 1e-9);
  const round = apply(invert(a), apply(a, p));
  assert.ok(Math.abs(round[0] - p[0]) < 1e-9 && Math.abs(round[1] - p[1]) < 1e-9);
  assert.ok(close(multiply(a, invert(a)), identity(), 1e-9));
  assert.throws(() => invert([[1, 2, 0], [2, 4, 0]]));
});
