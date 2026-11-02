// File helpers shared by the Phase 1 commands (import, fonts, render, preview, verify): reading and writing IR
// documents, where asset files live relative to the IR, and the small flag parsers (pixel scale, duration, rects)
// several commands use.
//
// Asset paths: the importers write Asset.path relative to the folder of the IR document they write
// (work/home.aeir.json -> home.assets/img_<sha16>.png), so a work folder moves as a unit. Readers resolve a relative
// Asset.path against the IR's folder first and the working directory second (documents written before Phase 1, and
// hand-written ones, used the working directory).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Asset } from '../ir/index.ts';
import { shellArg } from '../shared/shell.ts';
import { type CommandContext, readJson, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError } from './report.ts';

/** Reads an IR document or throws INPUT_UNREADABLE (not JSON, or not shaped like an aeir document). */
export function readIr(file: string, stage: string): AeirProject {
  const doc = readJson(file, stage) as AeirProject;
  if (!doc || typeof doc !== 'object' || !Array.isArray((doc as { comps?: unknown }).comps) || !doc.meta) {
    throw new CliError(CLI_CODES.inputUnreadable, `${file} is not an aeir document; run aeb validate ${shellArg(file)}`);
  }
  return doc;
}

export function writeIr(file: string, doc: AeirProject): void {
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(doc, null, 2) + '\n');
}

/** `--scale` as a pixel scale (1, 2 or 3); fallback when absent. */
export function pixelScaleFlag(ctx: CommandContext, fallback: 1 | 2 | 3 = 1): 1 | 2 | 3 {
  const v = str(ctx, 'scale');
  if (v === undefined) return fallback;
  if (v !== '1' && v !== '2' && v !== '3') throw new CliError(CLI_CODES.usage, `--scale expects 1, 2 or 3, got ${JSON.stringify(v)}`);
  return Number(v) as 1 | 2 | 3;
}

/** `--fps n`: a positive number. */
export function fpsFlag(ctx: CommandContext, fallback: number): number {
  const v = str(ctx, 'fps');
  if (v === undefined) return fallback;
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0 || n > 240) throw new CliError(CLI_CODES.usage, `--fps expects a frame rate between 0 and 240, got ${JSON.stringify(v)}`);
  return n;
}

/** `--duration frames|time`: 60 (frames), 2s, 1.5s or 500ms at the given frame rate, rounded to whole frames. */
export function parseDuration(value: string, fps: number): number {
  const m = /^\s*(\d+(?:\.\d+)?)\s*(ms|s|f)?\s*$/i.exec(value);
  if (!m) throw new CliError(CLI_CODES.usage, `--duration expects frames (60), seconds (2s) or milliseconds (500ms), got ${JSON.stringify(value)}`);
  const n = Number(m[1]);
  const unit = (m[2] ?? 'f').toLowerCase();
  const frames = unit === 's' ? n * fps : unit === 'ms' ? (n / 1000) * fps : n;
  const whole = Math.round(frames);
  if (whole < 1) throw new CliError(CLI_CODES.usage, `--duration ${value} is shorter than one frame at ${fps} fps`);
  return whole;
}

export function durationFlag(ctx: CommandContext, fps: number, fallback: number): number {
  const v = str(ctx, 'duration');
  return v === undefined ? fallback : parseDuration(v, fps);
}

/** `--ignore x,y,w,h` as a rect in comp pixels. */
export function rectFlag(ctx: CommandContext, name: string): { x: number; y: number; width: number; height: number } | undefined {
  const v = str(ctx, name);
  if (v === undefined) return undefined;
  const parts = v.split(',').map((p) => Number(p.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n)) || (parts[2] as number) <= 0 || (parts[3] as number) <= 0) {
    throw new CliError(CLI_CODES.usage, `--${name} expects x,y,w,h in comp pixels with a positive size, got ${JSON.stringify(v)}`);
  }
  const [x, y, width, height] = parts as [number, number, number, number];
  return { x, y, width, height };
}

/** A comma-separated frame list ('0,15,30'); every entry a non-negative integer. */
export function frameList(value: string, flagName = 'frames'): number[] {
  const out: number[] = [];
  for (const part of value.split(',')) {
    const t = part.trim();
    if (t === '') continue;
    const range = /^(\d+)-(\d+)$/.exec(t);
    if (range) {
      const a = Number(range[1]);
      const b = Number(range[2]);
      if (b < a || b - a > 10000) throw new CliError(CLI_CODES.usage, `--${flagName}: bad range ${JSON.stringify(t)}`);
      for (let f = a; f <= b; f++) out.push(f);
      continue;
    }
    if (!/^\d+$/.test(t)) throw new CliError(CLI_CODES.usage, `--${flagName} expects comma-separated frame numbers (0,15,30 or 0-10), got ${JSON.stringify(value)}`);
    out.push(Number(t));
  }
  if (out.length === 0) throw new CliError(CLI_CODES.usage, `--${flagName} lists no frames`);
  return [...new Set(out)].sort((a, b) => a - b);
}

/** The IR output path: -o, else work/<stem>.aeir.json under the working directory. */
export function irOutPath(ctx: CommandContext, input: string): string {
  const out = str(ctx, 'out');
  if (out !== undefined) return resolvePath(ctx, out);
  const stem = path.basename(input).replace(/\.(aeir\.json|json|svg|png|ts|js)$/i, '') || 'scene';
  return path.join(ctx.io.cwd, 'work', `${stem}.aeir.json`);
}

/** The `<name>.assets` folder beside an IR document. */
export function assetDirFor(irFile: string): string {
  return irFile.replace(/\.aeir\.json$/i, '').replace(/\.json$/i, '') + '.assets';
}

const posix = (p: string): string => p.split(path.sep).join('/');

/** Rewrites absolute Asset paths (as the importers write them) to paths relative to the IR's folder. */
export function relativizeAssets(doc: AeirProject, irFile: string): void {
  const dir = path.dirname(irFile);
  for (const a of doc.assets) {
    if (path.isAbsolute(a.path)) a.path = posix(path.relative(dir, a.path));
  }
}

/** Where a relative Asset.path resolves: the IR's folder when every relative asset exists there, else the working directory. */
export function assetRootFor(doc: AeirProject, irFile: string, cwd: string): string {
  const dir = path.dirname(irFile);
  const rel = doc.assets.filter((a) => !path.isAbsolute(a.path));
  if (rel.length === 0) return dir;
  if (rel.every((a) => existsSync(path.resolve(dir, a.path)))) return dir;
  if (rel.every((a) => existsSync(path.resolve(cwd, a.path)))) return cwd;
  return rel.some((a) => existsSync(path.resolve(dir, a.path))) ? dir : cwd;
}

/** The bytes of one asset, or null when its file is missing. */
export function assetBytes(asset: Asset, root: string): Uint8Array | null {
  const p = path.resolve(root, asset.path);
  if (!existsSync(p)) return null;
  return new Uint8Array(readFileSync(p));
}
