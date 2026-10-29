// The canvaskit column of docs/fidelity.json is measured: every cell marked `measured` is re-checked here on the vendored
// CanvasKit, so a CanvasKit upgrade that changes a result fails CI instead of silently mislabelling the preview.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { FontRef } from '../ir/types.ts';
import { charFor, openRenderFont } from './glyphs.ts';
import { loadFidelityTable } from './fidelity.ts';
import { runProbes, type ProbeContext } from './probes.ts';
import { ckRender, helveticaBytes } from './test-util.ts';

const HELV = helveticaBytes();
const TEXT = new Set(['text:chars', 'text:no-chars', 'text:animators', 'text:box', 'text:stroke']);

test('every measured canvaskit cell of docs/fidelity.json matches what CanvasKit draws', async () => {
  const ctx: ProbeContext = {};
  if (HELV) {
    const ref: FontRef = { id: 'p', family: 'Helvetica', style: 'Regular', weight: 400, italic: false, postScriptName: 'Helvetica' };
    const font = openRenderFont({ id: 'p', family: 'Helvetica', style: 'Regular', bytes: HELV }, ref);
    ctx.chars = ['H', 'I'].map((c) => charFor(font, c, { fFamily: 'Probe', fStyle: 'Regular' })).filter((c) => c !== null);
    ctx.font = { bytes: HELV, family: 'Helvetica' };
  }
  const results = new Map((await runProbes(ckRender, ctx)).map((r) => [r.detect, r]));
  const mismatches: string[] = [];
  for (const f of loadFidelityTable().features) {
    const cell = f.support.canvaskit;
    if (cell.evidence !== 'measured') continue;
    if (!HELV && TEXT.has(f.detect)) continue; // the text probes need a real face
    const r = results.get(f.detect);
    if (!r) mismatches.push(`${f.detect}: no probe result`);
    else if (r.level !== cell.level) mismatches.push(`${f.detect}: table says ${cell.level}, CanvasKit shows ${r.level} (${r.observed})`);
  }
  assert.deepEqual(mismatches, []);
});
