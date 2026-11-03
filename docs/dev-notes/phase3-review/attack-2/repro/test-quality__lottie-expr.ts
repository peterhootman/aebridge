// End to end on the fake: a Lottie with an expression on one layer's opacity, built (with and without --allow-expressions), run, exported untouched, ingested.
import path from 'node:path';
import { F, said, notHeld, rows } from './h.ts';
const { importLottie } = await import(path.join(F, 'src/lottie/import.ts'));
const { buildAndRun } = await import(path.join(F, 'test/fake-ae/test-helpers.ts'));
const { recordsOf } = await import(path.join(F, 'test/roundtrip/mutate.ts'));
const { ingestExport } = await import(path.join(F, 'src/roundtrip/index.ts'));
const shape = (nm: string, ind: number, expr?: string): unknown => ({ ty: 4, ind, nm, ks: { o: expr ? { a: 0, k: 100, x: expr } : { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, ip: 0, op: 60, st: 0, shapes: [] });
const doc = importLottie({ v: '5.7.0', fr: 30, ip: 0, op: 60, w: 100, h: 100, nm: 'L', assets: [], layers: [shape('With expression', 1, 'value * 0.5'), shape('Plain', 2)] } as never);
console.log('IR opacity', JSON.stringify(doc.comps[0].layers.map((l: any) => [l.name, l.opacity])));
for (const allow of [false, true]) {
  const b = buildAndRun(doc, { allowExpressions: allow });
  try {
    const e = b.run.export;
    const r = ingestExport(b.snapshot.doc, b.expected, e, {}, { records: recordsOf(e) });
    console.log(`allowExpressions=${allow}: changes=${JSON.stringify(said(r))} notHeld=${JSON.stringify(notHeld(r))}`);
    console.log('   rows', JSON.stringify(rows(r)));
  } finally {
    b.cleanup();
  }
}
// the merge of Claude's next pass that sets that opacity to 40, on the untouched read
{
  const { merge } = await import(path.join(F, 'src/roundtrip/index.ts'));
  const b = buildAndRun(doc, { allowExpressions: true });
  try {
    const e = b.run.export;
    const r = ingestExport(b.snapshot.doc, b.expected, e, {}, { records: recordsOf(e) });
    const next = structuredClone(b.snapshot.doc);
    next.comps[0].layers.find((l: any) => l.id === 'lt:0:1').opacity = { k: 40, expression: 'value * 0.5' };
    const m = merge(b.snapshot.doc, r.doc, next);
    console.log('merge entry', JSON.stringify(m.doc.merge?.changed['lt:0:1/opacity']).slice(0, 300));
    console.log('merged opacity', JSON.stringify(m.doc.comps[0].layers.find((l: any) => l.id === 'lt:0:1').opacity));
    console.log('items', JSON.stringify(m.items.filter((i: any) => i.at?.includes('lt:0:1')).map((i: any) => `${i.level} ${i.code}`)));
  } finally { b.cleanup(); }
}
