// The canvaskit backend (section 8, default): Skottie from the vendored canvaskit-wasm through
// MakeManagedAnimation(json, assets), drawn into a raster-direct surface (MakeSurface returns null in Node,
// docs/research/canvaskit-node-notes.md). Font bytes go into the asset map under each face's exact fName, which
// Skottie's resource provider looks up first; CanvasKit also feeds every asset to its font manager, so any
// supplied face doubles as the fallback for a name it cannot match. Images arrive under their exact `p` name;
// e: 1 data URLs also decode on CanvasKit 0.42.0 (measured 2026-10-28 on the minimal fixture, the R1 question).
//
// Skottie in CanvasKit 0.42 ignores a text document's `tr`, which @napi-rs/canvas and lottie-web honour (measured
// 2026-10-31 on tr 100, -50, 250 and 500). A full-range tracking animator of tr / 1000 x size px lays out identically to `tr`
// on those two at left, centre and right justification, point and box text (measured the same day), so canvasKitDocument
// writes one. Only the line breaks of box text stay untracked (docs/fidelity.json row text-doc-tracking).
import { createRasterSurface, loadCanvasKit, renderAnimationFrame } from '../../canvaskit/index.ts';
import { RenderError } from '../errors.ts';
import { missingAssets } from '../assets.ts';
import { planFonts } from '../lottie-scan.ts';
import type { LottieDoc, LottieLayer, RenderedFrame, RenderFont, ReportItem } from '../types.ts';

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

type Rec = Record<string, unknown>;
const staticProp = (k: unknown): Rec => ({ a: 0, k });

/** The tracking of a text layer's documents in px: null when no document tracks. */
function documentTracking(layer: LottieLayer): { t: number; px: number }[] | null {
  const d = layer.t?.d as { k?: { s?: Rec; t?: number }[] } | undefined;
  const keys = (d?.k ?? []).map((k) => {
    const s = k.s ?? {};
    const tr = typeof s['tr'] === 'number' ? s['tr'] : 0;
    return { t: k.t ?? 0, px: (tr / 1000) * (typeof s['s'] === 'number' ? s['s'] : 0) };
  });
  return keys.some((k) => k.px !== 0) ? keys : null;
}

function trackingAnimator(keys: { t: number; px: number }[]): Rec {
  const prop = keys.length === 1
    ? staticProp((keys[0] as { px: number }).px)
    : { a: 1, k: keys.map((k, i) => (i < keys.length - 1 ? { t: k.t, s: [k.px], h: 1 } : { t: k.t, s: [k.px] })) };
  const s = { t: 0, xe: staticProp(0), ne: staticProp(0), a: staticProp(100), b: 1, rn: 0, sh: 1, r: 1, sm: staticProp(100), s: staticProp(0), e: staticProp(100), o: staticProp(0) };
  return { nm: 'aeb document tracking', s, a: { t: prop } };
}

/** The document CanvasKit receives: `doc` itself, or a copy whose document tracking is a tracking animator. */
export function canvasKitDocument(doc: LottieDoc): LottieDoc {
  const lists = [doc.layers, ...(doc.assets ?? []).map((a) => a.layers ?? [])];
  if (!lists.some((list) => list.some((l) => l.ty === 5 && documentTracking(l) !== null))) return doc;
  const out = structuredClone(doc);
  for (const list of [out.layers, ...(out.assets ?? []).map((a) => a.layers ?? [])]) {
    for (const l of list) {
      if (l.ty !== 5 || !l.t) continue;
      const keys = documentTracking(l);
      if (!keys) continue;
      for (const k of (l.t.d as { k: { s: Rec }[] }).k) k.s['tr'] = 0;
      l.t.a = [...(l.t.a ?? []), trackingAnimator(keys)];
    }
  }
  return out;
}

export async function startCanvasKit(doc: LottieDoc, opts: { frames: number[]; scale: number; fonts: RenderFont[]; assets: Record<string, Uint8Array> }, report: ReportItem[]): Promise<BackendRun> {
  checkFrames(opts.frames);
  const ck = await loadCanvasKit();
  const map = canvasKitAssets(doc, opts.fonts, opts.assets, report);
  const anim = ck.MakeManagedAnimation(JSON.stringify(canvasKitDocument(doc)), map);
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
