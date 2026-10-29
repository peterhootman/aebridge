// Step 11 of the SVG pipeline: paint servers. Gradients follow their href chains (attributes and stops inherit from the
// referenced gradient, cycles stop the walk), map gradientUnits (userSpaceOnUse or objectBoundingBox) and compose
// gradientTransform with the element's own space into layer space. Linear gradients under any affine map keep exact
// isolines (the AE end point is solved from the transformed gradient normal, not just mapped). Radial gradients that
// stay circles become AE radial gradients; ellipses are returned as such for the nested-group construction of section
// 10.12. Image patterns in Figma's dialect (a 1x1 objectBoundingBox pattern holding a `<use>` of an `<image>`) become
// footage placements; embedded rasters are decoded from base64 and sniffed by magic bytes, never re-encoded.
import { createHash } from 'node:crypto';
import type { Element } from '@xmldom/xmldom';
import type { GradientStops, RGB, Vec2 } from '../ir/types.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { invert } from '../shared/matrix.ts';
import { attr, childElements, resolveRef, tagOf, type ParsedSvg } from './dom.ts';
import { hrefOf, LIMITS } from './sanitize.ts';
import { computeStyle, INITIAL_STYLE, parseLength } from './style.ts';
import { applyLinear, applyMat } from './geometry.ts';
import { IDENTITY, mul, parseTransform, scaleMat, translate, viewBoxMatrix } from './transform.ts';
import type { Reporter } from './report.ts';

export interface GradientDef {
  id: string;
  type: 'linear' | 'radial';
  units: 'userSpaceOnUse' | 'objectBoundingBox';
  transform: Mat2x3;
  coords: Record<string, number>; // linear x1 y1 x2 y2, radial cx cy r fx fy; objectBoundingBox values as fractions
  spread: 'pad' | 'reflect' | 'repeat';
  stops: { offset: number; rgb: RGB; alpha: number }[];
}

export type MappedGradient =
  | { kind: 'linear'; start: Vec2; end: Vec2 }
  | { kind: 'radial'; start: Vec2; end: Vec2 }
  | { kind: 'ellipse'; center: Vec2; rx: number; ry: number; theta: number } // theta in degrees, clockwise-positive
  | { kind: 'solid'; rgb: RGB; alpha: number }; // degenerate gradients paint their last stop (SVG 1.1 13.2)

const GRADIENT_TAGS = new Set(['linearGradient', 'radialGradient']);

/** The href chain of a paint server, the element first. */
function chain(p: ParsedSvg, el: Element, tags: Set<string>): Element[] {
  const out: Element[] = [el];
  const seen = new Set<Element>([el]);
  let cur: Element | null = el;
  while (cur && out.length < 16) {
    const next = resolveRef(p, hrefOf(cur));
    if (!next || seen.has(next) || !tags.has(tagOf(next))) break;
    out.push(next);
    seen.add(next);
    cur = next;
  }
  return out;
}

function firstAttr(list: Element[], name: string): string | null {
  for (const el of list) {
    const v = attr(el, name);
    if (v !== null) return v;
  }
  return null;
}

/** A gradient coordinate: a fraction in objectBoundingBox units, user units otherwise (% of the viewport). */
function coord(v: string | null, def: number, obb: boolean, viewport: number): number {
  if (v === null) return def;
  const l = parseLength(v);
  if (!l) return def;
  if (l.unit === '%') return obb ? l.value / 100 : (l.value / 100) * viewport;
  return l.value;
}

export function resolveGradient(p: ParsedSvg, el: Element, viewport: [number, number], rep: Reporter): GradientDef | null {
  const tag = tagOf(el);
  if (!GRADIENT_TAGS.has(tag)) return null;
  const list = chain(p, el, GRADIENT_TAGS);
  const units = firstAttr(list, 'gradientUnits') === 'userSpaceOnUse' ? 'userSpaceOnUse' : 'objectBoundingBox';
  const obb = units === 'objectBoundingBox';
  const transform = parseTransform(firstAttr(list, 'gradientTransform')) ?? IDENTITY;
  const spreadAttr = firstAttr(list, 'spreadMethod');
  const spread = spreadAttr === 'reflect' || spreadAttr === 'repeat' ? spreadAttr : 'pad';
  const [vw, vh] = viewport;
  const diag = Math.hypot(vw, vh) / Math.SQRT2;
  const coords: Record<string, number> = {};
  if (tag === 'linearGradient') {
    coords.x1 = coord(firstAttr(list, 'x1'), 0, obb, vw);
    coords.y1 = coord(firstAttr(list, 'y1'), 0, obb, vh);
    coords.x2 = coord(firstAttr(list, 'x2'), obb ? 1 : vw, obb, vw);
    coords.y2 = coord(firstAttr(list, 'y2'), 0, obb, vh);
  } else {
    coords.cx = coord(firstAttr(list, 'cx'), obb ? 0.5 : vw / 2, obb, vw);
    coords.cy = coord(firstAttr(list, 'cy'), obb ? 0.5 : vh / 2, obb, vh);
    coords.r = coord(firstAttr(list, 'r'), obb ? 0.5 : diag / 2, obb, diag);
    coords.fx = coord(firstAttr(list, 'fx'), coords.cx, obb, vw);
    coords.fy = coord(firstAttr(list, 'fy'), coords.cy, obb, vh);
  }
  // stops come from the first element of the chain that has any
  let stopEls: Element[] = [];
  for (const g of list) {
    const s = childElements(g).filter((c) => tagOf(c) === 'stop');
    if (s.length) {
      stopEls = s;
      break;
    }
  }
  const id = attr(el, 'id') ?? '';
  if (stopEls.length > LIMITS.maxStops) {
    rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `gradient #${id} has ${stopEls.length} stops; the first ${LIMITS.maxStops} are kept`);
    stopEls = stopEls.slice(0, LIMITS.maxStops);
  }
  let last = 0;
  const stops = stopEls.map((s) => {
    const st = computeStyle(s, INITIAL_STYLE);
    const off = attr(s, 'offset');
    let offset = off === null ? 0 : off.trim().endsWith('%') ? parseFloat(off) / 100 : parseFloat(off);
    if (!Number.isFinite(offset)) offset = 0;
    offset = Math.max(last, Math.min(1, Math.max(0, offset)));
    last = offset;
    const c = st.stopColor === 'currentColor' ? st.color : st.stopColor;
    return { offset, rgb: c.rgb, alpha: Math.max(0, Math.min(1, c.alpha * st.stopOpacity)) };
  });
  if (spread !== 'pad') rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `gradient #${id} uses spreadMethod="${spread}"; After Effects gradients pad, so the pattern beyond the end stops is lost`);
  return { id, type: tag === 'linearGradient' ? 'linear' : 'radial', units, transform, coords, spread, stops };
}

/** IR gradient stops (midpoints at 0.5, alpha stops beside color stops). */
export function irStops(def: GradientDef): GradientStops {
  return {
    color: def.stops.map((s) => ({ pos: r6(s.offset), mid: 0.5, rgb: [r6(s.rgb[0]), r6(s.rgb[1]), r6(s.rgb[2])] as RGB })),
    alpha: def.stops.map((s) => ({ pos: r6(s.offset), mid: 0.5, a: r6(s.alpha) })),
  };
}

function r6(x: number): number {
  const v = Math.round(x * 1e6) / 1e6;
  return Object.is(v, -0) ? 0 : v;
}

/**
 * The gradient's geometry in layer space. `toLocal` maps the element's user space to layer space; `bbox` is the
 * element's geometry extent in its user space (objectBoundingBox units resolve against it).
 */
export function mapGradient(def: GradientDef, toLocal: Mat2x3, bbox: { x: number; y: number; w: number; h: number }, rep: Reporter): MappedGradient {
  const lastStop = def.stops[def.stops.length - 1];
  const solid = (): MappedGradient => ({ kind: 'solid', rgb: lastStop ? lastStop.rgb : [0, 0, 0], alpha: lastStop ? lastStop.alpha : 0 });
  if (def.stops.length === 0) return { kind: 'solid', rgb: [0, 0, 0], alpha: 0 };
  if (def.stops.length === 1) return solid();
  const space = def.units === 'objectBoundingBox' ? mul(translate(bbox.x, bbox.y), scaleMat(bbox.w, bbox.h)) : IDENTITY;
  if (def.units === 'objectBoundingBox' && (bbox.w <= 0 || bbox.h <= 0)) return solid();
  const G = mul(toLocal, space, def.transform);
  const c = def.coords;
  if (def.type === 'linear') {
    const s: Vec2 = [c.x1 as number, c.y1 as number], e: Vec2 = [c.x2 as number, c.y2 as number];
    const dx = e[0] - s[0], dy = e[1] - s[1];
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-18) return solid();
    let inv: Mat2x3;
    try {
      inv = invert(G);
    } catch {
      return solid();
    }
    // t(q) = dot(inv(q) - s, d) / |d|^2 is affine in q; its gradient n = inv_linear^T d / |d|^2
    const n: Vec2 = [(inv[0][0] * dx + inv[1][0] * dy) / len2, (inv[0][1] * dx + inv[1][1] * dy) / len2];
    const nn = n[0] * n[0] + n[1] * n[1];
    if (nn < 1e-18) return solid();
    const start = applyMat(G, s);
    return { kind: 'linear', start, end: [start[0] + n[0] / nn, start[1] + n[1] / nn] };
  }
  const r = c.r as number;
  if (!(r > 0)) return solid();
  if (Math.abs((c.fx as number) - (c.cx as number)) > 1e-9 || Math.abs((c.fy as number) - (c.cy as number)) > 1e-9) {
    rep.add('loss', 'SVG_PAINT_UNSUPPORTED', `radial gradient #${def.id} has a focal point away from its center; the focal point is dropped`);
  }
  const center = applyMat(G, [c.cx as number, c.cy as number]);
  // the unit circle's image: A = linear(G) * r; its singular values are the ellipse radii
  const ax = applyLinear(G, [r, 0]), ay = applyLinear(G, [0, r]);
  const p = ax[0] * ax[0] + ay[0] * ay[0], q = ax[0] * ax[1] + ay[0] * ay[1], t = ax[1] * ax[1] + ay[1] * ay[1];
  const mid = (p + t) / 2, rad = Math.sqrt(((p - t) / 2) ** 2 + q * q);
  const l1 = mid + rad, l2 = Math.max(0, mid - rad);
  const s1 = Math.sqrt(l1), s2 = Math.sqrt(l2);
  if (s1 < 1e-9) return solid();
  if (s1 - s2 <= 1e-4 * s1) return { kind: 'radial', start: center, end: [center[0] + s1, center[1]] };
  let vx: number, vy: number;
  if (Math.abs(q) > 1e-12) {
    vx = q;
    vy = l1 - p;
  } else if (p >= t) {
    vx = 1;
    vy = 0;
  } else {
    vx = 0;
    vy = 1;
  }
  // an ellipse is symmetric under a half turn: keep the major-axis angle in (-90, 90]
  let theta = (Math.atan2(vy, vx) * 180) / Math.PI;
  if (theta > 90) theta -= 180;
  if (theta <= -90) theta += 180;
  if (s2 < 1e-9) return solid();
  return { kind: 'ellipse', center, rx: s1, ry: s2, theta };
}

// ------------------------------------------------------------------------------------------------------------------
// Images

export interface ImageData {
  bytes: Buffer;
  sha256: string;
  mime: 'image/png' | 'image/jpeg' | 'image/gif' | 'image/webp';
  ext: 'png' | 'jpg' | 'gif' | 'webp';
  width: number;
  height: number;
}

/** Pixel size from the file header; null when the header does not parse. */
export function imageSize(b: Buffer, mime: ImageData['mime']): [number, number] | null {
  try {
    if (mime === 'image/png') return b.length >= 24 ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null;
    if (mime === 'image/gif') return b.length >= 10 ? [b.readUInt16LE(6), b.readUInt16LE(8)] : null;
    if (mime === 'image/webp') {
      const kind = b.toString('ascii', 12, 16);
      if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
      if (kind === 'VP8L') {
        const bits = b.readUInt32LE(21);
        return [1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)];
      }
      if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
      return null;
    }
    // JPEG: walk the markers to the first start-of-frame
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1] as number;
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
        i += 2;
        continue;
      }
      const len = b.readUInt16BE(i + 2);
      if ((marker >= 0xc0 && marker <= 0xcf) && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
    return null;
  } catch {
    return null;
  }
}

/** Decode a base64 raster data URI; null (with a report line) for anything else. */
export function decodeImage(href: string | null, where: string, rep: Reporter): ImageData | null {
  if (!href) return null;
  const m = /^data:([^;,]*)(;[^,]*)?,([\s\S]*)$/i.exec(href.trim());
  if (!m || !/;base64/i.test(m[2] ?? '')) {
    rep.add('warn', 'SVG_IMAGE_SKIPPED', `${where}: the image is not an embedded base64 raster (external images are never fetched)`);
    return null;
  }
  const b64 = (m[3] as string).replace(/\s+/g, '');
  if ((b64.length * 3) / 4 > LIMITS.maxImageBytes) {
    rep.add('warn', 'SVG_IMAGE_SKIPPED', `${where}: the embedded image is larger than ${LIMITS.maxImageBytes} bytes`);
    return null;
  }
  const bytes = Buffer.from(b64, 'base64');
  let mime: ImageData['mime'] | null = null;
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes.toString('ascii', 1, 4) === 'PNG') mime = 'image/png';
  else if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) mime = 'image/jpeg';
  else if (bytes.length > 6 && bytes.toString('ascii', 0, 3) === 'GIF') mime = 'image/gif';
  else if (bytes.length > 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') mime = 'image/webp';
  if (!mime) {
    rep.add('warn', 'SVG_IMAGE_SKIPPED', `${where}: the embedded bytes are not PNG, JPEG, GIF or WebP`);
    return null;
  }
  const size = imageSize(bytes, mime);
  if (!size || !(size[0] > 0) || !(size[1] > 0)) {
    rep.add('warn', 'SVG_IMAGE_SKIPPED', `${where}: the image header has no readable pixel size`);
    return null;
  }
  const ext = mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/gif' ? 'gif' : 'webp';
  return { bytes, sha256: createHash('sha256').update(bytes).digest('hex'), mime, ext, width: size[0], height: size[1] };
}

/** Where an `<image>` element puts its pixels: image px to the element's user space (x, y, width, height, preserveAspectRatio). */
export function imagePlacement(el: Element, img: ImageData): { m: Mat2x3; slice: boolean; box: [number, number, number, number] } {
  const num = (name: string, def: number): number => {
    const l = parseLength(attr(el, name));
    return l && l.unit === 'px' ? l.value : def;
  };
  const x = num('x', 0), y = num('y', 0);
  const w = num('width', img.width), h = num('height', img.height);
  const par = attr(el, 'preserveAspectRatio');
  const m = mul(translate(x, y), viewBoxMatrix([0, 0, img.width, img.height], w, h, par));
  return { m, slice: /slice/.test(par ?? ''), box: [x, y, w, h] };
}

export interface PatternImage {
  image: ImageData;
  imageEl: Element;
  // image px to the pattern's content space, then the content space to user space given the element's bbox
  toUser(bbox: { x: number; y: number; w: number; h: number }): Mat2x3;
  tiled: boolean;
}

/** Figma's image pattern: a pattern whose single content child is a `<use>` of an `<image>` (or an `<image>`). */
export function resolvePatternImage(p: ParsedSvg, el: Element, rep: Reporter): PatternImage | null {
  if (tagOf(el) !== 'pattern') return null;
  const list = chain(p, el, new Set(['pattern']));
  let kids: Element[] = [];
  for (const pat of list) {
    kids = childElements(pat);
    if (kids.length) break;
  }
  if (kids.length !== 1) return null;
  const kid = kids[0] as Element;
  let imageEl: Element | null = null;
  let useM: Mat2x3 = IDENTITY;
  if (tagOf(kid) === 'image') imageEl = kid;
  else if (tagOf(kid) === 'use') {
    const target = resolveRef(p, hrefOf(kid));
    if (target && tagOf(target) === 'image') {
      imageEl = target;
      const tx = parseLength(attr(kid, 'x'))?.value ?? 0, ty = parseLength(attr(kid, 'y'))?.value ?? 0;
      useM = mul(parseTransform(attr(kid, 'transform')) ?? IDENTITY, translate(tx, ty));
    }
  }
  if (!imageEl) return null;
  const id = attr(el, 'id') ?? '';
  const image = decodeImage(hrefOf(imageEl), `pattern #${id}`, rep);
  if (!image) return null;
  const place = imagePlacement(imageEl, image).m;
  const contentObb = firstAttr(list, 'patternContentUnits') === 'objectBoundingBox';
  const unitsUser = firstAttr(list, 'patternUnits') === 'userSpaceOnUse';
  const patT = parseTransform(firstAttr(list, 'patternTransform')) ?? IDENTITY;
  const vb = firstAttr(list, 'viewBox');
  const pw = parseLength(firstAttr(list, 'width'))?.value ?? 0, ph = parseLength(firstAttr(list, 'height'))?.value ?? 0;
  const px = parseLength(firstAttr(list, 'x'))?.value ?? 0, py = parseLength(firstAttr(list, 'y'))?.value ?? 0;
  const tiled = !(unitsUser ? false : Math.abs(pw - 1) < 1e-9 && Math.abs(ph - 1) < 1e-9 && Math.abs(px) < 1e-9 && Math.abs(py) < 1e-9);
  return {
    image,
    imageEl,
    tiled,
    toUser(bbox) {
      // the tile's origin in user space
      const tileX = unitsUser ? px : bbox.x + px * bbox.w;
      const tileY = unitsUser ? py : bbox.y + py * bbox.h;
      let content: Mat2x3;
      if (vb) {
        const nums = vb.split(/[\s,]+/).map(Number);
        const tw = unitsUser ? pw : pw * bbox.w, th = unitsUser ? ph : ph * bbox.h;
        content = nums.length === 4 && nums.every(Number.isFinite) && (nums[2] as number) > 0 && (nums[3] as number) > 0 ? viewBoxMatrix(nums as [number, number, number, number], tw, th, firstAttr(list, 'preserveAspectRatio')) : IDENTITY;
        return mul(patT, translate(tileX, tileY), content, useM, place);
      }
      content = contentObb ? mul(translate(bbox.x, bbox.y), scaleMat(bbox.w, bbox.h)) : translate(tileX, tileY);
      return mul(patT, content, useM, place);
    },
  };
}

