// The rule of every script of ours in After Effects (guarded.ts): an exception that reaches AE is a modal nothing unattended can dismiss, so a script always returns, and the Node side fails the run
// on what it left. Run on the fake, which keeps a script's uncaught throw as `error`: session.edit throws it, so an edit that gets through session.edit let nothing out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeSession } from '../fake-ae/session.ts';
import { editOnFake, RESULT_ON_FAKE } from './edit-script.ts';
import { guarded, parseResult, requireDone } from './guarded.ts';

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
