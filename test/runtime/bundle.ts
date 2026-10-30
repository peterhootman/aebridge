// Test helpers: a minimal handoff bundle for the mock AE, built the way section 6.3 describes: the payload is
// src/build's own toBuildDoc (identity tokens, the aeb markers and the defs come from the emitter, as in a real
// build), cut into one chunk 00 and one comps chunk; and the folder-channel decoder (the same rule as
// src/ae/rifx.ts readChannel).
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { MockAE } from './mock-ae.ts';
import { toBuildDoc } from '../../src/build/build-doc.ts';
import type { AeirProject } from '../../src/ir/types.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
export const repo = path.resolve(here, '..', '..');
export const dist = path.join(repo, 'runtime', 'dist');

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

// Every code point above 0x7E as \uXXXX, so the chunk is ASCII (U+2028 and U+2029 included, which the AST
// gate rejects in emitted files; the fixture has none).
export function asciiLiteral(v: unknown): string {
  return JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

const DROP_EVERYWHERE = new Set(['origin', 'authored', 'baked']);
const DROP_ON_KEYS = new Set(['easeIn', 'easeOut', 'to', 'ti']);

// The BuildDoc reduction of section 6.3 on a plain JSON tree: origin, authored and baked removed everywhere,
// the handle fields removed from keyframes only (the ae block keeps its own easeIn and easeOut lists).
export function strip(doc: Json): Json {
  if (Array.isArray(doc)) return doc.map(strip);
  if (doc && typeof doc === 'object') {
    const isKey = 't' in doc && 'v' in doc;
    const out: { [k: string]: Json } = {};
    for (const [k, v] of Object.entries(doc)) {
      if (DROP_EVERYWHERE.has(k)) continue;
      if (isKey && DROP_ON_KEYS.has(k)) continue;
      out[k] = strip(v);
    }
    return out;
  }
  return doc;
}

export interface BundleOptions {
  dir?: string;
  options?: Record<string, unknown>;
  calibrationKey?: string;
  exportConfig?: Record<string, unknown> | null;
  /** Bundle files to leave out (assets/..., presets/...), to exercise the missing-file paths. */
  omit?: string[];
  /** Writes EVIDENCE/.unattended into the bundle, as `aeb ae run` does before it launches. */
  unattended?: boolean;
  /** The text written for an image asset (the mock reads 'PNG <w> <h>'); default from the asset's w and h. */
  assetText?: (asset: { path: string; w?: number; h?: number }) => string;
}

export interface Bundle {
  dir: string;
  name: string;
  manifestLiteral: string;
  /** The BuildDoc the chunks hold (asset and preset paths are bundle-relative). */
  doc: Record<string, Json>;
}

export function calibrationEntry(measured: boolean): Record<string, unknown> {
  return {
    commands: { deselectAll: 2004, layerStyles: [9000, 9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008] },
    blurMultiplier: 4,
    bgBlurMultiplier: 2,
    styleShadowOpacityScale: 1,
    limits: { chunkBytes: 262144, lineChars: 2000, folderChunkChars: 200, evidenceMaxBytes: 524288, pageChars: 30720, maxDepth: 400 },
    measured: measured ? ['commands', 'limits.folderChunkChars', 'limits.chunkBytes'] : [],
  };
}

// Writes the runtime, the libs, the chunks, the export config and an empty EVIDENCE/ into the mock's files.
export function installBundle(ae: MockAE, ir: Record<string, Json>, opts: BundleOptions = {}): Bundle {
  const buildId = '01JBUILD0000000000000PHASE';
  const doc = strip(toBuildDoc(ir as unknown as AeirProject, { buildId }) as unknown as Json) as { [k: string]: Json };
  const meta = doc['meta'] as { [k: string]: Json };
  const name = String(meta['name']);
  const dir = opts.dir ?? `/handoff/${name}-01`;
  const chunk00 = { meta, folders: doc['folders'], footage: doc['footage'], fonts: doc['fonts'], assets: doc['assets'], presets: doc['presets'], defs: doc['defs'] };
  const chunk01 = { comps: doc['comps'] };
  const files = [
    { file: `${name}.data.00.jsx`, text: `var AEB_DATA_00 = ${asciiLiteral(chunk00)};\n` },
    { file: `${name}.data.01.jsx`, text: `var AEB_DATA_01 = ${asciiLiteral(chunk01)};\n` },
  ];
  for (const f of files) ae.vfs.write(`${dir}/${f.file}`, f.text);
  for (const lib of ['es3-shim.jsx', 'aeb-stringify.jsx', 'aeb-evidence.jsx']) {
    ae.vfs.write(`${dir}/lib/${lib}`, readFileSync(path.join(dist, 'lib', lib), 'latin1'));
  }
  ae.vfs.write(`${dir}/lib/aeb-runtime.jsx`, readFileSync(path.join(dist, 'aeb-runtime.jsx'), 'latin1'));
  ae.vfs.write(`${dir}/aeb-export.jsx`, readFileSync(path.join(dist, 'aeb-export.jsx'), 'latin1'));
  if (opts.exportConfig !== null) {
    const cfg = opts.exportConfig ?? { buildId, manifest: `${name}.manifest.jsx`, scope: 'full', full: true, channel: 'folders' };
    ae.vfs.write(`${dir}/aeb-export.config.jsx`, `var AEB_EXPORT = ${asciiLiteral(cfg)};\n`);
  }
  ae.vfs.addDir(`${dir}/EVIDENCE`);
  if (opts.unattended) ae.vfs.write(`${dir}/EVIDENCE/.unattended`, '');
  // the files buildAe copies into the bundle: images under assets/, generated presets under presets/
  const omit = new Set(opts.omit ?? []);
  const assets = (doc['assets'] as { id: string; kind: string; path: string; sha256: string; w?: number; h?: number }[]) ?? [];
  const presets = (doc['presets'] as { sha: string; file: string; kind: string }[]) ?? [];
  for (const a of assets) {
    if (a.kind !== 'image' || omit.has(a.path)) continue;
    ae.vfs.write(`${dir}/${a.path}`, opts.assetText ? opts.assetText(a) : `PNG ${a.w ?? 100} ${a.h ?? 100} alpha`);
  }
  for (const p of presets) if (!omit.has(p.file)) ae.vfs.write(`${dir}/${p.file}`, `RIFX FaFX ${p.kind} ${p.sha}`);
  const calibration: Record<string, unknown> = { default: calibrationEntry(false) };
  calibration[opts.calibrationKey ?? '26.5-mac'] = calibrationEntry(true);
  const manifest = {
    buildId,
    aeTarget: '26.5',
    mode: 'new',
    name,
    chunks: files.map((f) => ({ file: f.file, bytes: f.text.length, sha8: '00000000' })),
    assets: assets.filter((a) => a.kind === 'image').map((a) => ({ id: 'img_' + a.sha256.slice(0, 16), file: a.path, sha16: a.sha256.slice(0, 16), bytes: 0, w: a.w ?? 0, h: a.h ?? 0, alpha: 'STRAIGHT' })),
    presets: presets.map((p) => ({ sha: p.sha, file: p.file, kind: p.kind })),
    options: { rollback: false, stopOnError: false, assumeDefaults: false, evidenceAep: true, channel: 'auto', anyProject: false, ...(opts.options ?? {}) },
    calibration,
  };
  const manifestLiteral = `var AEB_MANIFEST = ${asciiLiteral(manifest)};\n`;
  ae.vfs.write(`${dir}/${name}.manifest.jsx`, manifestLiteral);
  return { dir, name, manifestLiteral, doc };
}

// What the entry script does: include the libs (not the shim, to prove the runtime does not need it), the
// runtime and the manifest, then AEB.main(AEB_MANIFEST).
export function runBuild(ae: MockAE, b: Bundle): Record<string, unknown> {
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  ae.runFile(`${b.dir}/lib/aeb-evidence.jsx`);
  ae.runFile(`${b.dir}/lib/aeb-runtime.jsx`);
  ae.runFile(`${b.dir}/${b.name}.manifest.jsx`);
  const status = ae.run('AEB.main(AEB_MANIFEST)');
  if (typeof status !== 'string' || !status.startsWith('aebridge ')) throw new Error('AEB.main must return its status line');
  return ae.run('AEB.lastRun') as Record<string, unknown>;
}

// Reassembles one channel name from a saved project's folder names (rifx readChannel's rule).
export function decodeChannel(folders: string[], name: string): string {
  const parts = new Map<number, string>();
  let count: number | null = null;
  for (const f of folders) {
    const m = /^(AEB|PROBE):([^:]+):(\d{3,}|END):([\s\S]*)$/.exec(f);
    if (!m || m[2] !== name) continue;
    if (m[3] === 'END') count = Number(m[4]);
    else parts.set(Number(m[3]), m[4]!);
  }
  if (count === null) throw new Error(`no END marker for ${name}`);
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const p = parts.get(i);
    if (p === undefined) throw new Error(`${name}: chunk ${i} missing`);
    out.push(p);
  }
  return out.join('');
}

export function loadFixture(): Record<string, Json> {
  return JSON.parse(readFileSync(path.join(repo, 'test', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as Record<string, Json>;
}
