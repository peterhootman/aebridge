// Decision R3 in the CLI: the compare leaves carry a text layer's FONT_METRICS_DIFFER prediction (fontDelta, comp px, and
// the justification it grows away from) only when the importer stored one, and only for an unrotated layer, so every other
// text keeps the strict D1 bbox gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fontPrediction } from './render.ts';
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
