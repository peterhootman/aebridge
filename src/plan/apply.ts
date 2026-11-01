// applyPlan (section 3.2): a pure function of a document and a decision list. Each decision is materialized into ordinary IR
// fields (layers, comps, masks, mattes, helper layers, ae.collapse), appended to doc.plan and reported in doc.report. A
// decision whose id is already in doc.plan is skipped, so replaying a committed list is harmless. A `rasterize` without
// params.assetId throws PlanError('PLAN_ASSET_MISSING'): the caller runs the raster (two-phase protocol) and fills the id
// first. A `frameFootage` without params.asset is materialized on placeholder footage with an IMAGE_RASTERIZED loss line,
// so a failed frame raster does not cost the import its whole plan (the frame's structure does not depend on the pixels).
//
// planIsolation drives the same code in simulation mode (`simulate: true`) on a working copy, so the decisions it emits are
// planned against the document as earlier decisions left it; in that mode a missing asset becomes a placeholder footage.

import type {
  AeirProject,
  Animated,
  Asset,
  BezierPath,
  Comp,
  Effect,
  FillItem,
  Folder,
  FootageLayer,
  ImageCrop,
  Layer,
  LayerBase,
  Mask,
  Origin,
  PlanDecision,
  PrecompLayer,
  RGB,
  ShapeGroup,
  ShapeItem,
  ShapeLayer,
  StrokeItem,
  Vec2,
} from '../ir/types.ts';
import { decisionItem, PlanError, planItem } from './codes.ts';
import {
  allGeometry,
  apply as applyMat,
  groupMatrix,
  invert,
  isTranslation,
  mul,
  pathBounds,
  roundRectPath,
  strokeGeometry,
  transformPath,
  type Mat,
} from './geometry.ts';
import {
  chainTo,
  layerMatrix0,
  descendants,
  figmaType,
  FRAME_LIKE,
  indexOf,
  insertAt,
  isContainer,
  isGuide as isGuideLayer,
  isImagePaint,
  isMatteRole,
  isRootHolder,
  LABEL,
  locate,
  mustLocate,
  needsRaster,
  nodeName,
  nodeSize,
  paintsOf,
  removeIds,
  removeItems,
  uniqueName,
  bundleFrame,
  containerFrame,
  containerMembers,
} from './model.ts';
import { canonical, clone, derivedId, firstValue, isKeyed, mapAnimated, opacityActive, sha256, staticTransform, transformKeyed, translateLayer } from './util.ts';

type Kind<K extends PlanDecision['kind']> = Extract<PlanDecision, { kind: K }>;

export interface ApplyOptions {
  simulate: boolean;
}

export function applyPlan(doc: AeirProject, decisions: PlanDecision[]): AeirProject {
  const out = clone(doc);
  const have = new Set(out.plan.map((d) => d.id));
  let applied = 0;
  for (const d of decisions) {
    if (have.has(d.id)) continue;
    applyDecision(out, d, { simulate: false });
    out.plan.push(clone(d));
    have.add(d.id);
    applied++;
  }
  if (applied > 0) renameAfterMoves(out);
  return out;
}

/**
 * The name of the component a shared instance precomp stands for: the COMPONENT node's own name when it is in the scene,
 * else the main component's name a REST response lists in its components map (normalize keeps it on the instance as
 * origin.figma.unknownFields.componentName; an MCP dump does not carry it, so the comp then takes the instance's name).
 */
function componentName(doc: AeirProject, tgt: Layer): string | undefined {
  const id = tgt.origin?.figma?.componentId;
  if (tgt.origin?.figma?.type === 'COMPONENT') return tgt.origin.figma.name ?? nodeName(tgt);
  if (id === undefined) return undefined;
  for (const c of doc.comps) {
    for (const l of c.layers) if (l.origin?.figma?.nodeId === id) return l.origin.figma.name ?? nodeName(l);
  }
  const listed = (tgt.origin?.figma?.unknownFields as Record<string, unknown> | undefined)?.componentName;
  return typeof listed === 'string' && listed !== '' ? listed : undefined;
}

/**
 * Comp names that collide (four 'Icon Slot' instances, each precomposed) are numbered in Figma child order: a depth-first
 * walk from the main comp that visits each comp's layers bottom first (Figma's order is the reverse of AE's stack), so the
 * first slot in Figma keeps the plain name and the next ones get ' (2)', ' (3)'.
 */
function numberCompNames(doc: AeirProject): void {
  const order: Comp[] = [];
  const seen = new Set<string>();
  const walk = (c: Comp, depth: number): void => {
    if (seen.has(c.id) || depth > 64) return;
    seen.add(c.id);
    order.push(c);
    for (let i = c.layers.length - 1; i >= 0; i--) {
      const l = c.layers[i] as Layer;
      if (l.kind !== 'precomp') continue;
      const nested = doc.comps.find((x) => x.id === l.comp);
      if (nested) walk(nested, depth + 1);
    }
  };
  if (doc.comps[0]) walk(doc.comps[0], 0);
  for (const c of doc.comps) if (!seen.has(c.id)) order.push(c);
  const base = (n: string): string => n.replace(/ \(\d+\)$/, '');
  const groups = new Map<string, Comp[]>();
  for (const c of order) {
    const b = base(c.name);
    groups.set(b, [...(groups.get(b) ?? []), c]);
  }
  for (const [b, list] of groups) {
    if (list.length < 2) continue;
    list.forEach((c, k) => {
      c.name = k === 0 ? b : `${b} (${k + 1})`;
    });
  }
}

/**
 * 10.3: Figma names stay verbatim and only a collision inside one comp gets ' (2)'. The importer suffixes collisions over
 * the whole flat stack; once precomps have moved layers apart, each suffixed layer (origin.figma.name holds its Figma
 * name) is named again within the comp it ended up in, in stack order, after the names nothing suffixed.
 */
export function renameAfterMoves(doc: AeirProject): void {
  numberCompNames(doc);
  for (const comp of doc.comps) {
    const suffixed = comp.layers.filter((l) => {
      const want = l.origin?.figma?.name;
      if (want === undefined) return false;
      return l.name === want || (l.name.startsWith(`${want} (`) && /^ \(\d+\)$/.test(l.name.slice(want.length)));
    });
    if (suffixed.length === 0) continue;
    const taken = new Set(comp.layers.filter((l) => !suffixed.includes(l)).map((l) => l.name));
    for (const l of suffixed) {
      const want = l.origin?.figma?.name as string;
      let name = want;
      for (let n = 2; taken.has(name); n++) name = `${want} (${n})`;
      taken.add(name);
      l.name = name;
    }
  }
}

export function applyDecision(doc: AeirProject, d: PlanDecision, opts: ApplyOptions): void {
  switch (d.kind) {
    case 'skip':
      return applySkip(doc, d);
    case 'flatten':
      return applyFlatten(doc, d);
    case 'combine':
      return applyCombine(doc, d);
    case 'rasterize':
      return applyRasterize(doc, d, opts);
    case 'frameFootage':
      return applyFrameFootage(doc, d, opts);
    case 'framePaints':
      return applyFramePaints(doc, d);
    case 'stroke':
      return applyStroke(doc, d);
    case 'crop':
      return applyCrop(doc, d);
    case 'groupOpacity':
      return applyGroupOpacity(doc, d);
    case 'helperBundle':
      return applyHelperBundle(doc, d);
    case 'precomp':
      return applyPrecomp(doc, d);
    case 'clipPrecomp':
      return applyClipPrecomp(doc, d);
    case 'mattePrecomp':
      return applyMattePrecomp(doc, d);
    case 'matte':
      return applyMatte(doc, d);
    case 'guide':
      return applyGuide(doc, d);
    case 'ctOff':
      return applyCtOff(doc, d);
    case 'rootCorners':
      return applyRootCorners(doc, d);
    default: {
      const unknown: never = d;
      throw new PlanError('PLAN_INVALID_DECISION', `unknown plan decision kind ${String((unknown as { kind?: unknown }).kind)}`);
    }
  }
}

function report(doc: AeirProject, d: PlanDecision, message: string, data?: unknown): void {
  const item = decisionItem(d, message, data);
  if (item !== null) doc.report.push(item);
}

function target(doc: AeirProject, d: PlanDecision): { comp: Comp; index: number; layer: Layer } {
  const loc = locate(doc, d.target);
  if (loc === null) throw new PlanError('PLAN_TARGET_MISSING', `plan decision ${d.kind} (${d.id.slice(0, 12)}) names ${d.target}, which is not in the document`);
  return loc;
}

// ------------------------------------------------------------------------------------------------ factories

function identityTransform(anchor: Vec2): LayerBase['transform'] {
  return { anchor: { k: [anchor[0], anchor[1]] }, position: { k: [anchor[0], anchor[1]] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
}

/** The primary's static transform, for a matte helper that sits beside it (parent = the primary's parent, 10.14). */
function copiedTransform(layer: Layer): LayerBase['transform'] {
  const t = staticTransform(layer);
  return { anchor: { k: t.anchor }, position: { k: t.position }, scale: { k: t.scale }, rotation: { k: t.rotation } };
}

function baseFrom(primary: Layer, id: string, name: string, role: LayerBase['role'], label: number): LayerBase {
  const base: LayerBase = {
    id,
    name,
    role,
    inPoint: primary.inPoint,
    outPoint: primary.outPoint,
    startTime: primary.startTime,
    ae: { label, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: identityTransform(firstValue(primary.transform.anchor)),
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
  };
  if (primary.stretch !== undefined) base.stretch = primary.stretch;
  return base;
}

export function group(id: string, name: string, items: ShapeItem[], opacity: Animated<number> = { k: 100 }): ShapeGroup {
  return {
    kind: 'group',
    id,
    name,
    enabled: true,
    transform: {
      anchor: { k: [0, 0] },
      position: { k: [0, 0] },
      scale: { k: [100, 100] },
      rotation: { k: 0 },
      skew: { k: 0 },
      skewAxis: { k: 0 },
      opacity,
    },
    items,
  };
}

function whiteFill(id: string, fillRule: 1 | 2, opacity = 100): FillItem {
  return { kind: 'fill', id, name: 'Fill 1', enabled: true, color: { k: [1, 1, 1] }, opacity: { k: opacity }, fillRule };
}

function pathItems(paths: BezierPath[], prefix: string): ShapeItem[] {
  return paths.map((p, n) => ({ kind: 'path', id: `${prefix}${n + 1}`, name: `Path ${n + 1}`, enabled: true, path: { k: p }, direction: 1 }) as ShapeItem);
}

function helperOrigin(primary: Layer, strokeTrick?: 'coverInner' | 'mask' | 'helper' | 'perSide'): Origin | undefined {
  const figma = primary.origin?.figma;
  if (figma === undefined) return undefined;
  const out = clone(figma);
  if (strokeTrick !== undefined) out.strokeTrick = strokeTrick;
  else delete out.strokeTrick;
  return { figma: out };
}

/** Contents for a duplicated fill matte: the geometry with every paint removed and one opaque white fill per painted group. */
function opaqueFillContents(contents: ShapeItem[], fillRule: 1 | 2, prefix: string): ShapeItem[] {
  let n = 0;
  const visit = (items: ShapeItem[]): ShapeItem[] => {
    const hadPaint = items.some((it) => it.kind === 'fill' || it.kind === 'gradientFill' || it.kind === 'stroke' || it.kind === 'gradientStroke');
    const kept: ShapeItem[] = [];
    for (const it of items) {
      if (it.kind === 'fill' || it.kind === 'gradientFill' || it.kind === 'stroke' || it.kind === 'gradientStroke') continue;
      if (it.kind === 'group') kept.push({ ...clone(it), items: visit(it.items), transform: { ...clone(it.transform), opacity: { k: 100 } } });
      else kept.push(clone(it));
    }
    if (hadPaint) kept.push(whiteFill(`${prefix}fill-${++n}`, fillRule));
    return kept;
  };
  return visit(contents);
}

function shapeLayer(base: LayerBase, contents: ShapeItem[]): ShapeLayer {
  return { ...base, kind: 'shape', contents };
}

/** The geometry a container or holder carries (frame geometry), or its node rectangle with origin corner radii. */
export function frameGeometry(layer: Layer): BezierPath[] {
  if (layer.kind === 'shape') {
    const g = allGeometry(layer.contents);
    if (g.subpaths.length > 0 && !g.complex) return g.subpaths.map((s) => s.path);
  }
  const [w, h] = nodeSize(layer);
  const radii = layer.origin?.figma?.cornerRadii ?? [0, 0, 0, 0];
  return [roundRectPath(0, 0, w, h, radii)];
}

// ------------------------------------------------------------------------------------------------ skip, flatten

function applySkip(doc: AeirProject, d: Kind<'skip'>): void {
  const { comp, layer } = target(doc, d);
  const gone = new Set<string>([layer.id]);
  // a skipped container takes its (already skipped or helper) descendants with it
  for (const l of descendants(comp, layer.id)) gone.add(l.id);
  for (const l of comp.layers) {
    if (gone.has(l.id)) continue;
    if (l.matte !== undefined && gone.has(l.matte.source)) delete l.matte;
  }
  removeIds(comp, gone);
  const why = d.params.reason === 'hiddenMask' ? 'a hidden mask masks nothing; its siblings stay unmasked' : 'it paints nothing';
  report(doc, d, `"${nodeName(layer)}" produces no layer: ${why}`, { nodeId: layer.origin?.figma?.nodeId, removed: gone.size });
}

function applyFlatten(doc: AeirProject, d: Kind<'flatten'>): void {
  const { comp, layer } = target(doc, d);
  const t = staticTransform(layer);
  const delta: Vec2 = [t.position[0] - t.anchor[0], t.position[1] - t.anchor[1]];
  for (const id of d.params.children) {
    const child = comp.layers.find((l) => l.id === id);
    if (child === undefined || child.parent !== layer.id) continue;
    if (layer.parent !== undefined) child.parent = layer.parent;
    else delete child.parent;
    translateLayer(child, delta);
  }
  removeIds(comp, new Set([layer.id]));
  report(doc, d, `plain group "${nodeName(layer)}" pre-multiplied away; ${d.params.children.length} children re-parented`);
}

// ------------------------------------------------------------------------------------------------ combine

function asGroupTransform(layer: Layer): ShapeGroup['transform'] {
  const t = layer.transform;
  const position: Animated<Vec2> = 'separated' in t.position ? { k: [firstValue(t.position.x), firstValue(t.position.y)] } : clone(t.position);
  return {
    anchor: clone(t.anchor),
    position,
    scale: clone(t.scale),
    rotation: clone(t.rotation),
    skew: { k: 0 },
    skewAxis: { k: 0 },
    opacity: clone(layer.opacity),
  };
}

function coverInnerOrder(items: ShapeItem[]): ShapeItem[] {
  const idx: number[] = [];
  const paints: ShapeItem[] = [];
  items.forEach((it, k) => {
    if (it.kind === 'fill' || it.kind === 'gradientFill' || it.kind === 'stroke' || it.kind === 'gradientStroke') {
      idx.push(k);
      paints.push(it);
    }
  });
  const fills = paints.filter((p) => p.kind === 'fill' || p.kind === 'gradientFill');
  const strokes = paints.filter((p) => p.kind === 'stroke' || p.kind === 'gradientStroke');
  const sorted = [...fills, ...strokes];
  const out = items.map((it) => (it.kind === 'group' ? { ...it, items: coverInnerOrder(it.items) } : it));
  idx.forEach((k, n) => {
    out[k] = sorted[n] as ShapeItem;
  });
  return out;
}

function doubleStrokes(items: ShapeItem[]): ShapeItem[] {
  return items.map((it) => {
    if (it.kind === 'group') return { ...it, items: doubleStrokes(it.items) };
    if (it.kind === 'stroke' || it.kind === 'gradientStroke') return { ...it, width: mapAnimated(it.width, (w) => w * 2, 2) };
    return it;
  });
}

function applyCombine(doc: AeirProject, d: Kind<'combine'>): void {
  const { comp, index, layer } = target(doc, d);
  if (d.params.strokeMode === 'refuse') {
    report(doc, d, `"${nodeName(layer)}" was not combined into one shape layer`, { members: d.params.members.length });
    return;
  }
  const members = new Set(d.params.members);
  const build = (parentId: string): ShapeItem[] => {
    const items: ShapeItem[] = [];
    for (const child of comp.layers.filter((l) => l.parent === parentId && members.has(l.id))) {
      if (child.kind === 'shape' && !isContainer(child)) {
        let contents = clone(child.contents);
        const align = child.origin?.figma?.strokeAlign;
        if (align === 'OUTSIDE' && paintsOf(contents).strokes.length > 0) contents = doubleStrokes(coverInnerOrder(contents));
        items.push({ ...group(`${child.id}#combined`, nodeName(child), contents), transform: asGroupTransform(child) });
      } else {
        const inner = build(child.id);
        // a nested frame's own paints draw below its children: last in the group
        if (child.kind === 'shape' && paintsOf(child.contents).fills.length + paintsOf(child.contents).strokes.length > 0) inner.push(...clone(child.contents));
        items.push({ ...group(`${child.id}#combined`, nodeName(child), inner), transform: asGroupTransform(child) });
      }
    }
    return items;
  };
  const items = build(layer.id);
  if (layer.kind === 'shape' && paintsOf(layer.contents).fills.length + paintsOf(layer.contents).strokes.length > 0) items.push(...clone(layer.contents));
  const removed = new Set(descendants(comp, layer.id).map((l) => l.id));
  const base = { ...clone(layer) } as LayerBase & { kind?: unknown; contents?: unknown; comp?: unknown; footage?: unknown };
  delete base.kind;
  delete base.contents;
  const combined: ShapeLayer = {
    ...(base as LayerBase),
    kind: 'shape',
    role: 'content',
    name: layer.name.startsWith('+') ? layer.name.slice(1).trimStart() || layer.name : layer.name,
    ae: { ...clone(layer.ae), guide: false, label: LABEL.shape },
    contents: [group(`${layer.id}#combined`, nodeName(layer), items)],
  };
  if (combined.name !== nodeName(layer) && combined.figmaName === undefined) combined.figmaName = layer.name;
  comp.layers[index] = combined;
  removeIds(comp, removed);
  report(doc, d, `"${nodeName(layer)}" combined ${members.size} layers into one shape layer`, { members: d.params.members });
}

// ------------------------------------------------------------------------------------------------ rasterize

function assetOf(doc: AeirProject, id: string | undefined, d: PlanDecision, opts: ApplyOptions): Asset | null {
  if (id === undefined) {
    if (opts.simulate) return null;
    throw new PlanError('PLAN_ASSET_MISSING', `plan decision ${d.kind} on ${d.target} has no asset id; run the raster (two-phase protocol, section 3.2) and set it first`);
  }
  const asset = doc.assets.find((a) => a.id === id);
  if (asset === undefined) {
    if (opts.simulate) return null;
    throw new PlanError('PLAN_ASSET_MISSING', `plan decision ${d.kind} on ${d.target} names asset ${id}, which is not in doc.assets`);
  }
  return asset;
}

/** Pixel size of an asset: Asset.w/h, else the node size at the asset's export scale. */
function assetPixels(doc: AeirProject, asset: Asset | null, nodeW: number, nodeH: number, scale: number): Vec2 {
  if (asset?.w !== undefined && asset.h !== undefined) return [asset.w, asset.h];
  const k = (asset?.exportScale ?? scale) / doc.meta.pixelScale;
  return [Math.max(1, Math.round(nodeW * k)), Math.max(1, Math.round(nodeH * k))];
}

function ensureFootage(doc: AeirProject, id: string, name: string, asset: Asset | null, px: Vec2): string {
  const existing = doc.footage.find((f) => f.id === id);
  const source = asset !== null ? ({ kind: 'file', asset: asset.id, width: px[0], height: px[1], alpha: 'STRAIGHT' } as const) : ({ kind: 'placeholder', width: px[0], height: px[1] } as const);
  if (existing !== undefined) existing.source = source;
  else doc.footage.push({ id, name, source });
  return id;
}

function footageFrom(base: LayerBase, footage: string, crop: ImageCrop): FootageLayer {
  return { ...base, kind: 'footage', footage, crop };
}

function cropMatte(comp: Comp, consumer: Layer, primary: Layer, id: string, name: string, geometry: BezierPath[], fillRule: 1 | 2): ShapeLayer {
  const base = baseFrom(primary, id, uniqueName(comp, name), 'crop', LABEL.matte);
  base.ae.shy = true;
  base.helperOf = primary.id;
  if (consumer.parent !== undefined) base.parent = consumer.parent;
  base.transform = copiedTransform(consumer);
  return shapeLayer(base, [group(`${id}#group`, name, [...pathItems(geometry, `${id}#path-`), whiteFill(`${id}#fill`, fillRule)])]);
}

/**
 * The layer transform that realizes a local-to-parent matrix with the given anchor (rotation and scale, no skew: the
 * importers bake skew into vertices, and placements are axis-aligned scales).
 */
function transformOf(m: Mat, anchor: Vec2): LayerBase['transform'] {
  const sx = Math.hypot(m[0], m[1]);
  const rot = Math.atan2(m[1], m[0]);
  const sy = sx > 1e-12 ? (m[0] * m[3] - m[1] * m[2]) / sx : 0;
  return { anchor: { k: [anchor[0], anchor[1]] }, position: { k: applyMat(m, anchor) }, scale: { k: [sx * 100, sy * 100] }, rotation: { k: (rot * 180) / Math.PI } };
}

// Footage layers follow the runtime's convention (phase1-requests-runtime.md, plan and figma 1): the layer's own space is
// the image's pixel grid, so the anchor is in image pixels and the transform carries the placement and the export scale
// (Scale = 100 * pixelScale / exportScale for a node-sized raster). crop.placement (image px to node px) and crop.maskPath
// (image px) describe the same mapping for bounds, the projection and the mask construction.

function applyRasterize(doc: AeirProject, d: Kind<'rasterize'>, opts: ApplyOptions): void {
  const { comp, index, layer } = target(doc, d);
  const asset = assetOf(doc, d.params.assetId, d, opts);
  const [w, h] = d.params.size;
  const node = layerMatrix0(layer);
  const whole = d.params.paint === null || d.params.paint === undefined || layer.kind !== 'shape';
  if (whole) {
    // `*` node (AEUX's magic asterisk): the node and its subtree become one footage layer with the node's id; Figma's
    // export covers the render bounds (effects included), placed by their offset from the node box
    const ps = doc.meta.pixelScale;
    const rb = layer.origin?.figma?.absoluteRenderBounds;
    const bb = layer.origin?.figma?.absoluteBoundingBox;
    let ox = 0;
    let oy = 0;
    let rw = w;
    let rh = h;
    if (rb && bb) {
      ox = (rb.x - bb.x) * ps;
      oy = (rb.y - bb.y) * ps;
      rw = rb.width * ps;
      rh = rb.height * ps;
    }
    const px = assetPixels(doc, asset, rw, rh, d.params.scale);
    const footage = ensureFootage(doc, derivedId('footage', layer.id), nodeName(layer), asset, px);
    const placement: ImageCrop['placement'] = [rw / px[0], 0, 0, rh / px[1], ox, oy];
    const base = clone(layer) as unknown as LayerBase & Record<string, unknown>;
    for (const k of ['kind', 'contents', 'comp', 'footage', 'doc', 'animators', 'place', 'pivot', 'crop', 'timeRemap']) delete base[k];
    const out = footageFrom(
      { ...(base as LayerBase), role: 'content', effects: [], styles: [], masks: [], ae: { ...clone(layer.ae), guide: false, label: LABEL.footage }, transform: transformOf(mul(node, placement as Mat), [px[0] / 2, px[1] / 2]) },
      footage,
      { mode: 'STRETCH', placement, by: 'none' },
    );
    const gone = new Set(descendants(comp, layer.id).map((l) => l.id));
    comp.layers[index] = out;
    removeIds(comp, gone);
    report(doc, d, `"${nodeName(layer)}" rasterized as one footage layer (effects baked into the image)`, { asset: asset?.id, removed: gone.size, scale: d.params.scale });
    return;
  }
  // a paint the builder cannot express (angular, diamond, more than 16 stops): a raster of the node rectangle matted by the
  // fill geometry
  const shape = layer as ShapeLayer;
  const geom = allGeometry(shape.contents);
  const paths = geom.subpaths.map((s) => s.path);
  const remaining = removeItems(clone(shape.contents), (it) => needsRaster(it));
  const others = paintsOf(remaining);
  const px = assetPixels(doc, asset, w, h, d.params.scale);
  const footageId = ensureFootage(doc, derivedId('footage', layer.id, 'paint'), `${nodeName(layer)} fill`, asset, px);
  const placement: ImageCrop['placement'] = [w / px[0], 0, 0, h / px[1], 0, 0];
  const inv = invert(placement as Mat);
  const imagePaths = paths.map((p) => transformPath(p, inv));
  const maskPath = imagePaths.length === 1 ? imagePaths[0] : undefined;
  if (others.fills.length + others.strokes.length === 0) {
    const matteId = derivedId('crop', layer.id);
    const base = clone(layer) as unknown as LayerBase & Record<string, unknown>;
    delete base.kind;
    delete base.contents;
    const crop: ImageCrop = { mode: 'STRETCH', placement, by: 'matte', matteLayer: matteId };
    if (maskPath !== undefined) crop.maskPath = maskPath;
    const out = footageFrom(
      { ...(base as LayerBase), ae: { ...clone(layer.ae), label: LABEL.footage }, matte: { source: matteId, type: 'ALPHA' }, transform: transformOf(mul(node, placement as Mat), [px[0] / 2, px[1] / 2]) },
      footageId,
      crop,
    );
    comp.layers[index] = out;
    insertAt(comp, index, cropMatte(comp, out, out, matteId, `» ${nodeName(layer)} crop`, imagePaths, geom.fillRule));
  } else {
    const plateId = derivedId('plate', layer.id);
    const matteId = derivedId('plate-crop', layer.id);
    const plateBase = baseFrom(layer, plateId, uniqueName(comp, `» ${nodeName(layer)} fill`), 'helper', LABEL.helper);
    plateBase.helperOf = layer.id;
    plateBase.parent = layer.id;
    plateBase.matte = { source: matteId, type: 'ALPHA' };
    plateBase.transform = transformOf(placement as Mat, [px[0] / 2, px[1] / 2]);
    const crop: ImageCrop = { mode: 'STRETCH', placement, by: 'matte', matteLayer: matteId };
    if (maskPath !== undefined) crop.maskPath = maskPath;
    const plate = footageFrom(plateBase, footageId, crop);
    shape.contents = remaining;
    // the plate's matte sits beside the primary (parent = the primary's parent) with the primary's transform, node space
    const matte = cropMatte(comp, layer, layer, matteId, `» ${nodeName(layer)} fill crop`, paths, geom.fillRule);
    insertAt(comp, index + 1, plate);
    insertAt(comp, index + 1, matte);
  }
  report(doc, d, `"${nodeName(layer)}": a paint the shape builder cannot express was rasterized and matted by the fill geometry`, { asset: asset?.id });
}

// ------------------------------------------------------------------------------------------------ frame paints and footage

/** Where a container's subtree sits in its comp: the top-most and bottom-most descendant indexes. */
function subtreeRange(comp: Comp, holder: Layer): { top: number; bottom: number } {
  const ids = new Set(descendants(comp, holder.id).map((l) => l.id));
  const own = indexOf(comp, holder.id);
  let top = Infinity;
  let bottom = -Infinity;
  comp.layers.forEach((l, k) => {
    if (ids.has(l.id)) {
      top = Math.min(top, k);
      bottom = Math.max(bottom, k);
    }
  });
  if (!Number.isFinite(top)) return { top: own + 1, bottom: own };
  return { top, bottom };
}

function applyFramePaints(doc: AeirProject, d: Kind<'framePaints'>): void {
  const { comp, layer } = target(doc, d);
  if (layer.kind !== 'shape') throw new PlanError('PLAN_INVALID_DECISION', `framePaints on ${layer.id}: the holder is not a shape layer`);
  const root = isRootHolder(comp, layer);
  const name = root ? comp.name : nodeName(layer);
  const isFill = (it: ShapeItem): boolean => it.kind === 'fill' || it.kind === 'gradientFill';
  const isStroke = (it: ShapeItem): boolean => it.kind === 'stroke' || it.kind === 'gradientStroke';
  const made: string[] = [];
  if (d.params.stroke !== undefined) {
    // 10.11: a frame with per-side weights draws its border as one helper named '» name border'
    const word = layer.origin?.figma?.individualStrokeWeights !== undefined ? 'border' : 'stroke';
    const base = baseFrom(layer, d.params.stroke, uniqueName(comp, `» ${name} ${word}`), 'framestroke', LABEL.helper);
    base.helperOf = layer.id;
    base.parent = layer.id;
    const origin = helperOrigin(layer);
    if (origin !== undefined) {
      if (origin.figma && origin.figma.strokeAlign === undefined && FRAME_LIKE.has(origin.figma.type)) origin.figma.strokeAlign = 'INSIDE';
      base.origin = origin;
    }
    const stroke = shapeLayer(base, removeItems(clone(layer.contents), isFill));
    // Figma draws frame strokes above the children (10.8): directly above the top-most descendant, or the comp's top for the main frame
    const at = root ? 0 : subtreeRange(comp, layer).top;
    insertAt(comp, at, stroke);
    made.push(stroke.id);
  }
  if (d.params.bg !== undefined) {
    const base = baseFrom(layer, d.params.bg, uniqueName(comp, `» ${name} bg`), 'bg', LABEL.bg);
    base.helperOf = layer.id;
    base.parent = layer.id;
    const bg = shapeLayer(base, removeItems(clone(layer.contents), isStroke));
    insertAt(comp, subtreeRange(comp, layer).bottom + 1, bg);
    made.push(bg.id);
    layer.contents = removeItems(layer.contents, (it) => isFill(it) || isStroke(it));
  } else {
    layer.contents = removeItems(layer.contents, isStroke);
  }
  report(doc, d, `"${name}": ${d.params.bg !== undefined ? 'fills became a bottom bg layer' : 'fills stay on the background'}${d.params.stroke !== undefined ? ', strokes a top stroke layer' : ''}`, { layers: made });
}

function applyFrameFootage(doc: AeirProject, d: Kind<'frameFootage'>, opts: ApplyOptions): void {
  const { comp, index, layer } = target(doc, d);
  if (layer.kind !== 'shape') throw new PlanError('PLAN_INVALID_DECISION', `frameFootage on ${layer.id}: the holder is not a shape layer`);
  // unlike rasterize, a frame whose fills could not be rasterized still gets its structure, on placeholder footage
  const asset = assetOf(doc, d.params.asset, d, { simulate: true });
  const root = isRootHolder(comp, layer);
  const name = root ? comp.name : nodeName(layer);
  const [w, h] = nodeSize(layer);
  if (asset === null && !opts.simulate) doc.report.push(planItem('loss', 'IMAGE_RASTERIZED', layer.id, `"${name}": the image-filled frame has no rasterized asset; placeholder footage stands in for its fills`));
  const px = assetPixels(doc, asset, w, h, doc.meta.pixelScale);
  const footageId = ensureFootage(doc, derivedId('footage', layer.id, 'frame'), `${name} bg`, asset, px);
  // the raster covers the frame rectangle: image px to frame px
  const placement: ImageCrop['placement'] = [w / px[0], 0, 0, h / px[1], 0, 0];
  const inv = invert(placement as Mat);
  const geometry = frameGeometry(layer).map((p) => transformPath(p, inv));
  const crop: ImageCrop = { ...clone(d.params.crop), placement, maskPath: geometry[0] as BezierPath };
  const nonImage = removeItems(clone(layer.contents), (it) => it.kind === 'stroke' || it.kind === 'gradientStroke' || isImagePaint(it));
  const matteId = derivedId('crop', layer.id, 'frame');
  const anchor: Vec2 = [px[0] / 2, px[1] / 2];
  let footageLayer: FootageLayer;
  if (root) {
    // the main frame's background holder itself becomes the footage layer (it keeps its id and lock)
    const base = clone(layer) as unknown as LayerBase & Record<string, unknown>;
    delete base.kind;
    delete base.contents;
    footageLayer = footageFrom({ ...(base as LayerBase), ae: { ...clone(layer.ae) }, transform: transformOf(mul(layerMatrix0(layer), placement as Mat), anchor) }, footageId, crop);
    comp.layers[index] = footageLayer;
  } else {
    const base = baseFrom(layer, derivedId('frame-bg', layer.id), uniqueName(comp, `» ${name} bg`), 'bg', LABEL.bg);
    base.helperOf = layer.id;
    base.parent = layer.id;
    base.transform = transformOf(placement as Mat, anchor);
    footageLayer = footageFrom(base, footageId, crop);
    insertAt(comp, subtreeRange(comp, layer).bottom + 1, footageLayer);
  }
  const at = indexOf(comp, footageLayer.id);
  if (crop.by === 'matte') {
    footageLayer.crop = { ...crop, matteLayer: matteId };
    footageLayer.matte = { source: matteId, type: 'ALPHA' };
    insertAt(comp, at, cropMatte(comp, footageLayer, footageLayer, matteId, `» ${name} crop`, geometry, 1));
  }
  if (d.params.bgLayer !== undefined) {
    const base = baseFrom(layer, d.params.bgLayer, uniqueName(comp, `» ${name} fill`), 'bg', LABEL.bg);
    if (root) {
      // beside the converted holder: same parent and the holder's node-space transform
      base.helperOf = footageLayer.id;
      if (layer.parent !== undefined) base.parent = layer.parent;
      base.transform = copiedTransform(layer);
    } else {
      base.helperOf = layer.id;
      base.parent = layer.id;
    }
    insertAt(comp, indexOf(comp, footageLayer.id) - (crop.by === 'matte' ? 1 : 0), shapeLayer(base, nonImage));
  }
  if (!root) (layer as ShapeLayer).contents = removeItems((layer as ShapeLayer).contents, (it) => it.kind === 'fill' || it.kind === 'gradientFill');
  report(doc, d, `"${name}": the image fill became a bottom footage layer cropped by the frame`, { asset: asset?.id, nodeId: layer.origin?.figma?.nodeId });
}

// ------------------------------------------------------------------------------------------------ strokes

const isFillItem = (it: ShapeItem): boolean => it.kind === 'fill' || it.kind === 'gradientFill';
const isStrokeItem = (it: ShapeItem): boolean => it.kind === 'stroke' || it.kind === 'gradientStroke';

function setStrokeTrick(layer: Layer, trick: 'coverInner' | 'mask' | 'helper' | 'perSide'): void {
  if (layer.origin?.figma !== undefined) layer.origin.figma.strokeTrick = trick;
}

function fillMatte(comp: Comp, primary: Layer, contents: ShapeItem[], fillRule: 1 | 2): ShapeLayer {
  const id = derivedId('fill-matte', primary.id);
  const base = baseFrom(primary, id, uniqueName(comp, `▨ ${nodeName(primary)} fill`), 'matte', LABEL.matte);
  base.ae.shy = true;
  base.helperOf = primary.id;
  if (primary.parent !== undefined) base.parent = primary.parent;
  base.transform = copiedTransform(primary);
  return shapeLayer(base, opaqueFillContents(contents, fillRule, `${id}#`));
}

function applyStroke(doc: AeirProject, d: Kind<'stroke'>): void {
  const { comp, index, layer } = target(doc, d);
  if (layer.kind !== 'shape') throw new PlanError('PLAN_INVALID_DECISION', `stroke on ${layer.id}: not a shape layer`);
  const name = nodeName(layer);
  const masks = d.params.masks;
  const geom = strokeGeometry(layer.contents);
  switch (d.params.construction) {
    case 'center':
      report(doc, d, `"${name}": the stroke stays centred (open path or no fill geometry)`, { align: layer.origin?.figma?.strokeAlign });
      return;
    case 'coverInner':
      layer.contents = doubleStrokes(coverInnerOrder(layer.contents));
      setStrokeTrick(layer, 'coverInner');
      report(doc, d, `"${name}": OUTSIDE stroke as a 2x stroke drawn below the opaque fill`);
      return;
    case 'a-mask': {
      layer.contents = doubleStrokes(layer.contents);
      if (masks !== undefined && masks.length > 0) {
        layer.masks.push(...clone(masks));
        setStrokeTrick(layer, 'mask');
        report(doc, d, `"${name}": INSIDE stroke as a 2x stroke clipped by ${masks.length} same-layer mask(s) from the fill geometry`);
      } else {
        const matte = fillMatte(comp, layer, layer.contents, geom.fillRule);
        layer.matte = { source: matte.id, type: 'ALPHA' };
        setStrokeTrick(layer, 'mask');
        insertAt(comp, index, matte);
        report(doc, d, `"${name}": INSIDE stroke clipped by a duplicated fill used as an alpha matte (the fill geometry's containment is ambiguous)`);
      }
      return;
    }
    case 'a-helper': {
      const fills = paintsOf(layer.contents).fills.length;
      if (fills === 0) {
        // stroke-only node: the complement masks go on the layer itself
        layer.contents = doubleStrokes(layer.contents);
        setStrokeTrick(layer, 'helper');
        if (masks !== undefined && masks.length > 0) {
          layer.masks.push(...clone(masks));
        } else {
          const matte = fillMatte(comp, layer, layer.contents, geom.fillRule);
          layer.matte = { source: matte.id, type: 'ALPHA_INVERTED' };
          insertAt(comp, index, matte);
        }
        report(doc, d, `"${name}": OUTSIDE stroke on a stroke-only node as a 2x stroke outside the fill geometry`);
        return;
      }
      const id = derivedId('stroke', layer.id);
      const base = baseFrom(layer, id, uniqueName(comp, `» ${name} stroke`), 'stroke', LABEL.helper);
      base.helperOf = layer.id;
      base.parent = layer.id;
      const origin = helperOrigin(layer, 'helper');
      if (origin !== undefined) base.origin = origin;
      const helper = shapeLayer(base, doubleStrokes(removeItems(clone(layer.contents), isFillItem)));
      layer.contents = removeItems(layer.contents, isStrokeItem);
      insertAt(comp, index, helper);
      if (masks !== undefined && masks.length > 0) {
        helper.masks = clone(masks);
      } else {
        const matte = fillMatte(comp, layer, layer.contents, geom.fillRule);
        helper.matte = { source: matte.id, type: 'ALPHA_INVERTED' };
        insertAt(comp, index, matte);
      }
      report(doc, d, `"${name}": OUTSIDE stroke on a translucent or blended fill as a stroke-only helper layer`, { helper: id });
      return;
    }
    case 'per-side':
      return applyPerSide(doc, d, comp, index, layer);
  }
}

function applyPerSide(doc: AeirProject, d: Kind<'stroke'>, comp: Comp, index: number, layer: ShapeLayer): void {
  const weights = layer.origin?.figma?.individualStrokeWeights ?? { top: 0, right: 0, bottom: 0, left: 0 };
  const align = layer.origin?.figma?.strokeAlign ?? 'INSIDE';
  const geom = allGeometry(layer.contents);
  const b = pathBounds(geom.subpaths.map((s) => s.path)) ?? { x0: 0, y0: 0, x1: nodeSize(layer)[0], y1: nodeSize(layer)[1] };
  const { top: t, right: r, bottom: bo, left: l } = weights;
  // straight bands; top and bottom span the corners, left and right fill between them, so no area is painted twice
  const out = align === 'OUTSIDE' ? 1 : align === 'CENTER' ? 0.5 : 0;
  const x0 = b.x0 - l * out;
  const x1 = b.x1 + r * out;
  const y0 = b.y0 - t * out;
  const y1 = b.y1 + bo * out;
  const bands: [number, number, number, number][] = [];
  if (t > 0) bands.push([x0, y0, x1, y0 + t]);
  if (bo > 0) bands.push([x0, y1 - bo, x1, y1]);
  if (l > 0) bands.push([x0, y0 + t, x0 + l, y1 - bo]);
  if (r > 0) bands.push([x1 - r, y0 + t, x1, y1 - bo]);
  const strokes = paintsOf(layer.contents).strokes;
  const first = strokes[0];
  let color: Animated<RGB> = { k: [0, 0, 0] };
  let opacity: Animated<number> = { k: 100 };
  if (first !== undefined) {
    opacity = clone(first.opacity);
    if (first.kind === 'stroke') color = clone(first.color);
    else color = { k: clone(first.stops.color[0]?.rgb ?? [0, 0, 0]) };
  }
  const id = derivedId('border', layer.id);
  const fill: FillItem = { kind: 'fill', id: `${id}#fill`, name: 'Fill 1', enabled: true, color, opacity, fillRule: 1 };
  const rects: ShapeItem[] = bands.map(([a, c, e, f], n) => ({
    kind: 'rect',
    id: `${id}#band-${n + 1}`,
    name: `Band ${n + 1}`,
    enabled: true,
    size: { k: [e - a, f - c] },
    position: { k: [(a + e) / 2, (c + f) / 2] },
    roundness: { k: 0 },
    direction: 1,
  }));
  const border = [group(`${id}#group`, 'Border', [...rects, fill])];
  const trick = align === 'OUTSIDE' ? 'helper' : 'perSide';
  if (paintsOf(layer.contents).fills.length === 0) {
    // a stroke-only layer (a frame's stroke helper) becomes the border itself
    layer.contents = border;
    if (d.params.masks !== undefined) layer.masks.push(...clone(d.params.masks));
    setStrokeTrick(layer, trick);
  } else {
    const base = baseFrom(layer, id, uniqueName(comp, `» ${nodeName(layer)} border`), 'stroke', LABEL.helper);
    base.helperOf = layer.id;
    base.parent = layer.id;
    const origin = helperOrigin(layer, trick);
    if (origin !== undefined) base.origin = origin;
    const helper = shapeLayer(base, border);
    if (d.params.masks !== undefined) helper.masks = clone(d.params.masks);
    layer.contents = removeItems(layer.contents, isStrokeItem);
    setStrokeTrick(layer, 'perSide');
    insertAt(comp, index, helper);
  }
  report(doc, d, `"${nodeName(layer)}": per-side stroke weights as filled bands in a border helper`, { weights, align });
}

// ------------------------------------------------------------------------------------------------ crops

function applyCrop(doc: AeirProject, d: Kind<'crop'>): void {
  const { comp, index, layer } = target(doc, d);
  if (layer.kind !== 'footage' || layer.crop === undefined) throw new PlanError('PLAN_INVALID_DECISION', `crop on ${layer.id}: not a cropped footage layer`);
  const name = nodeName(layer);
  const crop = layer.crop;
  crop.by = d.params.by;
  crop.placement = clone(d.params.placement);
  const region = cropRegion(doc, layer);
  if (d.params.by === 'matte') {
    const matteId = d.params.matteLayer ?? derivedId('crop', layer.id);
    crop.matteLayer = matteId;
    layer.matte = { source: matteId, type: 'ALPHA' };
    // the matte shares the image's static transform, so its path is the crop region in image pixels; it never follows a pan
    insertAt(comp, index, cropMatte(comp, layer, layer, matteId, `» ${name} crop`, [region], 1));
    report(doc, d, `"${name}": cropped by a "» ${name} crop" matte beside the image (the image can pan under it)`);
  } else if (d.params.by === 'mask') {
    if (crop.maskPath === undefined) crop.maskPath = region;
    delete crop.matteLayer;
    report(doc, d, `"${name}": cropped by a same-layer mask`);
    if (transformKeyed(layer)) doc.report.push(planItem('warn', 'CROP_MOVES_WITH_LAYER', layer.id, `"${name}": the crop is a mask on the image, so it moves with the image's keyed transform`));
  } else {
    delete crop.matteLayer;
  }
}

/**
 * The crop region in the image's pixel space: crop.maskPath when the importer gave it, else the node rectangle (its Figma
 * box at the document's pixel scale, with its corner radii) through the inverse placement.
 */
function cropRegion(doc: AeirProject, layer: FootageLayer): BezierPath {
  const crop = layer.crop as ImageCrop;
  if (crop.maskPath !== undefined) return clone(crop.maskPath);
  const box = layer.origin?.figma?.absoluteBoundingBox;
  const ps = doc.meta.pixelScale;
  const footage = doc.footage.find((f) => f.id === layer.footage);
  if (box === undefined || box === null) {
    const fw = footage?.source.width ?? 1;
    const fh = footage?.source.height ?? 1;
    return roundRectPath(0, 0, fw, fh, [0, 0, 0, 0]);
  }
  return transformPath(roundRectPath(0, 0, box.width * ps, box.height * ps, layer.origin?.figma?.cornerRadii?.map((r) => r * ps) as [number, number, number, number] ?? [0, 0, 0, 0]), invert(crop.placement as Mat));
}

// ------------------------------------------------------------------------------------------------ opacity and bundles

function applyGroupOpacity(doc: AeirProject, d: Kind<'groupOpacity'>): void {
  const { layer } = target(doc, d);
  if (layer.kind !== 'shape') throw new PlanError('PLAN_INVALID_DECISION', `groupOpacity on ${layer.id}: not a shape layer`);
  const only = layer.contents.length === 1 ? layer.contents[0] : undefined;
  // keys on the root group are an earlier motion pass's opacity, which this one replaces; a static value there is the node's
  // own, under which the new opacity goes in a wrapping group
  const free = only !== undefined && only.kind === 'group' && (!opacityActive(only.transform.opacity) || isKeyed(only.transform.opacity));
  const root = free ? (only as ShapeGroup) : undefined;
  if (root !== undefined) {
    root.transform.opacity = clone(layer.opacity);
  } else {
    let id = `${layer.id}#opacity`;
    for (let n = 2; JSON.stringify(layer.contents).includes(`"${id}"`); n++) id = `${layer.id}#opacity-${n}`;
    layer.contents = [group(id, nodeName(layer), layer.contents, clone(layer.opacity))];
  }
  layer.opacity = { k: 100 };
  report(doc, d, `"${nodeName(layer)}": node opacity on the root group (atomic, measured p05)`, { value: d.params.value });
}

function applyHelperBundle(doc: AeirProject, d: Kind<'helperBundle'>): void {
  const { comp, layer } = target(doc, d);
  // a record of the bundle (the motion API fans opacity and blend out to its non-matte helpers, 7.2); a helper that lost its
  // link gets it back, and one without a parent gets the parent the decisions row Importer helper layers gives it: the
  // primary for a non-matte helper, the primary's parent for a matte. Existing parents are never changed.
  for (const id of d.params.helpers) {
    const h = comp.layers.find((l) => l.id === id);
    if (h === undefined) continue;
    if (h.helperOf === undefined) h.helperOf = layer.id;
    if (h.parent === undefined) {
      if (!isMatteRole(h)) h.parent = layer.id;
      else if (layer.parent !== undefined) h.parent = layer.parent;
    }
  }
  report(doc, d, `"${nodeName(layer)}" and ${d.params.helpers.length} helper(s) form one bundle`);
}

// ------------------------------------------------------------------------------------------------ precomps

interface PrecomposeSpec {
  d: PlanDecision;
  members: string[];
  size: Vec2;
  offset: Vec2;
  anchor?: Vec2; // container targets: the precomp layer's anchor; bundles: the precomp's centre
  ct: boolean;
  clipMask?: BezierPath;
  move: { opacity: boolean; blend: boolean; effects: boolean };
  matte?: { source: string; type: 'ALPHA' | 'ALPHA_INVERTED' | 'LUMA' | 'LUMA_INVERTED' };
  lift?: boolean; // the precomp layer takes the primary's whole transform (planner.ts, isolateBundle)
}

function precompsFolder(doc: AeirProject, comp: Comp): string | undefined {
  const main = doc.comps[0];
  const parent = main?.folder ?? comp.folder;
  if (parent === undefined) return undefined;
  const id = derivedId('folder', 'Precomps', parent);
  if (!doc.folders.some((f) => f.id === id)) {
    const folder: Folder = { id, name: 'Precomps', parent };
    doc.folders.push(folder);
  }
  return id;
}

/** A canonical form of a subtree (ids, names and origins dropped, references by position) for component sharing. */
export function subtreeSignature(layers: Layer[], rootId: string, size: Vec2): string {
  const pos = new Map<string, number>(layers.map((l, k) => [l.id, k]));
  const ref = (id: string | undefined): string | number | undefined => (id === undefined ? undefined : id === rootId ? 'root' : (pos.get(id) ?? 'out'));
  const strip = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(strip);
    if (v === null || typeof v !== 'object') return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'id' || k === 'name' || k === 'figmaName' || k === 'origin' || k === 'comment') continue;
      out[k] = strip(x);
    }
    return out;
  };
  const norm = layers.map((l) => {
    const s = strip(l) as Record<string, unknown>;
    s.parent = ref(l.parent);
    s.helperOf = ref(l.helperOf);
    if (l.matte !== undefined) s.matte = { source: ref(l.matte.source), type: l.matte.type };
    if (l.kind === 'footage' && l.crop?.matteLayer !== undefined) (s.crop as Record<string, unknown>).matteLayer = ref(l.crop.matteLayer);
    return s;
  });
  return sha256(canonical({ size, layers: norm }));
}

/** The comp id of a precomp; component precomps in shared mode use the component id and the subtree signature. */
function precompCompId(d: PlanDecision, layer: Layer, memberLayers: Layer[], size: Vec2): { id: string; shared: boolean } {
  if (d.reason === 'COMPONENT_PRECOMP') {
    const componentId = layer.origin?.figma?.componentId ?? layer.origin?.figma?.nodeId ?? layer.id;
    return { id: derivedId('component', componentId, subtreeSignature(memberLayers, layer.id, size)), shared: true };
  }
  return { id: derivedId('comp', layer.id), shared: false };
}

/** Whether the layer or anything it hangs from has a keyed transform. */
function chainKeyed(comp: Comp, layer: Layer): boolean {
  const seen = new Set<string>();
  for (let l: Layer | undefined = layer; l !== undefined && !seen.has(l.id); l = comp.layers.find((x) => x.id === l?.parent)) {
    seen.add(l.id);
    if (transformKeyed(l)) return true;
  }
  return false;
}

/** Comp-space origin facts for a new precomp: the Figma box of its (0, 0) when the space it lifts is only translated. */
function compOrigin(doc: AeirProject, comp: Comp, space: string | undefined, offset: Vec2, size: Vec2, source: Layer): Origin | undefined {
  const figma = source.origin?.figma;
  if (figma === undefined) return undefined;
  const out = clone(figma);
  delete out.absoluteBoundingBox;
  delete out.absoluteRenderBounds;
  const root = comp.origin?.figma?.absoluteBoundingBox;
  let m: Mat | null = [1, 0, 0, 1, 0, 0];
  if (space !== undefined) {
    const s = comp.layers.find((l) => l.id === space);
    // frame 0 of a keyed chain is one place of many, not where the design has the space: a rig entering would move the box by its offset
    m = s === undefined || chainKeyed(comp, s) ? null : chainTo(comp, s, undefined, 0);
  }
  if (root && m !== null && isTranslation(m)) {
    const ps = doc.meta.pixelScale;
    const p = applyMat(m, offset);
    out.absoluteBoundingBox = { x: root.x + p[0] / ps, y: root.y + p[1] / ps, width: size[0] / ps, height: size[1] / ps };
  }
  return { figma: out };
}

/** Lint compares a precomp layer's box (the nested comp) with the node's Figma box; when they differ by design, drop the box. */
function fitPrecompOrigin(doc: AeirProject, comp: Comp, layer: PrecompLayer, nested: Comp): void {
  const box = layer.origin?.figma?.absoluteBoundingBox;
  if (box === undefined || box === null || layer.origin?.figma === undefined) return;
  const root = comp.origin?.figma?.absoluteBoundingBox;
  const m = chainTo(comp, layer, undefined, 0);
  let keep = false;
  if (root && m !== null) {
    const ps = doc.meta.pixelScale;
    const pts = [
      [0, 0],
      [nested.width, 0],
      [nested.width, nested.height],
      [0, nested.height],
    ].map((p) => applyMat(m, p as Vec2));
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const want = [(box.x - root.x) * ps, (box.y - root.y) * ps, (box.x - root.x + box.width) * ps, (box.y - root.y + box.height) * ps];
    const got = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    keep = got.every((v, k) => Math.abs(v - (want[k] as number)) <= 0.05);
  }
  if (!keep) delete layer.origin.figma.absoluteBoundingBox;
}

function precompose(doc: AeirProject, spec: PrecomposeSpec): { layer: PrecompLayer; comp: Comp } {
  const { d } = spec;
  const { comp, layer: tgt } = target(doc, d);
  const container = isContainer(tgt) && !spec.members.includes(tgt.id);
  const set = new Set<string>(spec.members);
  if (container) for (const l of descendants(comp, tgt.id)) set.add(l.id);
  // closure: helpers and children of members move with them
  let grew = true;
  while (grew) {
    grew = false;
    for (const l of comp.layers) {
      if (set.has(l.id) || (container && l.id === tgt.id)) continue;
      if ((l.parent !== undefined && set.has(l.parent)) || (l.helperOf !== undefined && set.has(l.helperOf))) {
        set.add(l.id);
        grew = true;
      }
    }
  }
  const isolating = d.reason === 'ISOLATE_AUTO';
  // a matte goes where its primary goes: a primary a script parented away left its matte under this container
  const strays = new Map<string, { transform: LayerBase['transform']; parent: string | undefined }>();
  if (isolating && container) {
    for (const h of comp.layers.filter((l) => set.has(l.id) && l.helperOf !== undefined)) {
      const primary = primaryOf(comp, h);
      if (primary === undefined || primary.id === tgt.id || set.has(primary.id)) continue;
      const transform = restIn(comp, h, primary.parent);
      if (transform === undefined) continue;
      strays.set(h.id, { transform, parent: primary.parent });
      set.delete(h.id);
    }
  }
  // background-blur plates stay in this comp (an adjustment layer only blurs what is below it in its own comp) when their
  // placement can be re-expressed in the bundle's parent space; otherwise they move in with their node
  const plateMoves = new Map<string, LayerBase['transform'] | null>();
  if (container) {
    // the container's own plates blur the backdrop behind the container, which stays in this comp
    for (const plate of comp.layers.filter((l) => set.has(l.id) && l.role === 'bgblur' && l.kind === 'adjustment' && l.helperOf === tgt.id && l.parent === tgt.id)) {
      if (transformKeyed(plate) && (spec.offset[0] !== 0 || spec.offset[1] !== 0)) continue;
      const shifted = clone(plate);
      translateLayer(shifted, [-spec.offset[0], -spec.offset[1]]);
      plateMoves.set(plate.id, shifted.transform);
      set.delete(plate.id);
    }
  } else {
    for (const plate of comp.layers.filter((l) => set.has(l.id) && l.role === 'bgblur' && l.kind === 'adjustment')) {
      const tops = comp.layers.filter((l) => set.has(l.id) && l.role !== 'bgblur' && (l.parent === undefined || !set.has(l.parent)));
      const moved = plateTransform(comp, plate, set, tops[0]?.parent);
      if (moved !== undefined) {
        plateMoves.set(plate.id, moved);
        set.delete(plate.id);
      }
    }
  }
  const memberLayers = comp.layers.filter((l) => set.has(l.id));
  if (memberLayers.length === 0 && !container) throw new PlanError('PLAN_INVALID_DECISION', `${d.kind} on ${d.target}: no members`);
  let space: string | undefined = container ? tgt.id : undefined;
  const tops = memberLayers.filter((l) => l.parent === undefined || !set.has(l.parent));
  if (!container) {
    const parents = new Set(tops.map((l) => l.parent ?? ''));
    if (parents.size > 1 && !isolating) throw new PlanError('PLAN_INVALID_DECISION', `${d.kind} on ${d.target}: the members do not share one parent space`);
    space = (tops.find((l) => l.id === tgt.id) ?? tops[0])?.parent;
  }
  // a matte a script left in its old parent's space when it re-parented the primary (nothing else differs): at frame 0 it
  // says where it is in the members' space, and it is a member from there on
  const rebased = new Map<string, LayerBase['transform']>();
  if (isolating && !spec.lift) {
    for (const l of tops.filter((x) => x.parent !== space)) {
      const transform = restIn(comp, l, space);
      if (transform !== undefined) rebased.set(l.id, transform);
      else if (!container) throw new PlanError('PLAN_INVALID_DECISION', `${d.kind} on ${d.target}: "${nodeName(l)}" is keyed or skewed outside the members' parent space`);
    }
  }
  const removed = new Set(set);
  if (container) removed.add(tgt.id);
  const topIndex = Math.min(...comp.layers.map((l, k) => (removed.has(l.id) ? k : Infinity)));
  const bottomIndex = Math.max(...comp.layers.map((l, k) => (removed.has(l.id) ? k : -Infinity)));
  const size: Vec2 = [Math.max(1, Math.ceil(spec.size[0] - 1e-6)), Math.max(1, Math.ceil(spec.size[1] - 1e-6))];
  const { id: compId, shared } = precompCompId(d, tgt, memberLayers, size);
  const existing = doc.comps.find((c) => c.id === compId);
  const dropped: string[] = [];
  // a bundle whose primary is matted from outside (a mask consumer isolated at the motion stage) hands that matte to the
  // precomp layer; members matted by the same layer simply lose it, any other outside matte is reported
  const outsideMatte = !container && tgt.matte !== undefined && !set.has(tgt.matte.source) ? clone(tgt.matte) : undefined;
  if (existing === undefined || !shared) {
    const layers = memberLayers.map((l) => {
      const c = clone(l);
      // the keys a guide or a primary fanned out to its helpers (7.2) are on the precomp layer now: left here they fade twice
      if (isolating && primaryOf(comp, l)?.id === tgt.id && !isMatteRole(l) && l.id !== tgt.id) {
        if (spec.move.opacity && sameTrack(l.opacity, tgt.opacity)) c.opacity = { k: 100 };
        if (spec.move.blend && l.blend === tgt.blend) c.blend = 'NORMAL';
      }
      if (c.parent === undefined || !set.has(c.parent)) {
        delete c.parent;
        if (spec.lift === true) restPose(c, spec.offset);
        else {
          const transform = rebased.get(c.id);
          if (transform !== undefined) c.transform = clone(transform);
          translateLayer(c, [-spec.offset[0], -spec.offset[1]]);
        }
      }
      if (c.helperOf !== undefined && !set.has(c.helperOf)) delete c.helperOf;
      if (c.matte !== undefined && !set.has(c.matte.source)) {
        if (outsideMatte === undefined || c.matte.source !== outsideMatte.source) dropped.push(c.id);
        delete c.matte;
      }
      if (!container && c.id === tgt.id) {
        delete c.isolate;
        if (spec.move.opacity) c.opacity = { k: 100 };
        if (spec.move.blend) c.blend = 'NORMAL';
        if (spec.move.effects) {
          c.effects = [];
          c.styles = [];
        }
        if (spec.lift === true) c.markers = [];
      }
      return c;
    });
    // 10.3: a comp is named after its node's Figma name (not the collision-suffixed layer name of the flat import stack);
    // a shared component comp after the component itself when the component node is in the scene
    const want = tgt.origin?.figma?.name ?? nodeName(tgt);
    const compName = shared ? componentName(doc, tgt) ?? want : want;
    // helpers built for the node carry its suffixed name (» Icon Slot (2) bg); inside the comp nothing collides
    if (want !== tgt.name) {
      for (const c of layers) if (c.name.startsWith(`» ${tgt.name} `)) c.name = `» ${want} ${c.name.slice(`» ${tgt.name} `.length)}`;
    }
    const nested: Comp = {
      id: compId,
      name: compName,
      width: size[0],
      height: size[1],
      fps: comp.fps,
      durationFrames: comp.durationFrames,
      bgColor: clone(comp.bgColor),
      hideShyLayers: true,
      layers,
      markers: [],
    };
    const folder = precompsFolder(doc, comp);
    if (folder !== undefined) nested.folder = folder;
    if (comp.workArea !== undefined) nested.workArea = clone(comp.workArea);
    if (shared) nested.comment = `componentId ${tgt.origin?.figma?.componentId ?? tgt.origin?.figma?.nodeId ?? tgt.id}`;
    const origin = compOrigin(doc, comp, space, spec.offset, size, tgt);
    if (origin !== undefined) nested.origin = origin;
    if (spec.lift === true) delete origin?.figma?.absoluteBoundingBox; // the comp is the primary's local space, which moves
    if (existing !== undefined) doc.comps[doc.comps.indexOf(existing)] = nested;
    else doc.comps.push(nested);
  }
  const nested = doc.comps.find((c) => c.id === compId) as Comp;
  if (existing !== undefined && shared) {
    // this instance reuses a comp built from another instance (or the component): its own nodes have no layers, so say
    // which layer of the shared comp each of them resolves to (identity lookups by those node ids land there)
    const resolvesTo: Record<string, string> = {};
    memberLayers.forEach((m, k) => {
      const there = nested.layers[k];
      if (there) resolvesTo[m.origin?.figma?.nodeId ?? m.id] = there.id;
    });
    doc.report.push(planItem('info', 'COMPONENT_PRECOMP', tgt.id, `"${nodeName(tgt)}" shares the comp "${nested.name}" (${nested.comment ?? 'component'}); its ${memberLayers.length} node(s) resolve to that comp's layers`, { comp: nested.id, resolvesTo }));
  }
  // the precomp layer
  let pl: PrecompLayer;
  if (container) {
    const base = clone(tgt) as unknown as LayerBase & Record<string, unknown>;
    for (const k of ['kind', 'contents', 'isolate']) delete base[k];
    const ae = { ...clone(tgt.ae), label: LABEL.precomp, guide: false };
    delete ae.collapse;
    pl = {
      ...(base as LayerBase),
      kind: 'precomp',
      comp: compId,
      ae,
      transform: { ...clone(tgt.transform), anchor: isKeyed(tgt.transform.anchor) ? shiftedAnchor(tgt, spec.offset) : { k: clone(spec.anchor ?? [size[0] / 2, size[1] / 2]) } },
      masks: [],
    };
    if (isGuideLayer(tgt)) {
      // a guide handle promoted at the motion stage: the precomp renders, so it is visible unless the Figma node was hidden
      const hidden = tgt.origin?.figma?.visible === false;
      pl.ae.enabled = !hidden;
      pl.ae.shy = hidden;
      pl.name = nodeName(tgt);
      if (pl.figmaName === pl.name) delete pl.figmaName;
    }
    if (tgt.matte !== undefined) pl.matte = clone(tgt.matte);
  } else {
    const id = derivedId('precomp-layer', tgt.id);
    const base = baseFrom(tgt, id, nodeName(tgt), 'group', LABEL.precomp);
    base.ae.shy = tgt.ae.shy;
    base.ae.enabled = tgt.ae.enabled;
    if (space !== undefined) base.parent = space;
    // an isolated bundle pivots where its primary did (10.8), a bundle precomp of any other reason on its centre
    const pivot: Vec2 = isolating && spec.anchor !== undefined ? spec.anchor : [size[0] / 2, size[1] / 2];
    base.transform = { anchor: { k: pivot }, position: { k: [spec.offset[0] + pivot[0], spec.offset[1] + pivot[1]] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
    if (spec.lift === true) {
      const t = clone(tgt.transform);
      base.transform = { anchor: shiftedAnchor(tgt, spec.offset), position: t.position, scale: t.scale, rotation: t.rotation };
      base.markers = clone(tgt.markers);
    }
    if (spec.move.opacity) base.opacity = clone(tgt.opacity);
    if (spec.move.blend) base.blend = tgt.blend;
    if (spec.move.effects) {
      base.effects = clone(tgt.effects);
      base.styles = clone(tgt.styles);
    }
    const origin = tgt.origin !== undefined ? clone(tgt.origin) : undefined;
    if (origin !== undefined) base.origin = origin;
    pl = { ...base, kind: 'precomp', comp: compId };
  }
  if (isolating) {
    // the members keep composition time (3.1): nested time is comp time only on a precomp layer at 0, unstretched, that
    // spans them all
    pl.startTime = 0;
    delete pl.stretch;
    pl.inPoint = Math.min(pl.inPoint, ...memberLayers.map((l) => l.inPoint));
    pl.outPoint = Math.max(pl.outPoint, ...memberLayers.map((l) => l.outPoint));
  }
  if (spec.ct) pl.ae.collapse = true;
  if (spec.clipMask !== undefined) {
    const mask: Mask = {
      id: `${pl.id}#clip`,
      name: 'Clip',
      mode: 'ADD',
      inverted: false,
      path: { k: clone(spec.clipMask) },
      opacity: { k: 100 },
      feather: { k: [0, 0] },
      expansion: { k: 0 },
      derivedFrom: 'clip',
    };
    pl.masks = [mask];
  }
  if (outsideMatte !== undefined) pl.matte = outsideMatte;
  if (spec.matte !== undefined) pl.matte = clone(spec.matte);
  for (const [id, t] of plateMoves) {
    const plate = comp.layers.find((l) => l.id === id) as Layer;
    if (t !== null) {
      plate.transform = t;
      // a container plate stays parented to the precomp layer (same id); a bundle plate moves to the bundle's parent space
      if (!container) {
        if (space !== undefined) plate.parent = space;
        else delete plate.parent;
      }
    }
    plate.helperOf = pl.id;
  }
  for (const [id, stray] of strays) {
    const h = comp.layers.find((l) => l.id === id) as Layer;
    h.transform = stray.transform;
    if (stray.parent !== undefined) h.parent = stray.parent;
    else delete h.parent;
  }
  // an isolated precomp goes where its bottom member was (P2-16), so what a script left between the members stays above the
  // frame's bg: the same stack the other reasons get when nothing is interleaved, since the members then sit together. Only
  // what paints counts as between, and a guide handle paints nothing, so a layer right under one is above the whole group.
  const firstMember = Math.min(...comp.layers.map((l, k) => (set.has(l.id) ? k : Infinity)));
  const between = isolating ? comp.layers.slice(firstMember, bottomIndex + 1).filter((l) => !removed.has(l.id) && l.role !== 'bgblur' && l.kind !== 'null' && l.ae.guide !== true) : [];
  let at = isolating ? comp.layers.slice(0, bottomIndex + 1).filter((l) => !removed.has(l.id)).length : topIndex;
  removeIds(comp, removed);
  if (isolating) dropped.push(...reattach(comp, removed, tgt, pl));
  // a layer pl now mattes has to stay below it
  const consumer = comp.layers.findIndex((l) => l.matte?.source === pl.id);
  if (consumer !== -1 && consumer < at) at = consumer;
  pl.name = uniqueName(comp, pl.name);
  insertAt(comp, at, pl);
  fitPrecompOrigin(doc, comp, pl, nested);
  for (const id of dropped) doc.report.push(planItem('warn', 'MATTE_PRECOMP', id, `a track matte from outside the precomp "${nested.name}" was dropped from ${id}`));
  if (between.length > 0) {
    const names = between.map((l) => l.name);
    doc.report.push(planItem('warn', 'ISOLATE_INTERLEAVED', pl.id, `"${pl.name}" went to the place of its bottom member, below ${names.length} layer(s) that sat between its members: ${names.join(', ')}; members that drew above them now draw below`, { layers: between.map((l) => l.id) }));
  }
  return { layer: pl, comp: nested };
}

/** The primary a helper belongs to, through helperOf; a layer with no helperOf is its own primary. */
function primaryOf(comp: Comp, layer: Layer): Layer | undefined {
  let cur: Layer | undefined = layer;
  const seen = new Set<string>();
  while (cur?.helperOf !== undefined && !seen.has(cur.id)) {
    seen.add(cur.id);
    const next: string = cur.helperOf;
    cur = comp.layers.find((l) => l.id === next);
  }
  return cur;
}

/** Two opacity tracks that say the same thing: the helper's copy of a fan-out differs from its primary's in nothing else that shows. */
function sameTrack(a: Animated<number>, b: Animated<number>): boolean {
  if (!isKeyed(a) || !isKeyed(b)) return !isKeyed(a) && !isKeyed(b) && a.k === b.k;
  return a.keys.length === b.keys.length && a.keys.every((key, i) => key.t === b.keys[i]?.t && key.v === b.keys[i]?.v);
}

/** The anchor of a precomp layer whose nested comp is the old local space less `offset`, keys included. */
function shiftedAnchor(layer: Layer, offset: Vec2): Animated<Vec2> {
  return mapAnimated(layer.transform.anchor, (a) => [a[0] - offset[0], a[1] - offset[1]]);
}

/**
 * The transform of a lifted member: nothing but the offset, so a point of its local space lands at local - offset in the
 * nested comp, whatever its anchor. Its keys are on the precomp layer. Text keeps its placement target with its position.
 */
function restPose(layer: Layer, offset: Vec2): void {
  const anchor = firstValue(layer.transform.anchor);
  const position: Vec2 = [anchor[0] - offset[0], anchor[1] - offset[1]];
  if (layer.kind === 'text' && layer.place !== undefined) {
    const was = layer.place.target.baseline;
    const delta: Vec2 = [position[0] - was[0], position[1] - was[1]];
    layer.place.target.baseline = position;
    if (layer.place.boxTopLeft !== undefined) layer.place.boxTopLeft = [layer.place.boxTopLeft[0] + delta[0], layer.place.boxTopLeft[1] + delta[1]];
  }
  layer.transform = { anchor: { k: anchor }, position: { k: position }, scale: { k: [100, 100] }, rotation: { k: 0 } };
}

/**
 * What still names a member from outside the new precomp. The primary's own name moves to the precomp layer; a Set Matte
 * effect takes the whole precomp as its source; anything else has no counterpart in this comp and loses the reference, so
 * it is reported rather than left dangling. Returns the ids that lost a track matte.
 */
function reattach(comp: Comp, removed: Set<string>, tgt: Layer, pl: PrecompLayer): string[] {
  const lost: string[] = [];
  const gone = (id: string): boolean => removed.has(id) && id !== pl.id;
  for (const l of comp.layers) {
    if (l.matte !== undefined && gone(l.matte.source)) {
      if (l.matte.source === tgt.id) l.matte.source = pl.id;
      else {
        delete l.matte;
        lost.push(l.id);
      }
    }
    if (l.kind === 'footage' && l.crop?.matteLayer !== undefined && gone(l.crop.matteLayer)) delete l.crop.matteLayer;
    for (const fx of l.effects) if (fx.kind === 'setMatte' && gone(fx.source)) fx.source = pl.id;
  }
  return lost;
}

/**
 * A static layer's transform in the space of `space` (a layer id, or undefined for comp space) at frame 0, or undefined when
 * the layer is keyed, the chain does not resolve or the result is skewed.
 */
function restIn(comp: Comp, layer: Layer, space: string | undefined): LayerBase['transform'] | undefined {
  if (transformKeyed(layer)) return undefined;
  const m = chainTo(comp, layer, undefined, 0);
  const holder = space === undefined ? undefined : comp.layers.find((l) => l.id === space);
  const s = holder === undefined ? ([1, 0, 0, 1, 0, 0] as Mat) : chainTo(comp, holder, undefined, 0);
  if (m === null || s === null) return undefined;
  return decompose(mul(invert(s), m), firstValue(layer.transform.anchor));
}

/** A local-to-parent matrix as anchor, position, rotation and scale, or undefined when it is singular or skewed. */
function decompose(m: Mat, anchor: Vec2): LayerBase['transform'] | undefined {
  const sx = Math.hypot(m[0], m[1]);
  if (sx < 1e-12) return undefined;
  const rot = Math.atan2(m[1], m[0]);
  const sy = (m[0] * m[3] - m[1] * m[2]) / sx;
  if (Math.abs(m[2] + Math.sin(rot) * sy) > 1e-9 || Math.abs(m[3] - Math.cos(rot) * sy) > 1e-9) return undefined;
  return { anchor: { k: anchor }, position: { k: applyMat(m, anchor) }, scale: { k: [sx * 100, sy * 100] }, rotation: { k: (rot * 180) / Math.PI } };
}

/**
 * Where a background-blur plate goes when its node moves into a bundle precomp: null keeps its transform (its parent stays
 * outside the bundle), a transform re-hangs it on the bundle's parent space with its static local-to-space matrix
 * decomposed back into anchor, position, rotation and scale, undefined means it cannot stay outside (a keyed or skewed
 * chain) and moves in with its node.
 */
function plateTransform(comp: Comp, plate: Layer, members: Set<string>, space: string | undefined): LayerBase['transform'] | null | undefined {
  if (plate.parent === undefined || !members.has(plate.parent)) return null;
  let cur: Layer | undefined = plate;
  while (cur !== undefined && cur.parent !== space) {
    if (transformKeyed(cur)) return undefined;
    const pid: string | undefined = cur.parent;
    cur = pid === undefined ? undefined : comp.layers.find((l) => l.id === pid);
  }
  const m = chainTo(comp, plate, space, 0);
  if (m === null) return undefined;
  return decompose(m, firstValue(plate.transform.anchor));
}

function hasNonNormalBlend(doc: AeirProject, comp: Comp, seen = new Set<string>()): boolean {
  if (seen.has(comp.id)) return false;
  seen.add(comp.id);
  for (const l of comp.layers) {
    if (l.blend !== 'NORMAL') return true;
    if (l.kind === 'shape' && JSON.stringify(l.contents).match(/"blend":"(?!NORMAL")/)) return true;
    if (l.kind === 'precomp') {
      const nested = doc.comps.find((c) => c.id === l.comp);
      if (nested !== undefined && hasNonNormalBlend(doc, nested, seen)) return true;
    }
  }
  return false;
}

function precompReport(doc: AeirProject, d: PlanDecision, layer: PrecompLayer, nested: Comp, ct: boolean, extra: Record<string, unknown> = {}): void {
  report(doc, d, `"${layer.name}" precomposed as "${nested.name}" (${nested.width}x${nested.height}, CT ${ct ? 'on' : 'off'})`, { comp: nested.id, ct, ...extra });
  const figma = layer.origin?.figma;
  if (figma?.blendMode === 'PASS_THROUGH' && !ct && hasNonNormalBlend(doc, nested)) {
    doc.report.push(planItem('info', 'PASS_THROUGH_AS_NORMAL', layer.id, `"${layer.name}" is PASS_THROUGH in Figma; the precomp isolates its children, so their blend modes no longer reach the layers below`));
  }
  if (layer.effects.length > 0 && FRAME_LIKE.has(figma?.type ?? '')) {
    const translucent = nested.layers.some((l) => opacityActive(l.opacity));
    const behind = (figma?.unknownFields as Record<string, unknown> | undefined)?.showShadowBehindNode === false;
    if (translucent || behind) {
      doc.report.push(planItem('warn', 'FRAME_EFFECT_APPROX', layer.id, `"${layer.name}": the frame's effects are applied to the composited content, which differs from Figma for translucent children or showShadowBehindNode false`));
    }
  }
}

function moveFor(reason: string): PrecomposeSpec['move'] {
  if (reason === 'GROUP_OPACITY_PRECOMP' || reason === 'ISOLATE_AUTO') return { opacity: true, blend: true, effects: false };
  if (reason === 'ISOLATION_PRECOMP') return { opacity: true, blend: true, effects: true };
  return { opacity: false, blend: false, effects: false };
}

function applyPrecomp(doc: AeirProject, d: Kind<'precomp'>): void {
  const { layer: pl, comp: nested } = precompose(doc, {
    d,
    members: d.params.members,
    size: d.params.size,
    offset: d.params.offset,
    anchor: d.params.anchor,
    ct: d.params.ct,
    move: moveFor(d.reason),
    ...(d.params.lift === true ? { lift: true } : {}),
  });
  precompReport(doc, d, pl, nested, d.params.ct, { offset: d.params.offset, ...(d.params.lift === true ? { lift: true } : {}) });
}

function applyClipPrecomp(doc: AeirProject, d: Kind<'clipPrecomp'>): void {
  const spec: PrecomposeSpec = { d, members: [], size: d.params.size, offset: [0, 0], anchor: d.params.anchor, ct: false, move: { opacity: false, blend: false, effects: false } };
  if (d.params.maskPath !== undefined) spec.clipMask = d.params.maskPath;
  const { layer: pl, comp: nested } = precompose(doc, spec);
  precompReport(doc, d, pl, nested, false, { mask: d.params.maskPath !== undefined ? `${pl.id}#clip` : undefined });
  // After Effects makes a comp at least 4 x 4 px (the runtime clamps, 40-project.jsx): a clip frame under 4 px shows a
  // 4 px window of its children in AE where Figma shows less, or nothing at all for a zero-area frame
  const [w, h] = d.params.size;
  if (w < 4 || h < 4) {
    doc.report.push(planItem('loss', 'CLIP_PRECOMP_MIN_SIZE', pl.id, `clipping frame "${nodeName(pl)}" is ${w} x ${h} px; its comp is built at the 4 x 4 minimum, so up to ${Math.max(0, 4 - Math.min(w, h))} px more of its children show in AE than in Figma${w <= 1 && h <= 1 ? ' (Figma shows nothing for a zero-area frame)' : ''}`, { size: [w, h], built: [Math.max(4, Math.round(w)), Math.max(4, Math.round(h))] }));
  }
}

function matteTypeOf(layer: Layer | undefined): 'ALPHA' | 'LUMA' {
  return layer?.origin?.figma?.maskType === 'LUMINANCE' ? 'LUMA' : 'ALPHA';
}

function applyMattePrecomp(doc: AeirProject, d: Kind<'mattePrecomp'>): void {
  const { comp, layer } = target(doc, d);
  const container = isContainer(layer) && !d.params.members.includes(layer.id);
  // sized like any isolation precomp: a container's frame in its own space, a bundle's union in its parent's space
  const frame = container ? containerFrame(doc, comp, layer, containerMembers(comp, layer.id)) : bundleFrame(doc, comp, d.params.members, layer);
  const source = locate(doc, d.params.matteSource)?.layer;
  const spec: PrecomposeSpec = {
    d,
    members: d.params.members,
    size: frame.size,
    offset: frame.offset,
    ct: false,
    move: { opacity: false, blend: false, effects: false },
    matte: { source: d.params.matteSource, type: matteTypeOf(source) },
  };
  if (container) {
    const a = firstValue(layer.transform.anchor);
    spec.anchor = [a[0] - frame.offset[0], a[1] - frame.offset[1]];
  }
  const { layer: pl, comp: nested } = precompose(doc, spec);
  precompReport(doc, d, pl, nested, false, { matteSource: d.params.matteSource });
}

// ------------------------------------------------------------------------------------------------ mattes

/** VECTOR masks (10.10): every fill and stroke paint opaque, opacity and effects dropped, through nested comps. */
function opaquePaints(doc: AeirProject, layer: Layer, seen = new Set<string>()): void {
  layer.opacity = { k: 100 };
  layer.effects = [] as Effect[];
  layer.styles = [];
  if (layer.kind === 'shape') {
    const visit = (items: ShapeItem[]): ShapeItem[] =>
      items.map((it) => {
        if (it.kind === 'group') return { ...it, transform: { ...it.transform, opacity: { k: 100 } }, items: visit(it.items) };
        if (it.kind === 'fill') return { ...it, color: { k: [1, 1, 1] as RGB }, opacity: { k: 100 } };
        if (it.kind === 'gradientFill') return { kind: 'fill', id: it.id, name: it.name, enabled: true, color: { k: [1, 1, 1] as RGB }, opacity: { k: 100 }, fillRule: it.fillRule } as FillItem;
        if (it.kind === 'stroke') return { ...it, color: { k: [1, 1, 1] as RGB }, opacity: { k: 100 } };
        if (it.kind === 'gradientStroke') {
          const s: StrokeItem = { kind: 'stroke', id: it.id, name: it.name, enabled: true, color: { k: [1, 1, 1] }, opacity: { k: 100 }, width: it.width, cap: it.cap, join: it.join, miterLimit: it.miterLimit };
          if (it.dashes !== undefined) s.dashes = it.dashes;
          if (it.dashOffset !== undefined) s.dashOffset = it.dashOffset;
          return s;
        }
        return it;
      });
    layer.contents = visit(layer.contents);
  } else if (layer.kind === 'precomp' && !seen.has(layer.comp)) {
    seen.add(layer.comp);
    const nested = doc.comps.find((c) => c.id === layer.comp);
    if (nested !== undefined) for (const l of nested.layers) if (!isMatteRole(l)) opaquePaints(doc, l, seen);
  }
}

function applyMatte(doc: AeirProject, d: Kind<'matte'>): void {
  const { comp, layer: m } = mustLocate(doc, d.params.source, 'matte source');
  const consumers = d.params.consumers.map((id) => {
    const c = comp.layers.find((l) => l.id === id);
    if (c === undefined) throw new PlanError('PLAN_INVALID_DECISION', `matte ${m.id}: consumer ${id} is not in the matte's comp`);
    return c;
  });
  if (m.origin?.figma?.maskType === 'VECTOR') opaquePaints(doc, m);
  const name = nodeName(m);
  m.role = 'matte';
  m.ae.shy = true;
  m.ae.label = LABEL.matte;
  removeIds(comp, new Set([m.id]));
  if (!m.name.startsWith('▨ ')) {
    if (m.figmaName === undefined) m.figmaName = m.name;
    m.name = uniqueName(comp, `▨ ${name}`);
  }
  const top = Math.min(...consumers.map((c) => indexOf(comp, c.id)));
  insertAt(comp, Number.isFinite(top) ? top : 0, m);
  for (const c of consumers) c.matte = { source: m.id, type: d.params.type };
  report(doc, d, `"${name}" is one track matte (${d.params.type}) for ${consumers.length} layer(s)`, { consumers: d.params.consumers });
}

// ------------------------------------------------------------------------------------------------ rounded clipping root

/**
 * rootCorners (10.2): the `▨ <frame> corners` layer of a clipping top-level frame with rounded corners. A shape layer
 * holding the frame outline (comp pixels, identity transform) with an opaque white fill and blend STENCIL_ALPHA: AE keeps
 * everything below it only where it is opaque, so the whole composite is clipped once. It sits at the top of the main
 * comp under the root frame stroke (Figma draws a clipping frame's own stroke unclipped, above its children), shy, locked,
 * label Aqua. The `■ BG` holder named in params.bg has every outline (path or parametric rectangle, nested groups
 * included) replaced by the plain frame rectangle, so the background is not anti-aliased a second time under the stencil.
 */
function applyRootCorners(doc: AeirProject, d: Kind<'rootCorners'>): void {
  const comp = doc.comps.find((c) => c.id === d.target);
  if (comp === undefined) throw new PlanError('PLAN_TARGET_MISSING', `plan decision rootCorners (${d.id.slice(0, 12)}) names comp ${d.target}, which is not in the document`);
  const id = derivedId('corners', comp.id);
  if (comp.layers.some((l) => l.id === id)) throw new PlanError('PLAN_INVALID_DECISION', `rootCorners on ${comp.id}: the corners layer ${id} already exists`);
  const bg = d.params.bg !== undefined ? comp.layers.find((l) => l.id === d.params.bg) : undefined;
  if (d.params.bg !== undefined && bg === undefined) throw new PlanError('PLAN_TARGET_MISSING', `rootCorners on ${comp.id}: the BG holder ${d.params.bg} is not in the comp`);
  const a: Vec2 = [comp.width / 2, comp.height / 2];
  const outline: ShapeItem = { kind: 'path', id: `${id}#path`, name: 'Outline', enabled: true, path: { k: clone(d.params.path) }, direction: 1 };
  const layer: ShapeLayer = {
    id,
    name: uniqueName(comp, `▨ ${comp.name} corners`),
    role: 'matte',
    inPoint: bg?.inPoint ?? 0,
    outPoint: bg?.outPoint ?? comp.durationFrames,
    startTime: bg?.startTime ?? 0,
    ae: { label: LABEL.matte, shy: true, guide: false, locked: true, enabled: true },
    blend: 'STENCIL_ALPHA',
    transform: identityTransform(a),
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
    kind: 'shape',
    contents: [group(`${id}#group`, 'Corners', [outline, whiteFill(`${id}#fill`, 1)])],
  };
  const figma = comp.origin?.figma;
  if (figma !== undefined) {
    const o = clone(figma);
    delete o.unknownFields;
    o.cornerClip = true;
    layer.origin = { figma: o };
  }
  // under the root frame stroke (a top helper of the BG holder), above everything else
  let at = 0;
  while (at < comp.layers.length) {
    const l = comp.layers[at] as Layer;
    const holder = l.helperOf !== undefined ? comp.layers.find((x) => x.id === l.helperOf) : undefined;
    if (l.role !== 'framestroke' || holder === undefined || !isRootHolder(comp, holder)) break;
    at++;
  }
  insertAt(comp, at, layer);
  let squared = false;
  if (bg !== undefined && bg.kind === 'shape') {
    const [w, h] = nodeSize(bg);
    bg.contents = squareOutlines(bg.contents, w, h, [1, 0, 0, 1, 0, 0]);
    squared = true;
  }
  report(doc, d, `"${comp.name}": "${layer.name}" (Stencil Alpha) clips the whole composite to the frame's rounded corners once${squared ? '; ■ BG is a plain rectangle under it' : ''}`, { layer: id, bg: d.params.bg });
}

/** Every outline in a holder's contents made the plain rectangle [0, 0, w, h] of the layer (mapped into its group's space). */
function squareOutlines(items: ShapeItem[], w: number, h: number, m: Mat): ShapeItem[] {
  return items.map((it): ShapeItem => {
    if (it.kind === 'group') return { ...it, items: squareOutlines(it.items, w, h, mul(m, groupMatrix(it).m)) };
    if (it.kind === 'rect') {
      // a parametric rectangle is already the node rectangle in its group's space: only its rounding goes
      const out = { ...it, roundness: { k: 0 } };
      delete out.cornerRadii;
      return out;
    }
    if (it.kind !== 'path') return it;
    const out = { ...it, path: { k: transformPath(roundRectPath(0, 0, w, h, [0, 0, 0, 0]), invert(m)) } };
    delete out.squircle;
    return out;
  });
}

// ------------------------------------------------------------------------------------------------ guides and CT

function applyGuide(doc: AeirProject, d: Kind<'guide'>): void {
  const { comp, index, layer } = target(doc, d);
  const [x, y, w, h] = d.params.rect;
  const base = clone(layer) as unknown as LayerBase & Record<string, unknown>;
  for (const k of ['kind', 'contents', 'isolate']) delete base[k];
  const guide: ShapeLayer = {
    ...(base as LayerBase),
    kind: 'shape',
    name: d.params.name,
    role: 'group',
    ae: { ...clone(layer.ae), guide: true, enabled: false, shy: true, label: LABEL.group },
    opacity: { k: 100 },
    contents: [
      group(`${layer.id}#guide`, 'Guide', [
        { kind: 'rect', id: `${layer.id}#guide-rect`, name: 'Rectangle Path 1', enabled: true, size: { k: [w, h] }, position: { k: [x + w / 2, y + h / 2] }, roundness: { k: 0 }, direction: 1 },
        { kind: 'fill', id: `${layer.id}#guide-fill`, name: 'Fill 1', enabled: true, color: { k: [1, 1, 1] }, opacity: { k: 0 }, fillRule: 1 },
      ]),
    ],
  };
  if (guide.name !== nodeName(layer) && guide.figmaName === undefined) guide.figmaName = layer.name;
  comp.layers[index] = guide;
  const type = figmaType(layer) ?? '';
  if (FRAME_LIKE.has(type)) {
    const painted = doc.plan.some((p) => p.target === layer.id && ((p.kind === 'framePaints' && p.params.bg !== undefined) || p.kind === 'frameFootage'));
    if (!painted) doc.report.push(planItem('info', 'FRAME_BG_OMITTED', layer.id, `"${nodeName(layer)}" has no visible fill, so no bg layer was made`, { nodeId: layer.origin?.figma?.nodeId }));
  }
  report(doc, d, `"${nodeName(layer)}" is a guide handle`);
}

function applyCtOff(doc: AeirProject, d: Kind<'ctOff'>): void {
  const { layer } = target(doc, d);
  delete layer.ae.collapse;
  delete layer.isolate;
  report(doc, d, `"${layer.name}": Collapse Transformations off (${d.params.reason})`, { reason: d.params.reason });
}

