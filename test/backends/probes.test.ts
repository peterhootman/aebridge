// The skottie-native and browser columns of docs/fidelity.json are measured: every cell marked `measured` is re-checked here
// on that backend, as src/lottie/probes.test.ts does for canvaskit. An engine upgrade that changes a result fails the test
// instead of silently mislabelling the preview. Skipped, with the reason, where the optional package or a browser is absent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFidelityTable, runProbes } from '../../src/lottie/index.ts';
import { probeContext, rendererFor, unavailable } from './harness.ts';

for (const backend of ['skottie-native', 'browser'] as const) {
  test(`every measured ${backend} cell of docs/fidelity.json matches what ${backend} draws`, async (t) => {
    const why = unavailable(backend);
    if (why) {
      t.skip(why);
      return;
    }
    const r = await rendererFor(backend);
    try {
      const results = new Map((await runProbes(r.render, probeContext())).map((x) => [x.detect, x]));
      const mismatches: string[] = [];
      let measured = 0;
      for (const f of loadFidelityTable().features) {
        const cell = f.support[backend];
        if (cell.evidence !== 'measured') continue;
        measured++;
        const got = results.get(f.detect);
        if (!got) mismatches.push(`${f.detect}: no probe result`);
        else if (got.level !== cell.level) mismatches.push(`${f.detect}: table says ${cell.level}, ${backend} shows ${got.level} (${got.observed})`);
      }
      assert.deepEqual(mismatches, []);
      assert.ok(measured >= 40, `only ${measured} measured cells on ${backend}`);
    } finally {
      await r.close();
    }
  });
}
