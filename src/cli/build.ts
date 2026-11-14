// aeb build ae <ir> [-o handoff/<name>-<nn>] ...: src/build buildAe (ARCHITECTURE.md sections 5.1 step 6 and 6.1).
// Flags map onto BuildOptions; the ones buildAe does not take yet (--single-file, --allow-raw, --keyed) are
// refused with NOT_IMPLEMENTED rather than silently ignored. A BuildError is a refusal: nothing was written and its
// report goes beside the IR, under that IR's name, so a folder of documents never files it under the last one named there. A finished
// build reports in its bundle, so it takes those rows back out (L-76).
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { BuildError, buildAe, bundleName, type BuildOptions } from '../build/index.ts';
import type { UpdateInputs } from '../build/build.ts';
import type { AeirProject, ExportDoc, ReportItem } from '../ir/index.ts';
import { partFiles, readAepChannel } from '../roundtrip/index.ts';
import { applyPlan, planIsolation } from '../plan/index.ts';
import { holdsKeys } from '../shared/compile.ts';
import { shellArg } from '../shared/shell.ts';
import { type CommandContext, type CommandResult, flag, oneOf, readJson, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError, item, namingIr } from './report.ts';
import { assetRootFor, frameList } from './files.ts';
import { display } from './paths.ts';
import { oneLine } from '../shared/lines.ts';

/** handoff/<name>-<nn> with nn the next free two-digit number under <cwd>/handoff. */
export function nextHandoffDir(cwd: string, name: string): string {
  const root = path.join(cwd, 'handoff');
  let max = 0;
  if (existsSync(root)) {
    const re = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d{2,})$`);
    for (const e of readdirSync(root)) {
      const m = re.exec(e);
      if (m) max = Math.max(max, Number(m[1]));
    }
  }
  return path.join(root, `${name}-${String(max + 1).padStart(2, '0')}`);
}

export function buildOptions(ctx: CommandContext, doc: AeirProject): BuildOptions {
  for (const unsupported of ['single-file', 'allow-raw']) {
    if (flag(ctx, unsupported)) throw new CliError(CLI_CODES.notImplemented, `--${unsupported} is not supported by src/build in this build`);
  }
  if (str(ctx, 'keyed') !== undefined) throw new CliError(CLI_CODES.notImplemented, '--keyed add is not built: no playhead can be read unattended, and no update op carries one (P3-20)');
  // Section 6.8: `--channel pages` switches the exporter to the EditText page format (for a machine where even
  // project.save is refused); the runtime has no page channel, so its own option stays 'auto'.
  const pages = str(ctx, 'channel') === 'pages';
  if (pages && str(ctx, 'export-channel') !== undefined && str(ctx, 'export-channel') !== 'pages') {
    throw new CliError(CLI_CODES.usage, '--channel pages sets the exporter channel to pages; drop the conflicting --export-channel');
  }
  const outArg = str(ctx, 'out');
  const out = outArg !== undefined ? resolvePath(ctx, outArg) : nextHandoffDir(ctx.io.cwd, bundleName(doc.meta.name));
  const opts: BuildOptions = { out, stateDir: path.join(ctx.io.cwd, '.aeb'), assetRoot: ctx.io.cwd };
  const update = str(ctx, 'update');
  if (update !== undefined) opts.update = resolvePath(ctx, update);
  const aeVersion = str(ctx, 'ae-version');
  if (aeVersion !== undefined) opts.aeTarget = aeVersion;
  if (pages) opts.exportChannel = 'pages';
  else {
    const ch = oneOf(ctx, 'channel', ['auto', 'file', 'folders'] as const);
    if (ch !== undefined) opts.channel = ch;
  }
  const scope = oneOf(ctx, 'export-scope', ['full', 'delta'] as const);
  if (scope !== undefined) opts.exportScope = scope;
  const exportChannel = oneOf(ctx, 'export-channel', ['file', 'folders', 'pages'] as const);
  if (exportChannel !== undefined) opts.exportChannel = exportChannel;
  const frames = str(ctx, 'frames');
  if (frames !== undefined) {
    opts.frames = frameList(frames);
    // saveFrameToPng past the end of the comp saves nothing useful, and a run is expensive to find that out in
    const total = doc.comps[0]?.durationFrames;
    const past = opts.frames.filter((f) => total !== undefined && f >= total);
    if (past.length > 0) throw new CliError(CLI_CODES.usage, `--frames: ${past.join(', ')} past the last frame ${(total as number) - 1} of comp ${doc.comps[0]?.name}`);
  }
  if (flag(ctx, 'rollback')) opts.rollback = true;
  if (flag(ctx, 'stop-on-error')) opts.stopOnError = true;
  if (flag(ctx, 'assume-defaults')) opts.assumeDefaults = true;
  if (flag(ctx, 'strict-probes')) opts.strictProbes = true;
  if (flag(ctx, 'export-full')) opts.exportFull = true;
  if (flag(ctx, 'no-evidence-aep')) opts.evidenceAep = false;
  if (flag(ctx, 'allow-expressions')) opts.allowExpressions = true;
  if (flag(ctx, 'any-project')) opts.anyProject = true;
  return opts;
}

const hashOf = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');

/** An export as JSON from a file the ingest wrote (`<stem>.export.json`) or decoded from a saved export-<nn>.aep, or null where it holds none. */
function exportIn(file: string): ExportDoc | null {
  try {
    if (file.toLowerCase().endsWith('.json')) {
      const parsed = JSON.parse(readFileSync(file, 'utf8').replace(/^\ufeff/, '')) as { aebExport?: unknown };
      return parsed?.aebExport === 1 ? (parsed as ExportDoc) : null;
    }
    const text = readAepChannel(file).payloads['export'];
    const parsed = text === undefined ? null : (JSON.parse(text) as { aebExport?: unknown });
    return parsed?.aebExport === 1 ? (parsed as ExportDoc) : null;
  } catch {
    return null;
  }
}

/**
 * What an update's merge read (piece 3 of docs/dev-notes/phase3-update-plan.md): next, beside the merged document where the merge named it, and export A,
 * found by the hash the ingest recorded: first the `<stem>.export.json` an ingest writes beside its document and in the base bundle's EVIDENCE/, then the
 * saved export-<nn>.aep there, decoded. buildAe checks both hashes again; this refuses where there is nothing to hand it, naming where it looked.
 */
function updateInputs(ctx: CommandContext, doc: AeirProject, file: string, base: string): UpdateInputs | ReportItem {
  const source = doc.meta.source;
  const missing = (message: string): ReportItem => item('error', 'UPDATE_INPUT_MISSING', 'build', message);
  if (source.kind !== 'ae' || doc.merge === undefined) return { exportA: null as unknown as ExportDoc, next: null }; // buildAe refuses with MERGE_REQUIRED
  let next: AeirProject | null = null;
  if (source.next !== undefined) {
    const nextFile = path.resolve(path.dirname(file), source.next);
    if (!existsSync(nextFile)) return missing(`the merge read its next pass from ${display(nextFile, ctx.io.cwd)}, which is gone: the update rebuilds the next round's ancestor from it (P3-2), so restore it or merge again`);
    next = readJson(nextFile, 'build') as AeirProject;
  }
  if (source.exportSha256 === undefined) return missing('the merged document names no export by its hash, since it was ingested before aeb recorded one: ingest the export again and merge again');
  const evidence = path.join(base, 'EVIDENCE');
  const places = [path.dirname(file), evidence];
  const listed = (dir: string, re: RegExp): string[] => (existsSync(dir) ? readdirSync(dir).filter((f) => re.test(f)).sort().map((f) => path.join(dir, f)) : []);
  const json = places.flatMap((dir) => listed(dir, /(\.export\.json|^export-\d{2,}\.json)$/i));
  // a split export has no file of the stem's own name: export-01.aep names export-01.1.aep and on
  const aep = [...new Set(listed(evidence, /^export-\d{2,}(\.\d+)?\.aep$/i).map((f) => f.replace(/\.\d+\.aep$/i, '.aep')))].filter((f) => existsSync(f) || partFiles(f).some((p) => existsSync(p)));
  for (const candidate of [...json, ...aep]) {
    const read = exportIn(candidate);
    if (read !== null && hashOf(read) === source.exportSha256) return { exportA: read, next };
  }
  return missing(`no export in ${places.map((p) => display(p, ctx.io.cwd)).join(' or ')} is the one the merge read (sha256 ${source.exportSha256.slice(0, 12)}...): keep the export-<nn>.aep it came from in the base bundle's EVIDENCE/, or the .export.json the ingest wrote beside the merged document`);
}

export function runBuildAe(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readJson(file, 'build') as AeirProject;
  if (!doc || typeof doc !== 'object' || !Array.isArray((doc as { comps?: unknown }).comps) || !doc.meta) {
    throw new CliError(CLI_CODES.inputUnreadable, `${file} is not an aeir document; run aeb validate ${shellArg(file)}`);
  }
  const opts = buildOptions(ctx, doc);
  // importers write Asset.path relative to the IR's folder (files.ts); older documents used the working directory
  opts.assetRoot = assetRootFor(doc, file, ctx.io.cwd);
  // the planner is passed in, not found by buildAe's createRequire probe: inside dist/aeb.cjs there is no src/plan
  // folder beside the bundle, so the probe found nothing and every bundled build reported PLAN_SKIPPED
  if (opts.planner === undefined) opts.planner = { planIsolation, applyPlan };
  const rel = (p: string): string => display(p, ctx.io.cwd);
  const shown = shellArg(rel(file));
  if (opts.update !== undefined) {
    const inputs = updateInputs(ctx, doc, file, opts.update);
    if ('level' in inputs) return { items: namingIr([inputs], shown), payload: null, text: oneLine(inputs.message), reportDir: path.dirname(file), document: { file }, reached: ['build'], exitCode: 1 };
    opts.updateFrom = inputs;
  }
  try {
    const result = buildAe(doc, opts);
    if (opts.update !== undefined) {
      const ops = JSON.parse(readFileSync(path.join(result.dir, 'manifest.json'), 'utf8')) as { ops?: Record<string, number>; base?: { buildId?: string } };
      const counted = Object.entries(ops.ops ?? {}).map(([k, n]) => `${n} ${k}`).join(', ');
      const text = [
        `update bundle ${rel(result.dir)} (build ${result.buildId}, updating build ${ops.base?.buildId ?? '?'})`,
        `entry ${rel(result.entry)}`,
        `snapshot ${rel(result.snapshot)}`,
        `plan: ${counted}; REPORT.md lists every op`,
        `next: with the project export A was taken from open and saved in After Effects, run ${rel(result.entry)} (File > Scripts > Run Script File) or aeb ae run ${shellArg(rel(result.dir))}`,
        `then export it again: aeb ae run ${shellArg(rel(path.join(result.dir, 'aeb-export.jsx')))}`,
      ].join('\n');
      const report = namingIr(result.report, shown);
      return { items: report, payload: { ...result, report }, text, reportDir: result.dir, document: { file }, settles: path.dirname(file) };
    }
    const text = [
      `bundle ${rel(result.dir)} (build ${result.buildId})`,
      `entry ${rel(result.entry)}`,
      `snapshot ${rel(result.snapshot)}`,
      `next: run ${rel(result.entry)} in After Effects (File > Scripts > Run Script File) or aeb ae run ${shellArg(rel(result.dir))}${opts.evidenceAep === false ? '' : `, then aeb evidence ingest ${shellArg(rel(result.dir))}`}`,
      ...(holdsKeys(doc) ? [`then the ease gate: aeb ae run ${shellArg(rel(path.join(result.dir, 'aeb-export.jsx')))}, then aeb motion verify ${shellArg(rel(result.dir))}`] : []),
    ].join('\n');
    // a refusal reported beside the IR, and this run reports in its bundle: that row is over, and it says so where it was read
    const report = namingIr(result.report, shown);
    return { items: report, payload: { ...result, report }, text, reportDir: result.dir, document: { file }, settles: path.dirname(file) };
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    const message = err.message.replace('<ir>', () => shown);
    const items: ReportItem[] = namingIr(err.report, shown);
    if (!items.some((i) => i.level === 'error')) items.push(item('error', err.code, 'build', message));
    return { items, payload: null, text: oneLine(message), reportDir: path.dirname(file), document: { file }, reached: ['build'], exitCode: 1 };
  }
}
