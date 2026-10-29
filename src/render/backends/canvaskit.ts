// The canvaskit backend (section 8, default): Skottie from the vendored canvaskit-wasm through
// MakeManagedAnimation(json, assets), drawn into a raster-direct surface (MakeSurface returns null in Node,
// docs/research/canvaskit-node-notes.md). Font bytes go into the asset map under each face's exact fName, which
// Skottie's resource provider looks up first; CanvasKit also feeds every asset to its font manager, so any
// supplied face doubles as the fallback for a name it cannot match. Images arrive under their exact `p` name;
// e: 1 data URLs also decode on CanvasKit 0.42.0 (measured 2026-10-28 on the minimal fixture, the R1 question).
import { createRasterSurface, loadCanvasKit, renderAnimationFrame } from '../../canvaskit/index.ts';
import { RenderError } from '../errors.ts';
import { missingAssets } from '../assets.ts';
import { planFonts } from '../lottie-scan.ts';
import type { LottieDoc, RenderedFrame, RenderFont, ReportItem } from '../types.ts';

export const CANVASKIT_ENGINE = 'skottie (canvaskit-wasm 0.42.0, vendored)';

export interface BackendRun {
  engine: string;
  width: number;
  height: number;
  frames: AsyncGenerator<RenderedFrame>;
}

export function outputSize(doc: LottieDoc, scale: number): { width: number; height: number } {
  return { width: Math.max(1, Math.round(doc.w * scale)), height: Math.max(1, Math.round(doc.h * scale)) };
}

export function checkFrames(frames: number[]): void {
  for (const f of frames) {
    if (typeof f !== 'number' || !Number.isFinite(f)) throw new RenderError('RENDER_FRAME_INVALID', `frame ${String(f)} is not a finite number`);
  }
}

/** The asset map CanvasKit receives: the caller's map plus each face's bytes under its fName. */
export function canvasKitAssets(doc: LottieDoc, fonts: RenderFont[], assets: Record<string, Uint8Array>, report: ReportItem[]): Record<string, Uint8Array> {
  const plan = planFonts(doc, fonts);
  report.push(...plan.report, ...missingAssets(doc, assets));
  const map: Record<string, Uint8Array> = { ...assets };
  for (const res of plan.faces) if (res.font && !map[res.face.fName]) map[res.face.fName] = res.font.bytes;
  // A face-less fallback still reaches the font manager so unmatched names resolve to it.
  if (plan.fallback && !Object.values(map).includes(plan.fallback.bytes)) map[`aeb-fallback:${plan.fallback.id}`] = plan.fallback.bytes;
  return map;
}

export async function startCanvasKit(doc: LottieDoc, opts: { frames: number[]; scale: number; fonts: RenderFont[]; assets: Record<string, Uint8Array> }, report: ReportItem[]): Promise<BackendRun> {
  checkFrames(opts.frames);
  const ck = await loadCanvasKit();
  const map = canvasKitAssets(doc, opts.fonts, opts.assets, report);
  const anim = ck.MakeManagedAnimation(JSON.stringify(doc), map);
  if (!anim) throw new RenderError('RENDER_LOTTIE_INVALID', 'CanvasKit could not build an animation from the Lottie JSON (MakeManagedAnimation returned null)');
  const { width, height } = outputSize(doc, opts.scale);
  async function* frames(): AsyncGenerator<RenderedFrame> {
    const surface = createRasterSurface(ck, width, height);
    try {
      for (const frame of opts.frames) {
        renderAnimationFrame(ck, surface, anim as NonNullable<typeof anim>, frame);
        yield { frame, png: surface.toPng() };
      }
    } finally {
      surface.dispose();
      (anim as NonNullable<typeof anim>).delete();
    }
  }
  return { engine: CANVASKIT_ENGINE, width, height, frames: frames() };
}
