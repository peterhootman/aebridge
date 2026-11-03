// Shows that editScript's precompose body redeclares guarded's `home`, so settle() cannot put the project back.
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
const F = process.argv[2] as string;
const { buildAe } = await import(path.join(F, 'src/build/index.ts'));
const { FakeSession } = await import(path.join(F, 'test/fake-ae/session.ts'));
const { exampleIr } = await import(path.join(F, 'test/roundtrip/helpers.ts'));
const { editScript, RESULT_ON_FAKE } = await import(path.join(F, 'test/roundtrip/edit-script.ts'));
const { parseResult } = await import(path.join(F, 'test/roundtrip/guarded.ts'));

const HOME = '/fake-ae-session/home.aep';
const where = (s: any): string => String(s.edit('(app.project.file ? app.project.file.name : "no file") + " items=" + app.project.numItems', 'read'));

for (const [label, edits] of [
  ['precompose then fail', { precompose: { tokens: ['aeb:fig:12:50', 'aeb:fig:12:21'], name: 'Pre Hero' }, swapPaints: { token: 'aeb:fig:12:50' } }],
  ['rename then fail (control)', { rename: { token: 'aeb:fig:12:50', to: 'x' }, swapPaints: { token: 'aeb:fig:12:50' } }],
  ['precompose, finished', { precompose: { tokens: ['aeb:fig:12:50', 'aeb:fig:12:21'], name: 'Pre Hero' } }],
  ['rename, finished (control)', { rename: { token: 'aeb:fig:12:50', to: 'x' } }],
] as const) {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-clobber-'));
  try {
    const res = buildAe(exampleIr(), { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBSESSI0N000000000000000', aeTarget: '26.5' });
    const s = new FakeSession({ appVersion: '26.5' });
    s.build(res.dir);
    s.edit(`app.project.save(new File(${JSON.stringify(HOME)}));`, 'first');
    const before = where(s);
    let threw = 'no';
    try { s.edit(editScript(edits as any, RESULT_ON_FAKE)); } catch (e) { threw = (e as Error).message.slice(0, 120); }
    const file = s.fake._vfs.files().find((f: any) => f.path === RESULT_ON_FAKE);
    const r = file ? parseResult(file.data, RESULT_ON_FAKE) : null;
    console.log(`${label}: before=[${before}] after=[${where(s)}] escaped=${threw} result=${JSON.stringify(r)}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}
