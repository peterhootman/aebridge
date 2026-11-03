// aeb merge (P3-19, P3-20): its flags, its document, the snapshot it finds, what it prints and what it refuses, on a build the fake exported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { buildAe } from '../build/index.ts';
import type { AeirProject, ExportDoc, Keyframe, ReportItem } from '../ir/index.ts';
import { FakeSession } from '../../test/fake-ae/session.ts';
import { exampleIr } from '../../test/roundtrip/helpers.ts';
import { shellArg } from '../shared/shell.ts';
import { run, tempDir } from './test-util.ts';

const BUILD_ID = '01JBSESSI0N000000000000000';
const SCALE = 'fig:12:50/transform/scale';

function read<T>(...parts: string[]): T {
  return JSON.parse(readFileSync(path.join(...parts), 'utf8')) as T;
}

/** A project with a build, its export on the fake, and aeb ae ingest's document in work/. */
async function ingested(cwd: string): Promise<void> {
  const res = buildAe(exampleIr(), { out: path.join(cwd, 'handoff', 'home-01'), stateDir: path.join(cwd, '.aeb'), buildId: BUILD_ID, aeTarget: '26.5' });
  const session = new FakeSession({ appVersion: '26.5' });
  session.build(res.dir);
  const exported: ExportDoc = session.export(res.dir).export;
  writeFileSync(path.join(res.dir, 'EVIDENCE', 'export-01.json'), JSON.stringify(exported));
  const r = await run(['ae', 'ingest', 'handoff/home-01/EVIDENCE/export-01.json', '-o', 'work/home.ae.aeir.json'], cwd);
  assert.equal(r.code, 0, r.stderr);
}

/** A next that re-times Hero's scale: what `aeb motion run` would have written from the scene. */
function nextDoc(cwd: string, file = 'work/next.aeir.json'): string {
  const doc = exampleIr();
  const hero = doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:12:50');
  ((hero?.transform.scale as { keys: Keyframe<unknown>[] }).keys[1] as Keyframe<unknown>).t = 48;
  writeFileSync(path.join(cwd, file), JSON.stringify(doc));
  return file;
}

const third = (dir: string): string => readFileSync(path.join(dir, 'report.md'), 'utf8').split('\n')[2] ?? '';
const rows = (dir: string): ReportItem[] => read<ReportItem[]>(dir, 'report.json');

test('aeb merge writes the merged document, <stem>.merge.md beside it, report files naming it, and --json prints it', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const next = nextDoc(cwd);
  const r = await run(['merge', '--ae', 'work/home.ae.aeir.json', '--next', next, '-o', 'work/home.merged.aeir.json', '--json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  const doc = JSON.parse(r.stdout) as AeirProject;
  assert.deepEqual(read<AeirProject>(cwd, 'work', 'home.merged.aeir.json'), doc);
  assert.equal(doc.merge?.base, BUILD_ID);
  assert.equal(doc.merge?.changed[SCALE]?.result, 'next');
  assert.equal(doc.meta.source.kind === 'ae' ? doc.meta.source.next : '', 'next.aeir.json', 'relative to the merged document');
  assert.match(doc.merge?.aeSha256 ?? '', /^[0-9a-f]{64}$/);
  assert.equal(third(path.join(cwd, 'work')), 'Document: `home.merged.aeir.json`');
  assert.match(readFileSync(path.join(cwd, 'work', 'home.merged.merge.md'), 'utf8'), /fig:12:50\/transform\/scale/);
  const twice = await run(['merge', '--ae', 'work/home.ae.aeir.json', '--next', next, '-o', 'work/home.merged.aeir.json'], cwd);
  assert.equal(twice.code, 0);
  assert.equal(rows(path.join(cwd, 'work')).filter((i) => i.code === 'MERGE_SUMMARY').length, 1, 'rewritten: the second run replaces the first');
});

test('aeb merge reads the ancestor as snapshot.ancestor when there is one, and the last merge\'s removedLayers from the snapshot\'s document', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const snapshotFile = path.join(cwd, '.aeb', 'builds', BUILD_ID, 'snapshot.json');
  const snapshot = read<{ doc: AeirProject; ancestor?: AeirProject }>(snapshotFile);
  const ancestor = structuredClone(snapshot.doc);
  const hero = ancestor.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:12:50');
  ((hero?.transform.rotation as { keys: Keyframe<unknown>[] }).keys[1] as Keyframe<unknown>).t = 12;
  snapshot.ancestor = ancestor;
  snapshot.doc.merge = { base: 'B0', aeSha256: '', changed: {}, humanLayers: [], deletedLayers: [], removedLayers: ['cl:GONE'] };
  writeFileSync(snapshotFile, JSON.stringify(snapshot));
  rmSync(path.join(cwd, 'handoff', 'home-01', 'snapshot.json'));
  rmSync(path.join(cwd, 'handoff', 'home-01', 'expected.export.json'));
  const doc = JSON.parse((await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'work/m.aeir.json', '--json'], cwd)).stdout) as AeirProject;
  assert.deepEqual(doc.merge?.changed['fig:12:50/transform/rotation']?.keys, [1], 'ae against the ancestor, not against the doc');
});

test('with no --next the merge is two-way, and source.next says so', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const r = await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'work/m.aeir.json', '--json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  const doc = JSON.parse(r.stdout) as AeirProject;
  assert.deepEqual(doc.merge?.changed, {});
  assert.equal(doc.meta.source.kind === 'ae' ? doc.meta.source.next : 'x', undefined);
});

test('the next line is the update build with real values, each one word, and --base is the folder it names', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  mkdirSync(path.join(cwd, 'my work'));
  cpSync(path.join(cwd, 'work', 'home.ae.aeir.json'), path.join(cwd, 'my work', 'home.ae.aeir.json'));
  const bundle = await run(['merge', '--ae', 'my work/home.ae.aeir.json', '--base', 'handoff/home-01', '-o', 'my work/home.merged.aeir.json'], cwd);
  assert.equal(bundle.code, 0, bundle.stderr);
  assert.ok(bundle.stdout.includes(`next: aeb build ae ${shellArg('my work/home.merged.aeir.json')} --update handoff/home-01 -o handoff/home-02\n`), bundle.stdout);
  const found = await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'work/m.aeir.json'], cwd);
  assert.ok(found.stdout.includes(`--update .aeb/builds/${BUILD_ID} -o handoff/home-02`), found.stdout);
});

test('--prefer takes ae or next and nothing else, and --ae and -o are required', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const bad = await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'work/m.aeir.json', '--prefer', 'both'], cwd);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /--prefer expects ae, next, got "both"/);
  assert.match((await run(['merge', '-o', 'work/m.aeir.json'], cwd)).stderr, /--ae is required/);
  assert.match((await run(['merge', '--ae', 'work/home.ae.aeir.json'], cwd)).stderr, /-o is required/);
  assert.equal(existsSync(path.join(cwd, 'work', 'm.aeir.json')), false);
});

test('P3-20: --keyed add stays refused, saying why', async () => {
  const cwd = tempDir();
  const r = await run(['merge', '--ae', 'a.json', '-o', 'b.json', '--keyed', 'add', '--json'], cwd);
  assert.equal(r.code, 2);
  const env = JSON.parse(r.stdout) as { error: { code: string; message: string } };
  assert.equal(env.error.code, 'NOT_IMPLEMENTED');
  assert.match(env.error.message, /no playhead can be read unattended and no update op carries one \(P3-20\)/);
});

test('it refuses a document that came from no export, and -o may be neither input', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const next = nextDoc(cwd);
  const wrong = await run(['merge', '--ae', next, '-o', 'work/m.aeir.json'], cwd);
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /not from After Effects: --ae takes what aeb ae ingest wrote/);
  assert.equal((await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'work/home.ae.aeir.json'], cwd)).code, 2);
  assert.equal((await run(['merge', '--ae', 'work/home.ae.aeir.json', '--next', next, '-o', next], cwd)).code, 2);
});

test('a snapshot it cannot find is a refusal that reports beside -o, keeps the rows it did not reach and writes no document', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  rmSync(path.join(cwd, '.aeb'), { recursive: true });
  rmSync(path.join(cwd, 'handoff'), { recursive: true });
  const r = await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'work/m.aeir.json'], cwd);
  assert.equal(r.code, 1);
  assert.deepEqual(rows(path.join(cwd, 'work')).filter((i) => i.level === 'error').map((i) => i.code), ['SNAPSHOT_MISSING']);
  assert.equal(third(path.join(cwd, 'work')), 'Document: `m.aeir.json`');
  assert.equal(existsSync(path.join(cwd, 'work', 'm.aeir.json')), false);
});

test('a --base of another build is BUILD_ID_MISMATCH, and a build id that is no id joins no path', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const other = tempDir();
  buildAe(exampleIr(), { out: path.join(other, 'handoff', 'other-01'), stateDir: path.join(other, '.aeb'), buildId: '01JBOTHER00000000000000000', aeTarget: '26.5' });
  const r = await run(['merge', '--ae', 'work/home.ae.aeir.json', '--base', path.join(other, 'handoff', 'other-01'), '-o', 'work/m.aeir.json'], cwd);
  assert.equal(r.code, 1);
  assert.deepEqual(rows(path.join(cwd, 'work')).filter((i) => i.level === 'error').map((i) => i.code), ['BUILD_ID_MISMATCH']);
  const doc = read<AeirProject>(cwd, 'work', 'home.ae.aeir.json');
  (doc.meta.source as { base?: string }).base = '../../secret';
  writeFileSync(path.join(cwd, 'work', 'climbing.aeir.json'), JSON.stringify(doc));
  assert.equal((await run(['merge', '--ae', 'work/climbing.aeir.json', '-o', 'work/m.aeir.json'], cwd)).code, 1);
  assert.deepEqual(rows(path.join(cwd, 'work')).filter((i) => i.level === 'error').map((i) => i.code), ['BUILD_ID_INVALID']);
});

test('a conflict is no error: exit 0, printed in full, and in merge.md with its pointer', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const ae = read<AeirProject>(cwd, 'work', 'home.ae.aeir.json');
  const take = (doc: AeirProject): { keys: Keyframe<unknown>[] } => doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:12:50')?.transform.scale as { keys: Keyframe<unknown>[] };
  (take(ae).keys[1] as Keyframe<unknown>).t = 54;
  writeFileSync(path.join(cwd, 'work', 'home.ae.aeir.json'), JSON.stringify(ae));
  const r = await run(['merge', '--ae', 'work/home.ae.aeir.json', '--next', nextDoc(cwd), '-o', 'work/m.aeir.json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /1 conflict\(s\)/);
  assert.match(r.stdout, /conflict HUMAN_KEYS_KEPT fig:12:50\/transform\/scale:/);
  assert.match(readFileSync(path.join(cwd, 'work', 'm.merge.md'), 'utf8'), /## Conflicts \(1\)[\s\S]*`fig:12:50\/transform\/scale` \| `HUMAN_KEYS_KEPT` \| ae \|/);
  assert.equal(rows(path.join(cwd, 'work')).filter((i) => i.level === 'conflict').length, 1);
});

test('P3-16: a merged document builds only with --update', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  assert.equal((await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'work/m.aeir.json'], cwd)).code, 0);
  const r = await run(['build', 'ae', 'work/m.aeir.json', '-o', 'handoff/m-01', '--json'], cwd);
  assert.equal(r.code, 1);
  assert.ok((JSON.parse(r.stdout) as { report: ReportItem[] }).report.some((i) => i.code === 'MERGED_NEEDS_UPDATE'));
  assert.equal(existsSync(path.join(cwd, 'handoff', 'm-01')), false);
});

test('P3-44, secondread [10]: aeb merge lints next at error, since a merged document reads as one from After Effects and lint eases on that', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const doc = exampleIr();
  const key = doc.comps.flatMap((c) => c.layers).flatMap((l) => (l.opacity as { keys?: { ae?: { easeIn: { influence: number }[] } }[] }).keys ?? []).find((k) => k.ae !== undefined);
  assert.ok(key?.ae);
  (key.ae.easeIn[0] as { influence: number }).influence = 0;
  mkdirSync(path.join(cwd, 'work'), { recursive: true });
  writeFileSync(path.join(cwd, 'work', 'zero.aeir.json'), JSON.stringify(doc));
  const r = await run(['merge', '--ae', 'work/home.ae.aeir.json', '--next', 'work/zero.aeir.json', '-o', 'work/home.merged.aeir.json'], cwd);
  assert.equal(r.code, 1);
  assert.ok(rows(path.join(cwd, 'work')).some((i) => i.level === 'error' && i.code === 'IR_INFLUENCE_RANGE'));
  assert.equal(existsSync(path.join(cwd, 'work', 'home.merged.aeir.json')), false);
});

test('P3-44: -o of a merge lands outside what a build wrote', async () => {
  const cwd = tempDir();
  await ingested(cwd);
  const r = await run(['merge', '--ae', 'work/home.ae.aeir.json', '-o', 'handoff/home-01/home.merged.aeir.json'], cwd);
  assert.equal(r.code, 2);
  assert.match(r.stderr, /which a build wrote and the next ingest reads/);
});
