// Steps 5, 6 and 9 of the SVG pipeline: transform attributes through transformation-matrix (fromTransformAttribute ->
// fromDefinition -> compose), the root viewport (width, height, viewBox, preserveAspectRatio), and the split of an
// element's CTM into what stays a layer transform (translation and rotation, plus flips for text and footage) and what is
// baked into vertices (uniform scale always; non-uniform scale and skew, reported as SKEW_BAKED).
import { compose, fromDefinition, fromTransformAttribute } from 'transformation-matrix';
import type { Matrix } from 'transformation-matrix';
import type { Mat2x3 } from '../shared/types.ts';
import { multiply } from '../shared/matrix.ts';

export const IDENTITY: Mat2x3 = [[1, 0, 0], [0, 1, 0]];

function toMat(m: Matrix): Mat2x3 {
  return [[m.a, m.c, m.e], [m.b, m.d, m.f]];
}

export function translate(x: number, y: number): Mat2x3 {
  return [[1, 0, x], [0, 1, y]];
}

export function scaleMat(sx: number, sy: number): Mat2x3 {
  return [[sx, 0, 0], [0, sy, 0]];
}

export function mul(...ms: Mat2x3[]): Mat2x3 {
  return ms.reduce((acc, m) => multiply(acc, m), IDENTITY);
}

export function isFiniteMat(m: Mat2x3): boolean {
  return m[0].every(Number.isFinite) && m[1].every(Number.isFinite);
}

/** A transform attribute (or CSS transform list) to a matrix; null when it does not parse. */
export function parseTransform(input: string | null, origin?: [number, number] | null): Mat2x3 | null {
  if (!input || !input.trim()) return IDENTITY;
  let m: Mat2x3;
  try {
    // CSS-style units inside the list (rotate(45deg), translate(10px, 0)) are dropped to plain numbers
    const cleaned = input.replace(/(\d)(deg|px)\b/g, '$1');
    const defs = fromTransformAttribute(cleaned);
    if (!defs || defs.length === 0) return IDENTITY;
    const list = fromDefinition(defs);
    m = list.length === 1 ? toMat(list[0] as Matrix) : toMat(compose(list));
  } catch {
    return null;
  }
  if (!isFiniteMat(m)) return null;
  if (origin && (origin[0] !== 0 || origin[1] !== 0)) m = mul(translate(origin[0], origin[1]), m, translate(-origin[0], -origin[1]));
  return m;
}

/** The viewBox to viewport matrix (SVG 1.1 7.8), with preserveAspectRatio. */
export function viewBoxMatrix(vb: [number, number, number, number], width: number, height: number, par: string | null): Mat2x3 {
  const [vx, vy, vw, vh] = vb;
  const sxRaw = width / vw, syRaw = height / vh;
  const parts = (par ?? 'xMidYMid meet').trim().split(/\s+/);
  const align = parts[0] === 'defer' ? parts[1] ?? 'xMidYMid' : parts[0] ?? 'xMidYMid';
  const slice = parts.includes('slice');
  if (align === 'none') return mul(scaleMat(sxRaw, syRaw), translate(-vx, -vy));
  const s = slice ? Math.max(sxRaw, syRaw) : Math.min(sxRaw, syRaw);
  let tx = -vx * s, ty = -vy * s;
  const freeX = width - vw * s, freeY = height - vh * s;
  if (/xMid/.test(align)) tx += freeX / 2;
  else if (/xMax/.test(align)) tx += freeX;
  if (/YMid/.test(align)) ty += freeY / 2;
  else if (/YMax/.test(align)) ty += freeY;
  return [[s, 0, tx], [0, s, ty]];
}

export interface Placement {
  rotation: number; // degrees, clockwise-positive on the y-down canvas (AE convention)
  flip: [1 | -1, 1 | -1]; // kept on the layer scale (text and footage); always [1, 1] for shapes
  bake: Mat2x3; // linear part baked into the geometry (no translation)
  kept: Mat2x3; // the linear part the layer transform carries (rotation and flip)
  scale: number; // the uniform scale factor of the CTM (sqrt |det| when not a similarity)
  similarity: boolean; // false when non-uniform scale or skew had to be baked
}

const DEG = 180 / Math.PI;

/**
 * Split a CTM's linear part L into kept (rotation, and the flip when keepFlip) times bake. Similarity transforms
 * (orthogonal columns of equal length s) keep the rotation and bake s; anything else bakes the whole linear part.
 */
export function splitPlacement(ctm: Mat2x3, keepFlip: boolean): Placement {
  const a = ctm[0][0], b = ctm[1][0], c = ctm[0][1], d = ctm[1][1];
  const sx = Math.hypot(a, b), sy = Math.hypot(c, d);
  const det = a * d - b * c;
  const dot = a * c + b * d;
  const scale = Math.sqrt(Math.abs(det));
  const similarity = sx > 1e-12 && sy > 1e-12 && Math.abs(sx - sy) <= 1e-6 * Math.max(sx, sy) && Math.abs(dot) <= 1e-6 * sx * sy;
  if (!similarity) {
    return { rotation: 0, flip: [1, 1], bake: [[a, c, 0], [b, d, 0]], kept: IDENTITY, scale: scale || Math.max(sx, sy), similarity: false };
  }
  const s = sx;
  // normalized: R or R * diag(1, -1)
  const na = a / s, nb = b / s, nc = c / s, nd = d / s;
  if (det > 0) {
    const rot = Math.atan2(nb, na) * DEG;
    const rotation = Math.abs(rot) < 1e-9 ? 0 : rot;
    return { rotation, flip: [1, 1], bake: scaleMat(s, s), kept: [[na, nc, 0], [nb, nd, 0]], scale: s, similarity: true };
  }
  // a reflection: kept = R(rotation) * diag(1, -1) with R's columns (na, nb) and (-nc, -nd)
  if (keepFlip) {
    const rot = Math.atan2(nb, na) * DEG;
    const rotation = Math.abs(rot) < 1e-9 ? 0 : rot;
    return { rotation, flip: [1, -1], bake: scaleMat(s, s), kept: [[na, nc, 0], [nb, nd, 0]], scale: s, similarity: true };
  }
  // shapes bake the flip: kept = R (rotation only), bake = R^-1 * L
  const rot = Math.atan2(nb, na);
  const cos = Math.cos(rot), sin = Math.sin(rot);
  const kept: Mat2x3 = [[cos, -sin, 0], [sin, cos, 0]];
  // R^-1 = R^T
  const bake: Mat2x3 = [[cos * a + sin * b, cos * c + sin * d, 0], [-sin * a + cos * b, -sin * c + cos * d, 0]];
  const rotation = Math.abs(rot * DEG) < 1e-9 ? 0 : rot * DEG;
  return { rotation, flip: [1, 1], bake, kept, scale: s, similarity: true };
}
