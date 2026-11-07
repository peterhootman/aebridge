// The launcher is tested with a mocked spawn: no test here starts After Effects or sends it an AppleEvent. The one
// real osascript call (macOS only) runs the launcher's program shape with the AE tell line swapped for
// `return item 1 of argv`, so it proves the argv path and the `with timeout` wrapper without addressing AE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { execFileSync, type SpawnOptions } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { shellArg } from '../shared/shell.ts';
import { defaultPinFile, writePin } from './pin.ts';
import {
  acquireLock,
  aeIsRunning,
  answerArgs,
  ANSWER_TIMEOUT_S,
  appleScriptProgram,
  checkBusy,
  chooseMacApp,
  clearLaunchLock,
  defaultLockFile,
  macInstalls,
  statusLine,
  takeOverStaleLock,
  unattendedSidecar,
  doScriptFileProcesses,
  esStringLiteral,
  findAfterFx,
  LaunchError,
  macAppName,
  macAppPath,
  pinnedApp,
  runningAeApps,
  osascriptArgs,
  parsePs,
  parseTasklist,
  readLock,
  resolveEntry,
  run,
  stillRunningSettled,
  validateTimeout,
  type ChildLike,
  type LaunchDeps,
  type ProcessRow,
} from './launch.ts';

function tmp(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'aeb-launch-'));
}

interface SpawnCall {
  command: string;
  args: string[];
  options: SpawnOptions;
  child: FakeChild;
}

class FakeChild extends EventEmitter {
  pid: number;
  stdout = new PassThrough();
  stderr = new PassThrough();
  kills: unknown[] = [];
  constructor(pid: number) {
    super();
    this.pid = pid;
  }
  kill(...args: unknown[]): boolean {
    this.kills.push(args);
    return true;
  }
  finish(code: number, out = ''): void {
    if (out) this.stdout.write(out);
    this.stdout.end();
    this.stderr.end();
    setImmediate(() => this.emit('close', code, null));
  }
}

function mockDeps(over: Partial<LaunchDeps> & { onSpawn?: (call: SpawnCall) => void } = {}): { deps: Partial<LaunchDeps>; calls: SpawnCall[] } {
  const calls: SpawnCall[] = [];
  let nextPid = 7000;
  const { onSpawn, ...rest } = over;
  const deps: Partial<LaunchDeps> = {
    platform: 'darwin',
    listProcesses: () => [],
    isAlive: () => false,
    spawn: (command, args, options) => {
      const child = new FakeChild(nextPid++);
      const call = { command, args, options, child };
      calls.push(call);
      if (onSpawn) onSpawn(call);
      else child.finish(0);
      return child as unknown as ChildLike;
    },
    pid: 4242,
    installs: () => [],
    // an aeb home of its own, so a pin this machine holds (aeb ae pin) never reaches a test's launch
    env: { ...process.env, AEB_HOME: tmp() },
    ...rest,
  };
  return { deps, calls };
}

function script(dir: string, name: string, text: string): string {
  const p = path.join(dir, name);
  writeFileSync(p, text);
  return p;
}

const AE_ROW = { pid: 99132, command: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app/Contents/MacOS/After Effects' };
const isQuestion = (call: SpawnCall): boolean => call.args.some((a) => a.includes('count windows'));

test('rule 8: a running AE that does not answer gets no script, and the lock is free', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'ae.lock');
  const entry = script(dir, 'a.jsx', 'var a = 1;\n');
  const launches: string[] = [];
  const { deps, calls } = mockDeps({
    listProcesses: () => [AE_ROW],
    onSpawn: (call) => { call.child.stderr.write('execution error: After Effects got an error: AppleEvent timed out. (-1712)'); call.child.finish(1); },
  });
  await assert.rejects(run(entry, { deps, lockFile, onLaunch: (s) => launches.push(s) }), (e: unknown) => {
    assert.ok(e instanceof LaunchError);
    assert.equal(e.code, 'LAUNCH_NO_ANSWER');
    assert.match(e.message, /nothing was sent/);
    assert.match(e.message, /display/);
    return true;
  });
  assert.equal(calls.length, 1, 'the question, and no DoScriptFile');
  assert.ok(isQuestion(calls[0] as SpawnCall));
  assert.equal(calls[0]?.child.kills.length, 0, 'nothing is killed');
  assert.deepEqual(launches, [], 'the wait is never announced');
  assert.equal(existsSync(lockFile), false, 'a refusal keeps no lock, unlike a timeout');
});

test('rule 8: an AE that answers gets the script, and the question comes first', async () => {
  const dir = tmp();
  const { deps, calls } = mockDeps({ listProcesses: () => [AE_ROW] });
  const r = await run(script(dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile: path.join(dir, 'ae.lock') });
  assert.equal(r.exit, 0);
  assert.deepEqual(calls.map(isQuestion), [true, false]);
  assert.ok(calls[1]?.args.some((a) => a.includes('DoScriptFile')));
});

test('rule 8: an AE that is not running is not asked, since the launch starts it', async () => {
  const dir = tmp();
  const { deps, calls } = mockDeps({ listProcesses: () => [{ pid: 5, command: '/Applications/Adobe After Effects 2026/Adobe After Effects Render Engine 2026.app/Contents/MacOS/x' }] });
  await run(script(dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile: path.join(dir, 'ae.lock') });
  assert.deepEqual(calls.map(isQuestion), [false]);
});

test('rule 8: a question that fails for another reason leaves the failure to the launch', async () => {
  const dir = tmp();
  const { deps, calls } = mockDeps({
    listProcesses: () => [AE_ROW],
    onSpawn: (call) => { if (isQuestion(call)) { call.child.stderr.write('Not authorized to send Apple events to After Effects. (-1743)'); call.child.finish(1); } else call.child.finish(1); },
  });
  const r = await run(script(dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile: path.join(dir, 'ae.lock') });
  assert.equal(r.exit, 1);
  assert.equal(calls.length, 2);
});

test('rule 8: the question goes to the app the launch would address, and a helper does not count as AE', () => {
  assert.ok(answerArgs().some((a) => a.includes('application id "com.adobe.AfterEffects.application" to count windows')));
  const named = answerArgs('Adobe After Effects 2026');
  assert.ok(named.some((a) => a.includes('tell application (item 1 of argv) to count windows')));
  assert.equal(named.at(-1), 'Adobe After Effects 2026');
  assert.ok(named.includes(`with timeout of ${ANSWER_TIMEOUT_S} seconds`));
  assert.equal(aeIsRunning([AE_ROW]), true);
  assert.equal(aeIsRunning([{ pid: 1, command: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app/Contents/Frameworks/x.app/Contents/MacOS/x' }]), false);
  assert.equal(aeIsRunning([{ pid: 1, command: 'vim /Users/me/Adobe After Effects notes.txt' }]), false);
});

// Two installs under one bundle id, as Creative Cloud left this Mac on 2026-11-07: 27.0 beside the measured 26.5.
function twoInstalls(): { dir: string; installs: { folder: string; app: string; version: number }[]; app26: string; app27: string } {
  const dir = tmp();
  for (const y of ['2026', '2027']) mkdirSync(path.join(dir, `Adobe After Effects ${y}`, `Adobe After Effects ${y}.app`), { recursive: true });
  const app = (y: string): string => path.join(dir, `Adobe After Effects ${y}`, `Adobe After Effects ${y}.app`);
  return { dir, installs: macInstalls(dir), app26: app('2026'), app27: app('2027') };
}
const mainRow = (app: string): ProcessRow => ({ pid: 99133, command: `${app}/Contents/MacOS/After Effects` });
// these build a macOS process row from a temporary path, which on Windows holds backslashes no ps line has
const MAC_ROWS = { skip: process.platform === 'win32' ? 'a process row is a macOS path' : false };

test('rule 8: with 26.5 running and 27.0 the newest install, nothing is asked or sent, since the question would start 27.0 beside it (2026-11-07)', MAC_ROWS, async () => {
  const t = twoInstalls();
  const lockFile = path.join(t.dir, 'ae.lock');
  const launches: string[] = [];
  const { deps, calls } = mockDeps({ installs: () => t.installs, listProcesses: () => [mainRow(t.app26)] });
  await assert.rejects(run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile, onLaunch: (s) => launches.push(s) }), (e: unknown) => {
    assert.ok(e instanceof LaunchError);
    assert.equal(e.code, 'LAUNCH_OTHER_AE');
    assert.match(e.message, /^Adobe After Effects 2026 is running, and this launch addresses Adobe After Effects 2027 \(the newest install, with nothing pinned\), which is not/);
    assert.match(e.message, /would start a second After Effects beside the open one, so nothing was sent and the lock is free/);
    assert.ok(e.message.includes(`--ae-path ${shellArg(t.app26)}`), 'the way out names the open app, quoted for the shell');
    assert.ok(e.message.includes(`aeb ae pin ${shellArg(t.app26)}`));
    assert.deepEqual(e.details, { running: [t.app26], app: 'Adobe After Effects 2027', by: 'newest-install' });
    return true;
  });
  assert.equal(calls.length, 0, 'no question and no DoScriptFile: an AppleEvent to 27.0 is what started it');
  assert.deepEqual(launches, []);
  assert.equal(existsSync(lockFile), false, 'the lock is free');
});

test('rule 8: the addressed app is the one running: it is asked, then sent the script, both by its name, in whatever case --ae-path spells it', MAC_ROWS, async () => {
  const t = twoInstalls();
  const { deps, calls } = mockDeps({ installs: () => t.installs, listProcesses: () => [mainRow(t.app27)] });
  const lockFile = path.join(t.dir, 'ae.lock');
  const r = await run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile });
  assert.deepEqual(r.app, { by: 'newest-install', name: 'Adobe After Effects 2027' });
  assert.deepEqual(calls.map(isQuestion), [true, false]);
  assert.equal(calls[0]?.args.at(-1), 'Adobe After Effects 2027');
  assert.equal(calls[1]?.args.at(-1), 'Adobe After Effects 2027');
  // the Mac's volumes ignore case, and so does an AppleScript app name: a lower-case --ae-path still names the open 27.0
  const lower = await run(script(t.dir, 'b.jsx', 'var b = 1;\n'), { deps, lockFile, aePath: path.join(path.dirname(t.app27), 'adobe after effects 2027.app') });
  assert.deepEqual(lower.app, { by: 'ae-path', name: 'adobe after effects 2027' });
  assert.deepEqual(calls.slice(2).map(isQuestion), [true, false]);
});

test('rule 8: a bundle-id launch (one install) still asks whichever After Effects runs, since the id reaches the running one', async () => {
  const dir = tmp();
  const { deps, calls } = mockDeps({ installs: () => [], listProcesses: () => [AE_ROW] });
  const r = await run(script(dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile: path.join(dir, 'ae.lock') });
  assert.deepEqual(r.app, { by: 'bundle-id', name: null });
  assert.deepEqual(calls.map(isQuestion), [true, false]);
});

test('rule 5, which app: the pin beats the newest install, --ae-path beats the pin, and the run says which', async () => {
  const t = twoInstalls();
  const pinFile = path.join(t.dir, 'pin.json');
  writePin(pinFile, t.app26);
  const lockFile = path.join(t.dir, 'ae.lock');
  const { deps, calls } = mockDeps({ installs: () => t.installs });
  const r = await run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile, pinFile });
  assert.deepEqual(r.app, { by: 'pin', name: 'Adobe After Effects 2026' });
  assert.ok(calls.at(-1)?.args.some((a) => a.includes('DoScriptFile')));
  assert.equal(calls.at(-1)?.args.at(-1), 'Adobe After Effects 2026', 'the script goes to 26.5 by name');
  const named = await run(script(t.dir, 'b.jsx', 'var b = 1;\n'), { deps, lockFile, pinFile, aePath: t.app27 });
  assert.deepEqual(named.app, { by: 'ae-path', name: 'Adobe After Effects 2027' });
});

test('rule 5, which app: the pin lives in the aeb home, so AEB_HOME moves it and a launch with another home does not see it', async () => {
  const t = twoInstalls();
  const home = tmp();
  writePin(defaultPinFile(home), t.app26);
  const lockFile = path.join(t.dir, 'ae.lock');
  const pinned = mockDeps({ installs: () => t.installs, env: { ...process.env, AEB_HOME: home } });
  assert.deepEqual((await run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps: pinned.deps, lockFile })).app, { by: 'pin', name: 'Adobe After Effects 2026' });
  const elsewhere = mockDeps({ installs: () => t.installs });
  assert.deepEqual((await run(script(t.dir, 'b.jsx', 'var b = 1;\n'), { deps: elsewhere.deps, lockFile })).app, { by: 'newest-install', name: 'Adobe After Effects 2027' });
  assert.equal(defaultPinFile(home), path.join(home, '.aeb', 'ae-pin.json'));
});

test('rule 8 with a pin: 27.0 open and 26.5 pinned is refused the same way, and the message names the pin', MAC_ROWS, async () => {
  const t = twoInstalls();
  const pinFile = path.join(t.dir, 'pin.json');
  writePin(pinFile, t.app26);
  const { deps, calls } = mockDeps({ installs: () => t.installs, listProcesses: () => [mainRow(t.app27)] });
  await assert.rejects(run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile: path.join(t.dir, 'ae.lock'), pinFile }), (e: unknown) => {
    assert.ok(e instanceof LaunchError);
    assert.equal(e.code, 'LAUNCH_OTHER_AE');
    assert.ok(e.message.includes(`addresses Adobe After Effects 2026 (pinned in ${pinFile}), which is not`));
    return true;
  });
  assert.equal(calls.length, 0);
});

test('rule 5, which app: a pin whose app is gone, or a pin file that holds no app, refuses before anything is asked or sent, and --ae-path never reads it', async () => {
  const t = twoInstalls();
  const pinFile = path.join(t.dir, 'pin.json');
  const lockFile = path.join(t.dir, 'ae.lock');
  const { deps, calls } = mockDeps({ installs: () => t.installs, listProcesses: () => [mainRow(t.app26)] });
  writePin(pinFile, path.join(t.dir, 'Adobe After Effects 2025', 'Adobe After Effects 2025.app'));
  await assert.rejects(run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile, pinFile }), (e: unknown) => {
    assert.ok(e instanceof LaunchError);
    assert.equal(e.code, 'LAUNCH_FAILED');
    assert.match(e.message, /is gone .*nothing was sent: pin another with aeb ae pin <app>, or remove the pin with aeb ae pin --clear$/);
    return true;
  });
  rmSync(pinFile);
  mkdirSync(pinFile);
  await assert.rejects(run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile, pinFile }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED' && /is there but cannot be read.*aeb ae pin --clear/.test(e.message));
  rmSync(pinFile, { recursive: true });
  for (const text of ['{"app": 3}', 'not json', '[]', '{"app": ""}']) {
    writeFileSync(pinFile, text);
    await assert.rejects(run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile, pinFile }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED' && /holds no pinned After Effects/.test(e.message));
  }
  assert.equal(calls.length, 0, 'nothing asked, nothing sent');
  assert.equal(existsSync(lockFile), false);
  assert.throws(() => pinnedApp(pinFile), /holds no pinned After Effects/);
  const r = await run(script(t.dir, 'a.jsx', 'var a = 1;\n'), { deps, lockFile, pinFile, aePath: t.app26 });
  assert.equal(r.app.by, 'ae-path');
});

test('runningAeApps names each running After Effects by its app, once, and skips its helpers and the Render Engine', () => {
  const rows: ProcessRow[] = [
    { pid: 1, command: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app/Contents/MacOS/After Effects' },
    { pid: 2, command: '/Applications/Adobe After Effects 2027/Adobe After Effects 2027.app/Contents/MacOS/After Effects -psn_0_1' },
    { pid: 3, command: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app/Contents/MacOS/dynamiclinkmanager' },
    { pid: 4, command: '/Applications/Adobe After Effects 2026/Adobe After Effects Render Engine 2026.app/Contents/MacOS/After Effects' },
    { pid: 5, command: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app/Contents/MacOS/After Effects' },
  ];
  assert.deepEqual(runningAeApps(rows), [
    { name: 'Adobe After Effects 2026', app: '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app' },
    { name: 'Adobe After Effects 2027', app: '/Applications/Adobe After Effects 2027/Adobe After Effects 2027.app' },
  ]);
  assert.equal(macAppPath('/x/Adobe After Effects 2026.app/'), '/x/Adobe After Effects 2026.app');
  const t = twoInstalls();
  assert.equal(macAppPath(path.dirname(t.app26)), t.app26, 'a folder resolves to the app inside it');
  assert.throws(() => macAppPath(path.join(t.dir, 'nowhere'), 'aeb ae pin'), /^LaunchError: aeb ae pin .* is neither an \.app nor a folder holding one$/);
});

test('a non-ES3 script is refused with SCRIPT_PARSE_ERROR before any process is spawned or the lock is taken', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'lock', 'ae.lock');
  const cases: [string, string][] = [
    ['const.jsx', 'var a = 1;\nconst b = 2;\n'],
    ['arrow.jsx', 'var f = (x) => x;\n'],
    ['ascii.jsx', 'var s = "caf\u00e9";\n'],
    ['sep.jsx', 'var s = "\\u2028";\n'],
    ['inc.jsx', '#include "missing.jsx"\nvar a = 1;\n'],
  ];
  for (const [name, text] of cases) {
    const { deps, calls } = mockDeps({ listProcesses: () => assert.fail('the busy check must not run before the gate') });
    await assert.rejects(run(script(dir, name, text), { deps, lockFile }), (e: unknown) => {
      assert.ok(e instanceof LaunchError);
      assert.equal(e.code, 'SCRIPT_PARSE_ERROR');
      assert.equal(e.item.code, 'SCRIPT_PARSE_ERROR');
      assert.equal(e.item.level, 'error');
      assert.equal(e.item.stage, 'ae');
      assert.match(e.message, /nothing was sent to After Effects/);
      return true;
    });
    assert.equal(calls.length, 0, name);
    assert.equal(existsSync(lockFile), false, name);
  }
});

test('a parse error inside an included file names that file and position', async () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'lib'));
  script(dir, path.join('lib', 'bad.jsx'), 'var ok = 1;\nvar o = { a: 1, };\nlet x = 2;\n');
  const entry = script(dir, 'entry.jsx', '#include "lib/bad.jsx"\nvar main = 1;\n');
  const { deps, calls } = mockDeps();
  await assert.rejects(run(entry, { deps, lockFile: path.join(dir, 'ae.lock') }), (e: unknown) => {
    assert.ok(e instanceof LaunchError);
    assert.match(e.item.at ?? '', /lib[\\/]bad\.jsx:2:/);
    return true;
  });
  assert.equal(calls.length, 0);
});

test('a live lock refuses with LAUNCH_BUSY without spawning and leaves the lock alone', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'ae.lock');
  const held = JSON.stringify({ tool: 'aeb', pid: 111, osascriptPid: 222, script: '/x/other.jsx', startedAt: '2026-10-28T00:00:00Z', host: 'h' });
  writeFileSync(lockFile, held);
  const entry = script(dir, 'ok.jsx', 'var a = 1;\n');
  const { deps, calls } = mockDeps({ isAlive: (pid) => pid === 222 });
  await assert.rejects(run(entry, { deps, lockFile }), (e: unknown) => {
    assert.ok(e instanceof LaunchError);
    assert.equal(e.code, 'LAUNCH_BUSY');
    assert.deepEqual((e.details as { pids: number[] }).pids, [222]);
    assert.match(e.message, /never kill osascript/);
    return true;
  });
  assert.equal(calls.length, 0);
  assert.equal(readFileSync(lockFile, 'utf8'), held);
});

test('a running osascript DoScriptFile (run.sh or a hand launch) refuses with LAUNCH_BUSY', async () => {
  const dir = tmp();
  const entry = script(dir, 'ok.jsx', 'var a = 1;\n');
  const rows: ProcessRow[] = [
    { pid: 10, command: '/usr/bin/osascript -e with timeout of 3600 seconds -e tell application id "com.adobe.AfterEffects.application" to DoScriptFile "/p/p01.jsx" -e end timeout' },
  ];
  const { deps, calls } = mockDeps({ listProcesses: () => rows });
  await assert.rejects(run(entry, { deps, lockFile: path.join(dir, 'ae.lock') }), (e: unknown) => {
    assert.ok(e instanceof LaunchError);
    assert.equal(e.code, 'LAUNCH_BUSY');
    assert.equal((e.details as { reason: string }).reason, 'process');
    return true;
  });
  assert.equal(calls.length, 0);
  assert.equal(existsSync(path.join(dir, 'ae.lock')), false);
});

test('the process filter matches osascript DoScriptFile lines only, JXA included, and never this process', () => {
  const rows = parsePs(
    [
      '  10 /usr/bin/osascript -e on run argv -e with timeout of 60 seconds -e tell application id "com.adobe.AfterEffects.application" to DoScriptFile (item 1 of argv) /a b.jsx',
      '  11 osascript -l JavaScript -e Application("After Effects").doscriptfile("/x.jsx")',
      '  12 /usr/bin/osascript -e tell application "Finder" to activate',
      '  13 grep DoScriptFile',
      '  14 node launch DoScriptFile osascript',
      '4242 /usr/bin/osascript -e DoScriptFile',
    ].join('\n'),
  );
  assert.deepEqual(doScriptFileProcesses(rows, [4242]).map((r) => r.pid), [10, 11]);
});

test('a stale lock is replaced; the script path travels as one argv item; nothing is killed; the lock is released', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'ae.lock');
  writeFileSync(lockFile, JSON.stringify({ tool: 'aeb', pid: 1, osascriptPid: 2, script: '/old.jsx', startedAt: '', host: '' }));
  // Windows forbids < > : " / \\ | ? * in file names; the other shell-hostile characters stay in the name there.
  const sub = path.join(dir, process.platform === 'win32' ? 'we\'ird dir $(touch pwned); `x` & %PATH%' : 'we\'ird "dir" $(touch pwned); `x`');
  mkdirSync(sub);
  const entry = script(sub, 'go.jsx', 'var a = 1;\n');
  let lockDuringRun: unknown = null;
  const { deps, calls } = mockDeps({
    onSpawn: (call) => {
      setImmediate(() => {
        lockDuringRun = readLock(lockFile);
        call.child.finish(0, 'undefined\n');
      });
    },
  });
  const before = Date.now();
  const r = await run(entry, { deps, lockFile, timeout: 120 });
  assert.equal(r.exit, 0);
  assert.ok(r.launchedAt >= before && r.launchedAt <= Date.now(), 'launchedAt is the wall clock, not the deps clock `ms` counts on');
  assert.equal(r.path, 'applescript');
  assert.equal(r.script, entry);
  assert.equal(r.stdout, 'undefined\n');
  assert.equal(calls.length, 1);
  const call = calls[0] as SpawnCall;
  assert.equal(call.command, 'osascript');
  assert.equal(call.options.detached, true);
  assert.equal(call.options.shell, undefined);
  const program = call.args.filter((_, i) => i % 2 === 1 && call.args[i - 1] === '-e');
  assert.deepEqual(program, appleScriptProgram(120, false));
  assert.equal(call.args[call.args.length - 1], entry);
  assert.ok(!program.some((l) => l.includes(entry)), 'the path is never spliced into the program');
  assert.ok(!program.some((l) => /override/.test(l)));
  assert.deepEqual(call.child.kills, []);
  assert.deepEqual(lockDuringRun && (lockDuringRun as { osascriptPid: number; pid: number }).osascriptPid, call.child.pid);
  assert.equal((lockDuringRun as { pid: number }).pid, 4242);
  assert.equal(existsSync(lockFile), false);
  assert.equal(existsSync(path.join(dir, 'pwned')), false);
});

test('a nonzero osascript exit is returned, not thrown, and the lock is still released', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'ae.lock');
  const entry = script(dir, 'ok.jsx', 'var a = 1;\n');
  const { deps } = mockDeps({ onSpawn: (call) => call.child.finish(1) });
  const r = await run(entry, { deps, lockFile });
  assert.equal(r.exit, 1);
  assert.equal(existsSync(lockFile), false);
});

test('a second run from the same process while one is in flight is refused by the lock', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'ae.lock');
  const entry = script(dir, 'ok.jsx', 'var a = 1;\n');
  let release: () => void = () => {};
  const { deps, calls } = mockDeps({
    isAlive: (pid) => pid === 4242,
    onSpawn: (call) => {
      release = () => call.child.finish(0);
    },
  });
  const first = run(entry, { deps, lockFile });
  await new Promise((r) => setImmediate(r));
  await assert.rejects(run(entry, { deps, lockFile }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_BUSY');
  release();
  assert.equal((await first).exit, 0);
  assert.equal(calls.length, 1);
});

test('the AppleScript program: measured tell form, with timeout, argv only, by-name form for --ae-path', () => {
  assert.deepEqual(appleScriptProgram(undefined, false), [
    'on run argv',
    'with timeout of 3600 seconds',
    'tell application id "com.adobe.AfterEffects.application" to DoScriptFile (item 1 of argv)',
    'end timeout',
    'end run',
  ]);
  assert.equal(appleScriptProgram(90.2, false)[1], 'with timeout of 91 seconds');
  const named = appleScriptProgram(10, true);
  assert.ok(named.includes('tell application (item 2 of argv) to DoScriptFile (item 1 of argv)'));
  assert.ok(named.includes('using terms from application id "com.adobe.AfterEffects.application"'));
  const args = osascriptArgs('/a/b.jsx', 10, 'Adobe After Effects 2026');
  assert.deepEqual(args.slice(-2), ['/a/b.jsx', 'Adobe After Effects 2026']);
  assert.throws(() => osascriptArgs('rel.jsx', 10), TypeError);
  for (const bad of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => validateTimeout(bad), TypeError);
  assert.equal(macAppName('/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app'), 'Adobe After Effects 2026');
  const dir = tmp();
  mkdirSync(path.join(dir, 'Adobe After Effects 2025.app'));
  mkdirSync(path.join(dir, 'Adobe After Effects 2026.app'));
  assert.equal(macAppName(dir), 'Adobe After Effects 2026');
});

test('the program shape compiles and receives argv verbatim under the real osascript (AE never addressed)', { skip: process.platform !== 'darwin' || !existsSync('/usr/bin/osascript') }, () => {
  const weird = '/tmp/a b/"q" \'s\' $(x) `y`; \\z.jsx';
  const lines = appleScriptProgram(30, false).map((l) => (l.startsWith('tell application') ? 'return item 1 of argv' : l));
  const args: string[] = [];
  for (const l of lines) args.push('-e', l);
  args.push(weird);
  const out = execFileSync('/usr/bin/osascript', args, { encoding: 'utf8' });
  assert.equal(out.replace(/\n$/, ''), weird);
});

test('a bundle folder resolves to its entry and its manifest chunks are gated too', async () => {
  const dir = tmp();
  const bundle = path.join(dir, 'card-03');
  mkdirSync(bundle);
  writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify({ buildId: 'b', name: 'card', chunks: [{ file: 'card.data.00.jsx', bytes: 10 }] }));
  writeFileSync(path.join(bundle, 'card.jsx'), '#include "card.manifest.jsx"\nvar go = 1;\n');
  writeFileSync(path.join(bundle, 'card.manifest.jsx'), 'var AEB_MANIFEST = { "buildId": "b" };\n');
  writeFileSync(path.join(bundle, 'aeb-export.jsx'), 'var x = 1;\n');
  writeFileSync(path.join(bundle, 'card.data.00.jsx'), 'var AEB_DATA_00 = { "a": 1 };\n');
  const r = resolveEntry(bundle);
  assert.equal(r.script, path.join(bundle, 'card.jsx'));
  assert.deepEqual(r.extraFiles, [path.join(bundle, 'card.data.00.jsx')]);
  writeFileSync(path.join(bundle, 'card.data.00.jsx'), 'var AEB_DATA_00 = { "a": 1 ;\n');
  const { deps, calls } = mockDeps();
  await assert.rejects(run(bundle, { deps, lockFile: path.join(dir, 'ae.lock') }), (e: unknown) => e instanceof LaunchError && e.code === 'SCRIPT_PARSE_ERROR' && /card\.data\.00\.jsx/.test(e.message));
  assert.equal(calls.length, 0);
  // without a manifest, the folder name picks the entry
  const bare = path.join(dir, 'hero-12');
  mkdirSync(bare);
  writeFileSync(path.join(bare, 'hero.jsx'), 'var a = 1;\n');
  writeFileSync(path.join(bare, 'other.jsx'), 'var a = 1;\n');
  assert.equal(resolveEntry(bare).script, path.join(bare, 'hero.jsx'));
  assert.throws(() => resolveEntry(path.join(dir, 'nope')), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED');
});

test('checkBusy reports a stale lock as not busy and a fresh unparsable lock as busy', () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'ae.lock');
  const base = { listProcesses: () => [], isAlive: () => false, pid: 1, platform: 'darwin' as const };
  assert.deepEqual(checkBusy(lockFile, base), { busy: false, staleLock: false });
  writeFileSync(lockFile, JSON.stringify({ pid: 5, osascriptPid: null }));
  assert.deepEqual(checkBusy(lockFile, base), { busy: false, staleLock: true });
  writeFileSync(lockFile, '');
  const s = checkBusy(lockFile, base);
  assert.equal(s.busy, true);
});

test('Windows branch (mocked, untested against a real AE): finds the newest AfterFX.exe and runs -r or the -s fallback', async () => {
  const files = new Set([
    'C:\\Program Files\\Adobe\\Adobe After Effects 2025\\Support Files\\AfterFX.exe',
    'C:\\Program Files\\Adobe\\Adobe After Effects 2026\\Support Files\\AfterFX.exe',
  ]);
  const fsx = {
    exists: (p: string) => files.has(p),
    list: (d: string) => {
      if (d === 'C:\\Program Files\\Adobe') return ['Adobe Photoshop 2026', 'Adobe After Effects 2025', 'Adobe After Effects 2026'];
      throw new Error('ENOENT');
    },
  };
  assert.equal(findAfterFx({ ProgramFiles: 'C:\\Program Files' }, undefined, fsx), 'C:\\Program Files\\Adobe\\Adobe After Effects 2026\\Support Files\\AfterFX.exe');
  assert.equal(findAfterFx({}, 'C:\\Program Files\\Adobe\\Adobe After Effects 2025', fsx), 'C:\\Program Files\\Adobe\\Adobe After Effects 2025\\Support Files\\AfterFX.exe');
  assert.equal(findAfterFx({}, 'D:\\nothing', fsx), null);
  assert.deepEqual(
    parseTasklist('"AfterFX.exe","5120","Console","1","812,000 K","Running","PC\\pete","0:01:02","Untitled Project.aep - Adobe After Effects 2026"\r\nINFO: x'),
    [{ pid: 5120, title: 'Untitled Project.aep - Adobe After Effects 2026' }],
  );
  assert.equal(esStringLiteral('C:\\a "b"\\\u00fc.jsx'), '"C:\\\\a \\"b\\"\\\\\\u00fc.jsx"');

  // the run itself, with an empty stand-in AfterFX.exe on this disk (nothing executes it: spawn is mocked)
  const dir = tmp();
  const entry = script(dir, 'w.jsx', 'var a = 1;\n');
  for (const form of ['r', 's'] as const) {
    const { deps, calls } = mockDeps({
      platform: 'win32',
      exec: () => '"AfterFX.exe","5120","Console","1","812,000 K","Running","PC\\pete","0:01:02","Untitled Project.aep - Adobe After Effects 2026"',
      env: {},
    });
    const aeDir = path.join(dir, `ae-${form}`);
    mkdirSync(path.join(aeDir, 'Support Files'), { recursive: true });
    writeFileSync(path.join(aeDir, 'Support Files', 'AfterFX.exe'), '');
    const r = await run(entry, { deps, lockFile: path.join(dir, 'ae.lock'), aePath: path.join(aeDir, 'Support Files', 'AfterFX.exe'), windowsForm: form });
    assert.equal(r.path, form === 'r' ? 'afterfx-r' : 'afterfx-s');
    const call = calls[0] as SpawnCall;
    assert.deepEqual(call.args, form === 'r' ? ['-r', entry] : ['-s', `$.evalFile(${esStringLiteral(entry)})`]);
  }
});

test('Windows: when AE is not running it is started detached and the launcher waits for a main window', async () => {
  const dir = tmp();
  const entry = script(dir, 'w.jsx', 'var a = 1;\n');
  const aeExe = path.join(dir, 'AfterFX.exe');
  writeFileSync(aeExe, '');
  let polls = 0;
  let clock = 0;
  const { deps, calls } = mockDeps({
    platform: 'win32',
    env: {},
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
    exec: () => {
      polls++;
      if (polls === 1) return 'INFO: No tasks are running which match the specified criteria.';
      if (polls < 4) return '"AfterFX.exe","5120","Console","1","1 K","Unknown","PC\\pete","0:00:01","N/A"';
      return '"AfterFX.exe","5120","Console","1","1 K","Running","PC\\pete","0:00:09","Adobe After Effects 2026"';
    },
  });
  const r = await run(entry, { deps, lockFile: path.join(dir, 'ae.lock'), aePath: aeExe });
  assert.equal(r.path, 'afterfx-r');
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0]?.args, []);
  assert.equal(calls[0]?.options.detached, true);
  assert.deepEqual(calls[1]?.args, ['-r', entry]);
  // and gives up with LAUNCH_FAILED when no window ever shows
  clock = 0;
  const never = mockDeps({ platform: 'win32', env: {}, now: () => clock, sleep: async (ms) => { clock += ms; }, exec: () => '' });
  await assert.rejects(run(entry, { deps: never.deps, lockFile: path.join(dir, 'ae.lock'), aePath: aeExe, launchWait: 10 }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED');
  assert.equal(never.calls.length, 1);
});

test('manifest.json names the entry the build wrote', () => {
  const dir = tmp();
  const bundle = path.join(dir, 'x-01');
  mkdirSync(bundle);
  writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify({ name: 'card', entry: 'card-update.jsx', chunks: [] }));
  writeFileSync(path.join(bundle, 'card.jsx'), 'var a = 1;\n');
  writeFileSync(path.join(bundle, 'card-update.jsx'), 'var a = 1;\n');
  assert.equal(resolveEntry(bundle).script, path.join(bundle, 'card-update.jsx'));
  writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify({ name: 'card', entry: '../../evil.jsx' }));
  assert.equal(resolveEntry(bundle).script, path.join(bundle, 'card.jsx'));
  assert.throws(() => validateTimeout(536870912), TypeError);
});

test('the lock is ~/.aeb/launch.lock (6.10 rule 2)', () => {
  assert.equal(defaultLockFile('/Users/x'), path.join('/Users/x', '.aeb', 'launch.lock'));
});

test('LAUNCH_TIMEOUT names the step nextStep would: the gate for an exporter, the evidence for a build, and no command for a script that owes neither', async () => {
  const said = async (dir: string, name: string): Promise<string> => {
    const lockFile = path.join(dir, `${name}.lock`);
    const entry = script(dir, name, 'var a = 1;\n');
    const timedOut = mockDeps({ onSpawn: (call) => { call.child.stderr.write('execution error: After Effects got an error: AppleEvent timed out. (-1712)'); call.child.finish(1); } });
    try {
      await run(entry, { deps: timedOut.deps, lockFile, timeout: 5 });
    } catch (e) {
      assert.ok(e instanceof LaunchError && e.code === 'LAUNCH_TIMEOUT');
      return e.message;
    }
    throw new Error('it answered');
  };
  const bundle = tmp();
  writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify({ name: 'home', entry: 'home.jsx', chunks: [] }));
  mkdirSync(path.join(bundle, 'lib'));
  writeFileSync(path.join(bundle, 'lib', 'aeb-stringify.jsx'), 'var a = 1;\n');
  writeFileSync(path.join(bundle, 'lib', 'aeb-evidence.jsx'), 'var b = 1;\n');
  writeFileSync(path.join(bundle, 'aeb-export.config.jsx'), 'var AEB_EXPORT = { "scope": "full" };\n');
  assert.ok((await said(bundle, 'aeb-export.jsx')).includes(`Wait for its evidence, then aeb motion verify ${shellArg(bundle)}, or on a bundle a human edited aeb ae ingest ${shellArg(`${bundle}/EVIDENCE`)}/export-<nn>.aep -o work/home.ae.aeir.json; run aeb ae clear-lock`));
  assert.ok((await said(bundle, 'home.jsx')).includes(`Wait for its evidence, then aeb evidence ingest ${shellArg(bundle)}; run aeb ae clear-lock`));
  const loose = await said(tmp(), 'loose.jsx');
  assert.ok(loose.includes('Wait for it to finish; run aeb ae clear-lock'), loose);
  assert.doesNotMatch(loose, /evidence ingest|motion verify/);
  const noEvidence = tmp();
  writeFileSync(path.join(noEvidence, 'manifest.json'), JSON.stringify({ name: 'home', entry: 'home.jsx', chunks: [], options: { evidenceAep: false } }));
  assert.doesNotMatch(await said(noEvidence, 'home.jsx'), /evidence ingest/, 'a build made with --no-evidence-aep owes none');
});

test('an AppleEvent timeout keeps the lock while AE still runs the script; its evidence or --clear-lock releases it', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'launch.lock');
  mkdirSync(path.join(dir, 'EVIDENCE'));
  const entry = script(dir, 'ok.jsx', 'var a = 1;\n');
  const timedOut = mockDeps({ onSpawn: (call) => { call.child.stderr.write('execution error: After Effects got an error: AppleEvent timed out. (-1712)'); call.child.finish(1); } });
  await assert.rejects(run(entry, { deps: timedOut.deps, lockFile, timeout: 5 }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_TIMEOUT');
  const kept = readLock(lockFile);
  assert.ok(kept !== null && kept !== 'unparsable' && kept.aeStillRunning === true && kept.osascriptPid === null, 'the lock is kept');
  // no live pid, yet the next launch is refused: AE is still running the first script
  const next = mockDeps();
  await assert.rejects(run(entry, { deps: next.deps, lockFile }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_BUSY' && /timed out/.test(e.message));
  assert.equal(next.calls.length, 0);
  // the script's evidence appears: the lock is stale and the next launch goes through
  await new Promise((r) => setTimeout(r, 15));
  writeFileSync(path.join(dir, 'EVIDENCE', 'run-01.aep'), 'RIFX');
  const after = mockDeps();
  assert.equal((await run(entry, { deps: after.deps, lockFile })).exit, 0);
  // and --clear-lock removes a kept lock explicitly
  await assert.rejects(run(entry, { deps: mockDeps({ onSpawn: (call) => { call.child.stderr.write('(-1712)'); call.child.finish(1); } }).deps, lockFile, timeout: 5 }));
  const cleared = mockDeps();
  assert.equal((await run(entry, { deps: cleared.deps, lockFile, clearLock: true })).exit, 0);
  assert.equal(existsSync(lockFile), false);
  // a plain nonzero exit (not a timeout) still releases the lock
  const plain = mockDeps({ onSpawn: (call) => call.child.finish(1) });
  assert.equal((await run(entry, { deps: plain.deps, lockFile })).exit, 1);
  assert.equal(existsSync(lockFile), false);
});

test('a stale lock is taken over only if it is still the judged file; a replaced lock is put back', () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'launch.lock');
  const stale = JSON.stringify({ tool: 'aeb', pid: 1, osascriptPid: null, script: '/x.jsx', startedAt: '', host: '' });
  writeFileSync(lockFile, stale);
  assert.equal(takeOverStaleLock(lockFile, stale, 50), true);
  assert.equal(existsSync(lockFile), false);
  // launcher A already replaced the stale lock with its own: B's takeover, acting on the old verdict, must fail
  const fresh = JSON.stringify({ tool: 'aeb', pid: 51, osascriptPid: null, script: '/x.jsx', startedAt: '', host: '' });
  writeFileSync(lockFile, fresh);
  assert.equal(takeOverStaleLock(lockFile, stale, 52), false);
  assert.equal(readFileSync(lockFile, 'utf8'), fresh, "A's lock is back in place");
  // acquireLock over a stale lock wins and confirms its own pid
  writeFileSync(lockFile, stale);
  acquireLock(lockFile, { tool: 'aeb', pid: 53, osascriptPid: null, script: '/y.jsx', startedAt: '', host: '' }, () => false);
  assert.equal((readLock(lockFile) as { pid: number }).pid, 53);
});

test('the build gate runs before launch: code appended to a data chunk or the manifest is refused', async () => {
  const dir = tmp();
  writeFileSync(path.join(dir, 'b.jsx'), '#include "b.manifest.jsx"\nvar AEB = 1;\n');
  writeFileSync(path.join(dir, 'b.manifest.jsx'), 'var AEB_MANIFEST = {"buildId": "X", "name": "b", "chunks": [{"file": "b.data.00.jsx", "bytes": 1}], "presets": []};\n');
  writeFileSync(path.join(dir, 'b.data.00.jsx'), 'var AEB_DATA_00 = {"a": 1};\n');
  const ok = mockDeps();
  assert.equal((await run(path.join(dir, 'b.jsx'), { deps: ok.deps, lockFile: path.join(dir, 'l1') })).exit, 0);
  for (const [file, text] of [
    ['b.data.00.jsx', 'var AEB_DATA_00 = {"a": 1};\napp.quit();\n'],
    ['b.manifest.jsx', 'var AEB_MANIFEST = {"buildId": "X", "name": "b", "chunks": [{"file": "b.data.00.jsx", "bytes": 1}], "presets": []};\napp.quit();\n'],
    ['b.data.00.jsx', 'var AEB_DATA_00 = {"a": [1, 2,]};\n'],
  ] as const) {
    const before = readFileSync(path.join(dir, file), 'utf8');
    writeFileSync(path.join(dir, file), text);
    const m = mockDeps();
    await assert.rejects(run(path.join(dir, 'b.jsx'), { deps: m.deps, lockFile: path.join(dir, 'l2') }), (e: unknown) => e instanceof LaunchError && e.code === 'SCRIPT_PARSE_ERROR', file);
    assert.equal(m.calls.length, 0);
    writeFileSync(path.join(dir, file), before);
  }
});

test('an entry .jsx gates its data chunks; a missing chunk or exporter config is LAUNCH_FAILED before launch', async () => {
  const dir = tmp();
  writeFileSync(path.join(dir, 'b.jsx'), '#include "b.manifest.jsx"\n');
  writeFileSync(path.join(dir, 'b.manifest.jsx'), 'var AEB_MANIFEST = {"buildId": "X", "name": "b", "chunks": [{"file": "b.data.00.jsx", "bytes": 1}], "presets": []};\n');
  writeFileSync(path.join(dir, 'b.data.00.jsx'), 'var AEB_DATA_00 = {"a": 1,,};\n');
  const r = resolveEntry(path.join(dir, 'b.jsx'));
  assert.deepEqual(r.extraFiles, [path.join(dir, 'b.data.00.jsx')]);
  await assert.rejects(run(path.join(dir, 'b.jsx'), { deps: mockDeps().deps, lockFile: path.join(dir, 'l') }), (e: unknown) => e instanceof LaunchError && e.code === 'SCRIPT_PARSE_ERROR');
  writeFileSync(path.join(dir, 'b.manifest.jsx'), 'var AEB_MANIFEST = {"buildId": "X", "name": "b", "chunks": [{"file": "b.data.01.jsx", "bytes": 1}], "presets": []};\n');
  assert.throws(() => resolveEntry(path.join(dir, 'b.jsx')), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED' && /b\.data\.01\.jsx/.test(e.message));
  writeFileSync(path.join(dir, 'aeb-export.jsx'), 'var x = 1;\n');
  assert.throws(() => resolveEntry(path.join(dir, 'aeb-export.jsx')), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED' && /aeb-export\.config\.jsx/.test(e.message));
});

test('status lines: the runtime and exporter results are recognized, a bare 1 is not', () => {
  assert.equal(statusLine('aebridge 0.1.0 build 01ABC done; layers 3\n'), 'aebridge 0.1.0 build 01ABC done; layers 3');
  assert.equal(statusLine('aebridge export 0.1.0: channel folders, 10 characters\n'), 'aebridge export 0.1.0: channel folders, 10 characters');
  assert.equal(statusLine('1\n'), null);
});

test('app choice: one install keeps the measured bundle-id form, two or more address the newest by name', () => {
  const dir = tmp();
  for (const [folder, app] of [['Adobe After Effects 2025', 'Adobe After Effects 2025.app'], ['Adobe After Effects 2026', 'Adobe After Effects 2026.app']] as const) {
    mkdirSync(path.join(dir, folder, app), { recursive: true });
  }
  mkdirSync(path.join(dir, 'Adobe After Effects 2026', 'Adobe After Effects Render Engine 2026.app'));
  const installs = macInstalls(dir);
  assert.deepEqual(installs.map((i) => path.basename(i.app)), ['Adobe After Effects 2026.app', 'Adobe After Effects 2025.app']);
  assert.deepEqual(chooseMacApp(undefined, installs), { by: 'newest-install', name: 'Adobe After Effects 2026' });
  assert.deepEqual(chooseMacApp(undefined, installs.slice(1)), { by: 'bundle-id', name: null });
  assert.equal(macAppName(path.join(dir, 'Adobe After Effects 2026')), 'Adobe After Effects 2026', 'the Render Engine app is never picked');
});

// ---------------------------------------------------------------------------------------------------------------
// the unattended sidecar (rule 7 at the top of launch.ts)

function bundleDir(root: string): string {
  const bundle = path.join(root, 'card-03');
  mkdirSync(path.join(bundle, 'EVIDENCE'), { recursive: true });
  writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify({ buildId: 'b', name: 'card', chunks: [{ file: 'card.data.00.jsx', bytes: 10 }] }));
  writeFileSync(path.join(bundle, 'card.jsx'), '#include "card.manifest.jsx"\nvar go = 1;\n');
  writeFileSync(path.join(bundle, 'card.manifest.jsx'), 'var AEB_MANIFEST = { "buildId": "b" };\n');
  writeFileSync(path.join(bundle, 'card.data.00.jsx'), 'var AEB_DATA_00 = { "a": 1 };\n');
  return bundle;
}

test('the sidecar exists while the script runs and is gone afterwards, for a bundle and for the exporter', async () => {
  const dir = tmp();
  const bundle = bundleDir(dir);
  const sidecar = path.join(bundle, 'EVIDENCE', '.unattended');
  assert.equal(unattendedSidecar(path.join(bundle, 'card.jsx')), sidecar);
  const seen: boolean[] = [];
  const { deps, calls } = mockDeps({ onSpawn: (call) => { seen.push(existsSync(sidecar)); call.child.finish(0); } });
  assert.equal((await run(bundle, { deps, lockFile: path.join(dir, 'ae.lock') })).exit, 0);
  assert.deepEqual(seen, [true], 'written before osascript starts');
  assert.equal(calls.length, 1);
  assert.equal(existsSync(sidecar), false, 'removed after');

  mkdirSync(path.join(bundle, 'lib'));
  writeFileSync(path.join(bundle, 'lib', 'aeb-stringify.jsx'), 'var a = 1;\n');
  writeFileSync(path.join(bundle, 'lib', 'aeb-evidence.jsx'), 'var b = 1;\n');
  writeFileSync(path.join(bundle, 'aeb-export.config.jsx'), 'var AEB_EXPORT = { "scope": "full" };\n');
  writeFileSync(path.join(bundle, 'aeb-export.jsx'), 'var x = 1;\n');
  seen.length = 0;
  await run(path.join(bundle, 'aeb-export.jsx'), { deps, lockFile: path.join(dir, 'ae.lock') });
  assert.deepEqual(seen, [true]);
  assert.equal(existsSync(sidecar), false);
});

test('a sidecar a crashed launcher left behind is replaced and removed', async () => {
  const dir = tmp();
  const bundle = bundleDir(dir);
  const sidecar = path.join(bundle, 'EVIDENCE', '.unattended');
  writeFileSync(sidecar, 'left behind');
  const { deps } = mockDeps();
  await run(bundle, { deps, lockFile: path.join(dir, 'ae.lock') });
  assert.equal(existsSync(sidecar), false);
});

test('the sidecar is removed after every way a launch can fail', async () => {
  const dir = tmp();
  const bundle = bundleDir(dir);
  const sidecar = path.join(bundle, 'EVIDENCE', '.unattended');
  const lockFile = path.join(dir, 'ae.lock');
  // a nonzero exit comes back as a result
  const nonzero = mockDeps({ onSpawn: (call) => call.child.finish(1) });
  assert.equal((await run(bundle, { deps: nonzero.deps, lockFile })).exit, 1);
  assert.equal(existsSync(sidecar), false);
  // spawn itself throws
  await assert.rejects(
    run(bundle, { deps: { ...mockDeps().deps, spawn: () => { assert.equal(existsSync(sidecar), true); throw new Error('no osascript'); } }, lockFile }),
    (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED',
  );
  assert.equal(existsSync(sidecar), false);
  assert.equal(existsSync(lockFile), false);
  // the child reports an error instead of closing
  const broken = mockDeps({ onSpawn: (call) => { setImmediate(() => call.child.emit('error', new Error('ENOENT'))); } });
  await assert.rejects(run(bundle, { deps: broken.deps, lockFile }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED');
  assert.equal(existsSync(sidecar), false);
  // the AppleEvent times out: the lock stays while AE works, the sidecar goes (the runtime read it when it started)
  const timedOut = mockDeps({ onSpawn: (call) => { call.child.stderr.write('(-1712)'); call.child.finish(1); } });
  await assert.rejects(run(bundle, { deps: timedOut.deps, lockFile, timeout: 5 }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_TIMEOUT');
  assert.equal(existsSync(lockFile), true);
  assert.equal(existsSync(sidecar), false);
});

test('a refused launch writes no sidecar, and a loose script never gets one', async () => {
  const dir = tmp();
  const bundle = bundleDir(dir);
  const sidecar = path.join(bundle, 'EVIDENCE', '.unattended');
  const lockFile = path.join(dir, 'ae.lock');
  writeFileSync(lockFile, JSON.stringify({ tool: 'aeb', pid: 1234, osascriptPid: null, script: 'x', startedAt: new Date().toISOString(), host: 'h' }));
  const busy = mockDeps({ isAlive: () => true });
  let seen = false;
  await assert.rejects(run(bundle, { deps: { ...busy.deps, spawn: () => { seen = existsSync(sidecar); throw new Error('never'); } }, lockFile }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_BUSY');
  assert.equal(seen, false);
  assert.equal(existsSync(sidecar), false);

  const loose = tmp();
  const entry = script(loose, 'probe.jsx', 'var a = 1;\n');
  const { deps } = mockDeps({ onSpawn: (call) => { assert.equal(existsSync(path.join(loose, 'EVIDENCE')), false); call.child.finish(0); } });
  await run(entry, { deps, lockFile: path.join(loose, 'ae.lock') });
  assert.equal(existsSync(path.join(loose, 'EVIDENCE')), false);
});

test('EVIDENCE/ is created when the bundle lost it; a folder that takes no file is LAUNCH_FAILED before anything starts', async () => {
  const dir = tmp();
  const bundle = bundleDir(dir);
  rmSync(path.join(bundle, 'EVIDENCE'), { recursive: true });
  const seen: boolean[] = [];
  const ok = mockDeps({ onSpawn: (call) => { seen.push(existsSync(path.join(bundle, 'EVIDENCE', '.unattended'))); call.child.finish(0); } });
  await run(bundle, { deps: ok.deps, lockFile: path.join(dir, 'ae.lock') });
  assert.deepEqual(seen, [true]);

  rmSync(path.join(bundle, 'EVIDENCE'), { recursive: true });
  writeFileSync(path.join(bundle, 'EVIDENCE'), 'a file where the folder belongs');
  const bad = mockDeps();
  await assert.rejects(run(bundle, { deps: bad.deps, lockFile: path.join(dir, 'ae.lock') }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_FAILED' && /unattended/.test(e.message));
  assert.equal(bad.calls.length, 0);
  assert.equal(existsSync(path.join(dir, 'ae.lock')), false, 'the lock is released');
});

test('Windows (mocked): the sidecar follows the same rule', async () => {
  const dir = tmp();
  const bundle = bundleDir(dir);
  const sidecar = path.join(bundle, 'EVIDENCE', '.unattended');
  const exe = path.join(dir, 'AfterFX.exe');
  writeFileSync(exe, '');
  const seen: boolean[] = [];
  const { deps } = mockDeps({
    platform: 'win32',
    exec: () => '"AfterFX.exe","1","Console","1","1 K","Running","u","0:00:01","Adobe After Effects"\r\n',
    onSpawn: (call) => { seen.push(existsSync(sidecar)); call.child.finish(0); },
  });
  await run(bundle, { deps, lockFile: path.join(dir, 'ae.lock'), aePath: exe });
  assert.deepEqual(seen, [true]);
  assert.equal(existsSync(sidecar), false);
});

test('a run tells the caller before the wait starts, once, and a refusal never does', async () => {
  const dir = tmp();
  const entry = script(dir, 'ok.jsx', 'var a = 1;\n');
  const heard: [string, number][] = [];
  const { deps } = mockDeps();
  await run(entry, { deps, lockFile: path.join(dir, 'l.lock'), timeout: 7, onLaunch: (s, t) => heard.push([path.basename(s), t]) });
  assert.deepEqual(heard, [['ok.jsx', 7]]);
  const bad = script(dir, 'bad.jsx', 'const a = 1;\n');
  await assert.rejects(run(bad, { deps, lockFile: path.join(dir, 'l.lock'), onLaunch: () => heard.push(['never', 0]) }));
  assert.equal(heard.length, 1);
});

test('a timeout says the launcher does not know: the script may be running or may never have started', async () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'launch.lock');
  const entry = script(dir, 'state.jsx', 'var a = 1;\n');
  const timedOut = mockDeps({ onSpawn: (call) => { call.child.stderr.write('AppleEvent timed out. (-1712)'); call.child.finish(1); } });
  await assert.rejects(run(entry, { deps: timedOut.deps, lockFile, timeout: 5 }), (e: unknown) => {
    assert.ok(e instanceof LaunchError && e.code === 'LAUNCH_TIMEOUT');
    assert.match(e.message, /did not answer/);
    assert.match(e.message, /may be running, or may never have started/);
    assert.match(e.message, /look for a modal in AE/);
    assert.match(e.message, /aeb ae clear-lock/);
    assert.doesNotMatch(e.message, /is still running/);
    return true;
  });
  await assert.rejects(run(entry, { deps: mockDeps().deps, lockFile }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_BUSY' && /may never have started/.test(e.message));
});

test('clearing a lock launches nothing, and a live launcher or osascript keeps it, with what to do', () => {
  const dir = tmp();
  const lockFile = path.join(dir, 'launch.lock');
  assert.equal(clearLaunchLock({ lockFile, deps: mockDeps().deps }), null);
  const info = { tool: 'aeb', pid: 11111, osascriptPid: 22222, script: '/x/state.jsx', startedAt: new Date().toISOString(), host: 'h' };
  writeFileSync(lockFile, JSON.stringify(info));
  const spawned = mockDeps({ isAlive: (pid) => pid === 22222 });
  assert.throws(() => clearLaunchLock({ lockFile, deps: spawned.deps }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_BUSY' && /quit After Effects, and osascript exits by itself/.test(e.message));
  assert.equal(existsSync(lockFile), true);
  const free = mockDeps();
  const old = clearLaunchLock({ lockFile, deps: free.deps });
  assert.ok(old !== null && old !== 'unparsable' && old.script === '/x/state.jsx');
  assert.equal(existsSync(lockFile), false);
  assert.equal(free.calls.length, 0, 'an AE that stopped answering gets no second AppleEvent');
});

test('a timed-out run settles on evidence the run wrote last: not on part 1 of a split export, and on the file channel too', () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'EVIDENCE'));
  const script_ = path.join(dir, 'aeb-export.jsx');
  const past = new Date(Date.now() - 60000).toISOString();
  const lock = { tool: 'aeb' as const, pid: 1, osascriptPid: null, script: script_, startedAt: past, host: 'h', aeStillRunning: true, timedOutAt: past };
  assert.equal(stillRunningSettled(lock), false);
  // the script is writing part 2 of 5: nothing says it is done
  writeFileSync(path.join(dir, 'EVIDENCE', 'export-01.1.aep'), 'RIFX');
  assert.equal(stillRunningSettled(lock), false, 'the launch this would free is the second-script modal');
  // the channel saves the working project after the last part
  const later = new Date(Date.now() + 2000);
  writeFileSync(path.join(dir, 'ease-matrix.aep'), 'RIFX');
  utimesSync(path.join(dir, 'ease-matrix.aep'), later, later);
  assert.equal(stillRunningSettled(lock), true);
  const other = tmp();
  mkdirSync(path.join(other, 'EVIDENCE'));
  const fileLock = { ...lock, script: path.join(other, 'aeb-export.jsx') };
  assert.equal(stillRunningSettled(fileLock), false);
  writeFileSync(path.join(other, 'EVIDENCE', 'export-01.json'), '{}');
  assert.equal(stillRunningSettled(fileLock), true, 'the write preference on: a whole export, in one file');
});

test('a signal during the wait takes the sidecar with it, leaves osascript and the lock alone, and ends the process by that signal', async () => {
  const dir = tmp();
  const entry = path.join(dir, 'aeb-export.jsx');
  writeFileSync(entry, 'var a = 1;\n');
  mkdirSync(path.join(dir, 'lib'));
  writeFileSync(path.join(dir, 'lib', 'aeb-stringify.jsx'), 'var b = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'aeb-evidence.jsx'), 'var c = 1;\n');
  writeFileSync(path.join(dir, 'aeb-export.config.jsx'), 'var AEB_EXPORT = {};\n');
  const lockFile = path.join(dir, 'l.lock');
  const signals: string[] = [];
  let child: FakeChild | undefined;
  const { deps } = mockDeps({
    onSpawn: (call) => { child = call.child; },
    resignal: (s) => void signals.push(s),
  });
  const handlers = process.listenerCount('SIGTERM');
  const running = run(entry, { deps, lockFile });
  await new Promise((r) => setImmediate(r));
  const sidecar = unattendedSidecar(entry);
  assert.equal(existsSync(sidecar), true);
  process.emit('SIGINT', 'SIGINT');
  assert.equal(existsSync(sidecar), false, 'or every human run of this bundle would show no window');
  assert.deepEqual(signals, ['SIGINT']);
  assert.deepEqual((child as FakeChild).kills, [], 'never kill osascript');
  assert.equal(existsSync(lockFile), true);
  (child as FakeChild).finish(0, '0');
  await running;
  assert.equal(process.listenerCount('SIGTERM'), handlers, 'the handlers go with the launch');
});

test('Windows (mocked): AfterFX.exe that never returns is bounded like an AppleEvent: nothing killed, the lock kept', async () => {
  const dir = tmp();
  const entry = script(dir, 'w.jsx', 'var a = 1;\n');
  const lockFile = path.join(dir, 'ae.lock');
  const exe = path.join(dir, 'AfterFX.exe');
  writeFileSync(exe, '');
  let child: FakeChild | undefined;
  const { deps } = mockDeps({
    platform: 'win32', env: {},
    exec: () => '"AfterFX.exe","5120","Console","1","812,000 K","Running","PC\\pete","0:01:02","Untitled Project.aep - Adobe After Effects 2026"',
    onSpawn: (call) => { child = call.child; },
  });
  await assert.rejects(run(entry, { deps, lockFile, aePath: exe, timeout: 1 }), (e: unknown) => e instanceof LaunchError && e.code === 'LAUNCH_TIMEOUT' && /may never have started/.test(e.message));
  assert.deepEqual((child as FakeChild).kills, []);
  const kept = readLock(lockFile);
  assert.ok(kept !== null && kept !== 'unparsable' && kept.aeStillRunning === true);
});

test('aeIsRunning reads the main binary: a helper alive with After Effects gone is no running After Effects', () => {
  const app = '/Applications/Adobe After Effects 2026/Adobe After Effects 2026.app/Contents/MacOS';
  assert.equal(aeIsRunning([{ pid: 1, command: `${app}/dynamiclinkmanager` }]), false);
  assert.equal(aeIsRunning([{ pid: 1, command: `${app}/crashpad_handler --no-rate-limit --database=/x` }]), false);
  assert.equal(aeIsRunning([{ pid: 1, command: `${app}/After Effects` }]), true);
  assert.equal(aeIsRunning([{ pid: 1, command: `${app}/After Effects -psn_0_123` }]), true);
});

test('a closed terminal takes the sidecar with it: SIGHUP is the third way out of a wait, and its handler goes with the launch', async () => {
  const dir = tmp();
  const entry = path.join(dir, 'aeb-export.jsx');
  writeFileSync(entry, 'var a = 1;\n');
  mkdirSync(path.join(dir, 'lib'));
  writeFileSync(path.join(dir, 'lib', 'aeb-stringify.jsx'), 'var b = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'aeb-evidence.jsx'), 'var c = 1;\n');
  writeFileSync(path.join(dir, 'aeb-export.config.jsx'), 'var AEB_EXPORT = {};\n');
  const signals: string[] = [];
  let child: FakeChild | undefined;
  const { deps } = mockDeps({ onSpawn: (call) => { child = call.child; }, resignal: (s) => void signals.push(s) });
  const handlers = process.listenerCount('SIGHUP');
  const running = run(entry, { deps, lockFile: path.join(dir, 'l.lock') });
  await new Promise((r) => setImmediate(r));
  assert.equal(existsSync(unattendedSidecar(entry)), true);
  process.emit('SIGHUP', 'SIGHUP');
  assert.equal(existsSync(unattendedSidecar(entry)), false);
  assert.deepEqual(signals, ['SIGHUP']);
  (child as FakeChild).finish(0, '0');
  await running;
  assert.equal(process.listenerCount('SIGHUP'), handlers);
});

test('Windows: a --timeout past what a timer holds waits for the child, and a bound that fires at once would keep the lock on a healthy run', async () => {
  const dir = tmp();
  const entry = script(dir, 'w.jsx', 'var a = 1;\n');
  const exe = path.join(dir, 'AfterFX.exe');
  writeFileSync(exe, '');
  const { deps } = mockDeps({
    platform: 'win32', env: {},
    exec: () => '"AfterFX.exe","5120","Console","1","812,000 K","Running","PC\\pete","0:01:02","Untitled Project.aep - Adobe After Effects 2026"',
    onSpawn: (call) => { setTimeout(() => call.child.finish(0), 60); },
  });
  const r = await run(entry, { deps, lockFile: path.join(dir, 'ae.lock'), aePath: exe, timeout: 3000000 });
  assert.equal(r.exit, 0);
});

test('Windows: LAUNCH_TIMEOUT ends the process, with AfterFX.exe still running and left alone', async () => {
  const dir = tmp();
  const launcher = path.join(dir, 'bound.ts');
  const entry = path.join(dir, 'x.jsx');
  writeFileSync(entry, 'var x = 1;\n');
  const exe = path.join(dir, 'AfterFX.exe');
  writeFileSync(exe, '');
  // a real child with real pipes, which is what kept the process alive: a mock proves only that the promise settles
  writeFileSync(launcher, `
    import { spawn } from 'node:child_process';
    import { run } from ${JSON.stringify(pathToFileURL(path.resolve(import.meta.dirname, 'launch.ts')).href)};
    try {
      await run(${JSON.stringify(entry)}, { timeout: 1, aePath: ${JSON.stringify(exe)}, lockFile: ${JSON.stringify(path.join(dir, 'lock'))}, deps: {
        platform: 'win32',
        exec: () => '"AfterFX.exe","1","Console","1","1 K","Running","u","0:00:00","After Effects"',
        spawn: (c, a, o) => {
          const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], o);
          console.log('child', child.pid);
          return child;
        },
      } });
    } catch (e) {
      console.log('code', e.code, e.message.includes('clear-lock answers LAUNCH_BUSY'));
    }
  `);
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', launcher], { encoding: 'utf8' });
  const pid = Number(/child (\d+)/.exec(out)?.[1]);
  assert.match(out, /code LAUNCH_TIMEOUT true/);
  assert.ok(pid > 0);
  // the launcher has exited, and the child it was bound to is still there: nothing waited for it, and nothing killed it
  let alive = true;
  try {
    process.kill(pid, 0);
  } catch {
    alive = false;
  }
  assert.equal(alive, true, 'the launcher ended only because its child did: it waited');
  process.kill(pid);
});
