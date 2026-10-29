// What the fake reads from files a script imports: the kind of a file by its extension, the pixel size and alpha
// channel of a PNG from its header, and the drawable elements of an SVG (for COMP_CROPPED_LAYERS and "Create Shapes
// from Vector Layer").
//
// Measured (p11, the SVG of probes/ae-26.5-macos/data/test.svg): ImportOptions.canImportAs is FOOTAGE true, COMP
// false, COMP_CROPPED_LAYERS true, PROJECT false; the footage item is 200 x 120 from the width and height attributes;
// the shapes AE makes from it are one flat group per drawable element in document order, each [Path, Stroke when the
// element strokes, Fill when it fills], with the <g> nesting and the ids dropped. The PNG rules are the PNG format's
// own (IHDR width and height, colour types 4 and 6 or a tRNS chunk carry alpha); how AE interprets a PNG's alpha by
// default (STRAIGHT with alpha, IGNORE without) is likely, not measured.
import { SVGPathData } from 'svg-pathdata';

export type FileKind = 'raster' | 'vector' | 'project' | 'other';

const RASTER = new Set(['png', 'jpg', 'jpeg', 'gif', 'tif', 'tiff', 'bmp', 'tga', 'exr', 'webp', 'heic']);
const VECTOR = new Set(['svg', 'ai', 'eps', 'pdf']);
const PROJECT = new Set(['aep', 'aepx', 'aet']);

/** The import family of a file, from its extension (AE's importers are picked by type the same way). */
export function fileKindOf(vpath: string): FileKind {
  const m = /\.([A-Za-z0-9]+)$/.exec(vpath);
  const ext = m ? (m[1] as string).toLowerCase() : '';
  if (RASTER.has(ext)) return 'raster';
  if (VECTOR.has(ext)) return 'vector';
  if (PROJECT.has(ext)) return 'project';
  return 'other';
}

/** The ImportAsType names AE offers for a file kind (SVG measured p11; the rest follow the importer families). */
export function importTypesFor(kind: FileKind): string[] {
  switch (kind) {
    case 'raster':
      return ['FOOTAGE'];
    case 'vector':
      return ['FOOTAGE', 'COMP_CROPPED_LAYERS'];
    case 'project':
      return ['PROJECT'];
    default:
      return ['FOOTAGE'];
  }
}

export interface PngInfo {
  width: number;
  height: number;
  bitDepth: number;
  colorType: number;
  hasAlpha: boolean;
}

const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** The IHDR facts of a PNG, or null when the bytes are not a PNG (bad signature or no IHDR first). */
export function pngInfo(buf: Buffer): PngInfo | null {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIG)) return null;
  if (buf.toString('latin1', 12, 16) !== 'IHDR') return null;
  const width = buf.readUInt32BE(16);
  const height = buf.readUInt32BE(20);
  const bitDepth = buf[24] as number;
  const colorType = buf[25] as number;
  let hasAlpha = colorType === 4 || colorType === 6;
  // a tRNS chunk gives a grey, truecolour or palette image an alpha channel
  let at = 8;
  while (!hasAlpha && at + 8 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    if (type === 'tRNS') hasAlpha = true;
    if (type === 'IDAT' || type === 'IEND') break;
    at += 12 + len;
  }
  return { width, height, bitDepth, colorType, hasAlpha };
}

/**
 * The pixel size and alpha of a JPEG, GIF or WebP from its header (src/build/features.ts imageSize reads the same
 * fields): JPEG at its first start-of-frame marker (no alpha channel), GIF from the logical screen descriptor, WebP from
 * the VP8, VP8L or VP8X chunk (alpha from the VP8X flag or the VP8L alpha hint). Null when the bytes are none of them.
 */
export function rasterInfo(buf: Buffer): { width: number; height: number; hasAlpha: boolean } | null {
  if (buf.length >= 10 && (buf.toString('latin1', 0, 6) === 'GIF87a' || buf.toString('latin1', 0, 6) === 'GIF89a')) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), hasAlpha: true };
  }
  if (buf.length >= 30 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    const kind = buf.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), hasAlpha: ((buf[20] as number) & 0x10) !== 0 };
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, hasAlpha: false };
    if (kind === 'VP8L' && buf.length >= 25) {
      const b = buf.readUInt32LE(21);
      return { width: (b & 0x3fff) + 1, height: ((b >>> 14) & 0x3fff) + 1, hasAlpha: ((b >>> 28) & 1) === 1 };
    }
    return null;
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) return null;
      const marker = buf[i + 1] as number;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC)
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), hasAlpha: false };
      i += 2 + buf.readUInt16BE(i + 2);
    }
  }
  return null;
}

/** The pixel size an SVG declares: width and height attributes, else the viewBox; null when neither is there. */
export function svgSize(text: string): [number, number] | null {
  const tag = /<svg\b[^>]*>/i.exec(text)?.[0];
  if (!tag) return null;
  const attrs = parseAttrs(tag);
  const w = parseFloat(attrs['width'] ?? '');
  const h = parseFloat(attrs['height'] ?? '');
  if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) return [Math.round(w), Math.round(h)];
  const vb = (attrs['viewBox'] ?? '').trim().split(/[\s,]+/).map(Number);
  if (vb.length === 4 && vb.every(Number.isFinite) && (vb[2] as number) > 0 && (vb[3] as number) > 0) return [Math.round(vb[2] as number), Math.round(vb[3] as number)];
  return null;
}

export type Vec2 = [number, number];

export interface SvgPath {
  closed: boolean;
  v: Vec2[];
  i: Vec2[];
  o: Vec2[];
}

export interface SvgElement {
  tag: string;
  paths: SvgPath[];
  fill: [number, number, number] | null;
  fillRule: 'nonzero' | 'evenodd';
  stroke: { color: [number, number, number]; width: number } | null;
}

export interface SvgShapes {
  elements: SvgElement[];
  /** Features the fake's reader ignores (transform, rx, gradients by url, CSS classes), for the unmodeled list. */
  ignored: string[];
}

function parseAttrs(tag: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(tag); m; m = re.exec(tag)) out[m[1] as string] = (m[2] ?? m[3] ?? '') as string;
  const style = out['style'];
  if (style) {
    for (const decl of style.split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
  }
  return out;
}

const NAMED: Record<string, [number, number, number]> = {
  black: [0, 0, 0], white: [1, 1, 1], red: [1, 0, 0], green: [0, 128 / 255, 0], lime: [0, 1, 0], blue: [0, 0, 1],
  yellow: [1, 1, 0], cyan: [0, 1, 1], magenta: [1, 0, 1], gray: [128 / 255, 128 / 255, 128 / 255], grey: [128 / 255, 128 / 255, 128 / 255],
};

/** An SVG paint as RGB 0..1; null for none; undefined for a paint the reader does not understand (url(), currentColor). */
export function parseColor(s: string): [number, number, number] | null | undefined {
  const t = s.trim().toLowerCase();
  if (t === 'none' || t === 'transparent') return null;
  let m = /^#([0-9a-f]{3})$/.exec(t);
  if (m) return [...(m[1] as string)].map((c) => parseInt(c + c, 16) / 255) as [number, number, number];
  m = /^#([0-9a-f]{6})$/.exec(t);
  if (m) return [0, 2, 4].map((k) => parseInt((m as RegExpExecArray)[1]?.slice(k, k + 2) as string, 16) / 255) as [number, number, number];
  m = /^rgb\(\s*([\d.]+%?)\s*,\s*([\d.]+%?)\s*,\s*([\d.]+%?)\s*\)$/.exec(t);
  if (m) return [m[1], m[2], m[3]].map((c) => (String(c).endsWith('%') ? parseFloat(String(c)) / 100 : parseFloat(String(c)) / 255)) as [number, number, number];
  return NAMED[t];
}

const KAPPA = 0.5522847498;

function ellipsePath(cx: number, cy: number, rx: number, ry: number): SvgPath {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    closed: true,
    v: [[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]],
    i: [[-kx, 0], [0, -ky], [kx, 0], [0, ky]],
    o: [[kx, 0], [0, ky], [-kx, 0], [0, -ky]],
  };
}

function polyPath(points: string, closed: boolean): SvgPath | null {
  const n = points.trim().split(/[\s,]+/).filter((x) => x !== '').map(Number);
  if (n.length < 4 || n.some((x) => !Number.isFinite(x))) return null;
  const v: Vec2[] = [];
  for (let k = 0; k + 1 < n.length; k += 2) v.push([n[k] as number, n[k + 1] as number]);
  return { closed, v, i: v.map(() => [0, 0] as Vec2), o: v.map(() => [0, 0] as Vec2) };
}

/** One SVG path string to subpaths, tangents relative to their vertex; a closing vertex equal to the first is folded. */
export function pathData(d: string): SvgPath[] {
  const data = new SVGPathData(d).toAbs().normalizeHVZ(false, true, true).normalizeST().qtToC().aToC();
  const out: SvgPath[] = [];
  let cur: SvgPath | null = null;
  let pen: Vec2 = [0, 0];
  let start: Vec2 = [0, 0];
  const open = (): SvgPath => {
    if (cur === null) cur = { closed: false, v: [pen], i: [[0, 0]], o: [[0, 0]] };
    return cur;
  };
  const flush = (): void => {
    if (cur !== null && cur.v.length > 0) out.push(cur);
    cur = null;
  };
  for (const c of data.commands) {
    if (c.type === SVGPathData.MOVE_TO) {
      flush();
      pen = [c.x, c.y];
      start = pen;
      open();
    } else if (c.type === SVGPathData.LINE_TO) {
      const p = open();
      pen = [c.x, c.y];
      p.v.push(pen);
      p.i.push([0, 0]);
      p.o.push([0, 0]);
    } else if (c.type === SVGPathData.CURVE_TO) {
      const p = open();
      const last = p.v.length - 1;
      const p0 = p.v[last] as Vec2;
      p.o[last] = [c.x1 - p0[0], c.y1 - p0[1]];
      pen = [c.x, c.y];
      p.v.push(pen);
      p.i.push([c.x2 - c.x, c.y2 - c.y]);
      p.o.push([0, 0]);
    } else if (c.type === SVGPathData.CLOSE_PATH) {
      const p = cur as SvgPath | null;
      if (p !== null) {
        p.closed = true;
        const n = p.v.length;
        const a = p.v[0] as Vec2;
        const b = p.v[n - 1] as Vec2;
        if (n >= 3 && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9) {
          p.i[0] = p.i[n - 1] as Vec2;
          p.v.pop();
          p.i.pop();
          p.o.pop();
        }
        flush();
      }
      pen = start;
    }
  }
  flush();
  return out;
}

const PAINT_KEYS = ['fill', 'stroke', 'stroke-width', 'fill-rule'];
const DRAWABLE = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);

/**
 * The drawable elements of an SVG in document order, flattened (groups, ids and names dropped, as AE does, measured
 * p11), with the presentation attributes inherited from enclosing <svg> and <g> elements. Transforms are ignored and
 * listed in `ignored`.
 */
export function svgShapes(text: string): SvgShapes {
  const src = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(defs|style|clipPath|mask|symbol)\b[\s\S]*?<\/\1>/gi, '');
  const elements: SvgElement[] = [];
  const ignored = new Set<string>();
  const stack: Record<string, string>[] = [{ fill: 'black', 'fill-rule': 'nonzero' }];
  const re = /<(\/?)([A-Za-z][\w:-]*)\b([^>]*?)(\/?)>/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    const closing = m[1] === '/';
    const tag = (m[2] as string).toLowerCase();
    const selfClosing = m[4] === '/';
    if (tag !== 'g' && tag !== 'svg' && !DRAWABLE.has(tag)) continue;
    if (closing) {
      if ((tag === 'g' || tag === 'svg') && stack.length > 1) stack.pop();
      continue;
    }
    const own = parseAttrs(m[0]);
    if (own['transform'] !== undefined) ignored.add('transform');
    if (own['class'] !== undefined) ignored.add('class');
    const inherited: Record<string, string> = { ...(stack[stack.length - 1] as Record<string, string>) };
    for (const k of PAINT_KEYS) if (own[k] !== undefined) inherited[k] = own[k] as string;
    if (tag === 'g' || tag === 'svg') {
      if (!selfClosing) stack.push(inherited);
      continue;
    }
    const num = (k: string): number => parseFloat(own[k] ?? '0') || 0;
    let paths: SvgPath[] = [];
    if (tag === 'path') {
      try {
        paths = pathData(own['d'] ?? '');
      } catch {
        ignored.add('unparsable path data');
      }
    } else if (tag === 'rect') {
      const x = num('x');
      const y = num('y');
      const w = num('width');
      const h = num('height');
      if (own['rx'] !== undefined || own['ry'] !== undefined) ignored.add('rect rx/ry');
      if (w > 0 && h > 0) paths = [{ closed: true, v: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] }];
    } else if (tag === 'circle') {
      const r = num('r');
      if (r > 0) paths = [ellipsePath(num('cx'), num('cy'), r, r)];
    } else if (tag === 'ellipse') {
      const rx = num('rx');
      const ry = num('ry');
      if (rx > 0 && ry > 0) paths = [ellipsePath(num('cx'), num('cy'), rx, ry)];
    } else if (tag === 'line') {
      paths = [{ closed: false, v: [[num('x1'), num('y1')], [num('x2'), num('y2')]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }];
    } else {
      const p = polyPath(own['points'] ?? '', tag === 'polygon');
      if (p) paths = [p];
    }
    if (paths.length === 0) continue;
    const fillC = parseColor(inherited['fill'] ?? 'black');
    const strokeC = inherited['stroke'] === undefined ? null : parseColor(inherited['stroke']);
    if (fillC === undefined || strokeC === undefined) ignored.add('paint server or unknown colour');
    const width = parseFloat(inherited['stroke-width'] ?? '1');
    elements.push({
      tag,
      paths,
      fill: fillC ?? null,
      fillRule: inherited['fill-rule'] === 'evenodd' ? 'evenodd' : 'nonzero',
      stroke: strokeC ? { color: strokeC, width: Number.isFinite(width) ? width : 1 } : null,
    });
  }
  return { elements, ignored: [...ignored] };
}
