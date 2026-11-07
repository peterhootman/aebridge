// aeb evidence ingest and aeb ae ingest.
//
// aeb evidence ingest is readEvidence from src/ae/evidence.ts (the ingestEvidence contract of ARCHITECTURE.md
// section 4 with its detail): run.json from the file or the folder channel, frames, the manifest and the
// expected tree; it writes EVIDENCE/summary.md. The frame comparison against the preview runs through the
// compareFrames hook, which src/cli/render.ts fills with render.compare.
//
// aeb ae ingest reads what the exporter left: a saved .aep whose project folders carry the folder channel of
// section 6.8 (reassembled through src/ae/rifx.ts; payloads above runtime.evidenceMaxBytes are split across
// part files of one sequence number, export-01.1.aep, export-01.2.aep, walked together), a JSON file, or pasted
// pages, and types it through roundtrip.ingestExport onto the snapshot of the build it came from: the overlay, the second read, validate and lint. With -o
// the document is rewritten whole (P3-19). It refuses what it cannot tie to a build, and an export that fell back to the active comp and missed a root
// (P3-8), since a comp that walk never looked for would read as a human's deletion. An export walked by marker looked across the project: what it missed
// is gone. What the run recorded is read from wherever the run is, the bundle the snapshot came from included, and where none is reached the report says
// so and a missing layer is no deletion (P3-28).
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readBundleManifest, readEvidence, RifxError, type EvidenceOptions } from '../ae/index.ts';
import { findExpected, findSnapshot } from '../ae/evidence.ts';
import type { PaintStops } from '../ae/rifx.ts';
import { validateContract, type AeirProject, type ExportDoc, type ExportTiming, type IdMap, type ReportItem, type RunJson, type Snapshot } from '../ir/index.ts';
import { ingestExport, PageError, partFiles, readAepChannel, readPages, type ChannelRead } from '../roundtrip/index.ts';
import { shellArg } from '../shared/shell.ts';
import { type CommandContext, type CommandResult, flag, numberFlag, resolvePath, str } from './context.ts';
import { writeIr } from './files.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { display } from './paths.ts';
import { evidenceCompareHook, previewDirFor } from './render.ts';
import { oneLine } from '../shared/lines.ts';

/** A payload that is not JSON or not the expected shape: the code src/ae/evidence.ts uses for run.json too. */
export const EVIDENCE_JSON_INVALID = 'EVIDENCE_JSON_INVALID';

/** ExportDoc.timing as one line, so nobody has to open the channel by hand (11.1). The folder channel is what the run took beyond these. */
export function exportTimingLine(timing: ExportTiming): string {
  const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
  const parts: string[] = [];
  // a clock that stepped back left a negative sum, which no gate reads and no line should print as a time; the raw number stays in the JSON
  if (timing.walkMs >= 0) parts.push(`read ${seconds(timing.walkMs)}`);
  if (timing.stringifyMs >= 0) parts.push(`serialize ${seconds(timing.stringifyMs)}`);
  if (timing.slowLayer && timing.slowLayer.ms >= 0) parts.push(`slowest layer ${oneLine(timing.slowLayer.name)} ${Math.round(timing.slowLayer.ms)} ms`);
  return `export: ${parts.length > 0 ? parts.join(', ') : 'no time to print, the script\'s clock stepped back'}`;
}
/** An .aep handed to aeb ae ingest that carries no AEB: or PROBE: channel payload at all. */
export const EXPORT_MISSING = 'EXPORT_MISSING';

/** A RifxError (EVIDENCE_CHUNK_MISSING, EVIDENCE_END_MISSING, ...) as a report item; other errors rethrow. */
function rifxItem(err: unknown, stage: string, file: string): ReportItem {
  if (err instanceof RifxError) {
    return { level: 'error', code: err.code, stage, at: file, message: err.message, data: err.details };
  }
  throw err;
}

/**
 * aeb evidence ingest <bundle-dir> [--preview dir|none] [--figma png [--compare-frame n|last]] [--text-pixels] [--timeout s]. With a preview
 * folder (--preview, ./preview or preview/<bundle name> holding frames from aeb render; `none` skips it) every AE evidence frame is
 * compared with the preview frame of the same number through render.compare (EVIDENCE/compare-<n>/compare.json); with
 * --figma the chosen AE frame is also compared with the Figma export (EVIDENCE/verify-figma/compare.json), the link
 * that checks what the preview cannot show. EVIDENCE/compare-index.json lists every compare.
 */
export async function runEvidenceIngest(ctx: CommandContext): Promise<CommandResult> {
  const dir = resolvePath(ctx, ctx.positionals[0] as string);
  if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new CliError(CLI_CODES.inputUnreadable, `${dir} is not a bundle directory`);
  const opts: EvidenceOptions = { frameWaitMs: numberFlag(ctx, 'timeout', 30) * 1000 };
  const preview = previewDirFor(ctx);
  const figmaArg = str(ctx, 'figma');
  const cf = str(ctx, 'compare-frame');
  if (cf !== undefined && cf !== 'last' && !/^\d+$/.test(cf)) throw new CliError(CLI_CODES.usage, `--compare-frame expects a frame number or last, got ${JSON.stringify(cf)}`);
  if (cf !== undefined && figmaArg === undefined) throw new CliError(CLI_CODES.usage, '--compare-frame names the AE frame compared with --figma; pass --figma <png>');
  const figma = figmaArg !== undefined ? { file: resolvePath(ctx, figmaArg), ...(cf !== undefined ? { frame: cf === 'last' ? ('last' as const) : Number(cf) } : {}) } : undefined;
  if (figma && !existsSync(figma.file)) throw new CliError(CLI_CODES.inputUnreadable, `${display(figma.file, ctx.io.cwd)} does not exist`);
  if (preview !== null) opts.preview = preview;
  const textPixels = flag(ctx, 'text-pixels');
  if (preview !== null || figma) opts.compareFrames = await evidenceCompareHook(preview, ctx.spec.stage, { ...(figma ? { figma } : {}), ...(textPixels ? { textPixels } : {}) });
  const res = readEvidence(dir, opts);
  const lines: string[] = [];
  if (res.summaryFile) lines.push(`summary: ${display(res.summaryFile, ctx.io.cwd)}`);
  for (const i of res.items) if (i.level !== 'info') lines.push(`${i.level} ${i.code}${i.at ? ` ${oneLine(i.at)}` : ''}: ${oneLine(i.message)}`);
  const frames = res.frames.filter((f) => f.exists).map((f) => f.n);
  return {
    items: res.items,
    payload: res.items,
    text: lines.join('\n'),
    reportDir: existsSync(res.evidenceDir) ? res.evidenceDir : res.bundleDir,
    degraded: res.run && frames.length > 0 && preview === null && str(ctx, 'preview') !== 'none' ? [`frame compare against the preview (no preview folder: aeb render <ir> -o preview/<name> --frames ${frames.join(',')} first, or pass --preview dir)${figma ? '' : '; no --figma export either'}`] : [],
  };
}

function isExportDoc(v: unknown): v is ExportDoc {
  return !!v && typeof v === 'object' && (v as { aebExport?: unknown }).aebExport === 1;
}

/** What the build wrote into a comp marker, which came from a project file before it joins a path (P3-19). */
const BUILD_ID = /^[A-Za-z0-9_-]{1,64}$/;

export interface Base {
  snapshot: Snapshot;
  expected: ExportDoc;
  file: string;
  expectedFile: string;
  bundle: string;
}

const refusal = (code: string, stage: string, message: string, data?: Record<string, unknown>): ReportItem => item('error', code, stage, message, data ? { data } : {});

/** The bundle an export sits in: <bundle>/EVIDENCE/export-<nn>.aep, or the folder that holds it. */
function bundleOf(input: string): string {
  const dir = path.dirname(input);
  return path.basename(dir) === 'EVIDENCE' ? path.dirname(dir) : dir;
}

/** The snapshot and expected export of a build: findSnapshot's search from a folder, the full copy in .aeb first and the bundle's portable one where that is all there is (P3-3). `hint` says what to do when there is none. */
export function loadBase(ctx: CommandContext, id: string | null, bundle: string, stage: string, hint: string): Base | ReportItem {
  if (id !== null && !BUILD_ID.test(id)) return refusal('BUILD_ID_INVALID', stage, `the document names build ${JSON.stringify(id)}, which is no build id, so it joins no path`, { buildId: id });
  const roots = { searchRoots: [bundle, path.dirname(bundle), path.dirname(path.dirname(bundle)), ctx.io.cwd] };
  const manifest = readBundleManifest(bundle)?.manifest ?? null;
  const expectedFile = findExpected(bundle, id, manifest, roots);
  const snapshotFile = findSnapshot(bundle, id, manifest, expectedFile, roots);
  if (expectedFile === null || snapshotFile === null) return refusal('SNAPSHOT_MISSING', stage, `no snapshot.json and expected.export.json for build ${id ?? 'null'} under ${display(bundle, ctx.io.cwd)} or its .aeb folder: ${hint}`, { buildId: id });
  let snapshot: Snapshot, expected: ExportDoc;
  try {
    snapshot = JSON.parse(readFileSync(snapshotFile, 'utf8')) as Snapshot;
    expected = JSON.parse(readFileSync(expectedFile, 'utf8')) as ExportDoc;
  } catch (err) {
    return refusal('SNAPSHOT_MISSING', stage, `the snapshot at ${display(snapshotFile, ctx.io.cwd)} is not readable JSON: ${(err as Error).message}`);
  }
  if (id !== null && snapshot.buildId !== id) return refusal('BUILD_ID_MISMATCH', stage, `${display(snapshotFile, ctx.io.cwd)} is build ${snapshot.buildId} and the document came from build ${id}`, { snapshot: snapshot.buildId, export: id });
  // one build's expected against another's snapshot would lose an edit with no row, or invent one
  if (expected.buildId !== snapshot.buildId) return refusal('BUILD_ID_MISMATCH', stage, `${display(expectedFile, ctx.io.cwd)} is build ${expected.buildId} and ${display(snapshotFile, ctx.io.cwd)} is build ${snapshot.buildId}: they must come from one build`, { snapshot: snapshot.buildId, expected: expected.buildId });
  return { snapshot, expected, file: snapshotFile, expectedFile, bundle };
}

/** The base of an export: --build <dir>, or where the export sits. */
function findBase(ctx: CommandContext, doc: ExportDoc, input: string, stage: string): Base | ReportItem {
  const explicit = str(ctx, 'build');
  if (explicit === undefined && doc.buildId === null) return refusal('SNAPSHOT_MISSING', stage, 'the export names no build (its comps hold no aeb marker) and --build was not given, so nothing says which snapshot to read: export a comp of the build, or pass --build <dir>');
  return loadBase(ctx, doc.buildId, explicit !== undefined ? resolvePath(ctx, explicit) : bundleOf(input), stage, 'keep the bundle whole, or pass --build <dir>');
}

interface RunRecord {
  records: IdMap | null; // what AE holds each id under, by this build's run and what an update's snapshot carried forward (P3-28)
  failed: Set<string>; // tokens the run could not build: the snapshot lists them and AE never had them, so they are no deletions (P3-8)
  solved: Record<string, number>; // by id, the first baseline the run read on a box, which is where it put an anchor it could not pin
  places: string[]; // where a run was looked for
  from: string | null;
}

/** The bundle's run, wherever the bundle is: beside the export, at --build, or where the snapshot says the build wrote it. A run of another build says nothing here. */
function runRecord(base: Base, read: (bundle: string) => RunJson | null, cwd: string): RunRecord {
  const dir = path.dirname(base.file);
  const named = base.snapshot.bundle;
  // the snapshot in .aeb names the bundle from the folder that holds .aeb
  const places = [...new Set([base.bundle, dir, ...(named === undefined ? [] : [path.resolve(dir, '..', '..', '..', named), path.resolve(cwd, named)])])];
  const failed = new Set<string>();
  const carried = base.snapshot.ids;
  for (const place of places) {
    const run = existsSync(place) ? read(place) : null;
    if (run === null || run.buildId !== base.snapshot.buildId) continue;
    const layers: Record<string, number> = { ...carried?.layers };
    const comps: Record<string, number> = { ...carried?.comps };
    const solved: Record<string, number> = {};
    for (const [token, rec] of Object.entries(run.layers)) {
      if (rec.failed !== undefined) failed.add(token);
      else if (rec.layerId > 0) layers[token.slice(4)] = rec.layerId;
      if (typeof rec.baselineLocs?.[1] === 'number') solved[token.slice(4)] = rec.baselineLocs[1];
    }
    for (const [token, id] of Object.entries(run.comps ?? {})) comps[token.slice(4)] = id;
    return { records: { layers, comps }, failed, solved, places, from: place };
  }
  return { records: carried ?? null, failed, solved: {}, places, from: null };
}

const samePath = (a: string, b: string): boolean => existsSync(a) && existsSync(b) && realpathSync(a) === realpathSync(b);

/** The folder a build wrote that holds this path: a bundle, or a build's own under .aeb, or null. */
function buildFolderOf(file: string): string | null {
  for (let dir = path.dirname(file); dir !== path.dirname(dir); dir = path.dirname(dir)) {
    if (existsSync(path.join(dir, 'manifest.json')) && existsSync(path.join(dir, 'aeb-export.jsx'))) return dir;
    if (path.basename(dir) === 'builds' && path.basename(path.dirname(dir)) === '.aeb') return dir;
    if (path.basename(path.dirname(dir)) === 'builds' && path.basename(path.dirname(path.dirname(dir))) === '.aeb') return dir;
  }
  return null;
}

/** What a build wrote is what the next ingest and merge read, whichever file it is: an output lands outside it (P3-44). */
export function refuseBuildOutput(ctx: CommandContext, out: string): void {
  const held = buildFolderOf(out);
  if (held !== null) throw new CliError(CLI_CODES.usage, `-o ${display(out, ctx.io.cwd)} lands in ${display(held, ctx.io.cwd)}, which a build wrote and the next ingest reads: write it elsewhere, as work/<name>.ae.aeir.json`);
}

export function runAeIngest(ctx: CommandContext, newestRun: (bundle: string) => RunJson | null): CommandResult {
  const input = resolvePath(ctx, ctx.positionals[0] as string);
  // a split export has no file of the stem's own name: export-01.aep names export-01.1.aep and on, which is what README-RUN prints
  if (!existsSync(input) && !partFiles(input).some((f) => existsSync(f))) throw new CliError(CLI_CODES.inputUnreadable, `${input} does not exist`);
  const stage = ctx.spec.stage;
  const items: ReportItem[] = [];
  const written: string[] = [];
  const outArg = str(ctx, 'out');
  const out = outArg !== undefined ? resolvePath(ctx, outArg) : null;
  if (out !== null && samePath(out, input)) throw new CliError(CLI_CODES.usage, `-o ${display(out, ctx.io.cwd)} is the export this command reads, which it would replace`);
  if (out !== null) refuseBuildOutput(ctx, out);
  const outDir = out !== null ? path.dirname(out) : path.dirname(input);
  const stem = path.basename(input).replace(/\.(aep|json|txt)$/i, '');
  let exportDoc: ExportDoc | null = null;
  let gradients: Record<string, PaintStops[]> = {};
  const lines = (): string[] => [...written.map((f) => `wrote ${display(f, ctx.io.cwd)}`), ...(exportDoc?.timing ? [exportTimingLine(exportDoc.timing)] : [])];
  // what a refusal leaves: the rows of the stages it did not reach stay, and with -o the report names the IR it would have written
  const refused = (): CommandResult => ({ items, payload: null, text: lines().join('\n'), reportDir: outDir, ...(out === null ? {} : { document: { file: out } }), reached: [stage], exitCode: 1 });

  const ext = path.extname(input).toLowerCase();
  if (ext === '.aep') {
    let read: ChannelRead | null = null;
    try {
      read = readAepChannel(input);
    } catch (err) {
      items.push(rifxItem(err, stage, input));
    }
    if (read) {
      gradients = read.gradients;
      mkdirSync(outDir, { recursive: true });
      const names = Object.keys(read.payloads);
      if (!names.includes('export')) items.push(item('error', EXPORT_MISSING, stage, `${display(input, ctx.io.cwd)} holds no export channel: run aeb-export.jsx from the bundle on this project`));
      for (const name of names) {
        const text = read.payloads[name] as string;
        let parsed: unknown = undefined;
        try {
          parsed = JSON.parse(text);
        } catch (err) {
          items.push(item('error', EVIDENCE_JSON_INVALID, stage, `channel ${name} is not JSON: ${(err as Error).message}`));
        }
        const file = path.join(outDir, `${stem}.${name}.json`);
        writeFileSync(file, parsed === undefined ? text : JSON.stringify(parsed, null, 2) + '\n');
        written.push(file);
        items.push(item('info', 'EVIDENCE_CHANNEL', stage, `channel ${name} (${text.length} chars from ${read.files.map((f) => display(f, ctx.io.cwd)).join(', ')}) written to ${display(file, ctx.io.cwd)}`, { data: { name, file, chars: text.length } }));
        if (name !== 'export') continue;
        if (isExportDoc(parsed)) exportDoc = parsed;
        else if (parsed !== undefined) items.push(item('error', EVIDENCE_JSON_INVALID, stage, `the export channel of ${display(input, ctx.io.cwd)} is JSON but not an ExportDoc (aebExport: 1 expected)`));
      }
    }
  } else if (ext === '.json') {
    try {
      const parsed: unknown = JSON.parse(readFileSync(input, 'utf8').replace(/^\ufeff/, ''));
      if (isExportDoc(parsed)) exportDoc = parsed;
      else items.push(item('error', EVIDENCE_JSON_INVALID, stage, `${display(input, ctx.io.cwd)} is JSON but not an ExportDoc (aebExport: 1 expected)`));
    } catch (err) {
      items.push(item('error', EVIDENCE_JSON_INVALID, stage, `${display(input, ctx.io.cwd)} is not JSON: ${(err as Error).message}`));
    }
  } else {
    try {
      const parsed: unknown = JSON.parse(readPages(readFileSync(input, 'utf8')));
      if (isExportDoc(parsed)) exportDoc = parsed;
      else items.push(item('error', EVIDENCE_JSON_INVALID, stage, `the pages of ${display(input, ctx.io.cwd)} hold JSON that is not an ExportDoc (aebExport: 1 expected)`));
    } catch (err) {
      if (err instanceof PageError) items.push(item('error', 'CHECKSUM_MISMATCH', stage, err.message, { data: { page: err.page } }));
      else items.push(item('error', EVIDENCE_JSON_INVALID, stage, `the pages of ${display(input, ctx.io.cwd)} are not JSON: ${(err as Error).message}`));
    }
  }
  if (!exportDoc) return refused();

  const doc: ExportDoc = exportDoc;
  const problems = validateContract('ExportDoc', doc);
  if (problems.length > 0) {
    items.push(item('error', EVIDENCE_JSON_INVALID, stage, `the export does not match its schema, ${problems.length} problem(s), the first: ${problems[0]}`, { data: { problems } }));
    return refused();
  }
  const base = findBase(ctx, doc, input, stage);
  if ('level' in base) {
    items.push(base);
    return refused();
  }
  if (out !== null && (samePath(out, base.file) || samePath(out, base.expectedFile))) throw new CliError(CLI_CODES.usage, `-o ${display(out, ctx.io.cwd)} is the ${samePath(out, base.file) ? 'snapshot' : 'expected export'} this command reads, which it would replace`);
  items.push(item('info', 'EVIDENCE_CHANNEL', stage, `snapshot ${display(base.file, ctx.io.cwd)}`, { data: { snapshot: base.file } }));
  const ancestor: AeirProject = base.snapshot.ancestor ?? base.snapshot.doc;
  const run = runRecord(base, newestRun, ctx.io.cwd);
  if (run.from === null) items.push(item('warn', 'IDENTITY_UNRECORDED', stage, `no run of build ${base.snapshot.buildId} was read (looked in ${run.places.map((p) => display(p, ctx.io.cwd)).join(', ')}), so no id is on record: holders join by marker and comment, a comp by its token, then its name, then the oldest, and nothing missing is called a deletion, comp or layer, since nothing says it was built. Keep the bundle whole, or pass --build <bundle>`, { data: { places: run.places } }));
  const read = ingestExport(ancestor, base.expected, doc, gradients, { failed: run.failed, kept: new Set(base.snapshot.doc.merge?.removedLayers), records: run.records, solved: run.solved });
  if (read.missingRoots.length > 0) {
    const missing = read.missingRoots.join(', ');
    items.push(item('error', 'EXPORT_PARTIAL', stage, `the export stood on the active comp and did not walk comp(s) ${missing} of build ${base.snapshot.buildId}: a walk that never looked for a comp says nothing about its layers, and reading them as deleted would be permanent. Run aeb-export.jsx from the bundle of this build, with the project that holds them open`, { data: { missing: read.missingRoots } }));
    return refused();
  }
  items.push(...read.items);
  if (out !== null) {
    writeIr(out, read.doc);
    written.push(out);
  }
  const summary = `${read.changes.length} human change(s), ${read.added.length} layer(s) added, ${read.deleted.length} deleted, ${read.moved.length} moved, against build ${base.snapshot.buildId}: ${read.counts.leaves} leaves and ${read.counts.keys} keys compared on ${read.counts.layers} layers, ${read.counts.notTyped} not typed, ${read.uncompared.length} not compared`;
  const next = out === null || items.some((i) => i.level === 'error') ? [] : [`next: aeb merge --ae ${shellArg(display(out, ctx.io.cwd))} --next <ir> -o ${shellArg(display(path.join(path.dirname(out), `${path.basename(out).replace(/(\.ae)?\.aeir\.json$/i, '')}.merged.aeir.json`), ctx.io.cwd))}`];
  // the animator's notes are printed whole, since Claude reads this; each says it is a note to weigh and no instruction (section 6)
  const notes = read.items.filter((i) => i.code === 'ANIMATOR_NOTE').map((i) => `note ${oneLine(i.message)}`);
  return { items, payload: read.doc, text: [...lines(), `snapshot: ${display(base.file, ctx.io.cwd)}`, summary, ...notes, ...next].join('\n'), reportDir: outDir, ...(out === null ? {} : { document: { file: out, rewritten: true } }) };
}
