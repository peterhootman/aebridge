// 2x3 affine matrix helpers and the det-based Figma-to-AE decomposition (research followup-5).
import type { Vec2 } from '../ir/types.ts';
import type { Decomposition, Mat2x3 } from './types.ts';

const DEG = 180 / Math.PI;
const RAD = Math.PI / 180;
const AXIS_EPS = 1e-3;   // orthogonality and unit-length tolerance, followup-5

export function identity(): Mat2x3 { return [[1, 0, 0], [0, 1, 0]]; }

export function translation(x: number, y: number): Mat2x3 { return [[1, 0, x], [0, 1, y]]; }

// a * b: apply b first, then a.
export function multiply(a: Mat2x3, b: Mat2x3): Mat2x3 {
  return [
    [a[0][0] * b[0][0] + a[0][1] * b[1][0], a[0][0] * b[0][1] + a[0][1] * b[1][1], a[0][0] * b[0][2] + a[0][1] * b[1][2] + a[0][2]],
    [a[1][0] * b[0][0] + a[1][1] * b[1][0], a[1][0] * b[0][1] + a[1][1] * b[1][1], a[1][0] * b[0][2] + a[1][1] * b[1][2] + a[1][2]],
  ];
}

export function apply(m: Mat2x3, p: Vec2): Vec2 {
  return [m[0][0] * p[0] + m[0][1] * p[1] + m[0][2], m[1][0] * p[0] + m[1][1] * p[1] + m[1][2]];
}

export function determinant(m: Mat2x3): number { return m[0][0] * m[1][1] - m[0][1] * m[1][0]; }

export function invert(m: Mat2x3): Mat2x3 {
  const det = determinant(m);
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) throw new Error('matrix is singular and cannot be inverted');
  const a = m[1][1] / det, b = -m[0][1] / det, c = -m[1][0] / det, d = m[0][0] / det;
  return [[a, b, -(a * m[0][2] + b * m[1][2])], [c, d, -(c * m[0][2] + d * m[1][2])]];
}

// A flat row-major [m00, m01, m02, m10, m11, m12] (the ImageCrop.placement layout) to the nested form.
export function fromFlat(f: [number, number, number, number, number, number]): Mat2x3 {
  return [[f[0], f[1], f[2]], [f[3], f[4], f[5]]];
}

// AE layer transform as a matrix in the parent's space: p' = position + R(rotation) S(scale) (p - anchor).
// Rotation is degrees clockwise-positive on a y-down canvas, so R = [[cos, -sin], [sin, cos]].
export function fromTransform(t: { anchor: Vec2; position: Vec2; scale: Vec2; rotation: number }): Mat2x3 {
  const r = t.rotation * RAD;
  const cos = Math.cos(r), sin = Math.sin(r);
  const sx = t.scale[0] / 100, sy = t.scale[1] / 100;
  const m00 = cos * sx, m01 = -sin * sy, m10 = sin * sx, m11 = cos * sy;
  return [
    [m00, m01, t.position[0] - (m00 * t.anchor[0] + m01 * t.anchor[1])],
    [m10, m11, t.position[1] - (m10 * t.anchor[0] + m11 * t.anchor[1])],
  ];
}

// The decomposition rule of research followup-5, exact on all 144 rotation-by-flip cases:
//   position = (m02, m12)
//   det > 0: rotation = atan2(m10, m00), scale = [100, 100]
//   det < 0: the smaller |rotation| of {scale [-100, 100], rotation atan2(-m10, -m00)} and
//            {scale [100, -100], rotation atan2(m10, m00)}
// Skew (|m00 m01 + m10 m11| > 1e-3 on the normalized columns) or non-unit axes (|hypot - 1| > 1e-3)
// are flagged bake: true; the P/R/S returned then describe the orthonormal part as a best effort and
// the caller bakes the matrix into vertices (SKEW_BAKED). Figma's rotation field is never used: it
// reports -180 on a plain horizontal flip.
export function decompose(m: Mat2x3): Decomposition {
  const m00 = m[0][0], m01 = m[0][1], m10 = m[1][0], m11 = m[1][1];
  const position: Vec2 = [m[0][2], m[1][2]];
  const sx = Math.hypot(m00, m10);
  const sy = Math.hypot(m01, m11);
  const det = m00 * m11 - m01 * m10;
  if (sx < 1e-12 || sy < 1e-12) {
    // A collapsed axis (a height-0 LINE node): nothing to rotate, the caller orthonormalizes.
    return { position, rotation: 0, scale: [sx * 100, sy * 100], skew: 0, bake: true };
  }
  const dot = (m00 * m01 + m10 * m11) / (sx * sy);
  const skew = Math.asin(Math.max(-1, Math.min(1, dot))) * DEG;
  const bake = Math.abs(dot) > AXIS_EPS || Math.abs(sx - 1) > AXIS_EPS || Math.abs(sy - 1) > AXIS_EPS;
  let rotation: number;
  let signX = 1, signY = 1;
  if (det >= 0) {
    rotation = Math.atan2(m10, m00) * DEG;
  } else {
    const rotA = Math.atan2(-m10, -m00) * DEG;   // scale [-100, 100]
    const rotB = Math.atan2(m10, m00) * DEG;     // scale [100, -100]
    if (Math.abs(rotA) <= Math.abs(rotB)) { rotation = rotA; signX = -1; } else { rotation = rotB; signY = -1; }
  }
  const scale: Vec2 = bake ? [signX * sx * 100, signY * sy * 100] : [signX * 100, signY * 100];
  return { position, rotation: normalizeDegrees(rotation), scale, skew, bake };
}

function normalizeDegrees(d: number): number {
  // atan2 already yields (-180, 180]; this only cleans -0 and the exact -180 case for stable output.
  if (Object.is(d, -0)) return 0;
  if (d <= -180) return d + 360;
  return d;
}
