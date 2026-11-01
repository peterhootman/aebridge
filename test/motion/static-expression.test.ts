// L-61, the static twin of L-49: `value` is the value after the expression, so a static leaf under one went out as the expression's output and a
// right build failed `static`. AE read it: handoff/last-xc-01, an animator's Opacity 40 under `value + 30` read 70, a selector's Start 10 under
// `value + 5` read 15. The exporter reads `valueAtTime(0, true)` there. The fake evaluates no expression, so one reads 7 off the value under it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Comp, Layer } from '../../src/ir/types.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

interface Under { k: unknown; expression?: string }

function staticsUnderExpressions(): AeirProject {
  const doc = runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      const t = sel('Card title');
      t.text.opacity.set(40);
      t.text.range.start.set(10);
      t.text.range.end.set(90);
      sel('Hero').scale.keys([[0, [100, 100]], [30, [150, 120]]], { ease: ease.inOutCubic });
    });
  `), fixture(), { script: 'motion/test.js' });
  const layers = (doc.comps[0] as Comp).layers;
  const title = layers.find((l: Layer) => l.name === 'Card title') as Extract<Layer, { kind: 'text' }>;
  const animator = title.animators[0] as { props: { opacity: Under }; selectors: { start: Under; end: Under }[] };
  animator.props.opacity.expression = 'value + 30';
  (animator.selectors[0] as { start: Under }).start.expression = 'value + 5';
  (animator.selectors[0] as { end: Under }).end.expression = 'value - 5';
  title.transform.rotation = { k: 12, expression: 'value + 10' };
  return doc;
}

const leaf = (o: unknown, mn: string): Record<string, unknown> | null => {
  if (o === null || typeof o !== 'object') return null;
  const n = o as { mn?: string; children?: unknown[]; comps?: unknown[]; layers?: unknown[]; props?: unknown };
  if (n.mn === mn) return n as Record<string, unknown>;
  for (const c of [...(n.comps ?? []), ...(n.layers ?? []), ...(n.children ?? []), n.props]) {
    const hit = leaf(c, mn);
    if (hit) return hit;
  }
  return null;
};

const run = (patch?: (dir: string) => void): { pass: boolean; rows: string[]; opacity: unknown; rotation: unknown; texts: unknown[] } => {
  const built = buildAndRun(staticsUnderExpressions(), { allowExpressions: true, ...(patch ? { patch } : {}) });
  try {
    const actual = channelPrecision(built.run.export);
    const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual });
    const op = leaf(actual, 'ADBE Text Opacity'), rot = leaf(actual.comps.flatMap((c: unknown) => (c as { layers: unknown[] }).layers).find((l) => leaf(l, 'ADBE Text Opacity')), 'ADBE Rotate Z');
    return { pass: r.pass, rows: r.failures.map((f) => `${f.field} ${f.pointer} ${String(f.expected)} ${String(f.actual)}`), opacity: op?.['value'], rotation: rot?.['value'], texts: [op?.['expression'], rot?.['expression']] };
  } finally {
    built.cleanup();
  }
};

test('a static leaf under an expression goes out as what is under it, with the text beside it, and a right build passes', () => {
  const r = run();
  assert.deepEqual(r.rows, []);
  assert.equal(r.pass, true);
  assert.equal(r.opacity, 40);
  assert.equal(r.rotation, 12, 'a leaf no row compares reads the same way: Phase 3 reads this value as the document');
  assert.deepEqual(r.texts, ['value + 30', 'value + 10']);
});

test('reading `value` there is the value after the expression, and the same right build fails `static`, which is what AE did', () => {
  const r = run((dir) => {
    const file = path.join(dir, 'aeb-export.jsx');
    const text = readFileSync(file, 'latin1');
    const next = text.replace('expression === null ? p.value : p.valueAtTime(0, true)', 'p.value');
    assert.notEqual(next, text, 'the exporter holds the reading this test turns');
    writeFileSync(file, next, 'latin1');
  });
  assert.equal(r.pass, false);
  assert.deepEqual(r.rows, [
    'static /animators/0/props/opacity 40 47',
    'static /animators/0/selectors/0/start 10 17',
    'static /animators/0/selectors/0/end 90 97',
  ]);
  assert.equal(r.rotation, 19);
});
