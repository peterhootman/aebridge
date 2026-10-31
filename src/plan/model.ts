// The document model the planner reads: where a layer lives, what it is (container, root background holder, helper, leaf),
// its children in stack order, its bundle of helpers, its visible paints, and the union bounds an isolation precomp is
// sized to (section 10.8).
//
// The planner's input contract (written down in docs/dev-notes/phase1-requests-plan.md for the importers):
//   - every comp's `layers` is the flat AE stack (layers[0] on top); a Figma container (GROUP, FRAME, SECTION, COMPONENT,
//     COMPONENT_SET, INSTANCE) is a layer with role 'group' (kind 'shape' or 'null') whose children carry `parent` = its id
//     and positions in its local space (origin at the node's top-left, anchor [w/2, h/2]); its own fills and strokes, when it
//     has any, are its `contents` (one group holding the frame geometry and the paint items; the geometry is present even
//     without paints so clip masks and guides can be built);
//   - the main frame's paints are a role 'bg' layer whose origin.figma.nodeId is the comp's node id (the `■ BG` layer);
//   - a leaf node is one layer with role 'content'; Figma node opacity is the layer's `opacity` (the planner moves it to the
//     root group for single shape layers, 10.9); strokes are emitted at the Figma weight as plain (CENTER) strokes and
//     origin.figma.strokeAlign names the alignment (the planner builds construction (a), 10.11);
//   - an image fill on a container or on the root holder is a fill item whose origin.figma.paint is the raw IMAGE paint; an
//     angular or diamond gradient is a fill item whose origin.figma.paint is the raw gradient paint;
//   - importer-made helpers (underlines, raster plates) carry `helperOf`; Figma masks keep origin.figma.isMask and maskType.

import type { AeirProject, Comp, FillItem, GradientFillItem, GradientStrokeItem, Layer, ShapeItem, StrokeItem, Vec2 } from '../ir/types.ts';
import { bounds, sampleTrack } from '../shared/bounds.ts';
import { apply, fromTransform, hasPaintItems, mul, type Mat } from './geometry.ts';
import { firstValue, isKeyed, keyTimes, staticTransform, transformKeyTimes } from './util.ts';

export const CONTAINER_TYPES = new Set(['GROUP', 'FRAME', 'SECTION', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE']);
export const FRAME_LIKE = new Set(['FRAME', 'COMPONENT', 'COMPONENT_SET', 'INSTANCE', 'SECTION']);

// section 10.4
export const LABEL = { shape: 8, text: 2, footage: 4, group: 5, precomp: 15, matte: 3, helper: 6, bg: 16 } as const;

export interface Loc {
  comp: Comp;
  index: number;
  layer: Layer;
}

export function locate(doc: AeirProject, id: string): Loc | null {
  for (const comp of doc.comps) {
    const index = comp.layers.findIndex((l) => l.id === id);
    if (index !== -1) return { comp, index, layer: comp.layers[index] as Layer };
  }
  return null;
}

export function mustLocate(doc: AeirProject, id: string, what: string): Loc {
  const loc = locate(doc, id);
  if (loc === null) throw new Error(`plan: ${what} ${id} is not in the document`);
  return loc;
}

export function figmaType(layer: Layer): string | undefined {
  return layer.origin?.figma?.type;
}

/** The node's own name (figmaName survives a human rename and the planner's prefixes). */
export function nodeName(layer: Layer): string {
  return layer.figmaName ?? layer.name;
}

export function isContainer(layer: Layer): boolean {
  return layer.role === 'group' && layer.kind !== 'precomp' && layer.helperOf === undefined;
}

export function isGuide(layer: Layer): boolean {
  return isContainer(layer) && layer.ae.guide === true;
}

export function isRootHolder(comp: Comp, layer: Layer): boolean {
  const node = comp.origin?.figma?.nodeId;
  return layer.role === 'bg' && node !== undefined && layer.origin?.figma?.nodeId === node && layer.helperOf === undefined;
}

export function isMatteRole(layer: Layer): boolean {
  return layer.role === 'matte' || layer.role === 'crop';
}

export function isMask(layer: Layer): boolean {
  return layer.origin?.figma?.isMask === true && layer.helperOf === undefined;
}

/** The node's children in the Figma sense (helpers excluded), in stack order, top first. */
export function childNodes(comp: Comp, parentId: string | undefined): Layer[] {
  return comp.layers.filter((l) => l.parent === parentId && l.helperOf === undefined && !isRootHolder(comp, l));
}

/** Every layer below `id` through `parent` links (helpers of descendants included), in stack order. */
export function descendants(comp: Comp, id: string): Layer[] {
  const set = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of comp.layers) {
      if (!set.has(l.id) && ((l.parent !== undefined && set.has(l.parent)) || (l.helperOf !== undefined && set.has(l.helperOf)))) {
        set.add(l.id);
        grew = true;
      }
    }
  }
  set.delete(id);
  return comp.layers.filter((l) => set.has(l.id));
}

/** The helpers of a primary, through helperOf (helpers of helpers too), in stack order. */
export function helpersOf(comp: Comp, id: string): Layer[] {
  const set = new Set<string>([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of comp.layers) {
      if (!set.has(l.id) && l.helperOf !== undefined && set.has(l.helperOf)) {
        set.add(l.id);
        grew = true;
      }
    }
  }
  set.delete(id);
  return comp.layers.filter((l) => set.has(l.id));
}

export function indexOf(comp: Comp, id: string): number {
  return comp.layers.findIndex((l) => l.id === id);
}

export function insertAt(comp: Comp, index: number, layer: Layer): void {
  comp.layers.splice(Math.max(0, Math.min(index, comp.layers.length)), 0, layer);
}

export function removeIds(comp: Comp, ids: Set<string>): void {
  comp.layers = comp.layers.filter((l) => !ids.has(l.id));
}

/** Section 10.3: a name already used in the comp gets ' (2)', ' (3)', ... */
export function uniqueName(comp: Comp, name: string): string {
  const used = new Set(comp.layers.map((l) => l.name));
  if (!used.has(name)) return name;
  for (let n = 2; ; n++) {
    const candidate = `${name} (${n})`;
    if (!used.has(candidate)) return candidate;
  }
}

// ------------------------------------------------------------------------------------------------ paints

export type FillLike = FillItem | GradientFillItem;
export type StrokeLike = StrokeItem | GradientStrokeItem;

export function rawPaintType(item: ShapeItem): string | undefined {
  const paint = item.origin?.figma?.paint;
  if (paint === null || typeof paint !== 'object') return undefined;
  const type = (paint as { type?: unknown }).type;
  return typeof type === 'string' ? type : undefined;
}

export function isImagePaint(item: ShapeItem): boolean {
  return (item.kind === 'fill' || item.kind === 'gradientFill') && rawPaintType(item) === 'IMAGE';
}

/** Paints the local raster replaces (section 2 Gradients): angular and diamond gradients and gradients with more than 16 stops. */
export function needsRaster(item: ShapeItem): boolean {
  if (item.kind !== 'fill' && item.kind !== 'gradientFill') return false;
  const type = rawPaintType(item);
  if (type === 'GRADIENT_ANGULAR' || type === 'GRADIENT_DIAMOND') return true;
  return item.kind === 'gradientFill' && (item.stops.color.length > 16 || item.stops.alpha.length > 16);
}

export interface Paints {
  fills: FillLike[]; // every enabled fill, top of the AE contents list first
  strokes: StrokeLike[];
}

export function paintsOf(contents: ShapeItem[]): Paints {
  const out: Paints = { fills: [], strokes: [] };
  const visit = (items: ShapeItem[]): void => {
    for (const item of items) {
      if (item.enabled === false) continue;
      if (item.kind === 'group') visit(item.items);
      else if (item.kind === 'fill' || item.kind === 'gradientFill') out.fills.push(item);
      else if (item.kind === 'stroke' || item.kind === 'gradientStroke') out.strokes.push(item);
    }
  };
  visit(contents);
  return out;
}

/** Opaque and NORMAL: the condition for fill-above-stroke (decisions row Inside and outside strokes). */
export function opaqueNormal(fill: FillLike): boolean {
  if (fill.blend !== undefined && fill.blend !== 'NORMAL') return false;
  if (isKeyed(fill.opacity) || fill.opacity.expression !== undefined || Math.abs(fill.opacity.k - 100) > 1e-9) return false;
  if (isImagePaint(fill) || needsRaster(fill)) return false;
  if (fill.kind === 'gradientFill') return fill.stops.alpha.every((s) => s.a >= 1 - 1e-9);
  return true;
}

/** Removes paint items from contents (in place) by predicate, through nested groups. */
export function removeItems(items: ShapeItem[], drop: (item: ShapeItem) => boolean): ShapeItem[] {
  const out: ShapeItem[] = [];
  for (const item of items) {
    if (drop(item)) continue;
    if (item.kind === 'group') out.push({ ...item, items: removeItems(item.items, drop) });
    else out.push(item);
  }
  return out;
}

/** True when a shape layer's contents hold an enabled paint item. */
export function hasPaintItemsOf(layer: Layer): boolean {
  return layer.kind === 'shape' && hasPaintItems(layer.contents);
}

/** A shape layer that paints nothing visible (10.21): no enabled fill or stroke anywhere in its contents. */
export function unpainted(layer: Layer): boolean {
  if (layer.kind === 'shape') {
    const p = paintsOf(layer.contents);
    return p.fills.length === 0 && p.strokes.length === 0;
  }
  if (layer.kind === 'null') return true;
  return false;
}

// ------------------------------------------------------------------------------------------------ geometry of a layer

/** The layer's local-to-parent matrix at a frame (keyed tracks sampled). */
export function layerMatrixAt(layer: Layer, frame: number, fps: number): Mat {
  const t = layer.transform;
  const position: Vec2 = 'separated' in t.position ? [sampleTrack(t.position.x, frame, fps), sampleTrack(t.position.y, frame, fps)] : sampleTrack(t.position, frame, fps);
  return fromTransform({ anchor: sampleTrack(t.anchor, frame, fps), position, scale: sampleTrack(t.scale, frame, fps), rotation: sampleTrack(t.rotation, frame, fps) });
}

/** Static local-to-parent matrix at frame 0. */
export function layerMatrix0(layer: Layer): Mat {
  const t = layer.transform;
  const position: Vec2 = 'separated' in t.position ? [firstValue(t.position.x), firstValue(t.position.y)] : firstValue(t.position);
  return fromTransform({ anchor: firstValue(t.anchor), position, scale: firstValue(t.scale), rotation: firstValue(t.rotation) });
}

/** Matrix from a layer's local space to the space of `stopAt` (a layer id, or undefined for comp space), at a frame. */
export function chainTo(comp: Comp, layer: Layer, stopAt: string | undefined, frame: number): Mat | null {
  const fps = comp.fps > 0 ? comp.fps : 30;
  let m = layerMatrixAt(layer, frame, fps);
  let parentId = layer.parent;
  const seen = new Set<string>([layer.id]);
  while (parentId !== stopAt) {
    if (parentId === undefined || seen.has(parentId)) return null;
    seen.add(parentId);
    const parent = comp.layers.find((l) => l.id === parentId);
    if (parent === undefined) return null;
    m = mul(layerMatrixAt(parent, frame, fps), m);
    parentId = parent.parent;
  }
  return m;
}

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Every key time anywhere on a layer: transform, contents, masks, effects, the text document and its animators. */
function allKeyTimes(layer: Layer): number[] {
  const out: number[] = [];
  const stack: unknown[] = [layer.transform, layer.opacity, layer.masks, layer.effects];
  if (layer.kind === 'shape') stack.push(layer.contents);
  if (layer.kind === 'text') stack.push(layer.doc, layer.animators);
  while (stack.length > 0) {
    const node = stack.pop();
    if (Array.isArray(node)) stack.push(...node);
    else if (typeof node === 'object' && node !== null) {
      if (Array.isArray((node as { keys?: unknown }).keys)) out.push(...keyTimes(node as never));
      else if (!('k' in node)) for (const value of Object.values(node)) stack.push(value);
    }
  }
  return out;
}

// the frames an isolation precomp is measured at, at most: a long comp is not walked frame by frame
const DENSE_STEPS = 240;

/**
 * Frames at which a set of layers (and their ancestors) may move: 0 plus every transform key time. `dense` (the motion
 * stage) takes every animated property's keys and every frame between them, because a segment can leave the hull of its
 * end keys (an overshoot, a turn) and a path or a stroke can grow with no transform key at all.
 */
export function motionFrames(comp: Comp, ids: Iterable<string>, dense = false): number[] {
  const frames = new Set<number>([0]);
  for (const id of ids) {
    let layer = comp.layers.find((l) => l.id === id);
    if (dense && layer !== undefined) for (const t of allKeyTimes(layer)) frames.add(t);
    const seen = new Set<string>();
    while (layer !== undefined && !seen.has(layer.id)) {
      seen.add(layer.id);
      for (const t of transformKeyTimes(layer)) frames.add(t);
      const pid: string | undefined = layer.parent;
      layer = pid === undefined ? undefined : comp.layers.find((l) => l.id === pid);
    }
  }
  if (dense && frames.size > 1) {
    const lo = Math.min(...frames);
    const hi = Math.max(...frames);
    const step = Math.max(1, Math.ceil((hi - lo) / DENSE_STEPS));
    for (let f = lo; f < hi; f += step) frames.add(f);
  }
  return [...frames].sort((a, b) => a - b);
}

/**
 * How far a text animator can carry glyphs past the document's own extent, which one em of padding does not cover: `all`
 * every way (the largest position offset, the growth of the largest scale) and `along` the line only (the largest tracking
 * on every character, capped at the comp's width). AE's Tracking Amount is px added between characters at any font size, as
 * contract P2-25 says (measured p17 d_tracking: 100 adds 100 px a gap at sizes 100 and 50, where a document's tracking of 100 adds
 * 10 and 5). Ten characters have nine gaps, so counting every character is one gap wide, which clips nothing.
 */
function animatorReach(comp: Comp, layer: Layer & { kind: 'text' }, extent: number): { all: number; along: number } {
  const values = (track: unknown): number[] => {
    if (track === undefined) return [];
    const list = isKeyed(track as never) ? (track as { keys: { v: unknown }[] }).keys.map((k) => k.v) : [(track as { k: unknown }).k];
    return list.flatMap((v) => (typeof v === 'number' ? [v] : Array.isArray(v) ? (v as number[]) : []));
  };
  const chars = firstValue(layer.doc).text.length;
  let all = 0;
  let along = 0;
  for (const animator of layer.animators) {
    all += Math.max(0, ...values(animator.props.position).map(Math.abs));
    all += Math.max(0, ...values(animator.props.scale).map((v) => ((Math.abs(v) - 100) / 100) * extent));
    along += Math.min(Math.max(0, ...values(animator.props.tracking).map(Math.abs)) * chars, comp.width);
  }
  return { all, along };
}

export interface UnionOptions {
  dense?: boolean; // the motion stage: see motionFrames
  matrix?: (layer: Layer, frame: number) => Mat | null; // a layer's local-to-space matrix, when it is not chainTo
}

/**
 * The union of the members' bounds and render bounds (effects included) in the space of `space` (a layer id or undefined
 * for comp space), over every frame a member or an ancestor is keyed. Text extents are padded by one em on every side
 * because point-text ink is predicted, not measured, and a clipped glyph is worse than a larger precomp.
 */
export function unionBounds(doc: AeirProject, comp: Comp, ids: string[], space: string | undefined, opts: UnionOptions = {}): Box | null {
  let box: Box | null = null;
  const frames = motionFrames(comp, ids, opts.dense === true);
  for (const id of ids) {
    const layer = comp.layers.find((l) => l.id === id);
    if (layer === undefined) continue;
    for (const frame of frames) {
      let r;
      try {
        r = layer.kind === 'footage' ? footageRect(doc, layer) : bounds(doc, comp.id, id, { space: 'layer', effects: true, at: frame });
      } catch {
        continue;
      }
      if (r === null) continue;
      if (r.width === 0 && r.height === 0 && layer.kind !== 'precomp') continue;
      let pad = 0;
      let padX = 0;
      if (layer.kind === 'text') pad = 'k' in layer.doc ? layer.doc.k.size : (layer.doc.keys[0]?.v.size ?? 0);
      if (layer.kind === 'text' && opts.dense === true && layer.animators.length > 0) {
        const reach = animatorReach(comp, layer, Math.max(r.width, r.height));
        pad += reach.all;
        padX = reach.along;
      }
      const m = opts.matrix !== undefined ? opts.matrix(layer, frame) : chainTo(comp, layer, space, frame);
      if (m === null) continue;
      const corners: Vec2[] = [
        [r.x - pad - padX, r.y - pad],
        [r.x + r.width + pad + padX, r.y - pad],
        [r.x + r.width + pad + padX, r.y + r.height + pad],
        [r.x - pad - padX, r.y + r.height + pad],
      ];
      for (const c of corners) {
        const p = apply(m, c);
        if (box === null) box = { x0: p[0], y0: p[1], x1: p[0], y1: p[1] };
        else box = { x0: Math.min(box.x0, p[0]), y0: Math.min(box.y0, p[1]), x1: Math.max(box.x1, p[0]), y1: Math.max(box.y1, p[1]) };
      }
    }
  }
  return box;
}

/**
 * A footage layer's extent in its own space, which is the image's pixel grid (the runtime's convention: the transform
 * carries the placement), padded by its effects. shared.bounds applies crop.placement on top of the transform, which
 * double-counts the placement under that convention (docs/dev-notes/phase1-requests-plan.md), so footage is measured here.
 */
function footageRect(doc: AeirProject, layer: Layer & { kind: 'footage' }): { x: number; y: number; width: number; height: number } | null {
  const footage = doc.footage.find((f) => f.id === layer.footage);
  if (footage === undefined) return null;
  let pad = 0;
  for (const fx of layer.effects) {
    if (fx.kind === 'dropShadow') pad = Math.max(pad, Math.abs(firstValue(fx.distance)) + Math.abs(firstValue(fx.softness)));
    else if (fx.kind === 'gaussianBlur') pad = Math.max(pad, Math.abs(firstValue(fx.blurriness)));
  }
  return { x: -pad, y: -pad, width: footage.source.width + 2 * pad, height: footage.source.height + 2 * pad };
}

/** Whole-pixel offset and size of an isolation precomp around a box (offset floored, far edge ceiled). */
export function pixelFrame(box: Box): { offset: Vec2; size: Vec2 } {
  const ox = Math.floor(box.x0 + 1e-6);
  const oy = Math.floor(box.y0 + 1e-6);
  return { offset: [ox, oy], size: [Math.max(1, Math.ceil(box.x1 - 1e-6) - ox), Math.max(1, Math.ceil(box.y1 - 1e-6) - oy)] };
}

/** Node size from the anchor convention (anchor = [w/2, h/2], section 10.6). */
export function nodeSize(layer: Layer): Vec2 {
  const a = firstValue(layer.transform.anchor);
  return [Math.abs(a[0]) * 2, Math.abs(a[1]) * 2];
}

/** A container's precomp members: its descendants, less its own background-blur plates (they stay outside, apply.ts). */
export function containerMembers(comp: Comp, id: string): string[] {
  return descendants(comp, id)
    .filter((l) => !(l.role === 'bgblur' && l.kind === 'adjustment' && l.helperOf === id && l.parent === id))
    .map((l) => l.id);
}

/**
 * The whole-pixel frame of a container's isolation precomp in the container's own space (10.8): the union of its members'
 * bounds and render bounds, extended to the frame rectangle for frame-like containers, or the node rectangle when empty.
 */
export function containerFrame(doc: AeirProject, comp: Comp, layer: Layer, members: string[], opts: UnionOptions = {}): { offset: Vec2; size: Vec2 } {
  const [w, h] = nodeSize(layer);
  let box = unionBounds(doc, comp, members, layer.id, opts);
  const type = figmaType(layer) ?? 'GROUP';
  if (box === null) box = { x0: 0, y0: 0, x1: w, y1: h };
  else if (FRAME_LIKE.has(type)) box = { x0: Math.min(box.x0, 0), y0: Math.min(box.y0, 0), x1: Math.max(box.x1, w), y1: Math.max(box.y1, h) };
  return pixelFrame(box);
}

/** The whole-pixel frame of a bundle precomp in its parent's space: the members' union, or the primary's node box. */
export function bundleFrame(doc: AeirProject, comp: Comp, ids: string[], primary: Layer, opts: UnionOptions = {}): { offset: Vec2; size: Vec2 } {
  const box = unionBounds(doc, comp, ids, primary.parent, opts);
  if (box !== null) return pixelFrame(box);
  const t = staticTransform(primary).position;
  const [w, h] = nodeSize(primary);
  return pixelFrame({ x0: t[0] - w / 2, y0: t[1] - h / 2, x1: t[0] + w / 2, y1: t[1] + h / 2 });
}

/** True when `layer` hangs under `ancestor` through parent links. */
export function hangsUnder(comp: Comp, layer: Layer, ancestor: string): boolean {
  const seen = new Set<string>([layer.id]);
  let pid = layer.parent;
  while (pid !== undefined && !seen.has(pid)) {
    if (pid === ancestor) return true;
    seen.add(pid);
    pid = comp.layers.find((l) => l.id === pid)?.parent;
  }
  return false;
}

/**
 * The whole-pixel frame of a lifted bundle precomp (apply.ts) in the primary's own local space: the primary, what hangs
 * under it, and its mattes, whose transforms are copies of the primary's rest pose (10.14), so their local space is its.
 */
export function liftedFrame(doc: AeirProject, comp: Comp, primary: Layer, ids: string[]): { offset: Vec2; size: Vec2 } {
  const identity: Mat = [1, 0, 0, 1, 0, 0];
  const matrix = (layer: Layer, frame: number): Mat | null => (layer.id === primary.id || !hangsUnder(comp, layer, primary.id) ? identity : chainTo(comp, layer, primary.id, frame));
  const box = unionBounds(doc, comp, ids, primary.id, { dense: true, matrix });
  if (box !== null) return pixelFrame(box);
  const [w, h] = nodeSize(primary);
  return pixelFrame({ x0: 0, y0: 0, x1: w, y1: h });
}

