// The Figma gate's FONT_PREDICTION_STALE check reads the snapshot's font files: the bundle's portable copy against what AE drew on the same machine.
import { readFileSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
const F = '/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/frozen';
const OUT = process.argv[2];
const { buildAe } = await import(`${F}/src/build/index.ts`);
const { stalePredictions } = await import(`${F}/src/cli/render.ts`);
const doc = JSON.parse(readFileSync(`${F}/test/fixtures/ir/motion-example.aeir.json`, 'utf8'));
const files: Record<string, string> = { 'font:inter-bold': `${F}/fonts/vendor/inter/Inter-Bold.otf`, 'font:inter-regular': `${F}/fonts/vendor/inter/Inter-Regular.otf` };
for (const f of doc.fonts) f.resolved = { file: files[f.id], faceIndex: 0, psName: f.postScriptName ?? 'Inter-Regular', stage: 'ps', candidates: [f.postScriptName ?? 'Inter-Regular'], metrics: { upm: 2816, asc: 2728, desc: -680, lineGap: 0, capHeight: 2048, xHeight: 1536 } };
// an import that measured this machine's face 1.2 px wider than Figma's (FONT_METRICS_DIFFER, decision R3)
for (const c of doc.comps) for (const l of c.layers) if (l.kind === 'text') l.place.predicted.fontWidthDeltaPx = 1.2;
const work = mkdtempSync(path.join(OUT, 'stale-'));
const res = buildAe(doc, { out: path.join(work, 'handoff', 'home-01'), stateDir: path.join(work, '.aeb'), buildId: '01JBSESSI0N000000000000000', aeTarget: '26.5' });
// run.json as AE writes it on this machine: the face it drew, at the same absolute path the import resolved
const run = { layers: Object.fromEntries(doc.comps.flatMap((c: { layers: { id: string; kind: string; doc: { k?: { font: string } } }[] }) => c.layers.filter((l) => l.kind === 'text').map((l) => [`aeb:${l.id}`, { font: { location: files[(l.doc.k as { font: string }).font] } }]))) };
process.chdir(work);
for (const [label, file] of [['bundle snapshot.json', path.join(res.dir, 'snapshot.json')], ['.aeb/builds snapshot.json', path.join(work, '.aeb', 'builds', '01JBSESSI0N000000000000000', 'snapshot.json')]]) {
  const s = stalePredictions(JSON.parse(readFileSync(file, 'utf8')).doc, run, 'evidence');
  console.log(`${label}: stale ${[...s.ids].join(', ') || '(none)'}`);
  if (s.items[0]) console.log(`  ${s.items[0].code}: ${s.items[0].message}`);
}
