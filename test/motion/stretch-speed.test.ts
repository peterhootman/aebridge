// L-40: AE keeps a key's speed per second of the layer's own time, so on a stretched layer a speed in units per composition second draws
// another curve, and AE stores it all the same. handoff/played-stretch-01 on 26.5: stretch 200 read a LINEAR 40 per second as 80, and a
// literal ease on Opacity read 33.12 where the curve asks 34.44. The build used to write the IR's number; only the played tier could say so.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { trackSpeedUnit } from '../../src/ae/track-info.ts';
import type { AeirProject, Comp, Layer } from '../../src/ir/types.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const eased = (stretch: number): AeirProject => {
  const doc = runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Hero').opacity.keys([[0, 20], [30, 80]], { ease: ease.outExpo });
      sel('Hero').rotation.keys([[0, 0], [30, 90]]);
      sel('Hero').position.keys([[0, [100, 100]], [30, [150, 160]]], { ease: ease.outExpo });
      sel('Fab').rotation.keys([[0, 0], [30, 90]], { ease: ease.ae(0, 33, 120, 50) });
      sel('Spinner:precomp').timeRemap.keys([[0, 0], [30, 45]], { ease: ease.outExpo });
    });
  `), fixture(), { script: 'motion/test.js' });
  for (const layer of (doc.comps[0] as Comp).layers) if (['Hero', 'Fab', 'Spinner'].includes(layer.name)) layer.stretch = stretch;
  return doc;
};

const check = (b: BuiltRun): ReturnType<typeof checkEases> => checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export), run: b.run.run });

let at200: BuiltRun, at50: BuiltRun;
before(() => {
  at200 = buildAndRun(eased(200));
  at50 = buildAndRun(eased(50));
});
after(() => {
  at200.cleanup();
  at50.cleanup();
});

test('a stretched layer plays the curve the IR asks for, at 200 and at 50', () => {
  for (const b of [at200, at50]) {
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
    assert.ok(r.played.judged >= 5, JSON.stringify(r.played));
  }
});

test('keys off the frame grid pass on a right build: stretch 133 with an offset, the rule itself is in off-grid.test.ts', () => {
  const doc = eased(133);
  for (const layer of (doc.comps[0] as Comp).layers) if (['Hero', 'Fab', 'Spinner'].includes(layer.name)) layer.startTime = 7;
  const off = buildAndRun(doc);
  try {
    assert.deepEqual(check(off).failures.slice(0, 2), []);
  } finally {
    off.cleanup();
  }
});

test('the unit is the time a layer second takes, and SHAPE has none', () => {
  const layer = { kind: 'shape', stretch: 200, effects: [], contents: [] } as unknown as Layer;
  assert.equal(trackSpeedUnit('/transform/rotation', layer, 800), 0.5);
  assert.equal(trackSpeedUnit('/transform/rotation', { ...layer, stretch: 50 } as Layer, 800), 2);
  assert.equal(trackSpeedUnit('/transform/rotation', { ...layer, stretch: 100 } as Layer, 800), 1);
  assert.equal(trackSpeedUnit('/transform/rotation', { ...layer, stretch: -100 } as Layer, 800), 1, 'no reading has been taken of a reversed layer');
});

test('the old build, which wrote the IR\'s number on a stretched layer, fails the played tier', () => {
  const noUnit = (dir: string): void => {
    // every speed back to what the IR holds, as the runtime read it before L-40: the chunk is left alone, the emitter divides it again
    const file = path.join(dir, 'lib', 'aeb-runtime.jsx');
    const text = readFileSync(file, 'latin1');
    const anchor = "(typeof info.scale === 'number' ? info.scale : 1), inf)";
    assert.ok(text.includes(anchor), 'the anchor is gone from aeb-runtime.jsx: update this test');
    writeFileSync(file, text.replace(anchor, "(typeof info.scale === 'number' ? info.scale : 1) * (typeof info.layer.stretch === 'number' && info.path.join('/').indexOf('Vector Shape') < 0 ? 100 / info.layer.stretch : 1), inf)"), 'latin1');
  };
  const wrong = buildAndRun(eased(200), { patch: noUnit });
  try {
    const rows = check(wrong).failures.filter((f) => f.tier === 'played');
    assert.ok(rows.length > 0, 'no played row failed');
    assert.ok(new Set(rows.map((f) => f.pointer)).size >= 3, JSON.stringify([...new Set(rows.map((f) => f.pointer))]));
  } finally {
    wrong.cleanup();
  }
});
