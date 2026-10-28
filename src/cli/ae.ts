// aeb ae run, aeb probe run and aeb probe ingest, wired to the ae module (src/ae/launch.ts run, src/ae/probe.ts
// probe and ingest). The CLI never launches After Effects itself: the rules of ARCHITECTURE.md section 6.10
// (parse gate, one script at a time, the lock file, never kill osascript) live in run().
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import { LaunchError, probe, probeIngestAll, run } from '../ae/index.ts';
import type { ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag, numberFlag, resolvePath, str } from './context.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { display, repoRoot } from './paths.ts';

/**
 * aeb ae run <bundle-dir|entry.jsx>: hands the path to run() unchanged, because run() resolves a bundle folder or an
 * entry's companions itself and gates the data chunks the entry evals as well as the entry (6.9). A refusal
 * (SCRIPT_PARSE_ERROR, LAUNCH_BUSY, LAUNCH_FAILED, LAUNCH_TIMEOUT) is reported beside the bundle.
 * osascript exits 0 even when AE refused the script, so the AppleEvent's own result decides: DoScriptFile returns 0
 * after a script that ran (measured 2026-10-28 on 26.5x89, the Phase 0 bundle) and 1 when AE refused it (a
 * second-script or parse-error modal on screen, measured during the probe suite). Anything but 0 (or a runtime status
 * line, should a host ever pass the script's result through) is SCRIPT_NOT_RUN; a status line that says STOPPED is
 * BUILD_FAILED_AT. Whether the build itself succeeded is read from the evidence by `aeb evidence ingest`.
 */
export async function runAeRun(ctx: CommandContext): Promise<CommandResult> {
  const target = resolvePath(ctx, ctx.positionals[0] as string);
  if (!existsSync(target)) throw new CliError(CLI_CODES.inputUnreadable, `${target} does not exist`);
  const isDir = statSync(target).isDirectory();
  if (!isDir && !target.toLowerCase().endsWith('.jsx')) throw new CliError(CLI_CODES.usage, `${target} is neither a bundle folder nor a .jsx script`);
  const reportDir = isDir ? target : path.dirname(target);
  const opts: { timeout: number; aePath?: string; clearLock?: boolean } = { timeout: numberFlag(ctx, 'timeout', 3600) };
  const aePath = str(ctx, 'ae-path');
  if (aePath !== undefined) opts.aePath = aePath;
  if (flag(ctx, 'clear-lock')) opts.clearLock = true;
  let result;
  try {
    result = await run(target, opts);
  } catch (err) {
    if (err instanceof LaunchError) return { items: [err.item], payload: null, text: err.message, reportDir, exitCode: 1 };
    throw err;
  }
  const items: ReportItem[] = [];
  if (result.exit !== 0) {
    items.push(item('error', CLI_CODES.failed, ctx.spec.stage, `the launcher returned ${result.exit} after ${result.ms} ms (${result.path})`, { data: { exit: result.exit, stderr: result.stderr.slice(0, 2000) } }));
  } else if (result.status === null && result.stdout.trim() !== '0') {
    items.push(
      item('error', 'SCRIPT_NOT_RUN', ctx.spec.stage, `After Effects answered DoScriptFile with ${JSON.stringify(result.stdout.trim().slice(0, 200))} instead of 0: the script did not run (a modal may be open in AE, such as the second-script or a parse-error dialog)`, {
        data: { stdout: result.stdout.slice(0, 2000), stderr: result.stderr.slice(0, 2000) },
      }),
    );
  } else if (result.status !== null && /\bSTOPPED\b/.test(result.status)) {
    items.push(item('error', 'BUILD_FAILED_AT', ctx.spec.stage, result.status, { data: { status: result.status } }));
  }
  const ok = items.length === 0;
  const lines = [`ran ${display(result.script, ctx.io.cwd)} via ${result.path}${result.app.name ? ` (${result.app.name}, ${result.app.by})` : ''}: exit ${result.exit} after ${result.ms} ms`];
  if (result.status) lines.push(result.status);
  lines.push(ok ? `next: aeb evidence ingest ${display(reportDir, ctx.io.cwd)}` : 'the run did not complete; see the report');
  return {
    items,
    payload: { exit: result.exit, ms: result.ms, path: result.path },
    text: lines.join('\n'),
    reportDir,
    ...(ok ? {} : { exitCode: 1 }),
  };
}

/** Probe runs and probe ingest report under .aeb/probe/ in the working directory (the results go to probes/). */
function probeReportDir(ctx: CommandContext): string {
  return path.join(ctx.io.cwd, '.aeb', 'probe');
}

export async function runProbeRun(ctx: CommandContext): Promise<CommandResult> {
  const aePath = str(ctx, 'ae-path');
  const root = repoRoot();
  const items: ReportItem[] = [];
  const lines: string[] = [];
  // one script at a time (section 6.10 rule 2): probes run strictly in sequence
  for (const name of ctx.positionals) {
    const r = await probe(name, { ...(aePath !== undefined ? { aePath } : {}), ...(root ? { root } : {}) });
    items.push(...r.report);
    lines.push(`${r.name}: ${r.ok ? 'ok' : 'failed'} (${r.scripts.length} script${r.scripts.length === 1 ? '' : 's'})`);
  }
  return { items, payload: items, text: lines.join('\n'), reportDir: probeReportDir(ctx) };
}

export function runProbeIngest(ctx: CommandContext): CommandResult {
  const root = repoRoot();
  const r = probeIngestAll({ ...(root ? { root } : {}), dryRun: flag(ctx, 'dry-run') });
  const text = r.files.map((f) => `wrote ${display(f, ctx.io.cwd)}`).join('\n');
  return { items: r.items, payload: r.items, text, reportDir: probeReportDir(ctx) };
}
