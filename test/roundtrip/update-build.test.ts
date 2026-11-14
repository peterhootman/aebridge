// buildAe's update path, piece 3 (docs/dev-notes/phase3-update-plan.md): a build on the fake, a human's edit, the export, the ingest, the merge against
// an edited next, and the update bundle that comes out: its files, its chunks of ops, its snapshot, and every refusal before a file is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paintsByToken } from '../../src/ae/rifx.ts';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { BuildError, buildAe, type BuildOptions } from '../../src/build/index.ts';
import { unchunkOps } from '../../src/build/chunk.ts';
import { toBuildDoc } from '../../src/build/build-doc.ts';
import { expectedExport } from '../../src/build/expected.ts';
import type { AeirProject, ExportDoc, Layer, Snapshot, UpdateOp } from '../../src/ir/types.ts';
import { ingestExport, merge } from '../../src/roundtrip/index.ts';
import { compileAe } from '../../src/shared/compile.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { CORPUS_DIR, readEntry } from './corpus.ts';
import { recordsOf } from './mutate.ts';

const B1 = '01JBUPDATEBASE000000000000';
const B2 = '01JBUPDATENEXT000000000000';
const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const layerOf = (d: AeirProject, id: string): Layer => d.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;

interface Round {
  tmp: string;
  base: string; // the base bundle
  state: string;
  snapshot: Snapshot;
  exportA: ExportDoc;
  next: AeirProject;
  merged: AeirProject;
}

/** A build of a corpus document on the fake, a human's edit in it, export A, the ingest, and the merge against a next Claude edited. */
function round(human: string, claude: (d: AeirProject) => void, f: (r: Round) => void): void {
  const ir = readEntry(path.join(CORPUS_DIR, 'motion-example-80.json.gz')).snapshot.doc;
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-update-'));
  try {
    const state = path.join(tmp, '.aeb');
    const res = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: state, buildId: B1, aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const s = new FakeSession({ appVersion: '26.5', failOnViolation: false });
    s.build(res.dir);
    const records = recordsOf(s.export(res.dir).export);
    if (human !== '') s.edit(human);
    const x = s.export(res.dir);
    const snapshot = JSON.parse(readFileSync(path.join(res.dir, 'snapshot.json'), 'utf8')) as Snapshot;
    const expected = JSON.parse(readFileSync(path.join(res.dir, 'expected.export.json'), 'utf8')) as ExportDoc;
    const read = ingestExport(snapshot.doc, expected, x.export, paintsByToken(x.chunks), { records });
    const next = structuredClone(ir);
    claude(next);
    // as aeb merge does: next through the compile (and, with a planner, the plan) a build gives it, its hash before
    const merged = merge(snapshot.ancestor ?? snapshot.doc, read.doc, compileAe(next, { kindOf: trackInfoOf }), { base: snapshot.buildId, next: 'next.aeir.json', nextSha256: sha(next) }).doc;
    f({ tmp, base: res.dir, state, snapshot, exportA: x.export, next, merged });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const update = (r: Round, more: Partial<BuildOptions> = {}): ReturnType<typeof buildAe> =>
  buildAe(r.merged, { out: path.join(r.tmp, 'handoff', 'home-02'), stateDir: r.state, buildId: B2, aeTarget: '26.5', assetRoot: r.tmp, planner: null, update: r.base, updateFrom: { exportA: r.exportA, next: r.next }, ...more });

const refusal = (fn: () => unknown): { code: string; message: string } => {
  try {
    fn();
  } catch (err) {
    if (err instanceof BuildError) return { code: err.code, message: err.message };
    throw err;
  }
  throw new Error('no refusal');
};

const FIND = (id: string): string => `var i, j, c, L; for (i = 1; i <= app.project.numItems; i++) { c = app.project.item(i); if (!(c instanceof CompItem)) { continue; } for (j = 1; j <= c.numLayers; j++) { if (c.layer(j).comment.indexOf('aeb:${id}') >= 0) { L = c.layer(j); } } }`;
const CLOSE = 'fig:12:21', MENU = 'fig:12:20';

test('piece 3: the update bundle holds the plan in chunks, its entry, the exporter of build 2, REPORT.md with every op, and a snapshot of the merged document over next', () => {
  // the human fades Menu to 70, next fades Close to 50
  round(`${FIND(MENU)} L.property('ADBE Transform Group').property('ADBE Opacity').setValue(70);`, (d) => void (layerOf(d, CLOSE).opacity = { k: 50 }), (r) => {
    const res = update(r);
    const dir = path.join(r.tmp, 'handoff', 'home-02');
    assert.equal(res.dir, dir);
    assert.equal(res.buildId, B2);
    assert.equal(res.entry, path.join(dir, 'home-update.jsx'));
    const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as { mode: string; base: { buildId: string; bundle: string }; entry: string; ops: Record<string, number>; chunks: { file: string }[] };
    assert.deepEqual([manifest.mode, manifest.base, manifest.entry], ['update', { buildId: B1, bundle: '../home-01' }, 'home-update.jsx']);
    assert.deepEqual(manifest.ops, { setStatic: 1, setBuildId: 1 });
    assert.match(readFileSync(path.join(dir, 'home.manifest.jsx'), 'latin1'), /mode: 'update'|"mode": ?"update"|mode:\s*"update"/);
    assert.match(readFileSync(path.join(dir, 'aeb-export.config.jsx'), 'latin1'), new RegExp(B2));
    for (const f of ['home-update.jsx', 'aeb-export.jsx', 'README-RUN.txt', 'EVIDENCE/README.txt', 'lib/aeb-runtime.jsx']) assert.ok(existsSync(path.join(dir, f)), f);
    // the ops, in their chunks, as the runtime assembles them
    const chunks = manifest.chunks.map((c) => readFileSync(path.join(dir, c.file), 'latin1'));
    const { header, ops } = unchunkOps(chunks);
    assert.equal(header['buildId'], B2);
    assert.deepEqual(ops.map((o) => o.op), ['setStatic', 'setBuildId']);
    const op = ops[0] as Extract<UpdateOp, { op: 'setStatic' }>;
    assert.deepEqual([op.at, op.value, op.target.token], [`${CLOSE}/opacity`, 50, `aeb:${CLOSE}`]);
    assert.deepEqual(ops[1], { op: 'setBuildId', value: B2 });
    // REPORT.md says the plan before anything runs
    const report = readFileSync(path.join(dir, 'REPORT.md'), 'utf8');
    assert.match(report, /^# Update home \(01JBUPDATENEXT000000000000\)/);
    assert.match(report, /Updates build `01JBUPDATEBASE000000000000`/);
    assert.match(report, /\| 1 \| Close \| `fig:12:21\/opacity` \| 50 \|/);
    assert.match(report, /^- Once it has run, one Edit > Undo in After Effects takes the whole update back\.$/m);
    assert.doesNotMatch(report, /NOT RUNNABLE/);
    // the snapshot: the merged document as doc, next as the ancestor, the ids export A read; expected.export.json is the ancestor's, build 2's
    const snap = JSON.parse(readFileSync(res.snapshot, 'utf8')) as Snapshot;
    assert.equal(snap.buildId, B2);
    assert.ok(snap.doc.merge !== undefined, 'doc is the merged document');
    assert.equal((layerOf(snap.ancestor as AeirProject, CLOSE).opacity as { k: number }).k, 50, 'the ancestor is next');
    assert.deepEqual(snap.ids, r.merged.meta.source.kind === 'ae' ? r.merged.meta.source.ids : undefined);
    const expected = JSON.parse(readFileSync(path.join(dir, 'expected.export.json'), 'utf8')) as ExportDoc;
    assert.equal(expected.buildId, B2);
    const ancestor = compileAe(r.next, { kindOf: trackInfoOf });
    ancestor.meta.buildId = B2;
    ancestor.meta.aeTarget = '26.5';
    assert.deepEqual(expected, expectedExport(toBuildDoc(ancestor, { buildId: B2, allowExpressions: false }), { os: 'mac', aeTarget: '26.5', assumeDefaults: false }), 'the expected export of next as a fresh build of it');
    assert.deepEqual(JSON.parse(readFileSync(path.join(dir, 'snapshot.json'), 'utf8')).buildId, B2, 'and the bundle carries its portable copy');
    assert.ok(existsSync(path.join(r.state, 'builds', B2, 'expected.export.json')));
  });
});

test('piece 3: ops spread across chunks under a small budget, and come back whole in order', () => {
  round('', (d) => {
    for (const l of d.comps.flatMap((c) => c.layers)) if ('k' in l.opacity) l.opacity = { k: 40 };
  }, (r) => {
    const res = update(r, { chunkBytes: 4096 });
    const manifest = JSON.parse(readFileSync(path.join(res.dir, 'manifest.json'), 'utf8')) as { chunks: { file: string }[]; ops: Record<string, number> };
    assert.ok(manifest.chunks.length > 1, `${manifest.chunks.length} chunks`);
    const texts = manifest.chunks.map((c) => readFileSync(path.join(res.dir, c.file), 'latin1'));
    for (const [i, text] of texts.entries()) if (i > 0) assert.ok(text.length <= 4096 || (text.match(/"op"|op:/g) ?? []).length <= 1, `chunk ${i} keeps the budget or holds one op`);
    const { ops } = unchunkOps(texts);
    assert.equal(ops.length, Object.values(manifest.ops).reduce((a, b) => a + b, 0));
    assert.equal(ops[ops.length - 1]?.op, 'setBuildId');
    assert.ok(ops.slice(0, -1).every((o) => o.op === 'setStatic'));
  });
});

test('piece 3: an update refuses before writing anything when what it was handed is not what the merge read', () => {
  round('', (d) => void (layerOf(d, CLOSE).opacity = { k: 50 }), (r) => {
    const out = path.join(r.tmp, 'handoff', 'home-02');
    const cases: [string, () => unknown, string][] = [
      ['no merge', () => buildAe(r.snapshot.doc, { out, stateDir: r.state, planner: null, update: r.base, updateFrom: { exportA: r.exportA, next: r.next } }), 'MERGE_REQUIRED'],
      ['another export', () => update(r, { updateFrom: { exportA: { ...r.exportA, comps: r.exportA.comps.slice(1) }, next: r.next } }), 'UPDATE_INPUT_CHANGED'],
      ['next edited since the merge', () => update(r, { updateFrom: { exportA: r.exportA, next: { ...r.next, meta: { ...r.next.meta, name: 'edited' } } } }), 'UPDATE_INPUT_CHANGED'],
      ['no next', () => update(r, { updateFrom: { exportA: r.exportA, next: null } }), 'UPDATE_INPUT_MISSING'],
      ['a base with no manifest', () => update(r, { update: r.tmp }), 'UPDATE_INPUT_MISSING'],
      ['a merge of another build', () => buildAe({ ...r.merged, merge: { ...(r.merged.merge as NonNullable<AeirProject['merge']>), base: 'ANOTHER' } }, { out, stateDir: r.state, planner: null, update: r.base, updateFrom: { exportA: r.exportA, next: r.next } }), 'BUILD_ID_MISMATCH'],
    ];
    for (const [what, fn, code] of cases) {
      assert.equal(refusal(fn).code, code, what);
      assert.ok(!existsSync(out), `${what}: nothing written`);
    }
  });
});

test('piece 3: a plan that refuses writes no bundle, and its code is the refusal\'s', () => {
  // next keys a path with a key of 2 vertices after one of 4: p51
  round('', (d) => {
    const item = (layerOf(d, CLOSE) as unknown as { contents: { items: { path: { k?: { closed: boolean; v: number[][]; i: number[][]; o: number[][] }; keys?: unknown[] } }[] }[] }).contents[0]!.items[0]!;
    const p = item.path.k as { closed: boolean; v: number[][]; i: number[][]; o: number[][] };
    item.path = { keys: [{ t: 0, v: p }, { t: 15, v: { closed: p.closed, v: p.v.slice(0, 2), i: p.i.slice(0, 2), o: p.o.slice(0, 2) } }] };
  }, (r) => {
    const out = path.join(r.tmp, 'handoff', 'home-02');
    const why = refusal(() => update(r, { force: true }));
    assert.equal(why.code, 'UPDATE_PATH_KEY_REWRITTEN');
    assert.ok(!existsSync(out));
    assert.ok(!existsSync(path.join(r.state, 'builds', B2)));
  });
});

test('piece 3: a fresh build of a merged document still refuses (P3-16), and an update of it names no entry of a fresh build', () => {
  round('', (d) => void (layerOf(d, CLOSE).opacity = { k: 50 }), (r) => {
    const out = path.join(r.tmp, 'handoff', 'fresh');
    assert.equal(refusal(() => buildAe(r.merged, { out, stateDir: r.state, planner: null })).code, 'MERGED_NEEDS_UPDATE');
    const res = update(r);
    assert.ok(!readdirSync(res.dir).includes('home.jsx'), 'the entry is home-update.jsx alone');
  });
});
