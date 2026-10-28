// The fake's file system: reads fall through to the real disk, writes land in an in-memory overlay (and, when
// FakeAeOptions.outDir is set, are also persisted there by the host at the end of a run). Paths are virtual
// POSIX paths, ExtendScript style: '/Users/x/handoff/a b' on macOS, '/c/Users/x/handoff' for C:\Users\x\handoff.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

type Entry = { kind: 'file'; data: Buffer; mtime: number } | { kind: 'dir' } | { kind: 'gone' };

/** A real absolute path to the virtual form ('C:\\a\\b' -> '/c/a/b'; POSIX paths unchanged). */
export function realToVirtual(real: string): string {
  const abs = path.resolve(real);
  const m = /^([A-Za-z]):[\\/](.*)$/.exec(abs);
  if (m) return normalizeVirtual(`/${(m[1] as string).toLowerCase()}/${(m[2] as string).replace(/\\/g, '/')}`);
  return normalizeVirtual(abs);
}

/** The virtual form back to a real path ('/c/a/b' -> 'C:\\a\\b' on Windows; POSIX unchanged). */
export function virtualToReal(v: string): string {
  if (process.platform === 'win32') {
    const m = /^\/([A-Za-z])(\/.*)?$/.exec(v);
    if (m) return `${(m[1] as string).toUpperCase()}:${((m[2] as string | undefined) ?? '/').replace(/\//g, '\\')}`;
  }
  return v;
}

/** Collapses '.', '..' and repeated slashes; no trailing slash except for the root. */
export function normalizeVirtual(v: string): string {
  const parts: string[] = [];
  for (const seg of v.replace(/\\/g, '/').split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return `/${parts.join('/')}`;
}

export function virtualParent(v: string): string | null {
  if (v === '/') return null;
  const i = v.lastIndexOf('/');
  return i <= 0 ? '/' : v.slice(0, i);
}

export function virtualBase(v: string): string {
  return v.slice(v.lastIndexOf('/') + 1);
}

export class Vfs {
  private readonly overlay = new Map<string, Entry>();
  private readonly pathMap: [string, string][];
  private pending: { path: string; data: Buffer; readyAt: number }[] = [];
  /** Every path written, in order, for persistence and reporting. */
  readonly written: string[] = [];

  constructor(pathMap: Record<string, string> = {}) {
    // Longest prefix first so nested rewrites win.
    this.pathMap = Object.entries(pathMap)
      .map(([from, to]) => [normalizeVirtual(from), realToVirtual(to)] as [string, string])
      .sort((a, b) => b[0].length - a[0].length);
  }

  /** Where a virtual path is read from on disk (after the pathMap rewrite). */
  diskPath(v: string): string {
    for (const [from, to] of this.pathMap) {
      if (v === from || v.startsWith(`${from}/`)) return virtualToReal(to + v.slice(from.length));
    }
    return virtualToReal(v);
  }

  stat(v: string): 'file' | 'dir' | null {
    const e = this.overlay.get(v);
    if (e) return e.kind === 'gone' ? null : e.kind;
    for (const key of this.overlay.keys()) if (key.startsWith(`${v}/`) && this.overlay.get(key)?.kind !== 'gone') return 'dir';
    const real = this.diskPath(v);
    try {
      if (!existsSync(real)) return null;
      return statSync(real).isDirectory() ? 'dir' : 'file';
    } catch {
      return null;
    }
  }

  readFile(v: string): Buffer | null {
    const e = this.overlay.get(v);
    if (e) return e.kind === 'file' ? e.data : null;
    const real = this.diskPath(v);
    try {
      if (!existsSync(real) || statSync(real).isDirectory()) return null;
      return readFileSync(real);
    } catch {
      return null;
    }
  }

  writeFile(v: string, data: Buffer, now = 0): void {
    this.overlay.set(v, { kind: 'file', data, mtime: now });
    this.written.push(v);
  }

  mkdir(v: string): void {
    if (this.stat(v) === 'dir') return;
    this.overlay.set(v, { kind: 'dir' });
  }

  remove(v: string): boolean {
    if (this.stat(v) === null) return false;
    this.overlay.set(v, { kind: 'gone' });
    return true;
  }

  /** Names directly under a folder, overlay and disk merged, sorted. */
  list(v: string): string[] {
    const names = new Set<string>();
    const real = this.diskPath(v);
    try {
      if (existsSync(real) && statSync(real).isDirectory()) for (const n of readdirSync(real)) names.add(n);
    } catch {
      /* unreadable folder lists as empty */
    }
    for (const [key, e] of this.overlay) {
      if (!key.startsWith(`${v === '/' ? '' : v}/`)) continue;
      const rest = key.slice(v === '/' ? 1 : v.length + 1);
      const first = rest.split('/')[0] as string;
      if (rest.includes('/')) names.add(first);
      else if (e.kind === 'gone') names.delete(first);
      else names.add(first);
    }
    return [...names].sort();
  }

  /** A write that becomes visible only once the virtual clock passes readyAt (saveFrameToPng, measured p01). */
  schedule(v: string, data: Buffer, readyAt: number): void {
    this.pending.push({ path: v, data, readyAt });
  }

  /** Lands every scheduled write due at `now` (Infinity lands all). */
  flush(now: number): void {
    const keep: typeof this.pending = [];
    for (const p of this.pending) {
      if (p.readyAt <= now) this.writeFile(p.path, p.data, p.readyAt);
      else keep.push(p);
    }
    this.pending = keep;
  }

  /** Overlay files (latest content per path), for persistence. */
  files(): { path: string; data: Buffer }[] {
    const out: { path: string; data: Buffer }[] = [];
    for (const [k, e] of this.overlay) if (e.kind === 'file') out.push({ path: k, data: e.data });
    return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  }
}
