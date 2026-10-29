// Figma paints to shape items (sections 10.11 and 10.12). Fills: SOLID to a Fill, linear and radial gradients to a G-Fill
// with Start and End in layer space from gradientHandlePositions times size (an elliptical radial becomes a nested group
// rotated to the major axis and scaled [100, 100 ry / rx] about the centre, holding a copy of the path pre-transformed by the
// inverse, so the rendered geometry is unchanged); angular, diamond and gradients over 16 stops are left for the local raster
// (GRADIENT_RASTERIZED); IMAGE paints become footage layers (images.ts). Paints are listed in AE order: Figma's last paint is
// on top, so it comes first. Strokes: one Stroke or G-Stroke per stroke paint, every one with the node's width, caps, joins,
// miter limit and dashes (Dash n, Gap n, Offset are added by the runtime with addProperty before setValue, measured p12).
import type { BezierPath, GradientFillItem, GradientStops, GradientStrokeItem, ShapeItem, StrokeItem, Vec2 } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { transformPath } from './geometry.ts';
import { clampStop } from './gradient-handles.ts';
import { aeBlend, group, report, rgb, round6, r6v, type ImportCtx } from './import-ctx.ts';
import type { FNode, FPaint } from './types.ts';

const MAX_STOPS = 16;

export interface PaintSet {
  /** fill items in AE order (top first); elliptical radials are self-contained groups */
  fills: ShapeItem[];
  /** paints left for the local raster (angular, diamond, more than 16 stops), with their Figma index */
  rasters: { paint: FPaint; index: number }[];
  /** IMAGE paints with their Figma index */
  images: { paint: FPaint; index: number }[];
  /** true when at least one visible fill is a fully opaque NORMAL solid (the coverInner test of 10.11) */
  opaqueNormal: boolean;
  /** true when some fill needed a self-contained group (the layer's paths must then also be grouped) */
  grouped: boolean;
}

export function visiblePaints(list: FPaint[] | undefined): FPaint[] {
  return (list ?? []).filter((p) => p && p.visible !== false);
}

function paintOpacity(p: FPaint): number {
  return typeof p.opacity === 'number' ? p.opacity : 1;
}

export function stopsOf(p: FPaint): GradientStops {
  const stops = [...(p.gradientStops ?? [])].sort((a, b) => a.position - b.position);
  return {
    color: stops.map((s) => ({ pos: round6(clampStop(s.position)), mid: 0.5, rgb: rgb(s.color) })),
    alpha: stops.map((s) => ({ pos: round6(clampStop(s.position)), mid: 0.5, a: round6(typeof s.color.a === 'number' ? s.color.a : 1) })),
  };
}

export function firstStop(p: FPaint): [number, number, number] {
  const s = [...(p.gradientStops ?? [])].sort((a, b) => a.position - b.position)[0];
  return rgb(s?.color);
}

/** Gradient handle h (normalized node space) to layer space. */
function handle(p: FPaint, k: number, size: { x: number; y: number }, toLayer: (q: Vec2) => Vec2): Vec2 | null {
  const h = p.gradientHandlePositions?.[k];
  if (!h || typeof h.x !== 'number' || typeof h.y !== 'number') return null;
  return toLayer([h.x * size.x, h.y * size.y]);
}

export function needsRaster(p: FPaint): boolean {
  if (p.type === 'GRADIENT_ANGULAR' || p.type === 'GRADIENT_DIAMOND') return true;
  if (p.type.startsWith('GRADIENT_') && (p.gradientStops?.length ?? 0) > MAX_STOPS) return true;
  return false;
}

/**
 * Fill items for the visible fills of a node. `paths` are the layer-space geometry the elliptical-radial groups copy;
 * `toLayer` maps a node-local Figma point to layer space (pixel scale and any baked linear part).
 */
export function buildFills(ctx: ImportCtx, node: FNode, layerId: string, fills: FPaint[], paths: BezierPath[], fillRule: 1 | 2, toLayer: (q: Vec2) => Vec2): PaintSet {
  const out: PaintSet = { fills: [], rasters: [], images: [], opaqueNormal: false, grouped: false };
  const size = node.size ?? { x: 0, y: 0 };
  // Figma index order is bottom first; AE contents are top first
  for (let index = fills.length - 1; index >= 0; index--) {
    const p = fills[index] as FPaint;
    const op = paintOpacity(p);
    const base = { id: `${layerId}#fill${index}`, name: `Fill ${fills.length - index}`, enabled: true } as const;
    const blend = p.blendMode && p.blendMode !== 'NORMAL' && p.blendMode !== 'PASS_THROUGH' ? { blend: aeBlend(p.blendMode, ctx, layerId) } : {};
    if (p.type === 'SOLID') {
      const a = typeof p.color?.a === 'number' ? p.color.a : 1;
      out.fills.push({ ...base, ...blend, kind: 'fill', color: { k: rgb(p.color) }, opacity: { k: round6(a * op * 100) }, fillRule });
      if (a * op >= 1 && (p.blendMode === undefined || p.blendMode === 'NORMAL' || p.blendMode === 'PASS_THROUGH')) out.opaqueNormal = true;
      continue;
    }
    if (p.type === 'IMAGE') {
      out.images.push({ paint: p, index });
      continue;
    }
    if (needsRaster(p)) {
      out.rasters.push({ paint: p, index });
      continue;
    }
    if (p.type === 'GRADIENT_LINEAR' || p.type === 'GRADIENT_RADIAL') {
      const h0 = handle(p, 0, size, toLayer);
      const h1 = handle(p, 1, size, toLayer);
      const h2 = handle(p, 2, size, toLayer);
      if (!h0 || !h1) {
        report(ctx, 'loss', 'GRADIENT_RASTERIZED', `node ${node.id}: gradient without handle positions; its first stop is used as a solid fill`, layerId);
        out.fills.push({ ...base, ...blend, kind: 'fill', color: { k: firstStop(p) }, opacity: { k: round6(op * 100) }, fillRule });
        continue;
      }
      const end = p.type === 'GRADIENT_LINEAR' && h2 ? linearEnd(h0, h1, h2) : h1;
      const item: GradientFillItem = {
        ...base,
        ...blend,
        kind: 'gradientFill',
        type: p.type === 'GRADIENT_LINEAR' ? 'linear' : 'radial',
        start: { k: r6v(h0) },
        end: { k: r6v(end) },
        stops: stopsOf(p),
        opacity: { k: round6(op * 100) },
        fillRule,
      };
      if (p.type === 'GRADIENT_RADIAL' && h2) {
        // the gradient ellipse is the image of the unit circle under M = [h1 - h0, h2 - h0]; once normalized handles are
        // scaled by a non-square node (or a rotation), the two handles are conjugate, not perpendicular, so the principal
        // axes come from the SVD M = R(theta) diag(rx, ry) V^T (V does not change a radial gradient's values)
        const e = radialAxes([h1[0] - h0[0], h1[1] - h0[1]], [h2[0] - h0[0], h2[1] - h0[1]]);
        const { rx, ry, theta } = e;
        if (rx > 1e-9 && Math.abs(rx - ry) > 1e-3 * Math.max(rx, ry)) {
          out.fills.push(ellipticalGroup(layerId, index, item, h0, [h0[0] + rx * Math.cos(theta), h0[1] + rx * Math.sin(theta)], rx, ry, paths));
          out.grouped = true;
          continue;
        }
      }
      out.fills.push(item);
      continue;
    }
    report(ctx, 'loss', 'PAINT_UNSUPPORTED', `node ${node.id} "${node.name}": ${p.type} paint is not represented`, layerId, { type: p.type });
  }
  return out;
}

/**
 * The End point of an AE linear gradient that reproduces Figma's isolines. Figma's isolines run along the width handle
 * (h2 - h0) in layer space, which is not perpendicular to h1 - h0 once the normalized handles are scaled by a non-square
 * node size (or a baked linear part); AE's isolines are always perpendicular to End - Start. End is therefore the foot of
 * h1 on the line through h0 perpendicular to the isolines: the value 1 isoline still passes through h1 and every other
 * isoline keeps its Figma position. A degenerate width handle keeps h1.
 */
export function linearEnd(h0: Vec2, h1: Vec2, h2: Vec2): Vec2 {
  const ux = h2[0] - h0[0];
  const uy = h2[1] - h0[1];
  const len = Math.hypot(ux, uy);
  if (len < 1e-9) return h1;
  // unit normal to the isolines
  const nx = -uy / len;
  const ny = ux / len;
  const d = (h1[0] - h0[0]) * nx + (h1[1] - h0[1]) * ny;
  if (Math.abs(d) < 1e-9) return h1;
  return [h0[0] + d * nx, h0[1] + d * ny];
}

/** Principal axes of the ellipse spanned by conjugate semi-axes u and v: rx >= ry, theta the direction of rx (radians). */
export function radialAxes(u: Vec2, v: Vec2): { rx: number; ry: number; theta: number } {
  // M = [[u0, v0], [u1, v1]]; closed-form 2x2 SVD
  const a = u[0];
  const b = v[0];
  const c = u[1];
  const d = v[1];
  const E = (a + d) / 2;
  const F = (a - d) / 2;
  const G = (c + b) / 2;
  const H = (c - b) / 2;
  const Q = Math.hypot(E, H);
  const R = Math.hypot(F, G);
  const a1 = Math.atan2(G, F);
  const a2 = Math.atan2(H, E);
  return { rx: Q + R, ry: Math.abs(Q - R), theta: (a2 + a1) / 2 };
}

/** The nested group of 10.12 for an elliptical radial gradient. */
function ellipticalGroup(layerId: string, index: number, item: GradientFillItem, c: Vec2, r1: Vec2, rx: number, ry: number, paths: BezierPath[]): ShapeItem {
  const theta = Math.atan2(r1[1] - c[1], r1[0] - c[0]);
  const sy = ry / rx;
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  // G = T(c) R(theta) S(1, sy) T(-c); the path copy is pre-transformed by G^-1 = T(c) S(1, 1/sy) R(-theta) T(-c)
  const inv: Mat2x3 = (() => {
    const a = cos;
    const b = sin;
    const c2 = -sin / sy;
    const d = cos / sy;
    // R(-theta) = [[cos, sin], [-sin, cos]]; S(1, 1/sy) scales the second row
    const m00 = a;
    const m01 = b;
    const m10 = c2;
    const m11 = d;
    return [
      [m00, m01, c[0] - (m00 * c[0] + m01 * c[1])],
      [m10, m11, c[1] - (m10 * c[0] + m11 * c[1])],
    ];
  })();
  const copies: ShapeItem[] = paths.map((p, k) => ({ kind: 'path', id: `${layerId}#fill${index}path${k}`, name: `Path ${k + 1}`, enabled: true, path: { k: transformPath(p, inv) }, direction: 1 }));
  const g = group(`${layerId}#fill${index}group`, `Fill ${index + 1} ellipse`, [...copies, { ...item, start: { k: r6v(c) }, end: { k: r6v([c[0] + rx, c[1]]) } }]);
  g.transform.anchor = { k: r6v(c) };
  g.transform.position = { k: r6v(c) };
  g.transform.rotation = { k: round6((theta * 180) / Math.PI) };
  g.transform.scale = { k: [100, round6(100 * sy)] };
  return g;
}

export interface StrokeStyle {
  width: number; // layer px, already multiplied for construction (a)
  cap: 1 | 2 | 3;
  join: 1 | 2 | 3;
  miterLimit: number;
  dashes?: { dash: number; gap: number }[];
}

const CAP: Record<string, 1 | 2 | 3> = { NONE: 1, ROUND: 2, SQUARE: 3 };
const JOIN: Record<string, 1 | 2 | 3> = { MITER: 1, ROUND: 2, BEVEL: 3 };

/** Caps AE cannot draw (arrows and the other line-end shapes): such strokes bake strokeGeometry (STROKE_BAKED). */
export function unsupportedCap(node: FNode): boolean {
  return typeof node.strokeCap === 'string' && !(node.strokeCap in CAP);
}

export function strokeStyle(node: FNode, s: number, factor: number): StrokeStyle {
  const angle = typeof node.strokeMiterAngle === 'number' && node.strokeMiterAngle > 0 ? node.strokeMiterAngle : 28.96;
  const style: StrokeStyle = {
    width: round6((node.strokeWeight ?? 1) * s * factor),
    cap: CAP[node.strokeCap ?? 'NONE'] ?? 1,
    join: JOIN[node.strokeJoin ?? 'MITER'] ?? 1,
    miterLimit: round6(Math.min(100, 1 / Math.sin(((angle / 2) * Math.PI) / 180))),
  };
  const d = node.strokeDashes;
  if (Array.isArray(d) && d.length > 0 && d.some((x) => x > 0)) {
    const list = d.length % 2 === 1 ? [...d, ...d] : d;
    style.dashes = [];
    for (let k = 0; k + 1 < list.length; k += 2) style.dashes.push({ dash: round6((list[k] as number) * s), gap: round6((list[k + 1] as number) * s) });
  }
  return style;
}

/** Stroke items for the visible strokes of a node, AE order (top first). */
export function buildStrokes(ctx: ImportCtx, node: FNode, layerId: string, strokes: FPaint[], style: StrokeStyle, toLayer: (q: Vec2) => Vec2): ShapeItem[] {
  const out: ShapeItem[] = [];
  const size = node.size ?? { x: 0, y: 0 };
  for (let index = strokes.length - 1; index >= 0; index--) {
    const p = strokes[index] as FPaint;
    const op = paintOpacity(p);
    const common = {
      id: `${layerId}#stroke${index}`,
      name: `Stroke ${strokes.length - index}`,
      enabled: true,
      opacity: { k: round6(op * 100) },
      width: { k: style.width },
      cap: style.cap,
      join: style.join,
      miterLimit: style.miterLimit,
    } as const;
    const blend = p.blendMode && p.blendMode !== 'NORMAL' && p.blendMode !== 'PASS_THROUGH' ? { blend: aeBlend(p.blendMode, ctx, layerId) } : {};
    // Figma fits the dash pattern to each segment between corners (the UI Card's dashed tile: dashes of 6 / 4 drawn as
    // 5.6 / 3.73 on a 28 px edge, with half dashes centred on every corner). AE repeats one pattern along the whole path, so
    // the closest stand-in starts with a half dash at the path's first vertex (Offset = dash / 2), which is exact on the
    // first segment and drifts after it (STROKE_DASH_APPROX).
    const dashes = style.dashes
      ? { dashes: style.dashes.map((d) => ({ dash: { k: d.dash }, gap: { k: d.gap } })), dashOffset: { k: round6((style.dashes[0]?.dash ?? 0) / 2) } }
      : {};
    if (style.dashes && index === strokes.length - 1) {
      report(ctx, 'loss', 'STROKE_DASH_APPROX', `node ${node.id} "${node.name}": Figma fits the dash pattern to each segment between corners; AE repeats it uniformly from the first vertex (half a dash at the start), so dashes drift along later segments`, layerId);
    }
    if (p.type === 'SOLID') {
      const a = typeof p.color?.a === 'number' ? p.color.a : 1;
      const it: StrokeItem = { ...common, ...blend, ...dashes, kind: 'stroke', color: { k: rgb(p.color) }, opacity: { k: round6(a * op * 100) } };
      out.push(it);
      continue;
    }
    if ((p.type === 'GRADIENT_LINEAR' || p.type === 'GRADIENT_RADIAL') && !needsRaster(p)) {
      const h0 = handle(p, 0, size, toLayer);
      const h1 = handle(p, 1, size, toLayer);
      if (h0 && h1) {
        const h2 = handle(p, 2, size, toLayer);
        const end = p.type === 'GRADIENT_LINEAR' && h2 ? linearEnd(h0, h1, h2) : h1;
        const it: GradientStrokeItem = { ...common, ...blend, ...dashes, kind: 'gradientStroke', type: p.type === 'GRADIENT_LINEAR' ? 'linear' : 'radial', start: { k: r6v(h0) }, end: { k: r6v(end) }, stops: stopsOf(p) };
        out.push(it);
        if (p.type === 'GRADIENT_RADIAL' && h2 && Math.abs(Math.hypot(h2[0] - h0[0], h2[1] - h0[1]) - Math.hypot(h1[0] - h0[0], h1[1] - h0[1])) > 1e-3) {
          report(ctx, 'loss', 'GRADIENT_RASTERIZED', `node ${node.id}: an elliptical radial stroke gradient is drawn circular`, layerId);
        }
        continue;
      }
    }
    if (p.type.startsWith('GRADIENT_')) {
      report(ctx, 'loss', 'GRADIENT_RASTERIZED', `node ${node.id} "${node.name}": ${p.type} stroke is drawn with its first stop (strokes are not rasterized)`, layerId, { type: p.type });
      out.push({ ...common, ...blend, ...dashes, kind: 'stroke', color: { k: firstStop(p) } });
      continue;
    }
    report(ctx, 'loss', 'PAINT_UNSUPPORTED', `node ${node.id} "${node.name}": ${p.type} stroke paint is not represented`, layerId, { type: p.type });
  }
  return out;
}
