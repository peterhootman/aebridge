// aeb ae run and the read commands say where an export's time went (ARCHITECTURE.md section 21 item 51). After Effects is not
// launched here: exportRunTiming reads what a run left, so the export is written by hand.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ExportDoc, ExportTiming } from '../ir/index.ts';
import { exportRunTiming, nextStep, runProblems } from './ae.ts';
import { exportTimingLine } from './evidence.ts';
import { newestExportTiming } from './motion.ts';
import { run, tempDir } from './test-util.ts';

const TIMING: ExportTiming = { startedAt: 1_000_000, walkMs: 2871, stringifyMs: 5638, slowLayer: { name: 'Animator Fill back inOutBack', ms: 516.4 } };

function bundleWith(timing?: ExportTiming): string {
  const dir = tempDir('aeb-timing-');
  mkdirSync(path.join(dir, 'EVIDENCE'));
  const doc: ExportDoc = { aebExport: 1, app: { version: '26.5', os: 'mac', engine: 'ae' }, buildId: null, scope: 'full', channel: 'file', comps: [], ...(timing ? { timing } : {}) };
  writeFileSync(path.join(dir, 'EVIDENCE', 'export-01.json'), JSON.stringify(doc));
  return dir;
}

test('the line reads as seconds for the steps and whole milliseconds for the slowest layer', () => {
  assert.equal(exportTimingLine(TIMING), 'export: read 2.9 s, serialize 5.6 s, slowest layer Animator Fill back inOutBack 516 ms');
  assert.equal(exportTimingLine({ ...TIMING, slowLayer: null }), 'export: read 2.9 s, serialize 5.6 s');
});

test('a negative time is left off the line, and stays in the document', async () => {
  // handoff/motion-example-20 printed read -0.6 s: walkMs -554 from differences of a wall clock that stepped back
  const stepped: ExportTiming = { ...TIMING, walkMs: -554 };
  assert.equal(exportTimingLine(stepped), 'export: serialize 5.6 s, slowest layer Animator Fill back inOutBack 516 ms');
  assert.equal(exportTimingLine({ ...TIMING, stringifyMs: -1 }), 'export: read 2.9 s, slowest layer Animator Fill back inOutBack 516 ms');
  assert.equal(exportTimingLine({ ...TIMING, slowLayer: { name: 'x', ms: -3 } }), 'export: read 2.9 s, serialize 5.6 s');
  assert.equal(exportTimingLine({ ...stepped, stringifyMs: -1, slowLayer: null }), 'export: no time to print, the script\'s clock stepped back');
  const dir = bundleWith(stepped);
  assert.deepEqual(newestExportTiming(dir), stepped, 'the raw number is kept');
  const r = await run(['ae', 'ingest', path.join('EVIDENCE', 'export-01.json')], dir);
  assert.doesNotMatch(r.stdout, /read -/);
  assert.match(r.stdout, /export: serialize 5\.6 s/);
  const decoded = JSON.parse(readFileSync(path.join(dir, 'EVIDENCE', 'export-01.json'), 'utf8')) as ExportDoc;
  assert.equal(decoded.timing?.walkMs, -554);
});

test('newestExportTiming is null with no export, with an export older than the field, and on an export it cannot read', () => {
  assert.equal(newestExportTiming(tempDir('aeb-timing-')), null);
  assert.equal(newestExportTiming(bundleWith()), null);
  assert.deepEqual(newestExportTiming(bundleWith(TIMING)), TIMING);
  const bad = bundleWith(TIMING);
  writeFileSync(path.join(bad, 'EVIDENCE', 'export-01.json'), '{ not json');
  assert.equal(newestExportTiming(bad), null);
});

test('an exporter run splits into the wait for After Effects and the run, from timing.startedAt', () => {
  const script = path.join(bundleWith(TIMING), 'aeb-export.jsx');
  const got = exportRunTiming({ script, launchedAt: TIMING.startedAt - 23_000, ms: 42_000 });
  assert.deepEqual(got, { waitMs: 23_000, runMs: 19_000, line: exportTimingLine(TIMING) });
});

test('nothing is split for a build, or for an export this launch did not write', () => {
  const dir = bundleWith(TIMING);
  assert.equal(exportRunTiming({ script: path.join(dir, 'home.jsx'), launchedAt: TIMING.startedAt - 1000, ms: 5000 }), null);
  // an older export: it started before this launch did
  assert.equal(exportRunTiming({ script: path.join(dir, 'aeb-export.jsx'), launchedAt: TIMING.startedAt + 1, ms: 5000 }), null);
  // a start past the end of the launch is no reading of it
  assert.equal(exportRunTiming({ script: path.join(dir, 'aeb-export.jsx'), launchedAt: TIMING.startedAt - 6000, ms: 5000 }), null);
  // an export older than the field
  assert.equal(exportRunTiming({ script: path.join(bundleWith(), 'aeb-export.jsx'), launchedAt: 0, ms: 5000 }), null);
});

test('aeb ae ingest prints the line for a JSON export', async () => {
  const dir = bundleWith(TIMING);
  const r = await run(['ae', 'ingest', path.join('EVIDENCE', 'export-01.json')], dir);
  assert.match(r.stdout, /export: read 2\.9 s, serialize 5\.6 s, slowest layer Animator Fill back inOutBack 516 ms/);
});

test('the 0 rule is the AppleEvent\'s reply: an empty stdout from AfterFX.exe is a run that worked', () => {
  const result = { exit: 0, ms: 5, stdout: '', stderr: '', status: null };
  assert.deepEqual(runProblems({ ...result, path: 'afterfx-r' }, 'ae'), []);
  assert.deepEqual(runProblems({ ...result, path: 'afterfx-s' }, 'ae'), []);
  assert.deepEqual(runProblems({ ...result, path: 'applescript' }, 'ae').map((i) => i.code), ['SCRIPT_NOT_RUN']);
  assert.deepEqual(runProblems({ ...result, path: 'applescript', stdout: '0\n' }, 'ae'), []);
});

test('a launcher that failed says why in the message, which is what report.md and stdout show', () => {
  const [only] = runProblems({ exit: 1, ms: 9, path: 'applescript', stdout: '', stderr: '\n125:140: execution error: Not authorized to send Apple events to After Effects. (-1743)\nmore\n', status: null }, 'ae');
  assert.equal(only?.code, 'COMMAND_FAILED');
  assert.match(only?.message ?? '', /the launcher returned 1 after 9 ms \(applescript\): 125:140: execution error: Not authorized to send Apple events/);
  assert.doesNotMatch(only?.message ?? '', /more/);
});

test('the step after a launch: a build goes to its evidence, and an exporter to the gate or to the ingest, since nothing here can tell an edited bundle', () => {
  const home = tempDir('aeb-next-');
  const bundle = path.join(home, 'x-01');
  mkdirSync(bundle);
  writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify({ name: 'x', entry: 'x.jsx' }));
  mkdirSync(path.join(bundle, 'EVIDENCE'));
  assert.equal(nextStep(path.join(bundle, 'aeb-export.jsx'), bundle, home), 'next, on a bundle nobody touched: aeb motion verify x-01\nnext, on a bundle a human edited: aeb ae ingest x-01/EVIDENCE/export-<nn>.aep -o work/x.ae.aeir.json');
  writeFileSync(path.join(bundle, 'EVIDENCE', 'export-02.aep'), '');
  writeFileSync(path.join(bundle, 'EVIDENCE', 'export-09.1.aep'), '');
  writeFileSync(path.join(bundle, 'EVIDENCE', 'export-09.2.aep'), '');
  assert.equal(nextStep(path.join(bundle, 'aeb-export.jsx'), bundle, home), 'next, on a bundle nobody touched: aeb motion verify x-01\nnext, on a bundle a human edited: aeb ae ingest x-01/EVIDENCE/export-09.1.aep -o work/x.ae.aeir.json', 'the newest, by its first part, as the ingest takes it');
  writeFileSync(path.join(bundle, 'EVIDENCE', 'export-10.json'), '{}');
  assert.match(nextStep(path.join(bundle, 'aeb-export.jsx'), bundle, home) as string, /aeb ae ingest x-01\/EVIDENCE\/export-10\.json -o /, 'the file channel\'s, when it is newer');
  assert.equal(nextStep(path.join(bundle, 'x.jsx'), bundle, home), 'next: aeb evidence ingest x-01');
  assert.equal(nextStep(path.join(home, 'state.jsx'), home, home), null, 'a loose script has no evidence to ingest');
  // an update's run goes to its exporter, whose export the update's gate reads: evidence ingest is a fresh build's step
  const update = path.join(home, 'x-02');
  mkdirSync(update);
  writeFileSync(path.join(update, 'manifest.json'), JSON.stringify({ name: 'x', entry: 'x-update.jsx', mode: 'update' }));
  assert.equal(nextStep(path.join(update, 'x-update.jsx'), update, home), 'next: aeb ae run x-02/aeb-export.jsx');
});
