// The After Effects launcher (ARCHITECTURE 6.10, 15 "Launchers", the "Launcher discipline" decisions row). Every
// rule here was learned during the 26.5 probe suite (probes/ae-26.5-macos/REPORT.md, "Launcher requirement" and
// "Second launcher requirement"; scripts/run.sh is the measured launcher this ports):
//   1. Parse before launch: the script, everything it includes and every file the bundle evals at run time (the
//      data chunks the manifest lists; the exporter's libs and config) pass src/ae/gate.ts (include resolution,
//      the measured parse) and then src/build/ast-gate.ts, the same gate the build runs (6.9: literal-only data
//      chunks, manifest and config, ES5 API guards outside lib/); any finding is SCRIPT_PARSE_ERROR and nothing is
//      sent to AE (a syntax error pops a modal no script can suppress). A chunk or preset the manifest lists but the
//      folder lacks is LAUNCH_FAILED (the runtime would open a file dialog that holds AE until a human answers).
//      Probes (reserved 'es3') keep the measured probe gate only.
//   2. One script at a time: a second DoScriptFile while one runs pops a modal that cannot be dismissed
//      programmatically. The launcher holds ~/.aeb/launch.lock (launcher pid and osascript pid) and also refuses
//      while any osascript DoScriptFile process is alive, including ones started by hand or by run.sh
//      (LAUNCH_BUSY). A stale lock is taken over through an atomic rename to a tombstone, so two launchers that
//      judged the same lock stale cannot both win. It never passes `with override`.
//   3. Never kill osascript to bound a run: killing it does not stop the AE script. The AppleScript call sits in
//      `with timeout of N seconds` (default 3600) and the launcher waits for osascript to exit, however long.
//      When the AppleEvent times out (error -1712) osascript exits and the launcher has only learned that no reply came:
//      the AE script may be running, or may never have started (REPORT.md section 17 records a state.jsx that never did).
//      So the lock is kept (aeStillRunning), the launch reports LAUNCH_TIMEOUT, and the next launch stays refused until
//      the script's evidence (a newer run-<nn>.aep, export-<nn>.aep, export-<nn>.json or run.json; a split export's last
//      part, which the project's own save follows) appears, 24 hours pass, or the user clears the lock (`aeb ae clear-lock`).
//      The child is spawned detached so a Ctrl-C delivered to the CLI's process group never reaches it either;
//      the lock keeps the osascript pid, so a launcher that dies early still leaves the next launch refused
//      until osascript exits. process.kill(pid, 0) is used only as a liveness probe (signal 0 sends nothing).
//   4. ASCII only: the gate rejects any byte above 0x7E.
//   5. Arguments, not interpolation: the script path (and, with aePath, the app name) reach the AppleScript
//      program as argv items of `on run argv`; nothing derived from data is ever spliced into program text.
//      The only interpolated value is the validated integer timeout.
//      Which app: --ae-path, else this machine's pin (src/ae/pin.ts, `aeb ae pin`), else the installs (chooseMacApp). A pin
//      that cannot be read, or whose app is gone, refuses (LAUNCH_FAILED) rather than falling back to another version.
//   6. Background is fine: nothing here brings AE forward.
//   7. Nobody watches a launched run: for a bundle script the launcher writes UNATTENDED_SIDECAR beside it before
//      anything starts and removes it however the launch ends. The runtime and the exporter read only whether the
//      file exists (no write preference needed), once, at their start, and then create no window at all: no progress
//      palette, no report palette, no final alert, no dialog (AE 26.5 kept every closed palette as an empty window
//      until it quit, 2026-10-30). A human's File > Scripts > Run Script File finds no sidecar and gets the palettes.
//      A SIGINT, SIGTERM or SIGHUP (SIGBREAK on Windows) takes the sidecar with it; only a SIGKILL or a crash can leave one, and then every human run
//      of that bundle shows no window until the next `aeb ae run` of it ends.
//   8. Ask before sending: a running After Effects gets one trivial AppleEvent first (`count windows`, bound by its own
//      `with timeout`, so nothing is killed). A launch into an AE that takes no events would wait out the whole --timeout
//      and leave a DoScriptFile queued in it, to run whenever it wakes. No answer is LAUNCH_NO_ANSWER: nothing was sent and
//      the lock is free. Not asked when AE is not running: a launch starts it, as it always did. The question goes to the app
//      the launch addresses, and an AppleEvent to an app that is not running starts it: with 26.5 running and 27.0 installed
//      beside it, the question started 27.0 (2026-11-07). So when another After Effects runs and the addressed one does not,
//      nothing is asked or sent (LAUNCH_OTHER_AE): the launcher never starts a second After Effects beside an open one.
// macOS is the measured path ('applescript'). The Windows branch (AfterFX.exe -r, with -s "$.evalFile(...)" as
// the documented fallback) is written to the 4 ae row but has never been run against a real After Effects:
// UNTESTED, see the notes on runWindows.
import { execFileSync, spawn as nodeSpawn, type SpawnOptions } from 'node:child_process';
import { closeSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aebHome } from '../shared/home.ts';
import type { ReportItem } from '../ir/types.ts';
import { formatProblems, gateScript, gateText, type GateProblem, type GateWarning } from './gate.ts';
import { astGate, gateKind } from '../build/ast-gate.ts';
import { readBundleManifest, stepsAfter } from './evidence.ts';
import { defaultPinFile, readPin } from './pin.ts';
import { shellArg } from '../shared/shell.ts';

export const AE_BUNDLE_ID = 'com.adobe.AfterEffects.application';
export const DEFAULT_TIMEOUT_S = 3600;
export const DEFAULT_WINDOWS_LAUNCH_WAIT_S = 300;
/** Seconds a running After Effects gets to answer `count windows` before a script is sent (rule 8). */
export const ANSWER_TIMEOUT_S = 30;
/** The longest delay setTimeout keeps: past it Node fires after 1 ms. */
const MAX_TIMER_MS = 2 ** 31 - 1;

export type RunPath = 'applescript' | 'afterfx-r' | 'afterfx-s';
export type LaunchErrorCode = 'LAUNCH_BUSY' | 'SCRIPT_PARSE_ERROR' | 'LAUNCH_FAILED' | 'LAUNCH_TIMEOUT' | 'LAUNCH_NO_ANSWER' | 'LAUNCH_OTHER_AE';

export interface RunResult {
  exit: number;
  ms: number;
  /** Epoch milliseconds at the launch `ms` counts from, so it can be set against a time the script took itself (`timing.startedAt`). */
  launchedAt: number;
  path: RunPath;
  /** Extras beyond the section 4 contract: the resolved entry, what osascript or AfterFX printed, gate warnings. */
  script: string;
  stdout: string;
  stderr: string;
  signal: string | null;
  warnings: GateWarning[];
  /** The script's own result line as osascript printed it (the runtime's status line), or null when there is none. */
  status: string | null;
  /** How the app was chosen: 'bundle-id' (Launch Services, one install), 'newest-install', 'pin' (`aeb ae pin`) or 'ae-path'. */
  app: { by: 'bundle-id' | 'newest-install' | 'pin' | 'ae-path'; name: string | null };
}

export interface ProcessRow {
  pid: number;
  command: string;
}

/** The minimum of a ChildProcess the launcher touches; tests pass an EventEmitter. */
export interface ChildLike {
  pid?: number | undefined;
  stdout?: NodeJS.ReadableStream | null;
  stderr?: NodeJS.ReadableStream | null;
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  unref?(): void;
}

export interface LaunchDeps {
  platform: NodeJS.Platform;
  spawn: (command: string, args: string[], options: SpawnOptions) => ChildLike;
  /** Every process with its full command line (ps -axww on POSIX). */
  listProcesses: () => ProcessRow[];
  isAlive: (pid: number) => boolean;
  /** Synchronous command output (tasklist on Windows). */
  exec: (command: string, args: string[]) => string;
  now: () => number;
  sleep: (ms: number) => Promise<void>;
  env: NodeJS.ProcessEnv;
  homedir: () => string;
  pid: number;
  /** macOS After Effects installs, newest first (macInstalls of /Applications). */
  installs: () => { folder: string; app: string; version: number }[];
  /** Ends this process by the signal it just caught, after the launcher has tidied up. */
  resignal: (signal: NodeJS.Signals) => void;
}

export interface RunOptions {
  /** Seconds for the AppleScript `with timeout` block (default 3600). Never enforced by killing anything. */
  timeout?: number;
  /** macOS: the .app (or its folder) to target by name; Windows: AfterFX.exe or the AE install folder. Beats the pin. */
  aePath?: string;
  /** Lock file (default ~/.aeb/launch.lock). */
  lockFile?: string;
  /** The pin a launch with no aePath addresses (default `<aeb home>/.aeb/ae-pin.json`, src/ae/pin.ts). */
  pinFile?: string;
  /** Remove a lock left by a timed-out run before launching (the user says the AE script has finished). */
  clearLock?: boolean;
  /** Reserved-word mode for the gate: 'never' (6.9 default) or 'es3' (what the probe lint ran, see gate.ts). */
  reserved?: 'never' | 'es3';
  /** Windows only: 'r' (default) or the -s "$.evalFile(...)" fallback. */
  windowsForm?: 'r' | 's';
  /** Windows only: seconds to wait for AE's main window after starting it (default 300). */
  launchWait?: number;
  /** Called once, right before the wait for After Effects starts: nothing else is heard until the run ends. */
  onLaunch?: (script: string, timeout: number) => void;
  deps?: Partial<LaunchDeps>;
}

export class LaunchError extends Error {
  code: LaunchErrorCode;
  item: ReportItem;
  details: Record<string, unknown>;
  constructor(code: LaunchErrorCode, message: string, details: Record<string, unknown> = {}, at?: string) {
    super(message);
    this.name = 'LaunchError';
    this.code = code;
    this.details = details;
    this.item = { level: 'error', code, stage: 'ae', message, data: details, ...(at === undefined ? {} : { at }) };
  }
}

// ---------------------------------------------------------------------------------------------------------------
// defaults

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0); // signal 0: existence check only, nothing is delivered
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** Parses `ps -o pid=,command=` output. */
export function parsePs(text: string): ProcessRow[] {
  const rows: ProcessRow[] = [];
  for (const line of text.split('\n')) {
    const m = /^\s*(\d+)\s+(.*)$/.exec(line);
    if (m) rows.push({ pid: Number(m[1]), command: (m[2] as string).trimEnd() });
  }
  return rows;
}

function defaultListProcesses(): ProcessRow[] {
  if (process.platform === 'win32') return [];
  const out = execFileSync('ps', ['-axww', '-o', 'pid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return parsePs(out);
}

export function defaultDeps(): LaunchDeps {
  return {
    platform: process.platform,
    spawn: (command, args, options) => nodeSpawn(command, args, options) as unknown as ChildLike,
    listProcesses: defaultListProcesses,
    isAlive: pidAlive,
    exec: (command, args) => execFileSync(command, args, { encoding: 'utf8', windowsHide: true }),
    now: () => performance.now(),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    env: process.env,
    resignal: (signal) => void process.kill(process.pid, signal),
    homedir: () => launchLockHome(),
    pid: process.pid,
    installs: () => macInstalls(),
  };
}

/**
 * The home of the machine-wide launch lock: the account's own home directory (os.userInfo), which neither AEB_HOME nor a
 * redirected HOME moves. AEB_HOME relocates the token, ledger and font index, never the AE lock: two launchers with
 * different AEB_HOME values must still see each other, or the second DoScriptFile pops AE's second-script modal (6.10).
 */
export function launchLockHome(): string {
  try {
    return os.userInfo().homedir || os.homedir();
  } catch {
    return os.homedir();
  }
}

export function defaultLockFile(home: string = launchLockHome()): string {
  return path.join(home, '.aeb', 'launch.lock');
}

/** The lock where earlier builds kept it (under AEB_HOME), read during the transition so an older launcher is seen. */
export function legacyLockFile(env: Record<string, string | undefined> = process.env): string | null {
  const old = path.join(aebHome(env), '.aeb', 'launch.lock');
  return path.resolve(old) === path.resolve(defaultLockFile()) ? null : old;
}

// ---------------------------------------------------------------------------------------------------------------
// the AppleScript program

/** AppleScript integers stop at 2^29 - 1. */
const MAX_TIMEOUT_S = 536870911;

export function validateTimeout(timeout: number | undefined): number {
  const t = timeout === undefined ? DEFAULT_TIMEOUT_S : timeout;
  if (typeof t !== 'number' || !Number.isFinite(t) || t <= 0 || t > MAX_TIMEOUT_S) {
    throw new TypeError(`timeout must be a positive number of seconds up to ${MAX_TIMEOUT_S}, got ${String(timeout)}`);
  }
  return Math.ceil(t);
}

/**
 * The AppleScript program, one line per -e. Without an app name it is the measured run.sh form wrapped in
 * `on run argv`; with one (from --ae-path, the pin or the newest of two or more installs, rule 5) the app is addressed by
 * name through `using terms from` so the DoScriptFile term still compiles (measured 2026-11-07: p56 and p57 ran this way on
 * 26.5 with 27.0 installed beside it).
 */
export function appleScriptProgram(timeout: number | undefined, withAppName: boolean): string[] {
  const t = validateTimeout(timeout);
  if (!withAppName) {
    return ['on run argv', `with timeout of ${t} seconds`, `tell application id "${AE_BUNDLE_ID}" to DoScriptFile (item 1 of argv)`, 'end timeout', 'end run'];
  }
  return [
    'on run argv',
    `using terms from application id "${AE_BUNDLE_ID}"`,
    `with timeout of ${t} seconds`,
    'tell application (item 2 of argv) to DoScriptFile (item 1 of argv)',
    'end timeout',
    'end using terms from',
    'end run',
  ];
}

/** The osascript argv: the program lines as -e items, then the script path, then the app name when given. */
export function osascriptArgs(script: string, timeout: number | undefined, appName?: string): string[] {
  if (!path.isAbsolute(script)) throw new TypeError(`script path must be absolute (osascript would read a leading '-' as an option): ${script}`);
  const args: string[] = [];
  for (const line of appleScriptProgram(timeout, appName !== undefined)) args.push('-e', line);
  args.push(script);
  if (appName !== undefined) args.push(appName);
  return args;
}

/**
 * The osascript argv of the question rule 8 asks. `count windows` goes to AE and back; `get version` does not, since
 * AppleScript answers that from the app's Info.plist, so it succeeds on an AE that takes no events at all.
 */
export function answerArgs(appName?: string): string[] {
  const target = appName === undefined ? `application id "${AE_BUNDLE_ID}"` : 'application (item 1 of argv)';
  const args: string[] = [];
  for (const line of ['on run argv', `with timeout of ${ANSWER_TIMEOUT_S} seconds`, `tell ${target} to count windows`, 'end timeout', 'end run']) args.push('-e', line);
  if (appName !== undefined) args.push(appName);
  return args;
}

/** Whether the process list holds a running After Effects: its main binary, not a helper and not the Render Engine. */
export function aeIsRunning(rows: ProcessRow[]): boolean {
  return runningAeApps(rows).length > 0;
}

/** The .app an `--ae-path` (or `aeb ae pin`) names: the path itself, or the After Effects app inside a folder. `what` names the input in an error. */
export function macAppPath(aePath: string, what = '--ae-path'): string {
  const app = aePath.replace(/\/+$/, '');
  if (app.endsWith('.app')) return app;
  let entries: string[] = [];
  try {
    entries = readdirSync(app);
  } catch {
    throw new LaunchError('LAUNCH_FAILED', `${what} ${shellArg(aePath)} is neither an .app nor a folder holding one`, { aePath });
  }
  const found = entries.filter((e) => /^Adobe After Effects.*\.app$/i.test(e) && !/Render Engine/i.test(e)).sort().reverse()[0];
  if (!found) throw new LaunchError('LAUNCH_FAILED', `no Adobe After Effects *.app inside ${shellArg(aePath)}`, { aePath });
  return path.join(app, found);
}

/** The application name for `tell application <name>`: the .app's base name, found inside a folder if needed. */
export function macAppName(aePath: string): string {
  return path.basename(macAppPath(aePath), '.app');
}

/**
 * The app this machine's pin names (rule 5), or null with no pin. A pin that cannot be read, or whose app is gone, refuses:
 * whoever pinned one version would otherwise get another without being told.
 */
export function pinnedApp(file: string): string | null {
  const pin = readPin(file);
  if (pin === null) return null;
  if (pin === 'unreadable') {
    throw new LaunchError('LAUNCH_FAILED', `the pin ${file} is there but cannot be read, so nothing was sent: remove it with aeb ae pin --clear, then pin again with aeb ae pin <app>`, { pinFile: file });
  }
  if (pin === 'unparsable') {
    throw new LaunchError('LAUNCH_FAILED', `${file} holds no pinned After Effects ({ "app": "<path>" }), so nothing was sent: pin one again with aeb ae pin <app>, or remove it with aeb ae pin --clear`, { pinFile: file });
  }
  if (!existsSync(pin.app)) {
    throw new LaunchError('LAUNCH_FAILED', `the After Effects this machine pins, ${pin.app}, is gone (${file}), so nothing was sent: pin another with aeb ae pin <app>, or remove the pin with aeb ae pin --clear`, { pinFile: file, app: pin.app });
  }
  return pin.app;
}

/** The main binary of an After Effects app, its name captured: not a helper inside it, not the Render Engine. */
const AE_MAIN = /\/(Adobe After Effects(?! Render Engine)[^/]*)\.app\/Contents\/MacOS\/After Effects(\s|$)/;

/** The After Effects apps running, one per app: the app's name (`Adobe After Effects 2026`) and its .app path as the process list shows it. */
export function runningAeApps(rows: ProcessRow[]): { name: string; app: string }[] {
  const out: { name: string; app: string }[] = [];
  for (const r of rows) {
    const m = AE_MAIN.exec(r.command);
    if (!m) continue;
    const app = r.command.slice(0, m.index + m[0].indexOf('.app/') + '.app'.length);
    if (!out.some((o) => o.app === app)) out.push({ name: m[1] as string, app });
  }
  return out;
}

/**
 * The After Effects apps in the `/Applications/Adobe After Effects <version>` folders, newest first (the version number in the folder
 * name, then the name): `{ folder, app }` with app the path of the .app (the Render Engine app is skipped).
 */
export function macInstalls(applicationsDir = '/Applications', list: (dir: string) => string[] = (d) => readdirSync(d)): { folder: string; app: string; version: number }[] {
  let names: string[] = [];
  try {
    names = list(applicationsDir);
  } catch {
    return [];
  }
  const out: { folder: string; app: string; version: number }[] = [];
  for (const n of names.filter((x) => /^Adobe After Effects /.test(x))) {
    const folder = path.join(applicationsDir, n);
    let inner: string[] = [];
    try {
      inner = list(folder);
    } catch {
      continue;
    }
    const app = inner.filter((e) => /^Adobe After Effects.*\.app$/.test(e) && !/Render Engine/i.test(e)).sort().reverse()[0];
    if (app) out.push({ folder, app: path.join(folder, app), version: Number((/(\d+(?:\.\d+)?)/.exec(n) ?? [])[1] ?? 0) });
  }
  return out.sort((a, b) => b.version - a.version || b.folder.localeCompare(a.folder));
}

/**
 * Which app the AppleScript addresses (6.10 rule 5) when nothing is pinned (run() asks pinnedApp first). --ae-path wins.
 * Otherwise the installs are listed newest first: with exactly one (or none found), the measured bundle-id form is kept,
 * since Launch Services can only pick that one; with two or more, the newest is addressed by name through the
 * `using terms from` form, so the choice does not depend on Launch Services.
 */
export function chooseMacApp(aePath: string | undefined, installs: { app: string }[]): { by: RunResult['app']['by']; name: string | null } {
  if (aePath !== undefined) return { by: 'ae-path', name: macAppName(aePath) };
  if (installs.length < 2) return { by: 'bundle-id', name: null };
  return { by: 'newest-install', name: path.basename((installs[0] as { app: string }).app, '.app') };
}

/** The result line the runtime (`aebridge <v> build <id> ...`) or the exporter (`aebridge export <v>: ...`) returns. */
export const STATUS_RE = /^aebridge (\S+ build \S+|export \S+:)/;

/** The first line of osascript's output that is a runtime or exporter status line, or null. */
export function statusLine(stdout: string): string | null {
  for (const line of stdout.split(/\r?\n/)) if (STATUS_RE.test(line.trim())) return line.trim();
  return null;
}

// ---------------------------------------------------------------------------------------------------------------
// busy detection and the lock file

export interface LockInfo {
  tool: 'aeb';
  pid: number;
  osascriptPid: number | null;
  script: string;
  startedAt: string;
  host: string;
  /** Set when the AppleEvent timed out: osascript is gone, and the AE script may be running or may never have started. */
  aeStillRunning?: boolean;
  timedOutAt?: string;
}

/** A timed-out run keeps the lock for at most this long when its evidence never appears. */
export const STILL_RUNNING_MAX_MS = 24 * 3600 * 1000;

/** osascript processes whose command line names DoScriptFile (any case, so the JXA doscriptfile form counts too). */
export function doScriptFileProcesses(rows: ProcessRow[], exclude: number[] = []): ProcessRow[] {
  return rows.filter((r) => /(^|\/)osascript(\s|$)/.test(r.command) && /doscriptfile/i.test(r.command) && !exclude.includes(r.pid));
}

export function readLock(file: string): LockInfo | 'unparsable' | null {
  let text: string;
  try {
    text = readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw e;
  }
  try {
    const v = JSON.parse(text) as Partial<LockInfo>;
    if (typeof v !== 'object' || v === null || typeof v.pid !== 'number') return 'unparsable';
    const out: LockInfo = {
      tool: 'aeb',
      pid: v.pid,
      osascriptPid: typeof v.osascriptPid === 'number' ? v.osascriptPid : null,
      script: typeof v.script === 'string' ? v.script : '',
      startedAt: typeof v.startedAt === 'string' ? v.startedAt : '',
      host: typeof v.host === 'string' ? v.host : '',
    };
    if (v.aeStillRunning === true) out.aeStillRunning = true;
    if (typeof v.timedOutAt === 'string') out.timedOutAt = v.timedOutAt;
    return out;
  } catch {
    return 'unparsable';
  }
}

export type BusyState =
  | { busy: false; staleLock: boolean }
  | { busy: true; reason: 'lock' | 'process'; pids: number[]; lock?: LockInfo; processes?: ProcessRow[] };

/** Live pids recorded in a lock (the osascript first, then the launcher). */
function livePids(lock: LockInfo, isAlive: (pid: number) => boolean): number[] {
  const out: number[] = [];
  for (const pid of [lock.osascriptPid, lock.pid]) if (typeof pid === 'number' && isAlive(pid)) out.push(pid);
  return out;
}

/** The lock alone: held (live pid, or being written), stale, or absent. */
export function lockState(lockFile: string, isAlive: (pid: number) => boolean): { held: true; pids: number[]; lock?: LockInfo } | { held: false; stale: boolean } {
  const lock = readLock(lockFile);
  if (lock === null) return { held: false, stale: false };
  if (lock === 'unparsable') {
    // a lock being written right now reads as empty for a moment: treat a fresh unparsable lock as held
    let age = Infinity;
    try {
      age = Date.now() - statSync(lockFile).mtimeMs;
    } catch {
      /* vanished meanwhile */
    }
    return age < 5000 ? { held: true, pids: [] } : { held: false, stale: true };
  }
  const pids = livePids(lock, isAlive);
  if (pids.length > 0) return { held: true, pids, lock };
  if (lock.aeStillRunning === true && !stillRunningSettled(lock)) return { held: true, pids: [], lock };
  return { held: false, stale: true };
}

/**
 * A timed-out run is over once its script's folder holds evidence newer than the timeout (run-<nn>.aep,
 * export-<nn>.aep, run.json, in EVIDENCE/ or beside the script), or STILL_RUNNING_MAX_MS has passed.
 */
export function stillRunningSettled(lock: LockInfo, now: number = Date.now()): boolean {
  const since = Date.parse(lock.timedOutAt ?? lock.startedAt);
  if (!Number.isFinite(since)) return true;
  if (now - since > STILL_RUNNING_MAX_MS) return true;
  const dir = path.dirname(lock.script);
  // part 1 of 5 means the script is still saving the rest: a split one is over only once the project's own save follows the part
  return evidenceFiles(dir).some((f) => f.mtimeMs > since && (f.whole || projectSavedAfter(dir, f.mtimeMs)));
}

/** A file a run left, as found in EVIDENCE/ or beside the script. `whole` is false on a part of a split channel. */
export interface EvidenceFile {
  file: string;
  name: string;
  whole: boolean;
  mtimeMs: number;
}

function filesBeside(scriptDir: string, keep: (name: string) => boolean | null): EvidenceFile[] {
  const out: EvidenceFile[] = [];
  for (const d of [path.join(scriptDir, 'EVIDENCE'), scriptDir]) {
    let names: string[] = [];
    try {
      names = readdirSync(d);
    } catch {
      continue;
    }
    for (const name of names) {
      const whole = keep(name);
      if (whole === null) continue;
      try {
        out.push({ file: path.join(d, name), name, whole, mtimeMs: statSync(path.join(d, name)).mtimeMs });
      } catch {
        /* vanished */
      }
    }
  }
  return out;
}

/** The files a build or an exporter reports through: run-<nn>.aep, export-<nn>.aep, their split parts, run.json, export-<nn>.json. */
export function evidenceFiles(scriptDir: string): EvidenceFile[] {
  return filesBeside(scriptDir, (n) => (/^(run|export)-\d{2,}\.aep$|^run\.json$|^export-\d{2,}\.json$/.test(n) ? true : /^(run|export)-\d{2,}\.\d+\.aep$/.test(n) ? false : null));
}

/** The empty files an unattended run that saved no evidence leaves, whose name is the reason (AEB.evidence.leaveReason). */
export function stoppedFiles(scriptDir: string): EvidenceFile[] {
  return filesBeside(scriptDir, (n) => (/^stopped-\d+-.*\.txt$/.test(n) ? true : null));
}

/** The working project sits in the bundle folder, and the channel saves it back after the last part (AEB.evidence.saveChannel). */
function projectSavedAfter(dir: string, mtimeMs: number): boolean {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return false;
  }
  return names.some((n) => {
    if (!n.endsWith('.aep') || /^(run|export)-\d{2,}(\.\d+)?\.aep$/.test(n)) return false;
    try {
      return statSync(path.join(dir, n)).mtimeMs >= mtimeMs;
    } catch {
      return false;
    }
  });
}

/** Whether a launch would be refused now. Reads the lock and the process list; changes nothing. */
export function checkBusy(lockFile: string, deps: Pick<LaunchDeps, 'listProcesses' | 'isAlive' | 'pid' | 'platform'>): BusyState {
  const ls = lockState(lockFile, deps.isAlive);
  if (ls.held) return { busy: true, reason: 'lock', pids: ls.pids, ...(ls.lock ? { lock: ls.lock } : {}) };
  if (deps.platform !== 'win32') {
    const procs = doScriptFileProcesses(deps.listProcesses(), [deps.pid]);
    if (procs.length > 0) return { busy: true, reason: 'process', pids: procs.map((p) => p.pid), processes: procs };
  }
  return { busy: false, staleLock: ls.stale };
}

function busyError(state: Extract<BusyState, { busy: true }>, lockFile: string): LaunchError {
  const what =
    state.reason === 'lock'
      ? state.lock?.aeStillRunning
        ? `${lockFile} records a run After Effects did not answer: the AppleEvent timed out at ${state.lock.timedOutAt ?? '?'}, and ${state.lock.script} may be running or may never have started; wait for its evidence, or run aeb ae clear-lock once AE sits idle with no script running`
        : `another aeb launch holds ${lockFile}${state.pids.length ? ` (live pid ${state.pids.join(', ')})` : ' (being written)'}`
      : `an osascript DoScriptFile process is still running (pid ${state.pids.join(', ')})`;
  return new LaunchError(
    'LAUNCH_BUSY',
    `${what}. After Effects runs one script at a time and a second DoScriptFile pops a modal nothing can dismiss; wait for it to finish (never kill osascript, the AE script keeps running). If AE sits idle and nothing arrives, it never took the script: look for a modal there, or quit After Effects, and osascript exits by itself.`,
    { lockFile, reason: state.reason, pids: state.pids, ...(state.lock ? { lock: state.lock } : {}), ...(state.processes ? { processes: state.processes } : {}) },
  );
}

function readText(file: string): string | null {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

/**
 * Removes a lock judged stale only if it is still the file that was judged: the lock is renamed atomically to a
 * private tombstone and its text compared with what was read. When another launcher replaced the lock in between, the
 * tombstone holds that launcher's fresh lock, which is put back (link fails rather than overwrite) and the takeover
 * is abandoned. Returns whether the stale lock is gone.
 */
export function takeOverStaleLock(lockFile: string, judgedText: string, ownerPid: number): boolean {
  const tomb = `${lockFile}.${ownerPid}.stale`;
  try {
    renameSync(lockFile, tomb);
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT'; // already gone: someone else removed it
  }
  const got = readText(tomb);
  if (got === judgedText) {
    try {
      unlinkSync(tomb);
    } catch {
      /* gone */
    }
    return true;
  }
  try {
    linkSync(tomb, lockFile); // put the other launcher's lock back; never overwrite a newer one
  } catch {
    /* a lock exists again; leave it */
  }
  try {
    unlinkSync(tomb);
  } catch {
    /* gone */
  }
  return false;
}

/** Creates the lock exclusively. Throws LAUNCH_BUSY when it is held by a live process (or a timed-out run). */
export function acquireLock(lockFile: string, info: LockInfo, isAlive: (pid: number) => boolean): void {
  mkdirSync(path.dirname(lockFile), { recursive: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(lockFile, 'wx', 0o600);
      try {
        writeSync(fd, JSON.stringify(info));
      } finally {
        closeSync(fd);
      }
      // confirm ownership: a launcher acting on an older stale verdict may have replaced the file meanwhile
      const mine = readLock(lockFile);
      if (mine !== null && mine !== 'unparsable' && mine.pid === info.pid) return;
      throw busyError({ busy: true, reason: 'lock', pids: mine !== null && mine !== 'unparsable' ? [mine.pid] : [] }, lockFile);
    } catch (e) {
      if (e instanceof LaunchError) throw e;
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const judged = readText(lockFile);
      const ls = lockState(lockFile, isAlive);
      if (ls.held) throw busyError({ busy: true, reason: 'lock', pids: ls.pids, ...(ls.lock ? { lock: ls.lock } : {}) }, lockFile);
      if (judged === null) continue; // removed meanwhile: try to create again
      if (!takeOverStaleLock(lockFile, judged, info.pid)) {
        throw busyError({ busy: true, reason: 'lock', pids: [] }, lockFile);
      }
    }
  }
  throw busyError({ busy: true, reason: 'lock', pids: [] }, lockFile);
}

/** Removes a lock regardless of its owner (the user's --clear-lock after a timed-out run). Returns what was there. */
export function clearLock(lockFile: string): LockInfo | 'unparsable' | null {
  const lock = readLock(lockFile);
  if (lock === null) return null;
  try {
    unlinkSync(lockFile);
  } catch {
    /* gone */
  }
  return lock;
}

function updateLock(lockFile: string, info: LockInfo): void {
  try {
    writeFileSync(lockFile, JSON.stringify(info), { mode: 0o600 });
  } catch {
    /* the lock was removed underneath us; the run continues */
  }
}

/** Removes the lock when this process owns it. */
export function releaseLock(lockFile: string, ownerPid: number): void {
  const lock = readLock(lockFile);
  if (lock === null || lock === 'unparsable' || lock.pid !== ownerPid) return;
  try {
    unlinkSync(lockFile);
  } catch {
    /* already gone */
  }
}

// ---------------------------------------------------------------------------------------------------------------
// entry resolution and gating

interface NodeManifest {
  name?: string;
  mode?: string;
  entry?: string;
  chunks?: { file?: string }[];
}

function readNodeManifest(dir: string): NodeManifest | null {
  const file = path.join(dir, 'manifest.json');
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8')) as NodeManifest;
  } catch {
    return null;
  }
}

const NOT_ENTRY = /^(aeb-export\.jsx|aeb-export\.config\.jsx|.*\.manifest\.jsx|.*\.data\.\d+\.jsx)$/;

/** A file name a manifest lists, accepted only as a plain relative path inside the bundle. */
function bundleRel(dir: string, f: unknown): string | null {
  if (typeof f !== 'string' || f.length === 0 || path.isAbsolute(f) || f.split(/[\\/]/).includes('..')) return null;
  return path.resolve(dir, f);
}

/**
 * The files a script in a bundle folder evaluates at run time without an #include (6.9, 6.10 rule 1): for the
 * exporter, its two libs and aeb-export.config.jsx; for an entry, the data chunks its manifest lists. A chunk, preset,
 * exporter lib or exporter config that is listed or needed but absent is LAUNCH_FAILED: the runtime would open a file
 * dialog (chunks) or the exporter its settings dialog, which holds AE and the lock until a human answers. `bundle` is
 * false for a script that is not part of a handoff folder (no manifest beside it).
 */
export function bundleCompanions(script: string): { extraFiles: string[]; bundle: boolean } {
  const dir = path.dirname(script);
  const base = path.basename(script);
  if (base === 'aeb-export.jsx') {
    const need = ['lib/aeb-stringify.jsx', 'lib/aeb-evidence.jsx', 'aeb-export.config.jsx'].map((f) => path.join(dir, f));
    const missing = need.filter((f) => !existsSync(f));
    if (missing.length) {
      throw new LaunchError('LAUNCH_FAILED', `the exporter needs ${missing.map((f) => path.relative(dir, f)).join(', ')} beside it (without the config it opens a settings dialog); run it from a complete handoff folder`, { missing });
    }
    return { extraFiles: need, bundle: true };
  }
  if (NOT_ENTRY.test(base)) return { extraFiles: [], bundle: true };
  const m = readBundleManifest(dir);
  if (!m) return { extraFiles: [], bundle: false };
  const chunks = (m.manifest.chunks ?? []).map((c) => bundleRel(dir, (c as { file?: unknown }).file));
  const presets = ((m.manifest as { presets?: { file?: unknown }[] }).presets ?? []).map((p) => bundleRel(dir, p.file));
  const bad = [...chunks, ...presets].filter((f) => f === null).length;
  if (bad) throw new LaunchError('LAUNCH_FAILED', `${path.relative(dir, m.file)} lists ${bad} file(s) that are not plain paths inside the bundle`, { manifest: m.file });
  const missing = [...chunks, ...presets].filter((f) => !existsSync(f as string)) as string[];
  if (missing.length) {
    throw new LaunchError('LAUNCH_FAILED', `the bundle lacks ${missing.map((f) => path.relative(dir, f)).join(', ')} (listed in ${path.basename(m.file)}); the runtime would stop at a file dialog. Rebuild or copy the whole handoff folder`, { missing });
  }
  return { extraFiles: chunks as string[], bundle: true };
}

/**
 * The script to launch for `aeb ae run <bundle-dir | entry.jsx>`, plus the files the bundle evals at run time
 * (gated too, 6.9; bundleCompanions). For a folder: manifest.json's entry, else its name (`<name>-update.jsx` in
 * update mode), else the only .jsx that is not the exporter, its config, the manifest or a data chunk, else
 * `<folder minus -nn>.jsx`.
 */
export function resolveEntry(entry: string): { script: string; extraFiles: string[]; bundle: boolean } {
  const abs = path.resolve(entry);
  let st;
  try {
    st = statSync(abs);
  } catch {
    throw new LaunchError('LAUNCH_FAILED', `no such script or bundle folder: ${entry}`, { entry });
  }
  if (!st.isDirectory()) return { script: abs, ...bundleCompanions(abs) };
  const manifest = readNodeManifest(abs);
  const candidates: string[] = [];
  if (typeof manifest?.entry === 'string' && /^[^/\\]+\.jsx$/.test(manifest.entry)) candidates.push(manifest.entry);
  if (manifest?.name) candidates.push(`${manifest.name}${manifest.mode === 'update' ? '-update' : ''}.jsx`, `${manifest.name}.jsx`);
  const jsx = readdirSync(abs).filter((f) => f.endsWith('.jsx') && !NOT_ENTRY.test(f));
  if (jsx.length === 1) candidates.push(jsx[0] as string);
  const base = path.basename(abs).replace(/-\d+$/, '');
  candidates.push(`${base}-update.jsx`, `${base}.jsx`);
  for (const c of candidates) {
    const p = path.join(abs, c);
    if (existsSync(p)) return { script: p, ...bundleCompanions(p) };
  }
  throw new LaunchError('LAUNCH_FAILED', `cannot tell which .jsx in ${entry} is the entry (found: ${jsx.join(', ') || 'none'}); pass the .jsx itself`, { entry, found: jsx });
}

function parseError(problems: GateProblem[]): LaunchError {
  const first = problems[0] as GateProblem;
  return new LaunchError(
    'SCRIPT_PARSE_ERROR',
    `refused before launch, nothing was sent to After Effects:\n${formatProblems(problems)}`,
    { problems },
    `${first.file}:${first.line}:${first.column}`,
  );
}

// ---------------------------------------------------------------------------------------------------------------
// the unattended sidecar (rule 7 at the top of this file)

/** Relative to the bundle folder, written with / because the runtime joins it onto an ExtendScript URI. */
export const UNATTENDED_SIDECAR = 'EVIDENCE/.unattended';

export function unattendedSidecar(script: string): string {
  return path.join(path.dirname(script), ...UNATTENDED_SIDECAR.split('/'));
}

/**
 * Writes the sidecar, creating EVIDENCE/ when the bundle lost it. A bundle folder that takes no file is LAUNCH_FAILED before
 * launch: the run could not save its evidence there either, and it would leave a report palette behind.
 */
function writeSidecar(file: string): void {
  try {
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, '');
  } catch (e) {
    throw new LaunchError('LAUNCH_FAILED', `cannot write ${file}, so the run would not know it is unattended: ${(e as Error).message}`, { file, error: String(e) });
  }
}

/** Never throws: a sidecar left behind hides every report palette of that bundle from a human, until the next launch ends. */
function removeSidecar(file: string): void {
  try {
    rmSync(file, { force: true });
  } catch {
    /* left behind */
  }
}

// ---------------------------------------------------------------------------------------------------------------
// running

function collect(stream: NodeJS.ReadableStream | null | undefined, sink: { text: string }): void {
  if (!stream) return;
  stream.on('data', (d: unknown) => {
    if (sink.text.length < 1024 * 1024) sink.text += typeof d === 'string' ? d : String(d);
  });
}

/** Spawns and waits for exit. Never kills the child, whatever happens. */
function waitChild(child: ChildLike, onSpawned: (pid: number | null) => void): Promise<{ code: number | null; signal: string | null; stdout: string; stderr: string }> {
  const out = { text: '' };
  const err = { text: '' };
  collect(child.stdout, out);
  collect(child.stderr, err);
  onSpawned(typeof child.pid === 'number' ? child.pid : null);
  return new Promise((resolve, reject) => {
    child.on('error', (...args: unknown[]) => reject(args[0] as Error));
    child.on('close', (...args: unknown[]) => resolve({ code: (args[0] as number | null) ?? null, signal: (args[1] as string | null) ?? null, stdout: out.text, stderr: err.text }));
  });
}

/** How a launch came to address its app, for a message. */
function chosenBy(app: RunResult['app'], pinFile: string): string {
  if (app.by === 'ae-path') return 'named by --ae-path';
  if (app.by === 'pin') return `pinned in ${pinFile}`;
  if (app.by === 'newest-install') return 'the newest install, with nothing pinned';
  return 'by its bundle id';
}

/**
 * Rule 8. With no After Effects running nothing is asked, since the launch starts the app it addresses. With another one
 * running and the addressed app not, nothing is asked or sent (LAUNCH_OTHER_AE): the question itself would start that app
 * beside the open one, as it started 27.0 beside a running 26.5 on 2026-11-07, and the script would follow it there. A
 * bundle-id launch (name null) reaches whichever app holds the id, the running one among them, so it is asked as before.
 * Throws LAUNCH_NO_ANSWER when the addressed After Effects does not answer. Only a timeout refuses: any other failure
 * of the question (a refused Automation permission, osascript missing) is the launch's to report, in its own words.
 */
async function requireAnswer(deps: LaunchDeps, app: RunResult['app'], pinFile: string): Promise<void> {
  const running = runningAeApps(deps.listProcesses());
  if (running.length === 0) return;
  const appName = app.name;
  if (appName !== null && !running.some((o) => o.name.toLowerCase() === appName.toLowerCase())) {
    const open = running[0] as { name: string; app: string };
    const names = running.map((o) => o.name).join(' and ');
    throw new LaunchError(
      'LAUNCH_OTHER_AE',
      `${names} ${running.length === 1 ? 'is' : 'are'} running, and this launch addresses ${appName} (${chosenBy(app, pinFile)}), which is not: sending it would start a second After Effects beside the open one, so nothing was sent and the lock is free. Quit ${running.length === 1 ? 'it' : 'them'} first, or send the script to the open one with --ae-path ${shellArg(open.app)}, or pin that one for every launch with aeb ae pin ${shellArg(open.app)}`,
      { running: running.map((o) => o.app), app: appName, by: app.by },
    );
  }
  let r;
  try {
    r = await waitChild(deps.spawn('osascript', answerArgs(appName ?? undefined), { stdio: ['ignore', 'pipe', 'pipe'] }), () => undefined);
  } catch {
    return;
  }
  if ((r.code ?? -1) !== 0 && /-1712|timed out/i.test(r.stderr)) {
    throw new LaunchError(
      'LAUNCH_NO_ANSWER',
      `After Effects is running but did not answer one trivial AppleEvent in ${ANSWER_TIMEOUT_S} s, so nothing was sent to it and the lock is free. Look at it: a modal, a render, a display that is off, or an After Effects still starting can each hold its events (a Mac left locked held them for hours, and they ran 2 s after the display came back on, 26.5 REPORT.md section 17). Then run this again`,
      { timeout: ANSWER_TIMEOUT_S, stderr: r.stderr.slice(0, 2000) },
    );
  }
}

/**
 * Runs one .jsx in After Effects and waits for it to finish. Gate first (SCRIPT_PARSE_ERROR), then the busy check
 * (LAUNCH_BUSY), then the lock, then the app (rule 5: --ae-path, the pin, whose refusal is LAUNCH_FAILED, or the installs), then a
 * question to a running AE (LAUNCH_OTHER_AE when another one runs, LAUNCH_NO_ANSWER, macOS), then osascript (macOS) or AfterFX.exe (Windows, untested). Throws LaunchError for
 * a refusal or a launcher that cannot start; a script that ran and failed comes back as a nonzero `exit`.
 */
export async function run(entry: string, opts: RunOptions = {}): Promise<RunResult> {
  const deps: LaunchDeps = { ...defaultDeps(), ...opts.deps };
  const timeout = validateTimeout(opts.timeout);
  const { script, extraFiles, bundle } = resolveEntry(entry);

  // 1. parse before launch: include resolution and the measured parse, then the build's own gate (6.9)
  const gate = gateScript(script, { extraFiles, ...(opts.reserved === undefined ? {} : { reserved: opts.reserved }) });
  if (!gate.ok) throw parseError(gate.problems);
  if (opts.reserved !== 'es3') {
    const problems: GateProblem[] = [];
    for (const file of gate.files) {
      const g = astGate(file, { kind: gateKind(file, path.dirname(script)) });
      for (const issue of g.issues) {
        // outside a bundle an ES5 API call throws a catchable error at run time rather than a modal: a warning there
        if (issue.rule === 'es5-guard' && !bundle) {
          gate.warnings.push({ file, line: issue.line ?? 0, rule: 'es3-api', message: issue.message });
          continue;
        }
        problems.push({ file, line: issue.line ?? 0, column: issue.column ?? 0, rule: 'parse', message: `${issue.rule}: ${issue.message}` });
      }
    }
    if (problems.length) throw parseError(problems);
  }

  if (deps.platform !== 'darwin' && deps.platform !== 'win32') {
    throw new LaunchError('LAUNCH_FAILED', `After Effects runs on macOS and Windows only; this is ${deps.platform}`, { platform: deps.platform });
  }

  // 2. one script at a time
  const lockFile = opts.lockFile ?? defaultLockFile(deps.homedir());
  if (opts.clearLock) {
    const old = readLock(lockFile);
    if (old !== null && old !== 'unparsable' && livePids(old, deps.isAlive).length > 0) {
      throw busyError({ busy: true, reason: 'lock', pids: livePids(old, deps.isAlive), lock: old }, lockFile);
    }
    clearLock(lockFile);
  }
  const state = checkBusy(lockFile, deps);
  if (state.busy) throw busyError(state, lockFile);
  // an older launcher may still hold the lock under AEB_HOME
  const legacy = opts.lockFile === undefined ? legacyLockFile(deps.env) : null;
  if (legacy) {
    const ls = lockState(legacy, deps.isAlive);
    if (ls.held) throw busyError({ busy: true, reason: 'lock', pids: ls.pids, ...(ls.lock ? { lock: ls.lock } : {}) }, legacy);
  }
  const info: LockInfo = { tool: 'aeb', pid: deps.pid, osascriptPid: null, script, startedAt: new Date().toISOString(), host: os.hostname() };
  acquireLock(lockFile, info, deps.isAlive);

  // Removed in the finally below however this ends, a timeout included: the runtime read it when it started. On
  // Windows, if `AfterFX.exe -r` returns at the hand-off (see runWindows), the file can go before the script reads it;
  // the run then shows the palettes a human would see, which is the safe side.
  const sidecar = bundle ? unattendedSidecar(script) : null;
  let keepLock = false;
  // a finally does not run on a signal, and Ctrl-C during the wait is the likely way out of it. osascript is left alone (rule 3).
  const interrupted = (signal: NodeJS.Signals): void => {
    if (sidecar !== null) removeSidecar(sidecar);
    deps.resignal(signal);
  };
  // closing the terminal window is SIGHUP, and Ctrl-Break on Windows is SIGBREAK
  const signals: NodeJS.Signals[] = ['SIGINT', 'SIGTERM', deps.platform === 'win32' ? 'SIGBREAK' : 'SIGHUP'];
  for (const signal of signals) process.once(signal, interrupted);
  try {
    if (sidecar !== null) writeSidecar(sidecar);
    // rule 5: --ae-path, else the pin, else the installs
    const pinFile = opts.pinFile ?? defaultPinFile(aebHome(deps.env, deps.platform));
    const pinned = opts.aePath === undefined ? pinnedApp(pinFile) : null;
    if (deps.platform === 'darwin') {
      const app: RunResult['app'] = pinned !== null ? { by: 'pin', name: macAppName(pinned) } : chooseMacApp(opts.aePath, opts.aePath === undefined ? deps.installs() : []);
      const args = osascriptArgs(script, timeout, app.name ?? undefined);
      await requireAnswer(deps, app, pinFile);
      opts.onLaunch?.(script, timeout);
      const launchedAt = Date.now();
      const t0 = deps.now();
      let child: ChildLike;
      try {
        child = deps.spawn('osascript', args, { stdio: ['ignore', 'pipe', 'pipe'], detached: true });
      } catch (e) {
        throw new LaunchError('LAUNCH_FAILED', `cannot start osascript: ${(e as Error).message}`, { error: String(e) });
      }
      let r;
      try {
        r = await waitChild(child, (pid) => updateLock(lockFile, { ...info, osascriptPid: pid }));
      } catch (e) {
        throw new LaunchError('LAUNCH_FAILED', `osascript failed to start: ${(e as Error).message}`, { error: String(e) });
      }
      const ms = Math.round(deps.now() - t0);
      if ((r.code ?? -1) !== 0 && (/-1712|timed out/i.test(r.stderr) || ms >= timeout * 1000)) {
        // the AppleEvent timed out: osascript is gone, the AE script is not (6.10 rule 3), so the lock stays
        keepLock = true;
        const timedOutAt = new Date().toISOString();
        updateLock(lockFile, { ...info, osascriptPid: null, aeStillRunning: true, timedOutAt });
        const after = stepsAfter(script, path.dirname(script));
        throw new LaunchError(
          'LAUNCH_TIMEOUT',
          `After Effects did not answer in ${ms} ms (with timeout of ${timeout} seconds): ${path.basename(script)} may be running, or may never have started, so look for a modal in AE. The lock is kept so no second script can be sent. ${after.length === 0 ? 'Wait for it to finish' : `Wait for its evidence, then ${after.join(', or on a bundle a human edited ')}`}; run aeb ae clear-lock only once AE sits idle with no script running`,
          { exit: r.code, ms, timeout, stderr: r.stderr.slice(0, 2000), lockFile, timedOutAt },
        );
      }
      return { exit: r.code ?? -1, ms, launchedAt, path: 'applescript', script, stdout: r.stdout, stderr: r.stderr, signal: r.signal, warnings: gate.warnings, status: statusLine(r.stdout), app };
    }
    try {
      return await runWindows(script, pinned !== null ? { ...opts, aePath: pinned } : opts, deps, lockFile, info, gate.warnings, timeout, pinned !== null);
    } catch (e) {
      if (e instanceof LaunchError && e.code === 'LAUNCH_TIMEOUT') keepLock = true;
      throw e;
    }
  } finally {
    for (const signal of signals) process.off(signal, interrupted);
    if (sidecar !== null) removeSidecar(sidecar);
    if (!keepLock) releaseLock(lockFile, deps.pid);
  }
}

/**
 * `aeb ae clear-lock`: frees the lock without launching anything, since a launch is the last thing an After Effects that stopped
 * answering should get. A live launcher or osascript still holds it: killing them is rule 3's mistake, and quitting After Effects
 * ends them. Returns the lock it removed, or null when there was none.
 */
export function clearLaunchLock(opts: { lockFile?: string; deps?: Partial<LaunchDeps> } = {}): LockInfo | 'unparsable' | null {
  const deps: LaunchDeps = { ...defaultDeps(), ...opts.deps };
  const lockFile = opts.lockFile ?? defaultLockFile(deps.homedir());
  const old = readLock(lockFile);
  if (old !== null && old !== 'unparsable') {
    const pids = livePids(old, deps.isAlive);
    if (pids.length > 0) throw busyError({ busy: true, reason: 'lock', pids, lock: old }, lockFile);
  }
  return clearLock(lockFile);
}

// ---------------------------------------------------------------------------------------------------------------
// Windows (UNTESTED against a real After Effects: written to the section 4 ae row, exercised only with mocked
// processes). Open questions a Windows run must settle: whether `AfterFX.exe -r` returns when the script ends or as
// soon as it has handed the file to the running instance (if the latter, `ms` measures the hand-off and the lock is
// released early), whether -r needs the main window up (the launcher waits for it), and which window title tasklist
// shows while a project loads.

/** An ExtendScript double-quoted literal, ASCII only, for the -s "$.evalFile(...)" fallback. */
export function esStringLiteral(s: string): string {
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    const ch = s.charAt(i);
    if (c === 0x2028 || c === 0x2029) throw new LaunchError('LAUNCH_FAILED', 'a path holding U+2028 or U+2029 cannot be passed to ExtendScript', { path: s });
    if (ch === '"' || ch === '\\') out += `\\${ch}`;
    else if (c < 0x20 || c > 0x7e) out += `\\u${c.toString(16).padStart(4, '0')}`;
    else out += ch;
  }
  return `${out}"`;
}

/** Install folders under %ProgramFiles%\Adobe, newest first by the number in the folder name. */
export function findAfterFx(env: NodeJS.ProcessEnv, aePath: string | undefined, fsx: { exists: (p: string) => boolean; list: (dir: string) => string[] }): string | null {
  const w = path.win32;
  if (aePath !== undefined) {
    if (/afterfx\.exe$/i.test(aePath)) return fsx.exists(aePath) ? aePath : null;
    const inSupport = w.join(aePath, 'Support Files', 'AfterFX.exe');
    if (fsx.exists(inSupport)) return inSupport;
    const direct = w.join(aePath, 'AfterFX.exe');
    return fsx.exists(direct) ? direct : null;
  }
  const roots = [env['ProgramFiles'], env['ProgramW6432'], 'C:\\Program Files'].filter((r): r is string => typeof r === 'string' && r.length > 0);
  for (const root of [...new Set(roots)]) {
    const adobe = w.join(root, 'Adobe');
    let names: string[];
    try {
      names = fsx.list(adobe);
    } catch {
      continue;
    }
    const ranked = names
      .filter((n) => /^Adobe After Effects/i.test(n))
      .map((n) => ({ n, v: Number((/(\d+(?:\.\d+)?)/.exec(n) ?? [])[1] ?? 0) }))
      .sort((a, b) => b.v - a.v || b.n.localeCompare(a.n));
    for (const { n } of ranked) {
      const exe = w.join(adobe, n, 'Support Files', 'AfterFX.exe');
      if (fsx.exists(exe)) return exe;
    }
  }
  return null;
}

/** tasklist CSV rows for AfterFX.exe: pid and window title ('N/A' while no main window exists). */
export function parseTasklist(csv: string): { pid: number; title: string }[] {
  const rows: { pid: number; title: string }[] = [];
  for (const line of csv.split(/\r?\n/)) {
    if (!/^"afterfx\.exe"/i.test(line)) continue;
    const cells = [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => (m[1] as string).replace(/""/g, '"'));
    rows.push({ pid: Number(cells[1]), title: cells.length >= 9 ? (cells[cells.length - 1] as string) : '' });
  }
  return rows;
}

async function runWindows(script: string, opts: RunOptions, deps: LaunchDeps, lockFile: string, info: LockInfo, warnings: GateWarning[], timeout: number, byPin = false): Promise<RunResult> {
  const exe = findAfterFx(deps.env, opts.aePath, {
    exists: (p) => existsSync(p),
    list: (d) => readdirSync(d),
  });
  if (exe === null) {
    throw new LaunchError('LAUNCH_FAILED', `AfterFX.exe not found under %ProgramFiles%\\Adobe\\Adobe After Effects *\\Support Files${opts.aePath ? ` or at ${opts.aePath}` : ''}; pass --ae-path`, { aePath: opts.aePath ?? null });
  }
  const tasks = (): { pid: number; title: string }[] => {
    try {
      return parseTasklist(deps.exec('tasklist', ['/V', '/FI', 'IMAGENAME eq AfterFX.exe', '/FO', 'CSV', '/NH']));
    } catch {
      return [];
    }
  };
  if (tasks().length === 0) {
    // start AE and wait for its main window; the starter process is detached and never touched again
    const starter = deps.spawn(exe, [], { stdio: 'ignore', detached: true, windowsHide: false });
    starter.unref?.();
    const waitMs = (opts.launchWait ?? DEFAULT_WINDOWS_LAUNCH_WAIT_S) * 1000;
    const t0 = deps.now();
    let up = false;
    while (deps.now() - t0 < waitMs) {
      if (tasks().some((t) => t.title !== '' && t.title !== 'N/A')) {
        up = true;
        break;
      }
      await deps.sleep(2000);
    }
    if (!up) throw new LaunchError('LAUNCH_FAILED', `After Effects did not show its main window within ${Math.round(waitMs / 1000)} s`, { exe });
  }
  const form = opts.windowsForm ?? 'r';
  let args: string[];
  let runPath: RunPath;
  if (form === 's') {
    const code = `$.evalFile(${esStringLiteral(script)})`;
    const g = gateText('<-s argument>', Buffer.from(code, 'latin1'));
    if (g.problems.length > 0) throw parseError(g.problems);
    args = ['-s', code];
    runPath = 'afterfx-s';
  } else {
    args = ['-r', script];
    runPath = 'afterfx-r';
  }
  opts.onLaunch?.(script, timeout);
  const launchedAt = Date.now();
  const t0 = deps.now();
  let child: ChildLike;
  try {
    // detached, as osascript is on a Mac: Node's children sit in a job that Windows closes with Node, so an attached AfterFX.exe died with
    // the command that reported its timeout, which is the kill rule 3 forbids (windows-latest on CI, with a real child)
    child = deps.spawn(exe, args, { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true, detached: true });
  } catch (e) {
    throw new LaunchError('LAUNCH_FAILED', `cannot start ${exe}: ${(e as Error).message}`, { exe });
  }
  // AfterFX.exe has no `with timeout`, so the bound is here: the child is left alone, like osascript on a Mac, and the lock stays.
  // A timer past 2^31 - 1 ms fires at once, and validateTimeout's limit is AppleScript's, which is far above it
  let timer: NodeJS.Timeout | undefined;
  const bound = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), Math.min(timeout * 1000, MAX_TIMER_MS));
  });
  let pid: number | null = null;
  let r;
  try {
    r = await Promise.race([
      waitChild(child, (p) => {
        pid = p;
        updateLock(lockFile, { ...info, osascriptPid: p });
      }),
      bound,
    ]);
  } catch (e) {
    throw new LaunchError('LAUNCH_FAILED', `${exe} failed to start: ${(e as Error).message}`, { exe });
  } finally {
    clearTimeout(timer);
  }
  if (r === null) {
    const timedOutAt = new Date().toISOString();
    updateLock(lockFile, { ...info, osascriptPid: pid, aeStillRunning: true, timedOutAt });
    // left alone is not waited for: a referenced child and its open pipes would keep this process alive until AE quits, and the
    // command that reported the timeout would never return
    child.unref?.();
    (child.stdout as { destroy?: () => void } | null | undefined)?.destroy?.();
    (child.stderr as { destroy?: () => void } | null | undefined)?.destroy?.();
    const live = pid === null ? '' : ` AfterFX.exe is still pid ${pid}, so aeb ae clear-lock answers LAUNCH_BUSY until it exits.`;
    throw new LaunchError('LAUNCH_TIMEOUT', `AfterFX.exe did not return in ${timeout} seconds: ${path.basename(script)} may be running, or may never have started, so look for a modal in AE. The lock is kept so no second script can be sent; run aeb ae clear-lock only once AE sits idle with no script running.${live}`, { timeout, lockFile, timedOutAt, ...(pid === null ? {} : { pid }) });
  }
  return {
    exit: r.code ?? -1,
    ms: Math.round(deps.now() - t0),
    launchedAt,
    path: runPath,
    script,
    stdout: r.stdout,
    stderr: r.stderr,
    signal: r.signal,
    warnings,
    status: statusLine(r.stdout),
    app: { by: byPin ? 'pin' : opts.aePath !== undefined ? 'ae-path' : 'newest-install', name: exe },
  };
}
