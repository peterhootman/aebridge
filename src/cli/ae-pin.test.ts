import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { main } from './main.ts';

const tmp = (): string => mkdtempSync(path.join(os.tmpdir(), 'aeb-pin-cli-'));
const isMac = process.platform === 'darwin';

/** One aeb command against an aeb home of its own, so the machine's real pin is never read or written. */
async function aeb(args: string[], home: string, cwd: string): Promise<{ code: number; out: string; err: string }> {
  let out = '';
  let err = '';
  const code = await main(args, { stdout: (s: string) => (out += s), stderr: (s: string) => (err += s), cwd, env: { ...process.env, AEB_HOME: home } });
  return { code, out, err };
}

test('aeb ae pin pins an After Effects app or its folder, says so, shows it, and clears it, in its own aeb home', async () => {
  const home = tmp();
  const cwd = tmp();
  const folder = path.join(cwd, 'Adobe After Effects 2026');
  const app = path.join(folder, 'Adobe After Effects 2026.app');
  mkdirSync(app, { recursive: true });
  mkdirSync(path.join(folder, 'Adobe After Effects Render Engine 2026.app'));
  const pinFile = path.join(home, '.aeb', 'ae-pin.json');
  const expected = isMac ? app : folder;

  const none = await aeb(['ae', 'pin'], home, cwd);
  assert.equal(none.code, 0);
  assert.match(none.out, /^no pin; /);
  assert.equal(existsSync(pinFile), false, 'showing writes nothing');

  const pinned = await aeb(['ae', 'pin', 'Adobe After Effects 2026'], home, cwd);
  assert.equal(pinned.code, 0, pinned.err);
  assert.ok(pinned.out.startsWith(`pinned ${expected} (${pinFile}): aeb ae run and aeb probe run address it unless --ae-path names another`), pinned.out);
  assert.equal(JSON.parse(readFileSync(pinFile, 'utf8')).app, expected, 'a folder pins the app inside it, never the Render Engine');
  assert.equal(existsSync(path.join(cwd, 'report.json')), false, 'no report, as aeb ae clear-lock');

  const shown = await aeb(['ae', 'pin'], home, cwd);
  assert.equal(shown.code, 0);
  assert.match(shown.out, new RegExp(`^pinned: ${expected.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} since \\d{4}-`));
  const json = await aeb(['ae', 'pin', '--json'], home, cwd);
  assert.deepEqual(Object.keys(JSON.parse(json.out)), ['app', 'pinFile', 'installs']);
  assert.equal(JSON.parse(json.out).app, expected);

  const both = await aeb(['ae', 'pin', app, '--clear'], home, cwd);
  assert.equal(both.code, 2, 'an app and --clear together is a usage error');

  const cleared = await aeb(['ae', 'pin', '--clear'], home, cwd);
  assert.equal(cleared.code, 0);
  assert.match(cleared.out, /^removed the pin /);
  assert.equal(existsSync(pinFile), false);
  assert.match((await aeb(['ae', 'pin', '--clear'], home, cwd)).out, /^no pin to clear; /);
});

test('aeb ae pin refuses what is not an After Effects app, and a pin whose app is gone exits 1 the way a launch would refuse', async () => {
  const home = tmp();
  const cwd = tmp();
  // bad input is exit 2 whichever way it is bad, .app or not
  for (const bad of ['nowhere.app', 'nowhere', '.']) {
    const r = await aeb(['ae', 'pin', bad], home, cwd);
    assert.equal(r.code, 2, `${bad}: ${r.err}`);
    assert.match(r.err, /pin the Adobe After Effects <version>\.app or its folder/);
  }
  assert.equal(existsSync(path.join(home, '.aeb', 'ae-pin.json')), false, 'a refused pin writes nothing');
  if (isMac) {
    const lower = path.join(cwd, 'Adobe After Effects 2026', 'adobe after effects 2026.app');
    mkdirSync(lower, { recursive: true });
    const r = await aeb(['ae', 'pin', lower], home, cwd);
    assert.equal(r.code, 0, `the name check ignores case, as --ae-path does: ${r.err}`);
    await aeb(['ae', 'pin', '--clear'], home, cwd);
    mkdirSync(path.join(cwd, 'Safari.app'));
    const other = await aeb(['ae', 'pin', 'Safari.app'], home, cwd);
    assert.equal(other.code, 2);
    assert.match(other.err, /is not an After Effects app/);
    mkdirSync(path.join(cwd, 'Adobe After Effects Render Engine 2026.app'));
    assert.equal((await aeb(['ae', 'pin', 'Adobe After Effects Render Engine 2026.app'], home, cwd)).code, 2, 'nor the Render Engine');
  }
  mkdirSync(path.join(home, '.aeb'), { recursive: true });
  writeFileSync(path.join(home, '.aeb', 'ae-pin.json'), JSON.stringify({ app: path.join(cwd, 'Adobe After Effects 2025.app') }));
  const gone = await aeb(['ae', 'pin'], home, cwd);
  assert.equal(gone.code, 1);
  assert.match(gone.out + gone.err, /is gone .*aeb ae pin --clear/);
});

test('aeb ae pin --clear removes what a launch refuses, a folder at the pin path included, and a path it cannot reach exits 2 naming it', async () => {
  const home = tmp();
  const cwd = tmp();
  const pinFile = path.join(home, '.aeb', 'ae-pin.json');
  mkdirSync(path.join(pinFile, 'inside'), { recursive: true });
  const shown = await aeb(['ae', 'pin'], home, cwd);
  assert.equal(shown.code, 1);
  assert.match(shown.out + shown.err, /is there but cannot be read, so nothing was sent: remove it with aeb ae pin --clear/);
  const cleared = await aeb(['ae', 'pin', '--clear'], home, cwd);
  assert.equal(cleared.code, 0, cleared.err);
  assert.match(cleared.out, /^removed the pin /);
  assert.equal(existsSync(pinFile), false);
  const blocked = tmp();
  writeFileSync(path.join(blocked, '.aeb'), 'not a folder');
  const stuck = await aeb(['ae', 'pin', '--clear'], blocked, cwd);
  assert.equal(stuck.code, 2, 'not "no pin to clear": a launch would still refuse');
  assert.match(stuck.err, /cannot remove the pin .*ENOTDIR/);
});
