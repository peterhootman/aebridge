// Gradient handle recovery (section 4, figma row): the Plugin API gives a gradient as `gradientTransform`, the 2x3 matrix that
// maps the node's normalized box (0..1 on both axes) into gradient space, where a linear gradient runs from (0, 0.5) to
// (1, 0.5) and a radial one is centred on (0.5, 0.5) with radii reaching (1, 0.5) and (0.5, 1). REST gives the same gradient
// as `gradientHandlePositions` in normalized node space. Recovery extends the transform to 3x3, inverts it by Gauss-Jordan
// elimination and maps those gradient-space points back; a singular transform yields every handle at (0, 0). The method
// follows penpot-exporter-figma-plugin's calculateLinearGradient / calculateRadialGradient (MPL-2.0), written anew here.
import type { Vec2 } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';

type Mat3 = [[number, number, number], [number, number, number], [number, number, number]];

/** Gauss-Jordan inverse of a 3x3 matrix with partial pivoting; null when singular. */
export function invert3(m: Mat3): Mat3 | null {
  const a = m.map((row, i) => [...row, ...[0, 1, 2].map((j) => (i === j ? 1 : 0))]) as number[][];
  for (let col = 0; col < 3; col++) {
    let pivot = col;
    for (let r = col + 1; r < 3; r++) if (Math.abs((a[r] as number[])[col] as number) > Math.abs((a[pivot] as number[])[col] as number)) pivot = r;
    const pv = (a[pivot] as number[])[col] as number;
    if (Math.abs(pv) < 1e-12) return null;
    if (pivot !== col) [a[col], a[pivot]] = [a[pivot] as number[], a[col] as number[]];
    const row = a[col] as number[];
    for (let k = 0; k < 6; k++) row[k] = (row[k] as number) / pv;
    for (let r = 0; r < 3; r++) {
      if (r === col) continue;
      const other = a[r] as number[];
      const f = other[col] as number;
      if (f === 0) continue;
      for (let k = 0; k < 6; k++) other[k] = (other[k] as number) - f * (row[k] as number);
    }
  }
  return a.map((row) => row.slice(3)) as Mat3;
}

function applyInverse(inv: Mat3, p: Vec2): Vec2 {
  return [inv[0][0] * p[0] + inv[0][1] * p[1] + inv[0][2], inv[1][0] * p[0] + inv[1][1] * p[1] + inv[1][2]];
}

/**
 * REST-style gradientHandlePositions (normalized node space) from a Plugin gradientTransform. Linear: [start, end, width]
 * from (0, 0.5), (1, 0.5), (0, 1); radial, angular and diamond: [center, first radius end, second radius end] from (0.5, 0.5),
 * (1, 0.5), (0.5, 1).
 */
export function handlesFromTransform(t: Mat2x3, type: string): { x: number; y: number }[] {
  const inv = invert3([[t[0][0], t[0][1], t[0][2]], [t[1][0], t[1][1], t[1][2]], [0, 0, 1]]);
  const pts: Vec2[] = type === 'GRADIENT_LINEAR' ? [[0, 0.5], [1, 0.5], [0, 1]] : [[0.5, 0.5], [1, 0.5], [0.5, 1]];
  if (inv === null) return pts.map(() => ({ x: 0, y: 0 }));
  return pts.map((p) => {
    const q = applyInverse(inv, p);
    return { x: q[0], y: q[1] };
  });
}

/** Gradient stops clamped to [0, 1] (Figma accepts positions slightly outside after edits). */
export function clampStop(pos: number): number {
  return Math.max(0, Math.min(1, pos));
}
