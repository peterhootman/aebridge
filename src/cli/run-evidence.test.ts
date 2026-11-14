// aeb ae run: a launch that left none of its evidence is not a success (RUN_NO_EVIDENCE, section 21). After Effects is not launched
// here: noEvidenceProblems reads what a run left, so the files are written by hand. test/fake-ae/no-evidence.test.ts runs the real refusals.
import assert from 'node:assert/strict';
import { mkdirSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { evidenceStamps, noEvidenceProblems, owedEvidence, stoppedReason, updateOutcome } from './ae.ts';
import { tempDir } from './test-util.ts';

function bundle(manifest: Record<string, unknown> = { name: 'home', entry: 'home.jsx' }): string {
  const dir = tempDir('aeb-owed-');
  mkdirSync(path.join(dir, 'EVIDENCE'));
  writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(manifest));
  return dir;
}

const entry = (dir: string): { script: string; path: 'applescript' } => ({ script: path.join(dir, 'home.jsx'), path: 'applescript' });
const exporter = (dir: string): { script: string; path: 'applescript' } => ({ script: path.join(dir, 'aeb-export.jsx'), path: 'applescript' });
const write = (dir: string, name: string): void => writeFileSync(path.join(dir, 'EVIDENCE', name), '');

test('a bundle entry owes a run, the exporter an export, a loose script and --no-evidence-aep nothing', () => {
  const dir = bundle();
  assert.equal(owedEvidence(path.join(dir, 'home.jsx')), 'run');
  assert.equal(owedEvidence(path.join(dir, 'aeb-export.jsx')), 'export');
  assert.equal(owedEvidence(path.join(dir, 'state.jsx')), null, 'a loose script beside a bundle');
  assert.equal(owedEvidence(path.join(tempDir('aeb-owed-'), 'home.jsx')), null, 'no bundle');
  assert.equal(owedEvidence(path.join(bundle({ name: 'home' }), 'home.jsx')), 'run', 'an older manifest names no entry');
  assert.equal(owedEvidence(path.join(bundle({ name: 'home', entry: 'home.jsx', options: { evidenceAep: false } }), 'home.jsx')), null);
  assert.equal(owedEvidence(path.join(bundle({ name: 'home', entry: 'home.jsx', options: { evidenceAep: false } }), 'aeb-export.jsx')), 'export');
});

test('every form of a run\'s evidence counts, the split part and the file channel among them', () => {
  for (const [name, target] of [['run-01.aep', entry], ['run.json', entry], ['run-02.1.aep', entry], ['export-01.aep', exporter], ['export-03.2.aep', exporter], ['export-01.json', exporter]] as const) {
    const dir = bundle();
    const before = evidenceStamps(dir);
    write(dir, name);
    assert.deepEqual(noEvidenceProblems(target(dir), before, 'ae'), [], name);
  }
});

test('evidence at the bundle root counts: the channel falls back there when EVIDENCE/ is gone', () => {
  const dir = bundle();
  const before = evidenceStamps(dir);
  writeFileSync(path.join(dir, 'run-01.aep'), '');
  assert.deepEqual(noEvidenceProblems(entry(dir), before, 'ae'), []);
});

test('an older file is no evidence of this launch, and a rewritten one is', () => {
  const dir = bundle();
  write(dir, 'run-01.aep');
  write(dir, 'run.json');
  const before = evidenceStamps(dir);
  const [only] = noEvidenceProblems(entry(dir), before, 'ae');
  assert.equal(only?.code, 'RUN_NO_EVIDENCE');
  assert.equal(only?.level, 'error');
  utimesSync(path.join(dir, 'EVIDENCE', 'run.json'), new Date(5_000_000), new Date(5_000_000));
  assert.deepEqual(noEvidenceProblems(entry(dir), before, 'ae'), [], 'run.json is written over on every run with the preference on, and an older clock on the volume changes nothing');
});

test('a run\'s evidence is not an export\'s: each script answers for its own', () => {
  const dir = bundle();
  const before = evidenceStamps(dir);
  write(dir, 'run-01.aep');
  assert.equal(noEvidenceProblems(exporter(dir), before, 'ae')[0]?.code, 'RUN_NO_EVIDENCE');
  const other = bundle();
  const was = evidenceStamps(other);
  write(other, 'export-01.aep');
  assert.equal(noEvidenceProblems(entry(other), was, 'ae')[0]?.code, 'RUN_NO_EVIDENCE');
});

test('the message names both known causes and what to do, with or without a reason', () => {
  const dir = bundle();
  const [plain] = noEvidenceProblems(exporter(dir), evidenceStamps(dir), 'ae');
  for (const said of [/unsaved changes/, /save or close/, /none of the build's comps/, /open the project the build saved/, /Run Script File/]) assert.match(plain?.message ?? '', said);
  const before = evidenceStamps(dir);
  write(dir, 'stopped-1700000000000-PROJECT_NOT_SAVED-the-open-project-has-unsaved-changes.txt');
  const [told] = noEvidenceProblems(entry(dir), before, 'ae');
  assert.match(told?.message ?? '', /It left this reason: PROJECT_NOT_SAVED the open project has unsaved changes\./);
  assert.match(told?.message ?? '', /none of the build's comps/);
  assert.equal((told?.data as { reason: string }).reason, 'PROJECT_NOT_SAVED the open project has unsaved changes');
});

test('a reason an earlier launch left says nothing about this one', () => {
  const dir = bundle();
  write(dir, 'stopped-1700000000000-PROJECT_NOT_SAVED-old.txt');
  const [only] = noEvidenceProblems(entry(dir), evidenceStamps(dir), 'ae');
  assert.equal((only?.data as { reason: string }).reason, '');
});

test('a loose script and a launch through AfterFX.exe, which may return at the hand-off, are not judged', () => {
  const dir = bundle();
  const before = evidenceStamps(dir);
  assert.deepEqual(noEvidenceProblems({ script: path.join(dir, 'state.jsx'), path: 'applescript' }, before, 'ae'), []);
  assert.deepEqual(noEvidenceProblems({ script: path.join(dir, 'home.jsx'), path: 'afterfx-r' }, before, 'ae'), []);
  assert.deepEqual(noEvidenceProblems({ script: path.join(dir, 'home.jsx'), path: 'afterfx-s' }, before, 'ae'), []);
});

test('stoppedReason reads the words back, and a name of no shape reads as none', () => {
  assert.equal(stoppedReason('stopped-12-at-roots-NO_COMP-select-the-comp-.txt'), 'at roots NO_COMP select the comp');
  assert.equal(stoppedReason('stopped.txt'), '');
});

/** A run.json as an update's run leaves it through the file channel: the shape runJsonProblems reads, and the update block. */
function updateRun(dir: string, update: Record<string, unknown>, warnings: Record<string, unknown>[], fatal?: Record<string, unknown>): void {
  const run = { app: {}, pref: {}, buildId: 'B2', calibration: '26.5-mac', layers: {}, summary: {}, chunks: [], warnings, presets: [], easeArityAdjusted: [], commands: [], frames: [], channel: 'folders', projectPath: '', update, ...(fatal ? { fatal } : {}) };
  writeFileSync(path.join(dir, 'EVIDENCE', 'run.json'), JSON.stringify(run));
}

test('aeb ae run reads how an update ended from the run.json its launch left, since After Effects answers 0 to a refusal and a failure too', () => {
  const update = { name: 'home', entry: 'home-update.jsx', mode: 'update' };
  const script = (dir: string): string => path.join(dir, 'home-update.jsx');
  // refused: every refusal a row, at its level, with its pointer, and the run stops there
  const refused = bundle(update);
  const before = evidenceStamps(refused);
  updateRun(refused, { base: 'B1', ops: 3, done: 0, status: 'refused', refusals: 2 }, [
    { type: 'layer', code: 'UPDATE_STALE', layerName: 'Close', token: 'aeb:fig:1:2', detail: 'op 1 (setStatic fig:1:2/opacity): "Close": reads 70', at: 'fig:1:2/opacity' },
    { type: 'layer', code: 'UPDATE_TARGET_MISSING', detail: 'op 2 (relabel fig:1:3/ae/label): gone' },
    { type: 'font', code: 'FONT_SUBSTITUTED', detail: 'not the update\'s own' },
  ], { step: 'update checks', error: 'UPDATE_STALE: op 1 (setStatic fig:1:2/opacity): "Close": reads 70', line: 0 });
  const r = updateOutcome(script(refused), before, 'ae');
  assert.deepEqual(r?.items.map((i) => [i.level, i.code, i.at ?? null]), [['error', 'UPDATE_STALE', 'fig:1:2/opacity'], ['error', 'UPDATE_TARGET_MISSING', null]]);
  assert.equal(r?.done, false);
  assert.match(r?.line ?? '', /^the update refused before its first write, so the project is as it was: 2 problem\(s\), the first: UPDATE_STALE: /);
  // failed: how it was taken back
  const failed = bundle(update);
  updateRun(failed, { base: 'B1', ops: 3, done: 1, status: 'failed', refusals: 0, undone: 'undo', failed: { op: 2, kind: 'setStatic', at: 'fig:1:3/opacity', step: 'update op 2 setStatic', error: 'After Effects error: refused', line: 1 } }, [
    { type: 'layer', code: 'UPDATE_FAILED', detail: 'op 2 failed' },
  ]);
  const f = updateOutcome(script(failed), new Map(), 'ae');
  assert.deepEqual([f?.done, f?.items.map((i) => i.code)], [false, ['UPDATE_FAILED']]);
  assert.equal(f?.line, 'the update failed at op 2 (setStatic fig:1:3/opacity), and one Undo took it back: After Effects error: refused');
  // done: one line, and the next step stands
  const done = bundle(update);
  updateRun(done, { base: 'B1', ops: 3, done: 3, status: 'done', refusals: 0, before: 'EVIDENCE/before-01.aep' }, []);
  assert.deepEqual(updateOutcome(script(done), new Map(), 'ae'), { items: [], line: 'the update wrote 3 of 3 op(s), after saving the project as it stood as EVIDENCE/before-01.aep; one Edit > Undo in After Effects takes it all back', done: true });
  // a run.json from before the launch is not this launch's, and a build's entry or the exporter has no update to read
  assert.equal(updateOutcome(script(done), evidenceStamps(done), 'ae'), null);
  assert.equal(updateOutcome(path.join(done, 'aeb-export.jsx'), new Map(), 'ae'), null);
  assert.equal(updateOutcome(path.join(bundle(), 'home.jsx'), new Map(), 'ae'), null);
});
