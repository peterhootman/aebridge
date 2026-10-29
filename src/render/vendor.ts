// The vendored lottie-web build (dist/vendor/lottie.min.js, 5.13.0), found beside canvaskit.wasm through the same
// vendor-directory search the CanvasKit loader uses (AEB_VENDOR_DIR, dist/vendor, ancestors).
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { vendorCandidates } from '../canvaskit/index.ts';

export const LOTTIE_WEB_VERSION = '5.13.0';

let cachedLottie: string | null = null;

/** The lottie.min.js source, or throws with the folders tried. */
export function lottieWebSource(): string {
  if (cachedLottie !== null) return cachedLottie;
  const tried = vendorCandidates();
  for (const dir of tried) {
    const file = path.join(dir, 'lottie.min.js');
    if (existsSync(file)) {
      cachedLottie = readFileSync(file, 'utf8');
      return cachedLottie;
    }
  }
  throw new Error(`lottie.min.js not found; tried ${tried.join(', ')} (set AEB_VENDOR_DIR to the folder that holds it)`);
}
