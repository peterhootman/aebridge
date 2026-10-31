// Decision R3 in the CLI: the compare leaves carry a text layer's FONT_METRICS_DIFFER prediction (fontDelta, comp px, and
// the justification it grows away from) only when the importer stored one, and only for an unrotated layer, so every other
// text keeps the strict D1 bbox gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AeirProject } from '../ir/types.ts';
import { fontPrediction, stalePredictions, withoutPrediction } from './render.ts';
import type { Layer } from '../ir/types.ts';

function textLayer(predicted: Record<string, number>, justification = 0, rotation = 0): Layer {
  return {
    id: 'fig:9:7',
    kind: 'text',
    transform: { rotation: { k: rotation } },
    doc: { k: { text: 'x', font: 'f', size: 13, tracking: 0, leading: 16, justification, runs: [] } },
    place: { target: { baseline: [0, 0] }, predicted: { firstBaselineFromTop: 13, lineCount: 1, aeFirstBaselineFromTop: 9.5, lineHeightPx: 16, contentHeight: 16, boxSafetyPx: 0, ...predicted }, hardWrapped: false },
  } as unknown as Layer;
}

test('fontPrediction: the stored delta and the justification, or null', () => {
  assert.deepEqual(fontPrediction(textLayer({ fontWidthDeltaPx: 1.557 })), { fontDelta: 1.557, justify: 0 });
  assert.deepEqual(fontPrediction(textLayer({ fontWidthDeltaPx: -1.27 }, 2)), { fontDelta: -1.27, justify: 2 });
  assert.equal(fontPrediction(textLayer({})), null, 'no prediction: strict gate');
  assert.equal(fontPrediction(textLayer({ fontWidthDeltaPx: 1.5 }, 0, 90)), null, 'a rotated text keeps the strict gate');
  assert.equal(fontPrediction({ ...textLayer({ fontWidthDeltaPx: 1.5 }), kind: 'shape' } as unknown as Layer), null);
});

test('the prediction is dropped where both images draw the installed face (AE against the preview)', () => {
  const leaves = [{ id: 'a', rect: { x: 0, y: 0, width: 9, height: 9 }, text: true, fontDelta: 1.5, justify: 2, em: 13 }, { id: 'b', rect: { x: 0, y: 0, width: 9, height: 9 }, text: false }];
  assert.deepEqual(withoutPrediction(leaves), [{ id: 'a', rect: { x: 0, y: 0, width: 9, height: 9 }, text: true, em: 13 }, leaves[1]]);
});

test('a prediction is bound to the file it was made with: another file in run.json is FONT_PREDICTION_STALE, none binds nothing', () => {
  const layer = { ...textLayer({ fontWidthDeltaPx: 1.557 }), id: 'fig:9:7', doc: { k: { justification: 0, font: 'font:a' } } };
  const doc = { fonts: [{ id: 'font:a', resolved: { file: '/fonts/Inter-Regular.otf' } }], comps: [{ layers: [layer] }] } as unknown as AeirProject;
  const run = (location?: string) => ({ layers: { 'aeb:fig:9:7': { font: { status: 'found', ...(location ? { location } : {}) } } } });
  assert.deepEqual(stalePredictions(doc, run('/fonts/Inter-Regular.otf'), 'evidence').items, []);
  assert.deepEqual(stalePredictions(doc, run(), 'evidence').items, []);
  const stale = stalePredictions(doc, run('/other/Inter-Regular.ttf'), 'evidence');
  assert.deepEqual([...stale.ids], ['fig:9:7']);
  assert.equal(stale.items[0]?.code, 'FONT_PREDICTION_STALE');
  assert.equal(stale.items[0]?.level, 'warn');
});

test('another spelling of the same font file is not stale; two real files are', { skip: process.platform === 'win32' && 'links need a privilege on Windows' }, () => {
  const dir = mkdtempSync(path.join(realpathSync(tmpdir()), 'aeb-font-path-'));
  try {
    const file = path.join(dir, 'Inter-Regular.otf');
    const other = path.join(dir, 'Inter-Medium.otf');
    writeFileSync(file, 'a');
    writeFileSync(other, 'b');
    const link = path.join(dir, 'link');
    symlinkSync(dir, link);
    const layer = { ...textLayer({ fontWidthDeltaPx: 1.5 }), id: 'fig:1:1', doc: { k: { justification: 0, font: 'font:a' } } };
    const doc = { fonts: [{ id: 'font:a', resolved: { file } }], comps: [{ layers: [layer] }] } as unknown as AeirProject;
    const run = (location: string) => ({ layers: { 'aeb:fig:1:1': { font: { status: 'found', location } } } });
    assert.deepEqual(stalePredictions(doc, run(path.join(link, 'Inter-Regular.otf')), 'evidence').items, []);
    assert.equal(stalePredictions(doc, run(path.join(link, 'Inter-Medium.otf')), 'evidence').items[0]?.code, 'FONT_PREDICTION_STALE');
    assert.equal(stalePredictions(doc, run(other), 'evidence').items[0]?.code, 'FONT_PREDICTION_STALE');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
