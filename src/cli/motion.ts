// aeb motion run, aeb motion unbake and aeb motion verify (ARCHITECTURE.md sections 5.2 and 7, docs/dev-notes/phase2-contracts.md
// sections 3 and 4).
//
// aeb motion run is runScript (load, evaluate, selectors, bake, compile, isolate promotions through the planner: 5.2 step 2) plus
// what only the CLI knows: where the IR goes and that relative asset paths follow it. A MotionError is a refusal, the same way a
// BuildError is: nothing is written and its report goes beside the output.
//
// aeb motion verify is the exit of Phase 2: the ExportDoc the real exporter left, the build it came from, and checkEases over
// them. A gate that did not run must never read as passed, so no export, no snapshot and nothing compared are all exit 1.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { evidenceAepGroups, findExpected, findSnapshot, readBundleManifest, readChannelParts } from '../ae/evidence.ts';
import { RifxError } from '../ae/rifx.ts';
import type { AeirProject, ExportDoc, ReportItem, RunJson, Snapshot } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { channelPrecision, checkEases, type EaseCheckResult, type EaseCheckRow } from '../motion/check.ts';
import { MotionError, runScript, unbake } from '../motion/index.ts';
import type { RunOptions } from '../motion/types.ts';
import { walkTracks } from '../shared/compile.ts';
import { type CommandContext, type CommandResult, flag, resolvePath, str } from './context.ts';
import { EVIDENCE_JSON_INVALID, EXPORT_MISSING, readAepChannel } from './evidence.ts';
import { assetRootFor, irOutPath, readIr, writeIr } from './files.ts';
import { display } from './paths.ts';
import { CLI_CODES, CliError, item } from './report.ts';

const STAGE = 'motion';
/** One EASE_ROUNDTRIP_FAILED per failing row up to this many; ease-check.json holds them all. */
const FAILURE_ROWS = 50;

/**
 * Asset.path is relative to the IR's folder (files.ts), so an output in another folder would lose its images. A path whose
 * file cannot be found stays as it was: the build reports it, with more to say than this command can.
 */
function followAssets(doc: AeirProject, fromFile: string, toFile: string, cwd: string): void {
  if (path.dirname(fromFile) === path.dirname(toFile)) return;
  const root = assetRootFor(doc, fromFile, cwd);
  for (const asset of doc.assets) {
    if (path.isAbsolute(asset.path)) continue;
    const file = path.resolve(root, asset.path);
    if (existsSync(file)) asset.path = path.relative(path.dirname(toFile), file).split(path.sep).join('/');
  }
}

/** What a script made of the scene, which a reader would otherwise have to diff for. */
function summaryLines(doc: AeirProject, items: readonly ReportItem[]): string[] {
  const count = (code: string): number => items.filter((i) => i.code === code).length;
  const lines: string[] = [];
  let baked = 0;
  for (const comp of doc.comps) for (const layer of comp.layers) walkTracks(layer, (track) => void (baked += 'baked' in track ? 1 : 0));
  const promoted = count('ISOLATE_AUTO');
  const rounded = count('TIME_ROUNDED');
  if (baked > 0) lines.push(`${baked} track(s) baked (aeb motion unbake restores the authored keys)`);
  if (promoted > 0) lines.push(`${promoted} isolation precomp(s) promoted`);
  if (rounded > 0) lines.push(`${rounded} time(s) rounded to a whole frame`);
  return lines;
}

/** The refusal of a script: its report so far, then the error itself. Nothing was written. */
function refused(err: MotionError, reportDir: string): CommandResult {
  const message = err.message.startsWith(`${err.code}: `) ? err.message.slice(err.code.length + 2) : err.message;
  const items: ReportItem[] = [...err.items, item('error', err.code, STAGE, message, err.at === undefined ? {} : { at: err.at })];
  return { items, payload: null, text: err.message, reportDir, exitCode: 1 };
}

/** aeb motion run <script.ts|js> --scene <ir> -o <ir> [--no-separate] [--no-rescale]. */
export function runMotionRun(ctx: CommandContext): CommandResult {
  const script = resolvePath(ctx, ctx.positionals[0] as string);
  const sceneArg = str(ctx, 'scene');
  if (sceneArg === undefined) throw new CliError(CLI_CODES.usage, '--scene names the IR document the script animates');
  if (!existsSync(script)) throw new CliError(CLI_CODES.inputUnreadable, `${display(script, ctx.io.cwd)} does not exist`);
  const sceneFile = resolvePath(ctx, sceneArg);
  const scene = readIr(sceneFile, STAGE);
  const outFile = irOutPath(ctx, script);
  const reportDir = path.dirname(outFile);
  const invalid = validate(scene, STAGE);
  if (invalid.some((i) => i.level === 'error')) {
    return { items: invalid, payload: null, text: `${display(sceneFile, ctx.io.cwd)} does not match the IR schema; run aeb validate on it`, reportDir, exitCode: 1 };
  }
  const opts: RunOptions = { script: display(script, ctx.io.cwd) };
  if (flag(ctx, 'no-separate')) opts.noSeparate = true;
  if (flag(ctx, 'no-rescale')) opts.noRescale = true;
  let out: AeirProject;
  try {
    out = runScript(script, scene, opts);
  } catch (err) {
    if (err instanceof MotionError) return refused(err, reportDir);
    throw err;
  }
  // runScript's document holds the scene's report first (phase2-requests-motion-api.md item 2); this command's is the rest
  const items = out.report.slice(scene.report.length);
  followAssets(out, sceneFile, outFile, ctx.io.cwd);
  writeIr(outFile, out);
  const rel = (p: string): string => display(p, ctx.io.cwd);
  const text = [`wrote ${rel(outFile)}`, ...summaryLines(out, items), `next: aeb render ${rel(outFile)} --every 5 --sheet --gif, read contact.png with fidelity.md, then aeb build ae ${rel(outFile)}`].join('\n');
  return { items, payload: out, text, reportDir };
}

/** aeb motion unbake <ir> -o <ir>: authored keys back from provenance (P2-24); what cannot be restored stays and says so. */
export function runMotionUnbake(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readIr(file, STAGE);
  const outFile = irOutPath(ctx, file);
  const reportDir = path.dirname(outFile);
  let out: AeirProject;
  try {
    out = unbake(doc);
  } catch (err) {
    if (err instanceof MotionError) return refused(err, reportDir);
    throw err;
  }
  const items = out.report.slice(doc.report.length);
  const found = [...validate(out, STAGE), ...lint(out, 'ae', { stage: STAGE })];
  items.push(...found);
  const errors = found.filter((i) => i.level === 'error').length;
  if (errors > 0) return { items, payload: null, text: `${errors} error(s) in the unbaked document; nothing was written`, reportDir, exitCode: 1 };
  followAssets(out, file, outFile, ctx.io.cwd);
  writeIr(outFile, out);
  const restored = items.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE').length;
  return { items, payload: out, text: `wrote ${display(outFile, ctx.io.cwd)}${restored > 0 ? `; ${restored} bake(s) kept their keys (UNBAKE_NO_PROVENANCE)` : ''}`, reportDir };
}

interface FoundExport {
  doc: ExportDoc;
  files: string[];
}

function isExportDoc(v: unknown): v is ExportDoc {
  return !!v && typeof v === 'object' && (v as { aebExport?: unknown }).aebExport === 1;
}

/** Thrown inside the verify steps; every one of these ends the command with its item and exit 1. */
class VerifyStop extends Error {
  readonly item: ReportItem;
  constructor(stopItem: ReportItem) {
    super(stopItem.message);
    this.item = stopItem;
  }
}

const stop = (code: string, message: string, data?: unknown): VerifyStop => new VerifyStop(item('error', code, STAGE, message, data === undefined ? {} : { data }));

function parseExport(text: string, where: string): ExportDoc {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^﻿/, ''));
  } catch (err) {
    throw stop(EVIDENCE_JSON_INVALID, `${where} is not JSON: ${(err as Error).message}`);
  }
  if (!isExportDoc(parsed)) throw stop(EVIDENCE_JSON_INVALID, `${where} is not an ExportDoc (aebExport: 1 expected)`);
  return parsed;
}

function channelText(read: () => string | null, where: string): string {
  try {
    const text = read();
    if (text === null) throw stop(EXPORT_MISSING, `${where} carries no export channel`);
    return text;
  } catch (err) {
    if (err instanceof RifxError) throw new VerifyStop({ level: 'error', code: err.code, stage: STAGE, at: where, message: err.message, data: err.details });
    throw err;
  }
}

/** The evidence folders of a bundle: EVIDENCE/, then the bundle root, where the runtime saves when EVIDENCE/ went missing. */
const evidenceDirs = (bundle: string): string[] => [path.join(bundle, 'EVIDENCE'), bundle].filter((d) => existsSync(d));

/** The newest export of a bundle: export-<nn>.aep with its parts (the folder channel), or export-<nn>.json (the file channel). */
function newestExport(bundle: string): FoundExport | null {
  for (const dir of evidenceDirs(bundle)) {
    const group = evidenceAepGroups(dir).filter((g) => g.kind === 'export').pop();
    const json = readdirSync(dir)
      .map((f) => ({ f, m: /^export-(\d{2,})\.json$/.exec(f) }))
      .filter((x) => x.m !== null)
      .map((x) => ({ file: path.join(dir, x.f), seq: Number((x.m as RegExpExecArray)[1]) }))
      .sort((a, b) => a.seq - b.seq)
      .pop();
    if (json && (!group || json.seq > group.seq)) return { doc: parseExport(readFileSync(json.file, 'utf8'), path.basename(json.file)), files: [json.file] };
    if (group) {
      const where = group.parts.map((p) => path.basename(p)).join(' + ');
      return { doc: parseExport(channelText(() => readChannelParts(group.parts, 'export'), where), where), files: group.parts };
    }
  }
  return null;
}

/** --export: the JSON `aeb ae ingest` writes, or a saved .aep with its parts. */
function namedExport(ctx: CommandContext, file: string): FoundExport {
  if (!existsSync(file)) throw new CliError(CLI_CODES.inputUnreadable, `${display(file, ctx.io.cwd)} does not exist`);
  const shown = path.basename(file);
  if (path.extname(file).toLowerCase() === '.aep') {
    const read = (() => {
      try {
        return readAepChannel(file);
      } catch (err) {
        if (err instanceof RifxError) throw new VerifyStop({ level: 'error', code: err.code, stage: STAGE, at: shown, message: err.message, data: err.details });
        throw err;
      }
    })();
    const text = read.payloads['export'];
    if (text === undefined) throw stop(EXPORT_MISSING, `${shown} carries no export channel`);
    return { doc: parseExport(text, shown), files: read.files };
  }
  return { doc: parseExport(readFileSync(file, 'utf8'), shown), files: [file] };
}

/** run.json of the newest run, for the roving times; a run that cannot be read leaves those rows in `skipped`. */
function newestRun(bundle: string): RunJson | null {
  for (const dir of evidenceDirs(bundle)) {
    const group = evidenceAepGroups(dir).filter((g) => g.kind === 'run').pop();
    const file = path.join(dir, 'run.json');
    try {
      const text = group ? readChannelParts(group.parts, 'run') : existsSync(file) ? readFileSync(file, 'utf8') : null;
      if (text !== null) return JSON.parse(text) as RunJson;
    } catch {
      return null;
    }
  }
  return null;
}

function failureItem(row: EaseCheckRow): ReportItem {
  const shown = (v: unknown): string => JSON.stringify(v) ?? 'undefined';
  return item('error', 'EASE_ROUNDTRIP_FAILED', STAGE, `${row.token} ${row.pointer} key ${row.key} ${row.field}: expected ${shown(row.expected)}, read ${shown(row.actual)} (tier ${row.tier})`, { at: `${row.token}${row.pointer}`, data: row });
}

/** One line per tier, the numbers a reader needs to tell a real pass from a gate that compared nothing. */
function checkSummary(r: EaseCheckResult): string {
  const tiers = (['bit', 'handle', 'readback', 'exact'] as const).map((t) => `${r.byTier[t]} ${t}`).join(', ');
  return `${r.tracks} track(s), ${r.keys} key(s), ${r.compared} comparisons (${tiers}), ${r.skipped.length} skipped`;
}

function readJsonFile<T>(file: string, what: string): T {
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as T;
  } catch (err) {
    throw stop('SNAPSHOT_MISSING', `${what} ${file} is not readable JSON: ${(err as Error).message}`);
  }
}

/** aeb motion verify <bundle-dir> [--export <file>] [-o dir]: the ease round trip of contract section 4. */
export function runMotionVerify(ctx: CommandContext): CommandResult {
  const bundle = resolvePath(ctx, ctx.positionals[0] as string);
  if (!existsSync(bundle) || !statSync(bundle).isDirectory()) throw new CliError(CLI_CODES.inputUnreadable, `${display(bundle, ctx.io.cwd)} is not a bundle directory`);
  const outArg = str(ctx, 'out');
  const outDir = outArg !== undefined ? resolvePath(ctx, outArg) : existsSync(path.join(bundle, 'EVIDENCE')) ? path.join(bundle, 'EVIDENCE') : bundle;
  const exportArg = str(ctx, 'export');
  const items: ReportItem[] = [];
  try {
    const found = exportArg !== undefined ? namedExport(ctx, resolvePath(ctx, exportArg)) : newestExport(bundle);
    if (!found) throw stop(EXPORT_MISSING, `no export-<nn>.aep or export-<nn>.json in ${display(bundle, ctx.io.cwd)}: run aeb-export.jsx from this bundle first (aeb ae run ${display(path.join(bundle, 'aeb-export.jsx'), ctx.io.cwd)})`);
    const manifest = readBundleManifest(bundle)?.manifest ?? null;
    const buildId = manifest?.buildId ?? found.doc.buildId ?? null;
    const roots = { searchRoots: [bundle, path.dirname(bundle), path.dirname(path.dirname(bundle)), ctx.io.cwd] };
    const expectedFile = findExpected(bundle, buildId, manifest, roots);
    const snapshotFile = findSnapshot(bundle, buildId, manifest, expectedFile, roots);
    if (!expectedFile || !snapshotFile) throw stop('SNAPSHOT_MISSING', `no .aeb/builds/${buildId ?? '<buildId>'}/ snapshot.json and expected.export.json for this bundle: keep the .aeb folder of the build reachable from the bundle or the working directory`, { buildId });
    const snapshot = readJsonFile<Snapshot>(snapshotFile, 'snapshot');
    const expected = readJsonFile<ExportDoc>(expectedFile, 'expected export');
    if (found.doc.buildId && snapshot.buildId && found.doc.buildId !== snapshot.buildId) {
      throw stop('BUILD_ID_MISMATCH', `the export came from build ${found.doc.buildId}, the snapshot is build ${snapshot.buildId}`, { export: found.doc.buildId, snapshot: snapshot.buildId });
    }
    const run = newestRun(bundle);
    if (!run) items.push(item('warn', 'EVIDENCE_RUN_MISSING', STAGE, 'no run evidence beside the export, so roving keys stay unchecked (listed in skipped)'));
    // idempotent on a live export, which is already at the channel's precision; the fake's Node String() is not (P2-3)
    const result = checkEases({ snapshot, expected, actual: channelPrecision(found.doc), ...(run ? { run } : {}) });
    mkdirSync(outDir, { recursive: true });
    const checkFile = path.join(outDir, 'ease-check.json');
    writeFileSync(checkFile, JSON.stringify({ buildId: snapshot.buildId, export: found.files.map((f) => display(f, ctx.io.cwd)), ...result }, null, 2) + '\n');
    for (const row of result.failures.slice(0, FAILURE_ROWS)) items.push(failureItem(row));
    if (result.failures.length > FAILURE_ROWS) items.push(item('error', 'EASE_ROUNDTRIP_FAILED', STAGE, `and ${result.failures.length - FAILURE_ROWS} more failing row(s); ease-check.json holds them all`, { data: { failures: result.failures.length } }));
    const counts = checkSummary(result);
    if (result.pass) items.push(item('info', 'EASE_ROUNDTRIP_OK', STAGE, `every ease round-tripped: ${counts}`, { data: { tracks: result.tracks, keys: result.keys, compared: result.compared, byTier: result.byTier, skipped: result.skipped.length } }));
    else if (result.failures.length === 0) items.push(item('error', 'EASE_ROUNDTRIP_FAILED', STAGE, `nothing was compared: the build holds no keyed track (${counts})`, { data: { tracks: result.tracks } }));
    const verdict = result.pass ? 'pass' : 'FAIL';
    return { items, payload: result, text: `ease round trip: ${verdict} (${counts})\nwrote ${display(checkFile, ctx.io.cwd)}`, reportDir: outDir };
  } catch (err) {
    if (!(err instanceof VerifyStop)) throw err;
    items.push(err.item);
    return { items, payload: null, text: err.message, reportDir: outDir, exitCode: 1 };
  }
}
