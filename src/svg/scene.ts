// Steps 4 to 8 of the SVG pipeline as one walk: `<use>` inlined (the target is walked again under the use's transform and
// style, with a cycle guard and a document-wide clone budget; a `<symbol>` maps its viewBox onto the use's size), the
// style context cascaded, every element's CTM composed down to comp pixels, primitives and path data turned into bezier
// paths in the element's own user space, text kept as text (text.ts reads it), embedded images decoded. The result is a
// render tree the lowering step (lower.ts) turns into layers. Nothing is baked or placed here.
import type { Element } from '@xmldom/xmldom';
import type { BezierPath } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { attr, childElements, resolveRef, tagOf, type ParsedSvg } from './dom.ts';
import { ellipsePath, GeometryError, parsePathData, parsePoints, polyPath, rectPath } from './geometry.ts';
import { decodeImage, imagePlacement, type ImageData } from './paint.ts';
import { hrefOf, LIMITS } from './sanitize.ts';
import { computeStyle, parseLength, toPx, type Style } from './style.ts';
import { IDENTITY, mul, parseTransform, translate, viewBoxMatrix } from './transform.ts';
import { elementName } from './names.ts';
import type { Reporter } from './report.ts';

export type Prim =
  | { type: 'rect'; x: number; y: number; w: number; h: number; rx: number; ry: number }
  | { type: 'ellipse'; cx: number; cy: number; rx: number; ry: number };

export interface SceneBase {
  el: Element;
  xpath: string;
  idAttr: string;
  name: string;
  ctm: Mat2x3; // element user space to main-comp pixels (root viewport and pixelScale included)
  style: Style;
  hidden: boolean;
  filter: Element | null;
  mask: Element | null;
  clip: Element | null;
  opacity: number;
  blend: string; // CSS mix-blend-mode name
}
export interface SceneShape extends SceneBase { kind: 'shape'; tag: string; paths: BezierPath[]; prim: Prim | null }
export interface SceneText extends SceneBase { kind: 'text' }
export interface SceneImage extends SceneBase { kind: 'image'; image: ImageData; place: Mat2x3; slice: boolean; box: [number, number, number, number] }
export interface SceneGroup extends SceneBase { kind: 'group'; children: SceneNode[]; named: boolean }
export type SceneNode = SceneShape | SceneText | SceneImage | SceneGroup;

// Elements that never render where they stand (paint servers and resources are reached through references).
const NON_RENDERING = new Set([
  'defs', 'clipPath', 'mask', 'pattern', 'marker', 'linearGradient', 'radialGradient', 'filter', 'symbol', 'title', 'desc',
  'metadata', 'style', 'script', 'font', 'font-face', 'glyph', 'missing-glyph', 'cursor', 'view', 'color-profile', 'stop',
]);
const CONTAINERS = new Set(['g', 'a', 'switch', 'svg', 'use']);
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);

export interface WalkState {
  p: ParsedSvg;
  rep: Reporter;
  viewport: [number, number]; // the root viewBox size, for percentage lengths
  clones: number;
  useStack: Element[];
}

function len(el: Element, name: string, st: Style, ref: number, def = 0): number {
  const v = toPx(parseLength(attr(el, name)), st.fontSize, ref);
  return v === null ? def : v;
}

function where(xpath: string, el: Element): string {
  const id = attr(el, 'id');
  return id ? `${xpath} (#${id})` : xpath;
}

/** Geometry of a shape element in its own user space. */
function shapeGeometry(el: Element, tag: string, st: Style, vp: [number, number]): { paths: BezierPath[]; prim: Prim | null } {
  const [vw, vh] = vp;
  const diag = Math.hypot(vw, vh) / Math.SQRT2;
  switch (tag) {
    case 'path': {
      const d = attr(el, 'd');
      return { paths: d ? parsePathData(d) : [], prim: null };
    }
    case 'rect': {
      const x = len(el, 'x', st, vw), y = len(el, 'y', st, vh);
      const w = len(el, 'width', st, vw), h = len(el, 'height', st, vh);
      if (!(w > 0) || !(h > 0)) return { paths: [], prim: null };
      const rxa = attr(el, 'rx'), rya = attr(el, 'ry');
      let rx = rxa !== null && rxa !== 'auto' ? len(el, 'rx', st, vw) : NaN;
      let ry = rya !== null && rya !== 'auto' ? len(el, 'ry', st, vh) : NaN;
      // a negative rx or ry is invalid (SVG 2): it behaves as auto
      if (rx < 0) rx = NaN;
      if (ry < 0) ry = NaN;
      if (Number.isNaN(rx) && Number.isNaN(ry)) rx = ry = 0;
      else if (Number.isNaN(rx)) rx = ry;
      else if (Number.isNaN(ry)) ry = rx;
      rx = Math.max(0, Math.min(rx, w / 2));
      ry = Math.max(0, Math.min(ry, h / 2));
      return { paths: [rectPath(x, y, w, h, rx, ry)], prim: { type: 'rect', x, y, w, h, rx, ry } };
    }
    case 'circle': {
      const cx = len(el, 'cx', st, vw), cy = len(el, 'cy', st, vh), r = len(el, 'r', st, diag);
      if (!(r > 0)) return { paths: [], prim: null };
      return { paths: [ellipsePath(cx, cy, r, r)], prim: { type: 'ellipse', cx, cy, rx: r, ry: r } };
    }
    case 'ellipse': {
      const cx = len(el, 'cx', st, vw), cy = len(el, 'cy', st, vh);
      let rx = attr(el, 'rx') !== null && attr(el, 'rx') !== 'auto' ? len(el, 'rx', st, vw) : NaN;
      let ry = attr(el, 'ry') !== null && attr(el, 'ry') !== 'auto' ? len(el, 'ry', st, vh) : NaN;
      if (Number.isNaN(rx)) rx = ry;
      if (Number.isNaN(ry)) ry = rx;
      if (!(rx > 0) || !(ry > 0)) return { paths: [], prim: null };
      return { paths: [ellipsePath(cx, cy, rx, ry)], prim: { type: 'ellipse', cx, cy, rx, ry } };
    }
    case 'line': {
      const pts: [number, number][] = [[len(el, 'x1', st, vw), len(el, 'y1', st, vh)], [len(el, 'x2', st, vw), len(el, 'y2', st, vh)]];
      return { paths: [polyPath(pts, false)], prim: null };
    }
    case 'polyline':
    case 'polygon': {
      const pts = parsePoints(attr(el, 'points'));
      if (pts.length < 2) return { paths: [], prim: null };
      return { paths: [polyPath(pts, tag === 'polygon')], prim: null };
    }
    default:
      return { paths: [], prim: null };
  }
}

function base(s: WalkState, el: Element, xpath: string, st: Style, ctm: Mat2x3, fallbackName?: string): SceneBase {
  return {
    el,
    xpath,
    idAttr: attr(el, 'id') ?? '',
    name: elementName(el, s.p.idCounts, fallbackName),
    ctm,
    style: st,
    hidden: st.visibility === 'hidden',
    filter: st.filter ? resolveRef(s.p, st.filter) : null,
    mask: st.mask ? resolveRef(s.p, st.mask) : null,
    clip: st.clipPath ? resolveRef(s.p, st.clipPath) : null,
    opacity: st.opacity,
    blend: st.mixBlendMode,
  };
}

function checkRefs(s: WalkState, node: SceneBase): void {
  const st = node.style;
  const at = where(node.xpath, node.el);
  if (st.filter && !node.filter) s.rep.add('loss', 'SVG_FILTER_UNSUPPORTED', `${at}: filter ${st.filter} names no <filter> in the document; dropped`, node.xpath);
  if (node.filter && tagOf(node.filter) !== 'filter') node.filter = null;
  if (st.mask && (!node.mask || tagOf(node.mask) !== 'mask')) {
    s.rep.add('loss', 'SVG_UNSUPPORTED', `${at}: mask ${st.mask} names no <mask>; the element is drawn unmasked`, node.xpath);
    node.mask = null;
  }
  if (st.clipPath && (!node.clip || tagOf(node.clip) !== 'clipPath')) {
    s.rep.add('loss', 'SVG_UNSUPPORTED', `${at}: clip-path ${st.clipPath} names no <clipPath> (CSS basic shapes are not read); the element is drawn unclipped`, node.xpath);
    node.clip = null;
  }
  for (const marker of ['marker-start', 'marker-mid', 'marker-end', 'marker']) {
    if (attr(node.el, marker) && attr(node.el, marker) !== 'none') s.rep.add('loss', 'SVG_UNSUPPORTED', `${at}: ${marker} is not imported`, node.xpath);
  }
}

/** Walk one element; returns its render node or null when it draws nothing. */
export function walk(s: WalkState, el: Element, parentStyle: Style, parentCtm: Mat2x3, prefix: string): SceneNode | null {
  const tag = tagOf(el);
  if (NON_RENDERING.has(tag)) return null;
  const xpath = prefix + (s.p.xpath.get(el) ?? '?');
  if (prefix) {
    // every element instantiated through <use> (or a mask reused by another consumer) counts against one
    // document-wide budget (use bombs)
    s.clones += 1;
    if (s.clones > LIMITS.maxUseClones) {
      if (s.clones === LIMITS.maxUseClones + 1) s.rep.add('warn', 'SVG_USE_SKIPPED', `more than ${LIMITS.maxUseClones} elements produced by <use> or mask reuse; the rest are skipped`, xpath);
      return null;
    }
  }
  const st = computeStyle(el, parentStyle);
  if (!st.display) {
    s.rep.add('info', 'HIDDEN_NODE', `${where(xpath, el)}: display="none", not imported`, xpath);
    return null;
  }
  const isRoot = el === s.p.root;
  let local: Mat2x3 | null = IDENTITY;
  if (!isRoot) {
    let origin: [number, number] | null = null;
    if (st.transformOrigin) {
      const parts = st.transformOrigin.trim().split(/\s+/).map((v) => parseLength(v));
      if (parts[0] && parts[0].unit === 'px') origin = [parts[0].value, parts[1] && parts[1].unit === 'px' ? parts[1].value : 0];
    }
    local = parseTransform(attr(el, 'transform'), origin);
  }
  if (local === null) {
    s.rep.add('warn', 'SVG_GEOMETRY_INVALID', `${where(xpath, el)}: transform="${attr(el, 'transform')}" does not parse; the element is skipped`, xpath);
    return null;
  }
  let ctm = mul(parentCtm, local);

  if (CONTAINERS.has(tag)) {
    let kids: Element[] = childElements(el);
    let named = attr(el, 'id') !== null || !!el.getAttribute('inkscape:label');
    let fallbackName: string | undefined;
    if (tag === 'svg' && !isRoot) {
      const vw = s.viewport[0], vh = s.viewport[1];
      const x = len(el, 'x', st, vw), y = len(el, 'y', st, vh);
      const w = len(el, 'width', st, vw, vw), h = len(el, 'height', st, vh, vh);
      ctm = mul(ctm, translate(x, y));
      const vb = (attr(el, 'viewBox') ?? '').split(/[\s,]+/).map(Number);
      if (vb.length === 4 && vb.every(Number.isFinite) && (vb[2] as number) > 0 && (vb[3] as number) > 0) ctm = mul(ctm, viewBoxMatrix(vb as [number, number, number, number], w, h, attr(el, 'preserveAspectRatio')));
      s.rep.add('loss', 'SVG_UNSUPPORTED', `${where(xpath, el)}: a nested <svg> viewport is placed but does not clip its content`, xpath);
    }
    if (tag === 'switch') kids = kids.slice(0, 1);
    if (tag === 'use') {
      const target = resolveRef(s.p, hrefOf(el));
      if (!target) {
        s.rep.add('warn', 'SVG_USE_SKIPPED', `${where(xpath, el)}: <use> names nothing in this document`, xpath);
        return null;
      }
      if (s.useStack.includes(target) || s.useStack.length >= LIMITS.maxUseDepth) {
        s.rep.add('warn', 'SVG_USE_SKIPPED', `${where(xpath, el)}: <use> chain is cyclic or deeper than ${LIMITS.maxUseDepth}`, xpath);
        return null;
      }
      const ux = len(el, 'x', st, s.viewport[0]), uy = len(el, 'y', st, s.viewport[1]);
      ctm = mul(ctm, translate(ux, uy));
      fallbackName = elementName(target, s.p.idCounts);
      named = named || attr(target, 'id') !== null;
      s.useStack.push(target);
      try {
        let child: SceneNode | null = null;
        if (tagOf(target) === 'symbol') {
          const vb = (attr(target, 'viewBox') ?? '').split(/[\s,]+/).map(Number);
          let inner = ctm;
          if (vb.length === 4 && vb.every(Number.isFinite) && (vb[2] as number) > 0 && (vb[3] as number) > 0) {
            const w = len(el, 'width', st, s.viewport[0], vb[2] as number), h = len(el, 'height', st, s.viewport[1], vb[3] as number);
            inner = mul(ctm, viewBoxMatrix(vb as [number, number, number, number], w, h, attr(target, 'preserveAspectRatio')));
          }
          const symStyle = computeStyle(target, st);
          const children = childElements(target)
            .map((k) => walk(s, k, symStyle, inner, `${xpath}>`))
            .filter((n): n is SceneNode => n !== null);
          child = children.length ? { ...base(s, target, `${xpath}>${s.p.xpath.get(target) ?? ''}`, symStyle, inner), kind: 'group', children, named: false } : null;
        } else {
          child = walk(s, target, st, ctm, `${xpath}>`);
        }
        if (!child) return null;
        const node: SceneGroup = { ...base(s, el, xpath, st, ctm, fallbackName), kind: 'group', children: [child], named };
        checkRefs(s, node);
        return node;
      } finally {
        s.useStack.pop();
      }
    }
    const children = kids.map((k) => walk(s, k, st, ctm, prefix)).filter((n): n is SceneNode => n !== null);
    if (!children.length) return null;
    const node: SceneGroup = { ...base(s, el, xpath, st, ctm, fallbackName), kind: 'group', children, named: named && !isRoot };
    if (!isRoot) checkRefs(s, node);
    return node;
  }

  if (SHAPES.has(tag)) {
    let geo: { paths: BezierPath[]; prim: Prim | null };
    try {
      geo = shapeGeometry(el, tag, st, s.viewport);
    } catch (e) {
      const why = e instanceof GeometryError ? e.message : String(e);
      s.rep.add('warn', 'SVG_GEOMETRY_INVALID', `${where(xpath, el)}: ${why}; the element is skipped`, xpath);
      return null;
    }
    if (!geo.paths.length) return null;
    const node: SceneShape = { ...base(s, el, xpath, st, ctm), kind: 'shape', tag, paths: geo.paths, prim: geo.prim };
    checkRefs(s, node);
    return node;
  }

  if (tag === 'text') {
    const node: SceneText = { ...base(s, el, xpath, st, ctm), kind: 'text' };
    checkRefs(s, node);
    return node;
  }

  if (tag === 'image') {
    const image = decodeImage(hrefOf(el), where(xpath, el), s.rep);
    if (!image) return null;
    const pl = imagePlacement(el, image);
    const node: SceneImage = { ...base(s, el, xpath, st, ctm), kind: 'image', image, place: pl.m, slice: pl.slice, box: pl.box };
    checkRefs(s, node);
    return node;
  }

  if (tag === 'tspan' || tag === 'textPath' || tag === 'foreignObject') return null;
  s.rep.add('loss', 'SVG_UNSUPPORTED', `${where(xpath, el)}: <${tag}> is not imported`, xpath);
  return null;
}
