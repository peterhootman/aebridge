// The fake's window ledger: CallLog.windows counts every ScriptUI Window created and closed, and an unattended run
// (EVIDENCE/.unattended, what `aeb ae run` writes) that leaves one open is a violation, so runBundle fails it. The
// Phase 0 fixture is built by src/build, so this is the real runtime and exporter (the tiny bundle opens no window).
// The persistent engine, stale slots and the Close button are in test/runtime/windows.test.ts: each fake run has a new realm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import type { AeirProject } from '../../src/ir/types.ts';
import { FakeAe, FakeAeError, findEntry, runBundle } from './index.ts';
import { realToVirtual } from './vfs.ts';
import { REPO } from './test-helpers.ts';

function withBundle(fn: (dir: string) => void): void {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-windows-'));
  try {
    const doc = JSON.parse(readFileSync(path.join(REPO, 'test', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as AeirProject;
    const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'phase0-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBPHASE0FAKEAE0000000000', aeTarget: '26.5' });
    fn(res.dir);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

test('a run a human starts: the progress palette closes, one report stays per script', () => {
  withBundle((dir) => {
    const { calls } = runBundle(dir, { appVersion: '26.5' });
    assert.deepEqual(calls.windows.map((w) => [w.run, w.type, w.shown, w.closed]), [
      ['build', 'palette', true, true],
      ['build', 'palette', true, false],
      ['export', 'palette', true, false],
    ]);
    assert.match(calls.windows[0]?.title ?? '', /^aebridge build/);
    assert.match(calls.windows[1]?.title ?? '', /^aebridge report/);
    assert.equal(calls.windows[2]?.title, 'aebridge export report');
    assert.deepEqual(calls.violations, []);
    assert.deepEqual(calls.unmodeled, []);
  });
});

test('an unattended build and export create no window and lose no evidence', () => {
  withBundle((dir) => {
    const human = runBundle(dir, { appVersion: '26.5' });
    const r = runBundle(dir, { appVersion: '26.5', unattended: true });
    assert.deepEqual(r.calls.windows, []);
    assert.deepEqual(r.calls.dialogs, []);
    assert.deepEqual([r.calls.violations, r.calls.uncaught, r.calls.unmodeled], [[], [], []]);
    assert.deepEqual(r.export.comps.map((c) => c.name), human.export.comps.map((c) => c.name));
    assert.equal(r.run.buildId, human.run.buildId);
    assert.equal(r.fake._vfs.stat(`${realToVirtual(dir)}/EVIDENCE/.unattended`), null, 'gone with the launch');
    assert.equal(existsSync(path.join(dir, 'EVIDENCE', '.unattended')), false);
  });
});

test('a long export shows a progress palette and takes it down; a short one, or an unattended one, never opens it', () => {
  withBundle((dir) => {
    const slow = runBundle(dir, { appVersion: '26.5', msPerCall: 20 });
    const progress = slow.calls.windows.filter((w) => w.title === 'aebridge export');
    assert.deepEqual(progress.map((w) => [w.run, w.type, w.shown, w.closed]), [['export', 'palette', true, true]]);
    assert.deepEqual(slow.calls.violations, []);
    const quick = runBundle(dir, { appVersion: '26.5' });
    assert.deepEqual(quick.calls.windows.filter((w) => w.title === 'aebridge export'), []);
    const unattended = runBundle(dir, { appVersion: '26.5', unattended: true, msPerCall: 20 });
    assert.deepEqual(unattended.calls.windows, []);
  });
});

test('an export whose read and write are quick and whose folder channel is slow still shows the palette: the channel is most of a long export', () => {
  withBundle((dir) => {
    const r = runBundle(dir, { appVersion: '26.5', msPerFolder: 100 });
    assert.ok((r.export.timing?.walkMs ?? 9999) + (r.export.timing?.stringifyMs ?? 9999) < 2000, 'under the bar until the channel starts');
    assert.deepEqual(r.calls.windows.filter((w) => w.title === 'aebridge export').map((w) => [w.shown, w.closed]), [[true, true]]);
    assert.deepEqual(runBundle(dir, { appVersion: '26.5', unattended: true, msPerFolder: 100 }).calls.windows, []);
  });
});

test('an unattended run that leaves a window open fails, whatever else went right', () => {
  withBundle((dir) => {
    appendFileSync(findEntry(dir), "\nvar leaked = new Window('palette', 'left behind');\nleaked.show();\n");
    assert.throws(
      () => runBundle(dir, { appVersion: '26.5', unattended: true }),
      (e: unknown) => e instanceof FakeAeError && e.code === 'VIOLATIONS' && /WINDOW_LEFT_OPEN/.test(e.message) && /left behind/.test(e.message),
    );
    const r = runBundle(dir, { appVersion: '26.5', unattended: true, failOnViolation: false });
    assert.deepEqual(r.calls.violations.map((v) => [v.code, v.run]), [['WINDOW_LEFT_OPEN', 'build']]);
    // the same script run by a human is not judged: the report palette is meant to stay
    assert.deepEqual(runBundle(dir, { appVersion: '26.5' }).calls.violations, []);
  });
});

test('close() counts once and runs onClose first; notify() runs the click; a modal is closed when show() returns', () => {
  const fake = new FakeAe({ appVersion: '26.5' });
  const out = fake.run({
    file: '/windows-snippet.jsx',
    label: 'snippet',
    text: `
      var log = [], w = new Window('palette', 'one'), b = w.add('button', undefined, 'Close'), d = new Window('dialog', 'two');
      w.onClose = function () { log.push('onClose'); return true; };
      b.onClick = function () { log.push('onClick'); w.close(); };
      w.show();
      b.notify();
      w.close();
      d.show();
      log.join(',');`,
  });
  assert.equal(out.value, 'onClick,onClose');
  assert.deepEqual(fake.log.windows.map((w) => [w.title, w.closed]), [['one', true], ['two', true]]);
});
