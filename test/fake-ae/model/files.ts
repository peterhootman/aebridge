// ExtendScript File and Folder over the fake's file system (vfs.ts).
//
// The write preference (Allow Scripts to Write Files and Access Network) is OFF by default, as on the probe
// machine: File.open('w'|'a'|'e') then throws ReferenceError "Permission denied (...)" and leaves a 0-byte file
// (measured p01). File.remove(), File.copy(), File.rename(), Folder.create() and Folder.remove() under the
// preference off were never measured; the fake throws the same refusal (the pessimistic model, section 12.2).
// Reading always works. project.save and comp.saveFrameToPng are not File methods and work regardless.
import os from 'node:os';
import { ApiObject } from '../api.ts';
import type { FakeAe } from '../host.ts';
import { AeError } from '../types.ts';
import { normalizeVirtual, realToVirtual, virtualBase, virtualParent } from '../vfs.ts';
import { parseLikeExtendScript } from '../es-number.ts';

export const PERMISSION_DENIED = 'Permission denied (is Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network enabled?)';

/** URI-encodes a virtual path the way ExtendScript's absoluteURI does (spaces and non-ASCII as %XX). */
export function encodePath(v: string): string {
  let out = '';
  for (const ch of v) {
    const c = ch.codePointAt(0) as number;
    if (c >= 0xd800 && c <= 0xdfff) {
      out += '%EF%BF%BD';
      continue;
    }
    if (/[A-Za-z0-9\-_.!~*'()/:@&=+$,;]/.test(ch)) out += ch;
    else for (const b of Buffer.from(ch, 'utf8')) out += `%${b.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return out;
}

export function decodePath(s: string): string {
  return s.replace(/(%[0-9A-Fa-f]{2})+/g, (m) => {
    try {
      return decodeURIComponent(m);
    } catch {
      return m;
    }
  });
}

/** Resolves a script-supplied path (URI or platform form, absolute, '~'-relative or relative) to a virtual path. */
export function resolveScriptPath(host: FakeAe, p: unknown): string {
  let s = p === undefined || p === null ? '' : String(p);
  if (s === '') return normalizeVirtual(`${host._currentFolder}/aeb-untitled`);
  s = decodePath(s);
  if (/^[A-Za-z]:[\\/]/.test(s)) return realToVirtual(s);
  s = s.replace(/\\/g, '/');
  if (s === '~' || s.startsWith('~/')) return normalizeVirtual(realToVirtual(os.homedir()) + s.slice(1));
  if (s.startsWith('/')) return normalizeVirtual(s);
  return normalizeVirtual(`${host._currentFolder}/${s}`);
}

abstract class FsEntryApi extends ApiObject {
  readonly _vpath: string;
  constructor(host: FakeAe, vpath: string) {
    super(host);
    this._vpath = vpath;
    host._lintEmittedPath(vpath, 'File or Folder');
  }
  _path(): string {
    return `file:${this._host._displayPath(this._vpath)}`;
  }
  get absoluteURI(): string {
    return encodePath(this._vpath);
  }
  get fullName(): string {
    return encodePath(this._vpath);
  }
  get fsName(): string {
    if (this._host._os === 'win') {
      const m = /^\/([a-z])(\/.*)?$/.exec(this._vpath);
      if (m) return `${(m[1] as string).toUpperCase()}:${((m[2] as string | undefined) ?? '\\').replace(/\//g, '\\')}`;
    }
    return this._vpath;
  }
  get name(): string {
    return encodePath(virtualBase(this._vpath));
  }
  get displayName(): string {
    return virtualBase(this._vpath);
  }
  get path(): string {
    return encodePath(virtualParent(this._vpath) ?? '/');
  }
  get parent(): FolderApi | null {
    const p = virtualParent(this._vpath);
    return p === null ? null : new FolderApi(this._host, p);
  }
  get relativeURI(): string {
    return encodePath(this._vpath);
  }
  get error(): string {
    return '';
  }
  get alias(): boolean {
    return false;
  }
  get hidden(): boolean {
    return virtualBase(this._vpath).startsWith('.');
  }
  get readonly(): boolean {
    return false;
  }
  getRelativeURI(base?: unknown): string {
    const b = base === undefined ? this._host._currentFolder : resolveScriptPath(this._host, base);
    if (this._vpath.startsWith(`${b}/`)) return encodePath(this._vpath.slice(b.length + 1));
    return encodePath(this._vpath);
  }
  resolve(): FsEntryApi | null {
    return this;
  }
  _refuse(trap: string): never {
    throw new AeError('ReferenceError', PERMISSION_DENIED, trap);
  }
}

export class FileApi extends FsEntryApi {
  _mode: '' | 'r' | 'w' | 'a' | 'e' = '';
  _buf = '';
  _pos = 0;
  _encoding = 'UTF-8';
  _lineFeed = 'Unix';
  _className(): string {
    return 'File';
  }
  get exists(): boolean {
    return this._host._vfs.stat(this._vpath) === 'file';
  }
  get length(): number {
    return this._host._vfs.readFile(this._vpath)?.length ?? 0;
  }
  get encoding(): string {
    return this._encoding;
  }
  set encoding(v: unknown) {
    this._encoding = String(v);
  }
  get lineFeed(): string {
    return this._lineFeed;
  }
  set lineFeed(v: unknown) {
    this._lineFeed = String(v);
  }
  get eof(): boolean {
    return this._pos >= this._buf.length;
  }
  get type(): string {
    return '????';
  }
  get creator(): string {
    return '????';
  }
  get modified(): null {
    return null;
  }
  get created(): null {
    return null;
  }
  _decode(b: Buffer): string {
    const enc = this._encoding.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (enc === 'UTF8') {
      const s = b.toString('utf8');
      return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
    }
    return b.toString('latin1');
  }
  _encode(s: string): Buffer {
    let text = s;
    if (/^windows$/i.test(this._lineFeed)) text = text.replace(/\r?\n/g, '\r\n');
    else if (/^mac/i.test(this._lineFeed)) text = text.replace(/\r?\n/g, '\r');
    const enc = this._encoding.toUpperCase().replace(/[^A-Z0-9]/g, '');
    return enc === 'UTF8' ? Buffer.from(text, 'utf8') : Buffer.from(text, 'latin1');
  }
  open(mode?: unknown): boolean {
    const m = String(mode ?? 'r').charAt(0).toLowerCase();
    const host = this._host;
    if (m === 'r') {
      const data = host._vfs.readFile(this._vpath);
      if (data === null) return false;
      this._mode = 'r';
      this._buf = this._decode(data);
      this._pos = 0;
      return true;
    }
    if (m === 'w' || m === 'a' || m === 'e') {
      if (!host._writePref) {
        // measured p01: the call throws and leaves a 0-byte file behind
        if (host._vfs.stat(this._vpath) === null) host._vfs.writeFile(this._vpath, Buffer.alloc(0), host._now);
        this._refuse('file-write-pref-off');
      }
      const existing = host._vfs.readFile(this._vpath);
      this._mode = m;
      this._buf = m === 'w' ? '' : existing ? this._decode(existing) : '';
      this._pos = m === 'a' ? this._buf.length : 0;
      if (m === 'w') host._vfs.writeFile(this._vpath, Buffer.alloc(0), host._now);
      return true;
    }
    return false;
  }
  close(): boolean {
    if (this._mode === 'w' || this._mode === 'a' || this._mode === 'e') this._host._vfs.writeFile(this._vpath, this._encode(this._buf), this._host._now);
    const was = this._mode !== '';
    this._mode = '';
    return was;
  }
  read(chars?: unknown): string {
    if (this._mode === '') return '';
    const n = chars === undefined ? this._buf.length - this._pos : Math.max(0, Number(chars));
    const s = this._buf.slice(this._pos, this._pos + n);
    this._pos += s.length;
    if (this._mode === 'r' && /\.jsx$/i.test(this._vpath)) this._host._noteScriptRead(this._vpath, s);
    // a data chunk is evaled, and V8 would parse what ExtendScript's parser misreads
    if (this._mode === 'r' && /\.data\.\d{2,}\.jsx$/i.test(this._vpath)) {
      const read = parseLikeExtendScript(s);
      if (read.moved > 0) this._host._trap('literal-parser-misreads', this._vpath, `${read.moved} decimal literal(s) came back another double`);
      return read.text;
    }
    return s;
  }
  readln(): string {
    if (this._mode === '') return '';
    const rest = this._buf.slice(this._pos);
    const m = /\r\n|\n|\r/.exec(rest);
    if (!m) {
      this._pos = this._buf.length;
      return rest;
    }
    this._pos += m.index + m[0].length;
    return rest.slice(0, m.index);
  }
  readch(): string {
    if (this._mode === '' || this._pos >= this._buf.length) return '';
    return this._buf.charAt(this._pos++);
  }
  write(...parts: unknown[]): boolean {
    if (this._mode !== 'w' && this._mode !== 'a' && this._mode !== 'e') return false;
    const s = parts.map((p) => String(p)).join('');
    this._buf = this._buf.slice(0, this._pos) + s + this._buf.slice(this._pos + s.length);
    this._pos += s.length;
    return true;
  }
  writeln(...parts: unknown[]): boolean {
    return this.write(...parts, '\n');
  }
  seek(pos: unknown, mode?: unknown): boolean {
    const p = Number(pos);
    const m = Number(mode ?? 0);
    const base = m === 1 ? this._pos : m === 2 ? this._buf.length : 0;
    this._pos = Math.max(0, Math.min(this._buf.length, base + p));
    return true;
  }
  tell(): number {
    return this._pos;
  }
  remove(): boolean {
    if (!this._host._writePref) this._refuse('file-remove-pref-off');
    return this._host._vfs.remove(this._vpath);
  }
  rename(newName: unknown): boolean {
    if (!this._host._writePref) this._refuse('file-remove-pref-off');
    const data = this._host._vfs.readFile(this._vpath);
    if (data === null) return false;
    const dest = normalizeVirtual(`${virtualParent(this._vpath) ?? '/'}/${decodePath(String(newName))}`);
    this._host._vfs.writeFile(dest, data, this._host._now);
    this._host._vfs.remove(this._vpath);
    return true;
  }
  copy(target: unknown): boolean {
    if (!this._host._writePref) this._refuse('file-write-pref-off');
    const data = this._host._vfs.readFile(this._vpath);
    if (data === null) return false;
    const t = target instanceof FsEntryApi ? target._vpath : resolveScriptPath(this._host, target);
    this._host._vfs.writeFile(t, data, this._host._now);
    return true;
  }
  execute(): boolean {
    return false;
  }
}

export class FolderApi extends FsEntryApi {
  _className(): string {
    return 'Folder';
  }
  get exists(): boolean {
    return this._host._vfs.stat(this._vpath) === 'dir';
  }
  create(): boolean {
    if (this.exists) return true;
    if (!this._host._writePref) this._refuse('folder-create-pref-off');
    this._host._vfs.mkdir(this._vpath);
    return true;
  }
  remove(): boolean {
    if (!this._host._writePref) this._refuse('file-remove-pref-off');
    if (this._host._vfs.list(this._vpath).length > 0) return false;
    return this._host._vfs.remove(this._vpath);
  }
  getFiles(mask?: unknown): FsEntryApi[] {
    const names = this._host._vfs.list(this._vpath);
    let re: RegExp | null = null;
    if (typeof mask === 'string' && mask !== '' && mask !== '*') {
      re = new RegExp(`^${mask.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
    }
    const out: FsEntryApi[] = [];
    for (const n of names) {
      if (re && !re.test(n)) continue;
      const v = normalizeVirtual(`${this._vpath}/${n}`);
      out.push(this._host._vfs.stat(v) === 'dir' ? new FolderApi(this._host, v) : new FileApi(this._host, v));
    }
    return out;
  }
}
