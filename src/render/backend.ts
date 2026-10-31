// Backend selection (section 8, "Probe order"). canvaskit is always present after a clone; skottie-native
// (@napi-rs/canvas, the same engine and faster) is promoted over it when installed; the browser (lottie-web in the
// system Chrome or Edge through puppeteer-core) is the third. 'auto' keeps Skottie for Figma-derived scenes and moves to
// the browser only when the fidelity scan gives it strictly fewer losses for the scene. The scan is the lottie module's
// fidelity() (the measured docs/fidelity.json) when the caller passes it, else the built-in table below, which knows
// expressions, layer styles and merge paths. A preferred backend that is unavailable falls through to canvaskit with a
// BACKEND_FALLBACK item.
import { findVendorDir } from '../canvaskit/index.ts';
import { item } from './errors.ts';
import { scanFeatures, type FeatureScan } from './lottie-scan.ts';
import { findBrowser, resolveOptional } from './optional.ts';
import type { BackendChoice, BackendName, BackendPref, FidelityFn, LottieDoc, ReportItem } from './types.ts';

export interface BackendAvailability {
  canvaskit: boolean;
  'skottie-native': boolean;
  browser: boolean;
}

/** Synchronous availability check: vendored CanvasKit files, an installed @napi-rs/canvas, puppeteer-core plus a browser. */
export function backendAvailability(browserPath?: string): BackendAvailability {
  let canvaskit = true;
  try {
    findVendorDir();
  } catch {
    canvaskit = false;
  }
  return {
    canvaskit,
    'skottie-native': resolveOptional('@napi-rs/canvas') !== null,
    browser: resolveOptional('puppeteer-core') !== null && findBrowser(browserPath) !== null,
  };
}

function names(list: string[]): string {
  const shown = list.slice(0, 5).join(', ');
  return list.length > 5 ? `${shown} and ${list.length - 5} more` : shown;
}

/** BACKEND_CANNOT_SHOW items for what a backend cannot show, from the built-in feature table. */
export function builtinFidelity(scan: FeatureScan, backend: BackendName): ReportItem[] {
  const out: ReportItem[] = [];
  const add = (layers: string[], what: string): void => {
    if (layers.length) out.push(item('loss', 'BACKEND_CANNOT_SHOW', 'render', `${backend} cannot show ${what}: ${names(layers)}`, { data: { backend, feature: what, layers } }));
  };
  if (backend === 'browser') {
    add(scan.layerStyles, 'layer styles');
    add(scan.mergePaths, 'merge paths');
  } else {
    add(scan.expressions, 'expressions');
  }
  return out;
}

/**
 * Picks the backend for a document. `pref` is 'auto' or a backend name; `availability` defaults to the live check.
 * The returned losses are the fidelity entries of the chosen backend, plus a BACKEND_FALLBACK item when the
 * preferred backend was unavailable.
 */
export function pickBackend(
  lottie: LottieDoc,
  pref: BackendPref = 'auto',
  env: { availability?: BackendAvailability; fidelity?: FidelityFn; browserPath?: string } = {},
): BackendChoice {
  const avail = env.availability ?? backendAvailability(env.browserPath);
  const scan = scanFeatures(lottie);
  const fidelity = (b: BackendName): ReportItem[] => (env.fidelity ? env.fidelity(lottie, b) : builtinFidelity(scan, b));
  const extra: ReportItem[] = [];
  let backend: BackendName;
  let reason: string;
  if (pref === 'auto') {
    const losses = (b: BackendName): number => fidelity(b).filter((i) => i.level === 'loss').length;
    // Skottie first: the native build when it is installed, unless the table gives CanvasKit fewer losses for this scene
    const native = avail['skottie-native'] ? losses('skottie-native') : Number.POSITIVE_INFINITY;
    const wasm = avail.canvaskit ? losses('canvaskit') : Number.POSITIVE_INFINITY;
    const skottie: BackendName = native <= wasm && Number.isFinite(native) ? 'skottie-native' : 'canvaskit';
    const best = Math.min(native, wasm);
    const br = avail.browser ? losses('browser') : Number.POSITIVE_INFINITY;
    const table = env.fidelity ? 'docs/fidelity.json' : 'the built-in table';
    const engine = skottie === 'skottie-native' ? 'Skottie through @napi-rs/canvas' : 'Skottie through the vendored CanvasKit';
    if (br < best) {
      backend = 'browser';
      reason = `auto: the fidelity scan gives lottie-web ${Number.isFinite(best) ? `${best - br} fewer loss(es) than ${engine} on this scene` : 'the only backend for this scene'} (${table})`;
    } else {
      backend = skottie;
      if (avail.browser) reason = `auto: ${engine}, the fidelity scan gives the browser no fewer losses on this scene (${table})`;
      else reason = `auto: ${engine}; no browser backend to compare (needs puppeteer-core and Chrome or Edge)`;
      if (!avail.browser && losses('browser') < best) extra.push(item('warn', 'BACKEND_FALLBACK', 'render', `the browser backend would show what ${backend} cannot here but is unavailable; rendering on ${backend}`));
    }
  } else if (avail[pref]) {
    backend = pref;
    reason = `requested: --backend ${pref}`;
  } else {
    backend = 'canvaskit';
    reason = `requested ${pref}, which is unavailable; fell through to canvaskit`;
    extra.push(item('warn', 'BACKEND_FALLBACK', 'render', `backend ${pref} is unavailable (${pref === 'browser' ? 'needs puppeteer-core and Chrome or Edge' : 'needs the optional @napi-rs/canvas package'}); rendering on canvaskit`));
  }
  return { backend, reason, losses: [...extra, ...fidelity(backend)] };
}
