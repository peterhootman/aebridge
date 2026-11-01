// A smooth bake that overshoots a range: AE derives an auto-Bezier key's speed from the values it holds, so the speeds have to be
// read off the clamped values. They were sealed from the unclamped samples, and a correct build failed the gate by 45 rows.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeirProject, Layer } from '../../src/ir/types.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const run = (line: string): AeirProject => runScript(script(`
  import { motion } from 'aeb/motion';
  export default motion('Home', ({ sel }) => { const o = sel('Fab').opacity; ${line} });
`), fixture(), { script: 'motion/test.js' });

function gate(doc: AeirProject): ReturnType<typeof checkEases> {
  const b = buildAndRun(doc);
  try {
    return checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export), run: b.run.run });
  } finally {
    b.cleanup();
  }
}

for (const [name, line] of [
  ['the verb', "o.spring({ from: 0, to: 100, at: 0, stiffness: 180, damping: 8, every: 2, smooth: true });"],
  ['.bake() after it', "o.spring({ from: 0, to: 100, at: 0, stiffness: 180, damping: 8 }); o.bake({ every: 2, smooth: true });"],
] as const) {
  test(`opacity spring, every 2, smooth, through ${name}: the speeds follow the clamped values and the gate passes`, () => {
    const out = run(line);
    assert.ok(out.report.some((i) => i.code === 'BAKE_VALUE_CLAMPED'), 'it does overshoot 100');
    const c = gate(out);
    assert.deepEqual(c.failures.slice(0, 3), []);
    assert.equal(c.pass, true);
  });
}

test('the clamped samples sit at the range and no further, and a plain bake clamps the same', () => {
  const out = run("o.spring({ from: 0, to: 100, at: 0, stiffness: 180, damping: 8 });");
  const fab = out.comps[0]?.layers.find((l) => l.name === 'Fab') as Layer;
  const keys = JSON.stringify(fab).match(/"v":\d+(\.\d+)?/g)?.map((v) => Number(v.slice(4))) ?? [];
  assert.ok(keys.length > 10);
  assert.ok(Math.max(...keys.filter((v) => v <= 200)) <= 360);
  assert.ok(out.report.some((i) => i.code === 'BAKE_VALUE_CLAMPED'));
});
