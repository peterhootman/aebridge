// P3-3 and 6.1: the bundle's snapshot.json goes to the animator's machine, so it names nothing of the builder's disk. Written through the same step as the BuildDoc.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findExpected, findSnapshot, readBundleManifest, readEvidence } from '../../src/ae/evidence.ts';
import { buildAe } from '../../src/build/index.ts';
import { compareRectsWith, prepareWith, stalePredictions } from '../../src/cli/render.ts';
import type { RunJson, Snapshot } from '../../src/ir/types.ts';
import { exampleIr } from './helpers.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..');

test('the bundle\'s snapshot holds no absolute builder path, and the one in .aeb keeps what a build on this machine needs', () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-portable-'));
  try {
    const doc = exampleIr();
    const home = '/Users/someone/Library/Fonts/Inter-Bold.otf';
    const font = doc.fonts[0] as NonNullable<(typeof doc.fonts)[number]>;
    font.resolved = { file: home, faceIndex: 0, psName: 'Inter-Bold', stage: 'ps', candidates: ['Inter-Bold'], metrics: { upm: 2048, asc: 1, desc: 1, lineGap: 0, capHeight: 1, xHeight: 1 } } as NonNullable<typeof font.resolved>;
    doc.meta.source = { kind: 'motion', script: '/Users/someone/work/intro.ts', base: 'x', from: doc.meta.source };
    const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBP0RTAB1E00000000000000', aeTarget: '26.5' });
    const carried = readFileSync(path.join(res.dir, 'snapshot.json'), 'utf8');
    assert.ok(!carried.includes('/Users/someone'), 'no path of the builder\'s in the bundle');
    assert.ok(!carried.includes(tmp), 'nor of the folder it ran in');
    assert.ok(carried.includes('Inter-Bold.otf'), 'the base name stays');
    assert.ok(readFileSync(res.snapshot, 'utf8').includes(home), 'the copy that stays on this machine is the document as it was');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

/** The motion example as aeb import figma leaves it on a machine whose face measures wider than Figma's: every font resolved to an absolute file, every text a width prediction (R3). */
function predicted(): { doc: ReturnType<typeof exampleIr>; files: Record<string, string> } {
  const doc = JSON.parse(readFileSync(path.join(REPO, 'test', 'fixtures', 'ir', 'motion-example.aeir.json'), 'utf8')) as ReturnType<typeof exampleIr>;
  const files: Record<string, string> = { 'font:inter-bold': path.join(REPO, 'fonts', 'vendor', 'inter', 'Inter-Bold.otf'), 'font:inter-regular': path.join(REPO, 'fonts', 'vendor', 'inter', 'Inter-Regular.otf') };
  for (const f of doc.fonts) f.resolved = { file: files[f.id] as string, faceIndex: 0, psName: f.postScriptName ?? 'Inter-Regular', stage: 'ps', candidates: [f.postScriptName ?? 'Inter-Regular'], metrics: { upm: 2816, asc: 2728, desc: -680, lineGap: 0, capHeight: 2048, xHeight: 1536 } } as NonNullable<(typeof doc.fonts)[number]['resolved']>;
  for (const c of doc.comps) for (const l of c.layers) if (l.kind === 'text' && l.place !== undefined) (l.place.predicted as { fontWidthDeltaPx?: number }).fontWidthDeltaPx = 1.2;
  return { doc, files };
}

/** run.json as AE writes it on the machine that built: each text drawn from the very file the import resolved. */
function runOn(doc: ReturnType<typeof exampleIr>, files: Record<string, string>, buildId: string): RunJson {
  const layers: RunJson['layers'] = {};
  for (const c of doc.comps) for (const l of c.layers) if (l.kind === 'text') layers[`aeb:${l.id}`] = { layerId: 1, ms: 1, font: { name: 'Inter', status: 'found', isSubstitute: false, candidates: [], location: files[(l.doc as { k: { font: string } }).k.font] as string } };
  return { app: { version: '26.5x89', buildNumber: 89, esVersion: '4.5.6', os: 'Macintosh OS 26.5.1/64' }, pref: { state: 'off' }, buildId, calibration: '26.5-mac', chunks: [], layers, warnings: [], summary: { layers: 0, built: 0, failed: 0, skipped: 0, textLayers: 3, substitutedFonts: 0, presets: 0, presetFailures: 0, ms: 1 }, presets: [], easeArityAdjusted: [], commands: [], color: { workingSpaceBefore: 'sRGB', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 }, channel: 'file', projectPath: '/tmp/x.aep', frames: [] } as unknown as RunJson;
}

test('the machine that built judges with its own snapshot, fonts and all, as at a2e8151: no stale prediction and no font masked as substituted', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-portable-'));
  try {
    const { doc, files } = predicted();
    const buildId = '01JBSESSI0N000000000000000';
    const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId, aeTarget: '26.5' });
    mkdirSync(path.join(res.dir, 'EVIDENCE'), { recursive: true });
    const run = runOn(doc, files, buildId);
    writeFileSync(path.join(res.dir, 'EVIDENCE', 'run.json'), JSON.stringify(run));
    // what aeb evidence ingest hands its compare: the snapshot readEvidence found
    const read = readEvidence(res.dir);
    assert.equal(read.snapshot?.file, res.snapshot, 'the full copy in .aeb, where the build left it');
    const snap = (read.snapshot?.doc as Snapshot).doc;
    assert.deepEqual(stalePredictions(snap, run, 'evidence').items, [], 'the face AE drew is the face the import measured');
    const [fontsMod, lottieMod, shared] = await Promise.all([import('../../src/fonts/index.ts'), import('../../src/lottie/index.ts'), import('../../src/shared/index.ts')]);
    const prepared = prepareWith({ fonts: fontsMod, lottie: lottieMod }, snap, read.snapshot?.file as string, tmp, { glyphs: true, stage: 'evidence' });
    assert.deepEqual([...prepared.substituted], [], 'every face is on disk where the import found it');
    assert.deepEqual(prepared.report.filter((i) => i.code === 'FONT_FILE_MISSING'), []);
    const rects = compareRectsWith(shared, snap, { substituted: prepared.substituted, report: prepared.report }, undefined, 0);
    assert.deepEqual(rects.masked.filter((m) => m.code === 'FONT_SUBSTITUTED'), [], 'so no text is masked from the compare');
    // aeb ae ingest reads the same copy, so the document it writes draws the same faces
    const base = findSnapshot(res.dir, buildId, readBundleManifest(res.dir)?.manifest ?? null, findExpected(res.dir, buildId, readBundleManifest(res.dir)?.manifest ?? null, { searchRoots: [res.dir, tmp] }), { searchRoots: [res.dir, tmp] });
    assert.equal(base, res.snapshot);

    // another machine has the bundle alone: it reads the bundle's copy, which merges (P3-3)
    const away = mkdtempSync(path.join(os.tmpdir(), 'aeb-away-'));
    try {
      cpSync(res.dir, path.join(away, 'home-01'), { recursive: true });
      const there = readEvidence(path.join(away, 'home-01'), { searchRoots: [path.join(away, 'home-01'), away] });
      assert.equal(there.snapshot?.file, path.join(away, 'home-01', 'snapshot.json'));
      const carried = (there.snapshot?.doc as Snapshot).doc;
      assert.equal(carried.meta.buildId, buildId);
      assert.deepEqual(carried.fonts.map((f) => f.resolved?.file), ['Inter-Bold.otf', 'Inter-Regular.otf'], 'no builder path travels');
      assert.equal(carried.comps.flatMap((c) => c.layers).length, snap.comps.flatMap((c) => c.layers).length, 'and it is the whole document');
    } finally {
      rmSync(away, { recursive: true, force: true });
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
