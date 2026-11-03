// Two scripted edits read on real After Effects 26.5 (the live run of 2026-11-02, test/fixtures/export-corpus/edited), and the same script on the fake: the fake's model of each edit is held to
// the export no fake wrote, by token, since ids are another run's numbers. Between them they hold a rename, a static move, an added shape, a duplicate, a precompose with moveAllAttributes true, a copy
// then a precompose of the original, a Fill and Stroke swap, an effect off, a text stroke and a note over, before, after and above a token (edit-script.ts, P3-22).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { validateContract, type AeirProject, type ExportDoc, type IdMap, type Layer, type Snapshot } from '../../src/ir/index.ts';
import { ingestExport, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { paintsByToken } from '../../src/ae/rifx.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';
import { editOnFake, LIVE_CARD, LIVE_SECTION7, type Edits } from './edit-script.ts';
import { recordsOf } from './mutate.ts';

const live = (name: string): { e: CorpusEntry; r: ReadExportResult } => {
  const e = readEntry(path.join(CORPUS_DIR, 'edited', `${name}.json.gz`));
  return { e, r: ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, { records: e.records as IdMap, ...(e.solved !== undefined ? { solved: e.solved } : {}) }) };
};

/** The same edit on the fake, from the same document. */
function onFake(doc: AeirProject, edits: Edits): ReadExportResult {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-live-edit-'));
  try {
    const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'x-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBL1VEED1T0000000000000A', aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const session = new FakeSession({ appVersion: '26.5', failOnViolation: false });
    session.build(res.dir);
    const records = recordsOf(session.export(res.dir).export);
    editOnFake(session, edits);
    const x = session.export(res.dir);
    const read = <T>(f: string): T => JSON.parse(readFileSync(path.join(res.dir, f), 'utf8')) as T;
    return ingestExport(read<Snapshot>('snapshot.json').doc, read<ExportDoc>('expected.export.json'), x.export, paintsByToken(x.chunks), { records });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** What a read says, in terms two runs share: tokens, pointers and names, never a Layer.id. */
function byToken(r: ReadExportResult): unknown {
  const named = (id: string): string => r.doc.comps.flatMap((c) => c.layers).find((l) => l.id === id)?.name ?? r.doc.comps.find((c) => c.id === id)?.name ?? id;
  const shown = (id: string): string => (id.startsWith('ae:') ? named(id) : id);
  return {
    changes: r.changes.map((c) => `${shown(c.id)}${c.pointer}`).sort(),
    moved: r.moved.map((m) => [m.id, shown(m.from), shown(m.to)]).sort(),
    added: r.added.map((a) => [named(a.id), a.copyOf ?? null]).sort(),
    deleted: [...r.deleted].sort(),
    rows: r.items.filter((i) => i.level === 'warn' || i.level === 'error').map((i) => i.code).sort(),
  };
}

for (const [name, edits, wantChanges] of [
  ['live-section7', LIVE_SECTION7, ['fig:12:21/transform/position', 'fig:12:34/ae/comment', 'fig:12:50/name']],
  ['live-ui-card', LIVE_CARD, ['fig:6:35/ae/comment', 'fig:6:37/contents/0/items', 'fig:6:38/ae/comment', 'fig:6:41/ae/comment', 'fig:6:44/ae/comment', 'fig:6:46/parent', 'fig:6:46/transform/position', 'fig:6:52/doc', 'fig:6:56/effects/0/enabled', 'fig:6:7/transform/position', 'fig:6:8/name']],
] as const) {
  test(`${name}: the export of the edited project is inside its schema, walks every root, and every edit reads on its pointer and nothing else does`, () => {
    const { e, r } = live(name);
    assert.deepEqual(validateContract('ExportDoc', e.export), []);
    assert.deepEqual(r.missingRoots, []);
    assert.deepEqual(r.uncompared.filter((u) => !/Custom value/.test(u.reason)), []);
    assert.equal(e.export.buildId, e.snapshot.buildId);
    assert.deepEqual(r.changes.map((c) => `${c.id}${c.pointer}`).sort(), [...wantChanges].sort());
    assert.deepEqual(r.items.filter((i) => i.level === 'error'), [], 'it validates and lints clean');
  });

  test(`${name}: the same script on the fake says the same, by token`, () => {
    const { e, r } = live(name);
    assert.deepEqual(byToken(onFake(e.snapshot.doc, edits)), byToken(r));
  });
}

test('section 7: the exporter wrote nothing, so the copy and the comp a precompose made hold the old tokens, and identity is all Node\'s', () => {
  const { e, r } = live('live-section7');
  const copy = e.export.comps.find((c) => c.name === 'Pre Hero');
  assert.equal(copy?.id, 'fig:12:1', 'AE copied the comment');
  assert.equal(r.doc.comps.find((c) => c.id === 'fig:12:1')?.name, 'Home', 'and the CompItem.id on record says which is which');
  const made = r.doc.comps.find((c) => c.name === 'Pre Hero')?.id;
  assert.match(made as string, /^ae:C/);
  assert.deepEqual(r.moved.map((m) => [m.id, m.from, m.to]).sort(), [['fig:12:20', 'fig:12:1', made], ['fig:12:50', 'fig:12:1', made]]);
  const held = r.doc.comps.flatMap((c) => c.layers);
  assert.equal(held.find((l) => l.id === 'fig:12:50')?.name, 'Hero renamed in AE');
  assert.equal(held.find((l) => l.id === 'fig:12:50')?.figmaName, 'Hero');
  assert.equal(held.find((l) => l.id === 'fig:12:34')?.ae.comment, 'a note of a client', 'a note over the token moves no identity');
  assert.deepEqual(r.added.filter((a) => a.copyOf !== undefined).map((a) => a.copyOf), ['aeb:fig:12:40']);
  assert.ok(!r.items.some((i) => i.code === 'IDENTITY_LOW_CONFIDENCE'), 'every holder is on record');
  const shape = held.find((l) => l.name === 'Human shape') as Extract<Layer, { kind: 'shape' }>;
  assert.equal(shape.kind, 'shape');
  assert.deepEqual((shape.contents[0] as { items: { kind: string }[] }).items.map((i) => i.kind), ['rect', 'fill']);
  const left = held.find((l) => l.name === 'Pre Hero') as Extract<Layer, { kind: 'precomp' }>;
  assert.equal(left.comp, made);
});

test('UI Card: the worst of what the readers found, on real AE: the original precomposed after a copy is the original, and the document says what it cannot hold', () => {
  const { r } = live('live-ui-card');
  const held = r.doc.comps.flatMap((c) => c.layers);
  assert.equal(r.items.filter((i) => i.code === 'IDENTITY_LOW_CONFIDENCE').length, 1, 'the one guess there is, said');
  assert.equal(r.doc.comps.find((c) => c.layers.some((l) => l.id === 'fig:6:46'))?.name, 'Tile group');
  assert.deepEqual(r.added.filter((a) => a.copyOf !== undefined).map((a) => [held.find((l) => l.id === a.id)?.name, a.copyOf]), [['Tile Bg Plain 2', 'aeb:fig:6:46']]);
  const source = r.doc.meta.source;
  assert.deepEqual(source.kind === 'ae' ? source.notHeld : null, [{ id: 'fig:6:56', pointer: '/effects/0/enabled' }]);
  assert.equal((held.find((l) => l.id === 'fig:6:52') as Extract<Layer, { kind: 'text' }> as { doc: { k: { stroke?: { width: number } } } }).doc.k.stroke?.width, 3);
  const items = ((held.find((l) => l.id === 'fig:6:37') as Extract<Layer, { kind: 'shape' }>).contents[0] as { items: { kind: string }[] }).items.map((i) => i.kind);
  assert.ok(items.indexOf('fill') > items.indexOf('stroke') || items.indexOf('fill') < items.indexOf('stroke'), items.join());
  for (const [id, note] of [['fig:6:44', 'client: keep this arc'], ['fig:6:41', 'client wants this'], ['fig:6:38', 'bigger'], ['fig:6:35', 'a line above']] as const) assert.equal(held.find((l) => l.id === id)?.ae.comment, note);
});
