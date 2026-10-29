// The skottie-native backend (section 8): @napi-rs/canvas's LottieAnimation, the same Skottie engine as
// CanvasKit compiled natively. Images go in as data URLs (e: 1, which this build decodes) and every fonts.list
// face gets fPath set to a data: URL of the RenderFont serving it with origin 3, the path measured to work on
// @napi-rs/canvas 1.0.13 (2026-10-28: GlobalFonts.register aliases and file fPaths under resourcePath were both
// ignored by its Skottie, which fell back to system fonts). A face with no font at all would hit the system
// font manager, so planFonts reports it.
import { RenderError } from '../errors.ts';
import { dataUrl, inlineImages, missingAssets } from '../assets.ts';
import { planFonts } from '../lottie-scan.ts';
import { requireOptional, resolveOptional } from '../optional.ts';
import { checkFrames, outputSize, type BackendRun } from './canvaskit.ts';
import type { LottieDoc, RenderedFrame, RenderFont, ReportItem } from '../types.ts';

interface NapiCanvasModule {
  createCanvas(w: number, h: number): { getContext(kind: '2d'): NapiContext; toBuffer(mime: 'image/png'): Uint8Array };
  LottieAnimation: { loadFromData(data: string, options?: { resourcePath?: string }): NapiLottie };
}
interface NapiContext {
  clearRect(x: number, y: number, w: number, h: number): void;
}
interface NapiLottie {
  readonly version: string;
  seekFrame(frame: number): void;
  render(ctx: NapiContext, dst?: { x: number; y: number; width: number; height: number }): void;
}

export function skottieNativeVersion(): string {
  const pkg = resolveOptional('@napi-rs/canvas/package.json');
  if (!pkg) return 'unknown';
  const meta = requireOptional<{ version?: string }>('@napi-rs/canvas/package.json');
  return meta?.version ?? 'unknown';
}

/** The document skottie-native receives: images inlined and every served face's fPath set to a font data URL. */
export function skottieNativeDocument(doc: LottieDoc, fonts: RenderFont[], assets: Record<string, Uint8Array>, report: ReportItem[]): LottieDoc {
  const plan = planFonts(doc, fonts);
  report.push(...plan.report, ...missingAssets(doc, assets));
  const out = inlineImages(doc, assets);
  for (const res of plan.faces) {
    if (!res.font) continue;
    const target = out.fonts?.list?.find((f) => f.fName === res.face.fName);
    if (!target) continue;
    target.fPath = dataUrl(res.font.bytes);
    target.origin = 3;
  }
  return out;
}

export async function startSkottieNative(doc: LottieDoc, opts: { frames: number[]; scale: number; fonts: RenderFont[]; assets: Record<string, Uint8Array> }, report: ReportItem[]): Promise<BackendRun> {
  checkFrames(opts.frames);
  const nc = requireOptional<NapiCanvasModule>('@napi-rs/canvas');
  if (!nc || typeof nc.LottieAnimation?.loadFromData !== 'function') {
    throw new RenderError('RENDER_BACKEND_FAILED', '@napi-rs/canvas is not installed or has no LottieAnimation', { backend: 'skottie-native' });
  }
  const prepared = skottieNativeDocument(doc, opts.fonts, opts.assets, report);
  let anim: NapiLottie;
  try {
    anim = nc.LottieAnimation.loadFromData(JSON.stringify(prepared));
  } catch (err) {
    throw new RenderError('RENDER_LOTTIE_INVALID', `@napi-rs/canvas could not load the Lottie JSON: ${err instanceof Error ? err.message : String(err)}`);
  }
  const { width, height } = outputSize(doc, opts.scale);
  async function* frames(): AsyncGenerator<RenderedFrame> {
    const canvas = nc!.createCanvas(width, height);
    const ctx = canvas.getContext('2d');
    for (const frame of opts.frames) {
      ctx.clearRect(0, 0, width, height);
      anim.seekFrame(frame);
      anim.render(ctx, { x: 0, y: 0, width, height });
      const buf = canvas.toBuffer('image/png');
      yield { frame, png: new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength) };
    }
  }
  return { engine: `skottie (@napi-rs/canvas ${skottieNativeVersion()})`, width, height, frames: frames() };
}
