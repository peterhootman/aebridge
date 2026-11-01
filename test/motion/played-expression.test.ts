// L-49: `valueAtTime(t, false)` is the value after the expression, so a keyed track with one read the expression's output against the keys'
// curve and a right build failed. AE read it: handoff/final-expr-01, Scale under wiggle(2, 10), 99.4 where the keys' curve asks 103.5. The
// fake evaluates no expression, so a track with one reads 7 off its keys unless the exporter asks for the value before the expression.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Comp, Layer } from '../../src/ir/types.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

function keyedWithExpression(): AeirProject {
  const doc = runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Hero').scale.keys([[0, [100, 100]], [30, [150, 120]]], { ease: ease.inOutCubic });
    });
  `), fixture(), { script: 'motion/test.js' });
  const hero = (doc.comps[0] as Comp).layers.find((l: Layer) => l.name === 'Hero') as Layer;
  (hero.transform.scale as { expression?: string }).expression = 'wiggle(2, 10)';
  return doc;
}

const played = (patch?: (dir: string) => void): { pass: boolean; fields: string[]; readings: number } => {
  const built = buildAndRun(keyedWithExpression(), { allowExpressions: true, ...(patch ? { patch } : {}) });
  try {
    const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export) });
    return { pass: r.pass, fields: r.failures.map((f) => f.field), readings: r.played.readings };
  } finally {
    built.cleanup();
  }
};

test('a keyed track with an expression is judged on its keys, not on what the expression makes of them', () => {
  const r = played();
  assert.deepEqual(r.fields, []);
  assert.equal(r.pass, true);
  assert.equal(r.readings, 6, "three on Hero's scale, three on the Spinner dot the scene keys");
});

test('asked for the value after the expression, the same right build fails the tier, which is what AE did', () => {
  const r = played((dir) => {
    const file = path.join(dir, 'aeb-export.jsx');
    const text = readFileSync(file, 'latin1');
    const next = text.replace('at[j], true)', 'at[j], false)');
    assert.notEqual(next, text, 'the exporter holds the reading this test turns');
    writeFileSync(file, next, 'latin1');
  });
  assert.equal(r.pass, false);
  assert.deepEqual(r.fields, ['played[0.25]', 'played[0.5]', 'played[0.75]']);
});
