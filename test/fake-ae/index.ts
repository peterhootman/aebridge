// The fake After Effects (ARCHITECTURE section 4, fake-ae row; section 12 item 2).
//
// runJsx(bundleDir, { appVersion }) runs a build bundle's entry script against a fresh fake AE, then runs
// aeb-export.jsx --full against the tree the build left, and returns { export, calls, run }: `run` is run.json
// reassembled from the folder-name channel of the EVIDENCE/run-<nn>.aep the runtime saved (exactly as Node reads
// a real .aep, through src/ae/rifx.ts), `export` the ExportDoc from EVIDENCE/export-<nn>.aep the same way (or the
// file channel when the write preference is on and no .aep carries it), `calls` the CallLog.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readChannelParts, walkRifx } from '../../src/ae/rifx.ts';
import { FakeAe } from './host.ts';
import { FakeAeError, type CallLog, type ExportDoc, type FakeAeOptions, type RunJson, type RunJsxOptions, type RunJsxResult } from './types.ts';
import { realToVirtual, virtualBase } from './vfs.ts';

export { FakeAe } from './host.ts';
export type { RunOptions, RunOutcome } from './host.ts';
export { FakeAeError } from './types.ts';
export { compareExports, flattenProps } from './compare.ts';
export type { ExportDiff } from './compare.ts';
export type { CallEntry, CallLog, FakeAeOptions, FontSpec, RunJsxOptions, RunJsxResult, SaveRecord, Violation } from './types.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');
const RUNTIME_DIST = path.join(REPO, 'runtime', 'dist');

/** Injected right after aeb-export.config.jsx so the exporter runs --full (File > Scripts passes no arguments). */
export const FULL_OVERRIDE = "if (typeof AEB_EXPORT === 'object' && AEB_EXPORT !== null) { AEB_EXPORT.full = true; AEB_EXPORT.scope = 'full'; }";
/** Defined before the exporter when the bundle has no aeb-export.config.jsx. */
export const FULL_PRELUDE = "var AEB_EXPORT = { full: true, scope: 'full', channel: 'folders', harness: true };";

export function createFakeAe(opts: FakeAeOptions = {}): FakeAe {
  return new FakeAe(opts);
}

/** The bundle's entry: the one <name>.jsx that is not the exporter, its config, the manifest or a data chunk. */
export function findEntry(bundleDir: string): string {
  const all = readdirSync(bundleDir).filter((f) => f.endsWith('.jsx'));
  const candidates = all.filter((f) => !/^aeb-export(\.config)?\.jsx$/.test(f) && !/\.manifest\.jsx$/.test(f) && !/\.data\.\d+\.jsx$/.test(f));
  if (candidates.length === 1) return path.join(bundleDir, candidates[0] as string);
  const update = candidates.filter((f) => /-update\.jsx$/.test(f));
  if (update.length === 1 && candidates.length === 2) return path.join(bundleDir, update[0] as string);
  throw new FakeAeError('ENTRY_MISSING', `cannot pick the entry script in ${bundleDir}: ${candidates.length ? candidates.join(', ') : 'no candidate .jsx'}`);
}

/** opts.exporter, else <bundleDir>/aeb-export.jsx, else runtime/dist/aeb-export.jsx. */
export function resolveExporter(bundleDir: string, exporter?: string): string {
  const tries = [exporter ? path.resolve(bundleDir, exporter) : null, path.join(bundleDir, 'aeb-export.jsx'), path.join(RUNTIME_DIST, 'aeb-export.jsx')];
  for (const t of tries) if (t && existsSync(t)) return t;
  throw new FakeAeError('EXPORTER_MISSING', `no aeb-export.jsx in ${bundleDir} or ${RUNTIME_DIST} (build the runtime first: npm run build:runtime)`);
}

/**
 * Every AEB channel payload the fake's saved projects carry, from the newest `<name>-<nn>.aep` per name (split
 * parts `<name>-<nn>.<k>.aep` merged), read through src/ae/rifx.ts exactly as a real .aep is.
 */
export function readSavedChannels(fake: FakeAe): Record<string, string> {
  const groups = new Map<string, { nn: number; parts: { k: number; data: Buffer }[] }>();
  for (const f of fake._vfs.files()) {
    const m = /^([A-Za-z0-9_]+)-(\d{2,})(?:\.(\d+))?\.aep$/.exec(virtualBase(f.path));
    if (!m) continue;
    const name = m[1] as string;
    const nn = Number(m[2]);
    const k = m[3] === undefined ? 0 : Number(m[3]);
    const g = groups.get(name);
    if (!g || nn > g.nn) groups.set(name, { nn, parts: [{ k, data: f.data }] });
    else if (nn === g.nn) g.parts.push({ k, data: f.data });
  }
  const out: Record<string, string> = {};
  for (const [name, g] of groups) {
    // every part is a complete channel of its own (lib/aeb-evidence.jsx restarts the indices and writes an END per
    // part), so the parts are read one by one in part order and their texts joined, exactly as src/ae does
    const perPart = g.parts.sort((a, b) => a.k - b.k).map((p) => walkRifx(p.data));
    let payloads;
    try {
      payloads = readChannelParts(perPart);
    } catch (e) {
      throw new FakeAeError('CHANNEL_INVALID', `${name}-${String(g.nn).padStart(2, '0')}.aep: ${(e as Error).message}`, { calls: fake.log });
    }
    for (const [k, p] of Object.entries(payloads)) if (k === name || out[k] === undefined) out[k] = p.text;
  }
  return out;
}

/** The file channel (write preference on): the newest EVIDENCE/<name>-<nn>.json or EVIDENCE/<name>.json. */
function readFileChannel(fake: FakeAe, name: string): string | null {
  let best: { nn: number; data: Buffer } | null = null;
  for (const f of fake._vfs.files()) {
    const m = new RegExp(`^${name}(?:-(\\d{2,}))?\\.json$`).exec(virtualBase(f.path));
    if (!m) continue;
    const nn = m[1] === undefined ? 0 : Number(m[1]);
    if (!best || nn >= best.nn) best = { nn, data: f.data };
  }
  return best ? best.data.toString('utf8') : null;
}

function parsePayload<T>(fake: FakeAe, name: string, text: string): T {
  try {
    return JSON.parse(text) as T;
  } catch (e) {
    throw new FakeAeError('CHANNEL_INVALID', `${name} payload is not JSON: ${(e as Error).message}`, { calls: fake.log });
  }
}

export interface RunBundleResult extends RunJsxResult {
  fake: FakeAe;
  channels: Record<string, string>;
}

/** runJsx with the FakeAe and every channel payload kept, for tests that look further. */
export function runBundle(bundleDir: string, opts: RunJsxOptions = {}): RunBundleResult {
  const bundleReal = path.resolve(bundleDir);
  const fake = new FakeAe({ ...opts, displayRoots: { ...(opts.displayRoots ?? {}), [bundleReal]: '<bundle>' } });
  const bundleV = realToVirtual(bundleReal);
  fake._currentFolder = bundleV;
  fake._bundleRoot = bundleV;
  // as `aeb ae run` does: the sidecar exists for the length of the launch and is gone afterwards
  const sidecar = `${bundleV}/EVIDENCE/.unattended`;
  if (opts.unattended) fake._vfs.writeFile(sidecar, Buffer.alloc(0));
  const entry = opts.entry ? path.resolve(bundleReal, opts.entry) : findEntry(bundleReal);
  fake.run({ file: realToVirtual(entry), label: 'build' });

  const exporterReal = resolveExporter(bundleReal, opts.exporter);
  const exportV = `${bundleV}/aeb-export.jsx`;
  const hasConfig = existsSync(path.join(bundleReal, 'aeb-export.config.jsx'));
  const runOpts: Parameters<FakeAe['run']>[0] = {
    file: exportV,
    label: 'export',
    extraIncludeDirs: [realToVirtual(path.dirname(exporterReal)), realToVirtual(RUNTIME_DIST)],
  };
  if (path.resolve(exporterReal) !== path.join(bundleReal, 'aeb-export.jsx')) runOpts.text = readFileSync(exporterReal, 'utf8');
  if (hasConfig) runOpts.injectAfter = { file: 'aeb-export.config.jsx', text: FULL_OVERRIDE };
  else runOpts.prelude = FULL_PRELUDE;
  fake.run(runOpts);
  if (opts.unattended) fake._vfs.remove(sidecar);

  const channels = readSavedChannels(fake);
  const calls: CallLog = fake.log;
  if (opts.outDir) fake.persist(opts.outDir, bundleReal);
  const runText = channels['run'] ?? readFileChannel(fake, 'run');
  const exportText = channels['export'] ?? readFileChannel(fake, 'export');
  const run = runText === null ? undefined : parsePayload<RunJson>(fake, 'run', runText);
  const exp = exportText === null ? undefined : parsePayload<ExportDoc>(fake, 'export', exportText);
  if (!run) throw new FakeAeError('RUN_JSON_MISSING', 'the build saved no run-<nn>.aep carrying the run channel (and wrote no run.json)', { calls, export: exp });
  if (!exp) throw new FakeAeError('EXPORT_MISSING', 'the exporter saved no export-<nn>.aep carrying the export channel (and wrote no export json)', { calls, run });
  if (exp.aebExport !== 1) throw new FakeAeError('CHANNEL_INVALID', `the export payload has aebExport ${String((exp as { aebExport?: unknown }).aebExport)}`, { calls, run, export: exp });
  if (fake._opts.failOnViolation && calls.violations.length > 0) {
    throw new FakeAeError('VIOLATIONS', calls.violations.map((v) => `${v.code}: ${v.detail}`).join('; '), { calls, run, export: exp });
  }
  return { export: exp, calls, run, fake, channels };
}

/** The section 4 contract: run the bundle, then aeb-export.jsx --full, and return { export, calls, run }. */
export function runJsx(bundleDir: string, opts: RunJsxOptions = {}): RunJsxResult {
  const r = runBundle(bundleDir, opts);
  return { export: r.export, calls: r.calls, run: r.run };
}
