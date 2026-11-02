// A scripted edit read on real After Effects 26.5 (the live run of 2026-11-02, test/fixtures/export-corpus/edited): a rename, a static move, an added shape, a
// duplicate and a precompose with moveAllAttributes true, by token. The fake's model of each is held to this export, which no fake wrote.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { validate, validateContract, type Layer } from '../../src/ir/index.ts';
import { readExport } from '../../src/roundtrip/index.ts';
import { CORPUS_DIR, readEntry } from './corpus.ts';

const e = readEntry(path.join(CORPUS_DIR, 'edited', 'live-section7.json.gz'));
const r = readExport(e.snapshot.doc, e.expected, e.export, e.gradients);
const copy = e.export.comps.find((c) => c.copyOf !== undefined);

test('the export of the edited project is inside its schema and walks every root', () => {
  assert.deepEqual(validateContract('ExportDoc', e.export), []);
  assert.deepEqual(r.missingRoots, []);
  assert.deepEqual(r.uncompared, []);
  assert.equal(e.export.buildId, e.snapshot.buildId, 'the build, with the new comp holding its marker as well');
  assert.equal(e.export.roots?.length, 5, 'four comps of the build and the one a precompose copied');
});

test('AE copied the comp comment and marker: the new comp is minted and says so, and the old one keeps its id', () => {
  assert.equal(copy?.name, 'Pre Hero');
  assert.equal(copy?.copyOf, 'fig:12:1');
  assert.match(copy?.id as string, /^ae:[0-9A-Z]{26}$/);
  assert.ok(e.export.comps.some((c) => c.id === 'fig:12:1'));
  assert.ok(copy?.markers.some((m) => m.comment === 'aeb' && m.params?.['buildId'] === e.snapshot.buildId), 'the marker stays, so it is walked');
});

test('the moved layers are those layers, in their new comp, on new ids', () => {
  assert.deepEqual(r.moved.map((m) => m.id).sort(), ['fig:12:20', 'fig:12:50']);
  assert.ok(r.moved.every((m) => m.from === 'fig:12:1' && m.to === copy?.id));
  assert.deepEqual(r.deleted, []);
  assert.deepEqual(copy?.layers.map((l) => l.identity.token).sort(), ['aeb:fig:12:20', 'aeb:fig:12:50']);
  const home = e.export.comps.find((c) => c.id === 'fig:12:1');
  assert.ok(!home?.layers.some((l) => l.identity.token === 'aeb:fig:12:50'));
});

test('the rename and the move are the only two changes, each on its one pointer', () => {
  assert.deepEqual(r.changes.map((c) => `${c.id}${c.pointer}`), ['fig:12:21/transform/position', 'fig:12:50/name']);
  const held = r.doc.comps.flatMap((c) => c.layers);
  assert.equal(held.find((l) => l.id === 'fig:12:50')?.name, 'Hero renamed in AE');
  assert.equal(held.find((l) => l.id === 'fig:12:50')?.figmaName, 'Hero');
});

test('the duplicate is minted with copyOf, the original keeps its token and id, and a copy holds the higher id, as p41 read', () => {
  const home = e.export.comps.find((c) => c.id === 'fig:12:1');
  const dup = home?.layers.find((l) => l.identity.copyOf === 'aeb:fig:12:40');
  const original = home?.layers.find((l) => l.identity.token === 'aeb:fig:12:40');
  assert.equal(dup?.identity.name, 'Fab 2');
  assert.ok((dup?.identity.layerId as number) > (original?.identity.layerId as number));
  assert.deepEqual(r.added.filter((a) => a.copyOf !== undefined).map((a) => a.copyOf), ['aeb:fig:12:40']);
});

test('the human layers are typed: the shape with its contents, and the layer a precompose left as a precomp on the new comp', () => {
  const held = r.doc.comps.flatMap((c) => c.layers);
  const shape = held.find((l) => l.name === 'Human shape') as Extract<Layer, { kind: 'shape' }>;
  assert.equal(shape.kind, 'shape');
  assert.equal(shape.createdBy?.stage, 'ae');
  assert.deepEqual((shape.contents[0] as { items: { kind: string }[] }).items.map((i) => i.kind), ['rect', 'fill']);
  const left = held.find((l) => l.name === 'Pre Hero') as Extract<Layer, { kind: 'precomp' }>;
  assert.equal(left.kind, 'precomp');
  assert.equal(left.comp, copy?.id);
  assert.deepEqual(validate(r.doc, 'ae'), []);
  assert.equal(r.doc.meta.source.kind, 'ae');
});
