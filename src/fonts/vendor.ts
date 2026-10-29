// The vendored OFL fallback faces (fonts/vendor/inter, fonts/vendor/roboto; sources and hashes in
// fonts/vendor/SOURCES.md). The folder is found from either place this code runs from: src/fonts under Node's
// type stripping, or beside dist/aeb.cjs after esbuild (the same two-way lookup as src/canvaskit/load.ts).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildIndex } from './scan.ts';
import type { FontIndexEx } from './scan.ts';

function moduleDir(): string | null {
  if (typeof __dirname === 'string' && __dirname.length > 0) return __dirname;
  const meta = import.meta as { url?: string };
  if (typeof meta.url === 'string' && meta.url.startsWith('file:')) return path.dirname(fileURLToPath(meta.url));
  return null;
}

/** Folders tried for fonts/vendor: $AEB_FONTS_VENDOR_DIR (none: no vendored faces), then the clone's own fonts/vendor. */
export function vendorFontCandidates(): string[] {
  const out: string[] = [];
  const push = (p: string): void => {
    const r = path.resolve(p);
    if (!out.includes(r)) out.push(r);
  };
  // AEB_FONTS_VENDOR_DIR=none turns the vendored faces off (the seam for FONT_FALLBACK_MISSING); any other value is
  // tried first, and is the only way to reach a folder outside the clone
  const env = process.env.AEB_FONTS_VENDOR_DIR;
  if (env === 'none') return out;
  if (env) push(env);
  const here = moduleDir();
  if (here) {
    // only the clone's own faces: src/fonts reaches <repo>/fonts/vendor; the bundle (dist/aeb.cjs) reaches
    // dist/fonts/vendor and then <clone>/fonts/vendor. A folder named fonts/vendor above the clone never wins.
    if (path.basename(here) === 'fonts' && path.basename(path.dirname(here)) === 'src') push(path.join(here, '..', '..', 'fonts', 'vendor'));
    else {
      push(path.join(here, 'fonts', 'vendor'));
      push(path.join(here, '..', 'fonts', 'vendor'));
    }
  }
  return out;
}

/** The first candidate that holds inter/ and roboto/, or null. */
export function vendorFontDir(): string | null {
  for (const dir of vendorFontCandidates()) {
    if (existsSync(path.join(dir, 'inter')) && existsSync(path.join(dir, 'roboto'))) return dir;
  }
  return null;
}

let vendorIndex: FontIndexEx | null = null;

/** The vendored faces as an index of their own (never cached on disk, never part of the machine index). */
export function vendoredIndex(): FontIndexEx {
  if (vendorIndex) return vendorIndex;
  const dir = vendorFontDir();
  if (!dir) {
    vendorIndex = { faces: [], scannedAt: new Date().toISOString(), dirs: [], errors: [], stats: { files: 0, parsed: 0, cached: 0, ms: 0 } };
    return vendorIndex;
  }
  vendorIndex = buildIndex({ dirs: [{ dir, source: 'custom', recursive: true, dotfiles: false }], cacheFile: null, registry: false });
  return vendorIndex;
}
