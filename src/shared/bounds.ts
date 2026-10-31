// Layer bounds and the parent-chain conversion every stage shares (section 4, shared row):
// shape = path extent plus half the stroke width per stroke paint; text = the box, or for point text the union of
// the predicted ink and the Figma node's measured box and ink, with the pivot at the baseline; footage = the source's pixel grid [0, 0, w, h] (the layer
// transform already carries crop.placement and the export scale, the convention src/figma, src/svg, src/plan, the
// projection and runtime/70-footage share, so the placement is not applied a second time);
// precomp = the nested comp's size; `effects: true` adds shadow distance plus softness and blur
// radius; `at` samples animated transforms (default frame 0); `space: 'comp'` walks the static
// parent chain and throws when an ancestor is animated.
import type { AeirProject, Animated, BezierPath, Comp, Handle, Keyframe, Layer, ShapeGroup, ShapeItem, TextDocument, TextLayer, Vec2 } from '../ir/types.ts';
import type { BoundsOptions, Mat2x3, Rect } from './types.ts';
import { apply, fromTransform, identity, invert, multiply } from './matrix.ts';
import { bezierEasing, cubicExtent } from './cubic.ts';
import { aeToHandles, handleAt, isDiagonal } from './ease.ts';

interface Extent { min: Vec2; max: Vec2 }

function findComp(doc: AeirProject, compId: string): Comp {
  const comp = doc.comps.find((c) => c.id === compId);
  if (!comp) throw new Error(`bounds: comp ${compId} not found`);
  return comp;
}

function findLayer(comp: Comp, layerId: string): Layer {
  const layer = comp.layers.find((l) => l.id === layerId);
  if (!layer) throw new Error(`bounds: layer ${layerId} not found in comp ${comp.id}`);
  return layer;
}

export function isAnimated(track: Animated<unknown> | undefined): boolean {
  return !!track && 'keys' in track && track.keys.length > 1;
}

function transformAnimated(layer: Layer): boolean {
  const t = layer.transform;
  const pos = t.position;
  const posAnimated = 'separated' in pos ? isAnimated(pos.x) || isAnimated(pos.y) : isAnimated(pos);
  return posAnimated || isAnimated(t.anchor) || isAnimated(t.scale) || isAnimated(t.rotation);
}

function handlesOf(a: Keyframe<unknown>, b: Keyframe<unknown>, dur: number, property?: 'spatial' | 'shape'): { out: Handle | undefined; in: Handle | undefined } {
  let out = a.easeOut, inn = b.easeIn;
  if (!out && !inn && a.ae && b.ae) {
    // keys from an export or an ease.ae carry only the ae block: recover handles through the same math, in that property's
    // speed units (3.2: a spatial speed runs along the path, a SHAPE speed is 1)
    const kind = property ?? (typeof a.v === 'number' ? 'oneD' : 'multiD');
    const h = aeToHandles({ from: a.v, to: b.v, dur, kind, interpOut: a.ae.interpOut, interpIn: b.ae.interpIn, easeOut: a.ae.easeOut, easeIn: b.ae.easeIn });
    out = h.out; inn = h.in;
  }
  return { out, in: inn };
}

// Sample a numeric or vector track at a frame: hold keys hold, handles ease, missing handles are linear.
export function sampleTrack<T extends number | number[]>(track: Animated<T>, frame: number, fps: number = 30, spatial: boolean = false): T {
  if ('k' in track) return track.k;
  const keys = track.keys;
  const first = keys[0];
  if (!first) throw new Error('sampleTrack: a keyed track with no keys');
  if (keys.length === 1 || frame <= first.t) return first.v;
  const last = keys[keys.length - 1] as Keyframe<T>;
  if (frame >= last.t) return last.v;
  let j = 0;
  while (j < keys.length - 2 && (keys[j + 1] as Keyframe<T>).t <= frame) j += 1;
  const a = keys[j] as Keyframe<T>, b = keys[j + 1] as Keyframe<T>;
  if (a.hold || a.ae?.interpOut === 'HOLD') return a.v;
  const u = (frame - a.t) / (b.t - a.t);
  const { out, in: inn } = handlesOf(a, b, (b.t - a.t) / fps, spatial ? 'spatial' : undefined);
  const fraction = (k: number): number => {
    if (isDiagonal(out) && isDiagonal(inn)) return u;
    const o = out ? handleAt(out, k) : { x: 1 / 6, y: 1 / 6 };
    const i = inn ? handleAt(inn, k) : { x: 5 / 6, y: 5 / 6 };
    return bezierEasing(o.x, o.y, i.x, i.y, u);
  };
  if (typeof a.v === 'number') {
    return (a.v + ((b.v as number) - a.v) * fraction(0)) as T;
  }
  const av = a.v as number[], bv = b.v as number[];
  return av.map((x, k) => x + ((bv[k] ?? x) - x) * fraction(k)) as T;
}

function samplePosition(layer: Layer, frame: number, fps: number): Vec2 {
  const pos = layer.transform.position;
  if ('separated' in pos) return [sampleTrack(pos.x, frame, fps), sampleTrack(pos.y, frame, fps)];
  return sampleTrack(pos, frame, fps, true);
}

// The layer's transform as a matrix in its parent's space at a frame.
export function layerMatrix(layer: Layer, frame: number, fps: number = 30): Mat2x3 {
  const t = layer.transform;
  return fromTransform({
    anchor: sampleTrack(t.anchor, frame, fps),
    position: samplePosition(layer, frame, fps),
    scale: sampleTrack(t.scale, frame, fps),
    rotation: sampleTrack(t.rotation, frame, fps),
  });
}

// Product of the ancestors' matrices (nearest parent applied first). Every ancestor must be static
// unless `at` is given, in which case they are sampled there.
function parentChain(comp: Comp, layer: Layer, at: number | undefined, fps: number): Mat2x3 {
  let m = identity();
  const seen = new Set<string>([layer.id]);
  let cur = layer;
  while (cur.parent !== undefined) {
    const parent = comp.layers.find((l) => l.id === cur.parent);
    if (!parent) throw new Error(`bounds: parent ${cur.parent} of layer ${cur.id} not found`);
    if (seen.has(parent.id)) throw new Error(`bounds: parent cycle through layer ${parent.id}`);
    seen.add(parent.id);
    if (at === undefined && transformAnimated(parent)) {
      throw new Error(`bounds: ancestor ${parent.id} of layer ${layer.id} is animated; comp-space conversion needs a static parent chain`);
    }
    m = multiply(layerMatrix(parent, at ?? 0, fps), m);
    cur = parent;
  }
  return m;
}

function extendExtent(e: Extent | null, p: Vec2): Extent {
  if (!e) return { min: [p[0], p[1]], max: [p[0], p[1]] };
  return { min: [Math.min(e.min[0], p[0]), Math.min(e.min[1], p[1])], max: [Math.max(e.max[0], p[0]), Math.max(e.max[1], p[1])] };
}

function unionExtent(a: Extent | null, b: Extent | null): Extent | null {
  if (!a) return b;
  if (!b) return a;
  return { min: [Math.min(a.min[0], b.min[0]), Math.min(a.min[1], b.min[1])], max: [Math.max(a.max[0], b.max[0]), Math.max(a.max[1], b.max[1])] };
}

function padExtent(e: Extent | null, pad: number): Extent | null {
  if (!e || pad <= 0) return e;
  return { min: [e.min[0] - pad, e.min[1] - pad], max: [e.max[0] + pad, e.max[1] + pad] };
}

function extentOfPoints(points: Vec2[], m: Mat2x3): Extent | null {
  let e: Extent | null = null;
  for (const p of points) e = extendExtent(e, apply(m, p));
  return e;
}

function pathExtent(path: BezierPath, m: Mat2x3): Extent | null {
  const n = path.v.length;
  if (n === 0) return null;
  if (n === 1) return extentOfPoints([path.v[0] as Vec2], m);
  let e: Extent | null = null;
  const segments = path.closed ? n : n - 1;
  for (let j = 0; j < segments; j += 1) {
    const k = (j + 1) % n;
    const p0 = path.v[j] as Vec2, p3 = path.v[k] as Vec2;
    const o = path.o[j] ?? [0, 0], i = path.i[k] ?? [0, 0];
    const p1: Vec2 = [p0[0] + o[0], p0[1] + o[1]];
    const p2: Vec2 = [p3[0] + i[0], p3[1] + i[1]];
    const ext = cubicExtent(apply(m, p0), apply(m, p1), apply(m, p2), apply(m, p3));
    e = unionExtent(e, ext);
  }
  return e;
}

function samplePath(track: Animated<BezierPath>, frame: number, fps: number): BezierPath {
  if ('k' in track) return track.k;
  const keys = track.keys;
  const first = keys[0];
  if (!first) throw new Error('bounds: a keyed path with no keys');
  if (keys.length === 1 || frame <= first.t) return first.v;
  const last = keys[keys.length - 1] as Keyframe<BezierPath>;
  if (frame >= last.t) return last.v;
  let j = 0;
  while (j < keys.length - 2 && (keys[j + 1] as Keyframe<BezierPath>).t <= frame) j += 1;
  const a = keys[j] as Keyframe<BezierPath>, b = keys[j + 1] as Keyframe<BezierPath>;
  if (a.hold || a.ae?.interpOut === 'HOLD' || a.v.v.length !== b.v.v.length) return a.v;
  const u = (frame - a.t) / (b.t - a.t);
  const { out, in: inn } = handlesOf(a, b, (b.t - a.t) / fps, 'shape');
  let f = u;
  if (!(isDiagonal(out) && isDiagonal(inn))) {
    const o = out ? handleAt(out, 0) : { x: 1 / 6, y: 1 / 6 };
    const i = inn ? handleAt(inn, 0) : { x: 5 / 6, y: 5 / 6 };
    f = bezierEasing(o.x, o.y, i.x, i.y, u);
  }
  const lerp = (p: Vec2[], q: Vec2[]): Vec2[] => p.map((pt, k) => {
    const qt = q[k] ?? pt;
    return [pt[0] + (qt[0] - pt[0]) * f, pt[1] + (qt[1] - pt[1]) * f];
  });
  return { closed: a.v.closed, v: lerp(a.v.v, b.v.v), i: lerp(a.v.i, b.v.i), o: lerp(a.v.o, b.v.o) };
}

function groupMatrix(t: ShapeGroup['transform'], frame: number, fps: number): Mat2x3 {
  const anchor = sampleTrack(t.anchor, frame, fps);
  const position = sampleTrack(t.position, frame, fps);
  const scale = sampleTrack(t.scale, frame, fps);
  const rotation = sampleTrack(t.rotation, frame, fps);
  const skew = sampleTrack(t.skew, frame, fps);
  const skewAxis = sampleTrack(t.skewAxis, frame, fps);
  const base = fromTransform({ anchor, position, scale, rotation });
  if (Math.abs(skew) < 1e-9) return base;
  // AE shape skew: a shear along the skew axis, applied between scale and rotation (the Lottie order).
  const ax = (skewAxis * Math.PI) / 180;
  const rot: Mat2x3 = [[Math.cos(ax), -Math.sin(ax), 0], [Math.sin(ax), Math.cos(ax), 0]];
  const unrot: Mat2x3 = [[Math.cos(ax), Math.sin(ax), 0], [-Math.sin(ax), Math.cos(ax), 0]];
  const shear: Mat2x3 = [[1, Math.tan((-skew * Math.PI) / 180), 0], [0, 1, 0]];
  const sk = multiply(rot, multiply(shear, unrot));
  const r = (rotation * Math.PI) / 180;
  const cos = Math.cos(r), sin = Math.sin(r);
  const R: Mat2x3 = [[cos, -sin, 0], [sin, cos, 0]];
  const S: Mat2x3 = [[scale[0] / 100, 0, 0], [0, scale[1] / 100, 0]];
  const T: Mat2x3 = [[1, 0, position[0]], [0, 1, position[1]]];
  const A: Mat2x3 = [[1, 0, -anchor[0]], [0, 1, -anchor[1]]];
  return multiply(T, multiply(R, multiply(sk, multiply(S, A))));
}

function strokeHalf(items: ShapeItem[], frame: number, fps: number): number {
  let w = 0;
  for (const item of items) {
    if ((item.kind === 'stroke' || item.kind === 'gradientStroke') && item.enabled !== false) {
      w = Math.max(w, Math.abs(sampleTrack(item.width, frame, fps)));
    }
  }
  return w / 2;
}

function itemsExtent(items: ShapeItem[], m: Mat2x3, inheritedHalf: number, frame: number, fps: number): Extent | null {
  const half = Math.max(inheritedHalf, strokeHalf(items, frame, fps));
  let e: Extent | null = null;
  for (const item of items) {
    if (item.enabled === false) continue;
    switch (item.kind) {
      case 'group': {
        const gm = multiply(m, groupMatrix(item.transform, frame, fps));
        e = unionExtent(e, itemsExtent(item.items, gm, half, frame, fps));
        break;
      }
      case 'path':
        e = unionExtent(e, padExtent(pathExtent(samplePath(item.path, frame, fps), m), half));
        break;
      case 'rect':
      case 'ellipse': {
        const c = sampleTrack(item.position, frame, fps);
        const s = sampleTrack(item.size, frame, fps);
        const hw = Math.abs(s[0]) / 2, hh = Math.abs(s[1]) / 2;
        const corners: Vec2[] = [[c[0] - hw, c[1] - hh], [c[0] + hw, c[1] - hh], [c[0] + hw, c[1] + hh], [c[0] - hw, c[1] + hh]];
        e = unionExtent(e, padExtent(extentOfPoints(corners, m), half));
        break;
      }
      case 'polystar': {
        const c = sampleTrack(item.position, frame, fps);
        const r = Math.abs(sampleTrack(item.outerRadius, frame, fps));
        const corners: Vec2[] = [[c[0] - r, c[1] - r], [c[0] + r, c[1] - r], [c[0] + r, c[1] + r], [c[0] - r, c[1] + r]];
        e = unionExtent(e, padExtent(extentOfPoints(corners, m), half));
        break;
      }
      default:
        break;
    }
  }
  return e;
}

/**
 * The measured span of a Figma text node in its own frame, comp px, or null when the layer carries no Figma box: `width` is
 * the node's, `ink` the x and y extents relative to its top left corner, and null when the node is turned. Point text is what
 * a WIDTH_AND_HEIGHT node becomes, and such a node hugs its text, so the width is the string's real width, side bearings
 * included. absoluteBoundingBox is axis-aligned in page space and the turn can sit on any ancestor (a rotated frame becomes a
 * precomp layer of another comp), so origin.figma.size tells a turned node (its box differs from its own size) and gives the
 * width. A snapshot from before that field reads the box back instead: W = w cos t + h sin t and H = w sin t + h cos t, with
 * h the laid-out height, leave W sin t - H cos t + h cos 2t = 0 to solve for t; the laid-out height is the node's only when
 * no leadingTrim shrinks it, so a trimmed node reads as turned there. The axis-aligned absoluteRenderBounds of a turned node
 * is not used: it cannot be turned back without the ink's own shape.
 */
function figmaTextSpan(doc: AeirProject, layer: TextLayer): { width: number; ink: { x: [number, number]; y: [number, number] } | null } | null {
  const fig = layer.origin?.figma;
  const bb = fig?.absoluteBoundingBox;
  const ps = doc.meta.pixelScale;
  const predicted = layer.place?.predicted;
  if (!bb || !(bb.width > 0) || !(bb.height > 0) || !(ps > 0) || !predicted) return null;
  const W = bb.width * ps;
  const H = bb.height * ps;
  const h = predicted.contentHeight;
  const size = fig?.size;
  const turned = size ? Math.abs(bb.width - size.x) >= 0.01 || Math.abs(bb.height - size.y) >= 0.01 : Math.abs(H - h) >= 0.01;
  if (!turned) {
    const rb = fig?.absoluteRenderBounds;
    if (!rb || !(rb.width > 0) || !(rb.height > 0)) return { width: W, ink: null };
    const left = (rb.x - bb.x) * ps;
    const top = (rb.y - bb.y) * ps - predicted.firstBaselineFromTop;
    return { width: W, ink: { x: [left, left + rb.width * ps], y: [top, top + rb.height * ps] } };
  }
  if (size) return { width: size.x * ps, ink: null };
  let lo = W >= H ? 0 : Math.PI / 4;
  let hi = lo + Math.PI / 4;
  for (let i = 0; i < 48; i += 1) {
    const t = (lo + hi) / 2;
    if (W * Math.sin(t) - H * Math.cos(t) + h * Math.cos(2 * t) < 0) lo = t;
    else hi = t;
  }
  const c = Math.cos(lo);
  const s = Math.sin(lo);
  return { width: c >= s ? (W - h * s) / c : (H - h * c) / s, ink: null };
}

function textExtent(project: AeirProject, layer: TextLayer, frame: number): Extent {
  const doc = 'k' in layer.doc ? layer.doc.k : (sampleTextDoc(layer.doc, frame));
  const place = layer.place;
  if (doc.box) {
    // AE box text: the box is centred on the layer origin, the anchor sits at the first baseline
    // under the justification point (section 10.13), so the box spans [-w/2, w/2] x [-h/2, h/2].
    const [w, h] = doc.box.size;
    return { min: [-w / 2, -h / 2], max: [w / 2, h / 2] };
  }
  // Point text: the baseline runs through the origin at the justification point. The prediction from the document (0.55 em
  // per character plus tracking, no font metrics) runs short of real ink by up to 9 px on the Phase 1 frames, and the compare
  // cuts glyphs at the rect (12.7), so a layer from Figma gets the node's measured box and ink on top of it. The prediction
  // stays the floor, so a string a motion script lengthened keeps the width it predicts, and all a layer without a Figma
  // node has.
  const lines = doc.text.split(/\r|\u0003/);
  const lineCount = Math.max(1, place?.predicted.lineCount ?? lines.length);
  const longest = lines.reduce((n, l) => Math.max(n, l.length), 0);
  const perChar = doc.size * 0.55 + (doc.tracking / 1000) * doc.size;
  const width = longest * perChar;
  const ascent = doc.size * 0.75;
  const descent = doc.size * 0.25;
  const leading = doc.leading > 0 ? doc.leading : doc.size * 1.2;
  const height = place?.predicted.contentHeight ?? ascent + descent + (lineCount - 1) * leading;
  const pin = doc.justification === 2 || doc.justification === 5 ? 0.5 : doc.justification === 1 || doc.justification === 4 ? 1 : 0;
  const leftOf = (w: number): number => (pin === 0 ? 0 : -w * pin);
  const e: Extent = { min: [leftOf(width), -ascent], max: [leftOf(width) + width, height - ascent] };
  const fig = figmaTextSpan(project, layer);
  if (fig) {
    const left = leftOf(fig.width);
    e.min[0] = Math.min(e.min[0], left + Math.min(0, fig.ink?.x[0] ?? 0));
    e.max[0] = Math.max(e.max[0], left + Math.max(fig.width, fig.ink?.x[1] ?? 0));
    if (fig.ink) {
      e.min[1] = Math.min(e.min[1], fig.ink.y[0]);
      e.max[1] = Math.max(e.max[1], fig.ink.y[1]);
    }
  }
  return e;
}

function sampleTextDoc(track: Animated<TextDocument>, frame: number): TextDocument {
  if ('k' in track) return track.k;
  const keys = track.keys;
  let doc = keys[0]?.v;
  for (const key of keys) if (key.t <= frame) doc = key.v;
  if (!doc) throw new Error('bounds: a keyed text document with no keys');
  return doc;
}

function footageSize(doc: AeirProject, id: string): Vec2 {
  const f = doc.footage.find((x) => x.id === id);
  if (!f) throw new Error(`bounds: footage ${id} not found`);
  return [f.source.width, f.source.height];
}

function effectPad(layer: Layer, frame: number, fps: number): number {
  let shadow = 0, blur = 0;
  for (const fx of layer.effects) {
    if (fx.kind === 'dropShadow') {
      shadow = Math.max(shadow, Math.abs(sampleTrack(fx.distance, frame, fps)) + Math.abs(sampleTrack(fx.softness, frame, fps)));
    } else if (fx.kind === 'gaussianBlur') {
      blur = Math.max(blur, Math.abs(sampleTrack(fx.blurriness, frame, fps)));
    }
  }
  for (const st of layer.styles) {
    if (st.kind === 'dropShadow') shadow = Math.max(shadow, Math.abs(st.distance) + Math.abs(st.size));
  }
  return shadow + blur;
}

// The layer's own extent in its local space (origin at the Figma node's top-left for shapes and
// footage, the pivot for text), or null for a layer with no geometry.
function layerExtent(doc: AeirProject, layer: Layer, frame: number, fps: number): Extent | null {
  switch (layer.kind) {
    case 'shape':
      return itemsExtent(layer.contents, identity(), 0, frame, fps);
    case 'text':
      return textExtent(doc, layer, frame);
    case 'footage': {
      // the footage layer's own space is the image's pixel grid; crop.placement (image px to node px) is already
      // folded into the layer transform, so applying it here would scale and offset a placed image twice
      const [w, h] = footageSize(doc, layer.footage);
      return { min: [0, 0], max: [w, h] };
    }
    case 'solid':
    case 'adjustment': {
      const [w, h] = footageSize(doc, layer.footage);
      return { min: [0, 0], max: [w, h] };
    }
    case 'precomp': {
      const nested = doc.comps.find((c) => c.id === layer.comp);
      if (!nested) throw new Error(`bounds: precomp source ${layer.comp} not found`);
      return { min: [0, 0], max: [nested.width, nested.height] };
    }
    case 'null':
      return null;
    default:
      return null;
  }
}

function toRect(e: Extent | null, origin: Vec2): Rect {
  if (!e) return { x: origin[0], y: origin[1], width: 0, height: 0 };
  return { x: e.min[0], y: e.min[1], width: e.max[0] - e.min[0], height: e.max[1] - e.min[1] };
}

function transformExtent(e: Extent | null, m: Mat2x3): Extent | null {
  if (!e) return null;
  const corners: Vec2[] = [[e.min[0], e.min[1]], [e.max[0], e.min[1]], [e.max[0], e.max[1]], [e.min[0], e.max[1]]];
  return extentOfPoints(corners, m);
}

export function bounds(doc: AeirProject, compId: string, layerId: string, opts: BoundsOptions): Rect {
  const comp = findComp(doc, compId);
  const layer = findLayer(comp, layerId);
  const fps = comp.fps > 0 ? comp.fps : 30;
  const frame = opts.at ?? 0;
  let e = layerExtent(doc, layer, frame, fps);
  if (opts.effects) e = padExtent(e, effectPad(layer, frame, fps));
  if (opts.space === 'layer') return toRect(e, [0, 0]);
  const own = layerMatrix(layer, frame, fps);
  if (opts.space === 'parent') return toRect(transformExtent(e, own), apply(own, sampleTrack(layer.transform.anchor, frame, fps)));
  // with `at` the ancestors are sampled there (an animated parent is fine); without it they must be static
  const chain = parentChain(comp, layer, opts.at, fps);
  const m = multiply(chain, own);
  return toRect(transformExtent(e, m), apply(m, sampleTrack(layer.transform.anchor, frame, fps)));
}

// A point in the layer's parent space to comp space through the parent chain. Without `at` every
// ancestor must be static (the rule behind `.to(v, { space: 'comp' })`); with `at` the ancestors
// are sampled at that frame.
export function toComp(doc: AeirProject, compId: string, layerId: string, p: Vec2, at?: number): Vec2 {
  const comp = findComp(doc, compId);
  const layer = findLayer(comp, layerId);
  const fps = comp.fps > 0 ? comp.fps : 30;
  return apply(parentChain(comp, layer, at, fps), p);
}

// The inverse of toComp: a comp-space point to the layer's parent space.
export function fromComp(doc: AeirProject, compId: string, layerId: string, p: Vec2, at?: number): Vec2 {
  const comp = findComp(doc, compId);
  const layer = findLayer(comp, layerId);
  const fps = comp.fps > 0 ? comp.fps : 30;
  return apply(invert(parentChain(comp, layer, at, fps)), p);
}
