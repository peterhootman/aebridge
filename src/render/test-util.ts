// Test helpers for the render and raster tests: fixture loading, a font finder, pixel probes and a minimal GIF
// decoder (LZW, global or local palettes, no interlace) so gif() output can be checked without a dependency.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { decodePng, type Bitmap } from './pixels.ts';
import type { RenderFont } from './types.ts';

export const REPO = path.resolve(import.meta.dirname, '..', '..');
export const MINIMAL = path.join(REPO, 'test', 'fixtures', 'lottie', 'minimal.json');

export function minimalJson(): string {
  return readFileSync(MINIMAL, 'utf8');
}

/** The first font file found on this machine (or in fonts/vendor), as a RenderFont serving `id`; null when none. */
export function anyFont(id: string): RenderFont | null {
  const candidates = [
    '/System/Library/Fonts/Supplemental/Georgia.ttf',
    '/System/Library/Fonts/Supplemental/Arial.ttf',
    '/Library/Fonts/Arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
    '/usr/share/fonts/dejavu/DejaVuSans.ttf',
    'C:\\Windows\\Fonts\\arial.ttf',
  ];
  for (const c of candidates) {
    if (existsSync(c)) return { id, family: path.basename(c, path.extname(c)), style: 'Regular', bytes: new Uint8Array(readFileSync(c)) };
  }
  return null;
}

export function px(bmp: Bitmap, x: number, y: number): [number, number, number, number] {
  const i = (y * bmp.width + x) * 4;
  return [bmp.data[i] as number, bmp.data[i + 1] as number, bmp.data[i + 2] as number, bmp.data[i + 3] as number];
}

export function near(a: number[], b: number[], tol = 3): boolean {
  return a.length === b.length && a.every((v, i) => Math.abs(v - (b[i] as number)) <= tol);
}

export function pngPx(png: Uint8Array, x: number, y: number): [number, number, number, number] {
  return px(decodePng(png), x, y);
}

/** Counts pixels with alpha above zero inside a rect. */
export function inkIn(bmp: Bitmap, x0: number, y0: number, x1: number, y1: number): number {
  let n = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if ((bmp.data[(y * bmp.width + x) * 4 + 3] as number) > 0) n++;
  return n;
}

/** Hue in degrees 0..360 of an 8-bit RGB triple (NaN for gray). */
export function hue(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d === 0) return NaN;
  let h: number;
  if (max === r) h = ((g - b) / d) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  return h < 0 ? h + 360 : h;
}

export interface GifFrame {
  width: number;
  height: number;
  delayMs: number;
  rgba: Uint8Array;
}

export interface DecodedGif {
  width: number;
  height: number;
  loop: number | null;
  frames: GifFrame[];
}

function lzwDecode(minCodeSize: number, data: Uint8Array, count: number): Uint8Array {
  const out = new Uint8Array(count);
  let outPos = 0;
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  let codeSize = minCodeSize + 1;
  let table: number[][] = [];
  const reset = (): void => {
    table = [];
    for (let i = 0; i < clear; i++) table.push([i]);
    table.push([], []);
    codeSize = minCodeSize + 1;
  };
  reset();
  let prev: number[] | null = null;
  let bitPos = 0;
  const total = data.length * 8;
  while (bitPos + codeSize <= total) {
    let code = 0;
    for (let i = 0; i < codeSize; i++, bitPos++) if ((data[bitPos >> 3] as number) & (1 << (bitPos & 7))) code |= 1 << i;
    if (code === clear) {
      reset();
      prev = null;
      continue;
    }
    if (code === eoi) break;
    let entry: number[];
    if (code < table.length) entry = table[code] as number[];
    else if (code === table.length && prev) entry = [...prev, prev[0] as number];
    else throw new Error(`bad LZW code ${code}`);
    for (const v of entry) if (outPos < count) out[outPos++] = v;
    if (prev && table.length < 4096) table.push([...prev, entry[0] as number]);
    prev = entry;
    if (table.length === 1 << codeSize && codeSize < 12) codeSize++;
  }
  return out;
}

/** Decodes a GIF89a into full-canvas RGBA frames (disposal is ignored: every gif() frame covers the canvas). */
export function decodeGif(bytes: Uint8Array): DecodedGif {
  const ascii = (o: number, n: number): string => String.fromCharCode(...Array.from(bytes.subarray(o, o + n)));
  if (!/^GIF8[79]a$/.test(ascii(0, 6))) throw new Error('not a GIF');
  const u16 = (o: number): number => (bytes[o] as number) | ((bytes[o + 1] as number) << 8);
  const width = u16(6);
  const height = u16(8);
  const packed = bytes[10] as number;
  let pos = 13;
  let global: Uint8Array | null = null;
  if (packed & 0x80) {
    const n = 2 << (packed & 7);
    global = bytes.subarray(pos, pos + n * 3);
    pos += n * 3;
  }
  const frames: GifFrame[] = [];
  let delay = 0;
  let transparent = -1;
  let loop: number | null = null;
  const subBlocks = (): Uint8Array => {
    const parts: number[] = [];
    for (;;) {
      const len = bytes[pos++] as number;
      if (!len) break;
      for (let i = 0; i < len; i++) parts.push(bytes[pos + i] as number);
      pos += len;
    }
    return Uint8Array.from(parts);
  };
  while (pos < bytes.length) {
    const tag = bytes[pos++];
    if (tag === 0x3b) break;
    if (tag === 0x21) {
      const label = bytes[pos++];
      const body = subBlocks();
      if (label === 0xf9) {
        delay = ((body[1] as number) | ((body[2] as number) << 8)) * 10;
        transparent = (body[0] as number) & 1 ? (body[3] as number) : -1;
      } else if (label === 0xff && body.length >= 14 && String.fromCharCode(...Array.from(body.subarray(0, 8))) === 'NETSCAPE') {
        loop = (body[12] as number) | ((body[13] as number) << 8);
      }
      continue;
    }
    if (tag !== 0x2c) throw new Error(`unexpected GIF block 0x${(tag ?? 0).toString(16)}`);
    const left = u16(pos);
    const top = u16(pos + 2);
    const w = u16(pos + 4);
    const h = u16(pos + 6);
    const fp = bytes[pos + 8] as number;
    pos += 9;
    let palette = global;
    if (fp & 0x80) {
      const n = 2 << (fp & 7);
      palette = bytes.subarray(pos, pos + n * 3);
      pos += n * 3;
    }
    if (fp & 0x40) throw new Error('interlaced GIF frames are not supported by this test decoder');
    const minCode = bytes[pos++] as number;
    const idx = lzwDecode(minCode, subBlocks(), w * h);
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const k = idx[y * w + x] as number;
        const o = ((top + y) * width + left + x) * 4;
        if (!palette || k === transparent) continue;
        rgba[o] = palette[k * 3] as number;
        rgba[o + 1] = palette[k * 3 + 1] as number;
        rgba[o + 2] = palette[k * 3 + 2] as number;
        rgba[o + 3] = 255;
      }
    }
    frames.push({ width, height, delayMs: delay, rgba });
  }
  return { width, height, loop, frames };
}
