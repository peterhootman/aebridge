// The canvaskit column of docs/fidelity.json is measured: every cell marked `measured` is re-checked here on the vendored
// CanvasKit, so a CanvasKit upgrade that changes a result fails CI instead of silently mislabelling the preview.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canvasKitDocument } from '../render/backends/canvaskit.ts';
import type { LottieDoc } from '../render/types.ts';
import { probeContext } from '../../test/backends/harness.ts';
import { loadFidelityTable } from './fidelity.ts';
import { runProbes, type RenderFn } from './probes.ts';
import { ckRender } from './test-util.ts';

// through the document rewrite the canvaskit backend renders with (doc tracking), so the table says what `aeb render` draws
const render: RenderFn = (lottie, assets, frame) => ckRender(canvasKitDocument(lottie as unknown as LottieDoc) as unknown as Record<string, unknown>, assets, frame);

test('every measured canvaskit cell of docs/fidelity.json matches what CanvasKit draws', async () => {
  const results = new Map((await runProbes(render, probeContext())).map((r) => [r.detect, r]));
  const mismatches: string[] = [];
  for (const f of loadFidelityTable().features) {
    const cell = f.support.canvaskit;
    if (cell.evidence !== 'measured') continue;
    const r = results.get(f.detect);
    if (!r) mismatches.push(`${f.detect}: no probe result`);
    else if (r.level !== cell.level) mismatches.push(`${f.detect}: table says ${cell.level}, CanvasKit shows ${r.level} (${r.observed})`);
  }
  assert.deepEqual(mismatches, []);
});
