// IR to Lottie projection with a loss list (ARCHITECTURE.md sections 4 and 8). The projection is for preview only: the AE
// build never reads it. Every IR feature is either mapped onto its Lottie form or reported: IR_LOTTIE_UNSUPPORTED (the
// Lottie format has no place for it, so no backend can show it), EXPRESSION_DROPPED, TEXT_RUNS_PREVIEW, FONT_SUBSTITUTED
// and GLYPHS_MISSING (text), BAKED_TRACK and CT_FORCED_OFF (listed for fidelity.md). What a particular backend cannot show
// of what the Lottie does carry is fidelity()'s job (BACKEND_CANNOT_SHOW).
//
// Conventions: Bodymovin 5.12.2 dialect (v '5.12.2', modern keys, st and sr on every layer, all five ks members, a
// trailing tr in every gr, o on every fl and st, o and x on masks); IR layers[0] is Lottie layers[0] (top); shape items
// keep their order (both are AE order); layer Position, Anchor and Scale carry AE's third element; times are frames.
import type {
  AeirProject, Animated, BezierPath, Comp, Effect, FontRef, Footage, GradientStops, Layer, LayerStyle, Mask, PrecompLayer,
  ReportItem, RGB, ShapeGroup, ShapeItem, ShapeLayer, TextAnimator, TextDocument, TextLayer, Vec2,
} from '../ir/types.ts';
import { round3 } from '../shared/index.ts';
import { get as calibration } from '../calibration.ts';
import { layerMatrix } from '../shared/bounds.ts';
import { apply as applyMat, fromTransform, multiply } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import type { EaseKind } from '../shared/index.ts';
import { encodeColor, encodePath, firstValue, isKeyed, round6, toLottieProp, type WriteOptions } from './keys.ts';
import { buildGlyphs, drawnText, lottieFontNames, type GlyphBuild, type LottieFontNames } from './glyphs.ts';
import { bmOf, EFFECT, EV, LAYER_TYPE, lottieMaskMode, lottieMatteType } from './tables.ts';
import { item } from './report.ts';
import { fidelity } from './fidelity.ts';
import type {
  Char, LottieAnimation, LottieAsset, LottieEffect, LottieEffectValue, LottieFont, LottieLayer, LottieMarker, LottieProp,
  LottieShape, LottieTextDocument, ProjectOptions, ProjectResult,
} from './types.ts';

const STAGE = 'project';
export const LOTTIE_VERSION = '5.12.2';
/**
 * The id of the empty composition the glyph marker references. Skottie (CanvasKit 0.42, measured 2026-10-28) resolves
 * native typefaces first and its last-resort typeface counts as resolved, so chars[] outlines are used only when a
 * composition glyph (`t: 1`) is present; the projection adds one empty composition glyph under a family no font uses,
 * which lottie-web never matches either.
 */
export const GLYPH_MARKER_COMP = '__aeb_glyph_marker';

interface Ctx {
  doc: AeirProject;
  opts: ProjectOptions;
  report: ReportItem[];
  fr: number;
  compFps: number; // the frame rate of the comp being projected: an ae block's speeds are per second of that comp
  names: Map<string, LottieFontNames>;
  fontsUsed: Set<string>;
  glyphs: GlyphBuild | undefined;
  footageById: Map<string, Footage>;
  assetsOut: LottieAsset[];
  imageAssetIds: Map<string, string>; // IR asset id -> Lottie asset id
  files: Record<string, string>;
  compsOut: Set<string>;
  compQueue: { comp: Comp; ci: number; offset: number }[];
  // comps the projection makes itself (the stencil precomp of a Stencil Alpha layer), by id
  synthetic: Map<string, { comp: Comp; ci: number; offset: number }>;
  // null copies of a chain above a stencil, inside its precomp: they report nothing and own no layer id
  parentCopies: Set<Layer>;
}

/** The contract of section 4: the IR as a Lottie animation plus the projection's loss list. */
export function project(doc: AeirProject, opts: ProjectOptions = {}): ProjectResult {
  const root = opts.comp ? doc.comps.find((c) => c.id === opts.comp) : doc.comps[0];
  if (!root) throw new Error(opts.comp ? `project: no comp ${opts.comp}` : 'project: the document has no comps');
  const ctx: Ctx = {
    doc,
    opts,
    report: [],
    fr: root.fps > 0 ? root.fps : 30,
    compFps: root.fps > 0 ? root.fps : 30,
    names: lottieFontNames(doc.fonts),
    fontsUsed: new Set(),
    glyphs: undefined,
    footageById: new Map(doc.footage.map((f) => [f.id, f])),
    assetsOut: [],
    imageAssetIds: new Map(),
    files: {},
    compsOut: new Set([root.id]),
    compQueue: [],
    synthetic: new Map(),
    parentCopies: new Set(),
  };
  if (opts.glyphs !== false) ctx.glyphs = buildGlyphs(doc, opts.fonts ?? []);

  const layers = projectLayers(ctx, root, compIndex(doc, root.id));
  // Precomps are projected breadth-first as they are referenced; each becomes one comp asset.
  const compAssets: LottieAsset[] = [];
  while (ctx.compQueue.length) {
    const { comp, ci, offset } = ctx.compQueue.shift() as { comp: Comp; ci: number; offset: number };
    compAssets.push({ id: comp.id, nm: comp.name, fr: comp.fps, layers: projectLayers(ctx, comp, ci, offset) });
    if (comp.fps !== ctx.fr) {
      ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `comp "${comp.name}" runs at ${comp.fps} fps; Lottie plays every comp at the root ${ctx.fr} fps`, `/comps/${compIndex(doc, comp.id)}/fps`, { feature: 'compFps' }));
    }
  }

  // Section 8: ip is 0, so a frame number is a comp frame on all three backends, in the contact sheet and against AE's
  // frame-<n>.png. The work area is not the comp's length: AE's render queue reads it, the preview shows the whole comp
  // (comp.duration() can leave a stale, longer one behind).
  const lottie: LottieAnimation = {
    v: LOTTIE_VERSION,
    fr: ctx.fr,
    ip: 0,
    op: root.durationFrames,
    w: root.width,
    h: root.height,
    nm: root.name,
    ddd: 0,
    assets: [...ctx.assetsOut, ...compAssets],
    layers,
    meta: { g: 'aebridge lottie projection', a: '', k: [], d: '', tc: '', custom: { aeir: doc.id, comp: root.id, source: doc.meta.source.kind } },
  };
  const fonts = projectFonts(ctx);
  if (fonts.length) lottie.fonts = { list: fonts };
  const fontAssets: Record<string, string> = {};
  for (const id of ctx.fontsUsed) {
    const n = ctx.names.get(id);
    if (n) fontAssets[n.fName] = id;
  }
  const chars = projectChars(ctx);
  if (chars.length) {
    lottie.chars = chars;
    lottie.assets.push({ id: GLYPH_MARKER_COMP, nm: 'aeb glyph marker', layers: [] });
  }
  const markers = root.markers.map((m): LottieMarker => ({ cm: m.comment, tm: m.t, dr: m.duration ?? 0 }));
  if (markers.length) lottie.markers = markers;
  for (const d of doc.plan) {
    if (d.kind === 'ctOff') {
      ctx.report.push(item('info', 'CT_FORCED_OFF', STAGE, `collapse transformations was forced off on ${d.target} (${d.params.reason}); Lottie precomps always render that way`, d.target, { reason: d.params.reason }));
    }
  }
  if (opts.backend) ctx.report.push(...fidelity(lottie, opts.backend));
  return { lottie, report: ctx.report, files: ctx.files, fontAssets };
}

function compIndex(doc: AeirProject, id: string): number {
  return doc.comps.findIndex((c) => c.id === id);
}

// ------------------------------------------------------------------------------------------------------------ props

function w(ctx: Ctx, kind: EaseKind, at: string, spatialDims?: 2 | 3): WriteOptions {
  const out: WriteOptions = {
    kind, fps: ctx.compFps, expressions: ctx.opts.expressions === true,
    onSampled: (from, to) => {
      ctx.report.push(item('info', 'EASE_DIMENSIONS_SAMPLED', STAGE, `the dimensions of the segment at ${at}, frames ${from} to ${to}, ease differently; Skottie reads one ease per segment, so the preview plays one linear key per frame there (After Effects gets the eases as written)`, at, { from, to }));
    },
  };
  if (spatialDims) out.spatialDims = spatialDims;
  return out;
}

/** Reports what a track carries that the projection drops or only lists (expressions, baked keys). */
function noteTrack(ctx: Ctx, a: Animated<unknown>, at: string): void {
  if (typeof a.expression === 'string' && ctx.opts.expressions !== true) {
    ctx.report.push(item('warn', 'EXPRESSION_DROPPED', STAGE, `the expression at ${at} is not projected (expressions are off for the preview; pass expressions: true to carry it as Lottie x)`, at));
  }
  if (isKeyed(a) && a.baked) {
    ctx.report.push(item('info', 'BAKED_TRACK', STAGE, `the track at ${at} is baked (${a.baked.kind}, frames ${a.baked.from} to ${a.baked.to}); the preview plays the baked keys`, at, { kind: a.baked.kind, from: a.baked.from, to: a.baked.to }));
  }
  if (isKeyed(a) && a.keys.some((k) => k.ae?.roving === true)) {
    ctx.report.push(item('warn', 'IR_LOTTIE_UNSUPPORTED', STAGE, `the track at ${at} has a roving key: After Effects assigns its time from the path's speed and Lottie has no roving keys, so the preview plays it at its stored frame`, at, { feature: 'roving' }));
  }
}

function scalarProp(ctx: Ctx, a: Animated<number>, at: string, scale = 1): LottieProp {
  noteTrack(ctx, a as Animated<unknown>, at);
  return toLottieProp(a, (v) => v * scale, w(ctx, 'oneD', at));
}

function vecProp(ctx: Ctx, a: Animated<Vec2>, at: string, kind: EaseKind, third?: number): LottieProp {
  noteTrack(ctx, a as Animated<unknown>, at);
  const enc = (v: Vec2): number[] => (third === undefined ? [v[0], v[1]] : [v[0], v[1], third]);
  return toLottieProp(a, enc, w(ctx, kind, at, third === undefined ? 2 : 3));
}

function colorProp(ctx: Ctx, a: Animated<RGB>, at: string): LottieProp {
  noteTrack(ctx, a as Animated<unknown>, at);
  return toLottieProp(a, (v) => encodeColor(v), w(ctx, 'color', at));
}

function pathProp(ctx: Ctx, a: Animated<BezierPath>, at: string): LottieProp {
  noteTrack(ctx, a as Animated<unknown>, at);
  return toLottieProp(a, (v) => encodePath(v), w(ctx, 'shape', at), (v) => [encodePath(v)]);
}

const staticProp = (k: unknown): LottieProp => ({ a: 0, k });

// ----------------------------------------------------------------------------------------------------------- layers

function blendBm(ctx: Ctx, blend: string | undefined, at: string, what: string): number {
  const bm = bmOf(blend);
  if (typeof bm === 'number') return bm;
  ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `${what}: blend mode ${String(blend)} ${bm === null ? 'has no Lottie bm' : 'is not an AE BlendingMode name'}; the preview uses Normal`, at, { feature: 'blend', blend }));
  return 0;
}

function projectLayers(ctx: Ctx, comp: Comp, ci: number, offset = 0): LottieLayer[] {
  ctx.compFps = comp.fps > 0 ? comp.fps : ctx.fr;
  const split = stencilSplit(ctx, comp, ci, offset);
  if (split !== null) comp = split;
  const base = `/comps/${ci}/layers`;
  const indOf = new Map<string, number>();
  comp.layers.forEach((l, i) => indOf.set(l.id, i + 1));
  let nextInd = comp.layers.length + 1;
  const solo = comp.layers.some((l) => l.ae.solo === true);
  const consumers = new Map<string, number[]>(); // matte source id -> consumer indexes, top first
  comp.layers.forEach((l, i) => {
    if (!l.matte) return;
    const list = consumers.get(l.matte.source) ?? [];
    list.push(i);
    consumers.set(l.matte.source, list);
  });
  const indexOf = new Map(comp.layers.map((l, i) => [l.id, i]));

  // Which consumer the original matte layer serves (the one directly below it), and the copies the others need.
  const servedByOriginal = new Map<number, string>(); // consumer index -> source id
  const needsCopy = new Map<number, string>();
  for (const [source, list] of consumers) {
    const si = indexOf.get(source);
    if (si === undefined) {
      for (const ci2 of list) ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer "${(comp.layers[ci2] as Layer).name}" names a matte ${source} that is not in its comp; the matte is dropped`, `${base}/${ci2 + offset}/matte`, { feature: 'matte' }));
      continue;
    }
    for (const c of list) {
      if (c === si + 1) servedByOriginal.set(c, source);
      else needsCopy.set(c, source);
    }
  }

  // IR pointer of a layer: its index in the IR comp (a stencil precomp holds the layers from `offset` on)
  const ptr = (i: number): string => `${base}/${i + offset}`;
  const out: LottieLayer[] = [];
  comp.layers.forEach((layer, i) => {
    const at = ptr(i);
    const isSource = consumers.has(layer.id) && indexOf.has(layer.id);
    const consumerCopy = needsCopy.get(i);
    if (consumerCopy !== undefined) {
      const si = indexOf.get(consumerCopy) as number;
      const src = comp.layers[si] as Layer;
      const copy = projectLayer(ctx, src, ptr(si), comp, indOf, solo, true);
      copy.ind = nextInd++;
      copy.td = 1;
      delete copy.hd;
      if (src.ae.enabled === false) copy.hd = true;
      delete copy.ln;
      copy.nm = `${src.name} (matte copy)`;
      out.push(copy);
      const l = projectLayer(ctx, layer, at, comp, indOf, solo, false);
      l.tt = lottieMatteType(layer.matte?.type ?? 'ALPHA');
      l.tp = copy.ind;
      out.push(l);
      return;
    }
    const copyOfParent = ctx.parentCopies.has(layer);
    const l = projectLayer(ctx, layer, at, comp, indOf, solo, copyOfParent);
    if (copyOfParent) delete l.ln;
    if (isSource) {
      const servesBelow = [...servedByOriginal.entries()].some(([c, s]) => s === layer.id && c === i + 1);
      if (servesBelow) l.td = 1;
      else l.hd = true; // AE switches a matte's video off; the copies above each consumer do the matting
    }
    const served = servedByOriginal.get(i);
    if (served !== undefined && layer.matte) {
      l.tt = lottieMatteType(layer.matte.type);
      l.tp = indOf.get(served) as number;
    }
    out.push(l);
  });
  return out;
}

function projectLayer(ctx: Ctx, layer: Layer, at: string, comp: Comp, indOf: Map<string, number>, solo: boolean, quiet: boolean): LottieLayer {
  // `quiet` projects a matte copy: the original already reported everything about this layer.
  const report = ctx.report;
  if (quiet) ctx.report = [];
  try {
    return projectLayerInner(ctx, layer, at, comp, indOf, solo);
  } finally {
    ctx.report = report;
  }
}

function projectLayerInner(ctx: Ctx, layer: Layer, at: string, comp: Comp, indOf: Map<string, number>, solo: boolean): LottieLayer {
  const t = layer.transform;
  const ks: LottieLayer['ks'] = {
    o: scalarProp(ctx, layer.opacity, `${at}/opacity`),
    r: scalarProp(ctx, t.rotation, `${at}/transform/rotation`),
    p: 'separated' in t.position
      ? { s: true, x: scalarProp(ctx, t.position.x, `${at}/transform/position/x`), y: scalarProp(ctx, t.position.y, `${at}/transform/position/y`) }
      : vecProp(ctx, t.position, `${at}/transform/position`, 'spatial', 0),
    a: vecProp(ctx, t.anchor, `${at}/transform/anchor`, 'spatial', 0),
    s: vecProp(ctx, t.scale, `${at}/transform/scale`, 'multiD', 100),
  };
  const out: LottieLayer = {
    ddd: 0,
    ind: indOf.get(layer.id) as number,
    ty: LAYER_TYPE.null,
    nm: layer.name,
    ln: layer.id,
    sr: layer.stretch !== undefined && layer.stretch > 0 ? layer.stretch / 100 : 1,
    ks,
    ao: 0,
    ip: layer.inPoint,
    op: layer.outPoint,
    st: layer.startTime,
    bm: blendBm(ctx, layer.blend, `${at}/blend`, `layer "${layer.name}"`),
  };
  if (layer.parent !== undefined) {
    const p = indOf.get(layer.parent);
    if (p !== undefined) out.parent = p;
  }
  if (layer.ae.enabled === false || layer.ae.guide === true || (solo && layer.ae.solo !== true)) out.hd = true;
  if (layer.ae.motionBlur === true) {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer "${layer.name}" has motion blur on; the preview draws it sharp`, `${at}/ae/motionBlur`, { feature: 'motionBlur' }));
  }
  const masks = projectMasks(ctx, layer.masks, at, layer.name);
  if (masks.length) {
    out.hasMask = true;
    out.masksProperties = masks;
  }
  const ef = projectEffects(ctx, layer.effects, at, layer.name);
  if (ef.length) out.ef = ef;
  const sy = projectStyles(ctx, layer.styles, at, layer.name);
  if (sy.length) out.sy = sy;
  if (layer.extra && layer.extra.length) {
    for (const [gi, g] of layer.extra.entries()) {
      ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer "${layer.name}" carries a raw property tree ${g.mn}; raw matchName trees are not projected`, `${at}/extra/${gi}`, { feature: 'extra', matchName: g.mn, layer: layer.id }));
    }
  }

  switch (layer.kind) {
    case 'shape':
      out.ty = LAYER_TYPE.shape;
      out.shapes = projectItems(ctx, layer.contents, `${at}/contents`);
      break;
    case 'text':
      out.ty = LAYER_TYPE.text;
      out.t = projectText(ctx, layer, at);
      break;
    case 'null':
      out.ty = LAYER_TYPE.null;
      break;
    case 'precomp': {
      const made = ctx.synthetic.get(layer.comp);
      const nested = made?.comp ?? ctx.doc.comps.find((c) => c.id === layer.comp);
      if (!nested) {
        ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `precomp layer "${layer.name}" names comp ${layer.comp}, which is not in the document; it is projected as a null`, `${at}/comp`, { feature: 'precomp' }));
        break;
      }
      out.ty = LAYER_TYPE.precomp;
      out.refId = nested.id;
      out.w = nested.width;
      out.h = nested.height;
      if (!ctx.compsOut.has(nested.id)) {
        ctx.compsOut.add(nested.id);
        ctx.compQueue.push(made ?? { comp: nested, ci: compIndex(ctx.doc, nested.id), offset: 0 });
      }
      if (layer.timeRemap) {
        // IR frames of the nested comp; Lottie tm is seconds, multiplied by the root frame rate when played.
        out.tm = scalarProp(ctx, layer.timeRemap, `${at}/timeRemap`, 1 / ctx.fr);
      }
      if (layer.ae.collapse === true) {
        ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `precomp layer "${layer.name}" collapses transformations; Lottie precomps always render as one flattened layer`, `${at}/ae/collapse`, { feature: 'collapse' }));
      }
      break;
    }
    case 'footage':
    case 'solid':
    case 'adjustment':
      projectFootageLayer(ctx, layer, out, at, comp);
      break;
  }
  return out;
}

function projectFootageLayer(ctx: Ctx, layer: Extract<Layer, { kind: 'footage' | 'solid' | 'adjustment' }>, out: LottieLayer, at: string, comp: Comp): void {
  if (layer.kind === 'adjustment') {
    // section 8: a feature the preview cannot show is BACKEND_CANNOT_SHOW (docs/fidelity.json row adjustment-layer: no
    // backend draws it), so the compare masks the layer's region instead of failing it as a scene bug
    ctx.report.push(item('loss', 'BACKEND_CANNOT_SHOW', STAGE, `adjustment layer "${layer.name}" (a background blur or another adjustment) has no Lottie form; its effects do not reach the layers below in the preview`, at, { feature: 'adjustment-layer', layer: layer.id, backend: 'all', level: 'no' }));
    out.ty = LAYER_TYPE.null;
    return;
  }
  const footage = ctx.footageById.get(layer.footage);
  const src = footage?.source;
  if (!src || src.kind === 'placeholder') {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer "${layer.name}" uses ${src ? 'placeholder' : 'missing'} footage ${layer.footage}; it is projected as a null`, `${at}/footage`, { feature: 'footage' }));
    out.ty = LAYER_TYPE.null;
    return;
  }
  if (src.kind === 'solid') {
    out.ty = LAYER_TYPE.solid;
    out.sc = hex(src.color);
    out.sw = src.width || comp.width;
    out.sh = src.height || comp.height;
    return;
  }
  const asset = ctx.doc.assets.find((a) => a.id === src.asset);
  if (!asset) {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer "${layer.name}" uses asset ${src.asset}, which is not in the document; it is projected as a null`, `${at}/footage`, { feature: 'footage' }));
    out.ty = LAYER_TYPE.null;
    return;
  }
  let id = ctx.imageAssetIds.get(asset.id);
  if (!id) {
    id = asset.id;
    const ext = /\.([A-Za-z0-9]+)$/.exec(asset.path)?.[1]?.toLowerCase() ?? (asset.mime === 'image/jpeg' ? 'jpg' : 'png');
    const p = `${asset.id.replace(/[^A-Za-z0-9_.-]/g, '_')}.${ext}`;
    const bytes = ctx.opts.images === 'dataUrl' ? ctx.opts.assetBytes?.[asset.id] : undefined;
    if (ctx.opts.images === 'dataUrl' && !bytes) {
      ctx.report.push(item('warn', 'IR_LOTTIE_UNSUPPORTED', STAGE, `no bytes were given for image ${asset.id}; it is projected by name (${p})`, `${at}/footage`, { feature: 'imageBytes' }));
    }
    if (bytes) {
      ctx.assetsOut.push({ id, w: asset.w ?? src.width, h: asset.h ?? src.height, u: '', p: `data:${asset.mime};base64,${Buffer.from(bytes).toString('base64')}`, e: 1, nm: asset.path });
    } else {
      ctx.assetsOut.push({ id, w: asset.w ?? src.width, h: asset.h ?? src.height, u: '', p, e: 0, nm: asset.path });
      ctx.files[p] = asset.path;
    }
    ctx.imageAssetIds.set(asset.id, id);
  }
  out.ty = LAYER_TYPE.image;
  out.refId = id;
  if (src.alpha === 'PREMULTIPLIED') {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `footage ${layer.footage} is premultiplied; Lottie players read images as straight alpha`, `${at}/footage`, { feature: 'premultiplied' }));
  }
}

function hex(c: RGB): string {
  const h = (v: number): string => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0');
  return `#${h(c[0])}${h(c[1])}${h(c[2])}`;
}

// ---------------------------------------------------------------------------------------------------------- stencils

/**
 * Lottie has no Stencil Alpha `bm`. A STENCIL_ALPHA shape layer keeps everything below it only where it is opaque (10.2:
 * the `▨ <frame> corners` layer of a rounded clipping root, decision D2), so the projection draws the layers below it in a
 * comp-sized precomp (the synthetic asset `<comp id>#stencil-<n>`) whose precomp layer, in the stencil's place in the
 * stack, carries the stencil's outline as ADD masks: the composite is clipped once, as in AE. Returns the comp to project
 * in place of `comp` (the layers above, then that precomp layer), or null when the comp has no enabled stencil.
 */
function stencilSplit(ctx: Ctx, comp: Comp, ci: number, offset: number): Comp | null {
  const si = comp.layers.findIndex((l) => l.blend === 'STENCIL_ALPHA' && l.ae.enabled !== false && l.ae.guide !== true);
  if (si < 0) return null;
  const stencil = comp.layers[si] as Layer;
  const at = `/comps/${ci}/layers/${si + offset}`;
  const paths = stencil.kind === 'shape' ? stencilOutline(stencil) : null;
  if (paths === null) {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer "${stencil.name}" is in Stencil Alpha but is not a static filled shape the preview can turn into a mask; the preview hides it and leaves the layers below it unclipped`, `${at}/blend`, { feature: 'stencil', layer: stencil.id }));
    return { ...comp, layers: comp.layers.map((l, i) => (i === si ? ({ ...l, blend: 'NORMAL', ae: { ...l.ae, enabled: false } } as Layer) : l)) };
  }
  const above = comp.layers.slice(0, si);
  const below = comp.layers.slice(si + 1);
  const belowIds = new Set(below.map((l) => l.id));
  const fps = comp.fps > 0 ? comp.fps : 30;
  for (const [k, l] of above.entries()) {
    if (l.parent === undefined || !belowIds.has(l.parent)) continue;
    // the parent is inside the stencil precomp: harmless when its chain is the identity at every frame (the root frame
    // stroke on `■ BG`); a keyed ancestor is identity at frame 0 at most, so it never counts
    let m: Mat2x3 = [[1, 0, 0], [0, 1, 0]];
    let keyed = false;
    let p = comp.layers.find((x) => x.id === l.parent);
    const seen = new Set<string>();
    while (p !== undefined && !seen.has(p.id)) {
      seen.add(p.id);
      const pt = p.transform;
      const pos = 'separated' in pt.position ? [pt.position.x, pt.position.y] : [pt.position];
      if ([pt.anchor, pt.scale, pt.rotation, ...pos].some((a) => isKeyed(a as Animated<unknown>) && (a as { keys: unknown[] }).keys.length > 1)) keyed = true;
      m = multiply(layerMatrix(p, 0, fps), m);
      p = p.parent !== undefined ? comp.layers.find((x) => x.id === p?.parent) : undefined;
    }
    const identity = !keyed && Math.abs(m[0][0] - 1) < 1e-9 && Math.abs(m[1][1] - 1) < 1e-9 && Math.abs(m[0][1]) < 1e-9 && Math.abs(m[1][0]) < 1e-9 && Math.abs(m[0][2]) < 1e-9 && Math.abs(m[1][2]) < 1e-9;
    if (!identity) {
      ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer "${l.name}" sits above the Stencil Alpha layer "${stencil.name}" but its parent is below it, inside the preview's stencil precomp; the preview drops the parent link`, `/comps/${ci}/layers/${k + offset}/parent`, { feature: 'stencil', layer: l.id }));
    }
  }
  // a parent link crosses the stack in AE, and a layer of this comp takes a rig above the stencil (7.5's default place) as its parent.
  // The precomp holds only what sits below, so the chain above it comes along as nulls, drawn by nothing, after the real layers so the
  // layers keep their IR pointers
  const carried: Layer[] = [];
  const up = (l: Layer): Layer | undefined => comp.layers.find((x) => x.id === l.parent);
  for (const l of below) {
    const seen = new Set<string>();
    for (let p = up(l); p !== undefined && !seen.has(p.id); p = up(p)) {
      seen.add(p.id);
      if (belowIds.has(p.id) || carried.some((c) => c.id === p?.id)) continue;
      const copy: Layer = { id: p.id, name: p.name, role: p.role, inPoint: p.inPoint, outPoint: p.outPoint, startTime: p.startTime, ae: { ...p.ae, enabled: true, guide: false, solo: false }, blend: 'NORMAL', transform: p.transform, opacity: { k: 100 }, masks: [], effects: [], styles: [], markers: [], kind: 'null' };
      if (p.parent !== undefined) copy.parent = p.parent;
      if (p.stretch !== undefined) copy.stretch = p.stretch;
      carried.push(copy);
      ctx.parentCopies.add(copy);
    }
  }
  const innerId = `${comp.id}#stencil-${si + offset}`;
  const inner: Comp = { ...comp, id: innerId, name: `${comp.name} (${stencil.name})`, layers: [...below, ...carried], markers: [] };
  ctx.synthetic.set(innerId, { comp: inner, ci, offset: offset + si + 1 });
  const holder: PrecompLayer = {
    id: stencil.id,
    name: stencil.name,
    role: stencil.role,
    inPoint: 0,
    outPoint: comp.durationFrames,
    startTime: 0,
    ae: { ...stencil.ae, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, position: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 } },
    opacity: { k: 100 },
    masks: paths.map((path, k): Mask => ({
      id: `${stencil.id}#stencil${k}`,
      name: `${stencil.name} ${k + 1}`,
      mode: 'ADD',
      inverted: false,
      path: { k: path },
      opacity: maskOpacity(stencil.opacity),
      feather: { k: [0, 0] },
      expansion: { k: 0 },
    })),
    effects: [],
    styles: [],
    markers: [],
    kind: 'precomp',
    comp: innerId,
  };
  return { ...comp, layers: [...above, holder] };
}

/**
 * The stencil mask's opacity. Skottie (CanvasKit 0.42, measured 2026-10-28 on a white plate under a purple plate in a
 * precomp with one rounded ADD mask) takes a fully opaque mask stack as a clip on every draw inside the precomp, so each
 * layer gets its own anti-aliased edge and the white under the purple leaks into the corner pixels (alpha 55 at 179/159/255
 * where one edge gives 114/70/255): the very fringe the stencil removes in AE. Below 100 % the mask is applied once to the
 * composited precomp (identical to a track matte, pixel for pixel), and 99.99 % still writes 255 on opaque pixels.
 */
function maskOpacity(o: Animated<number>): Animated<number> {
  return isKeyed(o) ? o : { k: Math.min(firstValue(o), 99.99) };
}

/** A stencil shape's filled outlines in comp space, or null when it is animated, parented, skewed or not a filled path set. */
function stencilOutline(layer: ShapeLayer): BezierPath[] | null {
  const t = layer.transform;
  const pos = 'separated' in t.position ? [t.position.x, t.position.y] : [t.position];
  if (layer.parent !== undefined || [t.anchor, t.scale, t.rotation, ...pos].some((a) => isKeyed(a as Animated<unknown>))) return null;
  const out: BezierPath[] = [];
  let filled = false;
  const xf = (p: BezierPath, m: Mat2x3): BezierPath => {
    const lin = (v: Vec2): Vec2 => [m[0][0] * v[0] + m[0][1] * v[1], m[1][0] * v[0] + m[1][1] * v[1]];
    return { closed: p.closed, v: p.v.map((q) => applyMat(m, q)), i: p.i.map(lin), o: p.o.map(lin) };
  };
  const visit = (items: ShapeItem[], m: Mat2x3): boolean => {
    for (const it of items) {
      if (it.enabled === false) continue;
      if (it.kind === 'group') {
        const g = it.transform;
        if ([g.anchor, g.position, g.scale, g.rotation, g.skew].some((a) => isKeyed(a as Animated<unknown>)) || Math.abs(firstValue(g.skew)) > 1e-9) return false;
        const gm = fromTransform({ anchor: firstValue(g.anchor), position: firstValue(g.position), scale: firstValue(g.scale), rotation: firstValue(g.rotation) });
        if (!visit(it.items, multiply(m, gm))) return false;
      } else if (it.kind === 'path') {
        if (isKeyed(it.path)) return false;
        out.push(xf(firstValue(it.path), m));
      } else if (it.kind === 'fill') {
        filled = true;
      } else {
        return false;
      }
    }
    return true;
  };
  if (!visit(layer.contents, layerMatrix(layer, 0))) return null;
  return filled && out.length > 0 ? out : null;
}

// ------------------------------------------------------------------------------------------------------------ masks

function projectMasks(ctx: Ctx, masks: Mask[], at: string, layerName: string): LottieLayer['masksProperties'] & object {
  return masks.map((m, i) => {
    const mat = `${at}/masks/${i}`;
    const feather = isKeyed(m.feather) ? m.feather.keys.some((k) => k.v[0] !== 0 || k.v[1] !== 0) : m.feather.k[0] !== 0 || m.feather.k[1] !== 0;
    if (feather) ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `mask "${m.name}" on "${layerName}" is feathered; Lottie masks have no feather, so the preview edge is hard`, `${mat}/feather`, { feature: 'maskFeather' }));
    return {
      inv: m.inverted,
      mode: lottieMaskMode(m.mode),
      pt: pathProp(ctx, m.path, `${mat}/path`),
      o: scalarProp(ctx, m.opacity, `${mat}/opacity`),
      x: scalarProp(ctx, m.expansion, `${mat}/expansion`),
      nm: m.name,
    };
  });
}

// ---------------------------------------------------------------------------------------------------------- effects

function ev(ty: number, nm: string, mn: string, ix: number, v: LottieProp): LottieEffectValue {
  return { ty, nm, mn, ix, v };
}

/**
 * Blurriness in the preview engines' own law. Skottie and lottie-web turn it into a sigma of 0.3 per unit, AE's Gaussian Blur 2
 * of 0.2805 (effects.aeBlurSigmaFactor, measured p13 on 26.5), so a layer blur is written scaled to land on AE's sigma.
 */
const ENGINE_BLUR_SIGMA = 0.3;
const BLUR_LAW = (calibration('effects.aeBlurSigmaFactor', '26.5', 'mac').value as number) / ENGINE_BLUR_SIGMA;

// Repeat Edge Pixels is projected as the IR says. Measured on AE 26.5 (Phase 1 UI Card run, handoff/ui-card-01): a
// shape layer's blur with the checkbox on is clamped to the shape's content bounds (a sharp-edged plate), exactly as
// Skottie draws it, so the preview shows what AE shows. Importers that want a glow past the shape set repeatEdge false.
function projectEffects(ctx: Ctx, effects: Effect[], at: string, layerName: string): LottieEffect[] {
  const out: LottieEffect[] = [];
  effects.forEach((e, i) => {
    const eat = `${at}/effects/${i}`;
    const nm = e.name ?? '';
    switch (e.kind) {
      case 'dropShadow': {
        const mn = EFFECT.dropShadow.mn;
        out.push({
          ty: EFFECT.dropShadow.ty, nm: nm || 'Drop Shadow', mn, ix: i + 1, en: 1, np: 6,
          ef: [
            ev(EV.color, 'Shadow Color', `${mn}-0001`, 1, colorProp(ctx, e.color, `${eat}/color`)),
            ev(EV.slider, 'Opacity', `${mn}-0002`, 2, scalarProp(ctx, e.opacity, `${eat}/opacity`, 255)),
            ev(EV.angle, 'Direction', `${mn}-0003`, 3, scalarProp(ctx, e.direction, `${eat}/direction`)),
            ev(EV.slider, 'Distance', `${mn}-0004`, 4, scalarProp(ctx, e.distance, `${eat}/distance`)),
            ev(EV.slider, 'Softness', `${mn}-0005`, 5, scalarProp(ctx, e.softness, `${eat}/softness`)),
            ev(EV.checkbox, 'Shadow Only', `${mn}-0006`, 6, staticProp(e.shadowOnly ? 1 : 0)),
          ],
        });
        break;
      }
      case 'gaussianBlur': {
        const mn = EFFECT.gaussianBlur.mn;
        out.push({
          ty: EFFECT.gaussianBlur.ty, nm: nm || 'Gaussian Blur', mn, ix: i + 1, en: 1, np: 3,
          ef: [
            ev(EV.slider, 'Blurriness', `${mn}-0001`, 1, scalarProp(ctx, e.blurriness, `${eat}/blurriness`, BLUR_LAW)),
            ev(EV.dropdown, 'Blur Dimensions', `${mn}-0002`, 2, staticProp(e.dimensions)),
            ev(EV.checkbox, 'Repeat Edge Pixels', `${mn}-0003`, 3, staticProp(e.repeatEdge ? 1 : 0)),
          ],
        });
        break;
      }
      case 'fill': {
        const mn = EFFECT.fill.mn;
        out.push({
          ty: EFFECT.fill.ty, nm: nm || 'Fill', mn, ix: i + 1, en: 1, np: 7,
          ef: [
            ev(EV.layer, 'Fill Mask', `${mn}-0001`, 1, staticProp(0)),
            ev(EV.dropdown, 'All Masks', `${mn}-0007`, 2, staticProp(0)),
            ev(EV.color, 'Color', `${mn}-0002`, 3, colorProp(ctx, e.color, `${eat}/color`)),
            ev(EV.dropdown, 'Invert', `${mn}-0006`, 4, staticProp(0)),
            ev(EV.slider, 'Horizontal Feather', `${mn}-0003`, 5, staticProp(0)),
            ev(EV.slider, 'Vertical Feather', `${mn}-0004`, 6, staticProp(0)),
            ev(EV.slider, 'Opacity', `${mn}-0005`, 7, scalarProp(ctx, e.opacity, `${eat}/opacity`)),
          ],
        });
        break;
      }
      case 'tint': {
        const mn = EFFECT.tint.mn;
        out.push({
          ty: EFFECT.tint.ty, nm: nm || 'Tint', mn, ix: i + 1, en: 1, np: 3,
          ef: [
            ev(EV.color, 'Map Black To', `${mn}-0001`, 1, colorProp(ctx, e.black, `${eat}/black`)),
            ev(EV.color, 'Map White To', `${mn}-0002`, 2, colorProp(ctx, e.white, `${eat}/white`)),
            ev(EV.slider, 'Amount to Tint', `${mn}-0003`, 3, scalarProp(ctx, e.amount, `${eat}/amount`)),
          ],
        });
        break;
      }
      default: {
        const matchName = e.kind === 'raw' ? e.matchName : e.kind === 'setMatte' ? 'ADBE Set Matte3' : 'ADBE Tile';
        ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `effect ${matchName} on "${layerName}" is not projected (only drop shadow, gaussian blur, fill and tint are)`, eat, { feature: 'effect', kind: e.kind, matchName }));
      }
    }
  });
  return out;
}

function projectStyles(ctx: Ctx, styles: LayerStyle[], at: string, layerName: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  styles.forEach((s, i) => {
    const sat = `${at}/styles/${i}`;
    if (s.kind === 'raw') {
      ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `layer style ${s.group} on "${layerName}" is not projected (drop and inner shadow only)`, sat, { feature: 'style', matchName: s.group }));
      return;
    }
    const bm = s.blend ? blendBm(ctx, s.blend, `${sat}/blend`, `layer style on "${layerName}"`) : 1;
    const common = {
      c: staticProp(encodeColor(s.color)),
      o: staticProp(s.opacity * 100),
      a: staticProp(s.angle),
      s: staticProp(s.size),
      d: staticProp(s.distance),
      bm: staticProp(bm),
      no: staticProp(0),
    };
    if (s.kind === 'dropShadow') out.push({ ty: 1, nm: 'Drop Shadow', ...common, ch: staticProp(s.spread), lc: staticProp(1) });
    else out.push({ ty: 2, nm: 'Inner Shadow', ...common, ch: staticProp(s.choke) });
  });
  return out;
}

// ----------------------------------------------------------------------------------------------------------- shapes

function groupTr(ctx: Ctx, tr: ShapeGroup['transform'], at: string): LottieShape {
  return {
    ty: 'tr',
    nm: 'Transform',
    p: vecProp(ctx, tr.position, `${at}/position`, 'spatial'),
    a: vecProp(ctx, tr.anchor, `${at}/anchor`, 'spatial'),
    s: vecProp(ctx, tr.scale, `${at}/scale`, 'multiD'),
    r: scalarProp(ctx, tr.rotation, `${at}/rotation`),
    o: scalarProp(ctx, tr.opacity, `${at}/opacity`),
    sk: scalarProp(ctx, tr.skew, `${at}/skew`),
    sa: scalarProp(ctx, tr.skewAxis, `${at}/skewAxis`),
  };
}

/** Gradient stops as Lottie's flat array: [pos, r, g, b] per color stop, then [pos, a] pairs. A midpoint other than 0.5 is
 * approximated by an extra stop at the midpoint with the halfway value (AE's curve between stops is not linear). */
export function flattenStops(stops: GradientStops): { p: number; k: number[]; approximated: boolean } {
  let approximated = false;
  const colors: { pos: number; rgb: RGB }[] = [];
  stops.color.forEach((s, j) => {
    colors.push({ pos: s.pos, rgb: s.rgb });
    const next = stops.color[j + 1];
    if (next && Math.abs(s.mid - 0.5) > 1e-6) {
      approximated = true;
      const pos = s.pos + (next.pos - s.pos) * s.mid;
      colors.push({ pos, rgb: [0, 1, 2].map((c) => (s.rgb[c as 0] + next.rgb[c as 0]) / 2) as RGB });
    }
  });
  const alphas: { pos: number; a: number }[] = [];
  stops.alpha.forEach((s, j) => {
    alphas.push({ pos: s.pos, a: s.a });
    const next = stops.alpha[j + 1];
    if (next && Math.abs(s.mid - 0.5) > 1e-6) {
      approximated = true;
      alphas.push({ pos: s.pos + (next.pos - s.pos) * s.mid, a: (s.a + next.a) / 2 });
    }
  });
  const k: number[] = [];
  for (const c of colors) k.push(c.pos, c.rgb[0], c.rgb[1], c.rgb[2]);
  if (alphas.some((a) => a.a !== 1)) for (const a of alphas) k.push(a.pos, a.a);
  return { p: colors.length, k, approximated };
}

function dashList(ctx: Ctx, s: { dashes?: { dash: Animated<number>; gap: Animated<number> }[]; dashOffset?: Animated<number> }, at: string): Record<string, unknown>[] | undefined {
  if (!s.dashes || s.dashes.length === 0) return undefined;
  const out: Record<string, unknown>[] = [];
  s.dashes.forEach((d, n) => {
    out.push({ n: 'd', nm: `Dash ${n + 1}`, v: scalarProp(ctx, d.dash, `${at}/dashes/${n}/dash`) });
    out.push({ n: 'g', nm: `Gap ${n + 1}`, v: scalarProp(ctx, d.gap, `${at}/dashes/${n}/gap`) });
  });
  out.push({ n: 'o', nm: 'Offset', v: s.dashOffset ? scalarProp(ctx, s.dashOffset, `${at}/dashOffset`) : staticProp(0) });
  return out;
}

function projectItems(ctx: Ctx, items: ShapeItem[], at: string): LottieShape[] {
  const out: LottieShape[] = [];
  items.forEach((it, i) => {
    const iat = `${at}/${i}`;
    const base: LottieShape = { ty: '', nm: it.name, hd: !it.enabled };
    // Bodymovin writes bm on every paint (0 for Normal) and on other items only when they blend.
    const paint = it.kind === 'fill' || it.kind === 'stroke' || it.kind === 'gradientFill' || it.kind === 'gradientStroke';
    if (it.blend !== undefined && it.blend !== 'NORMAL') base.bm = blendBm(ctx, it.blend, `${iat}/blend`, `shape item "${it.name}"`);
    else if (paint) base.bm = 0;
    switch (it.kind) {
      case 'group': {
        const children = projectItems(ctx, it.items, `${iat}/items`);
        children.push(groupTr(ctx, it.transform, `${iat}/transform`));
        out.push({ ...base, ty: 'gr', mn: 'ADBE Vector Group', np: children.length, cix: 2, it: children });
        break;
      }
      case 'path':
        out.push({ ...base, ty: 'sh', mn: 'ADBE Vector Shape - Group', d: it.direction === 3 ? 3 : 1, ks: pathProp(ctx, it.path, `${iat}/path`) });
        break;
      case 'rect':
        out.push({
          ...base, ty: 'rc', mn: 'ADBE Vector Shape - Rect', d: it.direction === 3 ? 3 : 1,
          s: vecProp(ctx, it.size, `${iat}/size`, 'multiD'), p: vecProp(ctx, it.position, `${iat}/position`, 'spatial'), r: scalarProp(ctx, it.roundness, `${iat}/roundness`),
        });
        break;
      case 'ellipse':
        out.push({ ...base, ty: 'el', mn: 'ADBE Vector Shape - Ellipse', d: it.direction === 3 ? 3 : 1, s: vecProp(ctx, it.size, `${iat}/size`, 'multiD'), p: vecProp(ctx, it.position, `${iat}/position`, 'spatial') });
        break;
      case 'polystar': {
        const s: LottieShape = {
          ...base, ty: 'sr', mn: 'ADBE Vector Shape - Star', sy: it.star ? 1 : 2, d: 1,
          pt: scalarProp(ctx, it.points, `${iat}/points`), p: vecProp(ctx, it.position, `${iat}/position`, 'spatial'), r: scalarProp(ctx, it.rotation, `${iat}/rotation`),
          or: scalarProp(ctx, it.outerRadius, `${iat}/outerRadius`), os: scalarProp(ctx, it.outerRoundness, `${iat}/outerRoundness`),
        };
        if (it.star) {
          s['ir'] = scalarProp(ctx, it.innerRadius ?? { k: 0 }, `${iat}/innerRadius`);
          s['is'] = scalarProp(ctx, it.innerRoundness ?? { k: 0 }, `${iat}/innerRoundness`);
        }
        out.push(s);
        break;
      }
      case 'fill':
        out.push({ ...base, ty: 'fl', mn: 'ADBE Vector Graphic - Fill', c: colorProp(ctx, it.color, `${iat}/color`), o: scalarProp(ctx, it.opacity, `${iat}/opacity`), r: it.fillRule });
        break;
      case 'stroke': {
        const s: LottieShape = {
          ...base, ty: 'st', mn: 'ADBE Vector Graphic - Stroke', c: colorProp(ctx, it.color, `${iat}/color`), o: scalarProp(ctx, it.opacity, `${iat}/opacity`),
          w: scalarProp(ctx, it.width, `${iat}/width`), lc: it.cap, lj: it.join, ml: it.miterLimit,
        };
        const d = dashList(ctx, it, iat);
        if (d) s['d'] = d;
        out.push(s);
        break;
      }
      case 'gradientFill':
      case 'gradientStroke': {
        const flat = flattenStops(it.stops);
        if (flat.approximated) {
          ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `gradient "${it.name}" has stop midpoints other than 50%; Lottie has no midpoints, so each is drawn as an extra stop`, `${iat}/stops`, { feature: 'gradientMidpoint' }));
        }
        const g: LottieShape = {
          ...base, ty: it.kind === 'gradientFill' ? 'gf' : 'gs', mn: it.kind === 'gradientFill' ? 'ADBE Vector Graphic - G-Fill' : 'ADBE Vector Graphic - G-Stroke',
          t: it.type === 'radial' ? 2 : 1,
          s: vecProp(ctx, it.start, `${iat}/start`, 'spatial'), e: vecProp(ctx, it.end, `${iat}/end`, 'spatial'),
          g: { p: flat.p, k: staticProp(flat.k) },
          o: scalarProp(ctx, it.opacity, `${iat}/opacity`),
        };
        if (it.type === 'radial') {
          g['h'] = scalarProp(ctx, it.highlightLength ?? { k: 0 }, `${iat}/highlightLength`);
          g['a'] = scalarProp(ctx, it.highlightAngle ?? { k: 0 }, `${iat}/highlightAngle`);
        }
        if (it.kind === 'gradientFill') g['r'] = it.fillRule;
        else {
          g['w'] = scalarProp(ctx, it.width, `${iat}/width`);
          g['lc'] = it.cap;
          g['lj'] = it.join;
          g['ml'] = it.miterLimit;
          const d = dashList(ctx, it, iat);
          if (d) g['d'] = d;
        }
        out.push(g);
        break;
      }
      case 'merge':
        out.push({ ...base, ty: 'mm', mn: 'ADBE Vector Filter - Merge', mm: it.mode });
        break;
      case 'trim':
        out.push({ ...base, ty: 'tm', mn: 'ADBE Vector Filter - Trim', s: scalarProp(ctx, it.start, `${iat}/start`), e: scalarProp(ctx, it.end, `${iat}/end`), o: scalarProp(ctx, it.offset, `${iat}/offset`), m: it.multiple });
        break;
      case 'roundCorners':
        out.push({ ...base, ty: 'rd', mn: 'ADBE Vector Filter - RC', r: scalarProp(ctx, it.radius, `${iat}/radius`) });
        break;
      case 'offset':
        out.push({ ...base, ty: 'op', mn: 'ADBE Vector Filter - Offset', a: scalarProp(ctx, it.amount, `${iat}/amount`), lj: it.join, ml: staticProp(it.miterLimit) });
        break;
      case 'repeater': {
        const tr = groupTr(ctx, it.transform, `${iat}/transform`);
        out.push({
          ...base, ty: 'rp', mn: 'ADBE Vector Filter - Repeater', c: scalarProp(ctx, it.copies, `${iat}/copies`), o: scalarProp(ctx, it.offset, `${iat}/offset`), m: it.composite,
          tr: { ...tr, ty: 'tr', so: scalarProp(ctx, it.transform.startOpacity, `${iat}/transform/startOpacity`), eo: scalarProp(ctx, it.transform.endOpacity, `${iat}/transform/endOpacity`) },
        });
        break;
      }
    }
  });
  return out;
}

// ------------------------------------------------------------------------------------------------------------- text

const DEFAULT_ASCENT = 75;

/** The fonts.list ascent of a font: the drawn face's (glyph build), else the resolved metrics, else 75. */
function ascentOf(ctx: Ctx, ref: FontRef | undefined): number {
  if (!ref) return DEFAULT_ASCENT;
  const fromGlyphs = ctx.glyphs?.ascent.get(ref.id);
  if (fromGlyphs !== undefined) return fromGlyphs;
  const m = ref.resolved?.metrics;
  if (m && m.upm > 0) return (100 * m.asc) / m.upm;
  return DEFAULT_ASCENT;
}

function textDoc(ctx: Ctx, d: TextDocument, layer: TextLayer, at: string): LottieTextDocument {
  const ref = ctx.doc.fonts.find((f) => f.id === d.font);
  const names = ctx.names.get(d.font);
  if (!ref || !names) {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `text layer "${layer.name}" names font ${d.font}, which is not in doc.fonts`, `${at}/doc`, { feature: 'font' }));
  } else {
    ctx.fontsUsed.add(ref.id);
  }
  const out: LottieTextDocument = {
    s: d.size,
    f: names?.fName ?? d.font,
    t: (d.caps !== 'SMALL' ? ctx.glyphs?.kerned.get(d.font)?.get(drawnText(d)) : undefined) ?? drawnText(d),
    j: d.justification,
    tr: d.tracking,
    lh: d.leading,
    ls: d.baselineShift ?? 0,
    ca: 0,
  };
  if (d.fill) out.fc = [d.fill[0], d.fill[1], d.fill[2]];
  if (d.stroke) {
    out.sc = [d.stroke.color[0], d.stroke.color[1], d.stroke.color[2]];
    out.sw = d.stroke.width;
    out.of = d.stroke.overFill;
  }
  if (d.caps === 'ALL') {
    out.ca = 1;
    if (d.text.toUpperCase() !== d.text) out.typed = d.text; // `t` holds the capitals; importLottie reads this back
  } else if (d.caps === 'SMALL') out.ca = 2;
  if (d.box) {
    // Section 10.13: the box is centred on the layer origin (After Effects' boxTextPos = [-w/2, -h/2]) and its first
    // baseline sits at -h/2 + firstBaselineFromTop, the anchor's y. lottie-web and Skottie put the first baseline at
    // ps[1] + ascent * size / 100 (measured, probe text:box), so ps[1] = baseline - ascent * size / 100 and the box keeps
    // its bottom edge at h/2 (section 8).
    const ascentPx = (ascentOf(ctx, ref) * d.size) / 100;
    const [bw, bh] = d.box.size;
    const anchor = isKeyed(layer.transform.anchor) ? undefined : layer.transform.anchor.k;
    const fb = d.box.firstBaselineFromTop ?? layer.place?.predicted.firstBaselineFromTop ?? (anchor ? anchor[1] + bh / 2 : ascentPx);
    const top = -bh / 2 + fb - ascentPx;
    out.sz = [round3(bw), round3(Math.max(d.leading, bh / 2 - top))];
    out.ps = [round3(-bw / 2), round3(top)];
  }
  if ((d.spaceBefore ?? 0) !== 0 || (d.spaceAfter ?? 0) !== 0) {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `text layer "${layer.name}" sets paragraph space before or after; Lottie text documents have no paragraph spacing`, `${at}/doc`, { feature: 'paragraphSpacing' }));
  }
  return out;
}

function projectText(ctx: Ctx, layer: TextLayer, at: string): LottieLayer['t'] & object {
  const docs: { t: number; d: TextDocument }[] = isKeyed(layer.doc) ? layer.doc.keys.map((k) => ({ t: k.t, d: k.v })) : [{ t: 0, d: layer.doc.k }];
  if (typeof layer.doc.expression === 'string' && ctx.opts.expressions !== true) {
    ctx.report.push(item('warn', 'EXPRESSION_DROPPED', STAGE, `the source text expression on "${layer.name}" is not projected`, `${at}/doc/expression`));
  }
  if (docs.some((x) => x.d.runs.length > 0)) {
    const n = docs.reduce((s, x) => s + x.d.runs.length, 0);
    ctx.report.push(item('info', 'TEXT_RUNS_PREVIEW', STAGE, `text layer "${layer.name}" has ${n} styled run(s); the preview draws the whole text in the base style (runs reach AE through characterRange on 24.3+)`, `${at}/doc`, { layer: layer.id, runs: n }));
    ctx.report.push(item('loss', 'BACKEND_CANNOT_SHOW', STAGE, `text layer "${layer.name}": ${n} styled run(s) collapse to the base style in every preview backend`, `${at}/doc`, { feature: 'text-runs', layer: layer.id, backend: 'all', level: 'no' }));
  }
  if (docs.some((x) => x.d.caps === 'SMALL')) {
    ctx.report.push(item('loss', 'BACKEND_CANNOT_SHOW', STAGE, `text layer "${layer.name}": small caps reach After Effects (fontCapsOption) and no preview backend draws them: it shows the text as typed, unkerned, so a little wider`, `${at}/doc`, { feature: 'small-caps', layer: layer.id, backend: 'all', level: 'no' }));
  }
  return {
    d: { k: docs.map((x) => ({ s: textDoc(ctx, x.d, layer, at), t: round6(x.t) })) },
    p: {},
    m: { g: 1, a: staticProp([0, 0]) },
    a: layer.animators.map((a, i) => projectAnimator(ctx, a, `${at}/animators/${i}`, layer.name)),
  };
}

/**
 * One text animator (P2-25: one per layer, one selector, AE's values). lottie-web and Skottie read `t` as px added to the
 * advance, `o` as the opacity at full selection, `p` as an offset and `s` as percent, the same as Bodymovin writes AE's
 * numbers; docs/fidelity.json has the measured cell of each property, selector shape and partial range. A property Lottie
 * has no place for never reaches this point: the IR's animator properties are all named here.
 */
function projectAnimator(ctx: Ctx, a: TextAnimator, at: string, layerName: string): Record<string, unknown> {
  const sel = a.selectors[0];
  if (a.selectors.length > 1 || (sel && sel.mode !== 1)) {
    ctx.report.push(item('loss', 'IR_LOTTIE_UNSUPPORTED', STAGE, `text animator "${a.name}" on "${layerName}" uses ${a.selectors.length > 1 ? 'more than one selector' : 'a selector mode other than Add'}; Lottie animators take one Add selector (a Bodymovin mode is ignored by every backend, measured), so the preview draws the first selector in Add mode`, at, { feature: 'textSelector' }));
  }
  const s: Record<string, unknown> = sel
    ? {
        t: 0, xe: staticProp(0), ne: staticProp(0), a: staticProp(100), b: sel.basedOn, rn: 0, sh: sel.shape, r: sel.units,
        sm: staticProp(100), s: scalarProp(ctx, sel.start, `${at}/selectors/0/start`), e: scalarProp(ctx, sel.end, `${at}/selectors/0/end`),
        o: scalarProp(ctx, sel.offset, `${at}/selectors/0/offset`),
      }
    : { t: 0, xe: staticProp(0), ne: staticProp(0), a: staticProp(100), b: 1, rn: 0, sh: 1, r: 1, sm: staticProp(100), s: staticProp(0), e: staticProp(100), o: staticProp(0) };
  const props: Record<string, LottieProp> = {};
  const p = a.props;
  const num = (v: unknown): number => (Array.isArray(v) ? Number(v[0] ?? 0) : Number(v));
  const vec = (v: unknown, third: number): number[] => (Array.isArray(v) ? [Number(v[0] ?? 0), Number(v[1] ?? 0), third] : [Number(v), Number(v), third]);
  const propAt = (k: string): string => `${at}/props/${k}`;
  if (p.opacity) props['o'] = toLottieProp(p.opacity, num, w(ctx, 'oneD', propAt('opacity')));
  if (p.position) props['p'] = toLottieProp(p.position, (v) => vec(v, 0), w(ctx, 'spatial', propAt('position'), 3));
  if (p.scale) props['s'] = toLottieProp(p.scale, (v) => vec(v, 100), w(ctx, 'multiD', propAt('scale')));
  if (p.rotation) props['r'] = toLottieProp(p.rotation, num, w(ctx, 'oneD', propAt('rotation')));
  if (p.tracking) props['t'] = toLottieProp(p.tracking, num, w(ctx, 'oneD', propAt('tracking')));
  if (p.fillColor) props['fc'] = toLottieProp(p.fillColor, (v) => (Array.isArray(v) ? [Number(v[0]), Number(v[1]), Number(v[2]), 1] : [0, 0, 0, 1]), w(ctx, 'color', propAt('fillColor')));
  if (p.strokeWidth) props['sw'] = toLottieProp(p.strokeWidth, num, w(ctx, 'oneD', propAt('strokeWidth')));
  if (p.lineSpacing) props['ls'] = toLottieProp(p.lineSpacing, (v) => (Array.isArray(v) ? Number(v[1] ?? v[0] ?? 0) : Number(v)), w(ctx, 'oneD', propAt('lineSpacing')));
  for (const [k, v] of Object.entries(p)) if (v) noteTrack(ctx, v as Animated<unknown>, propAt(k));
  return { nm: a.name, s, a: props };
}

function projectFonts(ctx: Ctx): LottieFont[] {
  const out: LottieFont[] = [];
  for (const ref of ctx.doc.fonts) {
    if (!ctx.fontsUsed.has(ref.id)) continue;
    const n = ctx.names.get(ref.id) as LottieFontNames;
    out.push({ fName: n.fName, fFamily: n.fFamily, fStyle: n.fStyle, fWeight: String(ref.weight), ascent: round3(ascentOf(ctx, ref)), origin: 0 });
  }
  return out;
}

function projectChars(ctx: Ctx): Char[] {
  const g = ctx.glyphs;
  if (!g) return [];
  const textLayersByFont = new Map<string, string[]>();
  ctx.doc.comps.forEach((comp, ci) => comp.layers.forEach((l, li) => {
    if (l.kind !== 'text') return;
    const font = firstValue(l.doc).font;
    const list = textLayersByFont.get(font) ?? [];
    list.push(`/comps/${ci}/layers/${li}`);
    textLayersByFont.set(font, list);
  }));
  for (const id of g.noFont) {
    if (!ctx.fontsUsed.has(id)) continue;
    ctx.report.push(item('warn', 'GLYPHS_MISSING', STAGE, `no font bytes were given for ${id}, so chars[] has no outlines for it: CanvasKit draws that text only from font bytes in the asset map, and draws nothing without them`, textLayersByFont.get(id)?.[0] ?? id, { font: id, layers: textLayersByFont.get(id) ?? [] }));
  }
  for (const [id, why] of g.unreadable) {
    ctx.report.push(item('warn', 'GLYPHS_MISSING', STAGE, `the font bytes for ${id} could not be parsed (${why}); its text has no outlines`, textLayersByFont.get(id)?.[0] ?? id, { font: id }));
  }
  for (const [id, chars] of g.missing) {
    ctx.report.push(item('warn', 'GLYPHS_MISSING', STAGE, `the face drawn for ${id} has no glyph for ${chars.map((c) => JSON.stringify(c)).join(', ')}; the preview leaves a gap where After Effects falls back to another font`, textLayersByFont.get(id)?.[0] ?? id, { font: id, chars }));
  }
  for (const id of g.substituted) {
    const ref = ctx.doc.fonts.find((f) => f.id === id);
    ctx.report.push(item('warn', 'FONT_SUBSTITUTED', STAGE, `${ref ? `${ref.family} ${ref.style}` : id} is not on this machine; the preview draws a fallback face`, textLayersByFont.get(id)?.[0] ?? id, { font: id, layers: textLayersByFont.get(id) ?? [] }));
  }
  if (g.kernDropped > 0) {
    ctx.report.push(item('warn', 'TEXT_KERN_LIMIT', STAGE, `${g.kernDropped} kerned pair(s) are drawn unkerned in the preview: the document kerns more glyphs than the private-use block holds`, '/fonts', { dropped: g.kernDropped }));
  }
  if (g.chars.length === 0) return [];
  const marker: Char & { t: number } = { ch: '\u0000', size: 100, style: '__aeb', fFamily: '__aeb', w: 0, t: 1, data: { ip: 0, op: 1, st: 0, sr: 1, refId: GLYPH_MARKER_COMP, ks: {} } as unknown as Char['data'] };
  return [...g.chars, marker];
}
