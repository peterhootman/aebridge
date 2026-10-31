// renderFrames (section 4 render row, section 8): one async iterable over whichever backend pickBackend chose.
// A backend that fails to start (browser launch blocked, @napi-rs/canvas missing at load time) falls through to
// canvaskit with a BACKEND_FALLBACK item; canvaskit itself failing is an error the caller sees (CANVASKIT_MISSING,
// CANVASKIT_INIT_FAILED from src/canvaskit, or RENDER_LOTTIE_INVALID).
import { pickBackend } from './backend.ts';
import { item, RenderError } from './errors.ts';
import { parseLottie, planFonts } from './lottie-scan.ts';
import { startBrowser } from './backends/browser.ts';
import { startCanvasKit, outputSize, type BackendRun } from './backends/canvaskit.ts';
import { startSkottieNative } from './backends/skottie-native.ts';
import type { BackendChoice, LottieDoc, RenderedFrame, RenderManifest, RenderOptions, RenderStream, ReportItem } from './types.ts';

class Stream implements RenderStream {
  report: ReportItem[] = [];
  choice: BackendChoice | null = null;
  engine = '';
  width: number;
  height: number;
  #doc: LottieDoc;
  #opts: RenderOptions;
  #started = false;

  constructor(doc: LottieDoc, opts: RenderOptions) {
    this.#doc = doc;
    this.#opts = opts;
    const size = outputSize(doc, opts.scale);
    this.width = size.width;
    this.height = size.height;
  }

  async #start(): Promise<BackendRun> {
    const opts = this.#opts;
    const env: Parameters<typeof pickBackend>[2] = {};
    if (opts.fidelity) env.fidelity = opts.fidelity;
    if (opts.browserPath) env.browserPath = opts.browserPath;
    const choice = pickBackend(this.#doc, opts.backend ?? 'auto', env);
    const base = { frames: opts.frames, scale: opts.scale, fonts: opts.fonts ?? [], assets: opts.assets ?? {} };
    const local: ReportItem[] = [];
    let run: BackendRun | null = null;
    if (choice.backend === 'browser') {
      try {
        const b: Parameters<typeof startBrowser>[1] = { ...base };
        if (opts.browserPath) b.browserPath = opts.browserPath;
        if (opts.launchTimeoutMs !== undefined) b.launchTimeoutMs = opts.launchTimeoutMs;
        run = await startBrowser(this.#doc, b, local);
      } catch (err) {
        if (!(err instanceof RenderError) || err.code !== 'RENDER_BACKEND_FAILED') throw err;
        this.report.push(item('warn', 'BACKEND_FALLBACK', 'render', `browser backend unavailable: ${err.message}; rendering on canvaskit`, { data: err.details }));
      }
    } else if (choice.backend === 'skottie-native') {
      try {
        run = await startSkottieNative(this.#doc, base, local);
      } catch (err) {
        if (!(err instanceof RenderError) || err.code !== 'RENDER_BACKEND_FAILED') throw err;
        this.report.push(item('warn', 'BACKEND_FALLBACK', 'render', `skottie-native backend unavailable: ${err.message}; rendering on canvaskit`, { data: err.details }));
      }
    }
    if (!run) {
      local.length = 0;
      const fell = choice.backend !== 'canvaskit';
      const losses = fell ? pickBackend(this.#doc, 'canvaskit', { ...env, availability: { canvaskit: true, 'skottie-native': false, browser: false } }).losses : choice.losses;
      this.choice = fell ? { backend: 'canvaskit', reason: `${choice.reason}; fell through to canvaskit`, losses } : choice;
      run = await startCanvasKit(this.#doc, base, local);
    } else {
      this.choice = choice;
    }
    this.report.push(...dedupe(local));
    const chosen = this.choice as BackendChoice;
    this.report.push(item('info', 'BACKEND_CHOSEN', 'render', `${chosen.backend} (${run.engine}): ${chosen.reason}`, { data: { backend: chosen.backend, engine: run.engine, reason: chosen.reason, losses: chosen.losses.filter((l) => l.level === 'loss').length } }));
    this.engine = run.engine;
    this.width = run.width;
    this.height = run.height;
    return run;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<RenderedFrame> {
    if (this.#started) throw new RenderError('RENDER_BACKEND_FAILED', 'a render stream can be iterated once');
    this.#started = true;
    const run = await this.#start();
    yield* run.frames;
  }
}

function dedupe(items: ReportItem[]): ReportItem[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = `${i.code}|${i.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/**
 * Renders the given frames. The stream yields `{ frame, png }` in the order asked; its `choice`, `engine` and
 * `report` are filled in once iteration starts. Frames are relative to the document's in-point.
 */
export function renderFrames(lottie: LottieDoc | string | Uint8Array, opts: RenderOptions): RenderStream {
  const doc = parseLottie(lottie);
  if (!(opts.scale > 0) || !Number.isFinite(opts.scale)) throw new RenderError('RENDER_FRAME_INVALID', `scale ${opts.scale} must be a positive number`);
  return new Stream(doc, opts);
}

/** Drains a render stream into an array (tests and small renders). */
export async function collectFrames(stream: RenderStream): Promise<RenderedFrame[]> {
  const out: RenderedFrame[] = [];
  for await (const f of stream) out.push(f);
  return out;
}

/** The sidecar manifest.json of section 8 for a finished stream. */
export function renderManifest(stream: RenderStream, doc: LottieDoc, frames: number[], scale: number): RenderManifest {
  const choice = stream.choice ?? { backend: 'canvaskit', reason: 'not started', losses: [] };
  return {
    backend: choice.backend,
    reason: choice.reason,
    engine: stream.engine,
    frames,
    fps: doc.fr,
    size: [doc.w, doc.h],
    scale,
    fidelity: choice.losses,
    report: stream.report,
  };
}

/**
 * Comp frames to render, always including the first: `every` n-th, and the last frame too with `last`, `fps` frames per second
 * of comp time whatever the comp's rate (the 10 fps of motion.gif), else `count` evenly over [ip, op) (default 16).
 */
export function sampleFrames(doc: Pick<LottieDoc, 'ip' | 'op'> & Partial<Pick<LottieDoc, 'fr'>>, opts: { count?: number; every?: number; fps?: number; last?: boolean } = {}): number[] {
  const total = Math.max(1, Math.round(doc.op - doc.ip));
  if (opts.fps && opts.fps > 0 && doc.fr && doc.fr > 0) {
    const out = new Set<number>();
    for (let i = 0; ; i++) {
      const f = Math.round((i * doc.fr) / opts.fps);
      if (f >= total) break;
      out.add(f);
    }
    return [...out];
  }
  if (opts.every && opts.every > 0) {
    const out: number[] = [];
    for (let f = 0; f < total; f += Math.round(opts.every)) out.push(f);
    if (opts.last && out[out.length - 1] !== total - 1) out.push(total - 1);
    return out;
  }
  const n = Math.max(1, Math.min(total, Math.round(opts.count ?? 16)));
  if (n === 1) return [0];
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(Math.round((i * (total - 1)) / (n - 1)));
  return [...new Set(out)];
}

export { planFonts };
