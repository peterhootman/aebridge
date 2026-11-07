// P3-25, correcting L-40: on a negative stretch the speed unit is the signed 100 / stretch, a layer side is the other comp side, and key 1 is the comp's
// last. p43's numbers hold the rule, and the build goes through the same path: BuildDoc lists the keys in AE's order, so `expected` reads as an export does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { lookup, type MatchRow } from '../../src/ae/matchnames.ts';
import { flipKeys, keysReversed, trackSpeedUnit } from '../../src/ae/track-info.ts';
import { scaleFor } from '../../src/build/expected.ts';
import { toBuildDoc } from '../../src/build/build-doc.ts';
import { compileAe } from '../../src/shared/compile.ts';
import type { AeirProject, Comp, Keyframe, Layer, Transform } from '../../src/ir/types.ts';
import { checkEases, channelPrecision } from '../../src/motion/check.ts';
import { cubicAt, timeSlack } from '../../src/motion/played.ts';
import { keysFromNative, readExport, type InverseContext } from '../../src/roundtrip/index.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';

const P43 = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', '..', 'probes', 'results', '26.5-mac', 'p43_stretched.json'), 'utf8')) as Record<string, { timing: { stretch: number }; eased: { t: number; v: number; inT: string; outT: string; inE: { speed: number; influence: number }[]; outE: { speed: number; influence: number }[] }[]; played: number[] }>;

const ctx = (fps: number): InverseContext => ({ fps, defs: {}, tokens: new Map(), fonts: new Map(), scale: scaleFor('26.5', 'mac'), version: 26.5, boxMembers: true, idOf: (t) => t, newFont: (n) => n });
const row = lookup('ADBE Rotate Z') as MatchRow;

test('p43: what AE stored on a reversed layer, taken back through the unit and the sides, is the curve AE played at all 31 points', () => {
  for (const name of ['neg100_after_L40', 'neg200_after_L40', 'neg50_after_L40', 's200_after_L40', 's50_after_L40']) {
    const row43 = P43[name] as (typeof P43)[string];
    const layer = { kind: 'shape', stretch: row43.timing.stretch, effects: [], contents: [] } as unknown as Layer;
    const stored = row43.eased.map((k): Keyframe<unknown> => ({ t: k.t, v: k.v, ae: { interpIn: k.inT as 'BEZIER', interpOut: k.outT as 'BEZIER', easeIn: k.inE, easeOut: k.outE } }));
    const keys = keysFromNative(row, stored, layer, '/transform/rotation', 300, ctx(30));
    const [a, b] = keys as [Keyframe<unknown>, Keyframe<unknown>];
    assert.ok(a.t < b.t, `${name}: the comp's order`);
    const out = a.easeOut as { x: number[]; y: number[] }, inn = b.easeIn as { x: number[]; y: number[] };
    row43.played.forEach((got, i) => {
      const f = i / 30;
      const y = cubicAt({ x: out.x[0] as number, y: out.y[0] as number }, { x: inn.x[0] as number, y: inn.y[0] as number }, f);
      const want = (a.v as number) + y * ((b.v as number) - (a.v as number));
      assert.ok(Math.abs(got - want) < 1e-6, `${name} at ${f}: AE played ${got}, the curve says ${want}`);
    });
  }
});

test('the rule as numbers: signed, 1 on SHAPE, and the sides go with the order', () => {
  const layer = { kind: 'shape', stretch: -50, effects: [], contents: [] } as unknown as Layer;
  assert.equal(trackSpeedUnit('/transform/rotation', layer, 300), -2);
  assert.equal(keysReversed(-1), true);
  assert.equal(keysReversed(100), false);
  assert.equal(keysReversed(undefined), false);
  assert.equal(timeSlack(-100, 30), 1e-4 + 0.01 / 30, 'the keys a stretch finds move early by 0.01 frame (p43)');
  assert.equal(timeSlack(-100), 1e-4);
  const key: Keyframe<unknown> = { t: 0, v: 0, ae: { interpIn: 'LINEAR', interpOut: 'BEZIER', easeIn: [{ speed: 1, influence: 2 }], easeOut: [{ speed: 3, influence: 4 }], tanIn: [1, 2], tanOut: [3, 4] } };
  const [flipped] = flipKeys([key]);
  assert.deepEqual(flipped?.ae, { interpIn: 'BEZIER', interpOut: 'LINEAR', easeIn: [{ speed: 3, influence: 4 }], easeOut: [{ speed: 1, influence: 2 }], tanIn: [3, 4], tanOut: [1, 2] });
});

/** A rotation at 10 to 100 between frames 30 and 60 of a 2 s comp, on a layer reversed about frame 90. */
function reversed(stretch: number): AeirProject {
  const doc = JSON.parse(readFileSync(path.resolve(import.meta.dirname, '..', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as AeirProject;
  const comp = doc.comps[0] as Comp;
  comp.durationFrames = 120;
  const layer = comp.layers.find((l) => l.kind === 'shape') as Layer;
  layer.startTime = 90;
  layer.inPoint = 0;
  layer.outPoint = 90;
  layer.stretch = stretch;
  const eased = { x: 0.4, y: 0.1 };
  (layer.transform as Transform).rotation = { keys: [{ t: 30, v: 10, easeOut: eased, easeIn: eased }, { t: 60, v: 100, easeOut: { x: 0.7, y: 0.9 }, easeIn: { x: 0.7, y: 0.9 } }] };
  return doc;
}

test('toBuildDoc lists a reversed layer\'s keys in AE\'s order with its sides swapped and its speeds signed', () => {
  const doc = compileAe(reversed(-200));
  const before = (doc.comps[0] as Comp).layers.find((l) => l.stretch === -200) as Layer;
  const irKeys = (before.transform.rotation as { keys: Keyframe<unknown>[] }).keys;
  const build = toBuildDoc(doc, { buildId: 'B' });
  const after = (build.comps[0] as Comp).layers.find((l) => l.stretch === -200) as Layer;
  const keys = (after.transform.rotation as { keys: Keyframe<unknown>[] }).keys;
  assert.deepEqual(keys.map((k) => k.t), [60, 30], 'key 1 is the comp\'s last');
  assert.equal(keys[1]?.ae?.easeIn[0]?.speed, (irKeys[0]?.ae?.easeOut[0]?.speed as number) * -2, 'the comp\'s out side is the in side, by S / 100');
  assert.equal(keys[0]?.ae?.easeOut[0]?.speed, (irKeys[1]?.ae?.easeIn[0]?.speed as number) * -2);
});

test('a reversed layer through the build\'s own path: the fake plays the curve the IR asks for, and the gate holds it', () => {
  for (const stretch of [-100, -200, -50]) {
    const b = buildAndRun(reversed(stretch));
    try {
      const r = checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export) });
      assert.deepEqual(r.failures.slice(0, 3), [], `stretch ${stretch}`);
      assert.equal(r.pass, true);
      assert.ok(r.played.judged >= 1);
      assert.ok(b.run.calls.traps['negative-stretch-keys'] ?? 0 > 0);
    } finally {
      b.cleanup();
    }
  }
});

test('the old build on a reversed layer fails the gate: the keys in the comp\'s order and an unsigned speed draw another curve', () => {
  const b = buildAndRun(reversed(-100));
  try {
    const wrong = structuredClone(b.run.export);
    for (const comp of wrong.comps) {
      for (const l of comp.layers) {
        const group = l.props.children.find((c) => c.mn === 'ADBE Transform Group') as { children: { mn: string; keys?: Keyframe<unknown>[] }[] };
        const rotate = group.children.find((c) => c.mn === 'ADBE Rotate Z');
        if (rotate?.keys && rotate.keys.length === 2) rotate.keys = flipKeys(rotate.keys).map((k) => ({ ...k, ae: k.ae ? { ...k.ae, easeIn: k.ae.easeIn.map((e) => ({ ...e, speed: -e.speed })), easeOut: k.ae.easeOut.map((e) => ({ ...e, speed: -e.speed })) } : k.ae }) as Keyframe<unknown>);
      }
    }
    assert.equal(checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(wrong) }).pass, false);
  } finally {
    b.cleanup();
  }
});

/** A reversed layer with one family keyed, through the build's own path. */
function family(stretch: number, write: (layer: Layer) => void): AeirProject {
  const doc = reversed(stretch);
  const layer = (doc.comps[0] as Comp).layers.find((l) => l.stretch === stretch) as Layer;
  (layer.transform as Transform).rotation = { k: 0 };
  write(layer);
  return doc;
}

const EASED = { easeOut: { x: 0.4, y: 0.1 }, easeIn: { x: 0.7, y: 0.9 } };

test('P3-33: a reversed Position and a reversed color hold a magnitude, on both paths, since AE clamps a negative speed there to 0', () => {
  const layer = { kind: 'shape', stretch: -50, effects: [], contents: [{ kind: 'group', items: [{ kind: 'fill' }] }] } as unknown as Layer;
  assert.equal(trackSpeedUnit('/transform/position', layer, 300), 2);
  assert.equal(trackSpeedUnit('/contents/0/items/0/color', layer, 300), 2);
  assert.equal(trackSpeedUnit('/transform/rotation', layer, 300), -2, 'a number AE holds with a sign stays signed');
  for (const stretch of [-100, -200, -50]) {
    const doc = family(stretch, (l) => {
      (l.transform as unknown as { position: unknown }).position = { keys: [{ t: 30, v: [100, 100], ...EASED }, { t: 45, v: [150, 110], ...EASED }, { t: 60, v: [300, 200], ...EASED }] };
      const paint = ((l as Extract<Layer, { kind: 'shape' }>).contents[0] as { items: { kind: string; color?: unknown }[] }).items.find((i) => i.kind === 'fill' || i.kind === 'stroke') as { color: unknown };
      paint.color = { keys: [{ t: 30, v: [0, 0, 1], ...EASED }, { t: 45, v: [1, 0, 0], ...EASED }, { t: 60, v: [0, 1, 0], ...EASED }] };
    });
    const b = buildAndRun(doc);
    try {
      const r = checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export) });
      assert.deepEqual(r.failures.slice(0, 3), [], `stretch ${stretch}`);
      assert.equal(b.run.calls.traps['spatial-negative-speed'] ?? 0, 0, 'no negative speed reached AE');
      assert.equal(b.run.calls.traps['negative-speed-clamped'] ?? 0, 0);
      const read = readExport(b.snapshot.doc, b.expected, b.run.export);
      assert.deepEqual(read.changes, [], 'an untouched bundle reads no human change');
    } finally {
      b.cleanup();
    }
  }
});

test('P3-33: the gate\'s derived slack takes the size of the unit, so a track that passes at 100 passes reversed', () => {
  const dense = (stretch: number): AeirProject => family(stretch, (l) => {
    const keys = [];
    for (let t = 30; t <= 60; t++) keys.push({ t, v: 200000 + (t - 30) * 0.31 + ((t * 7) % 5) * 0.01 });
    (l.transform as Transform).rotation = { keys };
  });
  for (const stretch of [100, -100]) {
    const b = buildAndRun(dense(stretch));
    try {
      assert.deepEqual(checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export) }).failures.slice(0, 2), [], `stretch ${stretch}`);
    } finally {
      b.cleanup();
    }
  }
});

test('P3-33 by family: the stretch\'s unit is signed wherever AE stores a negative speed, and a size where it clamps one (D-reversed-multid-magnitude)', () => {
  // REPORT.md section 16, p16 d_speeds: negative speeds are stored on OneD, ThreeD Scale and TwoD Rect Size, and clamped to 0 on COLOR and on spatial, which p47 reads as the magnitude
  const shape = (stretch: number): Layer => ({ kind: 'shape', stretch, effects: [], contents: [{ kind: 'group', id: 'g', items: [{ kind: 'rect' }, { kind: 'fill' }, { kind: 'path' }], transform: {} }], transform: {} }) as unknown as Layer;
  const signed = ['/transform/rotation', '/opacity', '/transform/scale', '/contents/0/items/0/size', '/contents/0/transform/scale'];
  const size = ['/transform/position', '/transform/anchor', '/contents/0/transform/position', '/contents/0/items/1/color'];
  for (const stretch of [-50, -100, -200, 50, 200]) {
    const layer = shape(stretch);
    for (const p of signed) assert.equal(trackSpeedUnit(p, layer, 300), 100 / stretch, `${p} at ${stretch}`);
    for (const p of size) assert.equal(trackSpeedUnit(p, layer, 300), Math.abs(100 / stretch), `${p} at ${stretch}`);
    assert.equal(trackSpeedUnit('/contents/0/items/2/path', layer, 300), 1, `a path at ${stretch}`);
  }
  // read back by hand: in AE's order on a layer at -50 a Scale grows from 50 to 100 in layer time, so AE stores a positive 25 on it; in the comp's order it falls, at -50 per comp second
  const scale = lookup('ADBE Scale') as MatchRow;
  const e = (s: number): { speed: number; influence: number }[] => [{ speed: s, influence: 33 }, { speed: s, influence: 33 }, { speed: 0, influence: 33 }];
  const stored: Keyframe<unknown>[] = [
    { t: 2, v: [50, 50, 100], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: e(0), easeOut: e(25) } },
    { t: 1, v: [100, 100, 100], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: e(25), easeOut: e(0) } },
  ];
  const back = keysFromNative(scale, stored, shape(-50), '/transform/scale', 300, ctx(30));
  assert.deepEqual(back.map((k) => k.t), [30, 60]);
  assert.deepEqual(back[0]?.ae?.easeOut.map((x) => x.speed + 0), [-50, -50, 0], 'a falling segment reads a negative speed (a Z of 0 reads -0, as 0 x -2 does)');
});
