// Raster-direct surfaces for Node. CanvasKit.MakeSurface returns null without a DOM canvas, so frames are
// drawn into a WASM-heap RGBA buffer through MakeRasterDirectSurface (the verified recipe in
// docs/research/canvaskit-node-notes.md); the buffer doubles as the raw pixel source for diffs.
import type { CanvasKit, ManagedAnimation, SkCanvas, SkSurface } from './types.ts';

export interface RasterSurface {
  readonly width: number;
  readonly height: number;
  readonly surface: SkSurface;
  readonly canvas: SkCanvas;
  /** Clears to transparent. */
  clear(): void;
  /** A copy of the current RGBA (unpremultiplied, sRGB) bytes, width * height * 4. */
  pixels(): Uint8Array;
  /** The live view into the WASM heap; valid until dispose() and overwritten by every draw. */
  pixelsView(): Uint8Array;
  /** The current contents encoded as PNG. */
  toPng(): Uint8Array;
  /** Frees the surface and the pixel buffer. Safe to call twice. */
  dispose(): void;
}

export function createRasterSurface(ck: CanvasKit, width: number, height: number): RasterSurface {
  const w = Math.max(1, Math.ceil(width));
  const h = Math.max(1, Math.ceil(height));
  const info = { width: w, height: h, colorType: ck.ColorType.RGBA_8888, alphaType: ck.AlphaType.Unpremul, colorSpace: ck.ColorSpace.SRGB };
  const pixels = ck.Malloc(Uint8Array, w * h * 4);
  const surface = ck.MakeRasterDirectSurface(info, pixels, w * 4);
  if (!surface) {
    ck.Free(pixels);
    throw new Error(`CanvasKit.MakeRasterDirectSurface returned null for ${w}x${h}`);
  }
  const canvas = surface.getCanvas();
  let disposed = false;
  return {
    width: w,
    height: h,
    surface,
    canvas,
    clear() {
      canvas.clear(ck.TRANSPARENT);
    },
    pixels() {
      surface.flush();
      return Uint8Array.from(pixels.toTypedArray());
    },
    pixelsView() {
      surface.flush();
      return pixels.toTypedArray();
    },
    toPng() {
      surface.flush();
      const img = surface.makeImageSnapshot();
      try {
        const bytes = img.encodeToBytes(ck.ImageFormat.PNG, 100);
        if (!bytes) throw new Error('CanvasKit could not encode the surface as PNG');
        return bytes;
      } finally {
        img.delete();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      surface.delete();
      ck.Free(pixels);
    },
  };
}

/** The animation's declared size rounded up to whole pixels. */
export function animationSize(anim: ManagedAnimation): { width: number; height: number } {
  const s = anim.size();
  return { width: Math.ceil(s[0] ?? 0), height: Math.ceil(s[1] ?? 0) };
}

/**
 * Draws one frame of a Skottie animation into the surface, scaled to fill it: clear, seekFrame, render into
 * the full surface rect, flush. The caller then reads toPng() or pixels().
 */
export function renderAnimationFrame(ck: CanvasKit, target: RasterSurface, anim: ManagedAnimation, frame: number): void {
  target.clear();
  anim.seekFrame(frame);
  anim.render(target.canvas, ck.LTRBRect(0, 0, target.width, target.height));
  target.surface.flush();
}
