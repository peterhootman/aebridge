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

// Every step of kitchenEdit (edit-kitchen.ts) on real AE, by the rows the ingest gives: the edited kitchen is the only real-AE ground truth for most edit kinds, so its whole list is held, and a row
// dropped or one beside them fails here (closures audit, live-edit.test.ts:54).
// settings/motionBlur: kitchenEdit writes it on the main comp alone, and every comp of the export reads true, Nested 24 (a row here) and the two human comps (in their extra) too. The exporter
// reads each CompItem's own member (runtime/src/export/20-walk.jsx AEB.X.settings), so this is what AE held on each. p56 (probes/results/26.5-mac/p56_comp_motionblur.json, 2026-11-07) says why:
// on 26.5 a write of CompItem.motionBlur goes down to every comp the written comp nests, true and false alike, and a comp precomposed from it after the write reads it too; a comp that nests
// the written one, one made later and one unrelated keep their own, and a save and reopen keeps all of it (p49's two comps nested neither way). Nested 24 and Human comp are layers of the main
// comp and Human pre 24 is precomposed from it, so the row is what AE holds, made by the human's one write.
const KITCHEN_CHANGES = [
  // a comp's settings and rates: the name, the background, the work area start, motion blur, a human comp marker; the nested comp's rate moved to 30
  'comp fig:90:1 /name',
  'comp fig:90:1 /bgColor',
  'comp fig:90:1 /workArea',
  'untyped fig:90:1 settings/motionBlur',
  'comp fig:90:1 /markers',
  'comp fig:90:2 /fps',
  'untyped fig:90:2 settings/motionBlur',
  // a shape item off and a blend, and stops by a preset
  'leaf fig:90:11 /contents/0/items/2/blend',
  'group fig:90:11 /contents/0/items/5/enabled',
  'stops fig:90:12 /contents/0/items/1/stops',
  // the second mask: its name, its mode and its expansion
  'group fig:90:13 /masks/1/name',
  'group fig:90:13 /masks/1/mode',
  'leaf fig:90:13 /masks/1/expansion',
  // the second effect, one added above an unnamed one, and the effects reordered
  'stack fig:90:14 /effects',
  'leaf fig:90:14 /effects/1/distance',
  'item-added fig:90:14 ADBE Effect Parade/ADBE Drop Shadow:3',
  // a Set Matte whose source went, the matte type
  'leaf fig:90:16 /effects/0/source',
  'flag fig:90:18 /matte',
  // the second selector and the second animator
  'leaf fig:90:19 /animators/0/selectors/1/end',
  'group fig:90:19 /animators/1/name',
  // box, box moved in its layer, stroke, a run
  'leaf fig:90:20 /doc',
  'untyped fig:90:21 /doc',
  'leaf fig:90:23 /doc',
  'untyped fig:90:24 /doc',
  'leaf fig:90:24 /doc',
  // a reversed layer slid, and one re-reversed, which rewrites each keyed track it turned round
  'flag fig:90:26 /startTime',
  'flag fig:90:27 /inPoint',
  'flag fig:90:27 /outPoint',
  'flag fig:90:27 /stretch',
  'keys fig:90:27 /contents/0/items/1/color',
  'keys fig:90:27 /transform/position',
  'keys fig:90:27 /transform/rotation',
  'keys fig:90:27 /opacity',
  // solid settings and switches
  'leaf fig:90:36 /footage',
  'flag fig:90:38 /ae/locked',
  'flag fig:90:38 /ae/label',
  'untyped fig:90:38 flags/threeDLayer',
  'untyped fig:90:38 flags/quality',
  // the Set Matte's source, deleted
  'identity fig:90:15 ',
];

test('live-kitchen: every edit of kitchenEdit reads on real AE, the whole list of 39 by kind and pointer, the layers added, deleted and moved, and what the document cannot hold', () => {
  const { e, r } = live('live-kitchen');
  assert.deepEqual(validateContract('ExportDoc', e.export), []);
  assert.deepEqual(r.missingRoots, []);
  assert.deepEqual(r.uncompared, []);
  assert.equal(e.export.buildId, e.snapshot.buildId);
  assert.equal(KITCHEN_CHANGES.length, 39);
  assert.deepEqual(r.changes.map((c) => `${c.kind} ${c.id} ${c.pointer}`).sort(), [...KITCHEN_CHANGES].sort());
  const held = r.doc.comps.flatMap((c) => c.layers);
  const named = (id: string): string => held.find((l) => l.id === id)?.name ?? r.doc.comps.find((c) => c.id === id)?.name ?? id;
  // a layer of every kind a human adds (a camera and a light are no kind of the IR's, and stand as a null with what AE holds in extra), the precomp at 25 with its solid, and the comp a precompose made at 24
  assert.deepEqual(r.added.map((a) => [named(a.id), held.find((l) => l.id === a.id)?.kind, named(a.comp), a.copyOf ?? null]).sort(), [
    ['Human box', 'text', 'Kitchen, renamed', null],
    ['Human camera', 'null', 'Kitchen, renamed', null],
    ['Human light', 'null', 'Kitchen, renamed', null],
    ['Human null', 'null', 'Kitchen, renamed', null],
    ['Human pre 24', 'precomp', 'Kitchen, renamed', null],
    ['Human precomp', 'precomp', 'Kitchen, renamed', null],
    ['Human shape', 'shape', 'Kitchen, renamed', null],
    ['Human solid', 'solid', 'Kitchen, renamed', null],
    ['Human text', 'text', 'Kitchen, renamed', null],
    ['Inside the human comp', 'solid', 'Human comp', null],
  ]);
  assert.deepEqual(r.deleted, ['fig:90:15']);
  assert.deepEqual(r.moved.map((m) => [m.id, named(m.from), named(m.to)]), [['fig:90:40', 'Kitchen, renamed', 'Human pre 24']]);
  assert.deepEqual(r.doc.comps.map((c) => [c.name, c.fps]).sort(), [['Human comp', 25], ['Human pre 24', 24], ['Kitchen, renamed', 30], ['Nested 24', 30]]);
  const source = r.doc.meta.source;
  assert.deepEqual(source.kind === 'ae' ? source.notHeld : null, [
    { id: 'fig:90:1', pointer: 'settings/motionBlur' },
    { id: 'fig:90:2', pointer: 'settings/motionBlur' },
    { id: 'fig:90:20', pointer: '/doc', members: ['box'] },
    { id: 'fig:90:21', pointer: '/doc', members: ['boxTextPos'] },
    { id: 'fig:90:24', pointer: '/doc', members: ['fauxBold'] },
    { id: 'fig:90:38', pointer: 'flags/threeDLayer' },
    { id: 'fig:90:38', pointer: 'flags/quality' },
  ]);
  assert.deepEqual(r.items.filter((i) => i.level === 'error'), []);
});
