// aeb build ae --update (piece 3 of docs/dev-notes/phase3-update-plan.md): the ingest, the merge and the update build through the CLI, the export and the
// next pass found by the hashes the merged document carries, and each refusal where one of them is gone or changed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildAe } from '../build/index.ts';
import type { ExportDoc, Keyframe, ReportItem } from '../ir/index.ts';
import { FakeSession } from '../../test/fake-ae/session.ts';
import { exampleIr } from '../../test/roundtrip/helpers.ts';
import { run, tempDir } from './test-util.ts';

const BUILD_ID = '01JBUPDATECLI0000000000000';

/** A build on the fake, its export saved in EVIDENCE/, the ingest's document in work/, a next that re-times Hero's scale, and the merge of the two. */
async function merged(cwd: string): Promise<void> {
  const res = buildAe(exampleIr(), { out: path.join(cwd, 'handoff', 'home-01'), stateDir: path.join(cwd, '.aeb'), buildId: BUILD_ID, aeTarget: '26.5' });
  const session = new FakeSession({ appVersion: '26.5' });
  session.build(res.dir);
  const exported: ExportDoc = session.export(res.dir).export;
  writeFileSync(path.join(res.dir, 'EVIDENCE', 'export-01.json'), JSON.stringify(exported));
  const ingest = await run(['ae', 'ingest', 'handoff/home-01/EVIDENCE/export-01.json', '-o', 'work/home.ae.aeir.json'], cwd);
  assert.equal(ingest.code, 0, ingest.stderr);
  const doc = exampleIr();
  const hero = doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:12:50');
  ((hero?.transform.scale as { keys: Keyframe<unknown>[] }).keys[1] as Keyframe<unknown>).t = 48;
  writeFileSync(path.join(cwd, 'work', 'next.aeir.json'), JSON.stringify(doc));
  const merge = await run(['merge', '--ae', 'work/home.ae.aeir.json', '--next', 'work/next.aeir.json', '-o', 'work/home.merged.aeir.json'], cwd);
  assert.equal(merge.code, 0, merge.stderr);
}

const UPDATE = ['build', 'ae', 'work/home.merged.aeir.json', '--update', 'handoff/home-01', '-o', 'handoff/home-02'];
const codes = (cwd: string): string[] => (JSON.parse(readFileSync(path.join(cwd, 'work', 'report.json'), 'utf8')) as ReportItem[]).filter((i) => i.level === 'error').map((i) => i.code);

test('aeb build ae --update finds the export and the next pass the merge read, and writes the update bundle with its plan', async () => {
  const cwd = tempDir();
  try {
    await merged(cwd);
    const r = await run(UPDATE, cwd);
    assert.equal(r.code, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^update bundle handoff/home-02 \\(build [0-9A-Z]{26}, updating build ${BUILD_ID}\\)$`, 'm'));
    assert.match(r.stdout, /^entry handoff\/home-02\/home-update\.jsx$/m);
    assert.match(r.stdout, /^plan: 1 setKeys, 1 setBuildId; REPORT\.md lists every op$/m);
    assert.match(r.stdout, /^next: with the project export A was taken from open and saved in After Effects, run handoff\/home-02\/home-update\.jsx \(File > Scripts > Run Script File\) or aeb ae run handoff\/home-02$/m);
    assert.match(r.stdout, /^then export it again: aeb ae run handoff\/home-02\/aeb-export\.jsx$/m);
    assert.doesNotMatch(r.stdout, /NOT RUNNABLE/);
    const manifest = JSON.parse(readFileSync(path.join(cwd, 'handoff', 'home-02', 'manifest.json'), 'utf8')) as { mode: string; base: { buildId: string } };
    assert.deepEqual([manifest.mode, manifest.base.buildId], ['update', BUILD_ID]);
    assert.match(readFileSync(path.join(cwd, 'handoff', 'home-02', 'REPORT.md'), 'utf8'), /fig:12:50\/transform\/scale/);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('aeb build ae --update refuses, beside the merged document, when the next pass changed or is gone, or the export the merge read is gone', async () => {
  const cwd = tempDir();
  try {
    await merged(cwd);
    const nextFile = path.join(cwd, 'work', 'next.aeir.json');
    const kept = readFileSync(nextFile, 'utf8');
    const edited = JSON.parse(kept) as { meta: { name: string } };
    edited.meta.name = `${edited.meta.name} edited`;
    writeFileSync(nextFile, JSON.stringify(edited));
    const changed = await run(UPDATE, cwd);
    assert.equal(changed.code, 1);
    assert.deepEqual(codes(cwd), ['UPDATE_INPUT_CHANGED']);
    rmSync(nextFile);
    const gone = await run(UPDATE, cwd);
    assert.equal(gone.code, 1);
    assert.deepEqual(codes(cwd), ['UPDATE_INPUT_MISSING']);
    assert.match(gone.stdout, /next pass from work\/next\.aeir\.json, which is gone/);
    writeFileSync(nextFile, kept);
    rmSync(path.join(cwd, 'handoff', 'home-01', 'EVIDENCE', 'export-01.json'));
    const noExport = await run(UPDATE, cwd);
    assert.equal(noExport.code, 1);
    assert.deepEqual(codes(cwd), ['UPDATE_INPUT_MISSING']);
    assert.match(noExport.stdout, /no export in work or handoff\/home-01\/EVIDENCE is the one the merge read/);
    assert.ok(!existsSync(path.join(cwd, 'handoff', 'home-02')), 'nothing written');
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});
