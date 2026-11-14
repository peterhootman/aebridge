// The manifest literal, the exporter config and the entry script (ARCHITECTURE.md sections 6.1 and 6.7).
//
// AEB_MANIFEST is one ES3 object literal and the only thing the runtime reads at run time (it has no JSON parser and
// cannot read calibration.json): buildId, aeTarget, mode, name, chunks (file, bytes, sha8), assets, presets, options and
// calibration, one entry per measured <major.minor>-<os> plus 'default'. The runtime picks the entry by the live
// app.version and $.os and runs in conservative mode on 'default'.
// One addition the spec leaves open: options.frames, the comp frames the runtime saves as EVIDENCE/frame-<n>.png and that
// README-RUN.txt lists for the manual path (section 6.8 says "the listed frames" without naming where the list lives).
import { createHash } from 'node:crypto';
import { CALIBRATION, get as calibrationGet, targets as calibrationTargets } from '../calibration.ts';
import { varStatement } from './escape.ts';

export interface ManifestChunk {
  file: string;
  bytes: number;
  sha8: string;
}
export interface ManifestAsset {
  id: string; // img_<sha16>
  file: string; // assets/img_<sha16>.<ext>
  sha16: string;
  bytes: number;
  w: number;
  h: number;
  alpha: 'STRAIGHT' | 'PREMULTIPLIED' | 'IGNORE';
}
export interface ManifestPreset {
  sha: string;
  file: string;
  kind: 'fill' | 'stroke';
}
export interface ManifestOptions {
  rollback: boolean;
  stopOnError: boolean;
  assumeDefaults: boolean;
  evidenceAep: boolean;
  channel: 'auto' | 'file' | 'folders';
  anyProject: boolean;
  frames: number[];
  finalAlert: boolean; // 20-log's closing alert (6.1; default false: a modal would hold an `aeb ae run` launch)
}
export interface CalibrationEntryLiteral {
  commands: { deselectAll: number | null; layerStyles: (number | null)[] };
  blurMultiplier: number | null;
  bgBlurMultiplier: number | null;
  shadowSoftnessMultiplier: number | null;
  styleShadowOpacityScale: number | null;
  dropShadowOpacityScale: number | null;
  fillOpacityScale: number | null;
  limits: {
    chunkBytes: number | null;
    lineChars: number | null;
    folderChunkChars: number | null;
    evidenceMaxBytes: number | null;
    pageChars: number | null;
    maxDepth: number | null;
  };
  measured: string[];
}
export interface ManifestLiteral {
  buildId: string;
  aeTarget: string;
  mode: 'new' | 'update';
  // an update's: the build every comp's `aeb` marker must hold before the run writes anything (BUILD_ID_MISMATCH), and the one setBuildId replaces
  base?: string;
  name: string;
  chunks: ManifestChunk[];
  assets: ManifestAsset[];
  presets: ManifestPreset[];
  options: ManifestOptions;
  calibration: Record<string, CalibrationEntryLiteral>;
}

// Layer-style command order: Drop Shadow 9000 .. Stroke 9008 (section 6.6; matchnames.json style group names).
export const LAYER_STYLE_ORDER = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevelEmboss', 'chromeFX', 'solidFill', 'gradientFill', 'frameFX'] as const;

function lookupCal(name: string, target: string | null): { value: number | null; measured: boolean } {
  if (target === null) {
    const e = CALIBRATION.entries[`${name}@default`];
    return { value: typeof e?.value === 'number' ? e.value : null, measured: false };
  }
  const dash = target.lastIndexOf('-');
  try {
    const r = calibrationGet(name, target.slice(0, dash), target.slice(dash + 1));
    return { value: typeof r.value === 'number' ? r.value : null, measured: r.measured };
  } catch {
    return { value: null, measured: false };
  }
}

/** One AEB_MANIFEST.calibration entry: a measured target ('26.5-mac') or null for 'default'. */
export function calibrationEntry(target: string | null): CalibrationEntryLiteral {
  const measured: string[] = [];
  const pick = (name: string, as: string): number | null => {
    const r = lookupCal(name, target);
    if (r.measured) measured.push(as);
    return r.value;
  };
  const deselectAll = pick('commands.deselectAll', 'commands.deselectAll');
  const styles = LAYER_STYLE_ORDER.map((s) => lookupCal(`commands.layerStyles.${s}`, target));
  if (styles.every((s) => s.measured)) measured.push('commands.layerStyles');
  return {
    commands: { deselectAll, layerStyles: styles.map((s) => s.value) },
    blurMultiplier: pick('effects.blurMultiplier', 'blurMultiplier'),
    bgBlurMultiplier: pick('effects.bgBlurMultiplier', 'bgBlurMultiplier'),
    shadowSoftnessMultiplier: pick('effects.shadowSoftnessMultiplier', 'shadowSoftnessMultiplier'),
    styleShadowOpacityScale: pick('styles.shadowOpacityScale', 'styleShadowOpacityScale'),
    dropShadowOpacityScale: pick('effects.dropShadowOpacityScale', 'dropShadowOpacityScale'),
    fillOpacityScale: pick('effects.fillOpacityScale', 'fillOpacityScale'),
    limits: {
      chunkBytes: pick('runtime.chunkBytes', 'limits.chunkBytes'),
      lineChars: pick('runtime.lineChars', 'limits.lineChars'),
      folderChunkChars: pick('runtime.folderChunkChars', 'limits.folderChunkChars'),
      evidenceMaxBytes: pick('runtime.evidenceMaxBytes', 'limits.evidenceMaxBytes'),
      pageChars: pick('runtime.pageChars', 'limits.pageChars'),
      maxDepth: pick('runtime.maxDepth', 'limits.maxDepth'),
    },
    measured,
  };
}

/** Every calibration entry the bundle embeds: one per measured target plus 'default' (section 6.7). */
export function calibrationEntries(): Record<string, CalibrationEntryLiteral> {
  const out: Record<string, CalibrationEntryLiteral> = {};
  for (const t of calibrationTargets()) out[t] = calibrationEntry(t);
  out['default'] = calibrationEntry(null);
  return out;
}

export function sha256hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

export function manifestChunk(file: string, text: string): ManifestChunk {
  return { file, bytes: Buffer.byteLength(text, 'latin1'), sha8: sha256hex(Buffer.from(text, 'latin1')).slice(0, 8) };
}

/** `<name>.manifest.jsx`: var AEB_MANIFEST = {...}; (AST-gated like a chunk). */
export function manifestText(m: ManifestLiteral, lineChars = 2000): string {
  return varStatement('AEB_MANIFEST', m, { lineChars });
}

export interface ExportConfig {
  buildId: string;
  manifest: string;
  scope: 'full' | 'delta';
  full: boolean;
  channel: 'file' | 'folders' | 'pages';
  groupAttrs: boolean; // the Mask Atom attributes go out with the export (P3-17)
  rootTokens: string[]; // the identity tokens of the build's comps: a comp whose comment holds one is a root, whatever its marker says (P3-31)
}

/** `aeb-export.config.jsx`: var AEB_EXPORT = {...}; #included by the exporter (section 6.1). */
export function exportConfigText(c: ExportConfig, lineChars = 2000): string {
  return varStatement('AEB_EXPORT', c, { lineChars });
}

// The runtime lib files every bundle ships under lib/: the shim (indexOf, map, forEach, filter, Object.keys, trim), the
// ASCII stringifier and the evidence channel the interpreter calls, then the interpreter.
export const LIB_ORDER = ['es3-shim.jsx', 'aeb-stringify.jsx', 'aeb-evidence.jsx', 'aeb-runtime.jsx'] as const;

// The libs the entry #includes, in order. The shim is shipped but never included: it assigns enumerable members to
// Array.prototype, Object and String.prototype, AE's main engine keeps globals for the whole session, and nothing in the
// runtime or the exporter needs it (every .indexOf there is on a string), so including it would change for-in over
// arrays in every other script the animator runs afterwards.
export const ENTRY_LIBS = ['aeb-stringify.jsx', 'aeb-evidence.jsx', 'aeb-runtime.jsx'] as const;

/**
 * `<name>.jsx`: includes the lib files present and the manifest, then AEB.main(AEB_MANIFEST). Data chunks are not
 * included: the runtime evaluates each chunk named in AEB_MANIFEST after checking its byte length (sections 6.3, 15).
 * Every name passed here comes from slug.ts or a fixed list, never from data.
 */
export function entryText(opts: { name: string; buildId: string; libs: readonly string[]; entry?: string }): string {
  for (const f of [...opts.libs, opts.name, ...(opts.entry !== undefined ? [opts.entry] : [])]) {
    if (!/^[A-Za-z0-9._-]+$/.test(f)) throw new Error(`entryText: refusing file name ${JSON.stringify(f)}`);
  }
  if (!/^[0-9A-Z]{26}$/.test(opts.buildId) && !/^[A-Za-z0-9_-]{1,64}$/.test(opts.buildId)) throw new Error('entryText: bad buildId');
  const lines = [
    `// ${opts.entry ?? opts.name}.jsx: aebridge ${opts.entry !== undefined ? 'update' : 'build'} ${opts.buildId}. Run it with File > Scripts > Run Script File; keep this folder together.`,
    '// Generated; do not edit. Data chunks are listed in the manifest and evaluated by the runtime after a byte-length check.',
    ...opts.libs.map((f) => `#include "lib/${f}"`),
    `#include "${opts.name}.manifest.jsx"`,
    'AEB.main(AEB_MANIFEST);',
    '',
  ];
  return lines.join('\n');
}
