// Locating and loading optional packages (optionalDependencies of section 14) without making them build-time
// dependencies: resolution goes through createRequire from this file (or the bundle), and loading through a
// dynamic import of the resolved file URL, so esbuild never inlines them into dist/aeb.cjs and tsc never needs
// their types.
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function baseFile(): string {
  // dist/aeb.cjs: Node's CommonJS wrapper supplies __filename; under ESM import.meta.url is a file URL.
  if (typeof __filename === 'string' && __filename.length > 0) return __filename;
  const meta = import.meta as { url?: string };
  if (typeof meta.url === 'string' && meta.url.startsWith('file:')) return fileURLToPath(meta.url);
  return path.join(process.cwd(), 'index.js');
}

/** The resolved entry file of an installed package, or null when it is not installed. */
export function resolveOptional(name: string): string | null {
  const bases = [baseFile(), path.join(process.cwd(), 'index.js')];
  for (const b of bases) {
    try {
      return createRequire(b).resolve(name);
    } catch {
      // try the next base
    }
  }
  return null;
}

/** CommonJS require of an installed package (for native addons such as @napi-rs/canvas), or null. */
export function requireOptional<T>(name: string): T | null {
  const file = resolveOptional(name);
  if (!file) return null;
  try {
    return createRequire(baseFile())(file) as T;
  } catch {
    return null;
  }
}

/** ESM-capable load of an installed package by its resolved file, or null when missing or failing to load. */
export async function importOptional<T>(name: string): Promise<T | null> {
  const file = resolveOptional(name);
  if (!file) return null;
  try {
    return (await import(pathToFileURL(file).href)) as T;
  } catch {
    return null;
  }
}

/** Known Chrome and Edge locations (the system-browser table of section 8), first existing wins. */
export function browserCandidates(): string[] {
  const out: string[] = [];
  if (process.env.AEB_CHROME) out.push(process.env.AEB_CHROME);
  if (process.platform === 'darwin') {
    out.push(
      '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      '/Applications/Chromium.app/Contents/MacOS/Chromium',
      path.join(process.env.HOME ?? '', 'Applications/Google Chrome.app/Contents/MacOS/Google Chrome'),
    );
  } else if (process.platform === 'win32') {
    const roots = [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter((r): r is string => !!r);
    for (const r of roots) {
      out.push(path.join(r, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(r, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
    }
  } else {
    out.push('/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/opt/google/chrome/chrome', '/usr/bin/microsoft-edge', '/usr/bin/chromium', '/usr/bin/chromium-browser');
  }
  return out;
}

export function findBrowser(explicit?: string): string | null {
  if (explicit) return existsSync(explicit) ? explicit : null;
  for (const c of browserCandidates()) if (c && existsSync(c)) return c;
  return null;
}

/** An executable on PATH (plus the Homebrew and /usr/local prefixes), or null. */
export function findOnPath(exe: string): string | null {
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const extra of ['/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) if (!dirs.includes(extra)) dirs.push(extra);
  const names = process.platform === 'win32' ? [`${exe}.exe`, exe] : [exe];
  for (const d of dirs) for (const n of names) {
    const p = path.join(d, n);
    if (existsSync(p)) return p;
  }
  return null;
}
