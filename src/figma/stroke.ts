// Mask sets synthesized from compound fill geometry (rule 10.11), with the vertex lists of the paths themselves (a shape layer's
// masks live in the shape's own space, measured p12): the INSIDE set (EVENODD subpaths alternate ADD and SUBTRACT by
// containment depth, NONZERO subpaths whose winding opposes their container are SUBTRACT, null when containment is ambiguous)
// and the OUTSIDE complement (outermost ADD inverted, holes ADD, deeper nesting alternating). The importer uses the INSIDE set to
// clip a background-blur helper to its node; the stroke constructions themselves are the planner's (src/plan, 10.11).
import type { BezierPath, Mask } from '../ir/types.ts';
import { containment } from './geometry.ts';

function maskFrom(layerId: string, k: number, name: string, path: BezierPath, mode: Mask['mode'], inverted: boolean): Mask {
  return { id: `${layerId}#mask${k}`, name, mode, inverted, path: { k: path }, opacity: { k: 100 }, feather: { k: [0, 0] }, expansion: { k: 0 }, derivedFrom: 'fillGeometry' };
}

/** The INSIDE mask set (outer ADD, holes SUBTRACT, by depth), or null when containment is ambiguous. */
export function insideMasks(layerId: string, paths: BezierPath[], fillRule: 1 | 2, prefix: string): Mask[] | null {
  if (paths.length === 0) return null;
  const c = containment(paths);
  if (c.ambiguous && paths.length > 1) return null;
  const order = paths.map((_, i) => i).sort((a, b) => (c.depth[a] as number) - (c.depth[b] as number) || a - b);
  return order.map((i, k) => {
    const depth = c.depth[i] as number;
    const hole = fillRule === 2 ? depth % 2 === 1 : (c.opposes[i] as boolean);
    return maskFrom(layerId, k, `${prefix} ${k + 1}`, paths[i] as BezierPath, hole ? 'SUBTRACT' : 'ADD', false);
  });
}

/** The OUTSIDE complement (10.11): outermost ADD inverted, holes ADD, deeper nesting alternating. */
export function outsideMasks(layerId: string, paths: BezierPath[], prefix: string): Mask[] {
  const c = containment(paths);
  const order = paths.map((_, i) => i).sort((a, b) => (c.depth[a] as number) - (c.depth[b] as number) || a - b);
  return order.map((i, k) => maskFrom(layerId, k, `${prefix} ${k + 1}`, paths[i] as BezierPath, 'ADD', (c.depth[i] as number) % 2 === 0));
}

