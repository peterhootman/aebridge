// Two runtime paths the Phase 0 fixture never takes:
//   1. the bundle runs again in a folder that already holds <name>.aep (the animator's working project): the run
//      saves <name>-2.aep and reports PROJECT_EXISTS, leaving the existing file untouched;
//   2. a fatal before the project is touched (a chunk whose size no longer matches the manifest): with the write
//      preference off the run still reports through the folder channel, from a scratch project.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { FakeAe, findEntry, readSavedChannels, runBundle } from './index.ts';
import { REPO } from './test-helpers.ts';
import { realToVirtual } from './vfs.ts';
import type { RunJson } from './types.ts';

const FIXTURE = path.join(REPO, 'test', 'fixtures', 'ir', 'phase0.aeir.json');

function build(): { dir: string; tmp: string } {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-rerun-'));
  const res = buildAe(JSON.parse(readFileSync(FIXTURE, 'utf8')), { out: path.join(tmp, 'handoff', 'phase0-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBRERUN0FAKEAE0000000000' });
  return { dir: res.dir, tmp };
}

test('a second run never overwrites the saved <name>.aep: it saves <name>-2.aep with PROJECT_EXISTS', () => {
  const b = build();
  try {
    writeFileSync(path.join(b.dir, 'phase0.aep'), 'the animator\'s project');
    const r = runBundle(b.dir, { appVersion: '26.5' });
    assert.match(r.run.projectPath, /phase0-2\.aep$/);
    assert.ok(r.run.warnings.some((w) => w.code === 'PROJECT_EXISTS'));
    assert.ok(!r.fake._vfs.files().some((f) => f.path === `${realToVirtual(b.dir)}/phase0.aep`), 'phase0.aep was not written');
    assert.equal(readFileSync(path.join(b.dir, 'phase0.aep'), 'utf8'), 'the animator\'s project');
  } finally {
    rmSync(b.tmp, { recursive: true, force: true });
  }
});

test('a fatal before the project is touched still writes run-01.aep from a scratch project (preference off)', () => {
  const b = build();
  try {
    // a line-ending conversion during hand-carry: the chunk no longer has the byte length the manifest lists
    const chunk = path.join(b.dir, 'phase0.data.01.jsx');
    writeFileSync(chunk, readFileSync(chunk, 'latin1').replace(/\n/g, '\r\n'), 'latin1');
    const fake = new FakeAe({ appVersion: '26.5', failOnViolation: false });
    fake._currentFolder = realToVirtual(b.dir);
    fake._bundleRoot = fake._currentFolder;
    fake.run({ file: realToVirtual(findEntry(b.dir)), label: 'build' });
    const channels = readSavedChannels(fake);
    assert.ok(channels['run'], 'run-01.aep carries the run channel');
    const run = JSON.parse(channels['run'] as string) as RunJson;
    assert.match(run.fatal?.step ?? '', /^chunk/);
    assert.match(run.fatal?.error ?? '', /CHUNK_SIZE_MISMATCH/);
    assert.equal(run.summary.built, 0);
    assert.ok(fake._vfs.files().some((f) => /EVIDENCE\/run-01\.aep$/.test(f.path)));
    assert.ok(!fake._vfs.files().some((f) => /phase0\.aep$/.test(f.path)), 'no working project was saved');
  } finally {
    rmSync(b.tmp, { recursive: true, force: true });
  }
});
