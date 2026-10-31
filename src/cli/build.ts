// aeb build ae <ir> [-o handoff/<name>-<nn>] ...: src/build buildAe (ARCHITECTURE.md sections 5.1 step 6 and 6.1).
// Flags map onto BuildOptions; the ones buildAe does not take yet (--single-file, --allow-raw, --keyed) are
// refused with NOT_IMPLEMENTED rather than silently ignored. A BuildError is a refusal: nothing was written and its
// report goes beside the IR.
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { BuildError, buildAe, bundleName, type BuildOptions } from '../build/index.ts';
import type { AeirProject, ReportItem } from '../ir/index.ts';
import { applyPlan, planIsolation } from '../plan/index.ts';
import { holdsKeys } from '../shared/compile.ts';
import { type CommandContext, type CommandResult, flag, readJson, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { assetRootFor, frameList } from './files.ts';
import { display } from './paths.ts';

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

function oneOf<T extends string>(ctx: CommandContext, name: string, allowed: readonly T[]): T | undefined {
  const v = str(ctx, name);
  if (v === undefined) return undefined;
  if (!(allowed as readonly string[]).includes(v)) throw new CliError(CLI_CODES.usage, `--${name} expects ${allowed.join(', ')}, got ${JSON.stringify(v)}`);
  return v as T;
}

export function buildOptions(ctx: CommandContext, doc: AeirProject): BuildOptions {
  for (const unsupported of ['single-file', 'allow-raw']) {
    if (flag(ctx, unsupported)) throw new CliError(CLI_CODES.notImplemented, `--${unsupported} is not supported by src/build in this build`);
  }
  if (str(ctx, 'keyed') !== undefined) throw new CliError(CLI_CODES.notImplemented, '--keyed add applies to update builds, which arrive in Phase 3 (section 11.4)');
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

export function runBuildAe(ctx: CommandContext): CommandResult {
  const file = resolvePath(ctx, ctx.positionals[0] as string);
  const doc = readJson(file, 'build') as AeirProject;
  if (!doc || typeof doc !== 'object' || !Array.isArray((doc as { comps?: unknown }).comps) || !doc.meta) {
    throw new CliError(CLI_CODES.inputUnreadable, `${file} is not an aeir document; run aeb validate on it`);
  }
  const opts = buildOptions(ctx, doc);
  // importers write Asset.path relative to the IR's folder (files.ts); older documents used the working directory
  opts.assetRoot = assetRootFor(doc, file, ctx.io.cwd);
  // the planner is passed in, not found by buildAe's createRequire probe: inside dist/aeb.cjs there is no src/plan
  // folder beside the bundle, so the probe found nothing and every bundled build reported PLAN_SKIPPED
  if (opts.planner === undefined) opts.planner = { planIsolation, applyPlan };
  try {
    const result = buildAe(doc, opts);
    const rel = (p: string): string => display(p, ctx.io.cwd);
    const text = [
      `bundle ${rel(result.dir)} (build ${result.buildId})`,
      `entry ${rel(result.entry)}`,
      `snapshot ${rel(result.snapshot)}`,
      `next: run ${rel(result.entry)} in After Effects (File > Scripts > Run Script File) or aeb ae run ${rel(result.dir)}, then aeb evidence ingest ${rel(result.dir)}`,
      ...(holdsKeys(doc) ? [`then the ease gate: aeb ae run ${rel(path.join(result.dir, 'aeb-export.jsx'))}, then aeb motion verify ${rel(result.dir)}`] : []),
    ].join('\n');
    return { items: result.report, payload: result, text, reportDir: result.dir };
  } catch (err) {
    if (!(err instanceof BuildError)) throw err;
    const items: ReportItem[] = err.report.length > 0 ? [...err.report] : [];
    if (!items.some((i) => i.level === 'error')) items.push(item('error', err.code, 'build', err.message));
    return { items, payload: null, text: err.message, reportDir: path.dirname(file), exitCode: 1 };
  }
}
