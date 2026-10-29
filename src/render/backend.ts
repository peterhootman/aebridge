// Backend selection (section 8, "Probe order"). canvaskit is the default and always present after a clone;
// skottie-native (@napi-rs/canvas) and browser (lottie-web in the system Chrome or Edge through puppeteer-core)
// are optional. 'auto' keeps Skottie for Figma-derived scenes. With the lottie module's fidelity() (the measured
// docs/fidelity.json table) it moves to the browser only when the browser has fewer losses for the scene; with the
// built-in table it moves when the scene uses expressions, text animators, `tp` mattes or effects 20 to 35 and a
// browser is available. An unavailable choice
// falls through to canvaskit with a BACKEND_FALLBACK item. The fidelity scan is the lottie module's fidelity()
// when the caller passes it, else the built-in scanFeatures table below.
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
  add(scan.layerStyles, 'layer styles');
  if (backend === 'browser') {
    add(scan.mergePaths, 'merge paths');
  } else {
    add(scan.expressions, 'expressions');
    add(scan.textAnimators, 'text animators (until measured on Skottie)');
    add(scan.trackMatteParent, 'tp track mattes (until measured on Skottie)');
    add(scan.effects, 'effects 20 to 35');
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
  if (pref === 'auto' && env.fidelity) {
    // With the lottie module's measured table (docs/fidelity.json) the choice is by what each backend cannot show:
    // the browser only when it shows strictly more of this scene than Skottie does (tp mattes and effects 20 to 35
    // are measured on CanvasKit, so a Figma-derived scene stays on canvaskit, which also draws merge paths and
    // layer styles the browser ignores).
    const losses = (b: BackendName): number => fidelity(b).filter((i) => i.level === 'loss').length;
    const ck = losses('canvaskit');
    const br = avail.browser ? losses('browser') : Number.POSITIVE_INFINITY;
    if (br < ck) {
      backend = 'browser';
      reason = `auto: the browser shows ${ck - br} more feature(s) of this scene than Skottie (measured table, docs/fidelity.json)`;
    } else {
      backend = 'canvaskit';
      reason = ck > 0 && !avail.browser
        ? 'auto: Skottie through the vendored CanvasKit (no browser backend available to compare)'
        : 'auto: Skottie through the vendored CanvasKit (the measured table gives it the fewest losses for this scene)';
    }
  } else if (pref === 'auto') {
    const browserNeeds = [
      scan.expressions.length ? 'expressions' : '',
      scan.textAnimators.length ? 'text animators' : '',
      scan.trackMatteParent.length ? 'tp mattes' : '',
      scan.effects.length ? 'effects 20 to 35' : '',
    ].filter(Boolean);
    if (browserNeeds.length && avail.browser) {
      backend = 'browser';
      reason = `auto: the scene uses ${browserNeeds.join(', ')}, which lottie-web shows and Skottie does not (yet)`;
    } else {
      backend = 'canvaskit';
      reason = browserNeeds.length
        ? `auto: the scene uses ${browserNeeds.join(', ')} but no browser backend is available (puppeteer-core plus Chrome or Edge); Skottie through CanvasKit`
        : 'auto: Skottie through the vendored CanvasKit (the default for Figma-derived scenes)';
      if (browserNeeds.length) extra.push(item('warn', 'BACKEND_FALLBACK', 'render', `the browser backend would show ${browserNeeds.join(', ')} but is unavailable; rendering on canvaskit`));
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
