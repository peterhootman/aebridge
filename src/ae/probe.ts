// Probe runner and probe ingest (ARCHITECTURE 12 item 4, 16 and 18; `aeb probe run <name>` / `aeb probe ingest`).
//
// probe(name) runs one committed probe (or every script sharing a prefix, `p08`) through the launcher, one at a
// time, stopping at the first failure as the suite's run_rest.sh did. The probe scripts are the 2026-10-27 suite
// under probes/ae-26.5-macos/scripts, unchanged; only scripts/evidence.jsx carries absolute output folders (the
// suite's own scratch paths), so each run is staged into a fresh temporary folder: the probe copied verbatim, a
// copy of evidence.jsx whose PROBE.outDir and PROBE.dataDir literals point at the staging results folder and the
// suite's data folder, and a `data` link so `#include "../data/..."` still resolves. After the run the probe's
// saved .aep is read back through rifx.ts (the PROBE: folder-name channel) and everything the probe wrote is
// copied into probes/results/<major.minor>-<os>/ with <name>.json beside it, the target taken from the payload's
// own app_version.
//
// ingest() reads one target's committed measurements and reports, row by row, which calibration.json entries and
// matchnames.json rows they confirm, then (unless dryRun) writes what they newly measure: a measured
// <name>@<target> calibration entry for every checked name the target has no entry for yet (the derived value when
// the check reads one, else the confirmed reference value), and evidence 'measured' on every matchnames.json row
// the target's matchname-tables.md confirms. An existing measured entry is never overwritten: a disagreement is
// PROBE_ROW_CONTRADICTED. It writes probes/results/<target>/ingest-report.json. ingestAll() does this for every
// target folder under probes/results/ that holds probe results, plus the original 26.5 suite
// (probes/ae-26.5-macos/results) for 26.5-mac while that suite has not been moved under probes/results/26.5-mac.
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import os from 'node:os';
import path from 'node:path';
import type { ReportItem } from '../ir/types.ts';
import { normalizeOs, targetKey } from '../calibration.ts';
import { esStringLiteral, LaunchError, run, type RunOptions, type RunResult } from './launch.ts';
import { readChannel, readGradients, walkRifx, RifxError } from './rifx.ts';

export const SUITE = path.join('probes', 'ae-26.5-macos');
/** Variants the measured p08 gate skipped (the 5 MB run already took 115 to 156 s per method). */
export const SKIPPED_BY_DEFAULT = /_(20|50)mb\.jsx$/;

/** The repository root: the folder holding calibration.json and probes/, searched from the module, then the cwd. */
export function repoRoot(): string {
  const starts: string[] = [];
  if (typeof __dirname === 'string' && __dirname.length > 0) starts.push(__dirname);
  const meta = import.meta as { dirname?: string };
  if (typeof meta.dirname === 'string') starts.push(meta.dirname);
  starts.push(process.cwd());
  for (const s of starts) {
    let dir = path.resolve(s);
    for (;;) {
      if (existsSync(path.join(dir, 'calibration.json')) && existsSync(path.join(dir, 'probes'))) return dir;
      const up = path.dirname(dir);
      if (up === dir) break;
      dir = up;
    }
  }
  return process.cwd();
}

// ---------------------------------------------------------------------------------------------------------------
// probe(name)

export interface ProbeOptions extends Omit<RunOptions, 'reserved'> {
  root?: string;
  /** Default <root>/probes/ae-26.5-macos. */
  suiteDir?: string;
  /** Default <root>/probes/results. */
  outRoot?: string;
  /** Run the 20 MB and 50 MB p08 variants too. */
  includeSkipped?: boolean;
  /** Keep the staging folder (default: removed after a successful copy). */
  keepStaging?: boolean;
  /** Injectable launcher (tests). */
  runner?: (entry: string, opts: RunOptions) => Promise<RunResult>;
}

export interface ProbeScriptRun {
  name: string;
  script: string;
  staged: string;
  run: RunResult | null;
  payload: Record<string, unknown> | null;
  target: string | null;
  outDir: string | null;
  written: string[];
  report: ReportItem[];
}

export interface ProbeRun {
  name: string;
  ok: boolean;
  scripts: ProbeScriptRun[];
  report: ReportItem[];
}

/** The probe scripts a name stands for: a .jsx path, probes/<name>.jsx, an exact suite script, or a prefix. */
export function resolveProbe(name: string, opts: { root?: string; suiteDir?: string; includeSkipped?: boolean } = {}): string[] {
  const root = opts.root ?? repoRoot();
  const suite = opts.suiteDir ?? path.join(root, SUITE);
  const scripts = path.join(suite, 'scripts');
  if (name.endsWith('.jsx') && existsSync(path.resolve(name))) return [path.resolve(name)];
  const direct = path.join(root, 'probes', `${name}.jsx`);
  if (existsSync(direct)) return [direct];
  const exact = path.join(scripts, `${name}.jsx`);
  if (existsSync(exact) && name !== 'evidence') return [exact];
  let names: string[] = [];
  try {
    names = readdirSync(scripts);
  } catch {
    /* no suite */
  }
  const matches = names
    .filter((f) => f.endsWith('.jsx') && f !== 'evidence.jsx' && f.startsWith(`${name}_`))
    .filter((f) => opts.includeSkipped || !SKIPPED_BY_DEFAULT.test(f))
    .sort();
  if (matches.length === 0) throw new Error(`no probe named ${name} (looked for probes/${name}.jsx and ${path.relative(root, scripts)}/${name}[_*].jsx)`);
  return matches.map((f) => path.join(scripts, f));
}

/** Rewrites the two absolute folder literals in evidence.jsx; throws when either is missing. */
export function rewriteEvidence(text: string, outDir: string, dataDir: string): string {
  let n = 0;
  const out = text
    .replace(/^(\s*outDir:\s*)"(?:[^"\\]|\\.)*"/m, (_m, lead: string) => {
      n++;
      return lead + esStringLiteral(outDir);
    })
    .replace(/^(\s*dataDir:\s*)"(?:[^"\\]|\\.)*"/m, (_m, lead: string) => {
      n++;
      return lead + esStringLiteral(dataDir);
    });
  if (n !== 2) throw new Error('evidence.jsx: could not find the PROBE outDir and dataDir literals to stage');
  return out;
}

/** Stages one probe: scripts/<probe>.jsx, scripts/evidence.jsx (rewritten), data -> the suite's data, results/. */
export function stageProbe(script: string, suiteDir: string, stagingDir: string): { script: string; resultsDir: string } {
  const scriptsDir = path.join(stagingDir, 'scripts');
  const resultsDir = path.join(stagingDir, 'results');
  mkdirSync(scriptsDir, { recursive: true });
  mkdirSync(resultsDir, { recursive: true });
  const dataDir = path.join(suiteDir, 'data');
  if (!existsSync(path.join(stagingDir, 'data'))) symlinkSync(dataDir, path.join(stagingDir, 'data'), 'dir');
  const evidenceSrc = path.join(path.dirname(script), 'evidence.jsx');
  const evidence = existsSync(evidenceSrc) ? evidenceSrc : path.join(suiteDir, 'scripts', 'evidence.jsx');
  const staged = rewriteEvidence(readFileSync(evidence, 'latin1'), resultsDir, dataDir);
  writeFileSync(path.join(scriptsDir, 'evidence.jsx'), staged, 'ascii');
  const target = path.join(scriptsDir, path.basename(script));
  copyFileSync(script, target);
  return { script: target, resultsDir };
}

function probeItem(level: ReportItem['level'], code: string, message: string, data?: unknown): ReportItem {
  return { level, code, stage: 'probe', message, ...(data === undefined ? {} : { data }) };
}

/**
 * Reads a probe's saved project back and files its outputs under <outRoot>/<target>/: every file the probe wrote
 * into the staging results folder, plus <name>.json (the reassembled payload, indented one space as extract.mjs
 * wrote it) and <name>.gradients.json when the project holds Grad Colors streams.
 */
export function collectProbe(name: string, resultsDir: string, outRoot: string, platform: NodeJS.Platform): Omit<ProbeScriptRun, 'script' | 'staged' | 'run'> {
  const report: ReportItem[] = [];
  const aep = path.join(resultsDir, `${name}.aep`);
  if (!existsSync(aep)) {
    report.push(probeItem('error', 'PROBE_FAILED', `${name}: no ${name}.aep was saved; the probe did not reach PROBE.end() (see the osascript output)`));
    return { name, payload: null, target: null, outDir: null, written: [], report };
  }
  const buf = readFileSync(aep);
  let payload: Record<string, unknown>;
  let gradients;
  try {
    const chunks = walkRifx(buf);
    const channel = readChannel(chunks);
    const entry = channel[name] ?? (Object.keys(channel).length === 1 ? channel[Object.keys(channel)[0] as string] : undefined);
    if (!entry) throw new Error(`no PROBE:${name} payload in the saved project (found: ${Object.keys(channel).join(', ') || 'none'})`);
    payload = JSON.parse(entry.text) as Record<string, unknown>;
    gradients = readGradients(chunks);
  } catch (e) {
    const code = e instanceof RifxError ? e.code : 'PARSE';
    report.push(probeItem('error', 'PROBE_FAILED', `${name}: the saved project could not be read back (${code}): ${(e as Error).message}`));
    return { name, payload: null, target: null, outDir: null, written: [], report };
  }
  const version = typeof payload['app_version'] === 'string' ? payload['app_version'] : null;
  const osName = typeof payload['os'] === 'string' ? payload['os'] : platform;
  const target = version ? targetKey(version, normalizeOs(osName)) : `unknown-${normalizeOs(platform)}`;
  if (!version) report.push(probeItem('warn', 'PROBE_FAILED', `${name}: the payload carries no app_version; filed under ${target}`));
  const outDir = path.join(outRoot, target);
  mkdirSync(outDir, { recursive: true });
  const written: string[] = [];
  for (const f of readdirSync(resultsDir)) {
    const src = path.join(resultsDir, f);
    if (!statSync(src).isFile()) continue;
    copyFileSync(src, path.join(outDir, f));
    written.push(path.join(outDir, f));
  }
  const jsonPath = path.join(outDir, `${name}.json`);
  writeFileSync(jsonPath, JSON.stringify(payload, null, 1));
  written.push(jsonPath);
  if (gradients.length > 0) {
    const gPath = path.join(outDir, `${name}.gradients.json`);
    writeFileSync(gPath, JSON.stringify(gradients.map((g) => ({ layer: g.layer, indexInLayer: g.indexInLayer, offset: g.offset, keyed: g.keyed, keyCount: g.keyCount, stops: g.stops })), null, 1));
    written.push(gPath);
  }
  report.push(probeItem('info', 'PROBE_RESULT', `${name}: ${written.length} file(s) written to ${outDir}`, { target, files: written.map((w) => path.basename(w)) }));
  return { name, payload, target, outDir, written, report };
}

/**
 * Runs a probe (or a prefix family) in After Effects through the launcher, one script at a time, and files the
 * results. Never launches a second script after a failure. Launcher refusals (LAUNCH_BUSY, SCRIPT_PARSE_ERROR)
 * come back as report items, not throws.
 */
export async function probe(name: string, opts: ProbeOptions = {}): Promise<ProbeRun> {
  const root = opts.root ?? repoRoot();
  const suiteDir = opts.suiteDir ?? path.join(root, SUITE);
  const outRoot = opts.outRoot ?? path.join(root, 'probes', 'results');
  const runner = opts.runner ?? run;
  const scripts = resolveProbe(name, { root, suiteDir, ...(opts.includeSkipped === undefined ? {} : { includeSkipped: opts.includeSkipped }) });
  const out: ProbeRun = { name, ok: true, scripts: [], report: [] };
  for (const script of scripts) {
    const base = path.basename(script, '.jsx');
    const stagingDir = mkdtempSync(path.join(os.tmpdir(), `aeb-probe-${base}-`));
    const staged = stageProbe(script, suiteDir, stagingDir);
    const runOpts: RunOptions = { reserved: 'es3' }; // the measured lint mode the suite ran under (gate.ts header)
    if (opts.timeout !== undefined) runOpts.timeout = opts.timeout;
    if (opts.aePath !== undefined) runOpts.aePath = opts.aePath;
    if (opts.lockFile !== undefined) runOpts.lockFile = opts.lockFile;
    if (opts.deps !== undefined) runOpts.deps = opts.deps;
    const rec: ProbeScriptRun = { name: base, script, staged: staged.script, run: null, payload: null, target: null, outDir: null, written: [], report: [] };
    try {
      rec.run = await runner(staged.script, runOpts);
    } catch (e) {
      if (e instanceof LaunchError) rec.report.push({ ...e.item, stage: 'probe' });
      else rec.report.push(probeItem('error', 'PROBE_FAILED', `${base}: ${(e as Error).message}`));
    }
    if (rec.run) {
      const platform = opts.deps?.platform ?? process.platform;
      const got = collectProbe(base, staged.resultsDir, outRoot, platform);
      Object.assign(rec, { payload: got.payload, target: got.target, outDir: got.outDir, written: got.written });
      rec.report.push(...got.report);
      if (rec.run.exit !== 0) rec.report.push(probeItem('warn', 'PROBE_FAILED', `${base}: osascript exited ${rec.run.exit}`, { stdout: rec.run.stdout, stderr: rec.run.stderr }));
    }
    out.scripts.push(rec);
    out.report.push(...rec.report);
    const failed = rec.report.some((r) => r.level === 'error');
    if (!failed && !opts.keepStaging) rmSync(stagingDir, { recursive: true, force: true });
    if (failed) {
      out.ok = false;
      out.report.push(probeItem('error', 'PROBE_FAILED', `${base} failed; ${scripts.length - out.scripts.length} later script(s) not launched (staging kept at ${stagingDir})`));
      break;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// matchname-tables.md

export interface TableEntry {
  section: string;
  mn: string;
  group: boolean;
  name: string;
  /** The probe's propertyValueType name (OneD, TwoD_SPATIAL, COLOR, ...), or group(named) / group(indexed). */
  type: string;
  default: unknown;
  min: number | null;
  max: number | null;
  canAdd?: boolean;
}

function cellValue(s: string): unknown {
  const t = s.trim();
  if (t === '') return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return t;
  }
}

function cellNumber(s: string | undefined): number | null {
  const t = (s ?? '').trim();
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

const groupEntry = (section: string, mn: string, name: string): TableEntry => ({ section, mn, group: true, name, type: 'group(heading)', default: undefined, min: null, max: null });

/**
 * Every row of matchname-tables.md with its section, in file order: the table rows, each section heading that is a
 * matchName (the effect or group the table enumerates, as a group entry), and the `mn | name` strings of the
 * "Misc listings" JSON (also group or presence entries, their type not read by the probe).
 */
export function parseMatchnameTables(md: string): TableEntry[] {
  const out: TableEntry[] = [];
  let section = '';
  let cols: string[] | null = null;
  for (const line of md.split('\n')) {
    const h = /^##\s+(.*)$/.exec(line);
    if (h) {
      const title = h[1] as string;
      section = title.replace(/\s*\(".*"\)\s*$/, '').trim();
      const display = /\("(.*)"\)\s*$/.exec(title)?.[1] ?? '';
      if (/^ADBE /.test(section)) out.push(groupEntry(section, section, display));
      cols = null;
      continue;
    }
    const misc = /^- \*\*([^*]+)\*\*: `(.*)`\s*$/.exec(line);
    if (misc) {
      let v: unknown = null;
      try {
        v = JSON.parse(misc[2] as string);
      } catch {
        v = null;
      }
      const list = Array.isArray(v) ? v : v !== null && typeof v === 'object' ? Object.keys(v as object) : [];
      for (const item of list) {
        if (typeof item !== 'string') continue;
        const [mn, name] = item.split(' | ');
        if (mn && /^ADBE /.test(mn)) out.push(groupEntry(`Misc listings: ${misc[1] as string}`, mn.trim(), (name ?? '').trim()));
      }
      continue;
    }
    if (!line.startsWith('|')) {
      if (line.trim() !== '') cols = null;
      continue;
    }
    const cells = line.split('|').slice(1, -1);
    if (cells.every((c) => /^\s*-+\s*$/.test(c))) continue;
    const first = (cells[0] ?? '').trim();
    if (first === 'matchName') {
      cols = cells.map((c) => c.trim());
      continue;
    }
    if (!cols) continue;
    const m = /^(`([^`]+)`|\*\*([^*]+)\*\*)$/.exec(first);
    if (!m) continue;
    const get = (name: string): string | undefined => {
      const i = cols?.indexOf(name) ?? -1;
      return i >= 0 ? cells[i] : undefined;
    };
    const entry: TableEntry = {
      section,
      mn: (m[2] ?? m[3] ?? '').trim(),
      group: m[3] !== undefined,
      name: (get('display name') ?? '').trim(),
      type: (get('type') ?? '').trim(),
      default: cellValue(get('default') ?? ''),
      min: cellNumber(get('min')),
      max: cellNumber(get('max')),
    };
    const can = get('canAddProperty');
    if (can !== undefined) entry.canAdd = can.trim() === 'true';
    out.push(entry);
  }
  return out;
}

/** The probe's propertyValueType names to matchnames.ts ValueType. */
export const PVT_TO_VALUE_TYPE: Record<string, string> = {
  OneD: 'OneD',
  TwoD: 'TwoD',
  TwoD_SPATIAL: 'TwoDSpatial',
  ThreeD: 'ThreeD',
  ThreeD_SPATIAL: 'ThreeDSpatial',
  COLOR: 'Color',
  SHAPE: 'Shape',
  TEXT_DOCUMENT: 'TextDocument',
  LAYER_INDEX: 'LayerIndex',
  MASK_INDEX: 'MaskIndex',
  CUSTOM_VALUE: 'Custom',
  NO_VALUE: 'NoValue',
};

// ---------------------------------------------------------------------------------------------------------------
// ingest

export type IngestStatus = 'confirmed' | 'consistent' | 'unconfirmed' | 'contradicted' | 'unchecked';

export interface CalibrationCheck {
  key: string;
  value: unknown;
  basis: string | null;
  probe: string | null;
  status: IngestStatus;
  derived: unknown;
  note: string;
}

export interface MatchnameCheck {
  mn: string;
  source: string;
  status: IngestStatus;
  note: string;
}

export interface IngestReport {
  target: string;
  aeVersion: string | null;
  resultsDir: string;
  results: string[];
  missingResults: string[];
  calibration: { checked: number; counts: Record<IngestStatus, number>; entries: CalibrationCheck[] };
  matchnames: {
    checked: number;
    counts: Record<IngestStatus, number>;
    notConfirmed: MatchnameCheck[];
    confirmed: string[];
    probeRowsWithoutTableRow: string[];
  };
  /** What this target newly measures (written unless dryRun). */
  writes: { calibration: Record<string, Record<string, unknown>>; matchnames: string[]; applied: boolean };
}

export interface IngestOptions {
  root?: string;
  /** Default <root>/probes/ae-26.5-macos/results. */
  resultsDir?: string;
  /** Default '26.5-mac'. */
  target?: string;
  calibrationFile?: string;
  matchnamesFile?: string;
  /** Default <root>/probes/results/<target>/ingest-report.json; null writes nothing. */
  out?: string | null;
  /** Check only: report what would be written and leave calibration.json and matchnames.json untouched. */
  dryRun?: boolean;
}

type Json = Record<string, unknown>;

function obj(v: unknown): Json {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {};
}

function num(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function near(a: number, b: number, rel: number): boolean {
  return Math.abs(a - b) <= rel * Math.max(Math.abs(a), Math.abs(b), 1e-9);
}

function counts<T extends { status: IngestStatus }>(list: T[]): Record<IngestStatus, number> {
  const c: Record<IngestStatus, number> = { confirmed: 0, consistent: 0, unconfirmed: 0, contradicted: 0, unchecked: 0 };
  for (const x of list) c[x.status]++;
  return c;
}

const MENU_LABELS: Record<string, string> = {
  deselectAll: 'Deselect All',
  convertExpressionToKeyframes: 'Convert Expression to Keyframes',
  roveAcrossTime: 'Rove Across Time',
  createShapesFromVectorLayer: 'Create Shapes from Vector Layer',
  createShapesFromText: 'Create Shapes from Text',
  convertToBezierPath: 'Convert To Bezier Path',
  easyEase: 'Easy Ease',
  selectAll: 'Select All',
  keyframeInterpolation: 'Keyframe Interpolation...',
  separateDimensions: 'Separate Dimensions',
  fitToComp: 'Fit to Comp',
  autoOrient: 'Auto-Orient...',
};

type Verdict = { status: IngestStatus; derived: unknown; note: string };
type Checker = (value: unknown, r: (name: string) => Json | null, ctx: { suiteDir: string; resultsDir: string }) => Verdict;

const missing = (file: string): Verdict => ({ status: 'unchecked', derived: null, note: `${file} is not among the results` });

/** Layer-style command ids re-derived from p07 layerStyles_exec: the style that turned on with each command. */
function styleIds(p07: Json): Record<string, number | null> {
  const exec = obj(p07['layerStyles_exec']);
  const out: Record<string, number | null> = {};
  let before = new Set<string>();
  const ids = Object.keys(exec)
    .map((k) => Number(/^cmd_(\d+)$/.exec(k)?.[1] ?? NaN))
    .filter((n) => Number.isFinite(n))
    .sort((a, b) => a - b);
  for (const id of ids) {
    const enabled = String(obj(exec[`cmd_${id}`])['enabled'] ?? '');
    const now = new Set(enabled.split(',').map((s) => s.trim()).filter((s) => s.endsWith('/enabled:on')).map((s) => s.slice(0, s.indexOf('/'))));
    const added = [...now].filter((s) => !before.has(s));
    if (added.length === 1) out[added[0] as string] = id;
    before = now;
  }
  return out;
}

/** The checks, one per calibration name with measured 26.5-mac evidence in the committed results. */
export const CALIBRATION_CHECKS: Record<string, Checker> = {
  'runtime.chunkBytes': (v, r) => {
    const e = obj(r('p08_eval_1mb')?.['evalRead']);
    const size = num(e['size']);
    if (size === null) return missing('p08_eval_1mb.json');
    const ok = num(e['count']) !== null && typeof v === 'number' && v <= size;
    return { status: ok ? 'consistent' : 'contradicted', derived: { parsedLiteralBytes: size, evalMs: e['eval_ms'] }, note: 'a literal of this size parsed in one eval; the chunk size itself was not run' };
  },
  'runtime.lineChars': (v, r) => {
    const p = r('p08_misc');
    if (!p) return missing('p08_misc.json');
    const longest = Math.max(num(p['eval_oneline_string_300k']) ?? 0, num(obj(p['eval_oneline_array_100k'])['chars']) ?? 0);
    return { status: typeof v === 'number' && v <= longest ? 'consistent' : 'contradicted', derived: { longestLineParsed: longest }, note: 'a line this long parsed; the bound is a convenience' };
  },
  'runtime.folderChunkChars': (v, r) => {
    const p = r('p01_channel');
    if (!p) return missing('p01_channel.json');
    const len = num(p['folder_name_len_set_300_readback']);
    return { status: len !== null && typeof v === 'number' && len >= v ? 'consistent' : 'contradicted', derived: { folderNameReadBack: len }, note: 'a 300-character folder name read back intact and the p01 payload reassembled from 200-character chunks' };
  },
  'runtime.evidenceMaxBytes': (v, r, ctx) => {
    let largest = 0;
    let file = '';
    for (const f of readdirSync(ctx.resultsDir)) {
      if (!f.endsWith('.json') || f.endsWith('.gradients.json')) continue;
      const size = statSync(path.join(ctx.resultsDir, f)).size;
      if (size > largest) {
        largest = size;
        file = f;
      }
    }
    const inside = typeof v === 'number' && v <= largest;
    return { status: inside ? 'consistent' : 'unconfirmed', derived: { largestPayloadFileBytes: largest, file }, note: inside ? 'inside the measured region' : 'a bound above the largest measured payload; P12 measures folder throughput at this cap' };
  },
  'runtime.maxDepth': (v, r) => {
    const d = num(obj(r('p08_misc')?.['recursion_plain'])['depth']);
    if (d === null) return missing('p08_misc.json');
    return { status: typeof v === 'number' && v < d ? 'consistent' : 'contradicted', derived: { recursionCeiling: d }, note: 'below the measured stack overrun' };
  },
  'runtime.recursionCeiling': (v, r) => {
    const p = r('p08_misc');
    if (!p) return missing('p08_misc.json');
    const a = num(obj(p['recursion_plain'])['depth']);
    const b = num(obj(p['recursion_withLocals'])['depth']);
    return { status: a === v && b === v ? 'confirmed' : 'contradicted', derived: { plain: a, withLocals: b }, note: '' };
  },
  'runtime.msPerShapeLayer': (v, r) => {
    const d = num(obj(r('p09_throughput')?.['shapeLayers_withUndoGroup'])['per_layer_ms']);
    if (d === null) return missing('p09_throughput.json');
    return { status: typeof v === 'number' && near(v, d, 0.05) ? 'confirmed' : 'contradicted', derived: d, note: 'within 5 percent' };
  },
  'runtime.msPerShapeLayerClosed': (v, r) => {
    const ms = num(r('p09_throughput')?.['shape50_compNotInViewer_ms']);
    if (ms === null) return missing('p09_throughput.json');
    const d = ms / 50;
    return { status: typeof v === 'number' && near(v, d, 0.05) ? 'confirmed' : 'contradicted', derived: d, note: '50 layers with the comp closed' };
  },
  'runtime.msPerTextLayer': (v, r) => {
    const d = num(obj(r('p09_throughput')?.['text50'])['per_layer_ms']);
    if (d === null) return missing('p09_throughput.json');
    return { status: typeof v === 'number' && near(v, d, 0.05) ? 'confirmed' : 'contradicted', derived: d, note: 'within 5 percent' };
  },
  'runtime.msPerPreset': (v, r) => {
    const d = num(obj(r('p09_throughput')?.['gradient20'])['per_layer_ms']);
    if (d === null) return missing('p09_throughput.json');
    return { status: typeof v === 'number' && near(v, d, 0.05) ? 'confirmed' : 'contradicted', derived: d, note: 'within 5 percent' };
  },
  'runtime.msPerPresetCommand': (v, r) => {
    const p = r('p09_throughput');
    const preset = num(obj(p?.['gradient20'])['per_layer_ms']);
    const loop = num(obj(p?.['deselectAll_allLayers_ms'])['ms']);
    if (preset === null || loop === null) return missing('p09_throughput.json');
    const d = preset - loop;
    return { status: typeof v === 'number' && v >= d ? 'consistent' : 'contradicted', derived: d, note: 'preset time minus the deselect loop; executeCommand(2004) itself was never timed, the entry rounds up' };
  },
  'runtime.msPerPayloadMB': (v, r) => {
    const e = obj(r('p08_eval_1mb')?.['evalRead']);
    const ms = num(e['eval_ms']);
    const size = num(e['size']);
    if (ms === null || size === null) return missing('p08_eval_1mb.json');
    const d = (ms * 1048576) / size;
    return { status: typeof v === 'number' && near(v, d, 0.05) ? 'confirmed' : 'contradicted', derived: d, note: 'eval(File.read()) of the 1 MB literal' };
  },
  'runtime.undoGroupMs': (v, r) => {
    const c = obj(r('p09_throughput')?.['shape50_undoGroup_compare']);
    const a = num(c['noUndo_ms']);
    const b = num(c['withUndo_ms']);
    const a2 = num(c['noUndo_again_ms']);
    if (a === null || b === null || a2 === null) return missing('p09_throughput.json');
    const delta = b - (a + a2) / 2;
    return { status: 'consistent', derived: { deltaMs: delta, perLayerMs: delta / 50 }, note: 'the entry reads the difference over 50 layers as noise; judge it against the run-to-run spread' };
  },
  'commands.hideShyLayers': (v, r) => {
    const p = r('p07_commands');
    if (!p) return missing('p07_commands.json');
    const id = num(obj(p['findMenuCommandId'])['Hide Shy Layers']);
    const after = obj(p['hideShy'])['after'];
    return { status: v === null && id !== null && id < 0 && after === false ? 'confirmed' : 'contradicted', derived: { findMenuCommandId: id, hideShyAfterExec: after }, note: 'no working command' };
  },
  'commands.layerStyles.none': (v, r) => {
    const p = r('p07_commands');
    if (!p) return missing('p07_commands.json');
    const ids = styleIds(p);
    const pattern = ids['patternFill'] ?? null;
    const extra = Object.entries(ids).filter(([, id]) => id !== null && id > 9008);
    return { status: v === null && pattern === null && extra.length === 0 ? 'confirmed' : 'contradicted', derived: { patternFill: pattern, idsAbove9008: extra }, note: '9009..9012 enable nothing' };
  },
  'effects.dropShadowOpacityScale': (v, r) => {
    const s = obj(r('p06_matchnames')?.['dropShadow_opacity_scale']);
    const max = num(s['max']);
    if (max === null) return missing('p06_matchnames.json');
    return { status: max === v && s['set255_read'] === 255 ? 'confirmed' : 'contradicted', derived: { max, default: s['def'] }, note: '' };
  },
  'gradients.gradColorsSetValue': (v, r) => {
    const s = obj(r('p02_gradients')?.['gradColors_surface']);
    if (!s['gradColors_pvt']) return missing('p02_gradients.json');
    const derived = !(s['gradColors_pvt'] === 'NO_VALUE' && typeof s['setValue_err'] === 'string');
    return { status: derived === v ? 'confirmed' : 'contradicted', derived, note: `propertyValueType ${String(s['gradColors_pvt'])}` };
  },
  'gradients.gradColorsAddKey': (v, r) => {
    const s = obj(r('p02_gradients')?.['gradColors_surface']);
    if (!('addKey' in s)) return missing('p02_gradients.json');
    const derived = /^ok/.test(String(s['addKey']));
    return { status: derived === v ? 'confirmed' : 'contradicted', derived, note: String(s['addKey']) };
  },
  'gradients.untouchedStreamSerialized': (v, r, ctx) => {
    const p = r('p02_gradients');
    const g = readJsonArray(path.join(ctx.resultsDir, 'p02_gradients.gradients.json'));
    if (!p || !g) return missing('p02_gradients.gradients.json');
    const applied = obj(p['case_F0'])['apply'] === 'ok';
    const blob = g.some((x) => obj(x)['layer'] === 'L_F0');
    return { status: applied && blob === v ? 'confirmed' : 'contradicted', derived: blob, note: 'case F0 applied the raw template and left no Grad Colors blob' };
  },
  'gradients.presetSelectionRule': (v, r, ctx) => {
    const p = r('p02_gradients');
    const g = readJsonArray(path.join(ctx.resultsDir, 'p02_gradients.gradients.json'));
    if (!p || !g) return missing('p02_gradients.gradients.json');
    const cases = ['E2', 'E7', 'J2', 'K2'];
    const landed = cases.every((c) => {
      const k = obj(p[`case_${c}`]);
      return k['apply'] === 'ok' && k['numLayers_after'] === k['numLayers_before'] && g.some((x) => obj(x)['layer'] === `L_${c}`);
    });
    return { status: landed && v === 'selected' ? 'confirmed' : 'contradicted', derived: landed ? 'selected' : 'other', note: 'cases E2, E7, J2, K2 each landed in the selected paint' };
  },
  'gradients.presetFailureNothingSelected': (v, r) => {
    const k = obj(r('p02_gradients')?.['case_H2']);
    const a = num(k['numLayers_before']);
    const b = num(k['numLayers_after']);
    if (a === null || b === null) return missing('p02_gradients.json');
    const derived = `numLayers+${b - a}`;
    return { status: derived === v ? 'confirmed' : 'contradicted', derived, note: 'case H2' };
  },
  'gradients.presetFailureLayerOnly': (v, r) => {
    const p = r('p02_gradients');
    if (!p) return missing('p02_gradients.json');
    const cases = ['M2', 'O2', 'P2', 'Q2'].map((c) => obj(p[`case_${c}_layerOnly`]));
    const plusOne = cases.every((k) => k['numGroups_after'] === 2 && k['numLayers_after'] === k['numLayers_before']);
    return { status: plusOne && v === 'numProperties+1' ? 'confirmed' : 'contradicted', derived: plusOne ? 'numProperties+1' : cases.map((k) => k['numGroups_after']), note: 'cases M2, O2, P2, Q2: one Group appended to Root Vectors' };
  },
  'gradients.presetNeedsViewer': (v, r, ctx) => {
    const k = obj(r('p02_gradients')?.['case_I2']);
    const g = readJsonArray(path.join(ctx.resultsDir, 'p02_gradients.gradients.json'));
    if (!k['apply'] || !g) return missing('p02_gradients.json');
    const worked = k['apply'] === 'ok' && k['activeItem'] !== 'I2' && g.some((x) => obj(x)['layer'] === 'L_I2');
    return { status: worked && v === false ? 'confirmed' : 'contradicted', derived: !worked, note: `case I2 with ${String(k['activeItem'])} active` };
  },
  'gradients.presetKeepsStartEndType': (v, r) => {
    const a = obj(r('p02_gradients')?.['G2_after']);
    if (!a['start']) return missing('p02_gradients.json');
    const kept = isDeepStrictEqual(a['start'], [-90, -50]) && isDeepStrictEqual(a['end'], [90, 50]) && a['type'] === 2;
    return { status: kept === v ? 'confirmed' : 'contradicted', derived: a, note: 'case G2 set Start [-90,-50], End [90,50], Type 2 before the apply' };
  },
  'gradients.presetResortsStops': (v, r, ctx) => {
    const g = readJsonArray(path.join(ctx.resultsDir, 'p02_gradients.gradients.json'));
    const ffx = path.join(ctx.suiteDir, 'data', 'l2_unsorted.ffx');
    if (!g || !existsSync(ffx)) return missing('p02_gradients.gradients.json or data/l2_unsorted.ffx');
    const after = (obj(g.find((x) => obj(x)['layer'] === 'L_L2'))['colorStops'] as { pos: number }[] | undefined) ?? [];
    const before = readGradients(walkRifx(readFileSync(ffx)))[0]?.stops?.color ?? [];
    const sorted = (s: { pos: number }[]): boolean => s.every((x, i) => i === 0 || (s[i - 1] as { pos: number }).pos <= x.pos);
    const derived = !sorted(before) && sorted(after) && after.length > 1;
    return { status: derived === v ? 'confirmed' : 'contradicted', derived: { presetOrder: before.map((x) => x.pos), projectOrder: after.map((x) => x.pos) }, note: 'l2_unsorted.ffx read through rifx.ts against the saved project' };
  },
  'gradients.applyPresetMs': (v, r) => {
    const p = r('p02_gradients');
    if (!p) return missing('p02_gradients.json');
    const ms = Object.entries(p)
      .filter(([k]) => k.startsWith('case_'))
      .map(([, x]) => num(obj(x)['apply_ms']))
      .filter((x): x is number => x !== null);
    if (ms.length === 0) return missing('p02_gradients.json apply_ms');
    const derived = [Math.min(...ms), Math.max(...ms)];
    return {
      status: isDeepStrictEqual(derived, v) ? 'confirmed' : 'contradicted',
      derived,
      note: `${ms.length} timed applyPreset calls in the committed p02 results; REPORT.md#2 states the entry's range, which these results do not reproduce exactly`,
    };
  },
  'text.boxFirstBaselineMinimumIsAbsolutePx': (v, r) => {
    const p = r('p03_text');
    if (!p) return missing('p03_text.json');
    const rows = Object.entries(p).filter(([k]) => k.startsWith('m_'));
    const abs = rows.length > 0 && rows.every(([, m]) => {
      const b = obj(obj(m)['box_firstBaselineMinimum']);
      return obj(b['min_40'])['readBack'] === 40 && obj(b['min_10'])['readBack'] === 10;
    });
    return { status: abs === v ? 'confirmed' : 'contradicted', derived: abs, note: `${rows.length} font and size cases read back the set offsets` };
  },
  'evidence.saveFrameToPngWithPrefOff': (v, r) => {
    const p1 = r('p01_channel');
    const p12 = r('p12_misc');
    if (!p1 || !p12) return missing('p01_channel.json or p12_misc.json');
    const pngs = obj(p12['png_files_at_end']);
    const ok = p1['pref_scripting_file_network'] === 0 && obj(p12['d_bpc'])['png8'] === 'ok' && (num(pngs['p12_d_8bpc.png']) ?? 0) > 0;
    return { status: ok === v ? 'confirmed' : 'contradicted', derived: ok, note: 'preference read 0 and the 8 bpc PNG exists with bytes' };
  },
  'evidence.projectSaveWithPrefOff': (v, r, ctx) => {
    const p1 = r('p01_channel');
    if (!p1) return missing('p01_channel.json');
    const ok = p1['pref_scripting_file_network'] === 0 && /Permission denied/.test(String(p1['ERROR_file_write_test'] ?? '')) && existsSync(path.join(ctx.resultsDir, 'p01_channel.aep'));
    return { status: ok === v ? 'confirmed' : 'contradicted', derived: ok, note: 'File.write threw Permission denied while the saved p01_channel.aep exists' };
  },
};

for (const [name, label] of Object.entries(MENU_LABELS)) {
  CALIBRATION_CHECKS[`commands.${name}`] = (v, r) => {
    const p = r('p07_commands');
    if (!p) return missing('p07_commands.json');
    const id = num(obj(p['findMenuCommandId'])[label]);
    let note = `findMenuCommandId("${label}")`;
    let ok = id === v;
    if (name === 'deselectAll') {
      const d = obj(p['deselectAll']);
      ok = ok && d['after'] === 0 && d['props_after2'] === 0;
      note += ', and executing it cleared the layer and property selection';
    }
    if (name === 'convertExpressionToKeyframes') {
      ok = ok && (num(obj(p['convertExpression'])['numKeysAfter']) ?? 0) > 0;
      note += ', and executing it created keys';
    }
    return { status: ok ? 'confirmed' : 'contradicted', derived: id, note };
  };
}

for (const style of ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevelEmboss', 'chromeFX', 'solidFill', 'gradientFill', 'frameFX']) {
  CALIBRATION_CHECKS[`commands.layerStyles.${style}`] = (v, r) => {
    const p = r('p07_commands');
    if (!p) return missing('p07_commands.json');
    const id = styleIds(p)[style] ?? null;
    return { status: id === v ? 'confirmed' : 'contradicted', derived: id, note: `the command that turned ${style}/enabled on with the layer selected` };
  };
}

CALIBRATION_CHECKS['gradients.keyedStreamLdatBytes'] = (v, _r, ctx) => {
  const aep = path.join(ctx.resultsDir, 'p02_gradients.aep');
  if (!existsSync(aep)) return { status: 'unchecked', derived: null, note: 'p02_gradients.aep is gitignored and absent, and no other committed project holds a keyed Grad Colors stream' };
  const chunks = walkRifx(readFileSync(aep));
  const keyed = readGradients(chunks).find((g) => g.keyed);
  if (!keyed) return { status: 'unchecked', derived: null, note: 'p02_gradients.aep holds no keyed Grad Colors stream' };
  const ldat = chunks.find((c) => c.id === 'ldat' && c.offset > keyed.offset);
  const size = ldat ? ldat.size / Math.max(1, keyed.keyCount) : null;
  return { status: size === v ? 'confirmed' : 'contradicted', derived: size, note: `ldat bytes per key in layer ${String(keyed.layer)}` };
};

CALIBRATION_CHECKS['effects.fillOpacityScale'] = (v, _r, ctx) => {
  const md = path.join(ctx.resultsDir, 'matchname-tables.md');
  if (!existsSync(md)) return missing('matchname-tables.md');
  const row = parseMatchnameTables(readFileSync(md, 'utf8')).find((e) => e.section === 'ADBE Fill' && e.name === 'Opacity');
  if (!row) return { status: 'contradicted', derived: null, note: 'no Opacity row in the ADBE Fill table' };
  return { status: row.max === v ? 'confirmed' : 'contradicted', derived: { mn: row.mn, min: row.min, max: row.max, default: row.default }, note: '' };
};

function readJsonArray(file: string): unknown[] | null {
  try {
    const v = JSON.parse(readFileSync(file, 'utf8')) as unknown;
    return Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

interface MatchRowLike {
  mn: string;
  kind: 'group' | 'property';
  type: string | null;
  range: [number | null, number | null] | null;
  default: unknown;
  holdOnly?: boolean;
  evidence: string;
  source: string;
}

function sameNumberish(a: unknown, b: unknown): boolean {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameNumberish(x, b[i]));
  return isDeepStrictEqual(a, b);
}

function checkAgainstTable(row: MatchRowLike, entries: TableEntry[]): { status: IngestStatus; note: string } {
  if (entries.length === 0) {
    const listing = /#Misc listings (\w+)_children/.exec(row.source)?.[1];
    if (listing) return { status: 'unconfirmed', note: `the probe listed this group's children (${listing}_children) but never printed the group's own matchName` };
    return { status: 'contradicted', note: 'cited table has no row with this matchName' };
  }
  if (row.kind === 'group') {
    return entries.some((e) => e.group || e.type === '') ? { status: 'confirmed', note: '' } : { status: 'contradicted', note: 'the table lists it as a property' };
  }
  const props = entries.filter((e) => !e.group);
  if (props.length === 0) return { status: 'consistent', note: `listed by the probe (${entries[0]?.section ?? ''}) without a value type` };
  if (props.every((e) => e.type === '' && e.canAdd === false)) {
    return { status: 'unconfirmed', note: `the probe could not add it (canAddProperty false in ${props[0]?.section ?? ''}), so its type, default and range were never read` };
  }
  const diffs: string[] = [];
  for (const e of props) {
    const d: string[] = [];
    const type = PVT_TO_VALUE_TYPE[e.type];
    if (type !== row.type) d.push(`type ${e.type || 'unread'} vs ${String(row.type)}`);
    if (e.default !== 'custom' && e.default !== 'n/a' && e.default !== undefined && !sameNumberish(e.default, row.default)) d.push(`default ${JSON.stringify(e.default)} vs ${JSON.stringify(row.default)}`);
    const range: [number | null, number | null] | null = e.min === null && e.max === null ? null : [e.min, e.max];
    const rowRange = row.range && row.range[0] === null && row.range[1] === null ? null : row.range;
    if (!sameNumberish(range, rowRange)) d.push(`range ${JSON.stringify(range)} vs ${JSON.stringify(rowRange)}`);
    if (d.length === 0) return { status: 'confirmed', note: '' };
    diffs.push(`${e.section}: ${d.join('; ')}`);
  }
  return { status: 'contradicted', note: diffs.join(' | ') };
}

function checkMatchRow(row: MatchRowLike, tables: TableEntry[], r: (name: string) => Json | null, rawText: (name: string) => string): { status: IngestStatus; note: string } {
  if (row.source.includes('matchname-tables.md')) return checkAgainstTable(row, tables.filter((e) => e.mn === row.mn));
  if (row.source.includes('REPORT.md#7')) {
    const p07 = r('p07_commands');
    if (!p07) return { status: 'unchecked', note: 'p07_commands.json is not among the results' };
    const tree = Array.isArray(p07['layerStyles_tree']) ? (p07['layerStyles_tree'] as Json[]) : [];
    for (const g of tree) {
      if (g['mn'] === row.mn) return row.kind === 'group' ? { status: 'confirmed', note: 'layerStyles_tree group' } : { status: 'contradicted', note: 'a group in layerStyles_tree' };
      for (const kid of (g['kids'] as string[] | undefined) ?? []) {
        const [mn, , pvt] = kid.split('|');
        if (mn !== row.mn) continue;
        const type = PVT_TO_VALUE_TYPE[pvt ?? ''];
        if (type === undefined) return { status: 'consistent', note: `present in layerStyles_tree with type ${String(pvt)} (not read)` };
        return type === row.type ? { status: 'confirmed', note: '' } : { status: 'contradicted', note: `layerStyles_tree type ${String(pvt)} vs ${String(row.type)}` };
      }
    }
    if (rawText('p07_commands').includes(`"${row.mn} |`) || rawText('p06_matchnames').includes(`${row.mn} |`)) return { status: 'confirmed', note: 'listed by p07 or p06' };
    return { status: 'contradicted', note: 'not found in p07_commands.json or p06_matchnames.json' };
  }
  if (row.source.includes('REPORT.md#4')) {
    const st = obj(r('p04_ease')?.['sourceText']);
    if (!st['pvt']) return { status: 'unchecked', note: 'p04_ease.json is not among the results' };
    const k1 = obj(st['k1']);
    const ok = PVT_TO_VALUE_TYPE[String(st['pvt'])] === row.type && (!row.holdOnly || (k1['inT'] === 'HOLD' && k1['outT'] === 'HOLD'));
    return { status: ok ? 'confirmed' : 'contradicted', note: `p04 sourceText ${String(st['pvt'])}, keys ${String(k1['inT'])}/${String(k1['outT'])}` };
  }
  return { status: 'unchecked', note: `${row.evidence} row from ${row.source}, not a probe measurement` };
}

function isScalar(v: unknown): boolean {
  return v === null || ['number', 'string', 'boolean'].includes(typeof v);
}

/** The measured entry a target's verdict justifies for a name it has no entry for, or null. */
function proposeEntry(ref: { value: unknown; basis?: string; probe?: string }, verdict: Verdict, resultsRel: string): Record<string, unknown> | null {
  let value: unknown;
  let basis: string;
  if (verdict.status === 'confirmed') {
    value = isScalar(verdict.derived) && verdict.derived !== null ? verdict.derived : ref.value;
    basis = 'run';
  } else if (verdict.status === 'consistent') {
    value = ref.value;
    basis = ref.basis ?? 'bound';
  } else if (verdict.status === 'contradicted' && isScalar(verdict.derived) && verdict.derived !== null) {
    value = verdict.derived;
    basis = 'run';
  } else return null;
  const e: Record<string, unknown> = { value, tag: 'measured', basis };
  if (ref.probe !== undefined) e['probe'] = ref.probe;
  e['source'] = `${resultsRel}${verdict.note ? `: ${verdict.note}` : ''}`;
  return e;
}

/** calibration.json with new entries inserted after their name's last existing line, one line each, as the file is laid out. */
export function insertCalibrationEntries(text: string, add: Record<string, Record<string, unknown>>): string {
  const lines = text.split('\n');
  const line = (k: string, e: Record<string, unknown>): string => `    ${JSON.stringify(k)}: { ${Object.entries(e).map(([a, b]) => `${JSON.stringify(a)}: ${JSON.stringify(b)}`).join(', ')} }`;
  for (const [key, e] of Object.entries(add).sort(([a], [b]) => a.localeCompare(b))) {
    if (text.includes(`${JSON.stringify(key)}:`)) continue;
    const name = key.slice(0, key.lastIndexOf('@'));
    let at = -1;
    for (let i = 0; i < lines.length; i++) if ((lines[i] as string).startsWith(`    ${JSON.stringify(name + '@')}`.slice(0, -1))) at = i;
    if (at < 0) {
      // the closing brace of "entries"
      for (let i = lines.length - 1; i >= 0; i--) if ((lines[i] as string) === '  }') { at = i - 1; break; }
    }
    if (!(lines[at] as string).endsWith(',')) lines[at] = `${lines[at] as string},`;
    const isLast = (lines[at + 1] as string).trim() === '}';
    lines.splice(at + 1, 0, `${line(key, e)}${isLast ? '' : ','}`);
  }
  return lines.join('\n');
}

/** matchnames.json with evidence set to 'measured' on the given rows (one row per line, as the file is laid out). */
export function markRowsMeasured(text: string, mns: string[]): string {
  const want = new Set(mns);
  return text
    .split('\n')
    .map((l) => {
      const m = /^\s*\{"mn":("(?:[^"\\]|\\.)*")/.exec(l);
      if (!m || !want.has(JSON.parse(m[1] as string) as string)) return l;
      return l.replace(/"evidence":"[a-z]+"/, '"evidence":"measured"');
    })
    .join('\n');
}

/** The targets with committed probe results: probes/results/<target>/ holding probe *.json, and the original suite. */
export function resultTargets(root: string = repoRoot()): { target: string; resultsDir: string }[] {
  const out = new Map<string, string>();
  const base = path.join(root, 'probes', 'results');
  let names: string[] = [];
  try {
    names = readdirSync(base);
  } catch {
    names = [];
  }
  for (const n of names.sort()) {
    const dir = path.join(base, n);
    try {
      if (!statSync(dir).isDirectory()) continue;
      if (readdirSync(dir).some((f) => /^p\d{2}.*\.json$/.test(f) && !f.endsWith('.gradients.json'))) out.set(n, dir);
    } catch {
      /* unreadable */
    }
  }
  // the original 26.5 suite stays the 26.5-mac source until its tables are moved under probes/results/26.5-mac: a later
  // probe filed there (p13, p14, p15) does not replace it (those have no calibration checks of their own)
  const legacy = path.join(root, SUITE, 'results');
  const filed = out.get('26.5-mac');
  if (existsSync(legacy) && (!filed || !existsSync(path.join(filed, 'matchname-tables.md')))) out.set('26.5-mac', legacy);
  return [...out].map(([target, resultsDir]) => ({ target, resultsDir }));
}

/** ingest() for every target resultTargets() finds. */
export function ingestAll(opts: Omit<IngestOptions, 'resultsDir' | 'target' | 'out'> = {}): { reports: IngestReport[]; items: ReportItem[]; files: string[] } {
  const root = opts.root ?? repoRoot();
  const reports: IngestReport[] = [];
  const items: ReportItem[] = [];
  const files: string[] = [];
  for (const t of resultTargets(root)) {
    const r = ingest({ ...opts, root, target: t.target, resultsDir: t.resultsDir });
    reports.push(r.report);
    items.push(...r.items);
    if (r.file) files.push(r.file);
  }
  if (reports.length === 0) items.push(probeItem('info', 'PROBE_RESULT_MISSING', `no probe results under ${path.join(root, 'probes', 'results')}`));
  return { reports, items, files };
}

/**
 * Cross-checks calibration.json and matchnames.json against the committed probe results for one target, writes
 * ingest-report.json, and (unless dryRun) writes the target's new measured calibration entries and matchnames
 * evidence.
 */
export function ingest(opts: IngestOptions = {}): { report: IngestReport; items: ReportItem[]; file: string | null } {
  const root = opts.root ?? repoRoot();
  const suiteDir = path.join(root, SUITE);
  const target = opts.target ?? '26.5-mac';
  const resultsDir = opts.resultsDir ?? resultTargets(root).find((t) => t.target === target)?.resultsDir ?? path.join(root, 'probes', 'results', target);
  const calibrationFile = opts.calibrationFile ?? path.join(root, 'calibration.json');
  const matchnamesFile = opts.matchnamesFile ?? path.join(root, 'src', 'ae', 'matchnames.json');
  const calibrationText = readFileSync(calibrationFile, 'utf8');
  const matchnamesText = readFileSync(matchnamesFile, 'utf8');
  const calibration = JSON.parse(calibrationText) as { entries: Record<string, { value: unknown; tag: string; basis?: string; probe?: string; source?: string }> };
  const matchnames = JSON.parse(matchnamesText) as { rows: MatchRowLike[] };

  const files = readdirSync(resultsDir).filter((f) => f.endsWith('.json')).sort();
  const cache = new Map<string, Json | null>();
  const raw = new Map<string, string>();
  const r = (name: string): Json | null => {
    if (!cache.has(name)) {
      const f = path.join(resultsDir, `${name}.json`);
      let v: Json | null = null;
      try {
        const text = readFileSync(f, 'utf8');
        raw.set(name, text);
        const parsed = JSON.parse(text) as unknown;
        v = parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Json) : null;
      } catch {
        v = null;
      }
      cache.set(name, v);
    }
    return cache.get(name) ?? null;
  };
  const rawText = (name: string): string => {
    r(name);
    return raw.get(name) ?? '';
  };
  const ctx = { suiteDir, resultsDir };

  // calibration
  const entries: CalibrationCheck[] = [];
  const missingResults = new Set<string>();
  for (const [key, e] of Object.entries(calibration.entries)) {
    const at = key.lastIndexOf('@');
    if (key.slice(at + 1) !== target || e.tag !== 'measured') continue;
    const name = key.slice(0, at);
    const checker = CALIBRATION_CHECKS[name];
    let verdict: Verdict;
    if (!checker) verdict = { status: 'unchecked', derived: null, note: `no check reads this from the results (source: ${e.source ?? 'none'})` };
    else {
      try {
        verdict = checker(e.value, r, ctx);
      } catch (err) {
        verdict = { status: 'unchecked', derived: null, note: `check failed: ${(err as Error).message}` };
      }
    }
    if (verdict.status === 'unchecked' && /is not among the results|not among/.test(verdict.note)) missingResults.add(verdict.note.split(' ')[0] as string);
    entries.push({ key, value: e.value, basis: e.basis ?? null, probe: e.probe ?? null, ...verdict });
  }

  // names this target has no entry for: what its results measure, checked against the reference entry (the first
  // measured target that has one, else the default)
  const resultsRel = path.relative(root, resultsDir).split(path.sep).join('/');
  const proposals: Record<string, Record<string, unknown>> = {};
  for (const [name, checker] of Object.entries(CALIBRATION_CHECKS)) {
    if (calibration.entries[`${name}@${target}`]) continue;
    const refKey = Object.keys(calibration.entries).find((k) => k.startsWith(`${name}@`) && calibration.entries[k]?.tag === 'measured') ?? `${name}@default`;
    const ref = calibration.entries[refKey];
    if (!ref) continue;
    let verdict: Verdict;
    try {
      verdict = checker(ref.value, r, ctx);
    } catch {
      continue;
    }
    const e = proposeEntry(ref, verdict, resultsRel);
    if (e) proposals[`${name}@${target}`] = e;
  }

  // matchnames
  const mdPath = path.join(resultsDir, 'matchname-tables.md');
  const tables = existsSync(mdPath) ? parseMatchnameTables(readFileSync(mdPath, 'utf8')) : [];
  if (tables.length === 0) missingResults.add('matchname-tables.md');
  const checks: MatchnameCheck[] = matchnames.rows.map((row) => ({ mn: row.mn, source: row.source, ...checkMatchRow(row, tables, r, rawText) }));
  const known = new Set(matchnames.rows.map((x) => x.mn));
  const probeRowsWithoutTableRow = [...new Set(tables.map((t) => t.mn).filter((mn) => !known.has(mn)))];

  const aeVersion = (r('p01_channel')?.['app_version'] as string | undefined) ?? null;
  const report: IngestReport = {
    target,
    aeVersion,
    resultsDir: path.relative(root, resultsDir),
    results: files,
    missingResults: [...missingResults].sort(),
    calibration: { checked: entries.length, counts: counts(entries), entries },
    matchnames: {
      checked: checks.length,
      counts: counts(checks),
      notConfirmed: checks.filter((c) => c.status !== 'confirmed'),
      confirmed: checks.filter((c) => c.status === 'confirmed').map((c) => c.mn),
      probeRowsWithoutTableRow,
    },
    writes: {
      calibration: proposals,
      matchnames: checks.filter((c) => c.status === 'confirmed' && matchnames.rows.find((x) => x.mn === c.mn)?.evidence !== 'measured').map((c) => c.mn),
      applied: false,
    },
  };
  if (!opts.dryRun) {
    if (Object.keys(proposals).length) writeFileSync(calibrationFile, insertCalibrationEntries(calibrationText, proposals));
    if (report.writes.matchnames.length) writeFileSync(matchnamesFile, markRowsMeasured(matchnamesText, report.writes.matchnames));
    report.writes.applied = true;
  }

  const items: ReportItem[] = [];
  const cc = report.calibration.counts;
  const mc = report.matchnames.counts;
  items.push(
    probeItem(
      'info',
      'PROBE_INGEST',
      `${target}: calibration ${cc.confirmed} confirmed, ${cc.consistent} consistent, ${cc.unconfirmed} unconfirmed, ${cc.contradicted} contradicted, ${cc.unchecked} unchecked of ${entries.length} measured entries; matchnames ${mc.confirmed} confirmed of ${checks.length} rows (${mc.contradicted} contradicted, ${mc.unchecked} unchecked)`,
      { calibration: cc, matchnames: mc },
    ),
  );
  for (const e of entries.filter((x) => x.status === 'contradicted')) {
    items.push({ ...probeItem('warn', 'PROBE_ROW_CONTRADICTED', `calibration ${e.key} = ${JSON.stringify(e.value)}, the committed results give ${JSON.stringify(e.derived)} (${e.note})`, e), at: e.key });
  }
  for (const c of checks.filter((x) => x.status === 'contradicted')) {
    items.push({ ...probeItem('warn', 'PROBE_ROW_CONTRADICTED', `matchnames ${c.mn}: ${c.note}`, c), at: c.mn });
  }
  for (const m of report.missingResults) items.push(probeItem('info', 'PROBE_RESULT_MISSING', `${m} is cited but not among the committed results`));
  const nCal = Object.keys(proposals).length;
  const nMn = report.writes.matchnames.length;
  if (nCal || nMn) {
    items.push(
      probeItem(
        'info',
        'PROBE_INGEST',
        `${target}: ${opts.dryRun ? 'would write' : 'wrote'} ${nCal} measured calibration entr${nCal === 1 ? 'y' : 'ies'} and evidence 'measured' on ${nMn} matchnames row(s)${opts.dryRun ? ' (--dry-run)' : ''}`,
        report.writes,
      ),
    );
  }

  let file: string | null = null;
  if (opts.out !== null) {
    file = opts.out ?? path.join(root, 'probes', 'results', target, 'ingest-report.json');
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, `${JSON.stringify(report, null, 1)}\n`);
  }
  return { report, items, file };
}
