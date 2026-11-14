// aeb ae run, aeb probe run and aeb probe ingest, wired to the ae module (src/ae/launch.ts run, src/ae/probe.ts
// probe and ingest). The CLI never launches After Effects itself: the rules of ARCHITECTURE.md section 6.10
// (parse gate, one script at a time, the lock file, never kill osascript) live in run().
import { existsSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  chooseMacApp, clearLaunchLock, clearPin, defaultPinFile, evidenceFiles, LaunchError, macAppPath, macInstalls, owedEvidence, pinnedApp, probe, probeIngestAll, readBundleManifest, readPin, run,
  RUNTIME_WARNING_LEVELS, stepsAfter, stoppedFiles, updateRunAfter, writePin, type RunResult,
} from '../ae/index.ts';
import { aebHome } from '../shared/home.ts';
import type { ReportItem } from '../ir/index.ts';
import { type CommandContext, type CommandResult, flag, numberFlag, resolvePath, str } from './context.ts';
import { exportTimingLine } from './evidence.ts';
import { newestExportTiming } from './motion.ts';
import { CLI_CODES, CliError, item } from './report.ts';
import { display, repoRoot } from './paths.ts';
import { oneLine } from '../shared/lines.ts';

/** A launch's refusal as printed: on one line, but for a parse error, whose problems go one to a line, each folded by formatProblems. */
export const launchText = (err: LaunchError): string => (err.code === 'SCRIPT_PARSE_ERROR' ? err.message : oneLine(err.message));

/**
 * What an exporter's run says about its own time. The launcher's number starts when osascript does, so it holds the wait for After
 * Effects to reach the script: 23 s of a 42 s launch on a project just built (REPORT.md section 17). `timing.startedAt` is the
 * script's first line. A start outside the launch is an older export, left there by a run that wrote none, so nothing is split.
 */
export function exportRunTiming(r: Pick<RunResult, 'script' | 'ms' | 'launchedAt'>): { waitMs: number; runMs: number; line: string } | null {
  if (path.basename(r.script) !== 'aeb-export.jsx') return null;
  const timing = newestExportTiming(path.dirname(r.script));
  if (!timing) return null;
  const waitMs = Math.round(timing.startedAt - r.launchedAt);
  if (waitMs < 0 || waitMs > r.ms) return null;
  return { waitMs, runMs: r.ms - waitMs, line: exportTimingLine(timing) };
}

/** The first line of what the launcher printed on stderr: the only line that names why, and report.md shows no `data`. */
function firstLine(text: string): string {
  return text.split(/\r?\n/).map((l) => l.trim()).find((l) => l !== '') ?? '';
}

/**
 * What a finished launch says went wrong. The 0 rule is the AppleEvent's reply, so it holds for osascript only: AfterFX.exe prints
 * nothing of the kind, and an empty stdout there is a run that worked.
 */
export function runProblems(result: Pick<RunResult, 'exit' | 'ms' | 'path' | 'stdout' | 'stderr' | 'status'>, stage: string): ReportItem[] {
  if (result.exit !== 0) {
    const why = firstLine(result.stderr);
    return [item('error', CLI_CODES.failed, stage, `the launcher returned ${result.exit} after ${result.ms} ms (${result.path})${why === '' ? '' : `: ${why}`}`, { data: { exit: result.exit, stderr: result.stderr.slice(0, 2000) } })];
  }
  if (result.path === 'applescript' && result.status === null && result.stdout.trim() !== '0') {
    return [
      item('error', 'SCRIPT_NOT_RUN', stage, `After Effects answered DoScriptFile with ${JSON.stringify(result.stdout.trim().slice(0, 200))} instead of 0: the script did not run (a modal may be open in AE, such as the second-script or a parse-error dialog)`, {
        data: { stdout: result.stdout.slice(0, 2000), stderr: result.stderr.slice(0, 2000) },
      }),
    ];
  }
  if (result.status !== null && /\bSTOPPED\b/.test(result.status)) return [item('error', 'BUILD_FAILED_AT', stage, result.status, { data: { status: result.status } })];
  return [];
}

export { owedEvidence };

/** The line after a launch that worked, where the script owes a step, and the two after an exporter, which nothing here can choose between. */
export function nextStep(script: string, reportDir: string, cwd: string): string | null {
  const [first, edited] = stepsAfter(script, display(reportDir, cwd));
  if (first === undefined) return null;
  return edited === undefined ? `next: ${first}` : `next, on a bundle nobody touched: ${first}\nnext, on a bundle a human edited: ${edited}`;
}

/** The files a run could report through, with their mtimes, taken just before a launch: what differs afterwards is what the launch left. */
export function evidenceStamps(dir: string): Map<string, number> {
  return new Map([...evidenceFiles(dir), ...stoppedFiles(dir)].map((f) => [f.file, f.mtimeMs]));
}

/** The words in the name of an empty file a stopped run left (AEB.evidence.leaveReason). */
export function stoppedReason(name: string): string {
  return (/^stopped-\d+-(.*)\.txt$/.exec(name)?.[1] ?? '').replace(/-+/g, ' ').trim();
}

/**
 * RUN_NO_EVIDENCE, or nothing. Exit 0 says After Effects took the script, and it says the same when the script refused the project in a
 * second, so a launch that left none of its evidence is not a success: the step after it could only answer EXPORT_MISSING. Files are
 * compared with `before`, not with a clock, so a volume whose clock differs from this machine's cannot read as a run that left nothing.
 * The check is for osascript alone: AfterFX.exe may return at the hand-off, before the script has run (see runWindows in src/ae/launch.ts).
 */
export function noEvidenceProblems(r: Pick<RunResult, 'script' | 'path'>, before: Map<string, number>, stage: string): ReportItem[] {
  const owed = owedEvidence(r.script);
  if (owed === null || r.path !== 'applescript') return [];
  const dir = path.dirname(r.script);
  const left = (f: { file: string; mtimeMs: number }): boolean => before.get(f.file) !== f.mtimeMs;
  const owes = (name: string): boolean => name.startsWith(`${owed}-`) || (owed === 'run' && name === 'run.json');
  if (evidenceFiles(dir).some((f) => owes(f.name) && left(f))) return [];
  const stopped = stoppedFiles(dir).filter(left).sort((a, b) => a.mtimeMs - b.mtimeMs).pop();
  const reason = stopped ? stoppedReason(stopped.name) : '';
  const want = owed === 'export' ? 'export-<nn> file' : 'run-<nn>.aep or run.json';
  const said = reason === '' ? ' An unattended run opens no palette, so whatever it had to say is lost: run it from File > Scripts > Run Script File to read it.' : ` It left this reason: ${reason}.`;
  return [
    item('error', 'RUN_NO_EVIDENCE', stage, `${path.basename(r.script)} returned 0 and left no ${want} from this launch, so it did not do its work.${said} Two causes are known: a build refuses an open project with unsaved changes and changes nothing (save or close that project in After Effects, then run this again), and aeb-export.jsx finds none of the build's comps when another project is open (open the project the build saved in this folder, then run this again)`, {
      data: { script: r.script, owed, reason },
    }),
  ];
}

/**
 * How an update's run ended, from the run.json its launch left (runtime/src/builder/97-update.jsx): After Effects answers 0 to a script that refused or
 * failed too, so this is the only word of it at the command line until `aeb update verify` (piece 7 of docs/dev-notes/phase3-update-plan.md). For an
 * update's entry only: the update's own rows (its refusals, a failure and how it was taken back) and one line. Null for any other script, and where the
 * launch left no run.json, which RUN_NO_EVIDENCE says already.
 */
export function updateOutcome(script: string, before: ReadonlyMap<string, number>, stage: string): { items: ReportItem[]; line: string; done: boolean } | null {
  const held = readBundleManifest(path.dirname(script))?.manifest;
  if (held?.mode !== 'update' || path.basename(script) !== held.entry) return null;
  const run = updateRunAfter(path.dirname(script), before);
  const u = run?.update;
  if (run === null || u === undefined) return null;
  const items = run.warnings
    .filter((w) => w.code === 'BUILD_ID_MISMATCH' || w.code.startsWith('UPDATE_'))
    .map((w) => item(RUNTIME_WARNING_LEVELS[w.code] ?? 'warn', w.code, stage, `${w.layerName !== undefined ? `"${oneLine(w.layerName)}": ` : ''}${oneLine(w.detail)}`, { ...(w.at !== undefined ? { at: w.at } : {}), data: { from: 'run.json' } }));
  if (u.status === 'done') return { items, line: `the update wrote ${u.done} of ${u.ops} op(s)${u.before !== undefined ? `, after saving the project as it stood as ${u.before}` : ''}; one Edit > Undo in After Effects takes it all back`, done: true };
  if (u.status === 'refused') return { items, line: `the update refused before its first write, so the project is as it was: ${u.refusals} problem(s), the first: ${oneLine(run.fatal?.error ?? '')}`, done: false };
  const how = u.undone === 'undo' ? 'one Undo took it back' : u.undone === 'reopen' ? 'closing and opening the project took it back' : u.undone === 'nothing' ? 'it had written nothing' : 'nothing took it back whole (UPDATE_ROLLBACK_FAILED)';
  return { items, line: `the update failed at op ${u.failed?.op ?? '?'} (${u.failed?.kind ?? '?'} ${oneLine(u.failed?.at ?? '')}), and ${how}: ${oneLine(u.failed?.error ?? '')}`, done: false };
}

/** What a launch with no --ae-path and no pin addresses on this machine (6.10 rule 5), in words, and the installs it chose from. */
function unpinnedChoice(platform: NodeJS.Platform): { text: string; installs: string[] } {
  if (platform !== 'darwin') return { text: 'a launch finds the newest AfterFX.exe, or the one --ae-path names', installs: [] };
  const installs = macInstalls();
  const choice = chooseMacApp(undefined, installs);
  if (installs.length === 0) return { text: 'no After Effects found in /Applications/Adobe After Effects *, so a launch addresses After Effects by its bundle id', installs: [] };
  if (choice.name === null) return { text: `a launch addresses ${path.basename(installs[0]?.app ?? '', '.app')}, the one install, by its bundle id`, installs: installs.map((i) => i.app) };
  return { text: `a launch addresses ${choice.name}, the newest of ${installs.length} installs (${installs.map((i) => path.basename(i.app, '.app')).join(', ')})`, installs: installs.map((i) => i.app) };
}

/**
 * aeb ae pin [<app>] [--clear]: the After Effects a launch with no --ae-path addresses on this machine (6.10 rule 5, src/ae/pin.ts).
 * With an app it pins that .app, or the After Effects app inside a folder; with --clear it removes the pin; with neither it says
 * what a launch addresses now. It launches nothing and writes no report, as aeb ae clear-lock: the pin file is its whole output.
 */
export function runAePin(ctx: CommandContext): CommandResult {
  const platform = process.platform;
  const pinFile = defaultPinFile(aebHome(ctx.io.env, platform));
  const given = ctx.positionals[0];
  const clear = flag(ctx, 'clear');
  if (given !== undefined && clear) throw new CliError(CLI_CODES.usage, 'aeb ae pin takes an app or --clear, not both');
  try {
    if (clear) {
      let had: boolean;
      try {
        had = clearPin(pinFile);
      } catch (e) {
        throw new CliError(CLI_CODES.inputUnreadable, `cannot remove the pin ${pinFile}: ${(e as Error).message}; remove it by hand`);
      }
      const now = unpinnedChoice(platform);
      return { items: [], payload: { app: null, pinFile, installs: now.installs }, text: had ? `removed the pin ${pinFile}; ${now.text}` : `no pin to clear; ${now.text}`, reportDir: null };
    }
    if (given !== undefined) {
      const target = resolvePath(ctx, given);
      // a bad target is bad input, exit 2, the same way whether or not it ends in .app
      const want = 'pin the Adobe After Effects <version>.app or its folder, such as /Applications/Adobe After Effects 2026';
      let app = target;
      if (platform === 'darwin') {
        try {
          app = macAppPath(target, 'the path');
        } catch (e) {
          if (!(e instanceof LaunchError)) throw e;
          throw new CliError(CLI_CODES.inputUnreadable, `${e.message}: ${want}`);
        }
      }
      if (!existsSync(app)) throw new CliError(CLI_CODES.inputUnreadable, `${app} does not exist: ${want}`);
      if (platform === 'darwin' && (!/^Adobe After Effects/i.test(path.basename(app)) || /Render Engine/i.test(path.basename(app)))) {
        throw new CliError(CLI_CODES.usage, `${app} is not an After Effects app: ${want}`);
      }
      writePin(pinFile, app);
      return { items: [], payload: { app, pinFile, installs: unpinnedChoice(platform).installs }, text: `pinned ${app} (${pinFile}): aeb ae run and aeb probe run address it unless --ae-path names another`, reportDir: null };
    }
    const pin = readPin(pinFile);
    const now = unpinnedChoice(platform);
    if (pin === null) return { items: [], payload: { app: null, pinFile, installs: now.installs }, text: `no pin; ${now.text}. Pin one with aeb ae pin <app>`, reportDir: null };
    const app = pinnedApp(pinFile) as string; // throws LAUNCH_FAILED on a pin that cannot be read or a gone app, as a launch would
    const since = typeof pin === 'object' && pin.pinnedAt !== undefined ? ` since ${pin.pinnedAt}` : '';
    return { items: [], payload: { app, pinFile, installs: now.installs }, text: `pinned: ${app}${since} (${pinFile}); aeb ae run and aeb probe run address it unless --ae-path names another`, reportDir: null };
  } catch (err) {
    if (err instanceof LaunchError) return { items: [err.item], payload: null, text: launchText(err), reportDir: null, exitCode: 1 };
    throw err;
  }
}

/** aeb ae clear-lock: frees a lock with nothing launched. It writes no report: there is no output folder, as with aeb ls. */
export function runAeClearLock(ctx: CommandContext): CommandResult {
  try {
    const old = clearLaunchLock();
    const script = old !== null && old !== 'unparsable' ? ` it held ${old.script}` : '';
    return { items: [], payload: { cleared: old !== null }, text: old === null ? 'no launch lock to clear' : `cleared the launch lock;${script}`, reportDir: null };
  } catch (err) {
    if (err instanceof LaunchError) return { items: [err.item], payload: null, text: launchText(err), reportDir: null, exitCode: 1 };
    throw err;
  }
}

/**
 * aeb ae run <bundle-dir|entry.jsx>: hands the path to run() unchanged, because run() resolves a bundle folder or an
 * entry's companions itself and gates the data chunks the entry evals as well as the entry (6.9). A refusal
 * (SCRIPT_PARSE_ERROR, LAUNCH_BUSY, LAUNCH_FAILED, LAUNCH_NO_ANSWER, LAUNCH_OTHER_AE, LAUNCH_TIMEOUT) is reported beside the bundle.
 * osascript exits 0 even when AE refused the script, so the AppleEvent's own result decides: DoScriptFile returns 0
 * after a script that ran (measured 2026-10-28 on 26.5x89, the Phase 0 bundle) and 1 when AE refused it (a
 * second-script or parse-error modal on screen, measured during the probe suite). Anything but 0 (or a runtime status
 * line, should a host ever pass the script's result through) is SCRIPT_NOT_RUN; a status line that says STOPPED is
 * BUILD_FAILED_AT (runProblems). Whether the build itself succeeded is read from the evidence by `aeb evidence ingest`, and a launch
 * that left none answers RUN_NO_EVIDENCE (noEvidenceProblems).
 */
export async function runAeRun(ctx: CommandContext): Promise<CommandResult> {
  const target = resolvePath(ctx, ctx.positionals[0] as string);
  if (!existsSync(target)) throw new CliError(CLI_CODES.inputUnreadable, `${target} does not exist`);
  const isDir = statSync(target).isDirectory();
  if (!isDir && !target.toLowerCase().endsWith('.jsx')) throw new CliError(CLI_CODES.usage, `${target} is neither a bundle folder nor a .jsx script`);
  const reportDir = isDir ? target : path.dirname(target);
  // on stderr, so --json stays one document: nothing else is heard until After Effects answers, however long that takes
  const onLaunch = (script: string, timeout: number): void => ctx.io.stderr(`launching ${display(script, ctx.io.cwd)}; waiting up to ${timeout} s for After Effects. If nothing happens, look for a modal in AE.\n`);
  const opts: { timeout: number; aePath?: string; clearLock?: boolean; onLaunch: typeof onLaunch } = { timeout: numberFlag(ctx, 'timeout', 3600), onLaunch };
  const aePath = str(ctx, 'ae-path');
  if (aePath !== undefined) opts.aePath = aePath;
  if (flag(ctx, 'clear-lock')) opts.clearLock = true;
  const before = evidenceStamps(reportDir);
  let result;
  try {
    result = await run(target, opts);
  } catch (err) {
    if (err instanceof LaunchError) return { items: [err.item], payload: null, text: launchText(err), reportDir, exitCode: 1 };
    throw err;
  }
  const problems = runProblems(result, ctx.spec.stage);
  const items = problems.length > 0 ? problems : noEvidenceProblems(result, before, ctx.spec.stage);
  const ok = items.length === 0;
  const update = ok ? updateOutcome(result.script, before, ctx.spec.stage) : null;
  if (update !== null) items.push(...update.items);
  const stopped = update !== null && !update.done;
  const spent = ok ? exportRunTiming(result) : null;
  const split = spent ? ` (${spent.waitMs} ms until After Effects reached the script, ${spent.runMs} ms running it)` : '';
  const lines = [`ran ${display(result.script, ctx.io.cwd)} via ${result.path}${result.app.name ? ` (${result.app.name}, ${result.app.by})` : ''}: exit ${result.exit} after ${result.ms} ms${split}`];
  if (spent) lines.push(spent.line);
  if (result.status) lines.push(oneLine(result.status));
  const next = nextStep(result.script, reportDir, ctx.io.cwd);
  if (update !== null) lines.push(update.line);
  if (!ok) lines.push(`the run did not complete: ${oneLine(items[0]?.message ?? 'see the report')}`);
  else if (!stopped && next !== null) lines.push(next);
  return {
    items,
    payload: { exit: result.exit, ms: result.ms, path: result.path, ...(spent ? { waitMs: spent.waitMs, runMs: spent.runMs } : {}) },
    text: lines.join('\n'),
    reportDir,
    ...(ok && !stopped ? {} : { exitCode: 1 }),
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
