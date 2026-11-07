// aeb ae ingest (P3-19): a document it rewrites, the search for its snapshot, and each refusal, which keeps the rows of the stages it did not reach.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { buildAe } from '../build/index.ts';
import type { AeirProject, ExportDoc, ReportItem } from '../ir/index.ts';
import { channelNames, projectWithFolders } from '../ae/test-rifx.ts';
import { FakeSession } from '../../test/fake-ae/session.ts';
import { exampleIr } from '../../test/roundtrip/helpers.ts';
import { writeReport } from './report.ts';
import { run, tempDir } from './test-util.ts';

const BUILD_ID = '01JBSESSI0N000000000000000';

interface Bundle {
  dir: string;
  exported: ExportDoc;
}

/** run.json as the run leaves it beside its export: the fake keeps its evidence on its own disk. */
function runRecord(dir: string, e: ExportDoc, buildId = BUILD_ID): void {
  const layers = Object.fromEntries(e.comps.flatMap((c) => c.layers).map((l) => [l.identity.token, { layerId: l.identity.layerId, ms: 0 }]));
  const comps = Object.fromEntries(e.comps.map((c) => [`aeb:${c.id}`, c.itemId as number]));
  writeFileSync(path.join(dir, 'EVIDENCE', 'run.json'), JSON.stringify({ buildId, layers, comps }));
}

/** A project with a build and its bundle's export on the fake, as the file channel leaves one. */
function bundled(cwd: string): Bundle {
  const res = buildAe(exampleIr(), { out: path.join(cwd, 'handoff', 'home-01'), stateDir: path.join(cwd, '.aeb'), buildId: BUILD_ID, aeTarget: '26.5' });
  const session = new FakeSession({ appVersion: '26.5' });
  session.build(res.dir);
  const exported = session.export(res.dir).export;
  runRecord(res.dir, exported);
  return { dir: res.dir, exported };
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
  const gone: ExportDoc = { ...b.exported, rootsBy: 'marker', roots: b.exported.roots?.filter((id) => id !== spinner.id) as string[], projectComps: b.exported.projectComps?.filter((c) => c.itemId !== spinner.itemId) as NonNullable<ExportDoc['projectComps']>, comps: b.exported.comps.filter((c) => c.id !== spinner.id).map((c) => (c === home ? { ...c, layers: c.layers.filter((l) => l.source?.comp !== spinner.id) } : c)) };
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
  const props = { ...strays.props, children: strays.props.children.filter((c) => c.mn !== 'ADBE Marker') };
  const held: ExportDoc = { ...b.exported, comps: b.exported.comps.map((c) => (c === home ? { ...c, layers: [{ ...strays, props, identity: { ...strays.identity, layerId: 99999, token: 'aeb:fig:99:9', name: 'Removed' } }, ...c.layers] } : c)) };
  const file = path.join(cwd, '.aeb', 'builds', BUILD_ID, 'snapshot.json');
  const snapshot = JSON.parse(readFileSync(file, 'utf8')) as { doc: AeirProject };
  const noisy = await run(['ae', 'ingest', exportFile(b, held), '-o', 'work/before.aeir.json'], cwd);
  assert.equal(noisy.code, 0, noisy.stderr);
  assert.ok(report(path.join(cwd, 'work')).some((i) => i.code === 'IDENTITY_LOW_CONFIDENCE'), 'control: unlisted, it reads as a stranger');
  // an update build's snapshot: its ancestor is next, with no merge block, and the list stands on the merged document alone (P3-2, P3-3)
  (snapshot as { ancestor?: AeirProject }).ancestor = structuredClone(snapshot.doc);
  snapshot.doc.merge = { base: 'B0', aeSha256: '', changed: {}, humanLayers: [], deletedLayers: [], removedLayers: ['fig:99:9'] };
  writeFileSync(file, JSON.stringify(snapshot));
  writeFileSync(path.join(b.dir, 'snapshot.json'), JSON.stringify(snapshot));
  assert.equal((await run(['ae', 'ingest', exportFile(b, held), '-o', 'work/x.aeir.json'], cwd)).code, 0);
  assert.deepEqual(report(path.join(cwd, 'work')).filter((i) => ['IDENTITY_LOW_CONFIDENCE', 'HUMAN_LAYER_ADDED'].includes(i.code)), []);
  const doc = JSON.parse(readFileSync(path.join(cwd, 'work', 'x.aeir.json'), 'utf8')) as AeirProject;
  assert.ok(doc.comps.flatMap((c) => c.layers).some((l) => l.id === 'fig:99:9'), 'it stands in AE, so it stands in the document');
  // a human's copy of it stands above it on a higher Layer.id, as AE duplicates (p52): the copy is the human's, and the kept id stays on the original
  const copied: ExportDoc = { ...held, comps: held.comps.map((c) => (c.name === 'Home' ? { ...c, layers: [{ ...(c.layers[0] as typeof strays), identity: { ...strays.identity, layerId: 100000, token: 'aeb:fig:99:9', name: 'Removed 2' } }, ...c.layers] } : c)) };
  assert.equal((await run(['ae', 'ingest', exportFile(b, copied), '-o', 'work/y.aeir.json'], cwd)).code, 0);
  const added = report(path.join(cwd, 'work')).filter((i) => i.code === 'HUMAN_LAYER_ADDED');
  assert.deepEqual(added.map((i) => [i.at, (i.data as { copyOf?: string }).copyOf]), [['ae:A0000000000000000000100000', 'aeb:fig:99:9']], 'one human layer, the copy, and it says whose');
  assert.deepEqual(report(path.join(cwd, 'work')).filter((i) => i.code === 'INGEST_LINT' || /no layer of the ancestor holds/.test(i.message)), []);
  const two = JSON.parse(readFileSync(path.join(cwd, 'work', 'y.aeir.json'), 'utf8')) as AeirProject;
  assert.deepEqual(two.comps.flatMap((c) => c.layers).filter((l) => l.id === 'fig:99:9').map((l) => l.name), ['Removed'], 'one fig:99:9 in the document, the original');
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

const lineOf = (p: string, n: number, total: number): string => `${p}\r#aeb-page ${n}/${total} ${crc32(p).toString(16).padStart(8, '0')}`;

test('pasted pages: the next page may stand on the trailer\'s line, which is what the exporter\'s own text gives; the crc is 8 hex and text like a trailer inside a page is no trailer', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const text = JSON.stringify(b.exported);
  const pages = [text.slice(0, 900), text.slice(900, 1800), text.slice(1800)];
  writeFileSync(path.join(cwd, 'paste.txt'), pages.map((p, i) => lineOf(p, i + 1, 3)).join(''));
  assert.equal((await run(['ae', 'ingest', 'paste.txt', '-o', 'work/x.aeir.json', '--build', path.relative(cwd, b.dir)], cwd)).code, 0, 'one line, page after page');
  const named = structuredClone(b.exported);
  (named.comps[0] as ExportDoc['comps'][number]).name = 'Home #aeb-page 9/9 cafe';
  writeFileSync(path.join(cwd, 'named.txt'), lineOf(JSON.stringify(named), 1, 1));
  assert.equal((await run(['ae', 'ingest', 'named.txt', '-o', 'work/y.aeir.json', '--build', path.relative(cwd, b.dir)], cwd)).code, 0, 'a name that reads like a trailer');
  const full = structuredClone(b.exported);
  (full.comps[0] as ExportDoc['comps'][number]).name = 'Home #aeb-page 9/9 cafecafe';
  writeFileSync(path.join(cwd, 'full.txt'), lineOf(JSON.stringify(full), 1, 1));
  assert.equal((await run(['ae', 'ingest', 'full.txt', '-o', 'work/z.aeir.json', '--build', path.relative(cwd, b.dir)], cwd)).code, 0, 'even with 8 hex');
});

test('P3-28: the run is read wherever it is, from the bundle the snapshot names, and with none reached the report says so and a missing layer is no deletion', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const home = b.exported.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
  const gone = home.layers[home.layers.length - 1] as ExportDoc['comps'][number]['layers'][number];
  const cut: ExportDoc = { ...b.exported, comps: b.exported.comps.map((c) => (c === home ? { ...c, layers: c.layers.slice(0, -1) } : c)) };
  mkdirSync(path.join(cwd, 'loose'));
  writeFileSync(path.join(cwd, 'loose', 'export-02.json'), JSON.stringify(cut));
  const beside = await run(['ae', 'ingest', 'loose/export-02.json', '-o', 'work/a.aeir.json'], cwd);
  assert.equal(beside.code, 0, beside.stderr);
  assert.ok(report(path.join(cwd, 'work')).some((i) => i.code === 'HUMAN_LAYER_DELETED' && i.at === (gone.identity.token.slice(4))), JSON.stringify(report(path.join(cwd, 'work')).map((i) => i.code)));
  const viaState = await run(['ae', 'ingest', 'loose/export-02.json', '-o', 'work/b.aeir.json', '--build', path.join('.aeb', 'builds', BUILD_ID)], cwd);
  assert.equal(viaState.code, 0, viaState.stderr);
  assert.ok(report(path.join(cwd, 'work')).some((i) => i.code === 'HUMAN_LAYER_DELETED'));
  rmSync(path.join(b.dir, 'EVIDENCE', 'run.json'));
  const blind = await run(['ae', 'ingest', 'loose/export-02.json', '-o', 'work/c.aeir.json'], cwd);
  assert.equal(blind.code, 0, blind.stderr);
  const rows = report(path.join(cwd, 'work'));
  assert.ok(rows.some((i) => i.code === 'IDENTITY_UNRECORDED' && i.level === 'warn'));
  assert.deepEqual(rows.filter((i) => i.code === 'HUMAN_LAYER_DELETED'), []);
});

test('a layer the run never built is no deletion through the run found from a loose export either', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const home = b.exported.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
  const gone = home.layers[home.layers.length - 1] as ExportDoc['comps'][number]['layers'][number];
  const file = path.join(b.dir, 'EVIDENCE', 'run.json');
  const rec = JSON.parse(readFileSync(file, 'utf8')) as { layers: Record<string, unknown> };
  rec.layers[gone.identity.token] = { layerId: 0, ms: 0, failed: { step: 'x', error: 'y', line: 1 } };
  writeFileSync(file, JSON.stringify(rec));
  mkdirSync(path.join(cwd, 'loose'));
  writeFileSync(path.join(cwd, 'loose', 'export-02.json'), JSON.stringify({ ...b.exported, comps: b.exported.comps.map((c) => (c === home ? { ...c, layers: c.layers.slice(0, -1) } : c)) }));
  assert.equal((await run(['ae', 'ingest', 'loose/export-02.json', '-o', 'work/a.aeir.json'], cwd)).code, 0);
  assert.deepEqual(report(path.join(cwd, 'work')).filter((i) => i.code === 'HUMAN_LAYER_DELETED'), []);
});

test('expected and snapshot must be one build: another build\'s expected beside this one\'s snapshot refuses', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const file = exportFile(b);
  const expected = path.join(b.dir, 'expected.export.json');
  writeFileSync(expected, JSON.stringify({ ...(JSON.parse(readFileSync(expected, 'utf8')) as ExportDoc), buildId: '01JBOTHER00000000000000000' }));
  const r = await run(['ae', 'ingest', file, '-o', 'work/x.aeir.json'], cwd);
  assert.equal(r.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['BUILD_ID_MISMATCH']);
});

test('-o may not be the snapshot or the expected export this command reads', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const file = exportFile(b);
  for (const target of [path.join('handoff', 'home-01', 'snapshot.json'), path.join('handoff', 'home-01', 'expected.export.json')]) {
    const before = readFileSync(path.join(cwd, target), 'utf8');
    assert.equal((await run(['ae', 'ingest', file, '-o', target], cwd)).code, 2, target);
    assert.equal(readFileSync(path.join(cwd, target), 'utf8'), before);
  }
});

test('an .aep cut short is refused, though its channel, which a save puts first, survives', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const whole = projectWithFolders(channelNames('export', JSON.stringify(b.exported)));
  writeFileSync(path.join(b.dir, 'EVIDENCE', 'export-02.aep'), Buffer.concat([whole, Buffer.alloc(4096)]).subarray(0, whole.length));
  const padded = Buffer.from(whole);
  padded.writeUInt32BE(whole.length + 4088, 4); // the header says there is more than the file holds
  writeFileSync(path.join(b.dir, 'EVIDENCE', 'export-03.aep'), padded);
  assert.equal((await run(['ae', 'ingest', path.join('handoff', 'home-01', 'EVIDENCE', 'export-02.aep'), '-o', 'work/a.aeir.json'], cwd)).code, 0);
  const cut = await run(['ae', 'ingest', path.join('handoff', 'home-01', 'EVIDENCE', 'export-03.aep'), '-o', 'work/b.aeir.json'], cwd);
  assert.equal(cut.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['RIFX_TRUNCATED']);
  // one byte short, inside the header's own eight (F-rifx-truncation-ignores-header)
  writeFileSync(path.join(b.dir, 'EVIDENCE', 'export-04.aep'), whole.subarray(0, whole.length - 1));
  const byte = await run(['ae', 'ingest', path.join('handoff', 'home-01', 'EVIDENCE', 'export-04.aep'), '-o', 'work/c.aeir.json'], cwd);
  assert.equal(byte.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'work')), ['RIFX_TRUNCATED']);
});

test('a split export is read from its stem, the name README-RUN prints', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const text = JSON.stringify(b.exported);
  writeFileSync(path.join(b.dir, 'EVIDENCE', 'export-02.1.aep'), projectWithFolders(channelNames('export', text.slice(0, 2000))));
  writeFileSync(path.join(b.dir, 'EVIDENCE', 'export-02.2.aep'), projectWithFolders(channelNames('export', text.slice(2000))));
  const r = await run(['ae', 'ingest', path.join('handoff', 'home-01', 'EVIDENCE', 'export-02.aep'), '-o', 'work/x.aeir.json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(readdirSync(path.join(b.dir, 'EVIDENCE')).filter((f) => f === 'export-02.aep'), []);
});

test('what is no export has a row and a report on every path: an .aep channel of the wrong shape, and a .json that is not JSON', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  mkdirSync(path.join(cwd, 'in'));
  writeFileSync(path.join(cwd, 'in', 'notdoc-01.aep'), projectWithFolders(channelNames('export', JSON.stringify({ hello: 1 }))));
  const aep = await run(['ae', 'ingest', 'in/notdoc-01.aep', '-o', 'o1/x.aeir.json'], cwd);
  assert.equal(aep.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'o1')), ['EVIDENCE_JSON_INVALID']);
  writeFileSync(path.join(cwd, 'in', 'cut.json'), JSON.stringify(b.exported).slice(0, 900));
  const cut = await run(['ae', 'ingest', 'in/cut.json', '-o', 'o2/x.aeir.json'], cwd);
  assert.equal(cut.code, 1);
  assert.deepEqual(codes(path.join(cwd, 'o2')), ['EVIDENCE_JSON_INVALID']);
  assert.equal(third(path.join(cwd, 'o2')), 'Document: `x.aeir.json`');
});

test('an ingest prints the snapshot it read, and a document that says ok validates and lints', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const r = await run(['ae', 'ingest', exportFile(b), '-o', 'work/x.aeir.json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /^snapshot: .*snapshot\.json$/m);
  assert.equal((await run(['validate', 'work/x.aeir.json'], cwd)).code, 0);
});

test('P3-44, replay [7]: -o anywhere in a bundle or under .aeb/builds is refused, and nothing there moves', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const file = exportFile(b);
  const held = path.join('.aeb', 'builds', BUILD_ID, 'snapshot.json');
  const before = readFileSync(path.join(cwd, held), 'utf8');
  for (const out of [held, path.join('.aeb', 'builds', BUILD_ID, 'x.ae.aeir.json'), 'handoff/home-01/manifest.json', 'handoff/home-01/EVIDENCE/x.ae.aeir.json', 'handoff/home-01/x.ae.aeir.json']) {
    const r = await run(['ae', 'ingest', file, '-o', out], cwd);
    assert.equal(r.code, 2, out);
    assert.match(r.stderr, /which a build wrote and the next ingest reads/, out);
  }
  assert.equal(readFileSync(path.join(cwd, held), 'utf8'), before);
  assert.equal(existsSync(path.join(cwd, 'handoff', 'home-01', 'x.ae.aeir.json')), false);
});

test('P3-44, secondread [11]: a failed ingest prints no next step', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const doc = structuredClone(b.exported);
  (doc.comps[0]?.layers[0] as { flags: { blend: string } }).flags.blend = 'NOT A BLEND';
  const r = await run(['ae', 'ingest', exportFile(b, doc, 'export-02.json'), '-o', 'work/bad.ae.aeir.json'], cwd);
  assert.equal(r.code, 1);
  assert.doesNotMatch(r.stdout, /next:/);
  assert.ok(codes(path.join(cwd, 'work')).includes('SCHEMA_INVALID'));
});

test('P3-44, secondread [8]: a fresh build of an ingested document is refused, merged or not', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  assert.equal((await run(['ae', 'ingest', exportFile(b), '-o', 'work/home.ae.aeir.json'], cwd)).code, 0);
  const r = await run(['build', 'ae', 'work/home.ae.aeir.json', '-o', 'handoff/home-02'], cwd);
  assert.equal(r.code, 1);
  assert.match(`${r.stdout}${r.stderr}`, /came from aeb ae ingest, and it builds only with --update/);
});

test('replay [11]: pages indented as a quoted mail leaves them read whole with a page that ends on a space', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const doc = structuredClone(b.exported);
  (doc.comps[0]?.layers[0] as ExportDoc['comps'][number]['layers'][number]).identity.name = 'Spinner ';
  const text = JSON.stringify(doc);
  const cut = text.indexOf('Spinner ') + 'Spinner '.length;
  const pages = [text.slice(0, cut), text.slice(cut)];
  const paste = pages.map((p, i) => `${p}\n#aeb-page ${i + 1}/2 ${crc32(p).toString(16).padStart(8, '0')}`).join('\n').split('\n').map((line) => `    ${line}`).join('\n');
  mkdirSync(path.join(b.dir, 'EVIDENCE'), { recursive: true });
  writeFileSync(path.join(b.dir, 'EVIDENCE', 'pages.txt'), paste);
  const r = await run(['ae', 'ingest', 'handoff/home-01/EVIDENCE/pages.txt', '-o', 'work/pages.ae.aeir.json'], cwd);
  assert.equal(r.code, 0, `${r.stdout}${r.stderr}`);
});

test('the printed summary and HUMAN_CHANGES count what the human did, each in its place: two layers added, one deleted', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const home = b.exported.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
  const stranger = (n: number): ExportDoc['comps'][number]['layers'][number] => {
    const l = structuredClone(home.layers[0]) as ExportDoc['comps'][number]['layers'][number];
    l.identity = { token: '', layerId: 900000 + n, name: `Mine ${n}`, comment: '' };
    l.props.children = l.props.children.filter((c) => c.mn !== 'ADBE Marker');
    return l;
  };
  const cut: ExportDoc = { ...b.exported, comps: b.exported.comps.map((c) => (c === home ? { ...c, layers: [stranger(1), stranger(2), ...c.layers.slice(0, -1)] } : c)) };
  const r = await run(['ae', 'ingest', exportFile(b, cut, 'export-02.json'), '-o', 'work/home.ae.aeir.json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /\b2 layer\(s\) added, 1 deleted, 0 moved, against build 01JBSESSI0N000000000000000/);
  const rows = report(path.join(cwd, 'work'));
  assert.match(rows.find((i) => i.code === 'HUMAN_CHANGES')?.message ?? '', /\b2 layer\(s\) added, 1 deleted, 0 moved\b/);
  assert.equal(rows.filter((i) => i.code === 'HUMAN_LAYER_ADDED').length, 2);
  assert.equal(rows.filter((i) => i.code === 'HUMAN_LAYER_DELETED').length, 1);
});

test('P3-28: the run read is this build\'s: another build\'s run is no record, beside the export or in the bundle', async () => {
  const cwd = tempDir();
  const b = bundled(cwd);
  const home = b.exported.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
  const gone = home.layers[home.layers.length - 1] as ExportDoc['comps'][number]['layers'][number];
  const cut: ExportDoc = { ...b.exported, comps: b.exported.comps.map((c) => (c === home ? { ...c, layers: c.layers.slice(0, -1) } : c)) };
  // (a) the bundle holds only another build's run: nothing on record, so a missing layer is no deletion
  runRecord(b.dir, b.exported, '01JBOTHER00000000000000000');
  assert.equal((await run(['ae', 'ingest', exportFile(b, cut, 'export-02.json'), '-o', 'work/a.aeir.json'], cwd)).code, 0);
  const a = report(path.join(cwd, 'work'));
  assert.ok(a.some((i) => i.code === 'IDENTITY_UNRECORDED' && i.level === 'warn'));
  assert.deepEqual(a.filter((i) => i.code === 'HUMAN_LAYER_DELETED'), []);
  // (b) another build's run beside a loose export says the gone layer failed, and this build's run stands in the bundle the snapshot names: the human's deletion reads
  runRecord(b.dir, b.exported);
  mkdirSync(path.join(cwd, 'loose', 'EVIDENCE'), { recursive: true });
  const layers = Object.fromEntries(b.exported.comps.flatMap((c) => c.layers).map((l) => [l.identity.token, l.identity.token === gone.identity.token ? { layerId: 0, ms: 0, failed: { step: 'x', error: 'y', line: 1 } } : { layerId: l.identity.layerId, ms: 0 }]));
  for (const dir of [path.join(cwd, 'loose'), path.join(cwd, 'loose', 'EVIDENCE')]) writeFileSync(path.join(dir, 'run.json'), JSON.stringify({ buildId: '01JBOTHER00000000000000000', layers, comps: {} }));
  writeFileSync(path.join(cwd, 'loose', 'export-04.json'), JSON.stringify(cut));
  assert.equal((await run(['ae', 'ingest', 'loose/export-04.json', '-o', 'work/b.aeir.json'], cwd)).code, 0);
  const bb = report(path.join(cwd, 'work'));
  assert.deepEqual(bb.filter((i) => i.code === 'HUMAN_LAYER_DELETED').map((i) => i.at), [gone.identity.token.slice(4)]);
  assert.deepEqual(bb.filter((i) => i.code === 'IDENTITY_UNRECORDED'), []);
});
