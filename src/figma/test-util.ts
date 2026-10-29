// Helpers for the figma module's tests: synthetic REST node trees, injected dependencies, and the comp-space matrix of an IR
// layer (the parent chain of static transforms) to compare placements with Figma's absolute matrices.
import { fileURLToPath } from 'node:url';
import type { AeirProject, FigmaScene, Layer, Vec2 } from '../ir/types.ts';
import { apply, fromTransform, multiply } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { boxOf } from './aabb.ts';
import type { FigmaDeps, FNode, FPaint } from './types.ts';

export const FIXTURES = fileURLToPath(new URL('../../test/fixtures/figma/rest/', import.meta.url));
export const REST_FIXTURES = [
  'fluid_canvas.json',
  'flutter_example_response.json',
  'unespgo.json',
  'vlc_childrentoggle.json',
  'vlc_nestedvectors.json',
  'vlc_nesting2.json',
  'waha3_nodes.json',
  'zashari_home.json',
];

let n = 100;
export function nid(): string {
  return `9:${n++}`;
}

export function solid(r: number, g: number, b: number, a = 1): FPaint {
  return { type: 'SOLID', blendMode: 'NORMAL', color: { r, g, b, a } };
}

/** A REST-shaped node; absoluteBoundingBox is filled by finishScene from the chained matrix. */
export function node(type: string, name: string, w: number, h: number, rt: Mat2x3, extra: Partial<FNode> = {}): FNode {
  return { id: nid(), name, type, visible: true, blendMode: 'PASS_THROUGH', relativeTransform: rt, size: { x: w, y: h }, fills: [], strokes: [], strokeWeight: 1, strokeAlign: 'INSIDE', effects: [], ...extra };
}

export function rot(deg: number, tx = 0, ty = 0, flipX = false, flipY = false): Mat2x3 {
  // Figma: positive rotation is counter-clockwise on screen: [[cos, sin], [-sin, cos]]
  const r = (deg * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const fx = flipX ? -1 : 1;
  const fy = flipY ? -1 : 1;
  // R * F: flip first, then rotate
  return [
    [c * fx, s * fy, tx],
    [-s * fx, c * fy, ty],
  ];
}

/** Figma's absolute matrix of every node finishScene saw, by node id. */
export const ABS = new Map<string, Mat2x3>();

/** Fills absoluteBoundingBox on every node from the direct-parent chain (the REST convention) and returns the scene. */
export function finishScene(root: FNode, rootAbs: Mat2x3 = [[1, 0, 0], [0, 1, 0]]): FigmaScene {
  const walk = (nd: FNode, parentAbs: Mat2x3 | null): void => {
    const abs = parentAbs === null ? rootAbs : multiply(parentAbs, nd.relativeTransform as Mat2x3);
    if (parentAbs === null) nd.relativeTransform = rootAbs;
    if (nd.size) nd.absoluteBoundingBox = boxOf(abs, nd.size.x, nd.size.y);
    ABS.set(nd.id, abs);
    for (const c of nd.children ?? []) walk(c, abs);
  };
  walk(root, null);
  return { aebScene: 1, fileKey: 'TESTFILE0001', version: '1', access: 'rest', transformSpace: 'parent', nodes: [root] as unknown as FigmaScene['nodes'], images: {} };
}

/** Deterministic dependencies: no plan (unless given), fonts that never resolve, no raster. */
export function stubDeps(extra: Partial<FigmaDeps> = {}): FigmaDeps {
  return { missing: [], ...extra };
}

/** The real plan module when it loads, else null (tests that need it skip). */
export async function realPlan(): Promise<Pick<FigmaDeps, 'planIsolation' | 'applyPlan'> | null> {
  // src/plan is part of Phase 1: a planner that fails to load is a failure, never a quiet skip of the tests that use it
  const m = (await import(new URL('../plan/index.ts', import.meta.url).href)) as Record<string, unknown>;
  if (typeof m['planIsolation'] === 'function' && typeof m['applyPlan'] === 'function') {
    return { planIsolation: m['planIsolation'] as FigmaDeps['planIsolation'], applyPlan: m['applyPlan'] as FigmaDeps['applyPlan'] } as Pick<FigmaDeps, 'planIsolation' | 'applyPlan'>;
  }
  throw new Error('src/plan/index.ts does not export planIsolation and applyPlan');
}

function staticK<T>(a: unknown): T {
  return (a as { k: T }).k;
}

/** A layer's local-to-comp matrix through its static parent chain (text layers pivot at [0, 0] by convention). */
export function compMatrix(doc: AeirProject, compId: string, layer: Layer): Mat2x3 {
  const comp = doc.comps.find((c) => c.id === compId);
  if (!comp) throw new Error(`no comp ${compId}`);
  const local = (l: Layer): Mat2x3 => {
    const t = l.transform;
    const anchor = l.kind === 'text' ? ([0, 0] as Vec2) : staticK<Vec2>(t.anchor);
    const position = 'separated' in t.position ? ([staticK<number>(t.position.x), staticK<number>(t.position.y)] as Vec2) : staticK<Vec2>(t.position);
    return fromTransform({ anchor, position, scale: staticK<Vec2>(t.scale), rotation: staticK<number>(t.rotation) });
  };
  let m = local(layer);
  let p = layer.parent;
  const seen = new Set<string>();
  while (p !== undefined && !seen.has(p)) {
    seen.add(p);
    const parent = comp.layers.find((l) => l.id === p);
    if (!parent) break;
    m = multiply(local(parent), m);
    p = parent.parent;
  }
  return m;
}

export function maxDist(a: Vec2[], b: Vec2[]): number {
  let d = 0;
  a.forEach((p, i) => {
    const q = b[i] as Vec2;
    d = Math.max(d, Math.hypot(p[0] - q[0], p[1] - q[1]));
  });
  return d;
}

export { apply };
