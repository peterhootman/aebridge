// Shared by the test/backends tests: one RenderFn per backend for the probes of src/lottie/probes.ts, the probe context from
// the vendored Inter (in the repo, so the text probes run everywhere), and the availability check that turns an absent
// optional package into a stated skip.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { FontRef, RenderFont } from '../../src/ir/types.ts';
import { charFor, openRenderFont, type Frame, type ProbeContext, type RenderFn } from '../../src/lottie/index.ts';
import { backendAvailability, collectFrames, decodePng, openBrowser, renderFrames, type BackendName, type BrowserSession, type LottieDoc } from '../../src/render/index.ts';

export const REPO = path.resolve(import.meta.dirname, '..', '..');
export const INTER = path.join(REPO, 'fonts', 'vendor', 'inter', 'Inter-Regular.otf');
/** A hang guard, not a speed claim: a cold Chrome on a CI runner or a loaded machine can take far longer than the 5 s product default. */
export const CI_LAUNCH_MS = 300_000;

export function interFont(id: string): RenderFont {
  return { id, family: 'Inter', style: 'Regular', bytes: new Uint8Array(readFileSync(INTER)) };
}

/** chars[] for 'H', 'I' and the space under family Probe, and the face's bytes, on every machine. */
export function probeContext(): ProbeContext {
  const ref: FontRef = { id: 'p', family: 'Inter', style: 'Regular', weight: 400, italic: false, postScriptName: 'Inter-Regular' };
  const rf = interFont('p');
  const font = openRenderFont(rf, ref);
  const chars = ['H', 'I', ' '].map((c) => charFor(font, c, { fFamily: 'Probe', fStyle: 'Regular' })).filter((c) => c !== null);
  return { chars, font: { bytes: rf.bytes, family: 'Inter' } };
}

/** Why a backend cannot run here, or null when it can. Every skip in test/backends states this. */
export function unavailable(backend: BackendName): string | null {
  const avail = backendAvailability();
  if (avail[backend]) return null;
  if (backend === 'skottie-native') return 'skipped: the optional @napi-rs/canvas package is not installed here';
  if (backend === 'browser') return 'skipped: the browser backend needs puppeteer-core and a Chrome or Edge, and this machine lacks one';
  return 'skipped: the vendored CanvasKit is not built here (npm run build)';
}

function fontsOf(assets: Record<string, Uint8Array>, family: string): RenderFont[] {
  return Object.entries(assets).map(([id, bytes]) => ({ id, family, style: 'Regular', bytes }));
}

function frameOf(png: Uint8Array): Frame {
  const bmp = decodePng(png);
  return {
    width: bmp.width,
    height: bmp.height,
    px: (x, y) => {
      const o = (y * bmp.width + x) * 4;
      return [bmp.data[o] as number, bmp.data[o + 1] as number, bmp.data[o + 2] as number, bmp.data[o + 3] as number];
    },
  };
}

export interface BackendRenderer {
  render: RenderFn;
  /** Every frame of `frames` of a document at scale 1, as PNG bytes. */
  frames(doc: LottieDoc, frames: number[], fonts?: RenderFont[], assets?: Record<string, Uint8Array>): Promise<Uint8Array[]>;
  close(): Promise<void>;
}

/** A renderer for one backend: the browser keeps one Chrome for every document, the Skottie backends need none. */
export async function rendererFor(backend: BackendName, fontFamily = 'Inter'): Promise<BackendRenderer> {
  let session: BrowserSession | null = null;
  if (backend === 'browser') session = await openBrowser({ launchTimeoutMs: CI_LAUNCH_MS });
  const frames: BackendRenderer['frames'] = async (doc, list, fonts = [], assets = {}) => {
    if (session) {
      const run = await session.render(doc, { frames: list, scale: 1, fonts, assets }, []);
      const out: Uint8Array[] = [];
      for await (const f of run.frames) out.push(f.png);
      return out;
    }
    const stream = renderFrames(doc, { frames: list, scale: 1, fonts, assets, backend });
    const out = await collectFrames(stream);
    if (stream.choice?.backend !== backend) throw new Error(`${backend} fell through to ${stream.choice?.backend}: ${JSON.stringify(stream.report)}`);
    return out.map((f) => f.png);
  };
  return {
    frames,
    render: async (lottie, assets, frame) => {
      const [png] = await frames(lottie as unknown as LottieDoc, [frame], fontsOf(assets, fontFamily), assets);
      return frameOf(png as Uint8Array);
    },
    close: async () => {
      await session?.close();
    },
  };
}
