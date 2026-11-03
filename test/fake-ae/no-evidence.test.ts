// The two refusals that return 0 and save nothing (seen live twice, phase2-requests-live.md), run for real through the fake with the
// write preference off: the reason leaves in the name of an empty file, the open project is not touched, and Node reads it back.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { buildAe } from '../../src/build/index.ts';
import { evidenceStamps, noEvidenceProblems } from '../../src/cli/ae.ts';
import type { AeirProject } from '../../src/ir/index.ts';
import { FakeAe } from './host.ts';
import { findEntry, runBundle } from './index.ts';
import { realToVirtual } from './vfs.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-no-evidence-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const FIXTURE = path.resolve(import.meta.dirname, '../fixtures/ir/phase0.aeir.json');

function freshBundle(name: string): string {
  return buildAe(JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject, { out: path.join(tmp, name), stateDir: path.join(tmp, '.aeb'), buildId: '01JBNOEVIDENCE000000000000', aeTarget: '26.5' }).dir;
}

/** One script in a fresh fake, launched as `aeb ae run` launches it, with `setup` run first in the same project. */
function launch(dir: string, file: string, setup: string, opts: { writePref?: boolean; human?: boolean } = {}): FakeAe {
  const v = realToVirtual(dir);
  const fake = new FakeAe({ appVersion: '26.5', writePref: opts.writePref ?? false });
  fake._currentFolder = v;
  fake._bundleRoot = v;
  if (!opts.human) fake._vfs.writeFile(`${v}/EVIDENCE/.unattended`, Buffer.alloc(0));
  if (setup !== '') fake.run({ text: setup, file: `${v}/setup.jsx`, label: 'setup' });
  fake.run({ file: `${v}/${file}`, label: file });
  if (!opts.human) fake._vfs.remove(`${v}/EVIDENCE/.unattended`);
  fake.persist(dir, dir);
  return fake;
}

const left = (dir: string): string[] => readdirSync(path.join(dir, 'EVIDENCE')).filter((n) => n.startsWith('stopped-'));

test('a build refused by a project with unsaved changes says so, through the file name, and touches nothing', () => {
  const dir = freshBundle('refused');
  const before = evidenceStamps(dir);
  const fake = launch(dir, path.basename(findEntry(dir)), `app.newProject(); app.project.items.addFolder('my work');`);
  assert.deepEqual(fake.log.saves, [], 'no project was saved');
  assert.equal(fake.log.windows.length, 0, 'no palette');
  assert.deepEqual(fake.log.dialogs, [], 'no alert');
  assert.deepEqual(fake.log.uncaught, [], 'the blocked open stayed inside the script');
  const names = left(dir);
  assert.equal(names.length, 1, names.join());
  assert.match(names[0] as string, /^stopped-\d+-PROJECT_NOT_SAVED-the-open-project-has-unsaved-changes-save-or-close-it/);
  assert.equal(statSync(path.join(dir, 'EVIDENCE', names[0] as string)).size, 0);
  const [only] = noEvidenceProblems({ script: findEntry(dir), path: 'applescript' }, before, 'ae');
  assert.equal(only?.code, 'RUN_NO_EVIDENCE');
  assert.match(only?.message ?? '', /It left this reason: PROJECT_NOT_SAVED the open project has unsaved changes/);
});

test('an exporter with none of the build\'s comps open says so, through the file name', () => {
  const dir = freshBundle('no-comp');
  const before = evidenceStamps(dir);
  const fake = launch(dir, 'aeb-export.jsx', `app.newProject(); app.project.items.addFolder('someone else');`);
  assert.deepEqual(fake.log.saves, [], 'no project was saved');
  assert.equal(fake.log.windows.length, 0);
  const names = left(dir);
  assert.equal(names.length, 1, names.join());
  assert.match(names[0] as string, /^stopped-\d+-at-roots-NO_COMP-no-comp-holds-build-\w+-and-this-project-holds-no-build-open-the-project-of-build-\w+/);
  const [only] = noEvidenceProblems({ script: path.join(dir, 'aeb-export.jsx'), path: 'applescript' }, before, 'ae');
  assert.equal(only?.code, 'RUN_NO_EVIDENCE');
  assert.match(only?.message ?? '', /It left this reason: at roots NO_COMP no comp holds build \w+ and this project holds no build open the project of build \w+/);
});

test('with the write preference on the refused build has run.json to say it in, and the exporter\'s open succeeds on an empty file', () => {
  const built = freshBundle('pref-on');
  const before = evidenceStamps(built);
  launch(built, path.basename(findEntry(built)), `app.newProject(); app.project.items.addFolder('my work');`, { writePref: true });
  assert.deepEqual(left(built), []);
  assert.match(readFileSync(path.join(built, 'EVIDENCE', 'run.json'), 'utf8'), /PROJECT_NOT_SAVED/);
  assert.deepEqual(noEvidenceProblems({ script: findEntry(built), path: 'applescript' }, before, 'ae'), []);
  const exported = freshBundle('pref-on-export');
  const fake = launch(exported, 'aeb-export.jsx', `app.newProject(); app.project.items.addFolder('someone else');`, { writePref: true });
  assert.deepEqual(fake.log.uncaught, []);
  const names = left(exported);
  assert.equal(names.length, 1, names.join());
  assert.equal(statSync(path.join(exported, 'EVIDENCE', names[0] as string)).size, 0);
});

test('a human has the palette, so a human run leaves no file', () => {
  const dir = freshBundle('human');
  const fake = launch(dir, path.basename(findEntry(dir)), `app.newProject(); app.project.items.addFolder('my work');`, { human: true });
  assert.ok(fake.log.windows.length > 0, 'the report palette');
  assert.deepEqual(readdirSync(path.join(dir, 'EVIDENCE')).filter((n) => n.startsWith('stopped-')), []);
});

test('a run that worked leaves no reason, and owes the launcher nothing', () => {
  const dir = freshBundle('worked');
  const before = evidenceStamps(dir);
  runBundle(dir, { appVersion: '26.5', unattended: true, outDir: dir });
  assert.deepEqual(left(dir), []);
  assert.deepEqual(noEvidenceProblems({ script: findEntry(dir), path: 'applescript' }, before, 'ae'), []);
  assert.deepEqual(noEvidenceProblems({ script: path.join(dir, 'aeb-export.jsx'), path: 'applescript' }, before, 'ae'), []);
});
