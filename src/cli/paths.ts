// Where the CLI is running from. The same code runs as src/cli/*.ts under Node's type stripping and as
// dist/aeb.cjs after esbuild, so every repository-relative file (package.json, dist/vendor,
// src/figma/extract.plugin.js, probes/) is found by walking up from the module directory to the folder whose
// package.json names this package.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const PACKAGE_NAME = 'aebridge';

/** src/cli under ESM, dist under the CJS bundle (esbuild leaves import.meta empty there; __dirname is set). */
export function moduleDir(): string | null {
  if (typeof __dirname === 'string' && __dirname.length > 0) return __dirname;
  const meta = import.meta as { url?: string };
  if (typeof meta.url === 'string' && meta.url.startsWith('file:')) return path.dirname(fileURLToPath(meta.url));
  return null;
}

let cachedRoot: string | null | undefined;

/** The repository root (the folder holding the aebridge package.json), or null when it cannot be found. */
export function repoRoot(): string | null {
  if (cachedRoot !== undefined) return cachedRoot;
  const starts = [moduleDir(), process.cwd()].filter((d): d is string => typeof d === 'string');
  for (const start of starts) {
    let dir = path.resolve(start);
    for (let i = 0; i < 12; i++) {
      const pkg = path.join(dir, 'package.json');
      if (existsSync(pkg)) {
        try {
          const parsed = JSON.parse(readFileSync(pkg, 'utf8')) as { name?: unknown };
          if (parsed.name === PACKAGE_NAME) {
            cachedRoot = dir;
            return dir;
          }
        } catch {
          // an unreadable package.json on the way up is not ours; keep walking
        }
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  }
  cachedRoot = null;
  return null;
}

/** The package version: the bundle's define first (AEB_VERSION), then package.json, then 'dev'. */
export function packageVersion(): string {
  const defined = process.env.AEB_VERSION;
  if (typeof defined === 'string' && defined.length > 0) return defined;
  const root = repoRoot();
  if (root) {
    try {
      const v = (JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as { version?: unknown }).version;
      if (typeof v === 'string') return v;
    } catch {
      // fall through
    }
  }
  return 'dev';
}

/** A path as the disk has it, symlinks followed and in the letter case it was made in, or as it stands when it does not exist yet. */
export function realOr(p: string): string {
  try {
    return realpathSync.native(p);
  } catch {
    return p;
  }
}

/**
 * Path relative to the working directory for messages, with forward slashes on every platform (Windows accepts them,
 * and the banners, docs and tests read the same everywhere); absolute, as the OS writes it, when it lies outside it. One that starts
 * with a dash keeps ./, so a command that prints it pastes as a path and not as a flag.
 */
export function display(p: string, cwd: string): string {
  const rel = path.relative(cwd, p);
  if (rel === '') return '.';
  if (rel.startsWith('..') || path.isAbsolute(rel)) return p;
  const shown = rel.split(path.sep).join('/');
  return shown.startsWith('-') ? `./${shown}` : shown;
}
