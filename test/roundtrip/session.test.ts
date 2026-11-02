// What a human does in After Effects, read back on the fake: build, edit, export, ingest on one project (FakeSession). The rules these lean on are
// p41's, each a trap row of test/fake-ae/traps.json, and the live run of the stage reads the same edits on real AE.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { paintsByToken } from '../../src/ae/rifx.ts';
import { validate, validateContract, type AeirProject, type ExportDoc, type Layer, type Snapshot } from '../../src/ir/index.ts';
import { readExport, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { exampleIr } from './helpers.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { editScript, type Edits } from './edit-script.ts';

interface Run {
  dir: string;
  snapshot: Snapshot;
  expected: ExportDoc;
  session: FakeSession;
  tmp: string;
}

function built(doc: AeirProject = exampleIr()): Run {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-session-'));
  const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBSESSI0N000000000000000', aeTarget: '26.5' });
  const session = new FakeSession({ appVersion: '26.5' });
  session.build(res.dir);
  return { dir: res.dir, snapshot: JSON.parse(readFileSync(path.join(res.dir, 'snapshot.json'), 'utf8')) as Snapshot, expected: JSON.parse(readFileSync(path.join(res.dir, 'expected.export.json'), 'utf8')) as ExportDoc, session, tmp };
}

function read(run: Run): { r: ReadExportResult; e: ExportDoc } {
  const x = run.session.export(run.dir);
  assert.deepEqual(validateContract('ExportDoc', x.export), []);
  return { r: readExport(run.snapshot.doc, run.expected, x.export, paintsByToken(x.chunks)), e: x.export };
}

function withRun(f: (run: Run) => void, doc?: AeirProject): void {
  const run = built(doc);
  try {
    f(run);
  } finally {
    rmSync(run.tmp, { recursive: true, force: true });
  }
}

const edit = (run: Run, edits: Edits): unknown => run.session.edit(editScript(edits));
const pointers = (r: ReadExportResult): string[] => r.changes.map((c) => `${c.id}${c.pointer}`);
const layerOf = (doc: AeirProject, id: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const compOf = (doc: AeirProject, id: string): string => doc.comps.find((c) => c.layers.some((l) => l.id === id))?.id as string;

test('the control on the fake: an untouched build reads nothing', () => {
  withRun((run) => {
    const { r, e } = read(run);
    assert.deepEqual(r.changes, []);
    assert.deepEqual(r.added, []);
    assert.deepEqual(e.roots?.slice().sort(), run.snapshot.build.comps.map((c) => c.id).sort(), 'every comp of the build is a root');
    assert.deepEqual(r.doc.comps, run.snapshot.doc.comps);
  });
});

test('a rename and a static move are one change each, and keep what they did not touch', () => {
  withRun((run) => {
    assert.equal(edit(run, { rename: { token: 'aeb:fig:12:50', to: 'Hero, renamed' }, move: { token: 'aeb:fig:12:21', by: [40, -12] } }), 'rename, move');
    const { r } = read(run);
    assert.deepEqual(pointers(r), ['fig:12:21/transform/position', 'fig:12:50/name']);
    const hero = layerOf(r.doc, 'fig:12:50');
    assert.equal(hero.name, 'Hero, renamed');
    assert.equal(hero.figmaName, 'Hero', 'a rename keeps what Figma called it (11.2)');
    assert.deepEqual(hero.transform, layerOf(run.snapshot.doc, 'fig:12:50').transform);
    const was = layerOf(run.snapshot.doc, 'fig:12:21').transform.position as { k: number[] };
    assert.deepEqual((layerOf(r.doc, 'fig:12:21').transform.position as { k: number[] }).k, [(was.k[0] as number) + 40, (was.k[1] as number) - 12], 'in the IR\'s two elements');
  });
});

test('a human shape is an IR layer: typed where the union holds it, its export in extra, an ae: id that the next export reads again', () => {
  withRun((run) => {
    edit(run, { addShape: { comp: 'aeb:fig:12:1', name: 'Human shape' } });
    const { r, e } = read(run);
    assert.equal(r.added.length, 1);
    const id = r.added[0]?.id as string;
    assert.match(id, /^ae:[0-9A-Z]{26}$/);
    const l = layerOf(r.doc, id);
    assert.equal(l.kind, 'shape');
    assert.equal(l.createdBy?.stage, 'ae');
    assert.equal(l.extra?.length, 1);
    assert.equal(r.doc.comps[0]?.layers[0]?.id, id, 'where AE holds it, on top');
    const contents = (l as Extract<Layer, { kind: 'shape' }>).contents;
    assert.deepEqual(contents.map((c) => c.kind), ['group']);
    assert.deepEqual((contents[0] as { items: { kind: string }[] }).items.map((c) => c.kind), ['rect', 'fill']);
    assert.deepEqual(validate(r.doc, 'ae'), []);
    assert.equal(e.comps[0]?.layers[0]?.identity.token, `aeb:${id}`, 'the token is written back');
    const again = read(run);
    assert.deepEqual(again.r.added.map((a) => a.id), [id], 'the second export reads the same id, since the mint was written back');
    assert.equal(again.e.comps[0]?.layers[0]?.identity.copyOf, undefined);
  });
});

test('P3-23: a duplicate is the human\'s, minted with copyOf, and the original keeps its token and its keys', () => {
  withRun((run) => {
    edit(run, { duplicate: { token: 'aeb:fig:12:40' } });
    const { r, e } = read(run);
    const home = e.comps.find((c) => c.id === 'fig:12:1') as ExportDoc['comps'][number];
    const copies = home.layers.filter((l) => l.identity.copyOf !== undefined);
    assert.deepEqual(copies.map((l) => [l.identity.copyOf, l.identity.name]), [['aeb:fig:12:40', 'Fab 2']]);
    const original = home.layers.find((l) => l.identity.token === 'aeb:fig:12:40');
    assert.ok(original && original.identity.layerId < (copies[0] as ExportDoc['comps'][number]['layers'][number]).identity.layerId, 'the lowest id keeps the token');
    assert.deepEqual(r.added.map((a) => a.copyOf), ['aeb:fig:12:40']);
    assert.deepEqual(r.changes, [], 'the original did not change');
    assert.ok(r.items.some((i) => i.code === 'HUMAN_LAYER_ADDED' && /a copy of aeb:fig:12:40/.test(i.message)));
    assert.ok(!r.items.some((i) => i.code === 'IDENTITY_LOW_CONFIDENCE'), 'a copy says what it copied, so nobody guesses');
  });
});

test('P3-7: a precompose keeps every moved layer by token, in its new comp, and the comp it copied keeps its own', () => {
  withRun((run) => {
    edit(run, { precompose: { tokens: ['aeb:fig:12:50', 'aeb:fig:12:21'], name: 'Pre Hero' } });
    const { r, e } = read(run);
    const made = e.comps.filter((c) => c.copyOf !== undefined);
    assert.deepEqual(made.map((c) => [c.name, c.copyOf]), [['Pre Hero', 'fig:12:1']], 'the new comp held the old one\'s comment and is minted');
    assert.match(made[0]?.id as string, /^ae:[0-9A-Z]{26}$/);
    assert.ok(e.roots?.includes(made[0]?.id as string), 'a copy\'s aeb marker stays, so it is walked and reported');
    assert.deepEqual(r.moved.map((m) => [m.id, m.from, m.to]).sort(), [['fig:12:21', 'fig:12:1', made[0]?.id], ['fig:12:50', 'fig:12:1', made[0]?.id]]);
    assert.deepEqual(r.deleted, [], 'a layer in a new comp is no deletion');
    assert.equal(compOf(r.doc, 'fig:12:50'), made[0]?.id);
    assert.equal(r.added.length, 1, 'the layer a precompose leaves');
    const left = layerOf(r.doc, r.added[0]?.id as string);
    assert.equal(left.kind, 'precomp');
    assert.equal((left as Extract<Layer, { kind: 'precomp' }>).comp, made[0]?.id);
    assert.deepEqual(validate(r.doc, 'ae'), []);
  });
});

test('P3-8: a precomp left open still exports the whole build, and an export of one comp alone says what it missed', () => {
  withRun((run) => {
    edit(run, { precompose: { tokens: ['aeb:fig:12:50'], name: 'Open', open: true } });
    const { r, e } = read(run);
    assert.equal(e.buildId, run.snapshot.buildId);
    assert.ok(e.comps.some((c) => c.id === 'fig:12:1'), 'the main comp, with the new one in the viewer');
    assert.deepEqual(r.deleted, []);
    assert.deepEqual(r.missingRoots, []);
    const partial: ExportDoc = { ...e, rootsBy: 'active', roots: [made(e)], comps: e.comps.filter((c) => c.id === made(e)) };
    const cut = readExport(run.snapshot.doc, run.expected, partial);
    assert.ok(cut.missingRoots.includes('fig:12:1'));
    assert.deepEqual(cut.deleted, [], 'a comp nothing walked says nothing about its layers');
    assert.ok(cut.uncompared.some((u) => /was not walked/.test(u.reason)));
  });
  function made(e: ExportDoc): string {
    return e.comps.find((c) => c.copyOf !== undefined)?.id as string;
  }
});

test('P3-8, real comp deletion on the fake: the export finds the rest by marker, and the deleted comp is the human\'s, not a refusal', () => {
  withRun((run) => {
    run.session.edit(`var i, j, spinner = null, home = null;
      for (i = 1; i <= app.project.numItems; i++) {
        if (app.project.item(i) instanceof CompItem) {
          if (app.project.item(i).name === 'Spinner') { spinner = app.project.item(i); }
          if (app.project.item(i).name === 'Home') { home = app.project.item(i); }
        }
      }
      for (j = home.numLayers; j > 0; j--) { if (home.layer(j).source === spinner) { home.layer(j).remove(); } }
      spinner.remove();`);
    const { r, e } = read(run);
    assert.equal(e.rootsBy, 'marker');
    assert.deepEqual(r.missingRoots, []);
    assert.ok(r.items.some((i) => i.code === 'HUMAN_COMP_DELETED'));
    assert.ok(r.deleted.includes('fig:I12:60;12:63'), 'a layer of the comp');
    assert.ok(r.deleted.includes('fig:12:60'), 'and the precomp layer that showed it, which went with it');
    assert.equal(r.doc.comps.some((c) => c.name === 'Spinner'), false);
    assert.deepEqual(validate(r.doc, 'ae').filter((i) => i.level === 'error'), []);
  });
});

test('P3-10: a slide is one change to startTime, its keys, markers and in and out points go with it and its provenance with them', () => {
  withRun((run) => {
    edit(run, { slide: { token: 'aeb:fig:12:34', by: 0.5 } });
    const { r } = read(run);
    assert.deepEqual(pointers(r), ['fig:12:34/startTime']);
    const was = layerOf(run.snapshot.doc, 'fig:12:34'), now = layerOf(r.doc, 'fig:12:34');
    assert.equal(now.startTime, was.startTime + 15);
    assert.equal(now.inPoint, was.inPoint + 15, 'in and out are comp frames (3.1), and AE moved them');
    assert.equal(now.outPoint, was.outPoint + 15);
    const keys = (l: Layer): number[] => (l.transform.scale as { keys: { t: number }[] }).keys.map((k) => k.t);
    assert.deepEqual(keys(now), keys(was).map((t) => t + 15));
    assert.equal((now.transform.scale as { baked?: unknown }).baked, undefined, 'what `baked` says of the old frames goes');
    assert.equal((now.transform.scale as { owner?: string }).owner, (was.transform.scale as { owner?: string }).owner, 'and the track is not the human\'s for that');
  });
});

test('a changed track loses its provenance and is the human\'s, with its speeds in IR units', () => {
  withRun((run) => {
    run.session.edit(`
      var comp = app.project.item(1), i, j, p;
      for (i = 1; i <= app.project.numItems; i++) {
        if (!(app.project.item(i) instanceof CompItem)) { continue; }
        for (j = 1; j <= app.project.item(i).numLayers; j++) {
          if (app.project.item(i).layer(j).comment.indexOf('aeb:fig:12:34') === 0) { p = app.project.item(i).layer(j).property('ADBE Transform Group').property('ADBE Scale'); }
        }
      }
      p.setValueAtKey(1, [120, 120, 100]);`);
    const { r } = read(run);
    assert.deepEqual(pointers(r), ['fig:12:34/transform/scale']);
    const scale = layerOf(r.doc, 'fig:12:34').transform.scale as { keys: unknown[]; owner?: string; baked?: unknown; authored?: unknown };
    assert.equal(scale.owner, 'human');
    assert.equal(scale.baked, undefined);
    assert.equal(scale.authored, undefined);
    assert.deepEqual((scale.keys[0] as { v: number[] }).v, [120, 120], 'the IR\'s two elements');
    const untouched = layerOf(r.doc, 'fig:12:34').transform.rotation;
    assert.deepEqual(untouched, layerOf(run.snapshot.doc, 'fig:12:34').transform.rotation);
  });
});

test('source.kind ae walks back to Figma: a document read from an export keeps the fileKey and is not a scene to run a script on', () => {
  withRun((run) => {
    const { r } = read(run);
    const source = r.doc.meta.source as Extract<AeirProject['meta']['source'], { kind: 'ae' }>;
    assert.equal(source.kind, 'ae');
    assert.equal(source.base, run.snapshot.buildId);
    assert.deepEqual(source.from, run.snapshot.doc.meta.source);
  });
});
