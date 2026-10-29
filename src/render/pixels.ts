// Pixel helpers shared by the render module: PNG decode and encode through pngjs 7.0.0 (the decoder section 12.7
// names), compositing over a background, 4-byte-aligned copies for pixelmatch, box resampling, blits and fills.
// Every buffer here is straight (unpremultiplied) 8-bit RGBA, width * height * 4 bytes, row-major.
// @ts-ignore pngjs 7.0.0 ships no type declarations and @types/pngjs is not in the lockfile; PngjsModule types the slice used
import pngjsModule from 'pngjs';

interface PngjsImage {
  width: number;
  height: number;
  data: Uint8Array;
}
interface PngjsModule {
  PNG: {
    sync: {
      read(buffer: Uint8Array, options?: { skipRescale?: boolean }): PngjsImage;
      write(png: PngjsImage, options?: { colorType?: number; inputHasAlpha?: boolean; deflateLevel?: number }): Uint8Array;
    };
  };
}

const PNG = (pngjsModule as PngjsModule).PNG;

export type Rgb = [number, number, number];

export interface Bitmap {
  width: number;
  height: number;
  /** Straight RGBA, width * height * 4 bytes, in a buffer of its own (byteOffset 0, so 4-byte aligned). */
  data: Uint8Array;
}

/** The eight-byte PNG signature check. */
export function isPngBytes(bytes: Uint8Array): boolean {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 8) return false;
  for (let i = 0; i < 8; i++) if (bytes[i] !== sig[i]) return false;
  return true;
}

/**
 * Decodes a PNG to 8-bit straight RGBA. pngjs never applies iCCP or gAMA, so the samples come back exactly as
 * stored, which is what "strip ICC" in sections 3.1 and 12.7 asks for: no color management on either side.
 * 16-bit images are rescaled to 8 bits by pngjs. The result owns a fresh, aligned buffer.
 */
export function decodePng(bytes: Uint8Array): Bitmap {
  const img = PNG.sync.read(bytes instanceof Buffer ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength));
  return { width: img.width, height: img.height, data: alignedCopy(img.data) };
}

/** Encodes straight RGBA as a color type 6, 8-bit PNG. */
export function encodePng(bmp: Bitmap): Uint8Array {
  const data = Buffer.from(bmp.data.buffer, bmp.data.byteOffset, bmp.data.byteLength);
  const out = PNG.sync.write({ width: bmp.width, height: bmp.height, data }, { colorType: 6, inputHasAlpha: true });
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/**
 * A copy in a new ArrayBuffer. pixelmatch 8 builds Uint32Array views over its inputs, and a view over a Buffer
 * sliced from Node's pool (byteOffset not a multiple of 4) throws, so every buffer handed to it goes through here.
 */
export function alignedCopy(src: Uint8Array): Uint8Array {
  const out = new Uint8Array(new ArrayBuffer(src.byteLength));
  out.set(src);
  return out;
}

export function blank(width: number, height: number, rgba: [number, number, number, number] = [0, 0, 0, 0]): Bitmap {
  const data = new Uint8Array(new ArrayBuffer(width * height * 4));
  if (rgba[0] || rgba[1] || rgba[2] || rgba[3]) {
    for (let i = 0; i < data.length; i += 4) {
      data[i] = rgba[0];
      data[i + 1] = rgba[1];
      data[i + 2] = rgba[2];
      data[i + 3] = rgba[3];
    }
  }
  return { width, height, data };
}

/** Composites straight RGBA over an opaque background color, returning an opaque copy. */
/**
 * Reverses a composite over a solid colour: a writer that stores S = C x a + bg x (1 - a) with alpha a (AE's
 * saveFrameToPng matted against the comp background) gets its straight colour back, C = (S - bg x (1 - a)) / a.
 * Fully transparent pixels become black, as a straight-alpha writer stores them.
 */
export function unmatte(bmp: Bitmap, bg: Rgb): Bitmap {
  const out = blank(bmp.width, bmp.height);
  const s = bmp.data;
  const d = out.data;
  for (let i = 0; i < s.length; i += 4) {
    const a = s[i + 3] as number;
    d[i + 3] = a;
    if (a === 255) {
      d[i] = s[i] as number;
      d[i + 1] = s[i + 1] as number;
      d[i + 2] = s[i + 2] as number;
    } else if (a > 0) {
      const f = a / 255;
      for (let k = 0; k < 3; k++) d[i + k] = Math.max(0, Math.min(255, Math.round(((s[i + k] as number) - (bg[k] as number) * (1 - f)) / f)));
    }
  }
  return out;
}

export function compositeOver(bmp: Bitmap, bg: Rgb): Bitmap {
  const out = blank(bmp.width, bmp.height);
  const s = bmp.data;
  const d = out.data;
  for (let i = 0; i < s.length; i += 4) {
    const a = s[i + 3] as number;
    if (a === 255) {
      d[i] = s[i] as number;
      d[i + 1] = s[i + 1] as number;
      d[i + 2] = s[i + 2] as number;
    } else {
      const f = a / 255;
      d[i] = Math.round((s[i] as number) * f + bg[0] * (1 - f));
      d[i + 1] = Math.round((s[i + 1] as number) * f + bg[1] * (1 - f));
      d[i + 2] = Math.round((s[i + 2] as number) * f + bg[2] * (1 - f));
    }
    d[i + 3] = 255;
  }
  return out;
}

/**
 * Area-average (box filter) resampling to an arbitrary size, alpha-weighted so transparent pixels do not darken
 * edges. Used for contact-sheet tiles, the GIF, and the opt-in --resample of compare.
 */
export function boxResample(src: Bitmap, width: number, height: number): Bitmap {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  if (w === src.width && h === src.height) return { width: w, height: h, data: alignedCopy(src.data) };
  const out = blank(w, h);
  const sx = src.width / w;
  const sy = src.height / h;
  const s = src.data;
  for (let y = 0; y < h; y++) {
    const y0 = y * sy;
    const y1 = y0 + sy;
    for (let x = 0; x < w; x++) {
      const x0 = x * sx;
      const x1 = x0 + sx;
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let area = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1) && yy < src.height; yy++) {
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        if (wy <= 0) continue;
        for (let xx = Math.floor(x0); xx < Math.ceil(x1) && xx < src.width; xx++) {
          const wx = Math.min(x1, xx + 1) - Math.max(x0, xx);
          if (wx <= 0) continue;
          const wgt = wx * wy;
          const i = (yy * src.width + xx) * 4;
          const pa = ((s[i + 3] as number) / 255) * wgt;
          r += (s[i] as number) * pa;
          g += (s[i + 1] as number) * pa;
          b += (s[i + 2] as number) * pa;
          a += pa;
          area += wgt;
        }
      }
      const o = (y * w + x) * 4;
      if (a > 0) {
        out.data[o] = Math.round(r / a);
        out.data[o + 1] = Math.round(g / a);
        out.data[o + 2] = Math.round(b / a);
      }
      out.data[o + 3] = area > 0 ? Math.round((a / area) * 255) : 0;
    }
  }
  return out;
}

/** Copies src into dst at (x, y), clipped to dst; source-over when blend is true, a plain copy otherwise. */
export function blit(dst: Bitmap, src: Bitmap, x: number, y: number, blend = false): void {
  const x0 = Math.max(0, x);
  const y0 = Math.max(0, y);
  const x1 = Math.min(dst.width, x + src.width);
  const y1 = Math.min(dst.height, y + src.height);
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const si = ((yy - y) * src.width + (xx - x)) * 4;
      const di = (yy * dst.width + xx) * 4;
      const sa = src.data[si + 3] as number;
      if (!blend || sa === 255) {
        dst.data[di] = src.data[si] as number;
        dst.data[di + 1] = src.data[si + 1] as number;
        dst.data[di + 2] = src.data[si + 2] as number;
        dst.data[di + 3] = blend ? 255 : sa;
      } else if (sa > 0) {
        blendPixel(dst, di, src.data[si] as number, src.data[si + 1] as number, src.data[si + 2] as number, sa);
      }
    }
  }
}

/** Source-over of one straight-alpha color onto dst's pixel at byte offset di. */
export function blendPixel(dst: Bitmap, di: number, r: number, g: number, b: number, a: number): void {
  const d = dst.data;
  const sa = a / 255;
  const da = (d[di + 3] as number) / 255;
  const oa = sa + da * (1 - sa);
  if (oa <= 0) {
    d[di] = 0;
    d[di + 1] = 0;
    d[di + 2] = 0;
    d[di + 3] = 0;
    return;
  }
  d[di] = Math.round((r * sa + (d[di] as number) * da * (1 - sa)) / oa);
  d[di + 1] = Math.round((g * sa + (d[di + 1] as number) * da * (1 - sa)) / oa);
  d[di + 2] = Math.round((b * sa + (d[di + 2] as number) * da * (1 - sa)) / oa);
  d[di + 3] = Math.round(oa * 255);
}

/** Fills a rectangle (clipped) with a straight-alpha color, source-over. */
export function fillRect(dst: Bitmap, x: number, y: number, w: number, h: number, rgba: [number, number, number, number]): void {
  const x0 = Math.max(0, Math.floor(x));
  const y0 = Math.max(0, Math.floor(y));
  const x1 = Math.min(dst.width, Math.floor(x + w));
  const y1 = Math.min(dst.height, Math.floor(y + h));
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) blendPixel(dst, (yy * dst.width + xx) * 4, rgba[0], rgba[1], rgba[2], rgba[3]);
  }
}

/** Crops a rectangle out of a bitmap (clipped to it; areas outside are transparent). */
export function crop(src: Bitmap, x: number, y: number, w: number, h: number): Bitmap {
  const out = blank(Math.max(1, w), Math.max(1, h));
  blit(out, src, -x, -y);
  return out;
}

/** Parses '#rrggbb', [r, g, b] in 0..255, or [r, g, b] in 0..1 (all three at or below 1) into 0..255 integers. */
export function toRgb(c: string | number[] | undefined, fallback: Rgb): Rgb {
  if (typeof c === 'string') {
    const m = /^#?([0-9a-f]{6})$/i.exec(c.trim());
    if (!m) return fallback;
    const n = parseInt(m[1] as string, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  if (Array.isArray(c) && c.length >= 3) {
    const [r, g, b] = c as [number, number, number];
    const unit = r <= 1 && g <= 1 && b <= 1;
    const k = unit ? 255 : 1;
    return [clamp255(r * k), clamp255(g * k), clamp255(b * k)];
  }
  return fallback;
}

export function clamp255(v: number): number {
  return Math.max(0, Math.min(255, Math.round(v)));
}
