// The rule of every script of ours in After Effects (guarded.ts): an exception that reaches AE is a modal nothing unattended can dismiss, so a script always returns, and the Node side fails the run
// on what it left. Run on the fake, which keeps a script's uncaught throw as `error`: session.edit throws it, so an edit that gets through session.edit let nothing out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { editOnFake, editScript, RESULT_ON_FAKE } from './edit-script.ts';
import { guarded, parseResult, requireDone } from './guarded.ts';
import { exampleIr } from './helpers.ts';

const saved = (s: FakeSession): Buffer => s.fake._vfs.files().find((f) => f.path === RESULT_ON_FAKE)?.data as Buffer;

test('a throw anywhere in a body reaches no modal, and the result file says where and what', () => {
  const s = new FakeSession();
  assert.doesNotThrow(() => s.edit(guarded(RESULT_ON_FAKE, { helpers: 'function boom() { throw new Error("no such layer"); }', body: 'step("first"); done(); step("second"); boom(); done();' })));
  const r = parseResult(saved(s), RESULT_ON_FAKE);
  assert.deepEqual(r, { ok: false, step: 'second', error: 'Error: no such layer', did: ['first'] });
  assert.throws(() => requireDone(r, RESULT_ON_FAKE), /stopped at second: Error: no such layer, after first/);
});

test('a script that did nothing fails the run, and one that left no file does', () => {
  const s = new FakeSession();
  s.edit(guarded(RESULT_ON_FAKE, { body: '' }));
  assert.throws(() => requireDone(parseResult(saved(s), RESULT_ON_FAKE), RESULT_ON_FAKE), /a no-op must fail the run/);
  assert.throws(() => editOnFake(new FakeSession(), { rename: { token: 'aeb:fig:99:9', to: 'x' } }), /no layer holds aeb:fig:99:9/);
  assert.throws(() => parseResult(Buffer.alloc(0), 'nothing'), /./);
});

test('text a human typed goes through whole, quotes, backslashes, spaces and all, past one chunk of the channel', () => {
  const s = new FakeSession();
  const long = `a "quoted" \\\\ step ${'with a long tail '.repeat(30)}`;
  s.edit(guarded(RESULT_ON_FAKE, { body: `step(${JSON.stringify(long)}); done();` }));
  assert.equal(parseResult(saved(s), RESULT_ON_FAKE).did[0], long);
});

test('a failed run leaves the project it found, and the partial edit does not stand', () => {
  const s = new FakeSession();
  const HOME = '/fake-ae-session/home.aep';
  s.edit(`app.project.items.addFolder('stood here'); app.project.save(new File(${JSON.stringify(HOME)}));`, 'first');
  s.edit(guarded(RESULT_ON_FAKE, { body: 'step("half"); app.project.items.addFolder("half an edit"); throw new Error("stopped");' }));
  const names = s.edit('var out = [], i; for (i = 1; i <= app.project.numItems; i++) { out.push(app.project.item(i).name); } out.join("|") + " on " + app.project.file.name;', 'read');
  assert.equal(names, 'stood here on home.aep');
});

test('a finished run stands on the file it found, saved, with no channel left in the project', () => {
  const s = new FakeSession();
  const HOME = '/fake-ae-session/home.aep';
  s.edit(`app.project.items.addFolder('stood here'); app.project.save(new File(${JSON.stringify(HOME)}));`, 'first');
  s.edit(guarded(RESULT_ON_FAKE, { body: 'step("made"); app.project.items.addFolder("an edit"); done();' }));
  const names = s.edit('var out = [], i; for (i = 1; i <= app.project.numItems; i++) { out.push(app.project.item(i).name); } out.join("|") + " on " + app.project.file.name;', 'read');
  assert.equal(names, 'stood here|an edit on home.aep');
  assert.ok(requireDone(parseResult(saved(s), RESULT_ON_FAKE), RESULT_ON_FAKE).ok);
});

/** The section 7 example built on the fake and saved as the project a run finds, with what stands in it: the file AE is on and every item's name. */
function onHome(run: (s: FakeSession) => void): { before: string; after: string; result: ReturnType<typeof parseResult> | null } {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-guarded-'));
  try {
    const res = buildAe(exampleIr(), { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBGUARDED00000000000000A', aeTarget: '26.5' });
    const s = new FakeSession({ appVersion: '26.5' });
    s.build(res.dir);
    s.edit(`app.project.save(new File(${JSON.stringify('/fake-ae-session/home.aep')}));`, 'first');
    const where = (): string => String(s.edit('var out = [], i; for (i = 1; i <= app.project.numItems; i++) { out.push(app.project.item(i).name); } (app.project.file ? app.project.file.name : "no file") + ": " + out.join("|");', 'read'));
    const before = where();
    run(s);
    const file = s.fake._vfs.files().find((f) => f.path === RESULT_ON_FAKE);
    return { before, after: where(), result: file === undefined ? null : parseResult(file.data as Buffer, RESULT_ON_FAKE) };
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

// every name guarded keeps of its own, its two globals included, and the functions the body does not call: a body's `var` of one of them is the body's alone (closures audit, guarded.ts:91)
const REDECLARED = `
    var did = 'a body of its own', at = 1, failure = 2, undo = 3, quiet = 4, outcome = 5, RESULT = '/fake-ae-session/elsewhere.aep', REOPEN = '/fake-ae-session/elsewhere.aep';
    function report() { return 'a body of its own'; }
    function settle() { return null; }
    function quoted() { return ''; }`;
const PRECOMPOSE = `
    step('precompose');
    var all = [], i, j, comp = null, home;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).numLayers >= 2 && comp === null) { comp = app.project.item(i); } }
    home = comp;
    for (j = 1; j <= 2; j++) { all.push(j); }
    home.layers.precompose(all, 'Pre Two', true);
    done('precompose');`;

test('a body that declares every name guarded keeps, after a precompose, fails back to the project it found, and finishes on it, saved', () => {
  const failed = onHome((s) => assert.doesNotThrow(() => s.edit(guarded(RESULT_ON_FAKE, { body: `${REDECLARED}${PRECOMPOSE}\n    step('after'); throw new Error('stopped');` }))));
  assert.equal(failed.after, failed.before, 'the partial edit stands, or AE is on another file');
  assert.match(failed.before, /^home\.aep: /);
  assert.deepEqual(failed.result, { ok: false, step: 'after', error: 'Error: stopped', did: ['precompose'] });
  const finished = onHome((s) => s.edit(guarded(RESULT_ON_FAKE, { body: `${REDECLARED}${PRECOMPOSE}` })));
  assert.equal(finished.after, `${finished.before}|Pre Two`, 'the run does not stand on the file it found, with its edit');
  assert.deepEqual(finished.result, { ok: true, step: 'precompose', error: null, did: ['precompose'] });
  // the same through the edit script's own precompose, whose `home` is the comp (LIVE_SECTION7), stopped on a step after it and finished
  const real = onHome((s) => s.edit(editScript({ precompose: { tokens: ['aeb:fig:12:50', 'aeb:fig:12:21'], name: 'Pre Hero' }, swapPaints: { token: 'aeb:fig:12:50' } }, RESULT_ON_FAKE)));
  assert.equal(real.after, real.before);
  assert.equal(real.result?.ok, false);
  assert.equal(real.result?.step, 'swapPaints');
  const whole = onHome((s) => s.edit(editScript({ precompose: { tokens: ['aeb:fig:12:50', 'aeb:fig:12:21'], name: 'Pre Hero' } }, RESULT_ON_FAKE)));
  assert.equal(whole.after, `${whole.before}|Pre Hero`);
  assert.equal(whole.result?.ok, true);
});
