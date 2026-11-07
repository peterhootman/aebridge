// aeb motion run, aeb motion unbake and aeb motion verify (ARCHITECTURE.md sections 5.2 and 7, docs/dev-notes/phase2-contracts.md
// sections 3 and 4).
//
// aeb motion run is runScript (load, evaluate, selectors, bake, compile, isolate promotions through the planner: 5.2 step 2) plus
// what only the CLI knows: where the IR goes and that relative asset paths follow it. A MotionError is a refusal, the same way a
// BuildError is: nothing is written and its report goes beside the output, naming the document the command read (L-78).
//
// aeb motion verify is the exit of Phase 2: the ExportDoc the real exporter left, the build it came from, and checkEases over
// them. A gate that did not run must never read as passed, so no export, no snapshot and nothing compared are all exit 1.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { evidenceAepGroups, findExpected, findSnapshot, readBundleManifest, readChannelParts } from '../ae/evidence.ts';
import { RifxError } from '../ae/rifx.ts';
import type { AeirProject, ExportDoc, ExportTiming, ReportItem, RunJson, Snapshot } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { channelPrecision, checkEases, type EaseCheckResult, type EaseCheckRow } from '../motion/check.ts';
import { bake, compileKeys, MotionError, runScript, unbake } from '../motion/index.ts';
import type { RunOptions } from '../motion/types.ts';
import { expressionsLost, walkTracks } from '../shared/compile.ts';
import { shellArg } from '../shared/shell.ts';
import { type CommandContext, type CommandResult, flag, resolvePath, str } from './context.ts';
import { readAepChannel } from '../roundtrip/index.ts';
import { EVIDENCE_JSON_INVALID, EXPORT_MISSING, exportTimingLine } from './evidence.ts';
import { assetDirFor, assetRootFor, irOutPath, readIr, writeIr } from './files.ts';
import { display, realOr } from './paths.ts';
import { CLI_CODES, CliError, heldRows, item, namingIr, type ReportDocument } from './report.ts';
import { oneLine } from '../shared/lines.ts';

const STAGE = 'motion';
/** One EASE_ROUNDTRIP_FAILED per failing row up to this many; ease-check.json holds them all. */
const FAILURE_ROWS = 50;

/** Whether `file` lies in the folder tree of `root`, symlinks followed: the rule of the build's ASSET_PATH_UNSAFE, section 15. */
function insideTree(file: string, root: string): boolean {
  const rel = path.relative(realOr(root), realOr(file));
  return rel === '' || (rel.split(path.sep)[0] !== '..' && !path.isAbsolute(rel));
}

/** Whether -o stays in the bundle: its deepest folder that exists yet, since the report makes the rest. */
function inBundle(outDir: string, bundle: string): boolean {
  let dir = outDir;
  while (!existsSync(dir) && dir !== path.dirname(dir)) dir = path.dirname(dir);
  return insideTree(dir, bundle);
}

/**
 * Asset.path is relative to the IR's folder (files.ts), so an output in another folder would lose its images. Inside the output's
 * folder tree the path only changes. Outside it the file is copied to <output>.assets/ beside the output, the folder an importer
 * writes: a path that climbs out of the tree builds nothing (ASSET_PATH_UNSAFE, section 15), and a work folder moves as a unit.
 * Only what the input's own folder tree holds is copied. A file outside that tree keeps pointing where it did, so the build refuses
 * it: a copy would carry it past the guard and into the bundle. A path whose file cannot be found stays as it was: the build reports
 * it, with more to say than this command can.
 * Returns the folder the files went to, or null when nothing was copied.
 */
export function followAssets(doc: AeirProject, fromFile: string, toFile: string, cwd: string): string | null {
  if (path.dirname(fromFile) === path.dirname(toFile)) return null;
  const root = assetRootFor(doc, fromFile, cwd);
  const dir = path.dirname(toFile);
  const copied = new Map<string, string>(); // a file name in lower case, since macOS and Windows fold case, to the source it holds
  let target: string | null = null;
  for (const asset of doc.assets) {
    if (path.isAbsolute(asset.path)) continue;
    const file = path.resolve(root, asset.path);
    if (!existsSync(file)) continue;
    const relative = path.relative(dir, file);
    if (!insideTree(file, root)) {
      asset.path = relative.split(path.sep).join('/');
      continue;
    }
    if (relative.split(path.sep)[0] !== '..' && !path.isAbsolute(relative)) {
      asset.path = relative.split(path.sep).join('/');
      continue;
    }
    if (!statSync(file).isFile()) throw new CliError(CLI_CODES.inputUnreadable, `image asset ${asset.id} names ${asset.path}, which is not a file`);
    target = assetDirFor(toFile);
    const ext = path.extname(file);
    const stem = path.basename(file, ext);
    let name = `${stem}${ext}`;
    const key = (n: string): string => n.toLowerCase();
    for (let n = 2; copied.has(key(name)) && copied.get(key(name)) !== file; n++) name = `${stem}-${n}${ext}`;
    if (!copied.has(key(name))) {
      mkdirSync(target, { recursive: true });
      const to = path.join(target, name);
      // a link left in that folder would have the copy written through it, onto whatever it names
      if (lstatOr(to)?.isSymbolicLink() === true) rmSync(to);
      copyFileSync(file, to);
      copied.set(key(name), file);
    }
    asset.path = path.relative(dir, path.join(target, name)).split(path.sep).join('/');
  }
  return target;
}

function lstatOr(p: string): ReturnType<typeof lstatSync> | null {
  try {
    return lstatSync(p);
  } catch {
    return null;
  }
}

/** -o must not take the place of what the command reads: a mistyped path would replace authored work, and exit 0. */
function refuseOverwrite(ctx: CommandContext, outFile: string, inputs: { file: string; what: string; force: boolean }[]): void {
  for (const input of inputs) {
    if (input.force || !existsSync(outFile) || realOr(outFile) !== realOr(input.file)) continue;
    throw new CliError(CLI_CODES.usage, `-o ${display(outFile, ctx.io.cwd)} is the ${input.what}, which this command would replace${input.what === 'script' ? '' : '; pass --force if that is what you want'}`);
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

/** Every warning in full: stdout is what Claude reads first, and a count alone sends it to report.md for what it needed here. */
function warnLines(items: readonly ReportItem[]): string[] {
  return items.filter((i) => i.level === 'warn').map((i) => `warn ${i.code}: ${oneLine(i.message)}`);
}

/**
 * What a refusal reports on: the document it read, since it wrote none and -o may not be there. The other stages of a report on that one
 * stay for the next command and a second attempt, and its rows are the ones that document holds (L-78, L-94).
 */
function readDocument(file: string, doc: AeirProject): ReportDocument {
  return { file, holds: heldRows(doc.report) };
}

/** What a finished motion command reports on: the rows the output holds that are not this run's, wherever it reports (L-94). */
function writtenDocument(file: string, from: string, out: AeirProject, input: AeirProject): ReportDocument {
  return { file, from, holds: heldRows(out.report.slice(0, input.report.length)) };
}

/** The refusal of a document that fails the schema, which no motion command reads further: it wrote nothing, and aeb validate names the rows. */
function schemaRefusal(ctx: CommandContext, doc: AeirProject, file: string, reportDir: string, read: ReportDocument): CommandResult | null {
  const invalid = validate(doc, STAGE);
  if (!invalid.some((i) => i.level === 'error')) return null;
  const shown = shellArg(display(file, ctx.io.cwd));
  return { items: invalid, payload: null, text: `${shown} does not match the IR schema; run aeb validate ${shown}`, reportDir, document: read, reached: [STAGE], exitCode: 1 };
}

/** The refusal of a script: its report so far, then the error itself, with the document it read where it names one (L-89). Nothing was written. */
function refused(err: MotionError, reportDir: string, document: ReportDocument, shown = '<ir>'): CommandResult {
  const text = err.message.replace('<ir>', () => shown);
  const message = text.startsWith(`${err.code}: `) ? text.slice(err.code.length + 2) : text;
  const items: ReportItem[] = [...err.items, item('error', err.code, STAGE, message, err.at === undefined ? {} : { at: err.at })];
  return { items, payload: null, text: oneLine(text), reportDir, document, reached: [STAGE], exitCode: 1 };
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
  refuseOverwrite(ctx, outFile, [{ file: script, what: 'script', force: false }, { file: sceneFile, what: 'scene', force: flag(ctx, 'force') }]);
  const reportDir = path.dirname(outFile);
  const read = readDocument(sceneFile, scene);
  const invalid = schemaRefusal(ctx, scene, sceneFile, reportDir, read);
  if (invalid !== null) return invalid;
  // the document's own record of the script, and display's ./ is for a printed command
  const opts: RunOptions = { script: display(script, ctx.io.cwd).replace(/^\.\/(?=-)/, '') };
  if (flag(ctx, 'no-separate')) opts.noSeparate = true;
  if (flag(ctx, 'no-rescale')) opts.noRescale = true;
  let out: AeirProject;
  try {
    out = runScript(script, scene, opts);
  } catch (err) {
    if (err instanceof MotionError) return refused(err, reportDir, read, shellArg(display(sceneFile, ctx.io.cwd)));
    throw err;
  }
  // runScript's document holds the scene's report first (phase2-requests-motion-api.md item 2); this command's is the rest
  const items = out.report.slice(scene.report.length);
  const copied = followAssets(out, sceneFile, outFile, ctx.io.cwd);
  writeIr(outFile, out);
  const rel = (p: string): string => display(p, ctx.io.cwd);
  const lines = [`wrote ${rel(outFile)}`];
  if (copied !== null) lines.push(`copied the scene's images to ${rel(copied)}`);
  lines.push(...summaryLines(out, items), ...warnLines(items));
  lines.push(`next: aeb render ${shellArg(rel(outFile))} --every 5 --sheet --gif, read contact.png with fidelity.md, then aeb build ae ${shellArg(rel(outFile))}`);
  const text = lines.join('\n');
  return { items, payload: out, text, reportDir, document: writtenDocument(outFile, sceneFile, out, scene), reached: [STAGE, 'validate'] };
}

/** aeb motion unbake <ir> -o <ir>: authored keys back from provenance (P2-24); what cannot be restored stays and says so. */
export function runMotionUnbake(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readIr(file, STAGE);
  const outFile = irOutPath(ctx, file);
  refuseOverwrite(ctx, outFile, [{ file, what: 'input', force: flag(ctx, 'force') }]);
  const reportDir = path.dirname(outFile);
  const read = readDocument(file, doc);
  const invalid = schemaRefusal(ctx, doc, file, reportDir, read);
  if (invalid !== null) return invalid;
  let out: AeirProject;
  try {
    out = unbake(doc);
  } catch (err) {
    if (err instanceof MotionError) return refused(err, reportDir, read);
    throw err;
  }
  const items = out.report.slice(doc.report.length);
  const found = namingIr([...validate(out, STAGE), ...lint(out, 'ae', { stage: STAGE })], shellArg(display(outFile, ctx.io.cwd)));
  items.push(...found);
  const errors = found.filter((i) => i.level === 'error').length;
  if (errors > 0) return { items, payload: null, text: `${errors} error(s) in the unbaked document; nothing was written`, reportDir, document: read, reached: [STAGE, 'validate'], exitCode: 1 };
  followAssets(out, file, outFile, ctx.io.cwd);
  writeIr(outFile, out);
  const restored = items.filter((i) => i.code === 'UNBAKE_NO_PROVENANCE').length;
  return { items, payload: out, text: `wrote ${display(outFile, ctx.io.cwd)}${restored > 0 ? `; ${restored} bake(s) kept their keys (UNBAKE_NO_PROVENANCE)` : ''}`, reportDir, document: writtenDocument(outFile, file, out, doc), reached: [STAGE, 'validate'] };
}

/** aeb motion bake <ir> -o <ir>: the bakes unbake took off, and every overshoot the compile rule refuses (P2-24, 5.2 step 4). */
export function runMotionBake(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readIr(file, STAGE);
  const outFile = irOutPath(ctx, file);
  refuseOverwrite(ctx, outFile, [{ file, what: 'input', force: flag(ctx, 'force') }]);
  const reportDir = path.dirname(outFile);
  const read = readDocument(file, doc);
  const invalid = schemaRefusal(ctx, doc, file, reportDir, read);
  if (invalid !== null) return invalid;
  let out: AeirProject;
  try {
    out = compileKeys(bake(doc));
  } catch (err) {
    if (err instanceof MotionError) return refused(err, reportDir, read);
    throw err;
  }
  for (const at of expressionsLost(doc, out)) out.report.push(item('warn', 'EXPRESSION_DROPPED', STAGE, 'a static Position flagged separated compiles to two 1D axes, and an expression written for one joint property does not go onto them; the document this bake writes does not hold it', { at }));
  const items = out.report.slice(doc.report.length);
  const found = namingIr([...validate(out, STAGE), ...lint(out, 'ae', { stage: STAGE })], shellArg(display(outFile, ctx.io.cwd)));
  items.push(...found);
  const errors = found.filter((i) => i.level === 'error').length;
  if (errors > 0) return { items, payload: null, text: `${errors} error(s) in the baked document; nothing was written`, reportDir, document: read, reached: [STAGE, 'validate'], exitCode: 1 };
  followAssets(out, file, outFile, ctx.io.cwd);
  writeIr(outFile, out);
  return { items, payload: out, text: `wrote ${display(outFile, ctx.io.cwd)}`, reportDir, document: writtenDocument(outFile, file, out, doc), reached: [STAGE, 'validate'] };
}

interface FoundExport {
  doc: ExportDoc;
  files: string[];
}

/** What the gate walks has to be there: a foreign or hand-edited file answers EVIDENCE_JSON_INVALID, never a TypeError. */
function isExportDoc(v: unknown): v is ExportDoc {
  if (!v || typeof v !== 'object' || (v as { aebExport?: unknown }).aebExport !== 1) return false;
  const { comps } = v as { comps?: unknown };
  const isLayer = (l: { identity?: unknown; props?: { children?: unknown } } | null): boolean => !!l && !!l.identity && Array.isArray(l.props?.children);
  return Array.isArray(comps) && comps.every((c: { layers?: unknown } | null) => !!c && Array.isArray(c.layers) && c.layers.every(isLayer));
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

/** ExportDoc.timing of the bundle's newest export; null when there is none or it cannot be read, since no gate rests on it. */
export function newestExportTiming(bundle: string): ExportTiming | null {
  try {
    return newestExport(bundle)?.doc.timing ?? null;
  } catch {
    return null;
  }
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
export function newestRun(bundle: string): RunJson | null {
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
  const tiers = (['bit', 'handle', 'readback', 'exact', 'played'] as const).map((t) => `${r.byTier[t]} ${t}`).join(', ');
  const left = r.uncompared.length > 0 ? `, ${r.uncompared.length} keyed track(s) not compared` : '';
  const played = `played ${r.played.judged} of ${r.played.segments} segment(s), ${r.played.readings} reading(s), ${r.played.skipped} segment(s) not judged`;
  return `${r.tracks} track(s), ${r.keys} key(s), ${r.compared} comparisons (${tiers}), ${r.skipped.length} skipped${left}; ${played}`;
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
  // the bundle's own folder has one owner, and -o inside it is that folder; -o elsewhere can name a folder of documents, so there the report says which bundle it is about
  const document = outArg === undefined || inBundle(outDir, bundle) ? {} : { document: { file: bundle } };
  try {
    const found = exportArg !== undefined ? namedExport(ctx, resolvePath(ctx, exportArg)) : newestExport(bundle);
    if (!found) throw stop(EXPORT_MISSING, `no export-<nn>.aep or export-<nn>.json in ${display(bundle, ctx.io.cwd)}: run aeb-export.jsx from this bundle first (aeb ae run ${shellArg(display(path.join(bundle, 'aeb-export.jsx'), ctx.io.cwd))})`);
    const manifest = readBundleManifest(bundle)?.manifest ?? null;
    const buildId = manifest?.buildId ?? found.doc.buildId ?? null;
    const roots = { searchRoots: [bundle, path.dirname(bundle), path.dirname(path.dirname(bundle)), ctx.io.cwd] };
    const expectedFile = findExpected(bundle, buildId, manifest, roots);
    const snapshotFile = findSnapshot(bundle, buildId, manifest, expectedFile, roots);
    if (!expectedFile || !snapshotFile) throw stop('SNAPSHOT_MISSING', `no .aeb/builds/${buildId ?? '<buildId>'}/ snapshot.json and expected.export.json for this bundle: keep the .aeb folder of the build reachable from the bundle or the working directory`, { buildId });
    const snapshot = readJsonFile<Snapshot>(snapshotFile, 'snapshot');
    const expected = readJsonFile<ExportDoc>(expectedFile, 'expected export');
    // the marker a build leaves is what ties an export to it, and without one any build's numbers would be judged against this one
    if (!found.doc.buildId) throw stop('BUILD_ID_MISMATCH', `the export names no build (its root comp has no aeb marker), so it cannot be tied to snapshot ${snapshot.buildId}: export the comp this build made`, { export: null, snapshot: snapshot.buildId });
    if (snapshot.buildId && found.doc.buildId !== snapshot.buildId) {
      throw stop('BUILD_ID_MISMATCH', `the export came from build ${found.doc.buildId}, the snapshot is build ${snapshot.buildId}`, { export: found.doc.buildId, snapshot: snapshot.buildId });
    }
    const run = newestRun(bundle);
    if (!run) items.push(item('warn', 'EVIDENCE_RUN_MISSING', STAGE, 'no run evidence beside the export, so roving keys stay unchecked (listed in skipped)'));
    // idempotent on a live export, which is already at the channel's precision (P2-3); it leaves speeds and influences whole, since
    // the exporter carries those as exact doubles (L-1). The fake's Node String() needs the cut on every other number.
    const result = checkEases({ snapshot, expected, actual: channelPrecision(found.doc), ...(run ? { run } : {}) });
    mkdirSync(outDir, { recursive: true });
    const checkFile = path.join(outDir, 'ease-check.json');
    writeFileSync(checkFile, JSON.stringify({ buildId: snapshot.buildId, export: found.files.map((f) => display(f, ctx.io.cwd)), ...result }, null, 2) + '\n');
    // a bundle carries its own copy of the exporter, so running that one again reads nothing new: only a new build does (L-48)
    const noReadings = result.played.judged === 0 && result.played.unread > 0 ? 'this export holds no readings of what After Effects plays, so its exporter is older than the played tier, and aeb-export.jsx from this bundle will read none either. Run aeb build ae <ir>, run the new bundle, then its aeb-export.jsx, then aeb motion verify <new-bundle>' : null;
    if (noReadings !== null) items.push(item('error', 'EASE_READINGS_MISSING', STAGE, noReadings, { data: { unread: result.played.unread } }));
    for (const row of result.failures.slice(0, FAILURE_ROWS)) items.push(failureItem(row));
    if (result.failures.length > FAILURE_ROWS) items.push(item('error', 'EASE_ROUNDTRIP_FAILED', STAGE, `and ${result.failures.length - FAILURE_ROWS} more failing row(s); ease-check.json holds them all`, { data: { failures: result.failures.length } }));
    for (const u of result.uncompared.slice(0, FAILURE_ROWS)) items.push(item('error', 'EASE_TRACK_UNCOMPARED', STAGE, `"${u.layer}" ${u.pointer} holds keys nothing compared: ${u.reason}`, { at: `${u.comp}/${u.layer}${u.pointer}`, data: u }));
    const counts = checkSummary(result);
    if (result.pass) items.push(item('info', 'EASE_ROUNDTRIP_OK', STAGE, `every ease round-tripped: ${counts}`, { data: { tracks: result.tracks, keys: result.keys, compared: result.compared, byTier: result.byTier, skipped: result.skipped.length, played: result.played } }));
    else if (result.tracks === 0 && result.uncompared.length === 0) items.push(item('error', 'EASE_ROUNDTRIP_FAILED', STAGE, `nothing was compared: the build holds no keyed track (${counts})`, { data: { tracks: result.tracks } }));
    else if (result.failures.length === 0 && result.uncompared.length === 0) items.push(item('error', 'EASE_ROUNDTRIP_FAILED', STAGE, `no segment was judged at the played tier, so nothing says what After Effects plays (${counts})`, { data: { played: result.played } }));
    const lines = [`ease round trip: ${result.pass ? 'pass' : 'FAIL'} (${counts})`];
    if (noReadings !== null) lines.push(`EASE_READINGS_MISSING: ${noReadings}`);
    else if (result.failures.length > 0) lines.push('read the first row in report.md: an edit made in After Effects after the build is that row, so run a new aeb build ae <ir> and its bundle untouched, then its aeb-export.jsx and aeb motion verify <new-bundle>. A row that comes back is After Effects not holding what the build wrote, so do not hand this bundle off');
    if (found.doc.timing) lines.push(exportTimingLine(found.doc.timing));
    lines.push(`wrote ${display(checkFile, ctx.io.cwd)}`);
    return { items, payload: { ...result, items }, text: lines.join('\n'), reportDir: outDir, ...document };
  } catch (err) {
    if (!(err instanceof VerifyStop)) throw err;
    items.push(err.item);
    return { items, payload: null, text: oneLine(err.message), reportDir: outDir, ...document, reached: [STAGE], exitCode: 1 };
  }
}
