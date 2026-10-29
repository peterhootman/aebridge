// The font index (ARCHITECTURE section 4 fonts row, followup-4): directory scans of the platform's font
// folders, every face of every collection, every fvar named instance, parsed with fontkit from a sparse read
// and cached by (path, mtime, size) so a second run parses only what changed.
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aebHome } from '../shared/home.ts';
import * as fontkit from 'fontkit';
import type { FontkitFont } from 'fontkit';
import type { FontIndex } from '../ir/types.ts';
import { fontDirs, windowsRegistryFonts } from './dirs.ts';
import type { DirOptions, FontDir } from './dirs.ts';
import { readForIndex } from './sfnt.ts';
import type { FontFormat } from './sfnt.ts';
import { styleKey } from './names.ts';

export interface IndexedInstance {
  name: string;
  psName: string | null; // the instance's own PostScript name (fvar postScriptNameID), when the font carries one
  coords: Record<string, number>;
}

export interface IndexedFace {
  // the four FontIndex fields first: family and style are the typographic names (nameID 16 and 17) when the font
  // has them, else the legacy ones (nameID 1 and 2); weight is usWeightClass (or the style's weight when absent)
  file: string;
  faceIndex: number;
  psName: string;
  family: string;
  style: string;
  weight: number;
  italic: boolean;
  legacyFamily: string;
  legacyStyle: string;
  fullName: string;
  prefix: string; // TN5902 prefix source: nameID 25, else 16, else 1 (not yet stripped)
  usWeightClass: number;
  widthClass: number;
  hidden: boolean; // PostScript name starts with '.' (macOS UI faces After Effects does not list)
  format: FontFormat;
  source: FontDir['source'] | 'registry';
  variable?: {
    axes: { tag: string; name: string; min: number; def: number; max: number }[];
    instances: IndexedInstance[];
  };
}

export interface FontIndexEx extends FontIndex {
  faces: IndexedFace[];
  errors: { file: string; error: string }[];
  stats: { files: number; parsed: number; cached: number; ms: number };
}

export interface BuildIndexOptions extends DirOptions {
  dirs?: (string | FontDir)[]; // replaces the platform's folder list
  extraDirs?: (string | FontDir)[]; // scanned after the platform's folders
  files?: string[]; // single files indexed in addition
  // Windows HKCU absolute paths: true reads the registry on win32 (the default there), false skips it, a function
  // supplies the list (tests)
  registry?: boolean | (() => string[]);
  cacheFile?: string | null; // default $AEB_FONT_INDEX or ~/.aeb/font-index.json; null disables the cache
  maxDepth?: number;
}

const FONT_EXT = /\.(ttf|otf|ttc|otc|dfont)$/i;
const CACHE_VERSION = 1;

interface CacheEntry {
  mtimeMs: number;
  size: number;
  faces: IndexedFace[];
  error?: string;
}

interface CacheFile {
  version: number;
  files: Record<string, CacheEntry>;
}

const NAME_KEYS: (string | null)[] = [
  'copyright',
  'fontFamily',
  'fontSubfamily',
  'uniqueSubfamily',
  'fullName',
  'version',
  'postscriptName',
  'trademark',
  'manufacturer',
  'designer',
  'description',
  'vendorURL',
  'designerURL',
  'license',
  'licenseURL',
  null,
  'preferredFamily',
  'preferredSubfamily',
  'compatibleFull',
  'sampleText',
  'postscriptCIDFontName',
  'wwsFamilyName',
  'wwsSubfamilyName',
];

function pickLang(rec: Record<string, string | Uint8Array> | undefined): string | null {
  if (!rec) return null;
  const order = ['en', ...Object.keys(rec)];
  for (const k of order) {
    const v = rec[k];
    if (typeof v === 'string' && v.length) return v;
  }
  for (const k of Object.keys(rec)) {
    const v = rec[k];
    if (v instanceof Uint8Array && v.length) return Buffer.from(v).toString('latin1');
  }
  return null;
}

/** A name table string by numeric nameID (fontkit keys ids below 256 by name and ids from 256 under fontFeatures). */
export function nameById(font: FontkitFont, id: number): string | null {
  let records: FontkitFont['name']['records'] | undefined;
  try {
    records = font.name?.records;
  } catch {
    return null;
  }
  if (!records) return null;
  if (id >= 256) return pickLang(records.fontFeatures?.[id] as Record<string, string | Uint8Array> | undefined);
  const key = NAME_KEYS[id] ?? id;
  return pickLang(records[key] as Record<string, string | Uint8Array> | undefined);
}

function psNameOf(font: FontkitFont): string {
  const v = font.postscriptName;
  if (typeof v === 'string') return v;
  if (v instanceof Uint8Array) return Buffer.from(v).toString('latin1');
  return nameById(font, 6) ?? '';
}

/** fontkit's own faces of a parsed file: one for a single-face font, every face of a TTC or dfont. */
export function facesOf(parsed: ReturnType<typeof fontkit.create>): FontkitFont[] {
  return 'fonts' in parsed && Array.isArray(parsed.fonts) ? parsed.fonts : [parsed as FontkitFont];
}

/** Variable axes and named instances of a face (instances without a name get the face's subfamily). */
export function variationOf(font: FontkitFont): IndexedFace['variable'] | undefined {
  let fvar: FontkitFont['fvar'];
  try {
    fvar = font.fvar;
  } catch {
    return undefined;
  }
  if (!fvar || !fvar.axis || fvar.axis.length === 0) return undefined;
  const axes = fvar.axis.map((a) => ({
    tag: a.axisTag.trim(),
    name: nameById(font, a.axisNameID) ?? a.axisTag.trim(),
    min: a.minValue,
    def: a.defaultValue,
    max: a.maxValue,
  }));
  const instances: IndexedInstance[] = [];
  for (const inst of fvar.instance ?? []) {
    const coords: Record<string, number> = {};
    axes.forEach((a, i) => {
      coords[a.tag] = round4(inst.coord[i] ?? a.def);
    });
    const name = nameById(font, inst.nameID) ?? nameById(font, 2) ?? '';
    const ps = typeof inst.postscriptNameID === 'number' && inst.postscriptNameID !== 0xffff ? nameById(font, inst.postscriptNameID) : null;
    instances.push({ name, psName: ps, coords });
  }
  return { axes, instances };
}

function round4(v: number): number {
  return Math.round(v * 10000) / 10000;
}

/** Index records for every face of one parsed file. */
export function describeFaces(bytes: Uint8Array, file: string, format: FontFormat, source: IndexedFace['source']): IndexedFace[] {
  const parsed = fontkit.create(bytes);
  const out: IndexedFace[] = [];
  facesOf(parsed).forEach((font, faceIndex) => {
    const legacyFamily = nameById(font, 1) ?? '';
    const legacyStyle = nameById(font, 2) ?? 'Regular';
    const family = nameById(font, 16) ?? legacyFamily;
    const style = nameById(font, 17) ?? legacyStyle;
    const psName = psNameOf(font);
    let os2: FontkitFont['OS/2'];
    try {
      os2 = font['OS/2'];
    } catch {
      os2 = undefined;
    }
    let usWeightClass = os2?.usWeightClass ?? 0;
    if (usWeightClass > 0 && usWeightClass < 10) usWeightClass *= 100;
    const key = styleKey(style);
    let macItalic = false;
    try {
      macItalic = Boolean(font.head?.macStyle?.italic);
    } catch {
      macItalic = false;
    }
    const italic = key.italic || Boolean(os2?.fsSelection?.italic) || Boolean(os2?.fsSelection?.oblique) || macItalic;
    const face: IndexedFace = {
      file,
      faceIndex,
      psName,
      family,
      style,
      weight: usWeightClass || key.weight,
      italic,
      legacyFamily,
      legacyStyle,
      fullName: nameById(font, 4) ?? `${family} ${style}`,
      prefix: nameById(font, 25) ?? nameById(font, 16) ?? legacyFamily,
      usWeightClass,
      widthClass: os2?.usWidthClass ?? 5,
      hidden: psName.startsWith('.'),
      format,
      source,
    };
    const variable = variationOf(font);
    if (variable) face.variable = variable;
    out.push(face);
  });
  return out;
}

export function defaultCacheFile(): string {
  return process.env.AEB_FONT_INDEX || path.join(aebHome(), '.aeb', 'font-index.json');
}

function loadCache(file: string | null): CacheFile {
  if (!file) return { version: CACHE_VERSION, files: {} };
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as CacheFile;
    if (parsed && parsed.version === CACHE_VERSION && parsed.files && typeof parsed.files === 'object') return parsed;
  } catch {
    // missing or unreadable cache: start empty
  }
  return { version: CACHE_VERSION, files: {} };
}

function saveCache(file: string | null, cache: CacheFile): void {
  if (!file) return;
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(cache));
    renameSync(tmp, file);
  } catch {
    // a read-only home is not an error; the index is rebuilt next time
  }
}

function asDir(d: string | FontDir): FontDir {
  return typeof d === 'string' ? { dir: d, source: 'custom', recursive: true, dotfiles: false } : d;
}

/** Every candidate font file under one folder (recursive to maxDepth, symlinks followed once by real path). */
function listFonts(d: FontDir, maxDepth: number, seenDirs: Set<string>): string[] {
  const out: string[] = [];
  const stack: { dir: string; depth: number }[] = [{ dir: d.dir, depth: 0 }];
  while (stack.length) {
    const { dir, depth } = stack.pop() as { dir: string; depth: number };
    let real: string;
    try {
      real = realpathSync(dir);
    } catch {
      continue;
    }
    if (seenDirs.has(real)) continue;
    seenDirs.add(real);
    let names: string[];
    try {
      names = readdirSync(dir);
    } catch {
      continue;
    }
    for (const n of names.sort()) {
      if (n.startsWith('.') && !d.dotfiles) continue;
      const p = path.join(dir, n);
      let st;
      try {
        st = statSync(p);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (d.recursive && depth < maxDepth) stack.push({ dir: p, depth: depth + 1 });
      } else if (st.isFile() && (FONT_EXT.test(n) || d.source === 'adobe-fonts')) out.push(p);
    }
  }
  return out;
}

/**
 * Builds the font index (section 4 contract `buildIndex(opts): FontIndex`). The result is a FontIndex with
 * richer face records (IndexedFace), the files that failed to parse and timing. Faces are sorted by file and
 * face index, so two builds over the same folders are identical.
 */
export function buildIndex(opts: BuildIndexOptions = {}): FontIndexEx {
  const t0 = Date.now();
  const platform = opts.platform ?? process.platform;
  const dirs: FontDir[] = (opts.dirs ? opts.dirs.map(asDir) : fontDirs(opts)).concat((opts.extraDirs ?? []).map(asDir));
  const cacheFile = opts.cacheFile === undefined ? defaultCacheFile() : opts.cacheFile;
  const cache = loadCache(cacheFile);
  const next: CacheFile = { version: CACHE_VERSION, files: {} };
  const maxDepth = opts.maxDepth ?? 8;

  const files: { file: string; source: IndexedFace['source'] }[] = [];
  const seenFiles = new Set<string>();
  const seenDirs = new Set<string>();
  const pushFile = (p: string, source: IndexedFace['source']): void => {
    let real: string;
    try {
      real = realpathSync(p);
    } catch {
      return;
    }
    if (seenFiles.has(real)) return;
    seenFiles.add(real);
    files.push({ file: real, source });
  };
  for (const d of dirs) {
    if (!existsSync(d.dir)) continue;
    for (const f of listFonts(d, maxDepth, seenDirs)) pushFile(f, d.source);
  }
  let registry: string[] = [];
  if (typeof opts.registry === 'function') registry = opts.registry();
  else if (opts.registry ?? platform === 'win32') registry = platform === 'win32' ? windowsRegistryFonts() : [];
  for (const f of registry) if (existsSync(f)) pushFile(f, 'registry');
  for (const f of opts.files ?? []) pushFile(f, 'custom');

  const faces: IndexedFace[] = [];
  const errors: { file: string; error: string }[] = [];
  let parsed = 0;
  let cached = 0;
  for (const { file, source } of files) {
    let st;
    try {
      st = statSync(file);
    } catch (e) {
      errors.push({ file, error: (e as Error).message });
      continue;
    }
    const hit = cache.files[file];
    if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) {
      cached++;
      next.files[file] = hit;
      if (hit.error) errors.push({ file, error: hit.error });
      for (const f of hit.faces) faces.push({ ...f, source });
      continue;
    }
    parsed++;
    const entry: CacheEntry = { mtimeMs: st.mtimeMs, size: st.size, faces: [] };
    try {
      const { bytes, format } = readForIndex(file, st.size);
      if (format === 'woff' || format === 'woff2' || format === 'unknown') throw new Error(`not an installable font (${format})`);
      entry.faces = describeFaces(bytes, file, format, source);
    } catch (e) {
      entry.error = (e as Error).message || String(e);
      errors.push({ file, error: entry.error });
    }
    next.files[file] = entry;
    for (const f of entry.faces) faces.push(f);
  }
  saveCache(cacheFile, next);
  faces.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.faceIndex - b.faceIndex));
  return {
    faces,
    scannedAt: new Date().toISOString(),
    dirs: dirs.filter((d) => existsSync(d.dir)).map((d) => d.dir),
    errors,
    stats: { files: files.length, parsed, cached, ms: Date.now() - t0 },
  };
}

let memo: FontIndexEx | null = null;

/** The index of this machine's fonts, built once per process (with the on-disk cache). */
export function defaultIndex(): FontIndexEx {
  if (!memo) memo = buildIndex();
  return memo;
}

/** Drops the per-process index so the next defaultIndex() rescans (tests, long-running servers). */
export function resetDefaultIndex(): void {
  memo = null;
}
