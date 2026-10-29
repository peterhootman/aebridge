// calibration.json lookups: blur multipliers, shadow opacity scales, spring placeholders, command ids and runtime
// limits per <major.minor>-<os>, each entry tagged measured (from a committed probe run) or default. Section 3.3
// names the runtime limits; section 6.7 says what a default entry means at build time (conservative mode and a
// CALIBRATION_DEFAULT report line).
import { createHash } from 'node:crypto';
import table from '../calibration.json' with { type: 'json' };

export type CalibrationTag = 'measured' | 'default';
// run: the number is what the probe ran or read; lookup: read from a table the probe produced; inferred and bound: derived
// from a probe, not run as such (read as unmeasured); tuned: chosen within the probe's measurements by live builds against
// a fixture where no single fitted value holds (read as measured; its note names the tuning and the held-out check)
export type CalibrationBasis = 'run' | 'lookup' | 'inferred' | 'bound' | 'tuned';

export interface CalibrationEntry {
  value: unknown;
  tag: CalibrationTag;
  basis?: CalibrationBasis; // measured entries only: how the number relates to what the probe ran
  probe?: string;
  source?: string;
  note?: string;
}

export interface CalibrationTable {
  version: number;
  generated: string;
  conventions: Record<string, string>;
  entries: Record<string, CalibrationEntry>;
}

export interface CalibrationResult {
  value: unknown;
  measured: boolean; // true only when the target's own entry exists, is tagged measured and its basis is run or lookup (isMeasured)
  entry: string; // the target key used ('26.5-mac') or 'default'
  key: string; // the full entries key that answered
  basis?: CalibrationBasis;
  source?: string;
  note?: string;
}

export const CALIBRATION: CalibrationTable = table as unknown as CalibrationTable;
export const CALIBRATION_FILE = 'calibration.json';

const names = new Set<string>();
for (const key of Object.keys(CALIBRATION.entries)) {
  const at = key.lastIndexOf('@');
  if (at <= 0 || at === key.length - 1) throw new Error(`calibration.json: key ${key} is not <name>@<target>`);
  names.add(key.slice(0, at));
}

export class CalibrationError extends Error {
  readonly key: string;
  constructor(key: string, message: string) {
    super(message);
    this.name = 'CalibrationError';
    this.key = key;
  }
}

/** '26.5x89', '26.5.1', 26.5 or '26' to the major.minor the table is keyed by. */
export function normalizeVersion(aeVersion: string | number): string {
  const s = String(aeVersion).trim();
  const m = /^(\d+)(?:\.(\d+))?/.exec(s);
  if (!m) throw new CalibrationError(s, `cannot read an AE version from ${JSON.stringify(s)}`);
  return `${m[1]}.${m[2] ?? '0'}`;
}

/** 'mac', 'win', 'darwin', 'win32', or an ExtendScript $.os string, to the mac | win token the table uses. */
export function normalizeOs(os: string): string {
  const s = os.trim().toLowerCase();
  if (/^(mac|darwin|macintosh)/.test(s)) return 'mac';
  if (/^win/.test(s)) return 'win';
  return s;
}

/** The target key for a version and OS: '26.5-mac'. */
export function targetKey(aeVersion: string | number, os: string): string {
  return `${normalizeVersion(aeVersion)}-${normalizeOs(os)}`;
}

/**
 * Whether an entry counts as measured: tagged measured AND the number is what the probe ran or read ('run',
 * 'lookup', or no basis recorded), or was tuned by live builds within what the probe measured ('tuned'). A measured-tag entry whose basis is 'inferred' or 'bound' (3.3: chunkBytes and
 * lineChars inferred from p08, evidenceMaxBytes and maxDepth bounds, the executeCommand preset rate inferred) keeps
 * its value for the target but reads as unmeasured, so 6.7's conservative-mode rule is not bypassed by it.
 */
export function isMeasured(e: Pick<CalibrationEntry, 'tag' | 'basis'>): boolean {
  return e.tag === 'measured' && (e.basis === undefined || e.basis === 'run' || e.basis === 'lookup' || e.basis === 'tuned');
}

/**
 * The calibration value for a key on a target. The target's own entry wins; otherwise the default entry answers
 * with measured false. Throws when the name has no entry at all, so a typo never reads as a default.
 */
export function get(key: string, aeVersion: string | number, os: string): CalibrationResult {
  const target = targetKey(aeVersion, os);
  const own = CALIBRATION.entries[`${key}@${target}`];
  if (own) {
    const r: CalibrationResult = { value: own.value, measured: isMeasured(own), entry: target, key: `${key}@${target}` };
    if (own.basis !== undefined) r.basis = own.basis;
    if (own.source !== undefined) r.source = own.source;
    if (own.note !== undefined) r.note = own.note;
    return r;
  }
  const def = CALIBRATION.entries[`${key}@default`];
  if (def) {
    const r: CalibrationResult = { value: def.value, measured: false, entry: 'default', key: `${key}@default` };
    if (def.source !== undefined) r.source = def.source;
    if (def.note !== undefined) r.note = def.note;
    return r;
  }
  if (names.has(key)) {
    throw new CalibrationError(key, `calibration.json has ${key} for other targets but no ${key}@default entry`);
  }
  throw new CalibrationError(key, `calibration.json has no entry named ${JSON.stringify(key)}`);
}

/** Every entry name (without the @target suffix), sorted. */
export function keys(): string[] {
  return [...names].sort();
}

/** Every measured target present in the table ('26.5-mac', ...), sorted. */
export function targets(): string[] {
  const t = new Set<string>();
  for (const key of Object.keys(CALIBRATION.entries)) {
    const suffix = key.slice(key.lastIndexOf('@') + 1);
    if (suffix !== 'default') t.add(suffix);
  }
  return [...t].sort();
}

/** Resolve every name for one target (what buildAe embeds as one AEB_MANIFEST.calibration entry). */
export function resolveAll(aeVersion: string | number, os: string): Record<string, CalibrationResult> {
  const out: Record<string, CalibrationResult> = {};
  for (const name of keys()) {
    try {
      out[name] = get(name, aeVersion, os);
    } catch (err) {
      // names with target entries but no default: surface them as unmeasured nulls rather than hiding them
      if (!(err instanceof CalibrationError)) throw err;
      out[name] = { value: null, measured: false, entry: 'default', key: `${name}@default`, note: err.message };
    }
  }
  return out;
}

function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`)
    .join(',')}}`;
}

/** sha256 of the table's canonical form (sorted keys), for CalibrationRef.sha256; stable across bundling. */
export function tableDigest(): string {
  return createHash('sha256').update(canonical(CALIBRATION)).digest('hex');
}

/** A CalibrationRef for an IR document from the keys it consumed without a measured entry. */
export function calibrationRef(assumed: string[]): { file: string; sha256: string; assumed: string[] } {
  return { file: CALIBRATION_FILE, sha256: tableDigest(), assumed: [...new Set(assumed)].sort() };
}

/**
 * The build-time rates of section 6.3 (runtime.msPerShapeLayer, msPerTextLayer, msPerPreset, msPerPayloadMB: the
 * conservative p09 figures with the comp open in the viewer), with the measured 26.5 values where a key is missing. One
 * source for the bundle's REPORT.md and the importer's LAYER_BUDGET_WARN.
 */
export function buildRates(aeTarget: string | number = '26.5', os = 'mac'): { msPerShapeLayer: number; msPerTextLayer: number; msPerPreset: number; msPerPayloadMB: number } {
  const n = (key: string, fallback: number): number => {
    try {
      const v = get(key, aeTarget, os).value;
      return typeof v === 'number' ? v : fallback;
    } catch {
      return fallback;
    }
  };
  return {
    msPerShapeLayer: n('runtime.msPerShapeLayer', 25),
    msPerTextLayer: n('runtime.msPerTextLayer', 95),
    msPerPreset: n('runtime.msPerPreset', 264),
    msPerPayloadMB: n('runtime.msPerPayloadMB', 1500),
  };
}
