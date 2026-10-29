// The transform chain of a FigmaScene and the AABB cross-check (sections 3.5 and 9.2, research followup-5).
//
// 'parent' (REST as received, and MCP dumps after normalize): relativeTransform is relative to the direct parent, GROUP and
// BOOLEAN_OPERATION included; multiplying every ancestor's matrix reconstructs absoluteBoundingBox for 493 of 493 nodes of the
// eight public REST fixtures within 0.0016 px. 'container' (the Plugin API's documented rule, the one retry importFigma owns on
// the REST path): relativeTransform is relative to the nearest ancestor that is not a GROUP or BOOLEAN_OPERATION.
//
// absoluteBoundingBox is the axis-aligned box of (0, 0)-(size.x, size.y) under the absolute matrix, for every node type.
import type { ReportItem } from '../ir/types.ts';
import { apply, invert, multiply } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { item } from './errors.ts';
import type { Box, FNode } from './types.ts';

export const AABB_WARN_PX = 0.05;
export const AABB_ERROR_PX = 0.5;

const SKIPPED_BY_CONTAINER_RULE = new Set(['GROUP', 'BOOLEAN_OPERATION']);
const IDENTITY: Mat2x3 = [[1, 0, 0], [0, 1, 0]];

export interface ChainEntry {
  node: FNode;
  parentId: string | null;
  /** absolute (page) matrix of the node's local space, Figma px */
  abs: Mat2x3;
  /** the node's matrix relative to its direct parent's local space (what the importer decomposes) */
  rel: Mat2x3;
}

export type Chain = Map<string, ChainEntry>;

function isMat(m: unknown): m is Mat2x3 {
  return Array.isArray(m) && m.length === 2 && m.every((r) => Array.isArray(r) && r.length === 3 && r.every((v) => typeof v === 'number' && Number.isFinite(v)));
}

/** The AABB of the node's size rectangle under m. */
export function boxOf(m: Mat2x3, w: number, h: number): Box {
  const pts = [apply(m, [0, 0]), apply(m, [w, 0]), apply(m, [0, h]), apply(m, [w, h])];
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  return { x: x0, y: y0, width: Math.max(...xs) - x0, height: Math.max(...ys) - y0 };
}

/**
 * Anchor a root's matrix in page space: its relativeTransform is relative to a parent outside the payload (the CANVAS for a
 * top-level frame, identity), so the linear part is kept and the translation is set so that the AABB of its size lands on
 * its absoluteBoundingBox. A root without a box keeps its relativeTransform as is.
 */
function rootMatrix(node: FNode): Mat2x3 {
  const rt = isMat(node.relativeTransform) ? node.relativeTransform : isMat(node.absoluteTransform) ? node.absoluteTransform : IDENTITY;
  if (isMat(node.absoluteTransform)) return node.absoluteTransform;
  const bb = node.absoluteBoundingBox;
  const size = node.size;
  if (!bb || !size) return rt;
  const lin: Mat2x3 = [[rt[0][0], rt[0][1], 0], [rt[1][0], rt[1][1], 0]];
  const b = boxOf(lin, size.x, size.y);
  return [[rt[0][0], rt[0][1], bb.x - b.x], [rt[1][0], rt[1][1], bb.y - b.y]];
}

/** Every node's absolute and parent-relative matrix under the scene's chaining rule. */
export function chainScene(roots: FNode[], space: 'parent' | 'container'): Chain {
  const chain: Chain = new Map();
  type Frame = { node: FNode; parent: ChainEntry | null; container: ChainEntry | null };
  const stack: Frame[] = roots.map((node) => ({ node, parent: null, container: null })).reverse();
  while (stack.length > 0) {
    const { node, parent, container } = stack.pop() as Frame;
    let abs: Mat2x3;
    let rel: Mat2x3;
    const rt = isMat(node.relativeTransform) ? node.relativeTransform : null;
    if (parent === null) {
      abs = rootMatrix(node);
      rel = abs;
    } else if (rt === null) {
      // DOCUMENT and CANVAS carry no matrix: their children live in page space
      abs = parent.abs;
      rel = IDENTITY;
    } else if (space === 'parent') {
      abs = multiply(parent.abs, rt);
      rel = rt;
    } else {
      const base = container ?? parent;
      abs = multiply(base.abs, rt);
      rel = multiply(invert(parent.abs), abs);
    }
    const entry: ChainEntry = { node, parentId: parent ? parent.node.id : null, abs, rel };
    chain.set(node.id, entry);
    const nextContainer = SKIPPED_BY_CONTAINER_RULE.has(node.type) ? container : entry;
    const kids = node.children ?? [];
    for (let i = kids.length - 1; i >= 0; i--) stack.push({ node: kids[i] as FNode, parent: entry, container: nextContainer });
  }
  return chain;
}

export interface AabbResult {
  items: ReportItem[];
  checked: number;
  warns: number;
  errors: number;
  maxDelta: number;
  /** node id -> delta in px for every checked node */
  delta: Map<string, number>;
}

/** Compare every node's chained box with absoluteBoundingBox: warn above 0.05 px, error above 0.5 px, info when unchecked. */
export function checkAabb(chain: Chain, stage = 'import'): AabbResult {
  const out: AabbResult = { items: [], checked: 0, warns: 0, errors: 0, maxDelta: 0, delta: new Map() };
  for (const [id, e] of chain) {
    const node = e.node;
    if (node.type === 'DOCUMENT' || node.type === 'CANVAS') continue;
    if (!node.size) continue;
    const bb = node.absoluteBoundingBox;
    if (bb === null || bb === undefined) {
      out.items.push(item('info', 'AABB_UNCHECKED', `node ${id} "${node.name}": absoluteBoundingBox is null`, `fig:${id}`, undefined, stage));
      continue;
    }
    const b = boxOf(e.abs, node.size.x, node.size.y);
    const d = Math.max(Math.abs(b.x - bb.x), Math.abs(b.y - bb.y), Math.abs(b.x + b.width - (bb.x + bb.width)), Math.abs(b.y + b.height - (bb.y + bb.height)));
    out.checked++;
    out.delta.set(id, d);
    if (d > out.maxDelta) out.maxDelta = d;
    if (d > AABB_WARN_PX) {
      const level = d > AABB_ERROR_PX ? 'error' : 'warn';
      if (level === 'error') out.errors++;
      else out.warns++;
      out.items.push(
        item(level, 'AABB_MISMATCH', `node ${id} "${node.name}": chained box differs from absoluteBoundingBox by ${d.toFixed(3)} px`, `fig:${id}`, { expected: bb, actual: b, delta: d }, stage),
      );
    }
  }
  return out;
}
