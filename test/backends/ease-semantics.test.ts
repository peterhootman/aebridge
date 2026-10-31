// A projected ease evaluates in lottie-web semantics to what src/shared's forward evaluation gives, within 1e-3 at sampled
// frames (section 13). lottie-web itself does the evaluating (lottie-web-node.ts): the track goes through the real
// lottie.project, the keyframes it writes go into lottie-web, and the value comes back from its property object. Tracks
// are read in their IR units, so a scaled track (time remap, effect opacity) is compared after the projection's scale.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Animated, Handle, Keyframe, Layer, PrecompLayer, RGB, ShapeLayer, TextLayer, Vec2 } from '../../src/ir/types.ts';
import { project } from '../../src/lottie/index.ts';
import type { LottieKeyframe, LottieProp } from '../../src/lottie/types.ts';
import { compileAe, cubicLength } from '../../src/shared/index.ts';
import { sampleTrack } from '../../src/shared/bounds.ts';
import { bezierEasing, cubicPoint } from '../../src/shared/cubic.ts';
import { PENNER_CUBIC, PENNER_OVERSHOOT } from '../../src/motion/penner.ts';
import { REPO } from './harness.ts';
import { evaluate, openInLottieWeb } from './lottie-web-node.ts';

const FPS = 30;
const TOLERANCE = 1e-3;
const FRAMES = [0, 1, 3, 7, 12, 15, 18, 23, 27, 29, 30, 36, 45, 59];

function base(): AeirProject {
  return JSON.parse(readFileSync(path.join(REPO, 'test', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as AeirProject;
}
const shapeOf = (doc: AeirProject): ShapeLayer => doc.comps[0]!.layers.find((l) => l.kind === 'shape') as ShapeLayer;
const handle = (x: number | number[], y: number | number[]): Handle => ({ x, y });

function cubicKeys<T>(from: T, to: T, c: readonly [number, number, number, number], dur = 30): Keyframe<T>[] {
  return [{ t: 0, v: from, easeOut: handle(c[0], c[1]) }, { t: dur, v: to, easeIn: handle(c[2], c[3]) }, { t: 45, v: to }];
}

/** What lottie.project wrote for the layer's Lottie transform member. */
const ksOf = (doc: AeirProject, name: string, member: 'o' | 'r' | 's' | 'a' | 'p'): object => {
  const { lottie } = project(doc);
  const l = lottie.layers.find((x) => x.nm === name);
  if (!l) throw new Error(`no layer ${name}`);
  return l.ks[member] as object;
};

async function assertTrack(label: string, prop: object, forward: (f: number) => number[], unit = 1): Promise<void> {
  const [values] = await evaluate([prop], FRAMES);
  FRAMES.forEach((f, j) => {
    const got = (values as number[][])[j] as number[];
    const want = forward(f);
    want.forEach((v, d) => {
      const err = Math.abs((got[d] as number) * unit - v);
      assert.ok(err <= TOLERANCE, `${label}: frame ${f} dim ${d}: lottie-web ${got[d]}, shared ${v}, off by ${err}`);
    });
  });
}

const cases = Object.entries(PENNER_CUBIC) as [string, readonly [number, number, number, number]][];

test('every Penner cubic on Rotation and on 2D Scale: lottie-web equals shared forward evaluation', async () => {
  for (const [name, c] of cases) {
    const doc = base();
    const l = shapeOf(doc);
    const rotation = { keys: cubicKeys(-30, 400, c) } as Animated<number>;
    const scale = { keys: cubicKeys<Vec2>([100, 80], [50, 300], c) } as Animated<Vec2>;
    l.transform.rotation = rotation;
    l.transform.scale = scale;
    await assertTrack(`${name} rotation`, ksOf(doc, l.name, 'r'), (f) => [sampleTrack(rotation, f, FPS)]);
    await assertTrack(`${name} scale`, ksOf(doc, l.name, 's'), (f) => sampleTrack(scale, f, FPS));
  }
});

test('the handles keep 1e-3 on a long move: 1600 px through an expo ease', async () => {
  const doc = base();
  const l = shapeOf(doc);
  // handles with more digits than Bodymovin's 3: rounded to 3, this curve is off by up to 0.2 px here
  const pos = { keys: cubicKeys<Vec2>([-400, 0], [1200, 900], [0.123456, 0.654321, 0.876543, 0.234567]) } as Animated<Vec2>;
  l.transform.position = pos;
  await assertTrack('long move', ksOf(doc, l.name, 'p'), (f) => [...sampleTrack(pos, f, FPS), 0]);
});

test('an ae block alone (a key with no handles) projects to the same curve the block means', async () => {
  const doc = base();
  const l = shapeOf(doc);
  // ease.ae(0, 33.33, 0, 75): the section 7 example's hero rotation, literal numbers and no handles
  const keys: Keyframe<number>[] = [
    { t: 0, v: -6, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 16.667 }], easeOut: [{ speed: 0, influence: 75 }] } },
    { t: 24, v: 0, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 33.33 }], easeOut: [{ speed: 0, influence: 16.667 }] } },
  ];
  const track = { keys } as Animated<number>;
  l.transform.rotation = track;
  await assertTrack('ae block', ksOf(doc, l.name, 'r'), (f) => [sampleTrack(track, f, FPS)]);
});

test('a compiled document and its ae-only copy give the same values: the ae block loses nothing against the handles', async () => {
  const doc = base();
  const l = shapeOf(doc);
  l.transform.rotation = { keys: cubicKeys(0, 90, PENNER_CUBIC.inOutCubic as readonly [number, number, number, number]) };
  l.transform.scale = { keys: cubicKeys<Vec2>([100, 100], [150, 50], PENNER_CUBIC.outQuint as readonly [number, number, number, number]) };
  const compiled = compileAe(doc);
  const handles = compiled.comps[0]!.layers.find((x) => x.id === l.id) as ShapeLayer;
  const stripped = structuredClone(compiled);
  const bare = stripped.comps[0]!.layers.find((x) => x.id === l.id) as ShapeLayer;
  for (const track of [bare.transform.rotation, bare.transform.scale] as { keys: Keyframe<unknown>[] }[]) {
    for (const k of track.keys) {
      delete k.easeIn;
      delete k.easeOut;
    }
  }
  for (const member of ['r', 's'] as const) {
    const [a] = await evaluate([ksOf(compiled, handles.name, member)], FRAMES);
    const [b] = await evaluate([ksOf(stripped, bare.name, member)], FRAMES);
    (a as number[][]).forEach((row, j) => row.forEach((v, d) => assert.ok(Math.abs(v - ((b as number[][])[j] as number[])[d]!) <= TOLERANCE, `${member} frame ${FRAMES[j]}: ${v} against ${(b as number[][])[j]}`)));
  }
});

test('holds: a hold key keeps its value to the next key, and the key after it eases on', async () => {
  const doc = base();
  const l = shapeOf(doc);
  const track: Animated<number> = { keys: [{ t: 0, v: 10, hold: true }, { t: 15, v: 40, easeOut: handle(0.3, 0) }, { t: 30, v: 80, easeIn: handle(0.7, 1) }] };
  l.transform.rotation = track;
  await assertTrack('hold', ksOf(doc, l.name, 'r'), (f) => [sampleTrack(track, f, FPS)]);
  const [values] = await evaluate([ksOf(doc, l.name, 'r')], [14, 15]);
  assert.deepEqual((values as number[][]).map((r) => r[0]), [10, 40]);
});

test('an ae HOLD out side holds with no hold flag on the key', async () => {
  const doc = base();
  const l = shapeOf(doc);
  const ae = (interpIn: 'HOLD' | 'LINEAR', interpOut: 'HOLD' | 'LINEAR'): NonNullable<Keyframe<number>['ae']> => ({ interpIn, interpOut, easeIn: [{ speed: 0, influence: 16.667 }], easeOut: [{ speed: 0, influence: 16.667 }] });
  l.transform.rotation = { keys: [{ t: 0, v: 5, ae: ae('LINEAR', 'HOLD') }, { t: 20, v: 50, ae: ae('HOLD', 'LINEAR') }] };
  const [values] = await evaluate([ksOf(doc, l.name, 'r')], [0, 10, 19, 20]);
  assert.deepEqual((values as number[][]).map((r) => r[0]), [5, 5, 5, 50]);
});

test('a one-key track is static: lottie-web cannot read a keyed property with one key', async () => {
  const doc = base();
  const l = shapeOf(doc);
  l.transform.rotation = { keys: [{ t: 0, v: 33 }] };
  assert.deepEqual(ksOf(doc, l.name, 'r'), { a: 0, k: 33 });
  const anim = await openInLottieWeb(project(doc).lottie);
  anim.goTo(10);
  assert.ok(anim.elements.length > 0);
});

/** Arc-length evaluation of one spatial segment: the point at a fraction of the curve's length (1000 chords). */
function alongCurve(p0: Vec2, p1: Vec2, p2: Vec2, p3: Vec2, fraction: number): Vec2 {
  const n = 1000;
  const lengths: number[] = [0];
  let last = p0;
  for (let i = 1; i <= n; i++) {
    const q = cubicPoint(p0, p1, p2, p3, i / n);
    lengths.push((lengths[i - 1] as number) + Math.hypot(q[0] - last[0], q[1] - last[1]));
    last = q;
  }
  const want = fraction * (lengths[n] as number);
  let i = 1;
  while (i < n && (lengths[i] as number) < want) i++;
  const a = lengths[i - 1] as number;
  const b = lengths[i] as number;
  const u = (i - 1 + (b > a ? (want - a) / (b - a) : 0)) / n;
  return cubicPoint(p0, p1, p2, p3, u);
}

test('spatial tangents on Position: the ease runs along the curve, as the arc-length evaluation says, within 0.02 px', async () => {
  const doc = base();
  const l = shapeOf(doc);
  const [x1, y1, x2, y2] = PENNER_CUBIC.inOutSine as readonly [number, number, number, number];
  const a: Vec2 = [40, 200];
  const b: Vec2 = [360, 200];
  const to: Vec2 = [80, -160];
  const ti: Vec2 = [-80, -160];
  l.transform.position = { keys: [{ t: 0, v: a, easeOut: handle(x1, y1), to }, { t: 30, v: b, easeIn: handle(x2, y2), ti }] };
  const prop = ksOf(doc, l.name, 'p');
  assert.deepEqual(((prop as LottieProp).k as LottieKeyframe[])[0]?.to, [80, -160, 0]);
  assert.deepEqual(((prop as LottieProp).k as LottieKeyframe[])[0]?.ti, [-80, -160, 0]);
  const p1: Vec2 = [a[0] + to[0], a[1] + to[1]];
  const p2: Vec2 = [b[0] + ti[0], b[1] + ti[1]];
  assert.ok(cubicLength(a, p1, p2, b) > 320);
  const [values] = await evaluate([prop], [0, 5, 10, 15, 20, 25, 29, 30]);
  [0, 5, 10, 15, 20, 25, 29, 30].forEach((f, j) => {
    const want = alongCurve(a, p1, p2, b, bezierEasing(x1, y1, x2, y2, f / 30));
    const got = (values as number[][])[j] as number[];
    assert.ok(Math.hypot((got[0] as number) - want[0], (got[1] as number) - want[1]) <= 0.02, `frame ${f}: lottie-web ${got.slice(0, 2)}, curve ${want}`);
  });
});

test('separated Position: each dimension keeps its own ease', async () => {
  const doc = base();
  const l = shapeOf(doc);
  const x: Animated<number> = { keys: cubicKeys(0, 300, PENNER_CUBIC.outBack as readonly [number, number, number, number]) };
  const y: Animated<number> = { keys: cubicKeys(50, 90, PENNER_CUBIC.inQuad as readonly [number, number, number, number]) };
  l.transform.position = { separated: true, x, y };
  const p = ksOf(doc, l.name, 'p') as { s: boolean; x: object; y: object };
  assert.equal(p.s, true);
  await assertTrack('separated x', p.x, (f) => [sampleTrack(x, f, FPS)]);
  await assertTrack('separated y', p.y, (f) => [sampleTrack(y, f, FPS)]);
  for (const name of PENNER_OVERSHOOT) assert.ok((PENNER_CUBIC[name] as readonly number[]).some((v) => v < 0 || v > 1), `${name} overshoots`);
});

test('a dimension that does not move has no ease of its own: Scale [100, 50] to [100, 100]', async () => {
  const doc = base();
  const l = shapeOf(doc);
  // compile gives x an unrecoverable y (zero delta); Skottie reads handle [0], so the moving dimension's must come first
  const track: Animated<Vec2> = { keys: [{ t: 0, v: [100, 50], easeOut: handle([0.5, 0.2], [0.5, 0]) }, { t: 30, v: [100, 100], easeIn: handle([0.5, 0.8], [0.5, 1]) }] };
  l.transform.scale = track;
  const prop = ksOf(doc, l.name, 's') as LottieProp;
  assert.deepEqual((prop.k as LottieKeyframe[])[0]?.o, { x: 0.2, y: 0 }, 'the moving dimension, as one scalar pair');
  assert.deepEqual((prop.k as LottieKeyframe[])[0]?.i, { x: 0.8, y: 1 });
  await assertTrack('zero-delta dimension', prop, (f) => [...sampleTrack(track, f, FPS), 100]);
});

test('dimensions that ease differently are sampled to one linear key per frame, reported, equal to shared at whole frames', async () => {
  const doc = base();
  const l = shapeOf(doc);
  const track: Animated<Vec2> = { keys: [{ t: 0, v: [100, 100], easeOut: handle([0.9, 0.1], [0, 0.9]) }, { t: 30, v: [200, 300], easeIn: handle([0.9, 0.1], [0.1, 1]) }] };
  l.transform.scale = track;
  const { report } = project(doc);
  const item = report.find((r) => r.code === 'EASE_DIMENSIONS_SAMPLED');
  assert.ok(item, JSON.stringify(report));
  assert.equal(item.level, 'info');
  const prop = ksOf(doc, l.name, 's') as LottieProp;
  assert.equal((prop.k as LottieKeyframe[]).length, 31);
  await assertTrack('per-dimension', prop, (f) => [...sampleTrack(track, f, FPS), 100]);
});

test('COLOR eases as one value: fill color, values 0..1', async () => {
  const doc = base();
  const l = shapeOf(doc);
  const g = l.contents[0] as { items: { kind: string; color?: Animated<RGB> }[] };
  const fill = g.items.find((i) => i.kind === 'fill') as { color: Animated<RGB> };
  const track: Animated<RGB> = { keys: cubicKeys<RGB>([0.18, 0.36, 1], [0.1, 0.25, 0.8], PENNER_CUBIC.inOutQuad as readonly [number, number, number, number]) };
  fill.color = track;
  const { lottie } = project(doc);
  const items = lottie.layers.find((x) => x.nm === l.name)?.shapes?.[0]?.['it'] as { ty: string; c?: object }[];
  const prop = items.find((i) => i.ty === 'fl')?.c as object;
  await assertTrack('color', prop, (f) => [...sampleTrack(track, f, FPS), 1]);
});

test('scaled tracks: time remap is seconds, effect opacity 0..255, and the ease survives the scale', async () => {
  const doc = base();
  const comp = doc.comps[0]!;
  const nested = structuredClone(comp);
  nested.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8NST';
  nested.name = 'nested';
  doc.comps.push(nested);
  const remap: Animated<number> = { keys: cubicKeys(0, 59, PENNER_CUBIC.inOutSine as readonly [number, number, number, number]) };
  const pre: PrecompLayer = { ...(comp.layers[1] as Layer), id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8PRE', name: 'pre', kind: 'precomp', comp: nested.id, timeRemap: remap } as PrecompLayer;
  const opacity: Animated<number> = { keys: cubicKeys(0.2, 0.9, PENNER_CUBIC.outCubic as readonly [number, number, number, number]) };
  const l = shapeOf(doc);
  l.effects = [{ kind: 'dropShadow', color: { k: [0, 0, 0] }, opacity, direction: { k: 135 }, distance: { k: 4 }, softness: { k: 4 } }];
  comp.layers.push(pre);
  const { lottie } = project(doc);
  const tm = lottie.layers.find((x) => x.nm === 'pre')?.tm as object;
  await assertTrack('time remap in frames', tm, (f) => [sampleTrack(remap, f, FPS)], FPS);
  const ef = lottie.layers.find((x) => x.nm === l.name)?.ef?.[0]?.ef.find((e) => e.nm === 'Opacity')?.v as object;
  await assertTrack('effect opacity', ef, (f) => [sampleTrack(opacity, f, FPS)], 1 / 255);
});

test('text animator keys and selector keys ease like any track', async () => {
  const doc = base();
  const text = doc.comps[0]!.layers.find((l) => l.kind === 'text') as TextLayer;
  const tracking: Animated<number> = { keys: cubicKeys(200, 0, PENNER_CUBIC.outQuad as readonly [number, number, number, number]) };
  const end: Animated<number> = { keys: cubicKeys(0, 100, PENNER_CUBIC.inOutCubic as readonly [number, number, number, number]) };
  const position: Animated<number[]> = { keys: cubicKeys([0, 40], [0, 0], PENNER_CUBIC.outCubic as readonly [number, number, number, number]) };
  text.animators = [{ name: 'aeb', selectors: [{ start: { k: 0 }, end, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 }], props: { tracking, position } }];
  const { lottie } = project(doc);
  const an = (lottie.layers.find((x) => x.nm === text.name)?.t?.a[0]) as { s: { e: object }; a: { t: object; p: object } };
  await assertTrack('tracking', an.a.t, (f) => [sampleTrack(tracking, f, FPS)]);
  await assertTrack('selector end', an.s.e, (f) => [sampleTrack(end, f, FPS)]);
  await assertTrack('animator position', an.a.p, (f) => [...sampleTrack(position, f, FPS), 0]);
});

test('a dense baked track plays every key', async () => {
  const doc = base();
  const l = shapeOf(doc);
  const keys: Keyframe<number>[] = [];
  for (let t = 0; t <= 30; t++) keys.push({ t, v: 100 * Math.exp(-t / 8) * Math.cos(t / 2) });
  const track: Animated<number> = { keys, baked: { kind: 'spring', from: 0, to: 30, everyFrame: 1, smooth: false } };
  l.transform.rotation = track;
  const { report } = project(doc);
  assert.ok(report.some((r) => r.code === 'BAKED_TRACK'));
  await assertTrack('baked', ksOf(doc, l.name, 'r'), (f) => [sampleTrack(track, f, FPS)]);
});

test('a key on a nested comp at another frame rate reads its ae block at that comp\'s rate', async () => {
  const doc = base();
  const comp = doc.comps[0]!;
  const nested = structuredClone(comp);
  nested.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8NS2';
  nested.name = 'nested';
  nested.fps = 15;
  const inner = shapeOf({ ...doc, comps: [nested] });
  const k = (v: number, speed: number): Keyframe<number> => ({ t: v === 0 ? 0 : 15, v, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed, influence: 50 }], easeOut: [{ speed, influence: 50 }] } });
  inner.transform.rotation = { keys: [k(0, 100), k(90, 100)] };
  doc.comps.push(nested);
  comp.layers.push({ ...(comp.layers[1] as Layer), id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8PR2', name: 'pre', kind: 'precomp', comp: nested.id } as PrecompLayer);
  const { lottie } = project(doc);
  const asset = lottie.assets.find((a) => a.id === nested.id) as { layers: { nm?: string; ks: { r: LottieProp } }[] };
  const key = (asset.layers.find((x) => x.nm === inner.name)?.ks.r.k as LottieKeyframe[])[0];
  // 15 frames at 15 fps is 1 s: speed 100 per second over a delta of 90 at 50 % influence gives y 0.5556
  assert.ok(Math.abs((key?.o?.y as number) - (100 * 0.5) / 90) < 1e-4, JSON.stringify(key));
});
