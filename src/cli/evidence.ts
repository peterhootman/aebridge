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
// pages. Typing an ExportDoc into an IR is roundtrip.readExport (Phase 3); until that module exists the command
// writes the decoded payloads beside the input and fails with MODULE_UNAVAILABLE.
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { readAep, readEvidence, readGradients, RifxError, walkRifx, type EvidenceOptions } from '../ae/index.ts';
import { readChannelParts } from '../ae/rifx.ts';
import type { ExportDoc, ExportTiming, ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag, numberFlag, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { display } from './paths.ts';
import { evidenceCompareHook, previewDirFor } from './render.ts';

/** A payload that is not JSON or not the expected shape: the code src/ae/evidence.ts uses for run.json too. */
export const EVIDENCE_JSON_INVALID = 'EVIDENCE_JSON_INVALID';

/** ExportDoc.timing as one line, so nobody has to open the channel by hand (11.1). The folder channel is what the run took beyond these. */
export function exportTimingLine(timing: ExportTiming): string {
  const seconds = (ms: number): string => `${(ms / 1000).toFixed(1)} s`;
  const parts: string[] = [];
  // a clock that stepped back left a negative sum, which no gate reads and no line should print as a time; the raw number stays in the JSON
  if (timing.walkMs >= 0) parts.push(`read ${seconds(timing.walkMs)}`);
  if (timing.stringifyMs >= 0) parts.push(`serialize ${seconds(timing.stringifyMs)}`);
  if (timing.slowLayer && timing.slowLayer.ms >= 0) parts.push(`slowest layer ${timing.slowLayer.name} ${Math.round(timing.slowLayer.ms)} ms`);
  return `export: ${parts.length > 0 ? parts.join(', ') : 'no time to print, the script\'s clock stepped back'}`;
}
/** An .aep handed to aeb ae ingest that carries no AEB: or PROBE: channel payload at all. */
export const EXPORT_MISSING = 'EXPORT_MISSING';

export interface ChannelRead {
  /** Reassembled text per channel name (run, export, or a probe name). */
  payloads: Record<string, string>;
  /** The .aep files read, in part order. */
  files: string[];
  gradients: Record<string, { keyed: boolean; stops: unknown }>;
}

/** Part files of one evidence save: run-01.aep alone, or run-01.1.aep, run-01.2.aep, ... in part order. */
export function partFiles(file: string): string[] {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const m = /^(.*?-\d{2})(?:\.(\d+))?\.aep$/i.exec(base);
  if (!m || !existsSync(dir)) return [file];
  const stem = m[1] as string;
  const parts = readdirSync(dir)
    .map((f) => ({ f, m: new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(\\d+)\\.aep$`, 'i').exec(f) }))
    .filter((x) => x.m !== null)
    .sort((a, b) => Number((a.m as RegExpExecArray)[1]) - Number((b.m as RegExpExecArray)[1]))
    .map((x) => path.join(dir, x.f));
  return parts.length > 0 ? parts : [file];
}

/** Reads the channel payloads of an .aep (and its sibling parts) through src/ae/rifx.ts. */
export function readAepChannel(file: string): ChannelRead {
  const files = partFiles(file);
  if (files.length === 1) {
    const r = readAep(files[0] as string);
    return { payloads: r.chunks, files, gradients: r.gradients };
  }
  // each part is a complete channel (indices from 000, its own END), so the parts are read one by one and joined
  const perPart = files.map((f) => walkRifx(readFileSync(f)));
  const channel = readChannelParts(perPart);
  const chunks = perPart.flat();
  const payloads: Record<string, string> = {};
  for (const [name, p] of Object.entries(channel)) payloads[name] = p.text;
  const gradients: Record<string, { keyed: boolean; stops: unknown }> = {};
  for (const g of readGradients(chunks)) if (g.layer !== null && g.indexInLayer === 0) gradients[g.layer] = { keyed: g.keyed, stops: g.stops };
  return { payloads, files, gradients };
}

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
  for (const i of res.items) if (i.level !== 'info') lines.push(`${i.level} ${i.code}${i.at ? ` ${i.at}` : ''}: ${i.message}`);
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

/** Where the snapshot of a build lives: --build <dir> or .aeb/builds/<buildId>/ under the working directory. */
function snapshotItems(ctx: CommandContext, doc: ExportDoc, stage: string): ReportItem[] {
  const items: ReportItem[] = [];
  const explicit = str(ctx, 'build');
  const dir = explicit !== undefined ? resolvePath(ctx, explicit) : doc.buildId ? path.join(ctx.io.cwd, '.aeb', 'builds', doc.buildId) : null;
  if (!dir) {
    items.push(item('warn', 'SNAPSHOT_MISSING', stage, 'the export carries no buildId (no aeb comp marker) and --build was not given; identity will be low confidence'));
    return items;
  }
  const snap = path.join(dir, 'snapshot.json');
  if (!existsSync(snap)) {
    items.push(item('warn', 'SNAPSHOT_MISSING', stage, `no snapshot at ${display(snap, ctx.io.cwd)} for buildId ${doc.buildId ?? 'null'}`, { data: { snapshot: snap } }));
    return items;
  }
  try {
    const buildId = (JSON.parse(readFileSync(snap, 'utf8')) as { buildId?: unknown }).buildId;
    if (explicit !== undefined && doc.buildId && typeof buildId === 'string' && buildId !== doc.buildId) {
      items.push(item('error', 'BUILD_ID_MISMATCH', stage, `--build names snapshot ${buildId} but the export came from build ${doc.buildId}`, { data: { snapshot: buildId, export: doc.buildId } }));
    } else {
      items.push(item('info', 'EVIDENCE_CHANNEL', stage, `snapshot ${display(snap, ctx.io.cwd)}`, { data: { snapshot: snap } }));
    }
  } catch {
    items.push(item('warn', 'SNAPSHOT_MISSING', stage, `snapshot ${display(snap, ctx.io.cwd)} is not readable JSON`));
  }
  return items;
}

export function runAeIngest(ctx: CommandContext): CommandResult {
  const input = resolvePath(ctx, ctx.positionals[0] as string);
  if (!existsSync(input)) throw new CliError(CLI_CODES.inputUnreadable, `${input} does not exist`);
  const stage = ctx.spec.stage;
  const items: ReportItem[] = [];
  const written: string[] = [];
  const outArg = str(ctx, 'out');
  const outDir = outArg !== undefined ? path.dirname(resolvePath(ctx, outArg)) : path.dirname(input);
  const stem = path.basename(input).replace(/\.(aep|json|txt)$/i, '');
  let exportDoc: ExportDoc | null = null;

  const ext = path.extname(input).toLowerCase();
  if (ext === '.aep') {
    let read: ChannelRead | null = null;
    try {
      read = readAepChannel(input);
    } catch (err) {
      items.push(rifxItem(err, stage, input));
    }
    if (read) {
      mkdirSync(outDir, { recursive: true });
      const names = Object.keys(read.payloads);
      if (names.length === 0) items.push(item('error', EXPORT_MISSING, stage, `${display(input, ctx.io.cwd)} holds no AEB: or PROBE: channel payload`));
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
        if (name === 'export' && isExportDoc(parsed)) exportDoc = parsed;
      }
      if (Object.keys(read.gradients).length > 0) {
        items.push(item('info', 'EVIDENCE_CHANNEL', stage, `${Object.keys(read.gradients).length} gradient stop list(s) recovered from prop.map blobs`, { data: read.gradients }));
      }
    }
  } else if (ext === '.json') {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(input, 'utf8').replace(/^\ufeff/, ''));
    } catch (err) {
      throw new CliError(CLI_CODES.inputUnreadable, `${input} is not JSON: ${(err as Error).message}`);
    }
    if (isExportDoc(parsed)) exportDoc = parsed;
    else items.push(item('error', EVIDENCE_JSON_INVALID, stage, `${display(input, ctx.io.cwd)} is JSON but not an ExportDoc (aebExport: 1 expected)`));
  } else {
    items.push(item('error', CLI_CODES.moduleUnavailable, stage, 'pasted pages (.txt) are reassembled by roundtrip.ingest (crc32 per page), which is not in this build (Phase 3)'));
  }

  if (exportDoc) items.push(...snapshotItems(ctx, exportDoc, stage));
  items.push(
    item('error', CLI_CODES.moduleUnavailable, stage, 'typing the export into an IR document needs roundtrip.readExport (src/roundtrip, Phase 3); no IR was written', {
      data: { written, out: outArg ?? null },
    }),
  );
  const lines = written.map((f) => `wrote ${display(f, ctx.io.cwd)}`);
  if (exportDoc?.timing) lines.push(exportTimingLine(exportDoc.timing));
  // with -o the report lands beside the IR this will write, so it names that one. Without it, it lands beside the export
  return { items, payload: null, text: lines.join('\n'), reportDir: outDir, ...(outArg === undefined ? {} : { document: { file: resolvePath(ctx, outArg) } }), reached: [stage], degraded: ['IR typing (src/roundtrip readExport, Phase 3)'], exitCode: 1 };
}
