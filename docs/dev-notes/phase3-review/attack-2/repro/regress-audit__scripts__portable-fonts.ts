// Does the bundle's portable snapshot change what aeb evidence ingest masks? Builds the motion example with fonts resolved to real
// absolute files (as aeb import figma leaves them), then prepares the compare from each snapshot the way evidenceCompareHook does.
import { readFileSync, mkdtempSync } from 'node:fs';
import path from 'node:path';
const F = '/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/review17/frozen';
const OUT = process.argv[2];
const { buildAe } = await import(`${F}/src/build/index.ts`);
const { prepareWith, compareRectsWith } = await import(`${F}/src/cli/render.ts`);
const fontsMod = await import(`${F}/src/fonts/index.ts`);
const lottieMod = await import(`${F}/src/lottie/index.ts`);
const shared = await import(`${F}/src/shared/index.ts`);
const doc = JSON.parse(readFileSync(`${F}/test/fixtures/ir/motion-example.aeir.json`, 'utf8'));
const files: Record<string, string> = { 'font:inter-bold': `${F}/fonts/vendor/inter/Inter-Bold.otf`, 'font:inter-regular': `${F}/fonts/vendor/inter/Inter-Regular.otf` };
for (const f of doc.fonts) f.resolved = { file: files[f.id], faceIndex: 0, psName: f.postScriptName ?? 'Inter-Regular', stage: 'ps', candidates: [f.postScriptName ?? 'Inter-Regular'], metrics: { upm: 2816, asc: 2728, desc: -680, lineGap: 0, capHeight: 2048, xHeight: 1536 } };
const work = mkdtempSync(path.join(OUT, 'b-'));
const res = buildAe(doc, { out: path.join(work, 'handoff', 'home-01'), stateDir: path.join(work, '.aeb'), buildId: '01JBSESSI0N000000000000000', aeTarget: '26.5' });
const bundleSnap = path.join(res.dir, 'snapshot.json');
const stateSnap = path.join(work, '.aeb', 'builds', '01JBSESSI0N000000000000000', 'snapshot.json');
process.chdir(work);
for (const [label, file] of [['bundle snapshot.json (what findSnapshot picks first)', bundleSnap], ['.aeb/builds snapshot.json', stateSnap]]) {
  const snap = JSON.parse(readFileSync(file, 'utf8'));
  const prepared = prepareWith({ fonts: fontsMod, lottie: lottieMod }, snap.doc, file, work, { glyphs: true, stage: 'evidence' });
  const rects = compareRectsWith(shared, snap.doc, { substituted: prepared.substituted, report: prepared.report }, undefined, 0);
  console.log(label);
  console.log('  font files:', snap.doc.fonts.map((f: { resolved?: { file: string } }) => f.resolved?.file).join(', '));
  console.log('  substituted:', [...prepared.substituted].join(', ') || '(none)');
  console.log('  FONT_SUBSTITUTED masks:', rects.masked.filter((m: { code: string }) => m.code === 'FONT_SUBSTITUTED').map((m: { layer: string }) => m.layer).join(', ') || '(none)');
  console.log('  report codes:', [...new Set(prepared.report.map((i: { code: string }) => i.code))].join(', '));
}
