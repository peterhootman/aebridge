// Node geometry in layer space (section 10.6): paths node-local from fillGeometry, the anchor at [w/2, h/2] and the origin at
// the node's top-left, so Figma geometry needs no vertex math beyond the pixel scale (and a baked linear part when the node's
// matrix holds skew, SKEW_BAKED). RECTANGLE becomes a parametric Rect only with four equal radii and no corner smoothing; any
// other rectangle keeps Figma's fillGeometry (it holds the clamped squircle) as a path with a squircle block and is checked
// against shared.squirclePath (SQUIRCLE_BAKED, SQUIRCLE_MISMATCH, SQUIRCLE_RULE_UNVERIFIED). ELLIPSE becomes a parametric
// Ellipse only with a full sweep and no inner radius (ARC_BAKED otherwise); REGULAR_POLYGON and STAR are baked (POLYSTAR_BAKED,
// conservative mode: no P13 result on any target yet). VECTOR geometry is the fillGeometry subpaths plus, on the MCP path, the
// stroke-only vectorPaths subpaths whose vertices fillGeometry does not already hold (the VECTOR reconciliation of section 4).
import type { BezierPath, PathItem, ShapeItem, Vec2 } from '../ir/types.ts';
import { dedupe, squirclePath } from '../shared/squircle.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { cleanPath, ellipsePath, parsePath, rectPath, sameVertexSet, transformPath, vertexDistance } from './geometry.ts';
import { cornerRadii, report, round6, type ImportCtx } from './import-ctx.ts';
import type { FGeometry, FNode } from './types.ts';

export interface NodeGeometry {
  /** geometry items (path, rect, ellipse) in layer space, AE order */
  items: ShapeItem[];
  /** the closed fill region as paths in layer space (stroke masks, rasters, gradient groups); empty for open geometry */
  paths: BezierPath[];
  /** every path the stroke follows, open ones included */
  strokePaths: BezierPath[];
  /** true when the fill region is non-empty and every fill subpath is closed (construction (a) applies) */
  closed: boolean;
  fillRule: 1 | 2;
  /** 'strokeGeometry' when nothing else existed and the outline was baked as a filled path (STROKE_BAKED) */
  baked?: 'strokeGeometry';
  /** no geometry at all */
  empty: boolean;
}

function parseAll(ctx: ImportCtx, node: FNode, list: FGeometry[] | undefined, layerId: string, label: string): { paths: BezierPath[]; rule: 1 | 2 } {
  const paths: BezierPath[] = [];
  let rule: 1 | 2 = 1;
  let dropped = 0;
  (list ?? []).forEach((g, k) => {
    if (typeof g.path !== 'string') return;
    try {
      const subs = parsePath(g.path);
      if (k === 0 && g.windingRule === 'EVENODD') rule = 2;
      paths.push(...subs);
    } catch {
      dropped++;
    }
  });
  if (dropped > 0) report(ctx, 'loss', 'GEOMETRY_UNPARSABLE', `node ${node.id} "${node.name}": ${dropped} ${label} entr${dropped === 1 ? 'y' : 'ies'} could not be parsed and were dropped`, layerId);
  return { paths, rule };
}

function pathItems(layerId: string, paths: BezierPath[], prefix = 'path'): PathItem[] {
  return paths.map((p, k) => ({ kind: 'path', id: `${layerId}#${prefix}${k}`, name: `Path ${k + 1}`, enabled: true, path: { k: p }, direction: 1 }));
}

function toLayerPaths(paths: BezierPath[], G: Mat2x3): BezierPath[] {
  return paths.map((p) => cleanPath(transformPath(p, G)));
}

function isIdentityLinear(L: Mat2x3): boolean {
  return Math.abs(L[0][0] - 1) < 1e-9 && Math.abs(L[1][1] - 1) < 1e-9 && Math.abs(L[0][1]) < 1e-9 && Math.abs(L[1][0]) < 1e-9;
}

/**
 * The geometry of a node in layer space. G maps node-local Figma px to layer space (the pixel scale times any baked linear
 * part); `L` is that baked linear part alone (identity in the common case), which decides whether parametric items are allowed.
 */
export function nodeGeometry(ctx: ImportCtx, node: FNode, layerId: string, G: Mat2x3, L: Mat2x3, opts: { forFrame?: boolean } = {}): NodeGeometry {
  const s = ctx.s;
  const w = node.size?.x ?? 0;
  const h = node.size?.y ?? 0;
  const fill = parseAll(ctx, node, node.fillGeometry, layerId, 'fillGeometry');
  // A dashed stroke starts its pattern at the path's first vertex. Figma's dash phase starts at the first vertex of its own
  // fillGeometry (the left edge at y = r for a rectangle, the right-hand point for an ellipse, checked on the UI Card's
  // dashed tile against strokeGeometry), while AE's parametric Rect and Ellipse start at other points, so a dashed node keeps
  // Figma's geometry as a path.
  const dashed = Array.isArray(node.strokeDashes) && node.strokeDashes.length > 0 && (node.strokes ?? []).some((p) => p.visible !== false);
  const parametric = isIdentityLinear(L) && !(dashed && fill.paths.length > 0);
  const out: NodeGeometry = { items: [], paths: [], strokePaths: [], closed: false, fillRule: fill.rule, empty: false };
  const type = opts.forFrame ? 'RECTANGLE' : node.type;
  const finish = (paths: BezierPath[], items?: ShapeItem[]): NodeGeometry => {
    const lp = toLayerPaths(paths, G);
    out.paths = lp.filter((p) => p.closed);
    out.strokePaths = lp;
    out.items = items ?? pathItems(layerId, lp);
    out.closed = lp.length > 0 && lp.every((p) => p.closed);
    out.empty = lp.length === 0 && (items === undefined || items.length === 0);
    return out;
  };

  if (type === 'RECTANGLE' || type === 'FRAME' || type === 'COMPONENT' || type === 'INSTANCE' || type === 'COMPONENT_SET' || type === 'SECTION') {
    const radii = cornerRadii(node) ?? [0, 0, 0, 0];
    const smoothing = typeof node.cornerSmoothing === 'number' ? Math.round(node.cornerSmoothing * 1e4) / 1e4 : 0;
    const equal = radii.every((r) => Math.abs(r - radii[0]) < 1e-9);
    const regionFigma = fill.paths.length > 0 ? fill.paths : [dedupe(squirclePath(w, h, radii, smoothing)) as BezierPath].map((p) => ({ closed: true, v: p.v, i: p.i, o: p.o }));
    if (parametric && equal && smoothing === 0) {
      const r = radii[0];
      const item: ShapeItem = {
        kind: 'rect',
        id: `${layerId}#rect`,
        name: 'Rectangle Path 1',
        enabled: true,
        size: { k: [round6(w * s), round6(h * s)] },
        position: { k: [round6((w * s) / 2), round6((h * s) / 2)] },
        roundness: { k: round6(r * s) },
        direction: 1,
        cornerRadii: [round6(r * s), round6(r * s), round6(r * s), round6(r * s)],
      };
      const region = radii[0] === 0 ? [rectPath(0, 0, w, h)] : regionFigma;
      const geo = finish(region, [item]);
      geo.closed = true;
      return geo;
    }
    // a dashed rectangle with equal radii and no smoothing: Figma's fillGeometry as a plain path (dash phase, see above)
    if (equal && smoothing === 0) {
      const geo = finish(regionFigma);
      geo.closed = true;
      return geo;
    }
    // per-corner radii or smoothing: Figma's fillGeometry (or the port when the response carries none), with a squircle block
    const paths = regionFigma;
    const geo = finish(paths);
    if (geo.items.length === 1 && geo.items[0]?.kind === 'path') {
      (geo.items[0] as PathItem).squircle = { size: [round6(w * s), round6(h * s)], cornerRadii: radii.map((r) => round6(r * s)) as [number, number, number, number], smoothing };
    }
    if (radii.some((r) => r > 0)) {
      report(ctx, 'info', 'SQUIRCLE_BAKED', `node ${node.id} "${node.name}": ${smoothing > 0 ? `corner smoothing ${smoothing}` : 'unequal corner radii'} baked from fillGeometry as a path with a squircle block`, layerId, { radii, smoothing });
      if (!equal && smoothing > 0) report(ctx, 'info', 'SQUIRCLE_RULE_UNVERIFIED', `node ${node.id}: unequal radii with smoothing; the per-corner budget rule is unverified until probe F-SQ1`, layerId);
      if (fill.paths.length > 0) {
        const port = dedupe(squirclePath(w, h, radii, smoothing));
        const d = vertexDistance(fill.paths.flatMap((p) => p.v), port.v as Vec2[]);
        if (d > 1e-3) report(ctx, 'warn', 'SQUIRCLE_MISMATCH', `node ${node.id} "${node.name}": shared.squirclePath differs from fillGeometry by ${d.toFixed(4)} px`, layerId, { maxVertexDistance: d });
      }
    }
    return geo;
  }

  if (type === 'ELLIPSE') {
    const arc = node.arcData;
    const full = !arc || (Math.abs(arc.innerRadius) < 1e-9 && Math.abs(Math.abs(arc.endingAngle - arc.startingAngle) - 2 * Math.PI) < 1e-6);
    if (full && parametric) {
      const item: ShapeItem = { kind: 'ellipse', id: `${layerId}#ellipse`, name: 'Ellipse Path 1', enabled: true, size: { k: [round6(w * s), round6(h * s)] }, position: { k: [round6((w * s) / 2), round6((h * s) / 2)] }, direction: 1 };
      const geo = finish(fill.paths.length > 0 ? fill.paths : [ellipsePath(w, h)], [item]);
      geo.closed = true;
      return geo;
    }
    if (!full) report(ctx, 'info', 'ARC_BAKED', `node ${node.id} "${node.name}": arc or ring baked from fillGeometry`, layerId, { arcData: arc });
    return finish(fill.paths.length > 0 ? fill.paths : [ellipsePath(w, h)]);
  }

  if (type === 'REGULAR_POLYGON' || type === 'STAR') {
    report(ctx, 'info', 'POLYSTAR_BAKED', `node ${node.id} "${node.name}": ${type} baked from fillGeometry (no P13 orientation result on any target)`, layerId);
    if (fill.paths.length === 0) return missingGeometry(ctx, node, layerId, w, h, G, out);
    return finish(fill.paths);
  }

  if (type === 'LINE') {
    // A LINE is the segment (0, 0)-(w, 0) in its own space, but Figma draws its stroke on the -y side whatever strokeAlign
    // says (strokeGeometry spans y in [-weight, 0] and absoluteRenderBounds sits above the node box, seen on every LINE of
    // the REST fixtures and the UI Card dump), and ROUND or SQUARE caps lie inside the length (the geometry spans x in
    // [0, w]). The AE stroke is centred on its path, so the path is the centreline of Figma's stroke outline: y at the
    // middle of strokeGeometry (else -weight / 2), x inset by half the weight for ROUND and SQUARE caps. The anchor and the
    // node box stay those of the Figma node.
    const sw = node.strokeWeight ?? 0;
    const capInset = node.strokeCap === 'ROUND' || node.strokeCap === 'SQUARE' ? sw / 2 : 0;
    let x0 = capInset;
    let x1 = w - capInset;
    let yc = -sw / 2;
    const outline = node.strokeGeometry && node.strokeGeometry.length > 0 ? parseAll(ctx, node, node.strokeGeometry, layerId, 'strokeGeometry').paths : [];
    const pts = outline.flatMap((p) => p.v);
    if (pts.length > 0) {
      const xs = pts.map((q) => q[0]);
      const ys = pts.map((q) => q[1]);
      yc = (Math.min(...ys) + Math.max(...ys)) / 2;
      x0 = Math.min(...xs) + capInset;
      x1 = Math.max(...xs) - capInset;
    }
    if (x1 < x0) x0 = x1 = (x0 + x1) / 2;
    const seg: BezierPath = { closed: false, v: [[x0, yc], [x1, yc]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] };
    const lp = toLayerPaths([seg], G);
    out.strokePaths = lp;
    out.items = pathItems(layerId, lp);
    out.closed = false;
    return out;
  }

  // VECTOR, BOOLEAN_OPERATION (resolved geometry), TEXT_PATH and unknown shapes with geometry
  let paths = fill.paths;
  const vp = parseAll(ctx, node, node.aebVectorPaths, layerId, 'vectorPaths');
  const strokeOnly = vp.paths.filter((p) => !p.closed);
  if (strokeOnly.length > 0 && !sameVertexSet(strokeOnly, paths)) paths = [...paths, ...strokeOnly];
  if (paths.length === 0 && vp.paths.length > 0) paths = vp.paths;
  if (paths.length === 0) {
    const sg = parseAll(ctx, node, node.strokeGeometry, layerId, 'strokeGeometry');
    if (sg.paths.length > 0 && visibleStroke(node)) {
      const geo = finish(sg.paths);
      geo.baked = 'strokeGeometry';
      geo.fillRule = sg.rule;
      return geo;
    }
    return missingGeometry(ctx, node, layerId, w, h, G, out);
  }
  const geo = finish(paths);
  geo.closed = paths.length > 0 && paths.every((p) => p.closed) && fill.paths.length > 0;
  geo.paths = toLayerPaths(fill.paths, G).filter((p) => p.closed);
  return geo;
}

function visibleStroke(node: FNode): boolean {
  return (node.strokes ?? []).some((p) => p.visible !== false) && (node.strokeWeight ?? 0) > 0;
}

function missingGeometry(ctx: ImportCtx, node: FNode, layerId: string, w: number, h: number, G: Mat2x3, out: NodeGeometry): NodeGeometry {
  if (node.aebGeometryError) {
    report(ctx, 'loss', 'FIGMA_PLATFORM_ERROR', `node ${node.id} "${node.name}": the extractor could not read its geometry (${node.aebGeometryError}); dump that top-level child on its own`, layerId);
  } else if (w > 0 || h > 0) {
    report(ctx, 'loss', 'GEOMETRY_MISSING', `node ${node.id} "${node.name}" (${node.type}) carries no fillGeometry; its bounding box stands in (fetch with geometry=paths or use the MCP dump)`, layerId);
  }
  if (w <= 0 && h <= 0) {
    out.empty = true;
    return out;
  }
  const lp = toLayerPaths([rectPath(0, 0, w, h)], G);
  out.paths = lp;
  out.strokePaths = lp;
  out.items = pathItems(layerId, lp);
  out.closed = true;
  return out;
}
