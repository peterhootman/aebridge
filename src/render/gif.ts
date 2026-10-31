// motion.gif (section 8): 10 fps, at most 512 px on the longest side, through gifenc 1.0.3. Frames are composited
// over an opaque background (no GIF transparency, so anti-aliased edges stay clean), box-filtered down, and
// quantized to one global 256-color palette (flat vector art suits a shared palette; per-frame palettes flicker).
// With opts.compFps every frame is held for its real comp time: a GIF delay is whole centiseconds, so the delays are taken
// from the rounded cumulative time (the total stays right at 29.97 fps too) and a frame under the 2 cs viewers honour is
// dropped rather than slowing the motion down.
// @ts-ignore gifenc 1.0.3 ships no type declarations; GifencModule types the slice used
import gifencModule from 'gifenc';
import { boxResample, compositeOver, decodePng, toRgb, type Bitmap } from './pixels.ts';
import type { GifOptions } from './types.ts';

interface GifencEncoder {
  writeFrame(index: Uint8Array, width: number, height: number, opts: { palette?: number[][]; delay?: number; repeat?: number; first?: boolean }): void;
  finish(): void;
  bytes(): Uint8Array;
}
interface GifencModule {
  GIFEncoder(): GifencEncoder;
  quantize(rgba: Uint8Array, maxColors: number, opts?: { format?: string }): number[][];
  applyPalette(rgba: Uint8Array, palette: number[][], format?: string): Uint8Array;
}

const gifenc = gifencModule as GifencModule;

const MIN_DELAY_CS = 2;

/** Which inputs play and each one's delay in ms, from their comp times; null when they carry none or do not ascend. */
function realTime(frames: (Uint8Array | { png: Uint8Array; frame?: number })[], compFps: number | undefined): { keep: number[]; delays: number[] } | null {
  if (!compFps || compFps <= 0) return null;
  const numbers = frames.map((f) => (f instanceof Uint8Array ? undefined : f.frame));
  if (numbers.some((n) => typeof n !== 'number')) return null;
  const at = numbers as number[];
  if (at.some((n, i) => i > 0 && n <= (at[i - 1] as number))) return null;
  const cs = at.map((n) => Math.round((n * 100) / compFps));
  const keep = [0];
  for (let i = 1; i < cs.length; i++) if ((cs[i] as number) - (cs[keep[keep.length - 1] as number] as number) >= MIN_DELAY_CS) keep.push(i);
  const delays = keep.map((k, j) => {
    const next = keep[j + 1];
    if (next !== undefined) return ((cs[next] as number) - (cs[k] as number)) * 10;
    const prev = keep[j - 1];
    return prev !== undefined ? ((cs[k] as number) - (cs[prev] as number)) * 10 : Math.max(MIN_DELAY_CS, Math.round(100 / compFps)) * 10;
  });
  return { keep, delays };
}

/** Encodes PNG frames (or already-decoded bitmaps) as an animated GIF. */
export function gif(input: (Uint8Array | { png: Uint8Array; frame?: number })[], opts: GifOptions = {}): Uint8Array {
  if (input.length === 0) throw new Error('gif() needs at least one frame');
  const fps = opts.fps && opts.fps > 0 ? opts.fps : 10;
  const timed = realTime(input, opts.compFps);
  const frames = timed ? timed.keep.map((k) => input[k] as (typeof input)[number]) : input;
  const maxSize = Math.max(16, Math.round(opts.maxSize ?? 512));
  const bg = toRgb(opts.background, [255, 255, 255]);
  const bitmaps: Bitmap[] = frames.map((f) => {
    const bmp = compositeOver(decodePng(f instanceof Uint8Array ? f : f.png), bg);
    const k = Math.min(1, maxSize / Math.max(bmp.width, bmp.height));
    return k < 1 ? boxResample(bmp, Math.round(bmp.width * k), Math.round(bmp.height * k)) : bmp;
  });
  const first = bitmaps[0] as Bitmap;
  const w = first.width;
  const h = first.height;
  // One palette from a pixel sample spread over every frame (at most about 1M pixels).
  const total = bitmaps.length * w * h;
  const stride = Math.max(1, Math.floor(total / 1_000_000));
  const sample = new Uint8Array(Math.ceil(total / stride) * 4);
  let s = 0;
  let k = 0;
  for (const bmp of bitmaps) {
    for (let i = 0; i < w * h; i++, k++) {
      if (k % stride !== 0) continue;
      sample.set(bmp.data.subarray(i * 4, i * 4 + 4), s);
      s += 4;
    }
  }
  const palette = gifenc.quantize(sample.subarray(0, s), 256, { format: 'rgb565' });
  const enc = gifenc.GIFEncoder();
  const delay = Math.round(1000 / fps);
  bitmaps.forEach((bmp, i) => {
    const data = bmp.width === w && bmp.height === h ? bmp.data : boxResample(bmp, w, h).data;
    const index = gifenc.applyPalette(data, palette, 'rgb565');
    const frameOpts: { palette?: number[][]; delay: number; repeat?: number } = { delay: timed ? (timed.delays[i] as number) : delay };
    if (i === 0) {
      frameOpts.palette = palette;
      frameOpts.repeat = opts.repeat ?? 0;
    }
    enc.writeFrame(index, w, h, frameOpts);
  });
  enc.finish();
  return enc.bytes();
}
