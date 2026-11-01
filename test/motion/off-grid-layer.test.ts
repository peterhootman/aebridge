// L-53: L-47's branch keyed on the key's own offset, so a 2e-9 s nudge on a plain stretch 100 layer gave every reading of that segment about
// 1,000 times the room. The branch now needs a layer that can put a key off the grid. The other half is that it must not lose one that can: L-28
// reads keys off their frame on a plain layer past 512 s, and a time between two ticks moves at any stretch, so those stay on the branch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeirProject, Comp, ExportDoc, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, lengthShare, type EaseCheckResult } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { keyTimeScale } from '../fake-ae/host.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';

const scene = (fps: number): AeirProject => runScript(script(`
  import { motion } from 'aeb/motion';
  export default motion('Home', ({ comp }) => { comp.fps(${fps}); });
`), fixture(), { script: 'motion/scene.js' });

const keyed = (fps = 30): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ sel }) => {
    sel('Hero').rotation.keys([[0, 0], [30, 3000], [60, 100]], { ease: ease.inOutCubic });
  });
`), scene(fps), { script: 'motion/test.js' });

const hero = (doc: AeirProject): Layer => (doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer;
const check = (b: BuiltRun, actual: ExportDoc): EaseCheckResult => checkEases({ snapshot: b.snapshot, expected: b.expected, actual, run: b.run.run });

function withBuild(doc: AeirProject, f: (b: BuiltRun) => void): void {
  const b = buildAndRun(doc);
  try {
    f(b);
  } finally {
    b.cleanup();
  }
}

function leaf(d: ExportDoc, mn: string): RawProperty {
  const layer = d.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'Hero');
  assert.ok(layer);
  const stack: PropertyGroup[] = [layer.props];
  while (stack.length > 0) {
    for (const c of (stack.pop() as PropertyGroup).children) {
      if (c.mn === mn) return c as RawProperty;
      if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
    }
  }
  throw new Error(`no ${mn}`);
}

/** Moves every reading of the track by `by`, the way a curve 5e-5 s off would read, and nudges each key by `nudge` s. */
function shifted(b: BuiltRun, by: number, nudge: number): ExportDoc {
  const actual = channelPrecision(structuredClone(b.run.export));
  const rotation = leaf(actual, 'ADBE Rotate Z');
  for (const k of rotation.keys ?? []) k.t += nudge;
  for (const row of rotation.played?.rows ?? []) for (let j = 1; j < row.length; j++) row[j] = (row[j] as number) + by;
  return actual;
}

const readings = (r: EaseCheckResult): string[] => r.failures.filter((f) => f.field.startsWith('played[')).map((f) => f.field);

test('a 2e-9 s nudge on a plain layer buys its readings no room: the same readings fail with the nudge and without', () => {
  withBuild(keyed(), (b) => {
    assert.equal(check(b, channelPrecision(b.run.export)).pass, true);
    const plain = readings(check(b, shifted(b, 0.05, 0)));
    const nudged = readings(check(b, shifted(b, 0.05, 2e-9)));
    assert.ok(plain.length >= 3, plain.join(', '));
    assert.deepEqual(nudged, plain);
  });
});

test('nor does it buy a derived speed the length share', () => {
  const want = [{ t: 0, v: 0 }, { t: 1 / 3, v: 1 }];
  const got = [{ t: 0, v: 0 }, { t: 1 / 3 + 2e-9, v: 1 }];
  assert.equal(lengthShare(want as never, got as never, [0], { fps: 30 } as never), 0);
  assert.equal(lengthShare(want as never, got as never, [0], { fps: 30, startTime: 7 } as never), 0, 'a whole frame is a whole number of ticks');
  assert.ok(lengthShare(want as never, got as never, [0], { fps: 30, stretch: 133 } as never) > 0, 'a stretch can put a key there');
});

test('on a stretched layer the same readings pass: that layer can put a key off the grid, as L-47 wrote it', () => {
  const doc = keyed();
  hero(doc).stretch = 133;
  withBuild(doc, (b) => {
    const right = channelPrecision(b.run.export);
    assert.equal(check(b, right).pass, true);
    assert.deepEqual(readings(check(b, shifted(b, 0.05, 0))), []);
  });
});

// Controls: each of these passes on the old tree too, since it had no bound. They are here for the bound: a rule that read only the stretch and
// the start would fail every one of these right builds.
test('a right build past 512 s on a plain layer passes: L-28 reads 47 percent of those frames one tick off, 3.3e-5 s', () => {
  const long = scene(30);
  (long.comps[0] as Comp).durationFrames = 20000;
  hero(long).outPoint = 20000;
  const doc = runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Hero').rotation.keys([[16000, 0], [16003, 3000], [16015, 100]], { ease: ease.inOutCubic });
    });
  `), long, { script: 'motion/test.js' });
  withBuild(doc, (b) => {
    const actual = channelPrecision(b.run.export);
    const off = (leaf(actual, 'ADBE Rotate Z').keys ?? []).map((k, i) => Math.abs(k.t - ([16000, 16003, 16015][i] as number) / 30));
    assert.ok(Math.max(...off) > 1e-9, `the keys should sit off their frames: ${off.join(', ')}`);
    const r = check(b, actual);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  });
});

test('a right build with a key between two ticks on a plain layer passes: frame 30.3 is 31,027.2 ticks at 30 fps', () => {
  const doc = keyed();
  const rotation = hero(doc).transform.rotation as { keys: { t: number }[] };
  (rotation.keys[1] as { t: number }).t = 30.3;
  withBuild(doc, (b) => {
    const actual = channelPrecision(b.run.export);
    const k = (leaf(actual, 'ADBE Rotate Z').keys ?? [])[1] as { t: number };
    assert.ok(Math.abs(k.t - 30.3 / 30) > 1e-9, `${k.t}`);
    const r = check(b, actual);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  });
});

test('a right build on a start between ticks passes, and its keys stay on the branch: 0.3 of a frame is 307.2 ticks at 30 fps', () => {
  const doc = keyed();
  hero(doc).startTime = 0.3;
  withBuild(doc, (b) => {
    const actual = channelPrecision(b.run.export);
    const k = (leaf(actual, 'ADBE Rotate Z').keys ?? [])[1] as { t: number };
    assert.ok(Math.abs(k.t - 30 / 30) > 1e-9, `${k.t}`);
    const r = check(b, actual);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  });
});

test('a right build on a rate p33 never read passes, with frames between ticks on the fake\'s rule', () => {
  withBuild(keyed(12.5), (b) => {
    const actual = channelPrecision(b.run.export);
    const k = (leaf(actual, 'ADBE Rotate Z').keys ?? [])[1] as { t: number };
    assert.ok(Math.abs(k.t - 30 / 12.5) > 1e-9, `${k.t}`);
    const r = check(b, actual);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  });
});

test('the rule, row by row, and its ticks are p33\'s, the same the fake keeps', async () => {
  const { keyCanDrift } = await import('../../src/motion/played.ts') as unknown as { keyCanDrift: (seconds: number, place: { fps: number; stretch?: number; startTime?: number }) => boolean };
  assert.ok(typeof keyCanDrift === 'function');
  for (const fps of [24, 25, 30, 60, 23.976, 29.97, 59.94]) {
    const whole = (f: number): number => Math.abs((f / fps) * keyTimeScale(fps) - Math.round((f / fps) * keyTimeScale(fps)));
    assert.ok(whole(1) < 1e-6, `${fps}: a frame is a whole number of ticks`);
    for (const f of [0, 1, 7, 29, 30, 300, 9000]) assert.equal(keyCanDrift(f / fps, { fps }), false, `${fps} frame ${f}`);
    assert.equal(keyCanDrift(90 / fps, { fps, startTime: 12 }), false, `${fps} a whole-frame start`);
    assert.equal(keyCanDrift(1 / fps, { fps, stretch: 133 }), true, `${fps} a stretch`);
    assert.equal(keyCanDrift(1 / fps, { fps, stretch: 200 }), true, `${fps} any stretch but 100, as the ruling gives it`);
    assert.equal(keyCanDrift(1 / fps, { fps, startTime: 1 / 7 }), true, `${fps} a start between ticks`);
    assert.equal(keyCanDrift((10 + 1 / 7) / fps, { fps }), true, `${fps} a time between ticks`);
  }
  assert.equal(keyCanDrift(601 / 3, { fps: 30 }), false, 'below 512 s a frame stays a frame');
  assert.equal(keyCanDrift(16003 / 30, { fps: 30 }), true, 'past it float32 moves one');
  assert.equal(keyCanDrift(1, { fps: 15 }), true, 'a rate p33 never read keeps L-47\'s rule');
  assert.equal(keyCanDrift(1, { fps: 30, startTime: 7.5 }), false, 'half a frame is 512 ticks at 30 fps');
});
