// The After Effects this machine pins (6.10 rule 5): `aeb ae pin <app>` writes it, and every launch that names no --ae-path
// addresses it. It lives in the aeb home (src/shared/home.ts, AEB_HOME when set), beside the Figma token, the ledger and the
// font index: it is a preference of this machine, so AEB_HOME may move it, unlike the launch lock, which two launchers must
// always both see. Creative Cloud can install a new After Effects beside the measured one under the same bundle id (27.0 beside
// 26.5, 2026-11-07), and the launcher would then address the newest install; the pin keeps the one the probes measured.
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface Pin {
  /** The .app (macOS) or the AfterFX.exe or install folder (Windows) a launch addresses. */
  app: string;
  /** When it was pinned, for `aeb ae pin` to show. */
  pinnedAt?: string;
}

/** `<aeb home>/.aeb/ae-pin.json`. */
export function defaultPinFile(home: string): string {
  return path.join(home, '.aeb', 'ae-pin.json');
}

/**
 * The pin; null when there is none (the file is absent); 'unreadable' when something is there that cannot be read (a folder,
 * no permission); 'unparsable' when the file holds no `{ "app": "<path>" }`. Only an absent file is no pin, so a launch refuses
 * the other two rather than fall back to another version.
 */
export function readPin(file: string): Pin | null | 'unreadable' | 'unparsable' {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT' ? null : 'unreadable';
  }
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return 'unparsable';
  }
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return 'unparsable';
  const o = v as Record<string, unknown>;
  if (typeof o['app'] !== 'string' || o['app'] === '') return 'unparsable';
  return typeof o['pinnedAt'] === 'string' ? { app: o['app'], pinnedAt: o['pinnedAt'] } : { app: o['app'] };
}

/** Writes the pin through a rename, so a launch reading it never sees half a file; a write that fails leaves no temporary file. */
export function writePin(file: string, app: string, now: Date = new Date()): Pin {
  mkdirSync(path.dirname(file), { recursive: true });
  const pin: Pin = { app, pinnedAt: now.toISOString() };
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(pin, null, 2)}\n`);
    renameSync(tmp, file);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
  return pin;
}

/**
 * Removes the pin, whatever stands at its path, a folder included; whether there was one. Only an absent path is no pin, by
 * readPin's rule, so `aeb ae pin --clear` can always remove what a launch refuses; any other failure throws, naming the path.
 */
export function clearPin(file: string): boolean {
  let folder: boolean;
  try {
    folder = lstatSync(file).isDirectory();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw e;
  }
  rmSync(file, { recursive: folder, force: true });
  return true;
}
