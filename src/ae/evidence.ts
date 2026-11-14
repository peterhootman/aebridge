// Evidence ingest (ARCHITECTURE 6.8 and 12 item 6; `aeb evidence ingest <bundle-dir>`). After the human (or `aeb ae
// run`) has run a handoff bundle, its EVIDENCE/ folder holds run.json (written directly only when the scripting write
// preference is on) and run-<nn>.aep (the folder-name channel: the runtime's ASCII run.json cut into project folders
// AEB:run:<index>:<chunk> plus AEB:run:END:<count>, saved with app.project.save, which works with the preference
// off, measured p01), the frames from saveFrameToPng, and possibly the exporter's export-<nn>.aep.
//
// ingestEvidence(dir):
//   - picks the newest run evidence (run.json or the highest run-<nn>[.<part>].aep, parts merged, EVIDENCE_SPLIT),
//     reassembles it through rifx.ts and parses it as RunJson (3.2);
//   - checks it against the bundle: manifest.json (or the AEB_MANIFEST literal) for the build id and the chunk
//     checksums, and .aeb/builds/<buildId>/expected.export.json for the layer tree (every expected identity token
//     must appear in run.json.layers, and a full export, when present, must match names and order);
//   - lists failures, font substitutions, preset signatures (6.6: numLayers + 1 means nothing was selected,
//     Root Vectors numProperties + 1 means only the layer was), unverified commands, ease-arity adjustments, the
//     runtime's own warnings, and frames (waiting up to 30 s for a listed frame, 6.8; hand-saved frames are accepted
//     with EVIDENCE_FRAMES_MANUAL);
//   - writes EVIDENCE/summary.md and returns ReportItem[].
// The frame comparison through render.compare is Phase 1: `compareFrames` is the hook the CLI wires to it; when the
// hook returns results they are written to EVIDENCE/compare.json.
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parse } from 'acorn';
import type { BuildDoc, ExportDoc, Layer, ReportItem, RunJson, Snapshot } from '../ir/types.ts';
import { validateContract } from '../ir/validate.ts';
import { mdCell as cell, mdLead, oneLine } from '../shared/lines.ts';
import { shellArg } from '../shared/shell.ts';
import { readChannelParts as readPartChannels, RifxError, walkRifx } from './rifx.ts';

/** Slack before a run's start (mtime of its evidence minus summary.ms) within which a frame still counts as this run's. */
export const FRAME_SLACK_MS = 5000;
export const FRAME_WAIT_MS = 30_000;

/**
 * The level of each code the runtime writes into run.json warnings (AEB.warn), as docs/report-codes.md documents it
 * for the runtime's use of the code. Evidence ingest reports each run.json warning at this level, so a failed matte
 * (BUILD_FAILED_AT) stays an error and a skipped layer style stays needs-human. test/report-codes.test.ts checks that
 * every AEB.warn code is listed and that each level is one the code's row names. Unlisted codes are warn.
 */
export const RUNTIME_WARNING_LEVELS: Readonly<Record<string, ReportItem['level']>> = {
  ASSET_MISSING: 'needs-human',
  BUILD_FAILED_AT: 'error',
  BUNDLE_LOCATED_BY_HAND: 'info',
  CALIBRATION_DEFAULT: 'warn',
  EASE_ARITY_ADJUSTED: 'info',
  EASE_SPEED_READBACK: 'warn',
  EFFECT_SKIPPED: 'needs-human',
  EVIDENCE_CHANNEL: 'warn',
  EVIDENCE_FRAMES_MANUAL: 'info',
  EXPRESSION_DROPPED: 'warn',
  FONT_SUBSTITUTED: 'warn',
  FONT_SYNC_FROZEN: 'warn',
  FOOTAGE_SIZE_MISMATCH: 'warn',
  GRADIENT_PRESET_FAILED: 'error',
  IR_INFLUENCE_RANGE: 'error',
  LAYER_SKIPPED: 'needs-human',
  LAYER_STYLE_SKIPPED: 'needs-human',
  MARKER_MOVED: 'warn',
  MATTE_PRECOMP: 'warn',
  PREF_UNKNOWN: 'info',
  PROJECT_EXISTS: 'warn',
  ROLLBACK_BY_DELETE: 'info',
  TEXT_ANCHOR_LOCKED: 'warn',
  TEXT_ANIMATOR_FAILED: 'error',
  TEXT_BASELINE_READBACK: 'warn',
  TEXT_REFLOW_RISK: 'error',
  TEXT_RUNS_SKIPPED: 'warn',
  // an update's run (97-update.jsx): its refusals before the first write, a failure and how it was taken back
  BUILD_ID_MISMATCH: 'error',
  UPDATE_FAILED: 'error',
  UPDATE_LAYER_LOCKED: 'error',
  UPDATE_PROJECT_DIRTY: 'error',
  UPDATE_ROLLBACK_FAILED: 'error',
  UPDATE_SAVE_FAILED: 'error',
  UPDATE_STALE: 'error',
  UPDATE_TARGET_MISSING: 'error',
  UPDATE_UNDO_MISSED: 'warn',
  UPDATE_UNSUPPORTED: 'error',
};

export interface EvidenceFrame {
  n: number;
  file: string;
  path: string;
  exists: boolean;
  written: boolean | null;
  manual: boolean;
  /** On disk but older than this run, so not this run's evidence (EVIDENCE_FRAME_STALE); `exists` is false. */
  stale?: boolean;
}

export interface CompareHookContext {
  bundleDir: string;
  evidenceDir: string;
  run: RunJson;
  expected: ExportDoc | null;
  /** The build snapshot (its doc is the IR the bundle was built from), when found. */
  snapshot: Snapshot | null;
  /** Where the snapshot was read from (its folder anchors relative asset paths). */
  snapshotFile?: string;
  preview?: string;
  /** Frame numbers on disk but older than this run (EVIDENCE_FRAME_STALE), so a caller can say why one was not compared. */
  staleFrames: number[];
}

export interface EvidenceOptions {
  /** Milliseconds to wait for each listed frame that is not on disk yet (default 30000). */
  frameWaitMs?: number;
  /** An explicit expected.export.json. */
  expected?: string;
  /** Folders searched for .aeb/builds/<buildId>/ (default: the bundle's ancestors, then the cwd's). */
  searchRoots?: string[];
  /** Preview frames folder, passed through to the compare hook (`--preview dir`). */
  preview?: string;
  /** Phase 1 hook: render.compare per frame. Returned results are written to EVIDENCE/compare.json. */
  compareFrames?: (frames: EvidenceFrame[], ctx: CompareHookContext) => { items: ReportItem[]; results?: unknown };
  /** Write EVIDENCE/summary.md (default true). */
  write?: boolean;
  /** Synchronous sleep, injectable for tests. */
  sleep?: (ms: number) => void;
}

export interface EvidenceResult {
  bundleDir: string;
  evidenceDir: string;
  items: ReportItem[];
  run: RunJson | null;
  source: { channel: 'file' | 'folders'; files: string[] } | null;
  manifest: NodeManifest | null;
  expected: { file: string; doc: ExportDoc } | null;
  /** The build snapshot, when found (its IR feeds the text readback check and the per-layer frame compare). */
  snapshot?: { file: string; doc: Snapshot } | null;
  layers: LayerRow[];
  frames: EvidenceFrame[];
  summaryMd: string;
  summaryFile: string | null;
}

/** manifest.json as src/build writes it (aebManifest 1), or the AEB_MANIFEST literal; only these fields are read. */
export interface NodeManifest {
  buildId?: string;
  name?: string;
  aeTarget?: string;
  mode?: string;
  expected?: string;
  snapshot?: string;
  chunks?: { file: string; bytes?: number; sha8?: string; sha256?: string }[];
  entry?: string;
  options?: { frames?: number[]; evidenceAep?: boolean };
  [k: string]: unknown;
}

export interface LayerRow {
  token: string;
  name: string | null;
  comp: string | null;
  layerId: number | null;
  ms: number | null;
  status: 'built' | 'failed' | 'missing' | 'unexpected';
  failed?: { step: string; error: string; line: number };
  font?: NonNullable<RunJson['layers'][string]['font']>;
  composedLineCount?: number;
  baselineLocs?: number[];
}

function item(level: ReportItem['level'], code: string, message: string, extra: { at?: string; data?: unknown } = {}): ReportItem {
  const out: ReportItem = { level, code, stage: 'evidence', message };
  if (extra.at !== undefined) out.at = extra.at;
  if (extra.data !== undefined) out.data = extra.data;
  return out;
}

function sleepSync(ms: number): void {
  if (ms > 0) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// ---------------------------------------------------------------------------------------------------------------
// locating things

const EVIDENCE_AEP_RE = /^(run|export)-(\d{2,})(?:\.(\d+))?\.aep$/;
const FRAME_RE = /^frame-(\d+)\.png$/;

interface AepGroup {
  kind: 'run' | 'export';
  seq: number;
  parts: string[];
  mtime: number;
}

/** run-<nn>.aep and export-<nn>.aep groups (split parts <nn>.<k> merged), newest sequence last. */
export function evidenceAepGroups(evidenceDir: string): AepGroup[] {
  const groups = new Map<string, AepGroup & { partNo: number[] }>();
  for (const f of readdirSync(evidenceDir)) {
    const m = EVIDENCE_AEP_RE.exec(f);
    if (!m) continue;
    const kind = m[1] as 'run' | 'export';
    const seq = Number(m[2]);
    const key = `${kind}-${seq}`;
    const full = path.join(evidenceDir, f);
    const g = groups.get(key) ?? { kind, seq, parts: [], partNo: [], mtime: 0 };
    g.parts.push(full);
    g.partNo.push(m[3] === undefined ? 0 : Number(m[3]));
    g.mtime = Math.max(g.mtime, statSync(full).mtimeMs);
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => {
      const order = g.parts.map((p, i) => ({ p, n: g.partNo[i] as number })).sort((a, b) => a.n - b.n);
      return { kind: g.kind, seq: g.seq, parts: order.map((o) => o.p), mtime: g.mtime };
    })
    .sort((a, b) => a.seq - b.seq);
}

/**
 * The run.json the launch of an update's entry left (runtime/src/builder/97-update.jsx): the newest run-<nn>.aep this launch saved, else EVIDENCE/run.json
 * where the file channel wrote it in this launch. `before` holds the mtimes of the bundle's evidence files from before the launch (src/cli/ae.ts
 * evidenceStamps), so evidence of an earlier run is never read as this one's. Null where the launch left none that reads as run.json.
 */
export function updateRunAfter(bundleDir: string, before: ReadonlyMap<string, number>): RunJson | null {
  const dir = path.join(bundleDir, 'EVIDENCE');
  if (!existsSync(dir)) return null;
  const fresh = (f: string): boolean => {
    try {
      return before.get(f) !== statSync(f).mtimeMs;
    } catch {
      return false;
    }
  };
  const parse = (text: string | null): RunJson | null => {
    if (text === null) return null;
    try {
      const v = JSON.parse(text) as unknown;
      return runJsonProblems(v).length === 0 ? (v as RunJson) : null;
    } catch {
      return null;
    }
  };
  const last = evidenceAepGroups(dir).filter((g) => g.kind === 'run' && g.parts.some(fresh)).pop();
  if (last !== undefined) {
    try {
      const run = parse(readChannelParts(last.parts, 'run'));
      if (run !== null) return run;
    } catch {
      // a channel that does not read falls to the file
    }
  }
  const file = path.join(dir, 'run.json');
  return existsSync(file) && fresh(file) ? parse(readFileSync(file, 'utf8')) : null;
}

/**
 * Reassembles one channel name across the parts of a split evidence project (`parts` in part order). Each part is a
 * complete channel of its own, as lib/aeb-evidence.jsx writes it, so each is validated alone and the texts are joined.
 */
export function readChannelParts(parts: string[], name: string): string | null {
  const numbers = parts.map((p) => /\.(\d+)\.aep$/i.exec(p)?.[1]).filter((n) => n !== undefined).map(Number).sort((a, b) => a - b);
  // every part is a whole channel, so one that went missing would only show as text that stops parsing further down
  const gap = numbers.findIndex((n, i) => n !== i + 1);
  if (gap >= 0) throw new RifxError('EVIDENCE_CHUNK_MISSING', `${name}: part ${gap + 1} of the split evidence is missing (found ${numbers.join(', ')})`, { name, parts: numbers, missing: [gap + 1] });
  const channel = readPartChannels(parts.map((p) => walkRifx(readFileSync(p))));
  return channel[name]?.text ?? null;
}

/** Evaluates an object, array or literal expression (the AEB_MANIFEST literal); anything else throws. */
function literalValue(node: unknown, depth = 0): unknown {
  if (depth > 200) throw new Error('literal nests too deep');
  const n = node as { type: string; [k: string]: unknown };
  switch (n.type) {
    case 'Literal':
      return n['value'];
    case 'ArrayExpression':
      return (n['elements'] as unknown[]).map((e) => (e === null ? null : literalValue(e, depth + 1)));
    case 'ObjectExpression': {
      const out: Record<string, unknown> = {};
      for (const p of n['properties'] as { key: { type: string; name?: string; value?: unknown }; value: unknown }[]) {
        const key = p.key.type === 'Identifier' ? String(p.key.name) : String(p.key.value);
        out[key] = literalValue(p.value, depth + 1);
      }
      return out;
    }
    case 'UnaryExpression':
      if (n['operator'] === '-') return -(literalValue(n['argument'], depth + 1) as number);
      throw new Error(`unary ${String(n['operator'])} in a literal`);
    default:
      throw new Error(`${n.type} in a literal`);
  }
}

/**
 * manifest.json, else the AEB_MANIFEST literal of <name>.manifest.jsx parsed with acorn (never evaluated). The literal
 * also fills options (the frames list) when manifest.json does not carry them.
 */
/**
 * What a launch of this script has to leave. A loose script owes nothing, and neither does a build made with --no-evidence-aep, which
 * asked for none.
 */
export function owedEvidence(script: string): 'run' | 'export' | null {
  const manifest = readBundleManifest(path.dirname(script))?.manifest;
  if (!manifest) return null;
  const name = path.basename(script);
  if (name === 'aeb-export.jsx') return 'export';
  if (name !== (manifest.entry ?? `${manifest.name}.jsx`)) return null;
  return manifest.options?.evidenceAep === false ? null : 'run';
}

/** The newest export-<nn> of a bundle by file name, or null. */
function newestExportName(evidenceDir: string): string | null {
  if (!existsSync(evidenceDir)) return null;
  const seq = (f: string): number => Number(/^export-(\d+)/.exec(f)?.[1]);
  const aep = evidenceAepGroups(evidenceDir).filter((g) => g.kind === 'export').pop();
  const json = readdirSync(evidenceDir).filter((f) => /^export-\d{2,}\.json$/.test(f)).sort((a, b) => seq(a) - seq(b)).pop();
  const first = aep === undefined ? undefined : path.basename(aep.parts[0] as string);
  if (json !== undefined && (first === undefined || seq(json) > seq(first))) return json;
  return first ?? null;
}

/**
 * The commands after a launch of this script, in the order a reader tries them: a build's run goes to its evidence, an update's to its exporter, whose
 * export the update's gate reads (piece 7 of docs/dev-notes/phase3-update-plan.md), and an exporter's to the gate for a bundle nobody touched and to
 * aeb ae ingest for one a human edited, since nothing at that point can tell the two apart. What owes neither has none.
 */
export function stepsAfter(script: string, shown: string): string[] {
  const owed = owedEvidence(script);
  if (owed === null) return [];
  if (owed === 'run') {
    if (readBundleManifest(path.dirname(script))?.manifest.mode === 'update') return [`aeb ae run ${shellArg(`${shown}/aeb-export.jsx`)}`];
    return [`aeb evidence ingest ${shellArg(shown)}`];
  }
  const name = newestExportName(path.join(path.dirname(script), 'EVIDENCE'));
  const file = name === null ? `${shellArg(`${shown}/EVIDENCE`)}/export-<nn>.aep` : shellArg(`${shown}/EVIDENCE/${name}`);
  const stem = readBundleManifest(path.dirname(script))?.manifest.name ?? path.basename(path.dirname(script));
  return [`aeb motion verify ${shellArg(shown)}`, `aeb ae ingest ${file} -o ${shellArg(`work/${stem}.ae.aeir.json`)}`];
}

export function readBundleManifest(bundleDir: string): { manifest: NodeManifest; file: string } | null {
  const json = path.join(bundleDir, 'manifest.json');
  if (existsSync(json)) {
    try {
      const manifest = JSON.parse(readFileSync(json, 'utf8')) as NodeManifest;
      if (manifest.options === undefined) {
        const lit = readManifestLiteral(bundleDir);
        if (lit?.manifest.options) manifest.options = lit.manifest.options;
      }
      return { manifest, file: json };
    } catch {
      /* fall through to the literal */
    }
  }
  return readManifestLiteral(bundleDir);
}

/** The AEB_MANIFEST literal of the bundle's *.manifest.jsx. */
export function readManifestLiteral(bundleDir: string): { manifest: NodeManifest; file: string } | null {
  let names: string[] = [];
  try {
    names = readdirSync(bundleDir).filter((f) => f.endsWith('.manifest.jsx'));
  } catch {
    return null;
  }
  for (const f of names) {
    const file = path.join(bundleDir, f);
    try {
      const ast = parse(readFileSync(file, 'latin1'), { ecmaVersion: 3, sourceType: 'script' }) as unknown as { body: { type: string; declarations?: { id: { name: string }; init: unknown }[] }[] };
      for (const stmt of ast.body) {
        if (stmt.type !== 'VariableDeclaration') continue;
        for (const d of stmt.declarations ?? []) if (d.id.name === 'AEB_MANIFEST' && d.init) return { manifest: literalValue(d.init) as NodeManifest, file };
      }
    } catch {
      /* not a literal manifest */
    }
  }
  return null;
}

function ancestors(dir: string): string[] {
  const out: string[] = [];
  let d = path.resolve(dir);
  for (;;) {
    out.push(d);
    const up = path.dirname(d);
    if (up === d) return out;
    d = up;
  }
}

/** expected.export.json: an explicit path, the bundle folder, the manifest's `expected`, or .aeb/builds/<buildId>/. */
export function findExpected(bundleDir: string, buildId: string | null, manifest: NodeManifest | null, opts: Pick<EvidenceOptions, 'expected' | 'searchRoots'> = {}): string | null {
  const candidates: string[] = [];
  if (opts.expected) candidates.push(path.resolve(opts.expected));
  candidates.push(path.join(bundleDir, 'expected.export.json'));
  if (manifest?.expected) candidates.push(path.resolve(bundleDir, manifest.expected));
  if (typeof manifest?.snapshot === 'string') candidates.push(path.join(path.dirname(path.resolve(bundleDir, manifest.snapshot)), 'expected.export.json'));
  if (buildId) {
    const roots = opts.searchRoots ?? [...ancestors(bundleDir), ...ancestors(process.cwd())];
    for (const r of roots) candidates.push(path.join(r, '.aeb', 'builds', buildId, 'expected.export.json'));
  }
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

/**
 * The build snapshot: .aeb/builds/<buildId>/snapshot.json where the machine that built still has it, and only then the copy beside the expected export. The copy a bundle
 * carries is portableDoc (P3-3), a font by its base name, so on the machine that built it would read every prediction as stale and every face as missing: that machine
 * judges with what it built from, as it did before bundles carried one (a2e8151), and another machine with the bundle alone reads the bundle's, which merges.
 */
export function findSnapshot(bundleDir: string, buildId: string | null, manifest: NodeManifest | null, expectedFile: string | null, opts: Pick<EvidenceOptions, 'searchRoots'> = {}): string | null {
  const candidates: string[] = [];
  if (typeof manifest?.snapshot === 'string') {
    // the manifest stores it relative to the folder the build ran in: try the bundle's ancestors
    for (const r of ancestors(bundleDir)) candidates.push(path.resolve(r, manifest.snapshot));
  }
  if (buildId) {
    const roots = opts.searchRoots ?? [...ancestors(bundleDir), ...ancestors(process.cwd())];
    for (const r of roots) candidates.push(path.join(r, '.aeb', 'builds', buildId, 'snapshot.json'));
  }
  if (expectedFile) candidates.push(path.join(path.dirname(expectedFile), 'snapshot.json'));
  for (const c of candidates) if (existsSync(c)) return c;
  return null;
}

/** Text layers of a BuildDoc keyed by identity token (the first comment line). */
export function buildTextLayers(build: BuildDoc): Map<string, Layer> {
  const out = new Map<string, Layer>();
  for (const c of build.comps ?? []) {
    for (const l of c.layers ?? []) {
      if (l.kind !== 'text') continue;
      const token = (l.ae?.comment ?? '').split(/\r\n|\r|\n/)[0] ?? '';
      if (token) out.set(token, l);
    }
  }
  return out;
}

/**
 * Section 10.13 readback checks: AE's composedLineCount against TextPlacement.predicted.lineCount (TEXT_REFLOW_RISK,
 * error: the text reflowed in AE), and for box text the composed first baseline against Figma's first baseline from the
 * box top (TEXT_BASELINE_READBACK, warn, over 0.5 px).
 */
export function textReadbackItems(run: RunJson, build: BuildDoc): ItemList {
  const items: ReportItem[] = [];
  const text = buildTextLayers(build);
  for (const [token, rec] of Object.entries(run.layers)) {
    const L = text.get(token);
    if (!L || rec.failed) continue;
    const pred = (L as { place?: { predicted?: { lineCount?: number; firstBaselineFromTop?: number } } }).place?.predicted;
    if (!pred) continue;
    const name = L.name;
    if (typeof rec.composedLineCount === 'number' && typeof pred.lineCount === 'number' && rec.composedLineCount !== pred.lineCount) {
      items.push(
        item('error', 'TEXT_REFLOW_RISK', `layer ${JSON.stringify(name)}: After Effects composed ${rec.composedLineCount} line(s), the import predicted ${pred.lineCount}; the text reflowed in AE`, {
          at: token,
          data: { composed: rec.composedLineCount, predicted: pred.lineCount },
        }),
      );
    }
    const raw = (L as { doc?: unknown }).doc as Record<string, unknown> | undefined;
    const doc = (raw && Array.isArray((raw as { keys?: unknown }).keys) ? ((raw as { keys: { v: unknown }[] }).keys[0]?.v) : raw && 'k' in raw ? raw['k'] : raw) as { box?: { size?: number[] } } | undefined;
    const size = doc?.box?.size;
    const locs = rec.baselineLocs;
    if (Array.isArray(size) && typeof size[1] === 'number' && Array.isArray(locs) && typeof locs[1] === 'number' && typeof pred.firstBaselineFromTop === 'number') {
      const fromTop = locs[1] + size[1] / 2;
      const delta = fromTop - pred.firstBaselineFromTop;
      if (Math.abs(delta) > 0.5) {
        items.push(
          item('warn', 'TEXT_BASELINE_READBACK', `layer ${JSON.stringify(name)}: AE's first baseline sits ${fromTop.toFixed(2)} px below the box top, Figma's ${pred.firstBaselineFromTop} px (${delta > 0 ? '+' : ''}${delta.toFixed(2)} px)`, {
            at: token,
            data: { aeFromTop: fromTop, predictedFromTop: pred.firstBaselineFromTop, deltaPx: delta },
          }),
        );
      }
    }
  }
  return items;
}

/** The PostScript names the runtime may set for a FontRef (60-text AEB.fontCandidates, in its order). */
export function fontRefCandidates(ref: BuildDoc['fonts'][number] | undefined): string[] {
  const out: string[] = [];
  const add = (v: unknown): void => {
    if (typeof v === 'string' && v && !out.includes(v)) out.push(v);
  };
  if (!ref) return out;
  for (const c of ref.resolved?.candidates ?? []) add(c);
  add(ref.resolved?.psName);
  add(ref.postScriptName);
  if (ref.family) add(`${String(ref.family).replace(/\s+/g, '')}-${String(ref.style || 'Regular').replace(/\s+/g, '')}`);
  return out;
}

/**
 * The style readback of 60-text against the IR: for each span AE reported (the document's own characters and each run's
 * range) the PostScript font must be one of its FontRef's candidates, the size within 0.01 pt, the fill within one level
 * and the tracking within 0.5 (TEXT_STYLE_MISMATCH, error). Static text documents only (a keyed document is read at time
 * 0 by the runtime, which need not be its first key); a substituted base font is FONT_SUBSTITUTED instead.
 */
export function textStyleItems(run: RunJson, build: BuildDoc): ItemList {
  const items: ReportItem[] = [];
  const text = buildTextLayers(build);
  const fonts = new Map((build.fonts ?? []).map((f) => [f.id, f]));
  for (const [token, rec] of Object.entries(run.layers)) {
    const L = text.get(token);
    if (!L || rec.failed || !Array.isArray(rec.style) || L.kind !== 'text' || !('k' in L.doc)) continue;
    const d = L.doc.k;
    const subst = !!rec.font && (rec.font.isSubstitute || rec.font.status === 'substitute' || rec.font.status === 'missing');
    for (const span of rec.style) {
      const r = (d.runs ?? []).find((x) => x.start === span.s);
      const want = { font: r?.font ?? d.font, size: typeof r?.size === 'number' ? r.size : d.size, fill: r?.fill ?? d.fill ?? null, tracking: typeof r?.tracking === 'number' ? r.tracking : typeof d.tracking === 'number' ? d.tracking : 0 };
      const diffs: string[] = [];
      const cands = fontRefCandidates(fonts.get(want.font));
      if (typeof span.font === 'string' && cands.length && !cands.includes(span.font) && !(subst && want.font === d.font)) diffs.push(`font ${span.font} where the IR asks for ${cands[0]}`);
      if (typeof span.size === 'number' && typeof want.size === 'number' && Math.abs(span.size - want.size) > 0.01) diffs.push(`size ${span.size} where the IR asks for ${want.size}`);
      if (Array.isArray(want.fill)) {
        if (span.fill === null) diffs.push('no fill applied');
        else if (Array.isArray(span.fill) && [0, 1, 2].some((k) => Math.abs(((span.fill as number[])[k] as number) - ((want.fill as number[])[k] as number)) > 1 / 255)) {
          diffs.push(`fill ${span.fill.map((v) => Math.round(v * 255)).join(',')} where the IR asks for ${want.fill.map((v) => Math.round(v * 255)).join(',')}`);
        }
      }
      if (typeof span.tracking === 'number' && Math.abs(span.tracking - want.tracking) > 0.5) diffs.push(`tracking ${span.tracking} where the IR asks for ${want.tracking}`);
      if (diffs.length) {
        items.push(
          item('error', 'TEXT_STYLE_MISMATCH', `layer ${JSON.stringify(L.name)}, characters ${span.s} to ${span.e}${r ? ' (a run)' : ''}: After Effects resolved ${diffs.join('; ')}`, {
            at: token,
            data: { span, want: { ...want, font: cands[0] ?? want.font } },
          }),
        );
      }
    }
  }
  return items;
}

/** The string as length:adler over its UTF-16 code units, as AEB.textSum writes it into run.json: line breaks read as CR, a closing one left out. */
export function textSum(text: string): string {
  const last = text.charCodeAt(text.length - 1);
  const n = text.length > 0 && (last === 13 || last === 10) ? text.length - 1 : text.length;
  let a = 1;
  let b = 0;
  for (let i = 0; i < n; i++) {
    const c = text.charCodeAt(i);
    a = (a + (c === 10 || c === 3 ? 13 : c)) % 65521;
    b = (b + a) % 65521;
  }
  return `${n}:${b * 65536 + a}`;
}

/**
 * The string readback of 60-text against the IR: the pixels of a text at 1x cannot tell every look-alike letter apart, so the
 * string itself is compared (TEXT_CONTENT_MISMATCH, error). Static text documents only (a keyed document is read at time 0,
 * which need not be its first key).
 */
export function textContentItems(run: RunJson, build: BuildDoc): ItemList {
  const items: ReportItem[] = [];
  const text = buildTextLayers(build);
  for (const [token, rec] of Object.entries(run.layers)) {
    const L = text.get(token);
    if (!L || rec.failed || typeof rec.textSum !== 'string' || L.kind !== 'text' || !('k' in L.doc)) continue;
    const want = textSum(L.doc.k.text);
    if (rec.textSum === want) continue;
    items.push(item('error', 'TEXT_CONTENT_MISMATCH', `layer ${JSON.stringify(L.name)}: After Effects holds another string than the IR's (${rec.textSum} where the IR gives ${want}, as length:sum)`, { at: token, data: { read: rec.textSum, want } }));
  }
  return items;
}

type ItemList = ReportItem[];

// ---------------------------------------------------------------------------------------------------------------
// RunJson shape

/** Field-level shape check of a parsed run.json; returns the problems (empty when it reads as RunJson). */
export function runJsonProblems(v: unknown): string[] {
  const p: string[] = [];
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return ['not a JSON object'];
  const r = v as Record<string, unknown>;
  const isObj = (x: unknown): boolean => x !== null && typeof x === 'object' && !Array.isArray(x);
  if (!isObj(r['app'])) p.push('app');
  if (!isObj(r['pref'])) p.push('pref');
  if (typeof r['buildId'] !== 'string') p.push('buildId');
  if (typeof r['calibration'] !== 'string') p.push('calibration');
  if (!isObj(r['layers'])) p.push('layers');
  if (!isObj(r['summary'])) p.push('summary');
  for (const k of ['chunks', 'warnings', 'presets', 'easeArityAdjusted', 'commands', 'frames']) if (!Array.isArray(r[k])) p.push(k);
  if (r['channel'] !== 'file' && r['channel'] !== 'folders') p.push('channel');
  return p;
}

function normalizeRun(v: Record<string, unknown>): RunJson {
  const arr = (k: string): unknown[] => (Array.isArray(v[k]) ? (v[k] as unknown[]) : []);
  const obj = (k: string): Record<string, unknown> => (v[k] !== null && typeof v[k] === 'object' && !Array.isArray(v[k]) ? (v[k] as Record<string, unknown>) : {});
  return {
    ...(v as unknown as RunJson),
    app: obj('app') as unknown as RunJson['app'],
    pref: obj('pref') as unknown as RunJson['pref'],
    layers: obj('layers') as unknown as RunJson['layers'],
    summary: obj('summary') as unknown as RunJson['summary'],
    chunks: arr('chunks') as RunJson['chunks'],
    warnings: arr('warnings') as RunJson['warnings'],
    presets: arr('presets') as RunJson['presets'],
    easeArityAdjusted: arr('easeArityAdjusted') as RunJson['easeArityAdjusted'],
    commands: arr('commands') as RunJson['commands'],
    frames: arr('frames') as RunJson['frames'],
  };
}

// ---------------------------------------------------------------------------------------------------------------
// the ingest

interface Expectation {
  token: string;
  name: string;
  comp: string;
  index: number;
}

function expectedLayers(doc: ExportDoc): Expectation[] {
  const out: Expectation[] = [];
  for (const c of doc.comps ?? []) (c.layers ?? []).forEach((l, i) => out.push({ token: l.identity.token, name: l.identity.name, comp: c.id, index: i }));
  return out;
}

function sha256(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** Everything ingestEvidence computes, for callers that want more than the report items. */
export function readEvidence(dir: string, opts: EvidenceOptions = {}): EvidenceResult {
  const abs = path.resolve(dir);
  const evidenceDir = path.basename(abs) === 'EVIDENCE' ? abs : path.join(abs, 'EVIDENCE');
  const bundleDir = path.dirname(evidenceDir);
  const items: ReportItem[] = [];
  const res: EvidenceResult = { bundleDir, evidenceDir, items, run: null, source: null, manifest: null, expected: null, layers: [], frames: [], summaryMd: '', summaryFile: null };
  const sleep = opts.sleep ?? sleepSync;

  // the manifest first: it says which build the evidence should belong to
  const man = readBundleManifest(bundleDir);
  res.manifest = man?.manifest ?? null;
  if (!man) items.push(item('warn', 'EVIDENCE_MANIFEST_MISSING', `no manifest.json or *.manifest.jsx in ${bundleDir}; the build id and chunk checksums cannot be checked`));

  // when EVIDENCE/ is missing (dropped in transport) the runtime saves run-<nn>.aep at the bundle root instead
  const rootGroups = evidenceAepGroups(bundleDir).filter((g) => g.kind === 'run');
  if (!existsSync(evidenceDir) && rootGroups.length === 0) {
    items.push(item('error', 'EVIDENCE_RUN_MISSING', `${evidenceDir} does not exist: the bundle has not been run, or the runtime could not save its evidence`));
    return finish(res, opts);
  }

  // 1. the run evidence: run.json or the newest run-<nn>.aep (EVIDENCE/ first, then the bundle root)
  const groups = existsSync(evidenceDir) ? evidenceAepGroups(evidenceDir) : [];
  const runGroup = [...groups].reverse().find((g) => g.kind === 'run') ?? [...rootGroups].reverse()[0] ?? null;
  const runFile = path.join(evidenceDir, 'run.json');
  const fileTime = existsSync(runFile) ? statSync(runFile).mtimeMs : -1;
  type Source = { channel: 'file' | 'folders'; files: string[]; text: () => string | null };
  const sources: Source[] = [];
  if (runGroup) sources.push({ channel: 'folders', files: runGroup.parts, text: () => readChannelParts(runGroup.parts, 'run') });
  if (fileTime >= 0) sources.push({ channel: 'file', files: [runFile], text: () => readFileSync(runFile, 'utf8') });
  if (sources.length === 2 && fileTime > (runGroup as AepGroup).mtime) sources.reverse();
  if (sources.length === 0) {
    items.push(item('error', 'EVIDENCE_RUN_MISSING', `no run.json and no run-<nn>.aep in ${evidenceDir}: the runtime did not finish (see the report palette or README-RUN.txt)`));
    return finish(res, opts);
  }

  let runRaw: unknown = null;
  let used: Source | null = null;
  for (const s of sources) {
    try {
      const text = s.text();
      if (text === null) throw new Error(`no AEB:run payload in ${s.files.map((f) => path.basename(f)).join(', ')}`);
      runRaw = JSON.parse(text);
      used = s;
      break;
    } catch (e) {
      const code = e instanceof RifxError ? e.code : e instanceof SyntaxError ? 'JSON' : 'READ';
      // a payload that is there but is not JSON is EVIDENCE_JSON_INVALID; a channel that cannot be reassembled
      // (a missing chunk, no END marker, no AEB:run folders) means the run evidence is effectively missing
      items.push(item('error', code === 'JSON' ? 'EVIDENCE_JSON_INVALID' : 'EVIDENCE_RUN_MISSING', `${s.files.map((f) => path.basename(f)).join(' + ')}: ${(e as Error).message}`, { data: { reason: code, ...(e instanceof RifxError ? e.details : {}) } }));
    }
  }
  if (!used) return finish(res, opts);
  // the folder channel leaves no text on disk, and the file channel's run.json would take its place on the next ingest: this name is not read back
  if (used.channel === 'folders' && existsSync(evidenceDir)) {
    try {
      writeFileSync(path.join(evidenceDir, 'run.decoded.json'), `${JSON.stringify(runRaw, null, 1)}\n`);
    } catch {
      // a read-only evidence folder costs the convenience, never the verdict
    }
  }
  if (used.files.length > 1) items.push(item('info', 'EVIDENCE_SPLIT', `run evidence was split across ${used.files.length} part files; reassembled in part order`, { data: { files: used.files.map((f) => path.basename(f)) } }));
  res.source = { channel: used.channel, files: used.files };
  items.push(item('info', 'EVIDENCE_CHANNEL', `run.json read from ${used.channel === 'file' ? 'EVIDENCE/run.json (written directly, the write preference was on)' : `${used.files.map((f) => path.basename(f)).join(' + ')} (the folder-name channel)`}`, { data: { channel: used.channel } }));
  // when both channels exist, they must agree
  const other = sources.find((s) => s !== used);
  if (other) {
    try {
      const t = other.text();
      if (t !== null && JSON.stringify(JSON.parse(t)) !== JSON.stringify(runRaw)) {
        items.push(item('warn', 'EVIDENCE_CHANNEL', `${other.files.map((f) => path.basename(f)).join(' + ')} disagrees with the newer evidence that was used; it is probably from an earlier run`));
      }
    } catch {
      /* the older copy is unreadable: ignore */
    }
  }

  const shape = runJsonProblems(runRaw);
  if (shape.includes('not a JSON object') || shape.includes('layers')) {
    items.push(item('error', 'EVIDENCE_JSON_INVALID', `run.json does not read as RunJson (missing or wrong: ${shape.join(', ')})`, { data: { fields: shape } }));
    return finish(res, opts);
  }
  if (shape.length > 0) items.push(item('warn', 'EVIDENCE_JSON_INVALID', `run.json lacks or mistypes ${shape.join(', ')}; those checks are skipped`, { data: { fields: shape } }));
  else {
    // the committed contract (src/ir/run.schema.json, closed objects): a runtime that writes an undeclared or mistyped field
    const schema = validateContract('RunJson', runRaw);
    if (schema.length > 0) items.push(item('warn', 'EVIDENCE_JSON_INVALID', `run.json does not conform to src/ir/run.schema.json: ${schema.slice(0, 5).join('; ')}${schema.length > 5 ? ` (+${schema.length - 5} more)` : ''}`, { data: { schema } }));
  }
  // frames older than this run's start belong to an earlier run of the same bundle (frames are not numbered by run)
  const sourceMtime = Math.max(...used.files.map((f) => statSync(f).mtimeMs));
  const runMs = typeof (runRaw as { summary?: { ms?: unknown } }).summary?.ms === 'number' ? ((runRaw as { summary: { ms: number } }).summary.ms) : 0;
  const runStart = sourceMtime - runMs - FRAME_SLACK_MS;
  const run = normalizeRun(runRaw as Record<string, unknown>);
  res.run = run;

  // 2. build id and checksums against the manifest
  const manifest = res.manifest;
  if (manifest?.buildId && run.buildId && manifest.buildId !== run.buildId) {
    items.push(item('error', 'BUILD_ID_MISMATCH', `run.json is from build ${run.buildId} but this bundle is build ${manifest.buildId}; the evidence belongs to another bundle`, { data: { run: run.buildId, manifest: manifest.buildId } }));
  }
  const chunkFiles = (manifest?.chunks ?? []).filter((c) => c && typeof c.file === 'string');
  for (const c of chunkFiles) {
    const file = path.join(bundleDir, c.file);
    if (!existsSync(file)) {
      items.push(item('warn', 'CHECKSUM_MISMATCH', `${c.file} listed in the manifest is missing from the bundle`, { at: c.file }));
      continue;
    }
    const buf = readFileSync(file);
    const hash = sha256(buf);
    const bad: string[] = [];
    if (typeof c.bytes === 'number' && c.bytes !== buf.length) bad.push(`${buf.length} bytes, manifest ${c.bytes}`);
    if (typeof c.sha256 === 'string' && c.sha256 !== hash) bad.push('sha256 differs');
    if (typeof c.sha8 === 'string' && c.sha8 !== hash.slice(0, 8)) bad.push(`sha8 ${hash.slice(0, 8)}, manifest ${c.sha8}`);
    if (bad.length) items.push(item('warn', 'CHECKSUM_MISMATCH', `${c.file} changed since the build (${bad.join(', ')}); the evidence may describe different data`, { at: c.file }));
  }
  if (chunkFiles.length > 0) {
    const loaded = new Set(run.chunks.map((c) => path.basename(String(c.file))));
    const notLoaded = chunkFiles.map((c) => path.basename(c.file)).filter((f) => !loaded.has(f));
    if (notLoaded.length > 0) items.push(item('warn', 'EVIDENCE_SUMMARY_MISMATCH', `the runtime did not record loading ${notLoaded.join(', ')}`, { data: { notLoaded } }));
  }

  // 3. calibration and preference
  if (run.calibration === 'default') {
    items.push(item('warn', 'CALIBRATION_DEFAULT', `the run used the default calibration (AE ${run.app?.version ?? '?'} on ${run.app?.os ?? '?'} has no measured entry): conservative mode, calibrated features are needs-human`, { data: { app: run.app } }));
  }
  if (run.pref?.state === 'unknown') items.push(item('info', 'PREF_UNKNOWN', 'the runtime could not read the scripting write preference'));

  // 4. layers against the expected tree
  const expectedFile = findExpected(bundleDir, run.buildId || manifest?.buildId || null, manifest, opts);
  let expected: ExportDoc | null = null;
  if (expectedFile) {
    try {
      expected = JSON.parse(readFileSync(expectedFile, 'utf8')) as ExportDoc;
      res.expected = { file: expectedFile, doc: expected };
    } catch (e) {
      items.push(item('warn', 'SNAPSHOT_MISSING', `${expectedFile} is not readable JSON: ${(e as Error).message}`));
    }
  } else {
    items.push(item('warn', 'SNAPSHOT_MISSING', `no expected.export.json for build ${run.buildId || manifest?.buildId || '?'} (looked in the bundle and .aeb/builds/<buildId>/ above it); layers are listed but not compared`));
  }
  const exp = expected ? expectedLayers(expected) : [];
  const expByToken = new Map(exp.map((e) => [e.token, e]));
  const rows: LayerRow[] = [];
  for (const e of exp) {
    const got = run.layers[e.token];
    if (!got) {
      rows.push({ token: e.token, name: e.name, comp: e.comp, layerId: null, ms: null, status: 'missing' });
      items.push(item('error', 'EVIDENCE_LAYER_MISSING', `layer ${JSON.stringify(e.name)} (${e.token}) is in the build but not in run.json: it was never built`, { at: e.token, data: { comp: e.comp } }));
    }
  }
  for (const [token, l] of Object.entries(run.layers)) {
    const e = expByToken.get(token);
    const row: LayerRow = {
      token,
      name: e?.name ?? null,
      comp: e?.comp ?? null,
      layerId: typeof l.layerId === 'number' ? l.layerId : null,
      ms: typeof l.ms === 'number' ? l.ms : null,
      status: l.failed ? 'failed' : expected && !e ? 'unexpected' : 'built',
    };
    if (l.failed) row.failed = l.failed;
    if (l.font) row.font = l.font;
    if (typeof l.composedLineCount === 'number') row.composedLineCount = l.composedLineCount;
    if (Array.isArray(l.baselineLocs)) row.baselineLocs = l.baselineLocs;
    rows.push(row);
    if (l.failed) {
      items.push(item('error', 'EVIDENCE_LAYER_FAILED', `layer ${JSON.stringify(row.name ?? token)} failed at ${l.failed.step}: ${l.failed.error} (line ${l.failed.line})`, { at: token, data: l.failed }));
    } else if (expected && !e) {
      items.push(item('warn', 'EVIDENCE_LAYER_UNEXPECTED', `run.json reports layer ${token}, which the build's expected tree does not hold`, { at: token }));
    }
    const f = l.font;
    if (f && (f.isSubstitute || f.status === 'substitute' || f.status === 'missing')) {
      items.push(
        item('warn', 'FONT_SUBSTITUTED', `layer ${JSON.stringify(row.name ?? token)}: font ${f.name} is ${f.status === 'missing' ? 'missing' : 'substituted'}${f.chosen ? `, AE used ${f.chosen}` : ''}`, {
          at: token,
          data: f,
        }),
      );
    }
  }
  res.layers = rows;

  // 4b. text readback against the build's placement predictions (10.13)
  const snapFile = findSnapshot(bundleDir, run.buildId || manifest?.buildId || null, manifest, expectedFile, opts);
  let snapshot: Snapshot | null = null;
  if (snapFile) {
    try {
      snapshot = JSON.parse(readFileSync(snapFile, 'utf8')) as Snapshot;
    } catch (e) {
      items.push(item('warn', 'SNAPSHOT_MISSING', `${snapFile} is not readable JSON (${(e as Error).message}); the text readback is not compared`));
    }
  } else if (Object.values(run.layers).some((l) => typeof l.composedLineCount === 'number')) {
    items.push(item('warn', 'SNAPSHOT_MISSING', `no snapshot.json for build ${run.buildId || manifest?.buildId || '?'}; composedLineCount and baselineLocs are listed but not compared with the prediction`));
  }
  if (snapshot?.build) items.push(...textReadbackItems(run, snapshot.build), ...textStyleItems(run, snapshot.build), ...textContentItems(run, snapshot.build));
  res.snapshot = snapshot && snapFile ? { file: snapFile, doc: snapshot } : null;

  // 5. a full export in the evidence: names and order per comp
  const exportGroup = [...groups].reverse().find((g) => g.kind === 'export') ?? null;
  let exportDoc: ExportDoc | null = null;
  try {
    const t = (runGroup && readChannelParts(runGroup.parts, 'export')) ?? (exportGroup ? readChannelParts(exportGroup.parts, 'export') : null);
    if (t) exportDoc = JSON.parse(t) as ExportDoc;
  } catch (e) {
    items.push(item('warn', 'EVIDENCE_JSON_INVALID', `the export evidence could not be read: ${(e as Error).message}`));
  }
  if (exportDoc && expected && exportDoc.scope === 'full') {
    for (const ec of expected.comps ?? []) {
      const ac = (exportDoc.comps ?? []).find((c) => c.id === ec.id || c.name === ec.name);
      if (!ac) {
        items.push(item('error', 'EVIDENCE_LAYER_MISSING', `comp ${JSON.stringify(ec.name)} is missing from the export`, { at: ec.id, data: { source: 'export' } }));
        continue;
      }
      const want = ec.layers.map((l) => l.identity.token);
      const have = ac.layers.map((l) => l.identity.token);
      for (const l of ec.layers) {
        const got = ac.layers.find((x) => x.identity.token === l.identity.token);
        if (!got) items.push(item('error', 'EVIDENCE_LAYER_MISSING', `export of ${JSON.stringify(ec.name)} lacks layer ${JSON.stringify(l.identity.name)}`, { at: l.identity.token, data: { source: 'export' } }));
        else if (got.identity.name !== l.identity.name) items.push(item('info', 'EVIDENCE_LAYER_RENAMED', `layer ${l.identity.token} is named ${JSON.stringify(got.identity.name)} in AE, ${JSON.stringify(l.identity.name)} in the build`, { at: l.identity.token, data: { source: 'export' } }));
      }
      for (const t of have) if (!want.includes(t)) items.push(item('warn', 'EVIDENCE_LAYER_UNEXPECTED', `export of ${JSON.stringify(ec.name)} holds layer ${t}, which the build does not`, { at: t, data: { source: 'export' } }));
      const common = want.filter((t) => have.includes(t));
      const order = have.filter((t) => want.includes(t));
      if (common.join('\n') !== order.join('\n')) items.push(item('warn', 'EVIDENCE_LAYER_ORDER', `layer order in ${JSON.stringify(ec.name)} differs from the build`, { at: ec.id, data: { source: 'export', build: common, ae: order } }));
    }
  }

  // 6. the summary block against what we counted
  const s = run.summary as Partial<RunJson['summary']>;
  const counted = { layers: Object.keys(run.layers).length, failed: rows.filter((r) => r.status === 'failed').length, substitutedFonts: rows.filter((r) => r.font && (r.font.isSubstitute || r.font.status === 'substitute' || r.font.status === 'missing')).length };
  const mismatches: string[] = [];
  if (typeof s.failed === 'number' && s.failed !== counted.failed) mismatches.push(`summary.failed ${s.failed}, layers marked failed ${counted.failed}`);
  if (typeof s.substitutedFonts === 'number' && s.substitutedFonts !== counted.substitutedFonts) mismatches.push(`summary.substitutedFonts ${s.substitutedFonts}, substituted text layers ${counted.substitutedFonts}`);
  if (typeof s.layers === 'number' && expected && s.layers !== exp.length) mismatches.push(`summary.layers ${s.layers}, the build expects ${exp.length}`);
  if (typeof s.layers === 'number' && typeof s.built === 'number' && typeof s.failed === 'number' && typeof s.skipped === 'number' && s.built + s.failed + s.skipped !== s.layers) {
    mismatches.push(`built ${s.built} + failed ${s.failed} + skipped ${s.skipped} is not ${s.layers}`);
  }
  if (typeof s.presets === 'number' && s.presets !== run.presets.length) mismatches.push(`summary.presets ${s.presets}, preset records ${run.presets.length}`);
  if (mismatches.length) items.push(item('warn', 'EVIDENCE_SUMMARY_MISMATCH', `run.json summary disagrees with its own records or the build: ${mismatches.join('; ')}`, { data: { summary: s, counted } }));

  // 7. presets, commands, ease arity, font sync
  for (const p of run.presets) {
    const reasons: string[] = [];
    if (p.n1 !== p.n0) reasons.push(`comp numLayers ${p.n0} -> ${p.n1} (a new layer received the gradient: nothing was selected)`);
    if (p.g1 !== p.g0) reasons.push(`Root Vectors numProperties ${p.g0} -> ${p.g1} (a new group was appended: only the layer was selected)`);
    if (reasons.length) items.push(item('error', 'GRADIENT_PRESET_FAILED', `preset ${p.item} on ${p.token}: ${reasons.join('; ')}`, { at: p.token, data: p }));
  }
  if (typeof s.presetFailures === 'number' && s.presetFailures > 0 && !items.some((i) => i.code === 'GRADIENT_PRESET_FAILED')) {
    items.push(item('error', 'GRADIENT_PRESET_FAILED', `run.json counts ${s.presetFailures} preset failure(s)`));
  }
  for (const c of run.commands) {
    if (!c.verified) items.push(item('warn', 'COMMAND_UNVERIFIED', `executeCommand(${c.id})${c.token ? ` for ${c.token}` : ''} was not verified by readback${c.retriedInViewer ? ' even after the retry with the comp open' : ''}`, { ...(c.token ? { at: c.token } : {}), data: c }));
  }
  for (const a of run.easeArityAdjusted) items.push(item('info', 'EASE_ARITY_ADJUSTED', `${a.token} ${a.matchPath}: ease arity ${a.from} -> ${a.to}`, { at: a.token, data: a }));
  if (run.fontSync?.frozen) {
    items.push(run.fontSync.restored ? item('info', 'FONT_SYNC_FROZEN', 'font sync was frozen during the build and restored') : item('warn', 'FONT_SYNC_FROZEN', 'font sync was frozen during the build and NOT restored: Preferences may still have it frozen'));
  }

  // 8. the runtime's own warnings, without repeating what was reported above
  const seen = new Set(items.map((i) => `${i.code}|${i.at ?? ''}`));
  for (const w of run.warnings) {
    const at = w.token ?? w.layerName;
    const key = `${w.code}|${at ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push(item(RUNTIME_WARNING_LEVELS[w.code] ?? 'warn', w.code, `${w.type}${w.layerName ? ` ${JSON.stringify(w.layerName)}` : ''}: ${w.detail}`, { ...(at ? { at } : {}), data: { from: 'run.json', type: w.type } }));
  }

  // 9. frames
  const frames: EvidenceFrame[] = [];
  const listed = new Set<string>();
  const fresh = (p: string): boolean => {
    try {
      return statSync(p).mtimeMs >= runStart;
    } catch {
      return false;
    }
  };
  for (const f of run.frames) {
    const file = path.basename(String(f.file));
    listed.add(file);
    const full = path.join(evidenceDir, file);
    let exists = existsSync(full);
    let stale = false;
    // saveFrameToPng writes asynchronously: wait for a file from THIS run, not merely for a file
    if (f.written && !(exists && fresh(full))) {
      const step = 250;
      for (let waited = 0; !(exists && fresh(full)) && waited < (opts.frameWaitMs ?? FRAME_WAIT_MS); waited += step) {
        sleep(step);
        exists = existsSync(full);
      }
    }
    if (exists && !fresh(full)) {
      items.push(
        item('warn', 'EVIDENCE_FRAME_STALE', `${file} is older than this run (it is from an earlier run of the bundle${f.written ? '; this run\'s write never landed' : '; saveFrameToPng threw this time'}); it is not compared. Save it again with Composition > Save Frame As`, {
          at: file,
          data: f,
        }),
      );
      exists = false;
      stale = true;
    }
    const manual = exists && !f.written;
    frames.push({ n: f.n, file, path: full, exists, written: !!f.written, manual, ...(stale ? { stale } : {}) });
    if (manual) items.push(item('info', 'EVIDENCE_FRAMES_MANUAL', `${file} was saved by hand (saveFrameToPng did not write it); accepted by name`, { at: file }));
    if (!exists && !items.some((i) => i.code === 'EVIDENCE_FRAME_STALE' && i.at === file)) {
      items.push(
        item('error', 'EVIDENCE_FRAME_MISSING', `${file} (frame ${f.n}) is not in EVIDENCE/${f.written ? ' after the wait' : ': saveFrameToPng threw'}; save it with Composition > Save Frame As (README-RUN.txt lists the time) or render the queued PNG item`, {
          at: file,
          data: f,
        }),
      );
    }
  }
  // frames the manifest lists (options.frames) that run.json does not: the runtime stopped before saving them
  const planned = Array.isArray(manifest?.options?.frames) ? (manifest?.options?.frames as unknown[]).filter((n): n is number => typeof n === 'number') : [];
  for (const n of planned) {
    const file = `frame-${n}.png`;
    if (listed.has(file)) continue;
    listed.add(file);
    const full = path.join(evidenceDir, file);
    const exists = existsSync(full);
    frames.push({ n, file, path: full, exists, written: null, manual: exists });
    if (exists) items.push(item('info', 'EVIDENCE_FRAMES_MANUAL', `${file} is listed in the manifest but not in run.json; accepted by name`, { at: file }));
    else items.push(item('error', 'EVIDENCE_FRAME_MISSING', `${file} (frame ${n}) is listed in the manifest but run.json never recorded it and it is not in EVIDENCE/; save it with Composition > Save Frame As (README-RUN.txt lists the time)`, { at: file }));
  }
  for (const f of readdirSync(evidenceDir)) {
    const m = FRAME_RE.exec(f);
    if (!m || listed.has(f)) continue;
    frames.push({ n: Number(m[1]), file: f, path: path.join(evidenceDir, f), exists: true, written: null, manual: true });
    items.push(item('info', 'EVIDENCE_FRAMES_MANUAL', `${f} is not listed in run.json; accepted by name as a hand-saved frame`, { at: f }));
  }
  frames.sort((a, b) => a.n - b.n);
  res.frames = frames;

  // 10. Phase 1: render.compare per frame through the hook (each compare writes its own CompareResult; the hook's
  // results are the index, written as compare-index.json so compare.json always means one CompareResult)
  const present = frames.filter((f) => f.exists);
  if (opts.compareFrames) {
    const ctx: CompareHookContext = { bundleDir, evidenceDir, run, expected, snapshot, staleFrames: frames.filter((f) => f.stale).map((f) => f.n), ...(snapFile ? { snapshotFile: snapFile } : {}), ...(opts.preview === undefined ? {} : { preview: opts.preview }) };
    const out = opts.compareFrames(present, ctx);
    items.push(...out.items);
    if (out.results !== undefined && opts.write !== false) writeFileSync(path.join(evidenceDir, 'compare-index.json'), `${JSON.stringify(out.results, null, 1)}\n`);
  } else if (present.length > 0) {
    items.push(item('warn', 'EVIDENCE_COMPARE_SKIPPED', `the ${present.length} evidence frame(s) were not compared with anything: no preview folder was found (aeb render <ir> -o preview/<name> --frames ${present.map((f) => f.n).join(',')}, then --preview) and no --figma export was given`));
  }

  return finish(res, opts);
}

// ---------------------------------------------------------------------------------------------------------------
// summary.md

function mdCell(s: unknown): string {
  return cell(String(s ?? ''));
}

export function renderSummary(res: EvidenceResult): string {
  const run = res.run;
  const L: string[] = [];
  const errors = res.items.filter((i) => i.level === 'error').length;
  const warns = res.items.filter((i) => i.level === 'warn').length;
  L.push(`# Evidence summary: ${oneLine(path.basename(res.bundleDir))}`, '');
  const human = res.items.filter((i) => i.level === 'needs-human').length;
  // a failed compare gate is an error item (COMPARE_FAILED), so the verdict and the exit status follow the gates
  L.push(`Verdict: ${errors ? `${errors} error(s)` : 'no errors'}, ${human ? `${human} needs-human, ` : ''}${warns} warning(s).`, '');
  if (run) {
    L.push(`- Build: ${mdCell(run.buildId)}${res.manifest?.buildId ? ` (bundle ${mdCell(res.manifest.buildId)})` : ''}`);
    L.push(`- After Effects ${mdCell(run.app?.version)} (build ${mdCell(run.app?.buildNumber)}), ExtendScript ${mdCell(run.app?.esVersion)}, ${mdCell(run.app?.os)}`);
    L.push(`- Calibration: ${mdCell(run.calibration)}; write preference: ${mdCell(run.pref?.state)}`);
    L.push(`- Evidence channel: ${res.source ? `${res.source.channel} (${res.source.files.map((f) => path.basename(f)).join(', ')})` : 'none'}`);
    if (run.projectPath) L.push(`- Project: ${mdCell(run.projectPath)}`);
    const s = run.summary as Partial<RunJson['summary']>;
    L.push(`- Summary: ${mdCell(s.layers)} layers, ${mdCell(s.built)} built, ${mdCell(s.failed)} failed, ${mdCell(s.skipped)} skipped, ${mdCell(s.textLayers)} text, ${mdCell(s.substitutedFonts)} substituted font(s), ${mdCell(s.presets)} preset(s) with ${mdCell(s.presetFailures)} failure(s), ${mdCell(s.ms)} ms`);
    L.push(`- Expected tree: ${res.expected ? mdCell(path.relative(res.bundleDir, res.expected.file) || res.expected.file) : 'not found'}`);
  } else {
    L.push('No readable run.json: see the items below.');
  }
  L.push('');

  const failed = res.layers.filter((l) => l.status === 'failed' || l.status === 'missing');
  L.push('## Failures', '');
  if (failed.length === 0) L.push('None.');
  for (const l of failed) {
    L.push(l.status === 'missing' ? `- ${mdLead(l.name ?? l.token)} (${mdCell(l.token)}): never built (not in run.json)` : `- ${mdLead(l.name ?? l.token)} (${mdCell(l.token)}): failed at ${mdCell(l.failed?.step)}: ${mdCell(l.failed?.error)} (line ${mdCell(l.failed?.line)})`);
  }
  L.push('');

  const subs = res.layers.filter((l) => l.font && (l.font.isSubstitute || l.font.status === 'substitute' || l.font.status === 'missing'));
  L.push('## Font substitutions', '');
  if (subs.length === 0) L.push('None.');
  for (const l of subs) {
    const f = l.font as NonNullable<LayerRow['font']>;
    L.push(`- ${mdLead(l.name ?? l.token)}: ${mdCell(f.name)} is ${f.status === 'missing' ? 'missing' : 'substituted'}${f.chosen ? `, AE used ${mdCell(f.chosen)}` : ''}; candidates tried: ${mdCell((f.candidates ?? []).join(', ') || 'none')}`);
  }
  L.push('');

  L.push('## Layers', '');
  if (res.layers.length === 0) L.push('None reported.');
  else {
    L.push('| Token | Name | Comp | AE id | ms | Status | Font | Lines |', '|---|---|---|---|---|---|---|---|');
    for (const l of res.layers) {
      L.push(
        `| ${mdCell(l.token)} | ${mdCell(l.name ?? '')} | ${mdCell(l.comp ?? '')} | ${mdCell(l.layerId ?? '')} | ${mdCell(l.ms ?? '')} | ${l.status} | ${mdCell(l.font ? `${l.font.name} (${l.font.status})` : '')} | ${mdCell(l.composedLineCount ?? '')} |`,
      );
    }
  }
  L.push('');

  L.push('## Frames', '');
  if (res.frames.length === 0) L.push('None listed.');
  for (const f of res.frames) L.push(`- ${f.file} (frame ${f.n}): ${f.exists ? (f.manual ? 'present, saved by hand' : 'present') : 'MISSING'}`);
  const compared = res.items.filter((i) => i.code === 'EVIDENCE_FRAME_COMPARED');
  L.push('', compared.length ? `Frame compares (each compare-<n>/ or verify-figma/ folder holds one compare.json; compare-index.json lists them):` : 'No frame was compared (EVIDENCE_COMPARE_SKIPPED says why).');
  for (const i of compared) L.push(`- ${mdCell(i.message)}`);
  // decision D1: text is gated on its geometry (ink bbox, whole-text shift, line count); list every text layer that did not
  // pass, with the reason, per compare (the passing ones are counted in the line above)
  const textRows: string[] = [];
  for (const i of compared) {
    const d = (i.data ?? {}) as { frame?: unknown; against?: unknown; text?: { id: string; pass: boolean | null; note?: string }[] };
    for (const t of d.text ?? []) if (t.pass !== true) textRows.push(`| ${mdCell(d.frame)} | ${mdCell(d.against)} | ${mdCell(t.id)} | ${t.pass === false ? 'FAIL' : 'not gated'} | ${mdCell(t.note ?? '')} |`);
  }
  if (textRows.length > 0) L.push('', 'Text layers that did not pass on geometry (ink bbox 1 px, whole-text shift 0.75 px, equal line count; the passing ones are excluded from the pixel scores):', '', '| Frame | Against | Layer | Verdict | Why |', '|---|---|---|---|---|', ...textRows);
  L.push('');

  L.push('## Report items', '');
  if (res.items.length === 0) L.push('None.');
  for (const i of res.items) L.push(`- ${i.level} ${i.code}${i.at ? ` at ${mdCell(i.at)}` : ''}: ${mdCell(i.message)}`);
  L.push('');
  return L.join('\n');
}

function finish(res: EvidenceResult, opts: EvidenceOptions): EvidenceResult {
  res.summaryMd = renderSummary(res);
  if (opts.write !== false && existsSync(res.evidenceDir)) {
    const file = path.join(res.evidenceDir, 'summary.md');
    writeFileSync(file, res.summaryMd);
    res.summaryFile = file;
  }
  return res;
}

/** The section 4 contract: ingest a bundle's EVIDENCE/, write EVIDENCE/summary.md, return the findings. */
export function ingestEvidence(dir: string, opts: EvidenceOptions = {}): ReportItem[] {
  return readEvidence(dir, opts).items;
}
