// Phase 1 bundles end to end through the fake AE with the REAL runtime (runtime/dist) and the REAL planner (src/plan):
// the hand-built Phase 1 fixture (src/build/fixture-phase1.ts) and the four captured MCP frames (import figma, then
// build ae through the CLI). Each run must build every layer, raise no violation, and export exactly the tree
// expected.export.json predicts. A last case moves one text layer's predicted line count off what AE composes and
// checks that the runtime warns and `evidence ingest` reports TEXT_REFLOW_RISK as an error (10.13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { phase1Fixture } from '../../src/build/fixture-phase1.ts';
import { applyPlan, planIsolation } from '../../src/plan/index.ts';
import { readEvidence } from '../../src/ae/index.ts';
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

for (const frame of ['root', 'ui-card', 'feature-grid', 'motion']) {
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
