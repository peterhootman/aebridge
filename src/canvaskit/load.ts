// The vendored CanvasKit loader (ARCHITECTURE sections 4 and 8; recipe verified in
// docs/research/canvaskit-node-notes.md). dist/vendor/canvaskit.js is the emscripten CommonJS build and
// dist/vendor/canvaskit.wasm the full 8.2 MB binary; both are committed so a clone renders without
// `npm install`. The loader finds that folder from either of the two places this code runs from
// (src/canvaskit/load.ts under Node's type stripping, or dist/aeb.cjs after esbuild), initializes CanvasKit
// once and hands every caller the same instance.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import type { CanvasKit, CanvasKitInit } from './types.ts';

export const VENDOR_FILES: readonly string[] = ['canvaskit.js', 'canvaskit.wasm'];

export class CanvasKitError extends Error {
  code: 'CANVASKIT_MISSING' | 'CANVASKIT_INIT_FAILED';
  details: Record<string, unknown>;
  constructor(code: 'CANVASKIT_MISSING' | 'CANVASKIT_INIT_FAILED', message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'CanvasKitError';
    this.code = code;
    this.details = details;
  }
}

/** The directory this module runs from: src/canvaskit under ESM, dist under the CJS bundle. */
function moduleDir(): string | null {
  // dist/aeb.cjs: esbuild turns import.meta into an empty object for the cjs format and Node's CommonJS
  // wrapper supplies __dirname.
  if (typeof __dirname === 'string' && __dirname.length > 0) return __dirname;
  const meta = import.meta as { url?: string };
  if (typeof meta.url === 'string' && meta.url.startsWith('file:')) return path.dirname(fileURLToPath(meta.url));
  return null;
}

/**
 * Candidate vendor directories in the order they are tried: AEB_VENDOR_DIR, then dist/vendor relative to
 * the module (two levels up for src/canvaskit, beside the bundle for dist/aeb.cjs), then dist/vendor under
 * each ancestor directory for a bundle copied elsewhere.
 */
export function vendorCandidates(): string[] {
  const out: string[] = [];
  const push = (p: string): void => {
    const r = path.resolve(p);
    if (!out.includes(r)) out.push(r);
  };
  const env = process.env.AEB_VENDOR_DIR;
  if (env) push(env);
  const here = moduleDir();
  if (here) {
    push(path.join(here, '..', '..', 'dist', 'vendor'));
    push(path.join(here, 'vendor'));
    let dir = here;
    for (let i = 0; i < 8; i++) {
      push(path.join(dir, 'dist', 'vendor'));
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  return out;
}

/** The first candidate that holds both canvaskit.js and canvaskit.wasm. Throws CANVASKIT_MISSING. */
export function findVendorDir(): string {
  const tried = vendorCandidates();
  for (const dir of tried) {
    if (VENDOR_FILES.every((f) => existsSync(path.join(dir, f)))) return dir;
  }
  throw new CanvasKitError('CANVASKIT_MISSING', `canvaskit.js and canvaskit.wasm not found; tried ${tried.join(', ')} (set AEB_VENDOR_DIR to the folder that holds them)`, { tried });
}

let cached: Promise<CanvasKit> | null = null;
let cachedDir: string | null = null;

/**
 * Evaluates the emscripten build as a CommonJS module. The repository's package.json says "type": "module",
 * which makes Node treat dist/vendor/canvaskit.js as ESM when required by path, and in ESM the file's
 * `module.exports = CanvasKitInit` branch never runs. Wrapping the source ourselves, the way Node's own CJS
 * loader does, sidesteps the package type and behaves identically under the esbuild bundle.
 */
function loadCommonJs(file: string): unknown {
  const source = readFileSync(file, 'utf8');
  const wrapper = runInThisContext(`(function (exports, require, module, __filename, __dirname) {${source}\n})`, { filename: file }) as (
    exports: Record<string, unknown>,
    require: NodeJS.Require,
    module: { exports: unknown },
    filename: string,
    dirname: string,
  ) => void;
  const module = { exports: {} as unknown };
  wrapper(module.exports as Record<string, unknown>, createRequire(file), module, file, path.dirname(file));
  return module.exports;
}

async function initialize(vendorDir: string): Promise<CanvasKit> {
  const file = path.join(vendorDir, 'canvaskit.js');
  let init: CanvasKitInit | undefined;
  try {
    const mod = loadCommonJs(file) as CanvasKitInit | { default?: CanvasKitInit } | undefined;
    init = typeof mod === 'function' ? mod : mod?.default;
  } catch (err) {
    throw new CanvasKitError('CANVASKIT_INIT_FAILED', `could not load ${file}: ${err instanceof Error ? err.message : String(err)}`, { vendorDir });
  }
  if (typeof init !== 'function') {
    throw new CanvasKitError('CANVASKIT_INIT_FAILED', `${file} did not export the CanvasKitInit function`, { vendorDir });
  }
  try {
    return await init({ locateFile: (file: string) => path.join(vendorDir, file) });
  } catch (err) {
    throw new CanvasKitError('CANVASKIT_INIT_FAILED', `CanvasKit failed to initialize from ${vendorDir}: ${err instanceof Error ? err.message : String(err)}`, { vendorDir });
  }
}

/**
 * Loads the vendored CanvasKit once (about 300 ms) and returns the same instance on every later call.
 * A failed load is not cached, so a fixed vendor folder can be retried in the same process.
 */
export function loadCanvasKit(): Promise<CanvasKit> {
  if (cached) return cached;
  let vendorDir: string;
  try {
    vendorDir = findVendorDir();
  } catch (err) {
    return Promise.reject(err);
  }
  const p = initialize(vendorDir);
  cached = p;
  cachedDir = vendorDir;
  p.catch(() => {
    if (cached === p) {
      cached = null;
      cachedDir = null;
    }
  });
  return p;
}

/** The vendor directory the cached instance came from, or null before the first successful load. */
export function loadedVendorDir(): string | null {
  return cachedDir;
}
