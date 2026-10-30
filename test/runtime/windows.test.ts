// ScriptUI windows in the persistent engine AE has (the mock keeps one context between runs, as the real main engine
// keeps AEB). AE 26.5 held 35 empty windows after about 18 runs until it quit (2026-10-30): a palette is released when
// the run ends, a failed run included; an unattended run (EVIDENCE/.unattended) leaves none; a human's report palette
// closes through its Close button and never piles up.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MockAE, type WindowRecord } from './mock-ae.ts';
import { decodeChannel, installBundle, loadFixture, runBuild, type Bundle, type BundleOptions } from './bundle.ts';

type AnyRec = Record<string, any>;

function bundle(opts: BundleOptions = {}): { ae: MockAE; b: Bundle } {
  const ae = new MockAE();
  return { ae, b: installBundle(ae, loadFixture() as AnyRec, opts) };
}

const open = (ae: MockAE): string[] => ae.windows.filter((w) => !w.closed).map((w) => w.title);
const slots = (ae: MockAE): unknown => ae.run("[AEB.ui.progress === null || AEB.ui.progress === undefined, AEB.ui.report === null || AEB.ui.report === undefined, AEB.ui.exportReport === null || AEB.ui.exportReport === undefined].join(',')");

function clickClose(w: WindowRecord): void {
  const btn = w.win.controls.find((c) => c['kind'] === 'button' && c['text'] === 'Close');
  assert.ok(btn, `${w.title} has a Close button`);
  (btn['onClick'] as () => void)();
}

test('a run closes and releases the progress palette and leaves one report palette', () => {
  const { ae, b } = bundle();
  runBuild(ae, b);
  const [progress, report] = ae.windows;
  assert.equal(ae.windows.length, 2);
  assert.ok(progress!.title.startsWith('aebridge build'));
  assert.equal(progress!.closed, true);
  assert.equal(progress!.closes, 1, 'closed once, by the one way out');
  assert.equal(ae.run('AEB.ui.progress'), null, 'nothing refers to it any more');
  assert.ok(ae.gcCalls >= 2, 'collected at the start of the run and after the progress palette went');
  assert.deepEqual(open(ae), [report!.title]);
});

test('a stopped run closes the progress palette and still reports', () => {
  const { ae, b } = bundle({ options: { stopOnError: true } });
  (ae.project['items'] as AnyRec)['addFolder']('my work');
  ae.project['dirty'] = true;
  const run = runBuild(ae, b) as AnyRec;
  assert.match(run['fatal']['error'], /PROJECT_NOT_SAVED/);
  assert.equal(ae.windows[0]!.closed, true);
  assert.equal(open(ae).length, 1);
  assert.ok(open(ae)[0]!.startsWith('aebridge report'));
});

test('a bad manifest stops before anything is located: no window stays but the report', () => {
  const ae = new MockAE();
  const b = installBundle(ae, loadFixture() as AnyRec);
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  ae.runFile(`${b.dir}/lib/aeb-evidence.jsx`);
  ae.runFile(`${b.dir}/lib/aeb-runtime.jsx`);
  assert.match(String(ae.run('AEB.main({})')), /STOPPED at manifest/);
  assert.equal(ae.windows[0]!.closed, true);
  assert.equal(open(ae).length, 1);
});

function loadRuntime(ae: MockAE, b: Bundle): void {
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  ae.runFile(`${b.dir}/lib/aeb-evidence.jsx`);
  ae.runFile(`${b.dir}/lib/aeb-runtime.jsx`);
  ae.runFile(`${b.dir}/${b.name}.manifest.jsx`);
}

test('finalize throwing, and the report failing after it, cannot keep the progress palette up or escape main', () => {
  const { ae, b } = bundle();
  loadRuntime(ae, b);
  ae.run("AEB.finalize = function () { throw new Error('finalize broke'); };");
  assert.match(String(ae.run('AEB.main(AEB_MANIFEST)')), /^aebridge /);
  assert.equal(ae.windows[0]!.closed, true);

  const two = bundle();
  loadRuntime(two.ae, two.b);
  two.ae.run("AEB.finalize = function () { throw new Error('finalize broke'); }; AEB.summaryLines = function () { throw new Error('report broke'); };");
  assert.match(String(two.ae.run('AEB.main(AEB_MANIFEST)')), /^aebridge /);
  assert.equal(two.ae.windows[0]!.closed, true);
  assert.equal(two.ae.run('AEB.ui.progress'), null);
  assert.deepEqual(open(two.ae), [], 'no report palette could be built, and none is half up');
});

test('a progress palette that fails while it is built is not left behind', () => {
  const { ae, b } = bundle();
  loadRuntime(ae, b);
  const Win = ae.context['Window'] as new (t: string, n: string) => AnyRec;
  let first = true;
  ae.context['Window'] = function (t: string, n: string) {
    const w = new Win(t, n);
    if (first) {
      first = false;
      w['show'] = () => { throw new Error('no display'); };
    }
    return w;
  };
  assert.match(String(ae.run('AEB.main(AEB_MANIFEST)')), /^aebridge /);
  assert.equal(ae.windows[0]!.closed, true);
  assert.equal(open(ae).length, 1, 'the report palette still appears');
});

test('the Close button closes and releases the report palette, and so does the title bar', () => {
  const { ae, b } = bundle();
  runBuild(ae, b);
  const report = ae.windows[1]!;
  clickClose(report);
  assert.equal(report.closed, true);
  assert.equal(slots(ae), 'true,true,true');
  assert.deepEqual(open(ae), []);

  const two = bundle();
  runBuild(two.ae, two.b);
  two.ae.windows[1]!.win.close();
  assert.equal(two.ae.windows[1]!.closed, true);
  assert.equal(slots(two.ae), 'true,true,true', 'a click on the title bar goes through onClose');
});

test('a later run never leaves a second window: the earlier report is closed before anything else', () => {
  const { ae, b } = bundle();
  runBuild(ae, b);
  const first = ae.windows[1]!;
  ae.project = ae.newProject();
  runBuild(ae, b);
  assert.equal(first.closed, true);
  assert.equal(ae.windows.length, 4);
  assert.deepEqual(open(ae), [ae.windows[3]!.title]);
  // a window the human closed by hand leaves nothing for the next run to do
  clickClose(ae.windows[3]!);
  ae.project = ae.newProject();
  runBuild(ae, b);
  assert.equal(ae.windows[3]!.closes, 1);
  assert.equal(open(ae).length, 1);
});

test('a palette left by an earlier runtime version is closed too, and a dead one does not stop the run', () => {
  const { ae, b } = bundle();
  loadRuntime(ae, b);
  ae.run("AEB.ui.progress = { close: function () { throw new Error('dead window'); } }; AEB.ui.report = { close: function () { throw new Error('dead window'); } };");
  assert.match(String(ae.run('AEB.main(AEB_MANIFEST)')), / done;/);
  assert.equal(open(ae).length, 1);
});

test('unattended: no window of any kind, no alert, and the evidence is complete', () => {
  const { ae, b } = bundle({ unattended: true, options: { finalAlert: true } });
  const run = runBuild(ae, b) as AnyRec;
  assert.deepEqual(ae.windows, []);
  assert.deepEqual(ae.alerts, []);
  assert.equal((run['summary'] as AnyRec)['failed'], 0);
  assert.deepEqual(JSON.parse(decodeChannel(ae.saves[0]!.folders, 'run'))['buildId'], '01JBUILD0000000000000PHASE');
  assert.deepEqual(ae.saves.map((s) => s.path), [`${b.dir}/EVIDENCE/run-01.aep`, `${b.dir}/Phase0.aep`]);
  assert.equal(ae.vfs.files.has(`${b.dir}/EVIDENCE/.unattended`), true, 'the runtime reads the sidecar, it never touches it');
});

test('unattended: a stopped run opens nothing either', () => {
  const { ae, b } = bundle({ unattended: true });
  (ae.project['items'] as AnyRec)['addFolder']('my work');
  ae.project['dirty'] = true;
  const run = runBuild(ae, b) as AnyRec;
  assert.match(run['fatal']['error'], /PROJECT_NOT_SAVED/);
  assert.deepEqual(ae.windows, []);
});

test('unattended: a missing chunk stops the run instead of opening a file dialog nobody can answer', () => {
  const { ae, b } = bundle({ unattended: true });
  ae.vfs.files.delete(`${b.dir}/${b.name}.data.01.jsx`);
  ae.context['File']['openDialog'] = () => { throw new Error('a dialog opened in an unattended run'); };
  const run = runBuild(ae, b) as AnyRec;
  assert.match(run['fatal']['error'], /CHUNK_MISSING/);
  assert.deepEqual(ae.windows, []);
});

test('unattended: a report a human left open is closed, whichever script left it', () => {
  const { ae, b } = bundle();
  runBuild(ae, b);
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.equal(open(ae).length, 2, 'the human has the build report and the export report');
  ae.project = ae.newProject();
  ae.vfs.write(`${b.dir}/EVIDENCE/.unattended`, '');
  runBuild(ae, b);
  assert.deepEqual(open(ae), []);
  assert.equal(slots(ae), 'true,true,true');
  assert.equal(ae.windows.length, 3, 'the build created nothing');
});

test('the sidecar ends with the launch: the same bundle run by a human gets the report again', () => {
  const { ae, b } = bundle({ unattended: true });
  runBuild(ae, b);
  assert.deepEqual(ae.windows, []);
  ae.vfs.files.delete(`${b.dir}/EVIDENCE/.unattended`);
  ae.project = ae.newProject();
  runBuild(ae, b);
  assert.equal(open(ae).length, 1);
  assert.ok(open(ae)[0]!.startsWith('aebridge report'));
});

test('exporter: one report palette with a working Close button, replaced by the next export', () => {
  const { ae, b } = bundle();
  runBuild(ae, b);
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  const first = ae.windows.find((w) => w.title === 'aebridge export report')!;
  assert.equal(first.closed, false);
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.equal(first.closed, true, 'a second export replaces the first report');
  const reports = ae.windows.filter((w) => w.title === 'aebridge export report');
  assert.equal(reports.length, 2);
  assert.equal(reports[1]!.closed, false);
  assert.equal(ae.windows[1]!.closed, false, "the builder's report is the builder's to replace");
  clickClose(reports[1]!);
  assert.equal(reports[1]!.closed, true);
  assert.equal(ae.run('AEB.ui.exportReport'), null);
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  const third = ae.windows.filter((w) => w.title === 'aebridge export report')[2]!;
  third.win.close();
  assert.equal(ae.run('AEB.ui.exportReport'), null, 'the title bar goes through onClose');
});

test('exporter: unattended it opens no window, and the pages channel falls back to the folders', () => {
  const { ae, b } = bundle({ unattended: true, exportConfig: { buildId: null, scope: 'full', full: true, channel: 'pages' } });
  runBuild(ae, b);
  const before = ae.saves.length;
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.deepEqual(ae.windows, []);
  assert.equal(ae.saves[before]!.path, `${b.dir}/EVIDENCE/export-01.aep`);
  assert.equal(JSON.parse(decodeChannel(ae.saves[before]!.folders, 'export'))['channel'], 'folders');
  assert.match(String(ae.run('AEB.X.lastResult.notes.join("|")')), /pages channel needs a human/);
});

test('exporter: unattended without a config it takes the defaults instead of the settings dialog', () => {
  const { ae, b } = bundle({ unattended: true, exportConfig: null });
  runBuild(ae, b);
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.deepEqual(ae.windows, []);
  assert.match(String(ae.run('AEB.X.lastResult.notes.join("|")')), /an unattended run shows no dialog/);
});

test('exporter: a modal pages dialog is closed when it returns, or when it fails before it could show', () => {
  const { ae, b } = bundle({ exportConfig: { buildId: null, scope: 'full', full: true, channel: 'pages' } });
  runBuild(ae, b);
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  const pages = ae.windows.find((w) => w.title === 'aebridge export pages')!;
  assert.equal(pages.closed, true);

  const Win = ae.context['Window'] as new (t: string, n: string) => AnyRec;
  ae.context['Window'] = function (t: string, n: string) {
    const w = new Win(t, n);
    if (t === 'dialog') w['add'] = () => { throw new Error('no display'); };
    return w;
  };
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.equal(ae.windows.filter((w) => w.type === 'dialog' && !w.closed).length, 0);
  assert.match(String(ae.run('AEB.X.lastResult.notes.join("|")')), /pages channel unavailable/);
});
