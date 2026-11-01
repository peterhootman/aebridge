// L-47: a stretch can put a key between AE's ticks, and then AE's segment has its own length. Off the grid a right build used to fail: the
// gate modelled the key as a shift of the whole segment, and a changed length moves what a LINEAR side reads, what a written speed plays
// and, past 1e-4 s, the key's time itself. These hold both directions: a right build passes, and a wrong one still fails.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Comp, ExportDoc, Layer, PlayedReadings, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { channelPrecision, checkEases, lengthShare, type EaseCheckResult } from '../../src/motion/check.ts';
import { cubicAt, KEY_TICK, PlayedTrack, timeSlack } from '../../src/motion/played.ts';
import { runScript } from '../../src/motion/run.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { fixture, script } from './api-util.ts';
import { offGridCase } from './build-off-grid-case.ts';
import { buildEaseMatrix } from './build-ease-matrix.ts';

const STRETCHED = { fps: 30, stretch: 133 };

const SQUARE = (at: number): { closed: boolean; v: number[][]; i: number[][]; o: number[][] } => ({ closed: true, v: [[at, 0], [at + 10, 0], [at + 10, 10]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] });

function doc(body: string, stretch: number, fps = 30): AeirProject {
  const scene = runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ comp }) => { comp.fps(${fps}); });
  `), fixture(), { script: 'motion/scene.js' });
  const out = runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      ${body}
    });
  `), scene, { script: 'motion/test.js' });
  for (const layer of (out.comps[0] as Comp).layers) if (layer.name === 'Hero') layer.stretch = stretch;
  return out;
}

const check = (b: BuiltRun, actual?: ExportDoc): EaseCheckResult => checkEases({ snapshot: b.snapshot, expected: b.expected, actual: actual ?? channelPrecision(b.run.export), run: b.run.run });

function withBuild(d: AeirProject, f: (b: BuiltRun) => void, options?: Parameters<typeof buildAndRun>[1]): void {
  const b = buildAndRun(d, options);
  try {
    f(b);
  } finally {
    b.cleanup();
  }
}

function leaf(d: ExportDoc, mn: string): RawProperty {
  const l = d.comps.flatMap((c) => c.layers).find((x) => x.identity.name === 'Hero');
  assert.ok(l);
  const stack: PropertyGroup[] = [l.props];
  while (stack.length > 0) {
    for (const c of (stack.pop() as PropertyGroup).children) {
      if (c.mn === mn) return c as RawProperty;
      if (Array.isArray((c as PropertyGroup).children)) stack.push(c as PropertyGroup);
    }
  }
  throw new Error(`no ${mn}`);
}

const STEPS = Array.from({ length: 20 }, (_, i) => `[${i}, ${(30 * Math.sin(i / 3) + i * 7).toFixed(3)}]`).join(', ');
const LINEAR_STEPS = `sel('Hero').rotation.keys([${STEPS}]);`;

test('a 1-frame LINEAR segment off the grid reads delta over AE\'s own length, so a right build passes', () => {
  withBuild(doc(LINEAR_STEPS, 133), (b) => {
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
    assert.ok(r.played.judged >= 19, JSON.stringify(r.played));
  });
});

test('a literal ease plays over AE\'s length: a steep cubic on a short segment off the grid', () => {
  withBuild(doc(`sel('Hero').rotation.keys([[2, 11.467], [6, -492.238], [26, -211.189]], { ease: ease.ae(-1835.132, 8.132, 2694.601, 99.646) });`, 133), (b) => {
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  });
});

test('a handle is judged at the length the build wrote its speed for: y at 3 shares of the delta on a 1-frame segment', () => {
  withBuild(doc(`sel('Hero').rotation.keys([${STEPS}], { ease: ease.cubic(0.3, 2, 0.7, -1) });`, 133, 24), (b) => {
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.ok(r.byTier.handle > 0, 'the handle tier compared nothing');
    assert.equal(r.pass, true);
  });
});

test('a spatial side that reaches its end stays there: outExpo on 2-frame moves, whichever way the length went', () => {
  const keys = Array.from({ length: 12 }, (_, i) => `[${i * 2}, [${100 + i * 40}, ${200 + (i % 2) * 90}]]`).join(', ');
  withBuild(doc(`sel('Hero').position.keys([${keys}], { ease: ease.outExpo });`, 133), (b) => {
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  });
});

test('past about stretch 240 one tick of the layer\'s own time is more than 1e-4 s, and a right build passes at 730', () => {
  assert.equal(timeSlack(), 1e-4);
  assert.equal(timeSlack(100), 1e-4);
  assert.equal(timeSlack(50), 1e-4);
  assert.equal(timeSlack(133), 1e-4, 'every stretch a live run read keeps the old number');
  assert.equal(timeSlack(200), 1e-4);
  assert.equal(timeSlack(730), 7.3 * KEY_TICK);
  assert.equal(timeSlack(-730), 7.3 * KEY_TICK);
  const keys = Array.from({ length: 20 }, (_, i) => `[${i * 3}, ${(30 * Math.sin(i / 3) + i * 7).toFixed(3)}]`).join(', ');
  withBuild(doc(`sel('Hero').rotation.keys([${keys}]);`, 730), (b) => {
    const t = leaf(b.run.export, 'ADBE Rotate Z').keys?.map((k, i) => Math.abs(k.t - (i * 3) / 30)) ?? [];
    assert.ok(Math.max(...t) > 1e-4, `worst key ${Math.max(...t)}: this case is here for a key past 1e-4 s`);
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
  });
});

test('a key past the time rule still fails, on `t` and `keyTime`, at stretch 133 and at 730', () => {
  for (const [stretch, rule] of [[133, 1e-4], [730, 7.3 * KEY_TICK]] as const) {
    withBuild(doc(LINEAR_STEPS, stretch), (b) => {
      const mutated = (by: number): EaseCheckResult => {
        const actual = channelPrecision(structuredClone(b.run.export));
        const key = leaf(actual, 'ADBE Rotate Z').keys?.[5] as { t: number };
        key.t += by;
        return check(b, actual);
      };
      const rows = mutated(rule * 1.5).failures.filter((f) => f.key === 5).map((f) => f.field);
      assert.ok(rows.includes('t'), `stretch ${stretch}: ${rows.join(', ')}`);
      assert.ok(rows.includes('keyTime'), `stretch ${stretch}: ${rows.join(', ')}`);
    });
  }
});

test('a key a frame late is late, not off the grid: its readings fail as well as its time, on a plain layer and a stretched one', () => {
  for (const stretch of [100, 133]) {
    withBuild(doc(`sel('Hero').rotation.keys([[0, 0], [10, 90], [30, 20]], { ease: ease.inOutCubic });`, stretch), (b) => {
      const snapshot = structuredClone(b.snapshot);
      const rotation = ((snapshot.doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer).transform.rotation;
      assert.ok('keys' in rotation);
      for (const key of rotation.keys) key.t += 1;
      const r = checkEases({ snapshot, expected: b.expected, actual: channelPrecision(b.run.export) });
      const fields = r.failures.filter((f) => f.pointer === '/transform/rotation').map((f) => f.field);
      assert.ok(fields.includes('keyTime'), `stretch ${stretch}: ${fields.join(', ')}`);
      assert.ok(fields.filter((f) => f.startsWith('played[')).length >= 4, `stretch ${stretch}: ${fields.join(', ')}`);
    });
  }
});

test('the slack on a derived speed is the length\'s share of it and no more', () => {
  withBuild(doc(LINEAR_STEPS, 133), (b) => {
    const actual = channelPrecision(structuredClone(b.run.export));
    const got = leaf(actual, 'ADBE Rotate Z').keys ?? [];
    const want = leaf(b.expected, 'ADBE Rotate Z').keys ?? [];
    const k = got.findIndex((_, i) => i < got.length - 1 && lengthShare(want, got, [i], STRETCHED) > 1e-4);
    assert.ok(k >= 0, 'no segment moved: the fixture stopped reaching this rule');
    const we = want[k]?.ae?.easeOut[0]?.speed as number;
    const share = lengthShare(want, got, [k], STRETCHED);
    const held = (got[k]?.ae?.easeOut[0] as { speed: number });
    const rule = 1e-3 * Math.max(1, Math.abs(we)) + share * Math.abs(we);
    const run = (speed: number): string[] => {
      held.speed = speed;
      return check(b, actual).failures.filter((f) => f.key === k && f.field === 'speedOut[0]').map((f) => f.tier);
    };
    assert.deepEqual(run(we + rule * 0.9), []);
    assert.deepEqual(run(we + rule * 1.5), ['readback']);
  });
});

test('a LINEAR side gets the share of its own segment, not its neighbour\'s', () => {
  withBuild(doc(`sel('Hero').rotation.keys([[0, 0], [6, 40], [7, 80], [37, 400]]);`, 133), (b) => {
    const actual = channelPrecision(structuredClone(b.run.export));
    const got = leaf(actual, 'ADBE Rotate Z').keys ?? [];
    const want = leaf(b.expected, 'ADBE Rotate Z').keys ?? [];
    const short = lengthShare(want, got, [1], STRETCHED), long = lengthShare(want, got, [2], STRETCHED);
    assert.ok(short > 5e-4 && long < short / 10, `${short} ${long}: key 2 should sit off the grid between a short and a long segment`);
    const we = want[2]?.ae?.easeOut[0]?.speed as number;
    (got[2]?.ae?.easeOut[0] as { speed: number }).speed = we + (1e-3 * Math.abs(we) + long * Math.abs(we)) * 1.5;
    assert.deepEqual(check(b, actual).failures.filter((f) => f.key === 2).map((f) => f.field), ['speedOut[0]']);
  });
});

test('off the grid a reading gets the curve\'s travel over 1e-4 s, either way, and no more, at any stretch', () => {
  withBuild(doc(LINEAR_STEPS, 133), (b) => {
    const base = channelPrecision(structuredClone(b.run.export));
    const p = leaf(base, 'ADBE Rotate Z');
    const row = (p.played as PlayedReadings).rows[3] as number[];
    const got = p.keys ?? [];
    assert.ok(Math.abs((got[3] as { t: number }).t - 0.1) > 1e-9, 'segment 3 sits on the grid: this test holds nothing');
    const travel = (Math.abs((got[4]?.v as number) - (got[3]?.v as number)) / ((got[4] as { t: number }).t - (got[3] as { t: number }).t)) * 1e-4;
    const run = (by: number): string[] => {
      const actual = structuredClone(base);
      ((leaf(actual, 'ADBE Rotate Z').played as PlayedReadings).rows[3] as number[])[2] = (row[2] as number) + by;
      return check(b, actual).failures.map((f) => f.field);
    };
    assert.deepEqual(run(travel * 0.9), []);
    assert.deepEqual(run(-travel * 0.9), []);
    assert.deepEqual(run(travel * 2), ['played[0.5]']);
    assert.deepEqual(run(-travel * 2), ['played[0.5]']);
  });
});

test('at stretch 730 a key has more room than a reading: the time rule does not reach the readings (L-50)', () => {
  withBuild(doc(LINEAR_STEPS, 730), (b) => {
    const base = channelPrecision(structuredClone(b.run.export));
    const p = leaf(base, 'ADBE Rotate Z');
    const row = (p.played as PlayedReadings).rows[3] as number[];
    const got = p.keys ?? [];
    const travel = (Math.abs((got[4]?.v as number) - (got[3]?.v as number)) / ((got[4] as { t: number }).t - (got[3] as { t: number }).t)) * 1e-4;
    assert.ok(timeSlack(730) > 2 * 1e-4, 'at this stretch 2 x the reading rule sits inside the time rule, which is what this test turns on');
    const run = (by: number): string[] => {
      const actual = structuredClone(base);
      ((leaf(actual, 'ADBE Rotate Z').played as PlayedReadings).rows[3] as number[])[2] = (row[2] as number) + by;
      return check(b, actual).failures.map((f) => f.field);
    };
    assert.deepEqual(run(travel * 0.9), []);
    assert.deepEqual(run(travel * 2), ['played[0.5]']);
  });
});

test('off the grid a speed that is wrong still fails the played tier: L-40\'s old build on stretch 133', () => {
  const noUnit = (dir: string): void => {
    const file = path.join(dir, 'lib', 'aeb-runtime.jsx');
    const text = readFileSync(file, 'latin1');
    const anchor = "(typeof info.scale === 'number' ? info.scale : 1), inf)";
    assert.ok(text.includes(anchor), 'the anchor is gone from aeb-runtime.jsx: update this test');
    writeFileSync(file, text.replace(anchor, "(typeof info.scale === 'number' ? info.scale : 1) * (100 / 133), inf)"), 'latin1');
  };
  const body = `sel('Hero').opacity.keys([[0, 20], [30, 80]], { ease: ease.outExpo });
    sel('Hero').rotation.keys([[0, 0], [30, 90]], { ease: ease.ae(0, 33, 120, 50) });
    sel('Hero').position.keys([[0, [100, 100]], [30, [150, 160]]], { ease: ease.outExpo });`;
  withBuild(doc(body, 133), (b) => {
    const rows = check(b).failures.filter((f) => f.tier === 'played');
    assert.deepEqual([...new Set(rows.map((f) => f.pointer))].sort(), ['/contents/0/transform/opacity', '/transform/position', '/transform/rotation']);
  }, { patch: noUnit });
});

test('off the grid a handle whose speed is wrong still fails the handle tier', () => {
  withBuild(doc(`sel('Hero').rotation.keys([[0, 0], [7, 90], [9, 30]], { ease: ease.outCubic });`, 133), (b) => {
    const actual = channelPrecision(structuredClone(b.run.export));
    const ease = leaf(actual, 'ADBE Rotate Z').keys?.[0]?.ae?.easeOut[0] as { speed: number };
    ease.speed *= 1.01;
    assert.ok(check(b, actual).failures.some((f) => f.tier === 'handle' && f.field === 'handleOut.y[0]'));
  });
});

test('on the grid nothing changes: no share, and each length is the IR\'s to the bit', () => {
  const ir = [{ t: 0, v: 0 }, { t: 7, v: 1 }, { t: 30, v: 2 }];
  const seconds = ir.map((k) => ({ t: k.t / 30, v: k.v }));
  const near = seconds.map((k, i) => ({ ...k, t: k.t + (i === 1 ? 1e-10 : 0) }));
  const info = { kind: 'oneD', arity: 1 } as ConstructorParameters<typeof PlayedTrack>[0]['info'];
  for (const got of [seconds, near]) {
    const track = new PlayedTrack({ ...STRETCHED, ir, got, readings: undefined, info });
    assert.equal(track.offGrid(0), false);
    assert.equal(track.secondsOf(0), 7 / 30);
    assert.equal(track.secondsOf(1), 23 / 30);
    assert.equal(lengthShare(seconds, got, [0, 1], STRETCHED), 0);
  }
  const off = seconds.map((k, i) => ({ ...k, t: k.t + (i === 1 ? 2e-5 : 0) }));
  const track = new PlayedTrack({ ...STRETCHED, ir, got: off, readings: undefined, info });
  assert.equal(track.offGrid(0), true);
  assert.equal(track.secondsOf(0), (off[1] as { t: number }).t);
  assert.ok(Math.abs(lengthShare(seconds, off, [0], STRETCHED) - 2e-5 / (7 / 30 + 2e-5)) < 1e-12);
  const late = seconds.map((k, i) => ({ ...k, t: k.t + (i === 1 ? 1.5e-4 : 0) }));
  assert.equal(new PlayedTrack({ ...STRETCHED, ir, got: late, readings: undefined, info }).offGrid(0), false, 'past the rule a key is late');
  assert.equal(lengthShare(seconds, late, [0], STRETCHED), 0, 'and its speed gets nothing for it');
  assert.ok(lengthShare(seconds, late, [0], STRETCHED, 2e-4) > 0);
  assert.equal(new PlayedTrack({ ...STRETCHED, ir, got: late, readings: undefined, info, timeRule: 2e-4 }).offGrid(0), true, 'the rule is the layer\'s');
});

test('a roving key has no time of its own, so it moves no length', () => {
  const roving = { t: 7, v: 1, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [], easeOut: [], roving: true } };
  const want = [{ t: 0, v: 0 }, { ...roving, t: 7 / 30 }, { t: 1, v: 2 }];
  const got = want.map((k, i) => ({ ...k, t: k.t + (i === 1 ? 5e-5 : 0) }));
  assert.equal(lengthShare(want as never, got as never, [0, 1], STRETCHED), 0);
  const track = new PlayedTrack({ ...STRETCHED, ir: [{ t: 0, v: 0 }, roving as never, { t: 30, v: 2 }], got, readings: undefined, info: { kind: 'oneD', arity: 1 } as never });
  assert.equal(track.offGrid(0), false);
  assert.equal(track.offGrid(1), false);
});

test('the live case of L-47 builds, and the fake passes it: short segments on four off-grid stretches', () => {
  withBuild(offGridCase(), (b) => {
    const r = check(b);
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.equal(r.pass, true);
    const named = (b.snapshot.doc.comps[0] as Comp).layers.filter((l) => l.name.startsWith('off '));
    assert.equal(named.length, 20);
    assert.ok(r.played.judged >= 240, JSON.stringify(r.played));
  });
});

test('SHAPE takes no time: a path on a stretched layer holds its handles, on the grid and off it', () => {
  const cell = (stretch: number): AeirProject => {
    const d = buildEaseMatrix();
    const comp = d.comps[0] as Comp;
    comp.layers = comp.layers.filter((l) => l.name === 'SHAPE Path cubic inExpo');
    (comp.layers[0] as Layer).stretch = stretch;
    return d;
  };
  for (const stretch of [200, 133, 50]) {
    withBuild(cell(stretch), (b) => {
      const r = check(b);
      assert.deepEqual(r.failures.slice(0, 2), [], `stretch ${stretch}`);
      assert.ok(r.played.judged > 0);
    });
  }
  const ir = [{ t: 0, v: SQUARE(0), easeOut: { x: 0.2, y: 0.9 } }, { t: 1, v: SQUARE(100), easeIn: { x: 0.8, y: 0.1 } }];
  const got = ir.map((k, i) => ({ t: k.t / 30 + (i === 1 ? 5e-5 : 0), v: k.v }));
  const track = new PlayedTrack({ ...STRETCHED, ir, got, readings: undefined, info: { kind: 'shape', arity: 1 } as never });
  assert.equal(track.offGrid(0), true);
  assert.deepEqual(track.valueIn(0, 0.5), track.segment(0).at(0.5));
  const y = cubicAt({ x: 0.2, y: 0.9 }, { x: 0.8, y: 0.1 }, 0.5);
  assert.equal((track.valueIn(0, 0.5) as { v: number[][] }).v[0]?.[0], 100 * y, 'the handles as the IR holds them, whatever the length');
});

test('off the grid a curve past the property\'s range plays at its edge, as it does on the grid', () => {
  const ae = { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 50 }], easeOut: [{ speed: 4000, influence: 50 }] };
  const ir = [{ t: 0, v: 0, ae }, { t: 30, v: 100, ae }];
  const got = ir.map((k, i) => ({ t: k.t / 30 + (i === 1 ? 5e-5 : 0), v: k.v }));
  const info = { kind: 'oneD', arity: 1 } as never;
  const open = new PlayedTrack({ ...STRETCHED, ir: ir as never, got, readings: undefined, info });
  const held = new PlayedTrack({ ...STRETCHED, ir: ir as never, got, readings: undefined, info, range: [0, 100] });
  assert.equal(open.offGrid(0), true);
  assert.ok((open.valueIn(0, 0.5) as number) > 100, 'this curve should leave the range');
  assert.equal(held.valueIn(0, 0.5), 100);
});

test('a layer that carries no stretch keeps every rule as it was', () => {
  const plain = doc(LINEAR_STEPS, 100);
  assert.equal(((plain.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer).stretch, 100);
  withBuild(plain, (b) => {
    const r = check(b);
    assert.equal(r.pass, true);
    assert.equal(leaf(channelPrecision(b.run.export), 'ADBE Rotate Z').keys?.every((k, i) => k.t === i / 30 || Math.abs(k.t - i / 30) < 1e-12), true);
  });
});
