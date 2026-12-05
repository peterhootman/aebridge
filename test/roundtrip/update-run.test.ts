// The update's run on the fake, piece 5 (docs/dev-notes/phase3-update-plan.md): a build, export A, the ingest, the merge against a next
// Claude edited, the update bundle, and its run on the project export A was taken from; then what After Effects holds after it, read
// through export B; the refusals before the first write (P3-13); a failure taken back by one Undo, and by the close and reopen where the
// Undo leaves the sentinel (P3-75); and the animator's one Undo, which takes a good update back whole (p59).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paintsByToken, readChannelParts, walkRifx } from '../../src/ae/rifx.ts';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { unchunkOps } from '../../src/build/chunk.ts';
import { buildAe, type BuildOptions } from '../../src/build/index.ts';
import { leafAt } from '../../src/build/update.ts';
import { textDefaultRows } from '../../src/ae/text-defaults.ts';
import type { AeirProject, BuildResult, ExportDoc, ExportLayer, Layer, RawProperty, RunJson, Snapshot, UpdateOp } from '../../src/ir/types.ts';
import { ingestExport, merge } from '../../src/roundtrip/index.ts';
import { compileAe } from '../../src/shared/compile.ts';
import { FakeAe } from '../fake-ae/host.ts';
import { PropertyApi } from '../fake-ae/model/props.ts';
import { FakeSession } from '../fake-ae/session.ts';
import type { FakeAeOptions } from '../fake-ae/types.ts';
import { realToVirtual, virtualBase } from '../fake-ae/vfs.ts';
import { CORPUS_DIR, readEntry } from './corpus.ts';
import { recordsOf } from './mutate.ts';

const B1 = '01JBUPDATEBASE000000000000';
const B2 = '01JBUPDATENEXT000000000000';
const ADDED = 'cl:01JBADDED00000000000000000';
const CLOSE = 'fig:12:21', MENU = 'fig:12:20', FAB = 'fig:12:40', HERO = 'fig:12:50', TITLE = 'fig:12:12', ITEM1 = 'fig:12:34', DIM = 'cl:23HN8233W9D4WZECT0Q338VFDB', BG = 'cl:06H3R2XT058652J6W7VT5WKY6M';
const sha = (v: unknown): string => createHash('sha256').update(JSON.stringify(v)).digest('hex');
const layerOf = (d: AeirProject, id: string): Layer => d.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;

interface Round {
  s: FakeSession;
  base: string; // the base bundle, build 1
  dir: string; // the update bundle, build 2
  exportA: ExportDoc;
  /** the update bundle, built from the merge */
  update: (more?: Partial<BuildOptions>) => BuildResult;
}

/** A build of a corpus document on the fake, an animator's saved edit (ES3) where one is given, export A, the ingest, and the merge against a next Claude edited. */
function round(claude: (d: AeirProject) => void, f: (r: Round) => void, fake: FakeAeOptions = {}, entry = 'motion-example-80.json.gz', human?: string): void {
  const ir = readEntry(path.join(CORPUS_DIR, entry)).snapshot.doc;
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-update-run-'));
  try {
    const state = path.join(tmp, '.aeb');
    const res = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: state, buildId: B1, aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const s = new FakeSession({ appVersion: '26.5', failOnViolation: false, ...fake });
    s.build(res.dir);
    if (human !== undefined) s.edit(human);
    const records = recordsOf(s.export(res.dir).export);
    const x = s.export(res.dir);
    const snapshot = JSON.parse(readFileSync(path.join(res.dir, 'snapshot.json'), 'utf8')) as Snapshot;
    const expected = JSON.parse(readFileSync(path.join(res.dir, 'expected.export.json'), 'utf8')) as ExportDoc;
    const read = ingestExport(snapshot.doc, expected, x.export, paintsByToken(x.chunks), { records });
    const next = structuredClone(ir);
    claude(next);
    const merged = merge(snapshot.ancestor ?? snapshot.doc, read.doc, compileAe(next, { kindOf: trackInfoOf }), { base: snapshot.buildId, next: 'next.aeir.json', nextSha256: sha(next) }).doc;
    const dir = path.join(tmp, 'handoff', 'home-02');
    const update = (more: Partial<BuildOptions> = {}): BuildResult =>
      buildAe(merged, { out: dir, stateDir: state, buildId: B2, aeTarget: '26.5', assetRoot: tmp, planner: null, update: res.dir, updateFrom: { exportA: x.export, next }, ...more });
    f({ s, base: res.dir, dir, exportA: x.export, update });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The newest run-<nn>.aep of a bundle, read as Node reads a real one. */
function runJsonOf(s: FakeSession, bundle: string): RunJson | null {
  const v = realToVirtual(path.resolve(bundle));
  let nn = -1;
  let parts: { k: number; data: Buffer }[] = [];
  for (const f of s.fake._vfs.files()) {
    if (!f.path.startsWith(`${v}/EVIDENCE/`)) continue;
    const m = /^run-(\d{2,})(?:\.(\d+))?\.aep$/.exec(virtualBase(f.path));
    if (!m) continue;
    if (Number(m[1]) > nn) {
      nn = Number(m[1]);
      parts = [];
    }
    if (Number(m[1]) === nn) parts.push({ k: m[2] === undefined ? 0 : Number(m[2]), data: f.data });
  }
  if (parts.length === 0) return null;
  const text = readChannelParts(parts.sort((a, b) => a.k - b.k).map((p) => walkRifx(p.data)))['run']?.text;
  return text === undefined ? null : (JSON.parse(text) as RunJson);
}

/** The names of the files a bundle's EVIDENCE/ holds on the fake's disk. */
function evidenceNames(s: FakeSession, bundle: string): string[] {
  const v = `${realToVirtual(path.resolve(bundle))}/EVIDENCE/`;
  return s.fake._vfs.files().filter((f) => f.path.startsWith(v)).map((f) => f.path.slice(v.length)).sort();
}

const layerIn = (x: ExportDoc, id: string): ExportLayer => x.comps.flatMap((c) => c.layers).find((l) => l.identity.token === `aeb:${id}`) as ExportLayer;
const leafIn = (x: ExportDoc, id: string, p: readonly string[]): RawProperty | undefined => leafAt(layerIn(x, id).props, p);
const OPACITY = ['ADBE Transform Group', 'ADBE Opacity'];
const opsOf = (dir: string): UpdateOp[] => {
  const manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf8')) as { chunks: { file: string }[] };
  return unchunkOps(manifest.chunks.map((c) => readFileSync(path.join(dir, c.file), 'latin1'))).ops;
};
/** What a comp holds of a project, with the run's own bookkeeping left out: the same project reads the same. */
const held = (x: ExportDoc): string => JSON.stringify(x.comps);
/**
 * Two values the same where After Effects keeps a value as float32 (p17 b_values), and so derives the speed of a LINEAR side from float32 values
 * where the expected export takes doubles: within 1e-5 of the larger, numbers and arrays of them two deep.
 */
const sameF32 = (a: unknown, b: unknown): boolean => {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a - b) <= 1e-5 * Math.max(1, Math.abs(a), Math.abs(b));
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => sameF32(x, b[i]));
  return JSON.stringify(a) === JSON.stringify(b);
};

test('piece 5: an update writes every kind of op, saves its copy first and rewrites every aeb marker, leaving nothing of its own in the project', () => {
  round((d) => {
    layerOf(d, CLOSE).opacity = { k: 50 };
    layerOf(d, CLOSE).ae.label = 3;
    layerOf(d, CLOSE).startTime = 6;
    const fab = layerOf(d, FAB).transform.position as { keys: { t: number }[] };
    (fab.keys[fab.keys.length - 1] as { t: number }).t += 5;
    layerOf(d, HERO).transform.rotation = { k: 12 };
    ((layerOf(d, TITLE) as Extract<Layer, { kind: 'text' }>).doc as { k: { text: string } }).k.text = 'Hello again';
    delete layerOf(d, ITEM1).parent;
    const home = d.comps[0] as AeirProject['comps'][number];
    home.layers = home.layers.filter((l) => l.id !== DIM);
    home.markers = [...(home.markers ?? []), { t: 45, comment: 'beat' }];
    layerOf(d, MENU).markers = [{ t: 10, comment: 'next' }];
    const copy = structuredClone(layerOf(d, CLOSE));
    copy.id = ADDED;
    copy.name = 'Close copy';
    copy.opacity = { k: 30 };
    delete copy.ae.comment;
    home.layers.splice(1, 0, copy);
  }, (r) => {
    r.update();
    const ops = opsOf(r.dir);
    const kinds = new Set(ops.map((o) => o.op));
    for (const k of ['setStatic', 'setKeys', 'clearKeys', 'setText', 'setTiming', 'setParent', 'relabel', 'disableLayer', 'marker', 'compMarker', 'addLayer', 'setBuildId']) assert.ok(kinds.has(k as UpdateOp['op']), `the plan holds a ${k}: ${[...kinds].join(', ')}`);
    const out = r.s.build(r.dir, { unattended: true, label: 'update' });
    assert.equal(out.error, null);
    assert.match(String(out.value), /^aebridge \S+ update 01JBUPDATENEXT000000000000 of build 01JBUPDATEBASE000000000000 done; done, ops (\d+) of \1;/);
    assert.deepEqual(r.s.fake.log.violations.filter((v) => v.run === 'update'), []);
    assert.deepEqual(r.s.fake.log.internalErrors, []);
    const run = runJsonOf(r.s, r.dir) as RunJson;
    assert.deepEqual(run.update, { base: B1, ops: ops.length, done: ops.length, status: 'done', refusals: 0, before: 'EVIDENCE/before-01.aep' });
    assert.equal(run.fatal, undefined);
    assert.deepEqual(evidenceNames(r.s, r.dir), ['before-01.aep', 'run-01.aep']);
    // the project is the one export A was taken from, saved, and nothing of the run is left in it
    assert.equal(r.s.fake.project._file, `${realToVirtual(r.base)}/home.aep`);
    assert.equal(r.s.fake.project.dirty, false);
    assert.ok(!r.s.fake.project._items.some((i) => /^AEB update /.test(i._name) || /^AEB:/.test(i._name)), 'no sentinel and no channel folder stays');
    const b = r.s.export(r.dir).export;
    assert.equal(b.buildId, B2, 'every comp the exporter walks holds build 2');
    assert.equal(leafIn(b, CLOSE, OPACITY)?.value, 50);
    assert.equal(layerIn(b, CLOSE).flags.label, 3);
    assert.ok(Math.abs(layerIn(b, CLOSE).flags.startTime - 6 / 30) < 1e-6, `start ${layerIn(b, CLOSE).flags.startTime}`);
    const keys = ops.find((o): o is Extract<UpdateOp, { op: 'setKeys' }> => o.op === 'setKeys' && o.target.token === `aeb:${FAB}`) as Extract<UpdateOp, { op: 'setKeys' }>;
    const fab = leafIn(b, FAB, keys.path)?.keys ?? [];
    assert.equal(fab.length, keys.keys.length);
    keys.keys.forEach((want, i) => {
      const got = fab[i];
      assert.ok(got !== undefined && Math.abs(got.t - want.t) < 1e-6 && sameF32(got.v, want.v), `key ${i + 1}: ${JSON.stringify(got)} against ${JSON.stringify(want)}`);
      assert.deepEqual([got.ae?.interpIn, got.ae?.interpOut], [want.ae?.interpIn, want.ae?.interpOut]);
      // a LINEAR side's speed is After Effects' own, derived from what it holds (80-keys step 6), so a side is held to the plan where the run writes it
      if (want.ae?.interpIn === 'BEZIER') assert.ok(sameF32(got.ae?.easeIn?.map((e) => [e.speed, e.influence]), want.ae?.easeIn?.map((e) => [e.speed, e.influence])), `key ${i + 1} eases in`);
      if (want.ae?.interpOut === 'BEZIER') assert.ok(sameF32(got.ae?.easeOut?.map((e) => [e.speed, e.influence]), want.ae?.easeOut?.map((e) => [e.speed, e.influence])), `key ${i + 1} eases out`);
    });
    const rot = leafIn(b, HERO, ['ADBE Transform Group', 'ADBE Rotate Z']);
    assert.equal(rot?.keys, undefined, 'the keys are cleared');
    assert.equal(rot?.value, 12);
    assert.equal((leafIn(b, TITLE, ['ADBE Text Properties', 'ADBE Text Document'])?.value as { text: string }).text, 'Hello again');
    assert.equal(layerIn(b, ITEM1).flags.parent, null);
    assert.equal(layerIn(b, DIM).flags.enabled, false, 'a layer next no longer holds goes off, never away (P3-14)');
    const menu = (layerIn(b, MENU).props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty | undefined)?.value as { comment: string }[] | undefined;
    assert.ok(menu?.some((m) => m.comment === 'next'), JSON.stringify(menu));
    assert.ok((b.comps.find((c) => c.name === 'Home')?.markers ?? []).some((m) => m.comment === 'beat'));
    const added = layerIn(b, ADDED);
    assert.ok(added, 'the new layer stands');
    assert.equal(leafIn(b, ADDED, OPACITY)?.value, 30);
    assert.equal(run.layers[`aeb:${ADDED}`]?.layerId, added.identity.layerId, 'run.json records the Layer.id of what the run made (P3-28)');
    const home = b.comps.find((c) => c.name === 'Home') as ExportDoc['comps'][number];
    const at = home.layers.findIndex((l) => l.identity.token === `aeb:${ADDED}`);
    assert.equal(home.layers[at - 1]?.identity.token, `aeb:${CLOSE}`, 'directly below what next put above it');
  });
});

/** Next's edits for the tests below: a value, a label, a key list, a text and a new layer, so the run writes on every path but the rare ones. */
function someEdits(d: AeirProject): void {
  layerOf(d, CLOSE).opacity = { k: 50 };
  layerOf(d, MENU).ae.label = 5;
  const fab = layerOf(d, FAB).transform.position as { keys: { t: number }[] };
  (fab.keys[fab.keys.length - 1] as { t: number }).t += 5;
  ((layerOf(d, TITLE) as Extract<Layer, { kind: 'text' }>).doc as { k: { text: string } }).k.text = 'Hello again';
  const copy = structuredClone(layerOf(d, CLOSE));
  copy.id = ADDED;
  copy.name = 'Close copy';
  delete copy.ae.comment;
  (d.comps[0] as AeirProject['comps'][number]).layers.splice(1, 0, copy);
}

test('piece 5: the animator\'s one Undo after a good update takes it back whole, its channel and its saves included (p59)', () => {
  round(someEdits, (r) => {
    r.update();
    assert.equal(r.s.build(r.dir, { unattended: true, label: 'update' }).error, null);
    assert.equal(runJsonOf(r.s, r.dir)?.update?.status, 'done');
    r.s.edit('app.executeCommand(16);', 'animator');
    assert.equal(r.s.fake.project._file, `${realToVirtual(r.base)}/home.aep`, 'an Undo leaves the project on its file');
    assert.equal(r.s.fake.project.dirty, true, 'and dirty (p59)');
    assert.ok(!r.s.fake.project._items.some((i) => /^AEB/.test(i._name)), 'no folder of the channel comes back');
    const again = r.s.export(r.base).export;
    assert.equal(again.buildId, B1, 'build 1\'s exporter finds build 1 again');
    assert.equal(held(again), held(r.exportA));
  });
});

/** A refusal before the first write: nothing of the update stands, and the project reads as export A read it. */
function refused(r: Round, code: string, at?: RegExp): RunJson {
  const copies = evidenceNames(r.s, r.dir).filter((n) => n.startsWith('before-')).length;
  const out = r.s.build(r.dir, { unattended: true, label: 'update' });
  assert.equal(out.error, null);
  assert.match(String(out.value), new RegExp(` STOPPED at update checks: ${code}: `));
  const run = runJsonOf(r.s, r.dir) as RunJson;
  assert.ok(run, 'run.json went through the channel, in a group of its own');
  assert.equal(run.update?.status, 'refused');
  assert.equal(run.update?.done, 0);
  assert.equal(evidenceNames(r.s, r.dir).filter((n) => n.startsWith('before-')).length, copies, 'no copy: the run stopped before it');
  const rows = run.warnings.filter((w) => w.code === code);
  assert.ok(rows.length > 0, `${code} in ${JSON.stringify(run.warnings.map((w) => w.code))}`);
  if (at !== undefined) assert.ok(rows.some((w) => at.test(w.at ?? '')), JSON.stringify(rows));
  assert.equal(r.s.fake.project.dirty, false, 'the channel saved back what it changed, and nothing else changed');
  assert.ok(!r.s.fake.project._items.some((i) => /^AEB/.test(i._name)));
  return run;
}

const SAVE = 'app.project.save();';
const CLOSE_LAYER = `var i, j, c, L; for (i = 1; i <= app.project.numItems; i++) { c = app.project.item(i); if (!(c instanceof CompItem)) { continue; } for (j = 1; j <= c.numLayers; j++) { if (c.layer(j).comment.indexOf('aeb:${CLOSE}') === 0) { L = c.layer(j); } } }`;

test('piece 5: a track changed after export A refuses the whole update before the first write (UPDATE_STALE), and the human\'s value stands', () => {
  round(someEdits, (r) => {
    r.update();
    r.s.edit(`${CLOSE_LAYER} L.property('ADBE Transform Group').property('ADBE Opacity').setValue(70); ${SAVE}`, 'late');
    const run = refused(r, 'UPDATE_STALE', /^fig:12:21\/opacity$/);
    assert.match(run.warnings.find((w) => w.code === 'UPDATE_STALE')?.detail ?? '', /reads 70, and export A read 100/);
    const after = r.s.export(r.base).export;
    assert.equal(after.buildId, B1);
    assert.equal(leafIn(after, CLOSE, OPACITY)?.value, 70);
    assert.equal(layerIn(after, ADDED), undefined, 'no new layer either');
  });
});

test('piece 5: the other refusals before the first write, each with nothing written', () => {
  const cases: [string, string, string, RegExp | undefined][] = [
    ['a layer deleted after export A', `${CLOSE_LAYER} L.remove(); ${SAVE}`, 'UPDATE_TARGET_MISSING', /^fig:12:21\/opacity$/],
    ['a layer a human locked after export A', `${CLOSE_LAYER} L.locked = true; ${SAVE}`, 'UPDATE_LAYER_LOCKED', /^fig:12:21\/opacity$/],
    ['a project of another build', `var i, c, p, k; for (i = 1; i <= app.project.numItems; i++) { c = app.project.item(i); if (!(c instanceof CompItem)) { continue; } p = c.markerProperty; for (k = 1; k <= p.numKeys; k++) { if (p.keyValue(k).comment === 'aeb') { var mv = p.keyValue(k); mv.setParameters({ buildId: 'ANOTHER' }); p.setValueAtKey(k, mv); } } } ${SAVE}`, 'BUILD_ID_MISMATCH', undefined],
  ];
  for (const [what, late, code, at] of cases) {
    round(someEdits, (r) => {
      r.update();
      r.s.edit(late, 'late');
      refused(r, code, at);
      assert.ok(true, what);
    });
  }
});

test('piece 5: a project with unsaved changes is refused with no save at all (UPDATE_PROJECT_DIRTY): the reason is in a file\'s name', () => {
  round(someEdits, (r) => {
    r.update();
    r.s.edit(`${CLOSE_LAYER} L.property('ADBE Transform Group').property('ADBE Opacity').setValue(70);`, 'late');
    const saves = r.s.fake.log.saves.length;
    const out = r.s.build(r.dir, { unattended: true, label: 'update' });
    assert.match(String(out.value), / STOPPED at update checks: UPDATE_PROJECT_DIRTY: /);
    assert.equal(r.s.fake.log.saves.length, saves, 'nothing saved: a save would keep the human\'s unsaved work in places they did not choose');
    assert.equal(runJsonOf(r.s, r.dir), null);
    assert.ok(evidenceNames(r.s, r.dir).some((n) => /^stopped-\d+-UPDATE_PROJECT_DIRTY-the-open-project-holds-unsaved-changes-save-it/.test(n)), evidenceNames(r.s, r.dir).join());
    assert.equal(r.s.fake.project.dirty, true);
  });
});

test('piece 5: an update that ran refuses to run again on the same project (BUILD_ID_MISMATCH, already ran)', () => {
  round(someEdits, (r) => {
    r.update();
    assert.equal(r.s.build(r.dir, { unattended: true, label: 'update' }).error, null);
    const run = refused(r, 'BUILD_ID_MISMATCH');
    assert.match(run.warnings.find((w) => w.code === 'BUILD_ID_MISMATCH')?.detail ?? '', /this update has run on this project already/);
  });
});

/** Makes the fake's setValue throw on one value, as After Effects throws on a write it refuses mid-update. */
function failingWrite<T>(value: number, f: () => T): T {
  const proto = PropertyApi.prototype as unknown as { setValue: (v: unknown) => void };
  const plain = proto.setValue;
  proto.setValue = function (this: unknown, v: unknown): void {
    if (v === value) throw new Error('a write After Effects refused');
    plain.call(this, v);
  };
  try {
    return f();
  } finally {
    proto.setValue = plain;
  }
}

test('piece 5: an op that throws mid-update is taken back by one Undo, with every op before it, and nothing is disabled (P3-13, P3-75)', () => {
  round((d) => {
    someEdits(d);
    layerOf(d, HERO).opacity = { k: 42.5 };
  }, (r) => {
    r.update();
    const ops = opsOf(r.dir);
    const n = ops.findIndex((o) => o.op === 'setStatic' && o.target.token === `aeb:${HERO}`) + 1;
    assert.ok(n > 2, `the failing op comes after others: ${n}`);
    const out = failingWrite(42.5, () => r.s.build(r.dir, { unattended: true, label: 'update' }));
    assert.match(String(out.value), /STOPPED at update op \d+ setStatic: .*; failed, ops \d+ of \d+, taken back by undo;/);
    const run = runJsonOf(r.s, r.dir) as RunJson;
    assert.equal(run.update?.status, 'failed');
    assert.equal(run.update?.undone, 'undo');
    assert.equal(run.update?.failed?.op, n);
    assert.equal(run.update?.done, n - 1);
    assert.match(run.update?.failed?.error ?? '', /a write After Effects refused/);
    assert.ok(run.warnings.some((w) => w.code === 'UPDATE_FAILED'));
    assert.deepEqual(run.layers, {}, 'what the run added is gone, and run.json names none of it');
    assert.equal(r.s.fake.project.dirty, false);
    const after = r.s.export(r.base).export;
    assert.equal(after.buildId, B1);
    assert.equal(held(after), held(r.exportA), 'the project reads as export A read it');
  });
});

test('piece 5: where the Undo leaves the sentinel, the run closes the project without saving and opens it again (P3-75)', () => {
  round((d) => {
    someEdits(d);
    layerOf(d, HERO).opacity = { k: 42.5 };
  }, (r) => {
    r.update();
    const out = failingWrite(42.5, () => r.s.build(r.dir, { unattended: true, label: 'update' }));
    assert.match(String(out.value), /taken back by reopen/);
    const run = runJsonOf(r.s, r.dir) as RunJson;
    assert.equal(run.update?.undone, 'reopen');
    assert.ok(run.warnings.some((w) => w.code === 'UPDATE_UNDO_MISSED'));
    assert.equal(r.s.fake.project._file, `${realToVirtual(r.base)}/home.aep`);
    const after = r.s.export(r.base).export;
    assert.equal(held(after), held(r.exportA));
  }, { undoHistory: false });
});

test('piece 5: ops spread over several chunks all run, in order (P3-12)', () => {
  round((d) => {
    for (const l of d.comps.flatMap((c) => c.layers)) if ('k' in l.opacity && !l.ae.locked) l.opacity = { k: 40 };
  }, (r) => {
    r.update({ chunkBytes: 4096 });
    const manifest = JSON.parse(readFileSync(path.join(r.dir, 'manifest.json'), 'utf8')) as { chunks: unknown[] };
    assert.ok(manifest.chunks.length > 1, `${manifest.chunks.length} chunks`);
    const ops = opsOf(r.dir);
    assert.equal(r.s.build(r.dir, { unattended: true, label: 'update' }).error, null);
    const run = runJsonOf(r.s, r.dir) as RunJson;
    assert.deepEqual([run.update?.status, run.update?.done], ['done', ops.length]);
    const b = r.s.export(r.dir).export;
    for (const op of ops) if (op.op === 'setStatic') assert.equal(leafIn(b, op.target.token.slice(4), op.path)?.value, 40, op.at);
  });
});

test('piece 5: the importer\'s lock is lifted around what a lock refuses and put back, and a human\'s value under it is kept', () => {
  round((d) => {
    layerOf(d, BG).startTime = 3;
    layerOf(d, BG).opacity = { k: 60 };
  }, (r) => {
    r.update();
    const kinds = opsOf(r.dir).map((o) => [o.op, 'target' in o ? o.target.locked : undefined]);
    assert.deepEqual(kinds, [['setTiming', true], ['setStatic', true], ['setBuildId', undefined]]);
    assert.equal(r.s.build(r.dir, { unattended: true, label: 'update' }).error, null);
    assert.equal(runJsonOf(r.s, r.dir)?.update?.status, 'done');
    const b = r.s.export(r.dir).export;
    assert.equal(layerIn(b, BG).flags.locked, true, 'locked again');
    assert.ok(Math.abs(layerIn(b, BG).flags.startTime - 0.1) < 1e-6);
    assert.equal(leafIn(b, BG, OPACITY)?.value, 60);
  });
});

test('piece 5: keys go on in comp seconds where the layer stands once its timing moved, and Time Remap keys over a parked key (P3-12)', () => {
  round((d) => {
    const fab = layerOf(d, FAB);
    fab.startTime = 6;
    const keys = (fab.transform.position as { keys: { t: number }[] }).keys;
    for (const k of keys) k.t += 6;
    (keys[keys.length - 1] as { t: number }).t += 4;
    const remap = (layerOf(d, 'fig:12:60') as unknown as { timeRemap: { keys: { t: number }[] } }).timeRemap.keys;
    (remap[remap.length - 1] as { t: number }).t = 45;
  }, (r) => {
    r.update();
    const ops = opsOf(r.dir);
    const fabOps = ops.filter((o) => 'target' in o && o.target.token === `aeb:${FAB}`).map((o) => o.op);
    assert.deepEqual(fabOps.slice(0, 2), ['setTiming', 'setKeys'], 'the timing first, so the keys stand in comp seconds of the final place');
    assert.equal(r.s.build(r.dir, { unattended: true, label: 'update' }).error, null);
    assert.equal(runJsonOf(r.s, r.dir)?.update?.status, 'done');
    const b = r.s.export(r.dir).export;
    for (const op of ops) {
      if (op.op !== 'setKeys') continue;
      const got = leafIn(b, op.target.token.slice(4), op.path)?.keys ?? [];
      assert.equal(got.length, op.keys.length, op.at);
      op.keys.forEach((want, i) => assert.ok(Math.abs((got[i]?.t ?? NaN) - want.t) < 1e-6 && sameF32(got[i]?.v, want.v), `${op.at} key ${i + 1}: ${JSON.stringify(got[i]?.t)} ${JSON.stringify(got[i]?.v)} against ${want.t} ${JSON.stringify(want.v)}`));
    }
    assert.ok(ops.some((o) => o.op === 'setKeys' && o.path[o.path.length - 1] === 'ADBE Time Remapping'), 'a remap was written');
    assert.equal(layerIn(b, 'fig:12:60').flags.timeRemapEnabled ?? true, true, 'and remapping stays on');
  });
});

test('piece 5: a box resized is centred again where a build put it, and its anchor solved again as a build solves it (P3-27, 10.13)', () => {
  const BOX = 'fig:90:20';
  round((d) => {
    const doc = (layerOf(d, BOX) as Extract<Layer, { kind: 'text' }>).doc as { k: { box: { size: number[] } } };
    doc.k.box.size = [220, 80];
  }, (r) => {
    r.update();
    const op = opsOf(r.dir).find((o): o is Extract<UpdateOp, { op: 'setText' }> => o.op === 'setText' && o.target.token === `aeb:${BOX}`);
    assert.ok(op && op.place !== undefined && op.members['box'] !== undefined, JSON.stringify(op));
    assert.equal(r.s.build(r.dir, { unattended: true, label: 'update' }).error, null);
    assert.equal(runJsonOf(r.s, r.dir)?.update?.status, 'done');
    const b = r.s.export(r.dir).export;
    const doc = leafIn(b, BOX, ['ADBE Text Properties', 'ADBE Text Document'])?.value as { box: { size: number[] }; ae: { boxTextPos: number[] } };
    assert.deepEqual(doc.box.size, [220, 80]);
    assert.deepEqual(doc.ae.boxTextPos, [-110, -40], 'centred on the origin, as addBoxText puts a box');
    // next as a fresh build holds it: the bundle's expected export is next's (P3-3), and nothing of this layer is the human's
    const expected = JSON.parse(readFileSync(path.join(r.dir, 'expected.export.json'), 'utf8')) as ExportDoc;
    const anchor = ['ADBE Transform Group', 'ADBE Anchor Point'];
    assert.ok(sameF32(leafIn(b, BOX, anchor)?.value, leafIn(expected, BOX, anchor)?.value), `anchor ${JSON.stringify(leafIn(b, BOX, anchor)?.value)} against ${JSON.stringify(leafIn(expected, BOX, anchor)?.value)}`);
  }, {}, 'live-kitchen.json.gz');
});

test('piece 5: what a preset apply removes is what the apply made, never a layer that stood before it (P3-14)', () => {
  // the rule this replaced walked from the bottom and removed the first layer the run had not made, which in an update is the animator's
  const fake = new FakeAe();
  const runtime = realToVirtual(path.resolve(import.meta.dirname, '..', '..', 'runtime', 'dist', 'aeb-runtime.jsx'));
  const r = fake.run({ file: '/fake-ae-snippet/stray.jsx', label: 'stray', text: `#include "${runtime}"
    var comp = app.project.items.addComp('C', 100, 100, 1, 2, 30), names = [], i;
    comp.layers.addNull().name = "the animator's, at the bottom";
    comp.layers.addShape().name = "the animator's";
    var before = AEB.layerIdSet(comp);
    comp.layers.addShape().name = 'made by the apply';
    var removed = AEB.removeStrayLayers({}, comp, before, 2);
    for (i = 1; i <= comp.numLayers; i++) { names.push(comp.layer(i).name); }
    ({ removed: removed, names: names })` });
  assert.equal(r.error, null);
  assert.deepEqual(r.value, { removed: 1, names: ['the animator\'s', 'the animator\'s, at the bottom'] });
});

test('piece 5b: a text the update adds under a leaked panel takes none of it, and setText on a text that stands keeps a style member the human gave it that the table writes on a new one (the contract\'s addition of 2026-11-03)', () => {
  const NEW_TEXT = 'cl:01JBADDEDTEXT0000000000000';
  const DOC = ['ADBE Text Properties', 'ADBE Text Document'];
  const panel = { fauxItalic: true, horizontalScale: 0.9, fontCapsOption: 'FONT_SMALL_CAPS', spaceAfter: 6, digitSet: 'HINDI_DIGITS', firstLineIndent: 20 };
  // members the IR holds, so they merge apart from next's words (P3-73), and members AEB.TEXT_DEFAULTS writes on a new text
  const human = `var i, j, c, L; for (i = 1; i <= app.project.numItems; i++) { c = app.project.item(i); if (!(c instanceof CompItem)) { continue; } for (j = 1; j <= c.numLayers; j++) { if (c.layer(j).comment.indexOf('aeb:${TITLE}') === 0) { L = c.layer(j); } } }
    var st = L.property('ADBE Text Properties').property('ADBE Text Document'), d = st.value; d.spaceAfter = 12; d.fontCapsOption = FontCapsOption.FONT_ALL_CAPS; st.setValue(d); ${SAVE}`;
  round((d) => {
    ((layerOf(d, TITLE) as Extract<Layer, { kind: 'text' }>).doc as { k: { text: string } }).k.text = 'Hello again';
    const copy = structuredClone(layerOf(d, TITLE));
    copy.id = NEW_TEXT;
    copy.name = 'Title copy';
    delete copy.ae.comment;
    (d.comps[0] as AeirProject['comps'][number]).layers.splice(1, 0, copy);
  }, (r) => {
    r.update();
    const ops = opsOf(r.dir);
    const set = ops.find((o): o is Extract<UpdateOp, { op: 'setText' }> => o.op === 'setText' && o.target.token === `aeb:${TITLE}`);
    assert.deepEqual(Object.keys(set?.members ?? {}), ['text'], 'setText writes what next changed, and nothing of the style');
    assert.ok(ops.some((o) => o.op === 'addLayer'));
    assert.equal(r.s.build(r.dir, { unattended: true, label: 'update' }).error, null);
    assert.equal(runJsonOf(r.s, r.dir)?.update?.status, 'done');
    const b = r.s.export(r.dir).export;
    const title = leafIn(b, TITLE, DOC)?.value as { text: string; spaceAfter?: number; caps?: string };
    assert.deepEqual([title.text, title.spaceAfter, title.caps], ['Hello again', 12, 'ALL'], 'the human\'s space and caps stand beside next\'s words');
    const added = leafIn(b, NEW_TEXT, DOC)?.value as { text: string; spaceAfter?: number; caps?: string; ae: Record<string, unknown> };
    assert.equal(added.text, 'Hello again');
    // the export sends a member where it differs from AE's default, fontCapsOption always
    assert.deepEqual(textDefaultRows().filter(([m, v]) => added.ae[m] !== undefined && added.ae[m] !== v).map(([m]) => `${m} ${String(added.ae[m])}`), [], 'no member of the panel reached the new text');
    assert.deepEqual([added.spaceAfter ?? 0, added.caps ?? 'NORMAL'], [0, 'NORMAL']);
  }, { textPanel: panel }, 'motion-example-80.json.gz', human);
});
