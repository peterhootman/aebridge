// The SVG render tree to IR layers (steps 9 to 16 of the SVG pipeline, in the conventions of section 10).
//
// Placement (step 9, section 3.1): every drawable becomes one layer whose paths are layer-local with the origin at the
// geometry's top-left and the anchor at its center. A CTM that is a similarity keeps its rotation on the layer and bakes
// its uniform scale (and, for shapes, a flip) into the vertices; anything else is baked whole (SKEW_BAKED).
// Paints (step 11): solid fills and strokes, linear and radial gradients mapped into layer space (elliptical radials as the
// nested group of section 10.12), Figma image patterns as a footage layer under a `» name crop` matte (section 10.14).
// Strokes (step 12): width, caps, joins, miter limit and dashes scaled by the CTM; Figma's inside and outside stroke masks
// (`path-N-inside-N`, `path-N-outside-N`) become construction (a) of section 2: the doubled stroke clipped by same-layer
// masks synthesized from the fill geometry (section 10.11).
// Masks and clips (step 13): a clip path on one plain layer becomes same-layer masks (derivedFrom 'clip'); a clip path
// that covers the whole comp (Figma's frame clip) or all of its content is dropped; otherwise a `▨` matte layer above the
// first consumer, shared by every consumer (one matte serves many, measured p10), precomposing first when a consumer
// already has a matte. `<mask>` content is lowered like any content and becomes the matte (ALPHA for mask-type alpha or
// an opaque white luminance mask, LUMA otherwise); content of more than one layer is a matte precomp.
// Filters (step 14): drop shadows and layer blurs as effects, the first inner shadow as a layer style, background blur as
// a `» name blur` adjustment layer below its node (section 10.15); on content of several layers the effects go on an
// isolation precomp. Opacity and blend (step 16): one layer takes them directly (a shape layer on its root group, atomic in
// AE as in SVG, measured p05); several layers are precomposed with CT off (sections 10.8 and 10.9).
// Groups: an SVG group with an id (Figma writes layer names as ids) holding several layers gets a `▽ name` guide handle
// its members are parented to (section 10.7), unless --flatten-plain-groups.
import type {
  AdjustmentLayer, Asset, BezierPath, Comp, Effect, FillItem, FontRef, Footage, FootageLayer, GradientFillItem, GradientStrokeItem,
  Layer, LayerStyle, Mask, PathItem, PlanDecision, PrecompLayer, RGB, ShapeGroup, ShapeItem, ShapeLayer, StrokeItem, TextLayer, Vec2,
} from '../ir/types.ts';
import type { AeirProject } from '../ir/types.ts';
import { svgId } from '../ir/index.ts';
import { backgroundBlurEffect, backgroundBlurMargin, bounds } from '../shared/index.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { decompose, invert } from '../shared/matrix.ts';
import { createHash } from 'node:crypto';
import { attr, childElements, tagOf, type ParsedSvg } from './dom.ts';
import { applyMat, axisRect, compoundModes, pathsExtent, roundPath, transformPaths, type Extent } from './geometry.ts';
import { irStops, mapGradient, resolveGradient, resolvePatternImage, type GradientDef, type ImageData, type PatternImage } from './paint.ts';
import { recognizeFilter, type Shadow } from './filters.ts';
import { computeStyle, INITIAL_STYLE, toPx, type Style } from './style.ts';
import { IDENTITY, mul, parseTransform, scaleMat, splitPlacement, translate } from './transform.ts';
import { buildTextLayers, type TextContext } from './text.ts';
import type { FontIndexEx } from '../fonts/index.ts';
import type { Reporter } from './report.ts';
import type { SceneGroup, SceneImage, SceneNode, SceneShape, SceneText } from './scene.ts';
import { LIMITS } from './sanitize.ts';

export interface LayerInfo {
  compFromLocal: Mat2x3; // layer-local to the comp the layer currently sits in (kept in sync by shift)
  localPaths?: BezierPath[]; // shape geometry in layer space (masks, mattes and background blur reuse it)
  fillRule?: 'nonzero' | 'evenodd';
}

/** Effect multipliers with their calibration keys; `unmeasured` lists the keys that are defaults (calibration.assumed). */
export interface Calib { blur: number; bgBlur: number; softness: number; keys: { blur: string; bgBlur: string; softness: string }; unmeasured?: string[] }

/** Records a calibration key as assumed only when its value is a default, not a probe measurement (3.3). */
function assume(ctx: LowerCtx, key: string): void {
  if (!ctx.calib.unmeasured || ctx.calib.unmeasured.includes(key)) ctx.assumed.add(key);
}

export interface LowerCtx {
  p: ParsedSvg;
  rep: Reporter;
  compW: number;
  compH: number;
  viewportRect: Extent; // the root viewBox in comp space (Figma's frame)
  fps: number;
  durationFrames: number;
  pixelScale: number;
  flattenPlainGroups: boolean;
  assetPrefix: string; // directory the asset paths are written under (relative or absolute)
  comps: Comp[]; // precomps made so far
  footage: Footage[];
  assets: Asset[];
  files: Map<string, Uint8Array>;
  fonts: Map<string, FontRef>;
  info: Map<string, LayerInfo>;
  plan: PlanDecision[];
  assumed: Set<string>;
  calib: Calib;
  folders: { root: string; precomps: string; footage: string; solids: string };
  usedFolders: Set<string>;
  fontIndex: FontIndexEx | undefined;
  fontPicks: Map<string, FontRef>;
  walkContent(el: Element, ctm: Mat2x3, prefix: string): SceneNode[]; // mask and clip content under the consumer's CTM; prefix keeps ids per consumer
}

type Element = import('@xmldom/xmldom').Element;

// ---------------------------------------------------------------------------------------------------------------------
// small builders

const r3 = (x: number): number => {
  const v = Math.round(x * 1000) / 1000;
  return Object.is(v, -0) ? 0 : v;
};
const r6 = (x: number): number => {
  const v = Math.round(x * 1e6) / 1e6;
  return Object.is(v, -0) ? 0 : v;
};
const v2 = (p: Vec2): Vec2 => [r6(p[0]), r6(p[1])];

function groupTransform(opacity = 100): ShapeGroup['transform'] {
  return { anchor: { k: [0, 0] }, position: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity: { k: opacity } };
}

function layerBase(ctx: LowerCtx, id: string, name: string): Omit<ShapeLayer, 'kind' | 'contents'> {
  return {
    id,
    name,
    role: 'content',
    inPoint: 0,
    outPoint: ctx.durationFrames,
    startTime: 0,
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } },
    opacity: { k: 100 },
    masks: [],
    effects: [],
    styles: [],
    markers: [],
  };
}

function decision(kind: PlanDecision['kind'], target: string, reason: string, params: unknown): PlanDecision {
  const id = createHash('sha256').update(kind + target + JSON.stringify(params)).digest('hex');
  return { id, target, reason, kind, params } as PlanDecision;
}

function maskOf(id: string, name: string, path: BezierPath, mode: Mask['mode'], inverted: boolean, derivedFrom?: Mask['derivedFrom']): Mask {
  const m: Mask = { id, name, mode, inverted, path: { k: roundPath(path) }, opacity: { k: 100 }, feather: { k: [0, 0] }, expansion: { k: 0 } };
  if (derivedFrom) m.derivedFrom = derivedFrom;
  return m;
}

const isRenderable = (l: Layer): boolean => l.role !== 'group' && l.role !== 'matte' && l.role !== 'crop' && l.role !== 'bgblur';

function hide(ctx: LowerCtx, layer: Layer, at: string): void {
  layer.ae.enabled = false;
  layer.ae.shy = true;
  layer.ae.label = 16;
  ctx.rep.add('info', 'HIDDEN_NODE', `${at}: visibility="hidden"; the layer is built switched off, shy, label 16`, layer.id);
}

const BLEND: Record<string, string> = {
  normal: 'NORMAL', multiply: 'MULTIPLY', screen: 'SCREEN', overlay: 'OVERLAY', darken: 'DARKEN', lighten: 'LIGHTEN',
  'color-dodge': 'COLOR_DODGE', 'color-burn': 'COLOR_BURN', 'hard-light': 'HARD_LIGHT', 'soft-light': 'SOFT_LIGHT',
  difference: 'DIFFERENCE', exclusion: 'EXCLUSION', hue: 'HUE', saturation: 'SATURATION', color: 'COLOR', luminosity: 'LUMINOSITY',
  'plus-lighter': 'LINEAR_DODGE', 'plus-darker': 'LINEAR_BURN',
};

// ---------------------------------------------------------------------------------------------------------------------
// positions and bounds

/** Move a top-level layer's position (and a text layer's placement target) by (dx, dy) in its comp. */
function shift(layer: Layer, dx: number, dy: number): void {
  const pos = layer.transform.position;
  if ('k' in pos) pos.k = [r6(pos.k[0] + dx), r6(pos.k[1] + dy)];
  if (layer.kind === 'text' && layer.place) {
    layer.place.target.baseline = [r6(layer.place.target.baseline[0] + dx), r6(layer.place.target.baseline[1] + dy)];
    if (layer.place.boxTopLeft) layer.place.boxTopLeft = [r6(layer.place.boxTopLeft[0] + dx), r6(layer.place.boxTopLeft[1] + dy)];
  }
}

/** Shift every layer's comp mapping (all of `layers` live in one comp whose origin moved by (dx, dy)). */
function shiftInfos(ctx: LowerCtx, layers: Layer[], dx: number, dy: number): void {
  for (const l of layers) {
    const inf = ctx.info.get(l.id);
    if (inf) inf.compFromLocal = mul(translate(dx, dy), inf.compFromLocal);
  }
}

function tempDoc(ctx: LowerCtx, layers: Layer[]): AeirProject {
  const comp: Comp = { id: '__svg_tmp__', name: 'tmp', width: ctx.compW, height: ctx.compH, fps: ctx.fps, durationFrames: ctx.durationFrames, bgColor: [0, 0, 0], hideShyLayers: true, layers, markers: [] };
  return {
    aeir: 1, id: 'tmp', meta: { name: 'tmp', generator: 'svg', created: '', pixelScale: 1, source: { kind: 'svg', file: '', sha256: '' } },
    folders: [], footage: ctx.footage, comps: [comp, ...ctx.comps], fonts: [...ctx.fonts.values()], assets: ctx.assets,
    calibration: { file: '', sha256: '', assumed: [] }, plan: [], report: [],
  };
}

/**
 * The comp-space union of the layers' bounds (effects included when asked), or null. Each layer's own extent comes from
 * shared.bounds in layer space (a one-layer document, so the cost does not grow with the comp) and is mapped through the
 * layer's tracked compFromLocal, which stays valid under parenting and precomp shifts.
 */
function unionBounds(ctx: LowerCtx, layers: Layer[], effects: boolean, which: (l: Layer) => boolean = (l) => l.role !== 'group'): Extent | null {
  let min: Vec2 = [Infinity, Infinity], max: Vec2 = [-Infinity, -Infinity];
  for (const l of layers) {
    if (!which(l)) continue;
    const inf = ctx.info.get(l.id);
    if (!inf) continue;
    let r;
    try {
      r = bounds(tempDoc(ctx, [{ ...l, parent: undefined } as unknown as Layer]), '__svg_tmp__', l.id, { space: 'layer', effects });
    } catch {
      continue;
    }
    if (!Number.isFinite(r.x) || !Number.isFinite(r.y)) continue;
    const corners: Vec2[] = [[r.x, r.y], [r.x + r.width, r.y], [r.x + r.width, r.y + r.height], [r.x, r.y + r.height]];
    for (const c of corners) {
      const p = applyMat(inf.compFromLocal, c);
      min = [Math.min(min[0], p[0]), Math.min(min[1], p[1])];
      max = [Math.max(max[0], p[0]), Math.max(max[1], p[1])];
    }
  }
  return Number.isFinite(min[0]) ? { min, max } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// precomps, guides, mattes

// the report code of an importer precomp (literal at each call site so docs/report-codes.md stays checkable)
interface PrecompReason { code: 'ISOLATION_PRECOMP' | 'MATTE_PRECOMP' | 'GROUP_OPACITY_PRECOMP'; why: string }

function precomp(ctx: LowerCtx, out: Layer[], node: SceneNode, suffix: string, reason: PrecompReason): Layer[] {
  const b = unionBounds(ctx, out, true) ?? { min: [0, 0], max: [1, 1] };
  const x0 = Math.floor(b.min[0]), y0 = Math.floor(b.min[1]);
  const w = Math.min(LIMITS.maxDimension, Math.max(1, Math.ceil(b.max[0]) - x0));
  const h = Math.min(LIMITS.maxDimension, Math.max(1, Math.ceil(b.max[1]) - y0));
  for (const l of out) if (!l.parent) shift(l, -x0, -y0);
  shiftInfos(ctx, out, -x0, -y0);
  const compId = svgId(`${node.xpath}${suffix}#comp`);
  const comp: Comp = {
    id: compId, name: node.name, folder: ctx.folders.precomps, width: w, height: h, fps: ctx.fps, durationFrames: ctx.durationFrames,
    bgColor: [0, 0, 0], workArea: [0, ctx.durationFrames], hideShyLayers: true, layers: out, markers: [], origin: { svg: { id: node.idAttr, xpath: node.xpath } },
  };
  ctx.comps.push(comp);
  ctx.usedFolders.add(ctx.folders.precomps);
  const layer: PrecompLayer = {
    ...layerBase(ctx, svgId(`${node.xpath}${suffix}`), node.name),
    kind: 'precomp',
    comp: compId,
    origin: { svg: { id: node.idAttr, xpath: node.xpath } },
  };
  layer.ae = { label: 15, shy: false, guide: false, locked: false, enabled: true, collapse: false };
  layer.transform = { anchor: { k: [w / 2, h / 2] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [x0 + w / 2, y0 + h / 2] } };
  ctx.info.set(layer.id, { compFromLocal: translate(x0, y0) });
  ctx.plan.push(decision('precomp', layer.id, reason.code, { size: [w, h], anchor: [w / 2, h / 2], offset: [x0, y0], ct: false, members: out.map((l) => l.id) }));
  ctx.rep.add('info', reason.code, `${node.xpath}: ${reason.why}; precomposed as "${node.name}" (${w}x${h}, Collapse Transformations off)`, layer.id);
  return [layer];
}

function addGuide(ctx: LowerCtx, out: Layer[], node: SceneGroup): Layer[] {
  const b = unionBounds(ctx, out, false);
  if (!b) return out;
  const x = r3(b.min[0]), y = r3(b.min[1]);
  const w = Math.max(1, r3(b.max[0] - b.min[0])), h = Math.max(1, r3(b.max[1] - b.min[1]));
  const id = svgId(`${node.xpath}#guide`);
  const fill: FillItem = { kind: 'fill', id: `${id}#fill`, name: 'Fill 1', enabled: true, color: { k: [1, 1, 1] }, opacity: { k: 0 }, fillRule: 1 };
  const guide: ShapeLayer = {
    ...layerBase(ctx, id, `▽ ${node.name}`),
    kind: 'shape',
    role: 'group',
    contents: [{ kind: 'group', id: `${id}#group`, name: node.name, enabled: true, transform: groupTransform(), items: [{ kind: 'rect', id: `${id}#rect`, name: 'Rectangle Path 1', enabled: true, size: { k: [w, h] }, position: { k: [w / 2, h / 2] }, roundness: { k: 0 }, direction: 1 }, fill] }],
    origin: { svg: { id: node.idAttr, xpath: node.xpath } },
  };
  guide.ae = { label: 5, shy: true, guide: true, locked: false, enabled: false };
  guide.transform = { anchor: { k: [w / 2, h / 2] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [r3(x + w / 2), r3(y + h / 2)] } };
  ctx.info.set(id, { compFromLocal: translate(x, y) });
  for (const l of out) {
    if (l.parent) continue;
    l.parent = id;
    shift(l, -x, -y);
  }
  ctx.plan.push(decision('guide', id, 'GROUP_GUIDE', { name: guide.name, rect: [x, y, w, h] }));
  return [guide, ...out];
}

/** Put `matte` (and the layers that come with it) above the first consumer and point every consumer at it. */
function attachMatte(ctx: LowerCtx, out: Layer[], matteLayers: Layer[], matte: Layer, type: 'ALPHA' | 'LUMA'): Layer[] {
  const consumers = out.filter(isRenderable);
  const first = consumers[0];
  if (!first) return out;
  matte.role = 'matte';
  matte.ae = { ...matte.ae, label: 3, shy: true };
  // a matte made for one layer is that layer's helper (parent = the layer's parent, never the layer); a matte shared by
  // the layers of a flattened group belongs to no single layer, so it carries no helperOf (a bundle precomp of one
  // consumer would otherwise take the matte away from the others)
  if (consumers.length === 1) matte.helperOf = first.id;
  if (first.parent) matte.parent = first.parent;
  for (const c of consumers) c.matte = { source: matte.id, type };
  const at = out.indexOf(first);
  ctx.plan.push(decision('matte', matte.id, 'MASK_MATTE', { source: matte.id, consumers: consumers.map((c) => c.id), type }));
  return [...out.slice(0, at), ...matteLayers, ...out.slice(at)];
}

// ---------------------------------------------------------------------------------------------------------------------
// paints

interface PaintSpec {
  which: 'fill' | 'stroke';
  kind: 'solid' | 'gradient' | 'image';
  rgb: RGB;
  alpha: number; // solid: color alpha x fill-/stroke-opacity; gradient and image: fill-/stroke-opacity
  grad?: GradientDef;
  pattern?: PatternImage;
  style: Style;
}

function resolvePaint(ctx: LowerCtx, node: SceneShape | SceneText, which: 'fill' | 'stroke'): PaintSpec | null {
  const st = node.style;
  let paint = which === 'fill' ? st.fill : st.stroke;
  const opacity = which === 'fill' ? st.fillOpacity : st.strokeOpacity;
  if (paint.kind === 'url') {
    const target = ctx.p.byId.get(paint.id);
    const tag = target ? tagOf(target) : '';
    if (target && (tag === 'linearGradient' || tag === 'radialGradient')) {
      const grad = resolveGradient(ctx.p, target, [ctx.compW, ctx.compH], ctx.rep);
      if (grad) return { which, kind: 'gradient', rgb: [0, 0, 0], alpha: opacity, grad, style: st };
    }
    if (target && tag === 'pattern') {
      const pattern = resolvePatternImage(ctx.p, target, ctx.rep);
      if (pattern && which === 'fill') return { which, kind: 'image', rgb: [0, 0, 0], alpha: opacity, pattern, style: st };
      ctx.rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `${node.xpath}: ${which} pattern #${paint.id} is not an image pattern${which === 'stroke' ? ' on a fill' : ''}; ${paint.fallback ? 'its fallback color is used' : 'the paint is dropped'}`, node.xpath);
    } else if (!target) {
      ctx.rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `${node.xpath}: ${which} url(#${paint.id}) names nothing; ${paint.fallback ? 'its fallback color is used' : 'the paint is dropped'}`, node.xpath);
    } else if (tag !== 'pattern') {
      ctx.rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `${node.xpath}: ${which} url(#${paint.id}) names a <${tag}>, not a paint server`, node.xpath);
    }
    paint = paint.fallback ?? { kind: 'none' };
  }
  if (paint.kind === 'none' || paint.kind === 'url') return null;
  const c = paint.kind === 'currentColor' ? st.color : { rgb: paint.rgb, alpha: paint.alpha };
  return { which, kind: 'solid', rgb: c.rgb, alpha: c.alpha * opacity, style: st };
}

/** Solid colors of a text paint (gradients fall back to their first stop with a loss line). */
export function textColor(ctx: LowerCtx, st: Style, which: 'fill' | 'stroke', at: string): { rgb: RGB; alpha: number } | null {
  const fake = { style: st, xpath: at } as unknown as SceneText;
  const p = resolvePaint(ctx, fake, which);
  if (!p) return null;
  if (p.kind === 'solid') return { rgb: p.rgb, alpha: p.alpha };
  if (p.kind === 'gradient' && p.grad && p.grad.stops.length) {
    ctx.rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `${at}: a gradient text ${which} becomes its first stop color (gradient text fills need a text matte)`, at);
    const s0 = p.grad.stops[0] as { rgb: RGB; alpha: number };
    return { rgb: s0.rgb, alpha: s0.alpha * p.alpha };
  }
  return null;
}

function strokeProps(ctx: LowerCtx, st: Style, scale: number): Pick<StrokeItem, 'width' | 'cap' | 'join' | 'miterLimit'> & { dashes?: NonNullable<StrokeItem['dashes']>; dashOffset?: NonNullable<StrokeItem['dashOffset']> } {
  const k = st.nonScalingStroke ? ctx.pixelScale : scale;
  const width = (toPx(st.strokeWidth, st.fontSize, Math.hypot(ctx.compW, ctx.compH) / Math.SQRT2) ?? 1) * k;
  const out: ReturnType<typeof strokeProps> = {
    width: { k: r3(width) },
    cap: st.strokeLinecap === 'round' ? 2 : st.strokeLinecap === 'square' ? 3 : 1,
    join: st.strokeLinejoin === 'round' ? 2 : st.strokeLinejoin === 'bevel' ? 3 : 1,
    miterLimit: r3(st.strokeMiterlimit),
  };
  if (st.strokeDasharray && st.strokeDasharray.length >= 2) {
    const d = st.strokeDasharray.map((l) => r3((toPx(l, st.fontSize, 0) ?? 0) * k));
    const dashes: NonNullable<StrokeItem['dashes']> = [];
    for (let i = 0; i + 1 < d.length; i += 2) dashes.push({ dash: { k: d[i] as number }, gap: { k: d[i + 1] as number } });
    out.dashes = dashes;
    const off = toPx(st.strokeDashoffset, st.fontSize, 0) ?? 0;
    if (off) out.dashOffset = { k: r3(off * k) };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// shapes

interface ShapeBuild { layer: ShapeLayer; info: LayerInfo }

/** One shape layer from the geometry of `nodes[0]` and the paints of every node (bottom first). */
function buildShapeLayer(ctx: LowerCtx, nodes: SceneShape[], paints: PaintSpec[], id: string, name: string): ShapeBuild | null {
  const node = nodes[0] as SceneShape;
  const pl = splitPlacement(node.ctm, false);
  if (!pl.similarity) ctx.rep.add('info', 'SKEW_BAKED', `${node.xpath}: a non-uniform scale or skew was baked into the vertices (the layer transform stays at identity)`, id);
  const baked = transformPaths(node.paths, pl.bake);
  const e = pathsExtent(baked);
  if (!e) return null;
  const w = e.max[0] - e.min[0], h = e.max[1] - e.min[1];
  const toLocal = mul(translate(-e.min[0], -e.min[1]), pl.bake);
  const local = transformPaths(node.paths, toLocal).map(roundPath);
  const anchor: Vec2 = [r6(w / 2), r6(h / 2)];
  const kept = pl.kept;
  const t: Vec2 = [node.ctm[0][2], node.ctm[1][2]];
  const cB: Vec2 = [e.min[0] + w / 2, e.min[1] + h / 2];
  const position: Vec2 = [t[0] + kept[0][0] * cB[0] + kept[0][1] * cB[1], t[1] + kept[1][0] * cB[0] + kept[1][1] * cB[1]];
  const compFromLocal = mul(translate(position[0], position[1]), kept, translate(-anchor[0], -anchor[1]));
  const userE = pathsExtent(node.paths) as Extent;
  const bbox = { x: userE.min[0], y: userE.min[1], w: userE.max[0] - userE.min[0], h: userE.max[1] - userE.min[1] };

  // geometry items: parametric when the source was a rect or ellipse under a similarity
  const pathItems = (prefix: string): ShapeItem[] => {
    if (node.prim && pl.similarity && nodes.length >= 1) {
      if (node.prim.type === 'rect' && Math.abs(node.prim.rx - node.prim.ry) < 1e-9) {
        return [{ kind: 'rect', id: `${prefix}#rect`, name: 'Rectangle Path 1', enabled: true, size: { k: v2([w, h]) }, position: { k: anchor }, roundness: { k: r6(node.prim.rx * pl.scale) }, direction: 1, cornerRadii: [r6(node.prim.rx * pl.scale), r6(node.prim.rx * pl.scale), r6(node.prim.rx * pl.scale), r6(node.prim.rx * pl.scale)] }];
      }
      if (node.prim.type === 'ellipse') {
        return [{ kind: 'ellipse', id: `${prefix}#ellipse`, name: 'Ellipse Path 1', enabled: true, size: { k: v2([w, h]) }, position: { k: anchor }, direction: 1 }];
      }
    }
    return local.map((p, k): PathItem => ({ kind: 'path', id: `${prefix}#path${k}`, name: `Path ${k + 1}`, enabled: true, path: { k: p }, direction: 1 }));
  };

  // paint items, top first (AE order)
  const top = [...paints].reverse();
  let nFill = 0, nStroke = 0, nGrad = 0;
  const ellipseGroups: { index: number; group: ShapeGroup }[] = [];
  const items: ShapeItem[] = [];
  top.forEach((p, idx) => {
    const sp = p.which === 'stroke' ? strokeProps(ctx, p.style, pl.scale) : null;
    const rule: 1 | 2 = p.style.fillRule === 'evenodd' ? 2 : 1;
    const solid = (rgb: RGB, alpha: number): ShapeItem => {
      if (p.which === 'fill') {
        nFill += 1;
        return { kind: 'fill', id: `${id}#fill${nFill}`, name: `Fill ${nFill}`, enabled: true, color: { k: rgb }, opacity: { k: r3(alpha * 100) }, fillRule: rule } satisfies FillItem;
      }
      nStroke += 1;
      const s: StrokeItem = { kind: 'stroke', id: `${id}#stroke${nStroke}`, name: `Stroke ${nStroke}`, enabled: true, color: { k: rgb }, opacity: { k: r3(alpha * 100) }, ...(sp as NonNullable<typeof sp>) };
      return s;
    };
    if (p.kind === 'solid') {
      items.push(solid(p.rgb, p.alpha));
      return;
    }
    if (p.kind === 'gradient' && p.grad) {
      const m = mapGradient(p.grad, toLocal, bbox, ctx.rep);
      if (m.kind === 'solid') {
        items.push(solid(m.rgb, m.alpha * p.alpha));
        return;
      }
      nGrad += 1;
      const stops = irStops(p.grad);
      if (stops.color.length > 16) ctx.rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `${node.xpath}: gradient #${p.grad.id} has ${stops.color.length} stops; the .ffx route is measured for up to 16`, id);
      let type: 'linear' | 'radial' = m.kind === 'linear' ? 'linear' : 'radial';
      let start: Vec2, end: Vec2;
      if (m.kind === 'ellipse') {
        if (p.which === 'stroke') {
          ctx.rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `${node.xpath}: an elliptical radial gradient on a stroke is drawn circular (major radius)`, id);
          start = m.center;
          end = [m.center[0] + m.rx, m.center[1]];
        } else {
          // section 10.12: a nested group scaled [100, 100 ry/rx] and rotated theta about the center; the paths inside are
          // pre-transformed by the inverse so the drawn geometry is unchanged
          const rad = (m.theta * Math.PI) / 180, cos = Math.cos(rad), sin = Math.sin(rad), k = m.ry / m.rx;
          const G = mul(translate(m.center[0], m.center[1]), [[cos, -sin, 0], [sin, cos, 0]], scaleMat(1, k), translate(-m.center[0], -m.center[1]));
          const Ginv = invert(G);
          const inner = local.map((path, j): PathItem => ({ kind: 'path', id: `${id}#ell${nGrad}path${j}`, name: `Path ${j + 1}`, enabled: true, path: { k: roundPath(transformPaths([path], Ginv)[0] as BezierPath) }, direction: 1 }));
          const gfill: GradientFillItem = { kind: 'gradientFill', id: `${id}#gfill${nGrad}`, name: `Gradient Fill ${nGrad}`, enabled: true, type: 'radial', start: { k: v2(m.center) }, end: { k: v2([m.center[0] + m.rx, m.center[1]]) }, stops, opacity: { k: r3(p.alpha * 100) }, fillRule: rule };
          const g: ShapeGroup = {
            kind: 'group', id: `${id}#ellgroup${nGrad}`, name: `Elliptical Gradient ${nGrad}`, enabled: true,
            transform: { anchor: { k: v2(m.center) }, position: { k: v2(m.center) }, scale: { k: [100, r3(100 * k)] }, rotation: { k: r3(m.theta) }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity: { k: 100 } },
            items: [...inner, gfill],
          };
          ellipseGroups.push({ index: idx, group: g });
          items.push(g);
          return;
        }
      } else {
        start = m.start;
        end = m.end;
      }
      if (p.which === 'fill') {
        const g: GradientFillItem = { kind: 'gradientFill', id: `${id}#gfill${nGrad}`, name: `Gradient Fill ${nGrad}`, enabled: true, type, start: { k: v2(start) }, end: { k: v2(end) }, stops, opacity: { k: r3(p.alpha * 100) }, fillRule: rule };
        items.push(g);
      } else {
        type = m.kind === 'linear' ? 'linear' : 'radial';
        const g: GradientStrokeItem = { kind: 'gradientStroke', id: `${id}#gstroke${nGrad}`, name: `Gradient Stroke ${nGrad}`, enabled: true, type, start: { k: v2(start) }, end: { k: v2(end) }, stops, opacity: { k: r3(p.alpha * 100) }, ...(sp as NonNullable<typeof sp>) };
        items.push(g);
      }
    }
  });
  if (!items.length) return null;
  let contents: ShapeItem[];
  if (ellipseGroups.length) {
    // every paint in its own group so the elliptical ones can carry their transform; order is kept
    contents = items.map((it, k) => {
      if (it.kind === 'group') return it;
      return { kind: 'group', id: `${id}#paint${k}`, name: it.name, enabled: true, transform: groupTransform(), items: [...pathItems(`${id}#paint${k}`), it] } satisfies ShapeGroup;
    });
  } else {
    contents = [...pathItems(id), ...items];
  }
  const root: ShapeGroup = { kind: 'group', id: `${id}#group`, name, enabled: true, transform: groupTransform(), items: contents };
  const layer: ShapeLayer = { ...layerBase(ctx, id, name), kind: 'shape', contents: [root], origin: { svg: { id: node.idAttr, xpath: node.xpath } } };
  layer.transform = { anchor: { k: anchor }, scale: { k: [100, 100] }, rotation: { k: r3(pl.rotation) }, position: { k: v2(position) } };
  return { layer, info: { compFromLocal, localPaths: local, fillRule: node.style.fillRule } };
}

/** A plain shape layer holding comp-space paths with one opaque white fill per path list (mattes, clips). */
function compPathsLayer(ctx: LowerCtx, id: string, name: string, lists: { paths: BezierPath[]; rule: 'nonzero' | 'evenodd' }[]): ShapeBuild | null {
  const all = lists.flatMap((l) => l.paths);
  const e = pathsExtent(all);
  if (!e) return null;
  const w = e.max[0] - e.min[0], h = e.max[1] - e.min[1];
  const toLocal = translate(-e.min[0], -e.min[1]);
  const groups: ShapeGroup[] = lists.map((l, k) => {
    const local = transformPaths(l.paths, toLocal).map(roundPath);
    const items: ShapeItem[] = local.map((p, j): PathItem => ({ kind: 'path', id: `${id}#g${k}path${j}`, name: `Path ${j + 1}`, enabled: true, path: { k: p }, direction: 1 }));
    items.push({ kind: 'fill', id: `${id}#g${k}fill`, name: 'Fill 1', enabled: true, color: { k: [1, 1, 1] }, opacity: { k: 100 }, fillRule: l.rule === 'evenodd' ? 2 : 1 });
    return { kind: 'group', id: `${id}#g${k}`, name: `${name} ${k + 1}`, enabled: true, transform: groupTransform(), items };
  });
  const layer: ShapeLayer = { ...layerBase(ctx, id, name), kind: 'shape', contents: groups.length === 1 ? [{ ...(groups[0] as ShapeGroup), name }] : groups };
  layer.transform = { anchor: { k: v2([w / 2, h / 2]) }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: v2([e.min[0] + w / 2, e.min[1] + h / 2]) } };
  const info: LayerInfo = { compFromLocal: translate(e.min[0], e.min[1]), localPaths: transformPaths(all, toLocal) };
  ctx.info.set(id, info);
  return { layer, info };
}

// ---------------------------------------------------------------------------------------------------------------------
// images

function registerImage(ctx: LowerCtx, img: ImageData): string {
  const footageId = svgId(`footage:${img.sha256}`);
  if (ctx.footage.some((f) => f.id === footageId)) return footageId;
  const file = `img_${img.sha256.slice(0, 16)}.${img.ext}`;
  const assetId = svgId(`asset:${img.sha256}`);
  const p = ctx.assetPrefix ? `${ctx.assetPrefix.replace(/[\\/]+$/, '')}/${file}` : file;
  ctx.assets.push({ id: assetId, kind: 'image', path: p, sha256: img.sha256, mime: img.mime, w: img.width, h: img.height });
  ctx.files.set(p, img.bytes);
  ctx.footage.push({ id: footageId, name: file, folder: ctx.folders.footage, label: 4, source: { kind: 'file', asset: assetId, width: img.width, height: img.height, alpha: 'STRAIGHT' } });
  ctx.usedFolders.add(ctx.folders.footage);
  return footageId;
}

/** A footage layer whose image pixels land through `P` (image px to comp px). */
function footageLayer(ctx: LowerCtx, img: ImageData, P: Mat2x3, id: string, name: string, xpath: string, idAttr: string): FootageLayer {
  const footage = registerImage(ctx, img);
  const pl = splitPlacement(P, true);
  let rotation = pl.rotation;
  let scale: Vec2 = [r6(pl.scale * 100 * pl.flip[0]), r6(pl.scale * 100 * pl.flip[1])];
  if (!pl.similarity) {
    const d = decompose(P);
    rotation = d.rotation;
    scale = [r6(d.scale[0]), r6(d.scale[1])];
    if (Math.abs(d.skew) > 1e-3) ctx.rep.add('loss', 'SVG_UNSUPPORTED', `${xpath}: the image is skewed; the layer keeps its rotation and scale only`, id);
  }
  const anchor: Vec2 = [img.width / 2, img.height / 2];
  const layer: FootageLayer = { ...layerBase(ctx, id, name), kind: 'footage', footage, origin: { svg: { id: idAttr, xpath } } };
  layer.ae.label = 4;
  layer.transform = { anchor: { k: anchor }, scale: { k: scale }, rotation: { k: r3(rotation) }, position: { k: v2(applyMat(P, anchor)) } };
  ctx.info.set(id, { compFromLocal: P });
  return layer;
}

function cropMode(imgUser: Extent, box: Extent, tiled: boolean): 'FILL' | 'FIT' | 'STRETCH' | 'TILE' {
  if (tiled) return 'TILE';
  const eps = 0.01;
  const covers = imgUser.min[0] <= box.min[0] + eps && imgUser.min[1] <= box.min[1] + eps && imgUser.max[0] >= box.max[0] - eps && imgUser.max[1] >= box.max[1] - eps;
  if (covers) return 'FILL';
  const inside = imgUser.min[0] >= box.min[0] - eps && imgUser.min[1] >= box.min[1] - eps && imgUser.max[0] <= box.max[0] + eps && imgUser.max[1] <= box.max[1] + eps;
  return inside ? 'FIT' : 'STRETCH';
}

/** Footage plus its `» name crop` matte (section 10.14); returns the layers top first. */
function croppedFootage(ctx: LowerCtx, node: SceneShape | SceneImage, img: ImageData, imgToUser: Mat2x3, cropUser: BezierPath[], tiled: boolean, name: string): Layer[] {
  const id = svgId(node.kind === 'image' ? node.xpath : `${node.xpath}#image`);
  const P = mul(node.ctm, imgToUser);
  const foot = footageLayer(ctx, img, P, id, name, node.xpath, node.idAttr);
  const imgUser = pathsExtent(transformPaths([{ closed: true, v: [[0, 0], [img.width, 0], [img.width, img.height], [0, img.height]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }], imgToUser)) as Extent;
  const box = pathsExtent(cropUser) as Extent;
  const mode = cropMode(imgUser, box, tiled);
  if (tiled) ctx.rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `${node.xpath}: a tiled image pattern is placed as one tile`, id);
  const cropNode: SceneShape = { ...(node as SceneShape), kind: 'shape', tag: 'path', paths: cropUser, prim: null, style: { ...node.style, fillRule: 'nonzero' } };
  const white: PaintSpec = { which: 'fill', kind: 'solid', rgb: [1, 1, 1], alpha: 1, style: cropNode.style };
  const cropId = svgId(`${node.xpath}#crop`);
  const crop = buildShapeLayer(ctx, [cropNode], [white], cropId, `» ${name} crop`);
  if (!crop) return [foot];
  crop.layer.role = 'crop';
  crop.layer.ae = { label: 3, shy: true, guide: false, locked: false, enabled: true };
  crop.layer.helperOf = id;
  ctx.info.set(cropId, crop.info);
  foot.matte = { source: cropId, type: 'ALPHA' };
  foot.crop = { mode, placement: [1, 0, 0, 0, 1, 0], by: 'matte', matteLayer: cropId };
  ctx.plan.push(decision('crop', id, 'IMAGE_CROP', { by: 'matte', placement: foot.crop.placement, matteLayer: cropId }));
  return [crop.layer, foot];
}

// ---------------------------------------------------------------------------------------------------------------------
// leaves

function lowerShapes(ctx: LowerCtx, nodes: SceneShape[]): Layer[] {
  const node = nodes[0] as SceneShape;
  const paints: PaintSpec[] = [];
  for (const n of nodes) {
    const f = resolvePaint(ctx, n, 'fill'), s = resolvePaint(ctx, n, 'stroke');
    const order = n.style.paintOrderStrokeFirst ? [s, f] : [f, s];
    for (const p of order) if (p) paints.push(p);
  }
  if (!paints.length) {
    ctx.rep.add('info', 'EMPTY_NODE_SKIPPED', `${node.xpath}: no fill and no stroke paints; no layer`, node.xpath);
    return [];
  }
  const id = svgId(node.xpath);
  const image = paints.find((p) => p.kind === 'image');
  if (image && image.pattern) {
    const bboxE = pathsExtent(node.paths) as Extent;
    const bbox = { x: bboxE.min[0], y: bboxE.min[1], w: bboxE.max[0] - bboxE.min[0], h: bboxE.max[1] - bboxE.min[1] };
    const layers = croppedFootage(ctx, node, image.pattern.image, image.pattern.toUser(bbox), node.paths, image.pattern.tiled, node.name);
    if (image.alpha < 1) for (const l of layers) if (l.kind === 'footage') l.opacity = { k: r3(image.alpha * 100) };
    const rest = paints.filter((p) => p !== image);
    if (rest.length) {
      const b = buildShapeLayer(ctx, [node], rest, svgId(`${node.xpath}#paints`), node.name);
      if (b) {
        ctx.info.set(b.layer.id, b.info);
        // paints listed after the image draw above it, before it below: keep the simple case (fill image, stroke on top)
        const above = paints.indexOf(image) < paints.indexOf(rest[0] as PaintSpec);
        if (node.hidden) hide(ctx, b.layer, node.xpath);
        return above ? [b.layer, ...layers] : [...layers, b.layer];
      }
    }
    if (node.hidden) for (const l of layers) if (l.kind === 'footage') hide(ctx, l, node.xpath);
    return layers;
  }
  const b = buildShapeLayer(ctx, nodes, paints, id, node.name);
  if (!b) {
    ctx.rep.add('info', 'EMPTY_NODE_SKIPPED', `${node.xpath}: the geometry is empty; no layer`, node.xpath);
    return [];
  }
  ctx.info.set(id, b.info);
  if (node.hidden) hide(ctx, b.layer, node.xpath);
  return [b.layer];
}

function lowerImage(ctx: LowerCtx, node: SceneImage): Layer[] {
  const [x, y, w, h] = node.box;
  let layers: Layer[];
  if (node.slice) {
    const rect: BezierPath = { closed: true, v: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] };
    layers = croppedFootage(ctx, node, node.image, node.place, [rect], false, node.name);
  } else {
    layers = [footageLayer(ctx, node.image, mul(node.ctm, node.place), svgId(node.xpath), node.name, node.xpath, node.idAttr)];
  }
  if (node.hidden) for (const l of layers) if (l.kind === 'footage') hide(ctx, l, node.xpath);
  return layers;
}

function lowerText(ctx: LowerCtx, node: SceneText): Layer[] {
  const tc: TextContext = {
    rep: ctx.rep,
    fonts: ctx.fonts,
    fontIndex: ctx.fontIndex,
    picks: ctx.fontPicks,
    resolveColor: (st, which, at) => textColor(ctx, st, which, at),
  };
  const built = buildTextLayers(node, tc, (k) => svgId(k === 0 ? node.xpath : `${node.xpath}#line${k}`), { inPoint: 0, outPoint: ctx.durationFrames });
  return built.map((b) => {
    ctx.info.set(b.layer.id, { compFromLocal: b.compFromLocal });
    if (node.hidden) hide(ctx, b.layer, node.xpath);
    return b.layer as TextLayer;
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// features: filter, clip, mask, opacity, blend

function userBBox(node: SceneNode, ctx: LowerCtx, out: Layer[]): { x: number; y: number; w: number; h: number } {
  if (node.kind === 'shape') {
    const e = pathsExtent(node.paths) as Extent;
    return { x: e.min[0], y: e.min[1], w: e.max[0] - e.min[0], h: e.max[1] - e.min[1] };
  }
  const b = unionBounds(ctx, out, false);
  if (!b) return { x: 0, y: 0, w: 0, h: 0 };
  let inv: Mat2x3;
  try {
    inv = invert(node.ctm);
  } catch {
    return { x: 0, y: 0, w: 0, h: 0 };
  }
  const corners: Vec2[] = [b.min, [b.max[0], b.min[1]], b.max, [b.min[0], b.max[1]]].map((p) => applyMat(inv, p as Vec2));
  const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
  return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

function applyFilter(ctx: LowerCtx, node: SceneNode, out: Layer[]): Layer[] {
  const filterEl = node.filter as Element;
  const fr = recognizeFilter(filterEl);
  const fid = attr(filterEl, 'id') ?? '';
  if (fr.unsupported.length) ctx.rep.add('loss', 'SVG_FILTER_UNSUPPORTED', `${node.xpath}: filter #${fid}: ${fr.unsupported.join('; ')}`, node.xpath);
  const s = Math.sqrt(Math.abs(node.ctm[0][0] * node.ctm[1][1] - node.ctm[0][1] * node.ctm[1][0])) || 1;
  const effects: Effect[] = [];
  const styles: LayerStyle[] = [];
  const blendOf = (sh: Shadow, what: string): string | undefined => {
    if (sh.blend === 'normal') return undefined;
    const ae = BLEND[sh.blend];
    if (!ae) ctx.rep.add('loss', 'SVG_FILTER_UNSUPPORTED', `${node.xpath}: ${what} blend mode "${sh.blend}" has no After Effects equivalent; NORMAL is used`, node.xpath);
    return ae;
  };
  fr.dropShadows.forEach((sh, k) => {
    const deg = (Math.atan2(sh.dy, sh.dx) * 180) / Math.PI;
    effects.push({
      kind: 'dropShadow',
      name: fr.dropShadows.length > 1 ? `Drop Shadow ${k + 1}` : 'Drop Shadow',
      color: { k: sh.rgb },
      opacity: { k: r3(sh.alpha) },
      direction: { k: r3((((90 + deg) % 360) + 360) % 360) },
      distance: { k: r3(Math.hypot(sh.dx, sh.dy) * s) },
      softness: { k: r3(2 * sh.sigma * s * ctx.calib.softness) },
    });
    assume(ctx, ctx.calib.keys.softness);
    if (sh.spread) ctx.rep.add('loss', 'SVG_FILTER_UNSUPPORTED', `${node.xpath}: drop shadow spread ${r3(sh.spread * s)} px has no After Effects Drop Shadow equivalent`, node.xpath);
    if (sh.blend !== 'normal') ctx.rep.add('loss', 'SVG_FILTER_UNSUPPORTED', `${node.xpath}: drop shadow blend mode "${sh.blend}" is drawn NORMAL by the Drop Shadow effect`, node.xpath);
  });
  fr.innerShadows.forEach((sh, k) => {
    if (k > 0) {
      ctx.rep.add('loss', 'FRAME_EFFECT_APPROX', `${node.xpath}: After Effects has one Inner Shadow style per layer; inner shadow ${k + 1} of ${fr.innerShadows.length} is dropped`, node.xpath);
      return;
    }
    const st: LayerStyle = {
      kind: 'innerShadow', color: sh.rgb, opacity: r3(sh.alpha),
      angle: r3((Math.atan2(sh.dy, -sh.dx) * 180) / Math.PI), distance: r3(Math.hypot(sh.dx, sh.dy) * s), size: r3(2 * sh.sigma * s), choke: 0,
    };
    const b = blendOf(sh, 'inner shadow');
    if (b) st.blend = b;
    if (sh.spread) ctx.rep.add('loss', 'SVG_FILTER_UNSUPPORTED', `${node.xpath}: inner shadow spread is not mapped to Choke`, node.xpath);
    styles.push(st);
  });
  if (fr.layerBlur !== null && fr.layerBlur > 0) {
    effects.push({ kind: 'gaussianBlur', name: 'Gaussian Blur', blurriness: { k: r3(2 * fr.layerBlur * s * ctx.calib.blur) }, dimensions: 1, repeatEdge: false });
    assume(ctx, ctx.calib.keys.blur);
  }
  const rs = out.filter(isRenderable);
  const needsPrecomp = (effects.length > 0 || styles.length > 0) && !(rs.length === 1 && !(rs[0] as Layer).matte);
  // the background blur plate is cut from the node's own geometry, collected before any precomp hides it
  const bgPaths = fr.backgroundBlur !== null && fr.backgroundBlur > 0 ? compGeometry(ctx, rs) : null;
  if (effects.length || styles.length) {
    let target = needsPrecomp ? null : (rs[0] as Layer);
    if (!target) {
      out = precomp(ctx, out, node, '#precomp-fx', { code: 'ISOLATION_PRECOMP', why: 'a filter on content of several layers applies to the composite' });
      target = out[0] as Layer;
    }
    target.effects.push(...effects);
    target.styles.push(...styles);
  }
  if (bgPaths && fr.backgroundBlur !== null) {
    const plate = backgroundBlur(ctx, node, out, bgPaths, fr.backgroundBlur, s);
    if (plate) {
      // directly below the lowest consumer
      const consumers = out.filter(isRenderable);
      const last = consumers[consumers.length - 1];
      const at = last ? out.indexOf(last) + 1 : out.length;
      out = [...out.slice(0, at), plate, ...out.slice(at)];
    }
  }
  return out;
}

/** The comp-space geometry of layers that have one (shape layers), one entry per layer. */
function compGeometry(ctx: LowerCtx, layers: Layer[]): ClipShape[] {
  const out: ClipShape[] = [];
  for (const l of layers) {
    const inf = ctx.info.get(l.id);
    if (inf && inf.localPaths && inf.localPaths.length) out.push({ paths: transformPaths(inf.localPaths, inf.compFromLocal), rule: inf.fillRule ?? 'nonzero' });
  }
  return out;
}

/**
 * The `» name blur` adjustment layer of a background blur (section 10.15): a solid adjustment layer parented to its node
 * (helperOf and parent = the node, decisions row Importer helper layers), masked by the node's geometry expressed in the
 * node's own layer space, with the Gaussian Blur and a marker naming the radius. Placed directly below the node.
 */
function backgroundBlur(ctx: LowerCtx, node: SceneNode, out: Layer[], geometry: ClipShape[], sigma: number, s: number): AdjustmentLayer | null {
  const primary = out.filter(isRenderable)[0];
  if (!primary) return null;
  const pinf = ctx.info.get(primary.id);
  if (!pinf) return null;
  let localFromComp: Mat2x3;
  try {
    localFromComp = invert(pinf.compFromLocal);
  } catch {
    return null;
  }
  const radius = 2 * sigma * s;
  assume(ctx, ctx.calib.keys.bgBlur);
  const id = svgId(`${node.xpath}#bgblur`);
  const local = geometry.map((g) => ({ paths: transformPaths(g.paths, localFromComp), rule: g.rule }));
  const e = pathsExtent(local.flatMap((g) => g.paths)) ?? { min: [0, 0] as Vec2, max: [1, 1] as Vec2 };
  // the solid reaches three sigmas of the legacy blur past the geometry (shared/bgblur.ts, measured p15): the backdrop
  // beyond the node feeds the blur and the solid's own edge stays out of the masked region
  const blurriness = r3(radius * ctx.calib.bgBlur);
  const margin = backgroundBlurMargin(blurriness);
  const shiftM = translate(margin - e.min[0], margin - e.min[1]);
  const masks: Mask[] = [];
  for (const g of local) {
    const paths = transformPaths(g.paths, shiftM);
    for (const m of compoundModes(paths, g.rule)) masks.push(maskOf(`${id}#mask${masks.length}`, `Mask ${masks.length + 1}`, paths[m.index] as BezierPath, masks.length === 0 ? 'ADD' : m.mode, false));
  }
  const solidW = Math.max(1, Math.ceil(e.max[0] - e.min[0])) + 2 * margin, solidH = Math.max(1, Math.ceil(e.max[1] - e.min[1])) + 2 * margin;
  const solidId = svgId(`solid:${solidW}x${solidH}`);
  if (!ctx.footage.some((f) => f.id === solidId)) {
    ctx.footage.push({ id: solidId, name: `aeb blur plate ${solidW}x${solidH}`, folder: ctx.folders.solids, label: 6, source: { kind: 'solid', color: [1, 1, 1], width: solidW, height: solidH } });
    ctx.usedFolders.add(ctx.folders.solids);
  }
  const adj: AdjustmentLayer = { ...layerBase(ctx, id, `\u00bb ${node.name} blur`), kind: 'adjustment', footage: solidId, role: 'bgblur', helperOf: primary.id, parent: primary.id, origin: { svg: { id: node.idAttr, xpath: node.xpath } } };
  adj.ae.label = 6;
  adj.transform = { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: v2([e.min[0] - margin, e.min[1] - margin]) } };
  adj.masks = masks;
  adj.effects = [backgroundBlurEffect(blurriness)];
  // frame 1: frame 0 holds the emitter's identity marker (AE keeps one marker per time)
  adj.markers = [{ t: Math.min(1, Math.max(0, ctx.durationFrames - 1)), comment: `background blur: radius ${r3(radius)} px x ${ctx.calib.bgBlur} = ${blurriness} blurriness, Gaussian Blur (Legacy), backdrop sampled ${margin} px past the node` }];
  ctx.info.set(id, { compFromLocal: mul(pinf.compFromLocal, translate(e.min[0] - margin, e.min[1] - margin)) });
  if (!masks.length) ctx.rep.add('warn', 'BACKGROUND_BLUR_ADJUSTMENT', `${node.xpath}: background blur behind content without vector geometry blurs the plate's whole box`, id);
  ctx.rep.add('info', 'BACKGROUND_BLUR_ADJUSTMENT', `${node.xpath}: background blur as the adjustment layer "${adj.name}" below its node (section 10.15)`, id);
  return adj;
}

interface ClipShape { paths: BezierPath[]; rule: 'nonzero' | 'evenodd' }

/** The clip region in comp space: one entry per clipPath child. */
function clipGeometry(ctx: LowerCtx, node: SceneNode, out: Layer[]): ClipShape[] | null {
  const clipEl = node.clip as Element;
  const clipStyle = cascade(clipEl);
  const own = parseTransform(attr(clipEl, 'transform')) ?? IDENTITY;
  let base = mul(node.ctm, own);
  if (attr(clipEl, 'clipPathUnits') === 'objectBoundingBox') {
    const b = userBBox(node, ctx, out);
    base = mul(base, translate(b.x, b.y), scaleMat(b.w, b.h));
  }
  if (attr(clipEl, 'clip-path')) ctx.rep.add('loss', 'SVG_UNSUPPORTED', `${node.xpath}: a clip-path on a <clipPath> is ignored`, node.xpath);
  const shapes: ClipShape[] = [];
  for (const kid of childElements(clipEl)) {
    const nodes = ctx.walkContent(kid, base, `${node.xpath}#clip>`);
    const flat: SceneNode[] = [];
    const visit = (n: SceneNode): void => {
      if (n.kind === 'group') n.children.forEach(visit);
      else flat.push(n);
    };
    nodes.forEach(visit);
    for (const n of flat) {
      if (n.kind !== 'shape') {
        ctx.rep.add('loss', 'SVG_UNSUPPORTED', `${node.xpath}: <${tagOf(n.el)}> inside a clipPath is not used for clipping`, node.xpath);
        continue;
      }
      const st = computeStyle(n.el, clipStyle);
      shapes.push({ paths: transformPaths(n.paths, n.ctm), rule: st.clipRule });
    }
  }
  return shapes;
}

/** The computed style of an element from the root down (resources such as masks and clips inherit from their own ancestors). */
function cascade(el: Element): Style {
  const chain: Element[] = [];
  for (let n: Element | null = el; n && n.nodeType === 1; n = n.parentNode as Element | null) chain.unshift(n);
  let st: Style = INITIAL_STYLE;
  for (const e of chain) st = computeStyle(e, st);
  return st;
}

function containsRect(outer: Extent, inner: Extent, eps = 0.5): boolean {
  return outer.min[0] <= inner.min[0] + eps && outer.min[1] <= inner.min[1] + eps && outer.max[0] >= inner.max[0] - eps && outer.max[1] >= inner.max[1] - eps;
}

/** Why a comp-space rectangle clips nothing: it holds the whole frame, the whole comp or all of the content; null otherwise. */
function coversAll(ctx: LowerCtx, rect: Extent, out: Layer[]): string | null {
  const comp: Extent = { min: [0, 0], max: [ctx.compW, ctx.compH] };
  if (containsRect(rect, ctx.viewportRect) || containsRect(rect, comp)) return 'the whole frame';
  const content = unionBounds(ctx, out, true, isRenderable);
  if (content && containsRect(rect, content, 0.01)) return 'all of its content';
  return null;
}

function applyClip(ctx: LowerCtx, node: SceneNode, out: Layer[]): Layer[] {
  const shapes = clipGeometry(ctx, node, out);
  if (!shapes) return out;
  const clipId = attr(node.clip as Element, 'id') ?? '';
  if (!shapes.length) {
    ctx.rep.add('warn', 'SVG_UNSUPPORTED', `${node.xpath}: clip-path #${clipId} has no usable geometry; the content is kept unclipped`, node.xpath);
    return out;
  }
  // a rectangle that covers the whole comp, or everything the node draws, clips nothing
  if (shapes.length === 1) {
    const rect = axisRect((shapes[0] as ClipShape).paths);
    if (rect) {
      const why = coversAll(ctx, rect, out);
      if (why) {
        ctx.rep.add('info', 'SVG_CLIP_DROPPED', `${node.xpath}: clip-path #${clipId} is a rectangle that covers ${why} (Figma's frame clip); not built`, node.xpath);
        return out;
      }
    }
  }
  const rs = out.filter(isRenderable);
  const one = rs.length === 1 ? (rs[0] as Layer) : null;
  const inf = one ? ctx.info.get(one.id) : undefined;
  if (one && inf && !one.matte && !one.masks.length && !one.effects.length && !one.styles.length && one.kind !== 'precomp') {
    let localFromComp: Mat2x3;
    try {
      localFromComp = invert(inf.compFromLocal);
    } catch {
      localFromComp = IDENTITY;
    }
    for (const sh of shapes) {
      const local = transformPaths(sh.paths, localFromComp);
      for (const m of compoundModes(local, sh.rule)) {
        const n = one.masks.length;
        one.masks.push(maskOf(`${one.id}#clip${n}`, `Clip ${n + 1}`, local[m.index] as BezierPath, n === 0 ? 'ADD' : m.mode, false, 'clip'));
      }
    }
    ctx.rep.add('info', 'SVG_CLIP_MASK', `${node.xpath}: clip-path #${clipId} became ${one.masks.length} same-layer mask(s) on "${one.name}"`, one.id);
    return out;
  }
  if (rs.some((l) => l.matte)) out = precomp(ctx, out, node, '#precomp-clip', { code: 'MATTE_PRECOMP', why: 'a clip over content that already uses a track matte' });
  const built = compPathsLayer(ctx, svgId(`${node.xpath}#clip`), `▨ ${node.name}`, shapes);
  if (!built) return out;
  built.layer.origin = { svg: { id: clipId, xpath: node.xpath } };
  ctx.rep.add('info', 'SVG_CLIP_MATTE', `${node.xpath}: clip-path #${clipId} became the alpha matte "${built.layer.name}"`, built.layer.id);
  return attachMatte(ctx, out, [built.layer], built.layer, 'ALPHA');
}

const sameGeometry = (a: BezierPath[], b: BezierPath[]): boolean =>
  a.length === b.length && a.every((p, k) => {
    const q = b[k] as BezierPath;
    return p.closed === q.closed && p.v.length === q.v.length && p.v.every((v, j) => Math.abs(v[0] - (q.v[j] as Vec2)[0]) < 1e-4 && Math.abs(v[1] - (q.v[j] as Vec2)[1]) < 1e-4);
  });

/** Figma's stroke-align masks (svgSimplifyStroke off): the doubled stroke clipped inside or outside the fill geometry. */
function strokeAlignMask(ctx: LowerCtx, node: SceneNode, out: Layer[]): Layer[] | null {
  if (node.kind !== 'shape' || out.length !== 1) return null;
  const layer = out[0] as Layer;
  const inf = ctx.info.get(layer.id);
  if (layer.kind !== 'shape' || !inf || !inf.localPaths || layer.masks.length || layer.matte) return null;
  const maskEl = node.mask as Element;
  const id = attr(maskEl, 'id') ?? '';
  const kids = childElements(maskEl);
  const content = kids.flatMap((k) => ctx.walkContent(k, node.ctm, `${node.xpath}#mask>`));
  const shapesOf = content.filter((n): n is SceneShape => n.kind === 'shape');
  // Figma names these masks path-N-inside-N; a mask that is the stroked shape's own geometry filled opaque white is the
  // same construction under another id
  const ownShape = shapesOf.length === 1 && content.length === 1 && node.style.stroke.kind !== 'none' && sameGeometry((shapesOf[0] as SceneShape).paths, node.paths) && opaqueWhite((shapesOf[0] as SceneShape).style);
  const inside = /^path-\d+-inside-\d+/.test(id) || ownShape;
  const outside = /^path-\d+-outside-\d+/.test(id);
  if (!inside && !outside) return null;
  const local = inf.localPaths;
  const modes = compoundModes(local, node.style.fillRule);
  if (!modes.length) return null;
  if (inside) {
    modes.forEach((m, n) => layer.masks.push(maskOf(`${layer.id}#inside${n}`, `Mask ${n + 1}`, local[m.index] as BezierPath, n === 0 ? 'ADD' : m.mode, false, 'fillGeometry')));
  } else {
    let outer = 0;
    modes.forEach((m, n) => {
      if (m.depth === 0) {
        layer.masks.push(maskOf(`${layer.id}#outside${n}`, `Mask ${n + 1}`, local[m.index] as BezierPath, outer === 0 ? 'ADD' : 'INTERSECT', true));
        outer += 1;
      } else {
        layer.masks.push(maskOf(`${layer.id}#outside${n}`, `Mask ${n + 1}`, local[m.index] as BezierPath, m.mode === 'SUBTRACT' ? 'ADD' : 'SUBTRACT', false));
      }
    });
  }
  const st = layer.kind === 'shape' ? findStrokeWidth(layer) : null;
  ctx.rep.add('info', 'SVG_STROKE_ALIGN_RECOVERED', `${node.xpath}: mask #${id} is Figma's ${inside ? 'INSIDE' : 'OUTSIDE'} stroke; built as construction (a): the ${st ?? '?'} px stroke (twice the Figma weight) clipped by ${layer.masks.length} same-layer mask(s) from the fill geometry`, layer.id);
  ctx.plan.push(decision('stroke', layer.id, 'SVG_STROKE_ALIGN_RECOVERED', { construction: inside ? 'a-mask' : 'a-helper', masks: layer.masks }));
  return out;
}

function opaqueWhite(st: Style): boolean {
  const f = st.fill;
  const c = f.kind === 'color' ? { rgb: f.rgb, alpha: f.alpha } : f.kind === 'currentColor' ? st.color : null;
  return !!c && c.rgb.every((x) => x >= 0.999) && c.alpha * st.fillOpacity >= 0.999 && st.opacity >= 0.999;
}

function findStrokeWidth(layer: ShapeLayer): number | null {
  const stack: ShapeItem[] = [...layer.contents];
  while (stack.length) {
    const it = stack.pop() as ShapeItem;
    if (it.kind === 'group') stack.push(...it.items);
    else if ((it.kind === 'stroke' || it.kind === 'gradientStroke') && 'k' in it.width) return it.width.k;
  }
  return null;
}

/** Opaque white solid fills only (a luminance mask that equals an alpha mask). */
function whiteOnly(layers: Layer[]): boolean {
  for (const l of layers) {
    if (l.kind !== 'shape') return false;
    const stack: ShapeItem[] = [...l.contents];
    while (stack.length) {
      const it = stack.pop() as ShapeItem;
      if (it.kind === 'group') {
        stack.push(...it.items);
        if ('k' in it.transform.opacity && it.transform.opacity.k !== 100) return false;
      } else if (it.kind === 'fill' || it.kind === 'stroke') {
        const c = 'k' in it.color ? it.color.k : null;
        const o = 'k' in it.opacity ? it.opacity.k : 0;
        if (!c || c.some((x) => x < 0.999) || o < 99.9) return false;
      } else if (it.kind === 'gradientFill' || it.kind === 'gradientStroke') return false;
    }
    if (!('k' in l.opacity) || l.opacity.k !== 100) return false;
  }
  return true;
}

/** Every paint fully opaque (any color): an alpha mask made of it is a plain region. */
function opaqueOnly(layer: ShapeLayer): boolean {
  if (!('k' in layer.opacity) || layer.opacity.k !== 100) return false;
  const stack: ShapeItem[] = [...layer.contents];
  while (stack.length) {
    const it = stack.pop() as ShapeItem;
    if (it.kind === 'group') {
      if (!('k' in it.transform.opacity) || it.transform.opacity.k !== 100) return false;
      stack.push(...it.items);
    } else if (it.kind === 'fill' || it.kind === 'stroke') {
      if (!('k' in it.opacity) || it.opacity.k < 99.9) return false;
    } else if (it.kind === 'gradientFill' || it.kind === 'gradientStroke') {
      if (it.stops.alpha.some((a) => a.a < 0.999) || !('k' in it.opacity) || it.opacity.k < 99.9) return false;
    }
  }
  return true;
}

function applyMask(ctx: LowerCtx, node: SceneNode, out: Layer[]): Layer[] {
  const trick = strokeAlignMask(ctx, node, out);
  if (trick) return trick;
  const maskEl = node.mask as Element;
  const id = attr(maskEl, 'id') ?? '';
  const maskStyle = cascade(maskEl);
  let ctm = node.ctm;
  if (attr(maskEl, 'maskContentUnits') === 'objectBoundingBox') {
    const b = userBBox(node, ctx, out);
    ctm = mul(ctm, translate(b.x, b.y), scaleMat(b.w, b.h));
  }
  const nodes = childElements(maskEl).flatMap((k) => ctx.walkContent(k, ctm, `${node.xpath}#mask>`));
  const group: SceneGroup = { ...node, xpath: `${node.xpath}#mask`, name: `▨ ${node.name}`, kind: 'group', children: nodes, named: false, filter: null, mask: null, clip: null, opacity: 1, blend: 'normal', hidden: false };
  const ml = lowerChildren(ctx, group);
  if (!ml.filter(isRenderable).length) {
    ctx.rep.add('warn', 'SVG_UNSUPPORTED', `${node.xpath}: mask #${id} draws nothing; the content is kept unmasked`, node.xpath);
    return out;
  }
  const white = whiteOnly(ml.filter(isRenderable));
  const type: 'ALPHA' | 'LUMA' = maskStyle.maskType === 'alpha' || white ? 'ALPHA' : 'LUMA';
  // an opaque rectangle mask that covers the frame or the content masks nothing (Figma writes these around imports)
  if (ml.length === 1 && (ml[0] as Layer).kind === 'shape' && (white || maskStyle.maskType === 'alpha') && opaqueOnly(ml[0] as ShapeLayer)) {
    const inf = ctx.info.get((ml[0] as Layer).id);
    const rect = inf && inf.localPaths ? axisRect(transformPaths(inf.localPaths, inf.compFromLocal)) : null;
    const why = rect ? coversAll(ctx, rect, out) : null;
    if (why) {
      ctx.rep.add('info', 'SVG_CLIP_DROPPED', `${node.xpath}: mask #${id} is an opaque rectangle that covers ${why}; not built`, node.xpath);
      return out;
    }
  }
  if (out.filter(isRenderable).some((l) => l.matte)) out = precomp(ctx, out, node, '#precomp-mask', { code: 'MATTE_PRECOMP', why: 'a mask over content that already uses a track matte' });
  let mlayers = ml;
  const mr = ml.filter(isRenderable);
  if (mr.length !== 1 || (mr[0] as Layer).matte || ml.length !== 1) {
    mlayers = precomp(ctx, ml, group, '#precomp', { code: 'MATTE_PRECOMP', why: `mask #${id} holds several layers` });
  }
  const matte = mlayers[0] as Layer;
  matte.name = `▨ ${node.name}`;
  ctx.rep.add('info', 'SVG_MASK_MATTE', `${node.xpath}: mask #${id} (${maskStyle.maskType ?? 'luminance'}) became the ${type} matte "${matte.name}"`, matte.id);
  return attachMatte(ctx, out, mlayers, matte, type);
}

function applyOpacity(ctx: LowerCtx, node: SceneNode, out: Layer[]): Layer[] {
  const rs = out.filter(isRenderable);
  if (!rs.length) return out;
  if (rs.length === 1) {
    const l = rs[0] as Layer;
    if (l.kind === 'shape' && l.contents.length === 1 && (l.contents[0] as ShapeItem).kind === 'group') {
      const g = l.contents[0] as ShapeGroup;
      const cur = 'k' in g.transform.opacity ? g.transform.opacity.k : 100;
      g.transform.opacity = { k: r3(cur * node.opacity) };
      ctx.rep.add('info', 'GROUP_OPACITY_INLINE', `${node.xpath}: opacity ${r3(node.opacity * 100)}% on the root group of "${l.name}" (atomic in AE, measured p05)`, l.id);
    } else {
      const cur = 'k' in l.opacity ? l.opacity.k : 100;
      l.opacity = { k: r3(cur * node.opacity) };
    }
    return out;
  }
  const res = precomp(ctx, out, node, '#precomp-opacity', { code: 'GROUP_OPACITY_PRECOMP', why: `opacity ${r3(node.opacity * 100)}% on content of several layers` });
  const p = res[0] as Layer;
  p.opacity = { k: r3(node.opacity * 100) };
  return res;
}

function applyBlend(ctx: LowerCtx, node: SceneNode, out: Layer[]): Layer[] {
  const ae = BLEND[node.blend];
  if (!ae) {
    ctx.rep.add('loss', 'SVG_UNSUPPORTED', `${node.xpath}: mix-blend-mode "${node.blend}" has no After Effects equivalent; NORMAL is used`, node.xpath);
    return out;
  }
  const rs = out.filter(isRenderable);
  if (rs.length === 1 && (rs[0] as Layer).blend === 'NORMAL') {
    (rs[0] as Layer).blend = ae;
    return out;
  }
  const res = precomp(ctx, out, node, '#precomp-blend', { code: 'ISOLATION_PRECOMP', why: `mix-blend-mode ${node.blend} on content of several layers` });
  (res[0] as Layer).blend = ae;
  return res;
}

function applyFeatures(ctx: LowerCtx, node: SceneNode, out: Layer[]): Layer[] {
  if (!out.length) return out;
  const before = out;
  if (node.filter) out = applyFilter(ctx, node, out);
  if (node.clip) out = applyClip(ctx, node, out);
  if (node.mask) out = applyMask(ctx, node, out);
  if (node.opacity < 1) out = applyOpacity(ctx, node, out);
  if (node.blend !== 'normal') out = applyBlend(ctx, node, out);
  const precomposed = out.length === 1 && before.length >= 1 && (out[0] as Layer).kind === 'precomp' && !before.includes(out[0] as Layer);
  if (node.kind === 'group' && node.named && !ctx.flattenPlainGroups && !precomposed && out.filter(isRenderable).length > 1) out = addGuide(ctx, out, node);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// the walk

/** True when neither paint of the shape is a pattern (image fills get their own footage layer and never merge). */
function paintKey(ctx: LowerCtx, n: SceneShape): boolean {
  const pattern = (p: SceneShape['style']['fill']): boolean => {
    if (p.kind !== 'url') return false;
    const el = ctx.p.byId.get(p.id);
    return el !== undefined && tagOf(el) === 'pattern';
  };
  return !pattern(n.style.fill) && !pattern(n.style.stroke);
}

/** Figma writes one element per fill of a multi-fill node: consecutive identical geometries merge into one layer. */
function mergeable(ctx: LowerCtx, a: SceneNode, b: SceneNode): boolean {
  if (a.kind !== 'shape' || b.kind !== 'shape') return false;
  if (a.filter || a.mask || a.clip || b.filter || b.mask || b.clip) return false;
  if (a.opacity !== 1 || b.opacity !== 1 || a.blend !== 'normal' || b.blend !== 'normal' || a.hidden !== b.hidden) return false;
  if (!paintKey(ctx, a) || !paintKey(ctx, b)) return false;
  if (a.ctm.some((row, i) => row.some((v, j) => Math.abs(v - (b.ctm[i] as number[])[j]!) > 1e-9))) return false;
  if ((a.prim?.type ?? null) !== (b.prim?.type ?? null)) return false;
  return sameGeometry(a.paths, b.paths);
}

export function lowerNode(ctx: LowerCtx, node: SceneNode): Layer[] {
  let out: Layer[];
  if (node.kind === 'group') out = lowerChildren(ctx, node);
  else if (node.kind === 'shape') out = lowerShapes(ctx, [node]);
  else if (node.kind === 'text') out = lowerText(ctx, node);
  else out = lowerImage(ctx, node);
  return applyFeatures(ctx, node, out);
}

/** A group's children, top first, with multi-fill runs merged. */
export function lowerChildren(ctx: LowerCtx, group: SceneGroup): Layer[] {
  const runs: SceneNode[][] = [];
  for (const kid of group.children) {
    const last = runs[runs.length - 1];
    if (last && mergeable(ctx, last[0] as SceneNode, kid)) last.push(kid);
    else runs.push([kid]);
  }
  const out: Layer[] = [];
  for (let k = runs.length - 1; k >= 0; k -= 1) {
    const run = runs[k] as SceneNode[];
    if (run.length > 1) {
      ctx.rep.add('info', 'SVG_FILLS_MERGED', `${(run[0] as SceneNode).xpath}: ${run.length} elements with identical geometry merged into one layer with ${run.length} paint sets (Figma writes one element per fill)`, (run[0] as SceneNode).xpath);
      out.push(...lowerShapes(ctx, run as SceneShape[]));
    } else out.push(...lowerNode(ctx, run[0] as SceneNode));
  }
  return out;
}
