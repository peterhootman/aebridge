// aeb ae ingest (P3-19): a document it rewrites, the search for its snapshot, and each refusal, which keeps the rows of the stages it did not reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { buildAe } from '../build/index.ts';
import type { AeirProject, ExportDoc, ReportItem } from '../ir/index.ts';
import { FakeSession } from '../../test/fake-ae/session.ts';
import { exampleIr } from '../../test/roundtrip/helpers.ts';
import { writeReport } from './report.ts';
import { run, tempDir } from './test-util.ts';

const BUILD_ID = '01JBSESSI0N000000000000000';

interface Bundle {
  dir: string;
  exported: ExportDoc;
}

/** A project with a build and its bundle's export on the fake, as the file channel leaves one. */
function bundled(cwd: string): Bundle {
  const res = buildAe(exampleIr(), { out: path.join(cwd, 'handoff', 'home-01'), stateDir: path.join(cwd, '.aeb'), buildId: BUILD_ID, aeTarget: '26.5' });
  const session = new FakeSession({ appVersion: '26.5' });
  session.build(res.dir);
  return { dir: res.dir, exported: session.export(res.dir).export };
}

function exportFile(b: Bundle, doc: ExportDoc = b.exported, name = 'export-01.json'): string {
  const file = path.join(b.dir, 'EVIDENCE', name);
  writeFileSync(file, JSON.stringify(doc));
  return path.join('handoff', 'home-01', 'EVIDENCE', path.basename(file));
}

const report = (dir: string): ReportItem[] => JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8')) as ReportItem[];
const third = (dir: string): string => readFileSync(path.join(dir, 'report.md'), 'utf8').split('\n')[2] ?? '';
const codes = (dir: string): string[] => report(dir).filter((i) => i.level === 'error').map((i) => i.code);

test('aeb ae ingest types an export: -o is a document it writes whole, and --json prints it', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const r = await run(['ae', 'ingest', exportFile(b), '-o', 'work/home.ae.aeir.json', '--json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  const doc = JSON.parse(r.stdout) as AeirProject;
  assert.equal(doc.meta.source.kind, 'ae');
  assert.deepEqual(JSON.parse(readFileSync(path.join(cwd, 'work', 'home.ae.aeir.json'), 'utf8')), doc);
  assert.equal(third(path.join(cwd, 'work')), 'Document: `home.ae.aeir.json`');
  assert.ok(report(path.join(cwd, 'work')).some((i) => i.code === 'HUMAN_CHANGES' && /^0 human change/.test(i.message)));
  const twice = await run(['ae', 'ingest', exportFile(b), '-o', 'work/home.ae.aeir.json'], cwd);
  assert.equal(twice.code, 0);
  assert.match(twice.stdout, /0 human change\(s\), 0 layer\(s\) added, 0 deleted, 0 moved, against build 01JBSESSI0N000000000000000/);
  assert.match(twice.stdout, /^next: aeb merge --ae work\/home\.ae\.aeir\.json --next <ir> -o work\/home\.merged\.aeir\.json$/m);
  assert.equal(report(path.join(cwd, 'work')).filter((i) => i.code === 'HUMAN_CHANGES').length, 1, 'rewritten: the second run replaces the first');
});

test('a finished ingest starts its document\'s report fresh, and a refusal keeps what it did not reach', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  mkdirSync(path.join(cwd, 'work'));
  writeFileSync(path.join(cwd, 'junk.json'), JSON.stringify({ aebExport: 1, comps: [] }));
  assert.equal((await run(['ae', 'ingest', 'junk.json', '-o', 'work/x.aeir.json'], cwd)).code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['EVIDENCE_JSON_INVALID']);
  assert.equal(third(path.join(cwd, 'work')), 'Document: `x.aeir.json`', 'it names the document it would have written');
  assert.equal(existsSync(path.join(cwd, 'work', 'x.aeir.json')), false);
  assert.equal((await run(['ae', 'ingest', exportFile(b), '-o', 'work/x.aeir.json'], cwd)).code, 0);
  assert.deepEqual(codes(path.join(cwd, 'work')), []);
});

test('P3-19: a finished ingest rewrites the document, so a row of another stage on it goes with the last one', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  mkdirSync(path.join(cwd, 'work'));
  const out = path.join(cwd, 'work', 'x.aeir.json');
  writeReport(path.join(cwd, 'work'), 'probe', [{ level: 'warn', code: 'X', stage: 'motion', message: 'a row of the document this replaces' }], { file: out });
  assert.equal((await run(['ae', 'ingest', exportFile(b), '-o', 'work/x.aeir.json'], cwd)).code, 0);
  assert.deepEqual(report(path.join(cwd, 'work')).filter((i) => i.stage === 'motion'), []);
});

test('with no -o nothing typed is written, and --json still answers', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const r = await run(['ae', 'ingest', exportFile(b), '--json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.equal((JSON.parse(r.stdout) as AeirProject).meta.source.kind, 'ae');
  assert.ok(!third(path.join(b.dir, 'EVIDENCE')).startsWith('Document:'));
});

test('P3-3: the bundle carries its snapshot, so an export is read on a machine with no .aeb', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const file = exportFile(b);
  rmSync(path.join(cwd, '.aeb'), { recursive: true });
  assert.equal((await run(['ae', 'ingest', file, '-o', 'work/x.aeir.json'], cwd)).code, 0);
  const far = tempDir();
  cpSync(b.dir, path.join(far, 'home-01'), { recursive: true });
  assert.equal((await run(['ae', 'ingest', path.join('home-01', 'EVIDENCE', 'export-01.json'), '-o', 'x.aeir.json'], far)).code, 0, 'moved whole, it still reads');
});

test('SNAPSHOT_MISSING refuses, from the bundle or .aeb alike, and --build names a folder', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const file = exportFile(b);
  const keep = path.join(cwd, 'kept');
  cpSync(path.join(cwd, '.aeb', 'builds', BUILD_ID), keep, { recursive: true });
  rmSync(path.join(cwd, '.aeb'), { recursive: true });
  rmSync(path.join(b.dir, 'snapshot.json'));
  rmSync(path.join(b.dir, 'expected.export.json'));
  const r = await run(['ae', 'ingest', file, '-o', 'work/x.aeir.json'], cwd);
  assert.equal(r.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['SNAPSHOT_MISSING']);
  assert.equal((await run(['ae', 'ingest', file, '-o', 'work/x.aeir.json', '--build', 'kept'], cwd)).code, 0);
  const anon = await run(['ae', 'ingest', exportFile(b, { ...b.exported, buildId: null }, 'export-02.json'), '-o', 'work/y.aeir.json'], cwd);
  assert.equal(anon.code, 1);
  assert.match(report(path.join(cwd, 'work')).find((i) => i.code === 'SNAPSHOT_MISSING')?.message as string, /names no build/);
});

test('BUILD_ID_MISMATCH: a snapshot of another build is not read; BUILD_ID_INVALID: a build id from a project file joins no path', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const other = await run(['ae', 'ingest', exportFile(b, { ...b.exported, buildId: 'ANOTHERBUILD' }), '-o', 'work/x.aeir.json', '--build', path.relative(cwd, b.dir)], cwd);
  assert.equal(other.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['BUILD_ID_MISMATCH']);
  const climbing = await run(['ae', 'ingest', exportFile(b, { ...b.exported, buildId: '../../secret' }), '-o', 'work/y.aeir.json'], cwd);
  assert.equal(climbing.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['BUILD_ID_INVALID']);
});

test('EXPORT_PARTIAL refuses only an export that stood on the active comp, or does not say, and writes no document', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const spinner = b.exported.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
  const partial: ExportDoc = { ...b.exported, roots: b.exported.roots?.filter((id) => id !== spinner.id) as string[], comps: b.exported.comps.filter((c) => c.id !== spinner.id), rootsBy: 'active' };
  const r = await run(['ae', 'ingest', exportFile(b, partial), '-o', 'work/x.aeir.json'], cwd);
  assert.equal(r.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['EXPORT_PARTIAL']);
  assert.equal(existsSync(path.join(cwd, 'work', 'x.aeir.json')), false);
  const { rootsBy: _rootsBy, ...older } = partial;
  assert.equal((await run(['ae', 'ingest', exportFile(b, older as ExportDoc), '-o', 'work/x.aeir.json'], cwd)).code, 1, 'an export older than the field says neither');
  assert.deepEqual(codes(path.join(cwd, 'work')), ['EXPORT_PARTIAL']);
});

test('P3-8: a built comp missing from an export walked by marker is gone from the project: no refusal, its layers deleted, and a row', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const spinner = b.exported.comps.find((c) => c.name === 'Spinner') as ExportDoc['comps'][number];
  const home = b.exported.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
  const gone: ExportDoc = { ...b.exported, rootsBy: 'marker', roots: b.exported.roots?.filter((id) => id !== spinner.id) as string[], comps: b.exported.comps.filter((c) => c.id !== spinner.id).map((c) => (c === home ? { ...c, layers: c.layers.filter((l) => l.source?.comp !== spinner.id) } : c)) };
  const r = await run(['ae', 'ingest', exportFile(b, gone), '-o', 'work/x.aeir.json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  const doc = JSON.parse(readFileSync(path.join(cwd, 'work', 'x.aeir.json'), 'utf8')) as AeirProject;
  assert.equal(doc.comps.some((c) => c.id === spinner.id), false, 'the comp is gone from the document too');
  const row = report(path.join(cwd, 'work')).find((i) => i.code === 'HUMAN_COMP_DELETED');
  assert.equal(row?.at, spinner.id);
  assert.ok(report(path.join(cwd, 'work')).filter((i) => i.code === 'HUMAN_LAYER_DELETED').map((i) => i.at).includes(spinner.layers[0]?.identity.token.slice(4)), 'its layers read as deleted');
  const merged = await run(['merge', '--ae', 'work/x.aeir.json', '-o', 'work/m.aeir.json', '--json'], cwd);
  assert.equal(merged.code, 0, merged.stderr);
  const m = JSON.parse(merged.stdout) as AeirProject;
  for (const l of spinner.layers) assert.ok(m.merge?.deletedLayers.includes(l.identity.token.slice(4)), l.identity.name);
  assert.equal(m.merge?.changed[spinner.id]?.result, 'ae', 'the comp stays gone');
});

test('control, P3-8: an export walked by marker that holds every comp reads nothing', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  assert.equal(b.exported.rootsBy, 'marker');
  const r = await run(['ae', 'ingest', exportFile(b), '-o', 'work/x.aeir.json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(report(path.join(cwd, 'work')).filter((i) => i.code === 'HUMAN_COMP_DELETED').length, 0);
});

test('P3-16: the layers the last merge disabled read as kept at ingest: no human row and no low confidence', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const home = b.exported.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
  const strays = home.layers[0] as ExportDoc['comps'][number]['layers'][number];
  const held: ExportDoc = { ...b.exported, comps: b.exported.comps.map((c) => (c === home ? { ...c, layers: [{ ...strays, identity: { ...strays.identity, token: 'aeb:fig:99:9', name: 'Removed' } }, ...c.layers] } : c)) };
  const file = path.join(cwd, '.aeb', 'builds', BUILD_ID, 'snapshot.json');
  const snapshot = JSON.parse(readFileSync(file, 'utf8')) as { doc: AeirProject };
  const noisy = await run(['ae', 'ingest', exportFile(b, held), '-o', 'work/before.aeir.json'], cwd);
  assert.equal(noisy.code, 0, noisy.stderr);
  assert.ok(report(path.join(cwd, 'work')).some((i) => i.code === 'IDENTITY_LOW_CONFIDENCE'), 'control: unlisted, it reads as a stranger');
  snapshot.doc.merge = { base: 'B0', aeSha256: '', changed: {}, humanLayers: [], deletedLayers: [], removedLayers: ['fig:99:9'] };
  writeFileSync(file, JSON.stringify(snapshot));
  writeFileSync(path.join(b.dir, 'snapshot.json'), JSON.stringify(snapshot));
  assert.equal((await run(['ae', 'ingest', exportFile(b, held), '-o', 'work/x.aeir.json'], cwd)).code, 0);
  assert.deepEqual(report(path.join(cwd, 'work')).filter((i) => ['IDENTITY_LOW_CONFIDENCE', 'HUMAN_LAYER_ADDED'].includes(i.code)), []);
  const doc = JSON.parse(readFileSync(path.join(cwd, 'work', 'x.aeir.json'), 'utf8')) as AeirProject;
  assert.ok(doc.comps.flatMap((c) => c.layers).some((l) => l.id === 'fig:99:9'), 'it stands in AE, so it stands in the document');
});

test('an export the schema refuses is refused here, and -o may not be the export itself', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const bad = await run(['ae', 'ingest', exportFile(b, { ...b.exported, channel: 'pigeon' } as unknown as ExportDoc), '-o', 'work/x.aeir.json'], cwd);
  assert.equal(bad.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['EVIDENCE_JSON_INVALID']);
  const file = exportFile(b);
  assert.equal((await run(['ae', 'ingest', file, '-o', file], cwd)).code, 2);
});

test('pasted pages: a page that fails its crc32 is named, and a whole paste reads as the file does', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const text = JSON.stringify(b.exported);
  const pages = [text.slice(0, 1000), text.slice(1000)];
  const line = (p: string, n: number): string => `${p}\r#aeb-page ${n}/2 ${crc32(p).toString(16).padStart(8, '0')}\r`;
  writeFileSync(path.join(cwd, 'paste.txt'), `﻿${line(pages[0] as string, 1)}\n${line(pages[1] as string, 2)}`);
  assert.equal((await run(['ae', 'ingest', 'paste.txt', '-o', 'work/x.aeir.json', '--build', path.relative(cwd, b.dir)], cwd)).code, 0);
  writeFileSync(path.join(cwd, 'paste.txt'), `${line(pages[0] as string, 1).replace(/^./, '[')}\n${line(pages[1] as string, 2)}`);
  assert.equal((await run(['ae', 'ingest', 'paste.txt', '-o', 'work/y.aeir.json'], cwd)).code, 1);
  const row = report(path.join(cwd, 'work')).find((i) => i.code === 'CHECKSUM_MISMATCH');
  assert.equal((row?.data as { page: number }).page, 1);
});
