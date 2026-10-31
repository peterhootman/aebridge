// Phase 1 bundles end to end through the fake AE with the REAL runtime (runtime/dist) and the REAL planner (src/plan):
// the hand-built Phase 1 fixture (src/build/fixture-phase1.ts) and the five captured MCP frames (import figma, then
// build ae through the CLI). Each run must build every layer, raise no violation, and export exactly the tree
// expected.export.json predicts. A last case moves one text layer's predicted line count off what AE composes and
// checks that the runtime warns and `evidence ingest` reports TEXT_REFLOW_RISK as an error (10.13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { phase1Fixture } from '../../src/build/fixture-phase1.ts';
import { applyPlan, planIsolation } from '../../src/plan/index.ts';
import { readEvidence } from '../../src/ae/index.ts';
import { textContentItems, textStyleItems, textSum } from '../../src/ae/evidence.ts';
import { compareRectsWith } from '../../src/cli/render.ts';
import { decodePng, encodePng } from '../../src/render/pixels.ts';
import * as shared from '../../src/shared/index.ts';
import { run as cli, tempDir } from '../../src/cli/test-util.ts';
import type { AeirProject, Layer } from '../../src/ir/types.ts';
import { compareExports, runBundle } from './index.ts';
import { REPO } from './test-helpers.ts';
import type { ExportDoc } from './types.ts';

const APP = '26.5x89';
const MCP = path.join(REPO, 'test', 'fixtures', 'figma', 'mcp');

function assertClean(bundle: string, label: string): ReturnType<typeof runBundle> {
  const r = runBundle(bundle, { appVersion: APP });
  const failed = Object.entries(r.run.layers).filter(([, l]) => l.failed).map(([t, l]) => `${t}: ${l.failed?.step} ${l.failed?.error}`);
  assert.deepEqual(failed, [], `${label}: failed layers`);
  assert.equal(r.run.summary.failed, 0, `${label}: summary.failed`);
  assert.deepEqual(r.calls.violations, [], `${label}: violations`);
  assert.deepEqual(r.calls.internalErrors, [], `${label}: the fake itself threw`);
  const expected = JSON.parse(readFileSync(path.join(bundle, 'expected.export.json'), 'utf8')) as ExportDoc;
  assert.deepEqual(compareExports(r.export, expected).slice(0, 10), [], `${label}: export diffs`);
  return r;
}

test('the Phase 1 build fixture, planned by src/plan and built with runtime/dist, runs clean in the fake at 26.5x89', () => {
  const { doc, files } = phase1Fixture();
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-p1-fake-'));
  const assetRoot = path.join(base, 'src');
  for (const [rel, bytes] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(assetRoot, rel)), { recursive: true });
    writeFileSync(path.join(assetRoot, rel), bytes);
  }
  const out = path.join(base, 'handoff', 'card-01');
  buildAe(doc, { out, stateDir: path.join(base, '.aeb'), assetRoot, aeTarget: '26.5', planner: { planIsolation: planIsolation as never, applyPlan: applyPlan as never } });
  const r = assertClean(out, 'phase1 fixture');
  assert.ok(r.run.summary.built > 20, `built ${r.run.summary.built}`);
});

async function importBuild(frame: string, edit?: (doc: AeirProject) => void): Promise<{ dir: string; bundle: string; doc: AeirProject }> {
  const dir = tempDir('aeb-p1-frame-');
  const imp = await cli(['import', 'figma', path.join(MCP, frame), '--source', 'mcp', '-o', `${frame}.aeir.json`], dir);
  assert.equal(imp.code, 0, imp.stderr);
  const file = path.join(dir, `${frame}.aeir.json`);
  const doc = JSON.parse(readFileSync(file, 'utf8')) as AeirProject;
  if (edit) {
    edit(doc);
    writeFileSync(file, JSON.stringify(doc));
  }
  const b = await cli(['build', 'ae', `${frame}.aeir.json`, '-o', `handoff/${frame}-01`, '--ae-version', '26.5'], dir);
  assert.ok(b.code === 0 || b.code === 2, `${frame} build: ${b.stdout}${b.stderr}`);
  return { dir, bundle: path.join(dir, 'handoff', `${frame}-01`), doc };
}

for (const frame of ['root', 'ui-card', 'feature-grid', 'motion', 'calibration']) {
  test(`MCP frame ${frame}: import, build with the real planner and runtime, run clean in the fake at 26.5x89`, async () => {
    const { bundle } = await importBuild(frame);
    assertClean(bundle, frame);
  });
}

function textLayers(doc: AeirProject): Layer[] {
  return doc.comps.flatMap((c) => c.layers).filter((l) => l.kind === 'text');
}

test('a text layer whose composed line count differs from the prediction is a TEXT_REFLOW_RISK error at evidence ingest', async () => {
  let target = '';
  const { bundle } = await importBuild('feature-grid', (doc) => {
    const t = textLayers(doc).find((l) => (l as { place?: unknown }).place) as Layer & { place: { predicted: { lineCount: number } } };
    assert.ok(t, 'a placed text layer');
    t.place.predicted.lineCount += 1;
    target = t.id;
  });
  const r = runBundle(bundle, { appVersion: APP, outDir: bundle });
  // the fake does not know Inter and lays the text out in its fallback face, so other boxes may reflow too (as they
  // would in an AE without Inter); the edited layer must be among them, on both sides
  const token = `aeb:${target}`;
  const runtimeWarn = r.run.warnings.filter((w) => w.code === 'TEXT_REFLOW_RISK');
  assert.ok(runtimeWarn.some((w) => w.token === token), JSON.stringify(runtimeWarn));
  const ev = readEvidence(bundle, { frameWaitMs: 0 });
  const errs = ev.items.filter((i) => i.code === 'TEXT_REFLOW_RISK' && i.level === 'error');
  assert.ok(errs.some((e) => e.at === token), JSON.stringify(ev.items.filter((i) => i.code.startsWith('TEXT_'))));
  // every runtime reflow warning became an evidence error (and nothing else did)
  assert.deepEqual(errs.map((e) => e.at).sort(), runtimeWarn.map((w) => w.token).sort());
});

test('a comp named like an evidence chunk is neutralized at build, and its evidence still reads back', async () => {
  const doc = JSON.parse(readFileSync(path.join(REPO, 'test', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as AeirProject;
  doc.comps[0]!.name = 'AEB:run:000:{"evil":1}';
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-hostile-name-'));
  const out = path.join(base, 'handoff', 'evil-01');
  const r = buildAe(doc, { out, stateDir: path.join(base, '.aeb'), aeTarget: '26.5' });
  assert.ok(r.report.some((i) => i.code === 'CHANNEL_NAME_NEUTRALIZED'), JSON.stringify(r.report.map((i) => i.code)));
  runBundle(out, { appVersion: APP, outDir: out });
  const ev = readEvidence(out, { frameWaitMs: 0 });
  assert.ok(ev.run, 'run.json reassembled');
  assert.deepEqual(ev.items.filter((i) => /CHUNK|CHANNEL_INVALID|EVIDENCE_JSON_INVALID/.test(i.code)), []);
});

test('the text style readback: run.json carries what AE resolved per span, and evidence ingest compares it with the IR', async () => {
  const { bundle } = await importBuild('ui-card');
  const r = runBundle(bundle, { appVersion: APP, outDir: bundle });
  // 6:20 "Product Designer at Northwind": the Bold document characters, then the Regular run 16..29 in its gray
  const sub = r.run.layers['aeb:fig:6:20'];
  assert.ok(sub && Array.isArray(sub.style), JSON.stringify(sub));
  assert.deepEqual(sub.style!.map((x) => [x.s, x.e, x.font]), [[0, 16, 'Inter-Bold'], [16, 29, 'Inter-Regular']]);
  const ev = readEvidence(bundle, { frameWaitMs: 0 });
  assert.deepEqual(ev.items.filter((i) => i.code === 'TEXT_STYLE_MISMATCH'), [], 'what the runtime wrote reads back as the IR asks');
  const build = ev.snapshot?.doc.build;
  assert.ok(build, 'the build snapshot');
  // what the readback catches: a found face in the wrong style, a run whose fill was not applied, a size 1 px off
  const run = JSON.parse(JSON.stringify(r.run)) as typeof r.run;
  // (the fake has no Inter, so it reports the base font missing, which is FONT_SUBSTITUTED's case: mark it found here)
  run.layers['aeb:fig:6:23']!.font = { name: 'Inter-Bold', status: 'found', isSubstitute: false, candidates: ['Inter-Bold'] };
  run.layers['aeb:fig:6:23']!.style![0]!.font = 'Inter-SemiBold';
  run.layers['aeb:fig:6:20']!.style![1]!.fill = [0.427451, 0.290196, 1];
  run.layers['aeb:fig:6:29']!.style![0]!.size = 17;
  // decision R3: a text whose face the importer predicted wider than Figma's (FONT_METRICS_DIFFER, as 6:19 "Maya Okafor" was
  // with Inter 4.001 installed) gets a width allowance in the pixel compare only; a wrong tracking is still an error here
  run.layers['aeb:fig:6:19']!.font = { name: 'Inter-Bold', status: 'found', isSubstitute: false, candidates: ['Inter-Bold'] };
  run.layers['aeb:fig:6:19']!.style![0]!.tracking = 20;
  const items = textStyleItems(run, build);
  assert.deepEqual(items.map((i) => `${i.at} ${i.level}`).sort(), ['aeb:fig:6:19 error', 'aeb:fig:6:20 error', 'aeb:fig:6:23 error', 'aeb:fig:6:29 error']);
  assert.match(items.find((i) => i.at === 'aeb:fig:6:19')!.message, /tracking 20 where the IR asks for 0/);
  assert.match(items.find((i) => i.at === 'aeb:fig:6:23')!.message, /font Inter-SemiBold where the IR asks for Inter-Bold/);
  assert.match(items.find((i) => i.at === 'aeb:fig:6:20')!.message, /characters 16 to 29 \(a run\).*fill 109,74,255 where the IR asks for 107,104,128/);
  assert.match(items.find((i) => i.at === 'aeb:fig:6:29')!.message, /size 17 where the IR asks for 18/);
});

test('the string readback: run.json carries what AE holds, and evidence ingest compares it with the IR', async () => {
  const { bundle } = await importBuild('ui-card');
  const r = runBundle(bundle, { appVersion: APP, outDir: bundle });
  assert.equal(r.run.layers['aeb:fig:6:19']?.textSum, textSum('Maya Okafor'));
  const ev = readEvidence(bundle, { frameWaitMs: 0 });
  assert.deepEqual(ev.items.filter((i) => i.code === 'TEXT_CONTENT_MISMATCH'), []);
  const build = ev.snapshot?.doc.build;
  assert.ok(build);
  const run = JSON.parse(JSON.stringify(r.run)) as typeof r.run;
  run.layers['aeb:fig:6:19']!.textSum = textSum('Maya Okafon');
  delete run.layers['aeb:fig:6:23']!.textSum;
  const items = textContentItems(run, build);
  assert.deepEqual(items.map((i) => `${i.code} ${i.level} ${i.at}`), ['TEXT_CONTENT_MISMATCH error aeb:fig:6:19']);
});

test('textSum reads every line break as AE does and leaves a closing one out; a one-letter change shows', () => {
  assert.equal(textSum('a\nb'), textSum('a\rb'));
  assert.equal(textSum('a\u0003b'), textSum('a\rb'));
  assert.equal(textSum('ab\r'), textSum('ab'));
  assert.notEqual(textSum('Following'), textSum('Followlng'));
  assert.notEqual(textSum('ab'), textSum('ba'));
});

test('against Figma a face AE substituted is judged like any other text: no mask, so moved glyphs fail the compare', async () => {
  const { dir, bundle, doc } = await importBuild('motion');
  const r = runBundle(bundle, { appVersion: APP, outDir: bundle });
  const ev = path.join(bundle, 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  const figma = path.join(REPO, 'test', 'fixtures', 'figma', 'screens', 'motion@1x.png');
  const run = JSON.parse(JSON.stringify(r.run)) as typeof r.run;
  run.layers['aeb:fig:9:7']!.font = { name: 'Inter-Regular', status: 'substitute', isSubstitute: true, candidates: ['Inter-Regular'], chosen: 'Times New Roman' };
  writeFileSync(path.join(ev, 'run.json'), JSON.stringify(run));
  // the export's own pixels pass that text; the export with the text of 9:7 moved 3 px right does not. The frame is written,
  // not copied: fs.copyFileSync on Windows keeps the fixture's modified time, and a frame older than the run is stale
  writeFileSync(path.join(ev, 'frame-59.png'), readFileSync(figma));
  const ingest = async (): Promise<{ pass: boolean; masked: unknown[]; text: { layers: { id: string; pass: boolean | null }[] } }> => {
    const out = await cli(['evidence', 'ingest', bundle, '--timeout', '0', '--preview', 'none', '--figma', figma, '--compare-frame', 'last'], dir);
    const compare = path.join(ev, 'verify-figma', 'compare.json');
    assert.ok(existsSync(compare), `evidence ingest wrote no compare.json (exit ${out.code}):\n${out.stdout}\n${out.stderr}`);
    return JSON.parse(readFileSync(compare, 'utf8'));
  };
  const same = await ingest();
  assert.equal(same.pass, true);
  const rect = compareRectsWith(shared, doc, null, undefined, 59).leaves.find((l) => l.id === 'fig:9:7')?.rect;
  assert.ok(rect);
  const frame = decodePng(new Uint8Array(readFileSync(figma)));
  for (let yy = Math.floor(rect.y); yy < Math.ceil(rect.y + rect.height); yy++) frame.data.copyWithin((yy * frame.width + Math.floor(rect.x) + 3) * 4, (yy * frame.width + Math.floor(rect.x)) * 4, (yy * frame.width + Math.ceil(rect.x + rect.width)) * 4);
  writeFileSync(path.join(ev, 'frame-59.png'), encodePng(frame));
  const res = await ingest();
  assert.deepEqual(res.masked, [], 'nothing is masked for its font');
  assert.equal(res.text.layers.find((t) => t.id === 'fig:9:7')?.pass, false);
  assert.equal(res.pass, false);
});

test('a frame older than the run is not compared with Figma, and the failed gate says that is why', async () => {
  const { dir, bundle } = await importBuild('motion');
  const r = runBundle(bundle, { appVersion: APP, outDir: bundle });
  const ev = path.join(bundle, 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  const figma = path.join(REPO, 'test', 'fixtures', 'figma', 'screens', 'motion@1x.png');
  writeFileSync(path.join(ev, 'run.json'), JSON.stringify(r.run));
  // what fs.copyFileSync leaves on Windows: the source's bytes under the source's time
  writeFileSync(path.join(ev, 'frame-59.png'), readFileSync(figma));
  const old = new Date(Math.min(statSync(figma).mtimeMs, Date.now() - 60_000));
  utimesSync(path.join(ev, 'frame-59.png'), old, old);
  const out = await cli(['evidence', 'ingest', bundle, '--timeout', '0', '--preview', 'none', '--figma', figma, '--compare-frame', 'last', '--json'], dir);
  const items = JSON.parse(out.stdout) as { code: string; level: string; message: string }[];
  assert.equal(out.code, 1);
  assert.equal(items.find((i) => i.code === 'EVIDENCE_FRAME_STALE')?.level, 'warn');
  const skipped = items.find((i) => i.code === 'EVIDENCE_COMPARE_SKIPPED');
  assert.equal(skipped?.level, 'error');
  assert.match(skipped?.message ?? '', /frame-59\.png is older than this run/);
  assert.equal(existsSync(path.join(ev, 'verify-figma', 'compare.json')), false);
});
