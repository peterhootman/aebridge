// PNG decoder for evidence frames and preview renders. Ported from the probe suite's png.mjs
// (probes/ae-26.5-macos/png.mjs), the decoder that sampled every pixel value quoted in REPORT.md.
// Scope: 8 and 16 bit samples, color types 0 (gray), 2 (RGB), 4 (gray + alpha), 6 (RGBA) and 3
// (8-bit palette, expanded to RGBA), filters 0 to 4, non-interlaced, zlib through node:zlib. Anything else
// throws a PngError with a code so verify can report it instead of guessing.
import { inflateSync } from 'node:zlib';

export const PNG_SIGNATURE: Uint8Array = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export type PngErrorCode = 'PNG_NOT_PNG' | 'PNG_UNSUPPORTED' | 'PNG_TRUNCATED' | 'PNG_CORRUPT';

export class PngError extends Error {
  code: PngErrorCode;
  constructor(code: PngErrorCode, message: string) {
    super(message);
    this.name = 'PngError';
    this.code = code;
  }
}

export interface DecodedPng {
  width: number;
  height: number;
  /** Sample depth as stored. Palette images report 8. */
  depth: 8 | 16;
  /** The IHDR color type. Palette images (3) are expanded to RGBA, so channels is 4 for them. */
  colorType: 0 | 2 | 3 | 4 | 6;
  channels: 1 | 2 | 3 | 4;
  /** Unfiltered samples, row-major, channel-interleaved, big-endian for 16 bit. */
  data: Buffer;
  /** Raw sample values at native depth for one pixel, channels in PNG order. */
  px(x: number, y: number): number[];
  /** The same pixel scaled to 0..255 (16-bit samples divided by 257 and rounded). */
  px8(x: number, y: number): number[];
  /** The whole image as 8-bit RGBA, width * height * 4 bytes, the layout pixelmatch and odiff consume. */
  rgba8(): Uint8Array;
}

/** True when the bytes start with the eight-byte PNG signature. */
export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_SIGNATURE.length) return false;
  for (let i = 0; i < PNG_SIGNATURE.length; i++) if (bytes[i] !== PNG_SIGNATURE[i]) return false;
  return true;
}

const CHANNELS_BY_COLOR_TYPE: Record<number, 1 | 2 | 3 | 4 | undefined> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}

export function decodePng(bytes: Uint8Array): DecodedPng {
  const buf = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (!isPng(buf)) throw new PngError('PNG_NOT_PNG', 'not a PNG: signature mismatch');

  let width = 0;
  let height = 0;
  let depth = 0;
  let colorType = 0;
  let interlace = 0;
  let sawIhdr = false;
  let sawIend = false;
  let palette: Buffer | null = null;
  let paletteAlpha: Buffer | null = null;
  const idat: Buffer[] = [];

  let off = 8;
  while (off + 8 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('latin1', off + 4, off + 8);
    const dataStart = off + 8;
    const dataEnd = dataStart + len;
    if (dataEnd > buf.length) throw new PngError('PNG_TRUNCATED', `chunk ${type} runs past the end of the file`);
    const data = buf.subarray(dataStart, dataEnd);
    if (type === 'IHDR') {
      if (len < 13) throw new PngError('PNG_CORRUPT', 'IHDR shorter than 13 bytes');
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      depth = data[8] ?? 0;
      colorType = data[9] ?? 0;
      interlace = data[12] ?? 0;
      sawIhdr = true;
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      paletteAlpha = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      sawIend = true;
      break;
    }
    off = dataEnd + 4; // skip the CRC; the probe decoder never verified it either
  }
  if (!sawIhdr) throw new PngError('PNG_CORRUPT', 'no IHDR chunk');
  if (!sawIend) throw new PngError('PNG_TRUNCATED', 'no IEND chunk');
  if (width === 0 || height === 0) throw new PngError('PNG_CORRUPT', `zero-sized image ${width}x${height}`);

  const channels = CHANNELS_BY_COLOR_TYPE[colorType];
  if (channels === undefined) throw new PngError('PNG_UNSUPPORTED', `color type ${colorType}`);
  if (interlace !== 0) throw new PngError('PNG_UNSUPPORTED', 'interlaced PNG (Adam7)');
  if (colorType === 3) {
    if (depth !== 8) throw new PngError('PNG_UNSUPPORTED', `palette PNG at ${depth} bits per index (only 8 supported)`);
    if (!palette) throw new PngError('PNG_CORRUPT', 'palette PNG without a PLTE chunk');
  } else if (depth !== 8 && depth !== 16) {
    throw new PngError('PNG_UNSUPPORTED', `sample depth ${depth} (only 8 and 16 supported)`);
  }

  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat));
  } catch (err) {
    throw new PngError('PNG_CORRUPT', `zlib inflate failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  const bytesPerSample = depth === 16 ? 2 : 1;
  const bpp = channels * bytesPerSample; // the filter's "previous pixel" distance in bytes
  const stride = width * bpp;
  if (raw.length < height * (stride + 1)) {
    throw new PngError('PNG_TRUNCATED', `image data holds ${raw.length} bytes, ${height * (stride + 1)} expected`);
  }

  const out = Buffer.alloc(height * stride);
  let p = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[p++] ?? 0;
    if (filter > 4) throw new PngError('PNG_CORRUPT', `row ${y} uses filter type ${filter}`);
    const row = y * stride;
    const prev = row - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? (out[row + x - bpp] ?? 0) : 0;
      const b = y > 0 ? (out[prev + x] ?? 0) : 0;
      const c = y > 0 && x >= bpp ? (out[prev + x - bpp] ?? 0) : 0;
      let v = raw[p++] ?? 0;
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) v += paeth(a, b, c);
      out[row + x] = v & 255;
    }
  }

  if (colorType === 3) return expandPalette(width, height, out, palette as Buffer, paletteAlpha);
  return finish(width, height, depth as 8 | 16, colorType as 0 | 2 | 4 | 6, channels, out);
}

function expandPalette(width: number, height: number, indices: Buffer, plte: Buffer, trns: Buffer | null): DecodedPng {
  const entries = Math.floor(plte.length / 3);
  const out = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    const idx = indices[i] ?? 0;
    if (idx >= entries) throw new PngError('PNG_CORRUPT', `palette index ${idx} outside a ${entries}-entry PLTE`);
    out[i * 4] = plte[idx * 3] ?? 0;
    out[i * 4 + 1] = plte[idx * 3 + 1] ?? 0;
    out[i * 4 + 2] = plte[idx * 3 + 2] ?? 0;
    out[i * 4 + 3] = trns && idx < trns.length ? (trns[idx] ?? 255) : 255;
  }
  return finish(width, height, 8, 3, 4, out);
}

function finish(width: number, height: number, depth: 8 | 16, colorType: 0 | 2 | 3 | 4 | 6, channels: 1 | 2 | 3 | 4, data: Buffer): DecodedPng {
  const bytesPerSample = depth === 16 ? 2 : 1;
  const px = (x: number, y: number): number[] => {
    if (x < 0 || y < 0 || x >= width || y >= height) throw new RangeError(`pixel (${x}, ${y}) outside ${width}x${height}`);
    const i = (y * width + x) * channels * bytesPerSample;
    const o: number[] = [];
    for (let k = 0; k < channels; k++) o.push(bytesPerSample === 1 ? (data[i + k] ?? 0) : data.readUInt16BE(i + k * 2));
    return o;
  };
  const px8 = (x: number, y: number): number[] => px(x, y).map((v) => (bytesPerSample === 1 ? v : Math.round(v / 257)));
  const rgba8 = (): Uint8Array => {
    const out = new Uint8Array(width * height * 4);
    const n = width * height;
    for (let i = 0; i < n; i++) {
      const base = i * channels * bytesPerSample;
      const sample = (k: number): number => {
        const v = bytesPerSample === 1 ? (data[base + k] ?? 0) : data.readUInt16BE(base + k * 2);
        return bytesPerSample === 1 ? v : Math.round(v / 257);
      };
      let r: number;
      let g: number;
      let b: number;
      let a: number;
      if (channels === 1) { r = g = b = sample(0); a = 255; }
      else if (channels === 2) { r = g = b = sample(0); a = sample(1); }
      else if (channels === 3) { r = sample(0); g = sample(1); b = sample(2); a = 255; }
      else { r = sample(0); g = sample(1); b = sample(2); a = sample(3); }
      out[i * 4] = r; out[i * 4 + 1] = g; out[i * 4 + 2] = b; out[i * 4 + 3] = a;
    }
    return out;
  };
  return { width, height, depth, colorType, channels, data, px, px8, rgba8 };
}
