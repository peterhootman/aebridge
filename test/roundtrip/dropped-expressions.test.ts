// An untouched project reads zero human changes (P3-6), and that holds for a build that dropped an expression (closures audit, attack-2). The snapshot keeps every expression
// the compile left (src/build/build.ts) and a Lottie import keeps its own (EXPRESSION_KEPT), while AE holds only what the build wrote. So the second read, which rebuilds the
// document to check its typing (P3-30), must write what that build wrote: an expression it dropped is no human's change, and no notHeld row may say AE holds what the document
// cannot. Each reason a build drops one is here, on the fake, end to end: build, run, export untouched, ingest.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeirProject, ExportDoc, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { importLottie } from '../../src/lottie/import.ts';
import { ingestExport, merge, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { exampleIr } from './helpers.ts';
import { recordsOf } from './mutate.ts';

const layerOf = (doc: AeirProject, id: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const said = (r: ReadExportResult): string[] => r.changes.map((c) => `${c.kind} ${c.id} ${c.pointer}`);
const notHeld = (r: ReadExportResult): { id: string; pointer: string }[] => (r.doc.meta.source.kind === 'ae' ? (r.doc.meta.source.notHeld ?? []) : []);
const untyped = (r: ReadExportResult): string[] => r.items.filter((i) => i.code === 'HUMAN_NOT_TYPED').map((i) => i.at ?? '');
const child = (g: PropertyGroup, mn: string): PropertyGroup & RawProperty => g.children.find((c) => c.mn === mn) as PropertyGroup & RawProperty;
const exported = (e: ExportDoc, token: string): PropertyGroup => (e.comps.flatMap((c) => c.layers).find((l) => l.identity.token === token) as { props: PropertyGroup }).props;

/** The section 7 example with an expression on every family a build can drop one from. */
function withExpressions(): AeirProject {
  const doc = exampleIr();
  layerOf(doc, 'fig:12:21').opacity = { k: 100, expression: 'value * 0.5' }; // a plain ES3 expression: dropped without --allow-expressions, written with it
  (layerOf(doc, 'fig:12:40').transform as { rotation: unknown }).rotation = { k: 0, expression: 'let turn = time * 10; turn' }; // not ES3: dropped either way
  (layerOf(doc, 'fig:12:50').transform as { scale: unknown }).scale = { k: [100, 100], expression: 'window.innerWidth' }; // a foreign global: dropped either way
  const text = layerOf(doc, 'fig:12:12') as Extract<Layer, { kind: 'text' }>;
  (text.doc as { expression?: string }).expression = 'text.sourceText + "!"'; // Source Text: the runtime writes none, dropped either way
  return doc;
}

function ingestUntouched(doc: AeirProject, allowExpressions: boolean, edit?: (e: ExportDoc) => void): { read: ReadExportResult; snapshot: AeirProject } {
  const b = buildAndRun(doc, { allowExpressions });
  try {
    const e = b.run.export as ExportDoc;
    edit?.(e);
    const read = ingestExport(b.snapshot.doc, b.expected, e, {}, { records: recordsOf(e) });
    return { read, snapshot: b.snapshot.doc };
  } finally {
    b.cleanup();
  }
}

for (const allow of [false, true]) {
  test(`an untouched export of a build that dropped expressions, ${allow ? 'with' : 'without'} --allow-expressions, reads zero changes and zero notHeld`, () => {
    const { read, snapshot } = ingestUntouched(withExpressions(), allow);
    assert.equal((layerOf(snapshot, 'fig:12:21').opacity as { expression?: string }).expression, 'value * 0.5', 'the snapshot keeps what the build dropped');
    assert.deepEqual(said(read), []);
    assert.deepEqual(notHeld(read), []);
    assert.deepEqual(untyped(read), []);
    assert.deepEqual(read.items.filter((i) => i.level === 'error' || i.level === 'warn').map((i) => `${i.code} ${i.at ?? ''}`), []);
    assert.equal((layerOf(read.doc, 'fig:12:21').opacity as { expression?: string }).expression, 'value * 0.5', 'and the document keeps it too, as the ancestor holds it');
  });
}

test('a Lottie import keeps its expressions and no build writes one: untouched, it reads zero changes and zero notHeld, built with or without the flag', () => {
  const shape = (nm: string, ind: number, expr?: string): unknown => ({ ty: 4, ind, nm, ks: { o: expr !== undefined ? { a: 0, k: 100, x: expr } : { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, ip: 0, op: 60, st: 0, shapes: [] });
  const doc = importLottie({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 100, h: 100, nm: 'L', assets: [], layers: [shape('With expression', 1, 'value * 0.5'), shape('Plain', 2)] } as never) as AeirProject;
  assert.equal((doc.comps[0]?.layers[0]?.opacity as { expression?: string }).expression, 'value * 0.5', 'the import keeps it');
  for (const allow of [false, true]) {
    const { read, snapshot } = ingestUntouched(doc, allow);
    assert.deepEqual(said(read), [], `allow ${allow}`);
    assert.deepEqual(notHeld(read), [], `allow ${allow}`);
    assert.deepEqual(untyped(read), [], `allow ${allow}`);
    // and so Claude's next pass on that leaf is no conflict: the merge takes it
    const next = structuredClone(snapshot);
    const id = (next.comps[0]?.layers[0] as Layer).id;
    layerOf(next, id).opacity = { k: 40, expression: 'value * 0.5' };
    const m = merge(snapshot, read.doc, next);
    assert.equal(m.doc.merge?.changed[`${id}/opacity`]?.result, 'next', `allow ${allow}`);
    assert.deepEqual(m.items.filter((i) => i.level === 'conflict'), [], `allow ${allow}`);
  }
});

test('on a build that dropped one, a human\'s own expression and a human\'s value still read, and a human\'s expression is held, not a row', () => {
  // the human edits the value under a dropped expression: a change of the human's, and the document keeps the expression the ancestor holds
  const nudged = ingestUntouched(withExpressions(), false, (e) => {
    child(child(exported(e, 'aeb:fig:12:21'), 'ADBE Transform Group'), 'ADBE Opacity').value = 60;
  });
  assert.deepEqual(said(nudged.read), ['leaf fig:12:21 /opacity']);
  assert.deepEqual(layerOf(nudged.read.doc, 'fig:12:21').opacity, { k: 60, expression: 'value * 0.5' });
  assert.deepEqual(notHeld(nudged.read), []);
  // the human writes an expression of their own where the build dropped another: AE holds the human's, the document says it, and a build would write it
  for (const allow of [false, true]) {
    const own = ingestUntouched(withExpressions(), allow, (e) => {
      child(child(exported(e, 'aeb:fig:12:21'), 'ADBE Transform Group'), 'ADBE Opacity').expression = 'wiggle(2, 10)';
    });
    assert.deepEqual(said(own.read), ['leaf fig:12:21 /opacity'], `allow ${allow}`);
    assert.equal((layerOf(own.read.doc, 'fig:12:21').opacity as { expression?: string }).expression, 'wiggle(2, 10)', `allow ${allow}`);
    assert.deepEqual(notHeld(own.read), [], `allow ${allow}: the document holds it, so the second read has nothing to say`);
  }
  // a human's expression on a leaf the build left plain is held the same way
  const fresh = ingestUntouched(withExpressions(), false, (e) => {
    child(child(exported(e, 'aeb:fig:12:20'), 'ADBE Transform Group'), 'ADBE Opacity').expression = 'value / 2';
  });
  assert.deepEqual(said(fresh.read), ['leaf fig:12:20 /opacity']);
  assert.deepEqual(notHeld(fresh.read), []);
});
