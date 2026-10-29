// motion.gif (section 8): 10 fps, at most 512 px on the longest side, through gifenc 1.0.3. Frames are composited
// over an opaque background (no GIF transparency, so anti-aliased edges stay clean), box-filtered down, and
// quantized to one global 256-color palette (flat vector art suits a shared palette; per-frame palettes flicker).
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

/** Encodes PNG frames (or already-decoded bitmaps) as an animated GIF. */
export function gif(frames: (Uint8Array | { png: Uint8Array })[], opts: GifOptions = {}): Uint8Array {
  if (frames.length === 0) throw new Error('gif() needs at least one frame');
  const fps = opts.fps && opts.fps > 0 ? opts.fps : 10;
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
    const frameOpts: { palette?: number[][]; delay: number; repeat?: number } = { delay };
    if (i === 0) {
      frameOpts.palette = palette;
      frameOpts.repeat = opts.repeat ?? 0;
    }
    enc.writeFrame(index, w, h, frameOpts);
  });
  enc.finish();
  return enc.bytes();
}
