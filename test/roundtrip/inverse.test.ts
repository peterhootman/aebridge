// inverse.ts against the forward direction it takes back, on every keyed track the corpus holds, with stretched layers and effect Point params among them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup, type MatchRow } from '../../src/ae/matchnames.ts';
import { flipKeys } from '../../src/ae/track-info.ts';
import { qualifyPointer, toMatchPath } from '../../src/ae/typed-map.ts';
import { scaleFor } from '../../src/build/expected.ts';
import { toNative, type LeafContext } from '../../src/build/leaves.ts';
import { cubicAt } from '../../src/motion/played.ts';
import { MAX_HANDLE_X, MIN_HANDLE_X } from '../../src/shared/ease.ts';
import type { Keyframe, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { fromNative, keysFromNative, toFrames, type InverseContext } from '../../src/roundtrip/index.ts';
import { walkTracks } from '../../src/shared/compile.ts';
import { corpus } from './corpus.ts';

function ctxOf(fps = 30): InverseContext {
  return { fps, defs: {}, tokens: new Map([['fig:1:2', 'aeb:fig:1:2']]), fonts: new Map(), scale: scaleFor('26.5', 'mac'), version: 26.5, boxMembers: true, idOf: (t) => t.slice(4), newFont: (n) => `font:${n}` };
}

const row = (mn: string): MatchRow => lookup(mn) as MatchRow;

test('value by value: toNative and back', () => {
  const ctx = ctxOf();
  const trip = (mn: string, v: unknown): unknown => fromNative(row(mn), toNative(row(mn), v, ctx as LeafContext), ctx, v);
  for (const [mn, v] of [
    ['ADBE Position', [12.5, -3]],
    ['ADBE Scale', [80, 90]],
    ['ADBE Vector Fill Color', [0.2, 0.4, 0.6]],
    ['ADBE Vector Star Type', true],
    ['ADBE Vector Star Type', false],
    ['ADBE Vector Grad Type', 'radial'],
    ['ADBE Vector Grad Type', 'linear'],
    ['ADBE Vector Blend Mode', 'MULTIPLY'],
    ['ADBE Rotate Z', 45],
    ['ADBE Drop Shadow-0002', 0.5],
    ['ADBE Set Matte3-0001', 'fig:1:2'],
  ] as [string, unknown][]) assert.deepEqual(trip(mn, v), v, `${mn} ${JSON.stringify(v)}`);
  assert.equal(fromNative(row('ADBE Time Remapping'), 2, ctx), 60, 'seconds to frames');
  assert.equal(fromNative(row('ADBE Time Remapping'), 2, { ...ctx, nestedFps: 24 }), 48, 'frames of the nested comp');
});

test('a time on a frame is that frame, and one off the grid stays where it is', () => {
  assert.equal(toFrames(0.6, 30), 18);
  assert.equal(toFrames(0.6 + 1e-13, 30), 18);
  assert.ok(Math.abs(toFrames(0.066789932549, 30) - 2.00369797647) < 1e-9);
  // AE stores a key on a grain of 1/30720 s at 30 fps, 1/24576 at 24 and 1/25600 at 25 (L-28, p33): one grain past a frame is a time of its own, under a thousandth of a frame (sabotage i-frames-wide)
  for (const [fps, grain] of [[30, 30720], [24, 24576], [25, 25600]] as const) {
    const got = toFrames(18 / fps + 1 / grain, fps);
    assert.ok(Math.abs(got - (18 + fps / grain)) < 1e-9, `${fps} fps: ${got}`);
  }
});

function leaf(root: PropertyGroup, path: string[]): RawProperty | undefined {
  let at: PropertyGroup | RawProperty | undefined = root;
  for (const el of path) {
    if (at === undefined || !('children' in at)) return undefined;
    const m = /^(.*):(\d+)$/.exec(el);
    const kids: (PropertyGroup | RawProperty)[] = at.children.filter((c) => c.mn !== 'ADBE Marker');
    at = m ? kids[Number(m[2]) - 1] : kids.find((c) => c.mn === el);
  }
  return at as RawProperty | undefined;
}

test('every keyed track of the corpus comes back from the expected export as the IR holds it: times, values and speeds in comp units', () => {
  let tracks = 0, stretched = 0, points = 0;
  for (const e of corpus()) {
    for (const comp of e.snapshot.doc.comps) {
      const ec = e.expected.comps.find((c) => c.id === comp.id);
      if (ec === undefined) continue;
      for (const layer of comp.layers) {
        const el = ec.layers.find((l) => l.identity.token === `aeb:${layer.id}`);
        if (el === undefined) continue;
        walkTracks(layer, (track, pointer) => {
          if (pointer.startsWith('/doc') || track.keys.length === 0) return;
          let path: string[];
          try {
            path = toMatchPath(qualifyPointer(layer as never, pointer));
          } catch {
            return;
          }
          const native = leaf(el.props, path);
          if (native?.keys === undefined) return;
          const r = row((path[path.length - 1] as string).replace(/:\d+$/, ''));
          // a time remap reads its nested comp's frames, at that comp's rate (the kitchen's nested comp is at 24)
          const nested = layer.kind === 'precomp' ? e.snapshot.doc.comps.find((c) => c.id === layer.comp)?.fps : undefined;
          const back = keysFromNative(r, native.keys, layer, pointer, comp.height, { ...ctxOf(comp.fps), ...(nested !== undefined ? { nestedFps: nested } : {}) }, track.keys[0]?.v);
          tracks++;
          if ((layer.stretch ?? 100) !== 100) stretched++;
          if (pointer.startsWith('/effects/') && r.type?.includes('Spatial')) points++;
          back.forEach((k, i) => {
            const ir = track.keys[i] as Keyframe<unknown>;
            assert.ok(Math.abs(k.t - ir.t) < 1e-6, `${layer.name} ${pointer} key ${i} t`);
            assert.deepEqual(numbers(k.v), numbers(ir.v).map((n, j) => close(n, numbers(k.v)[j] as number)), `${layer.name} ${pointer} key ${i} v`);
            for (const side of ['easeIn', 'easeOut'] as const) {
              k.ae?.[side].forEach((ease, n) => {
                const want = ir.ae?.[side][n]?.speed as number;
                assert.ok(Math.abs(ease.speed - want) <= 1e-9 * Math.max(1, Math.abs(want)), `${e.name} "${layer.name}" ${pointer} key ${i} ${side}: ${ease.speed} for ${want}`);
              });
            }
          });
        });
      }
    }
  }
  assert.ok(tracks > 100, `${tracks} tracks`);
  assert.ok(stretched > 10, `${stretched} on a stretched layer`);
  assert.ok(points > 0, `${points} on an effect Point param`);
});

const numbers = (v: unknown): number[] => (typeof v === 'number' ? [v] : Array.isArray(v) ? v.flat(3).filter((x): x is number => typeof x === 'number') : v !== null && typeof v === 'object' ? (['v', 'i', 'o'] as const).flatMap((f) => numbers((v as Record<string, unknown>)[f])) : []);
const close = (a: number, b: number): number => (Math.abs(a - b) < 4e-3 ? b : a);

test('a key list off a negative stretch comes back in the comp\'s order, with its sides swapped, whatever way it went', () => {
  const layer = { kind: 'shape', stretch: -200, effects: [], contents: [], transform: {} } as unknown as Layer;
  const stored: Keyframe<unknown>[] = [
    { t: 2, v: 100, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed: -90, influence: 70 }] } },
    { t: 1, v: 10, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: -312.4, influence: 40 }], easeOut: [{ speed: 0, influence: 33 }] } },
  ];
  const back = keysFromNative(row('ADBE Rotate Z'), stored, layer, '/transform/rotation', 300, ctxOf());
  assert.deepEqual(back.map((k) => k.t), [30, 60]);
  assert.deepEqual(back[0]?.ae?.easeOut, [{ speed: 156.2, influence: 40 }], 'p43: the comp\'s out speed at its first key is the in side of the higher index');
  assert.deepEqual(back[1]?.ae?.easeIn, [{ speed: 45, influence: 70 }]);
  assert.deepEqual(flipKeys(flipKeys(stored)), stored, 'the same call either way');
});

/** One dimension of a handle, as the IR holds one: x and y a number, or a list by dimension. */
const handleAt = (h: unknown, d: number): { x: number; y: number } => {
  const { x, y } = h as { x: number | number[]; y: number | number[] };
  return { x: Array.isArray(x) ? ((x[d] ?? x[0]) as number) : x, y: Array.isArray(y) ? ((y[d] ?? y[0]) as number) : y };
};
const arityOf = (h: unknown): number => (Array.isArray((h as { x: unknown }).x) ? ((h as { x: unknown[] }).x).length : 1);

test('every keyed track of the corpus comes back with the IR\'s own curve and its hold: what a preview, a motion pass and a merge read of a key (D-remap-handles-nested-rate, D-hold-flag-dropped)', () => {
  let segments = 0, compared = 0, flat = 0, clamped = 0, unauthored = 0, holds = 0;
  const remaps = new Set<string>();
  for (const e of corpus()) {
    for (const comp of e.snapshot.doc.comps) {
      const ec = e.expected.comps.find((c) => c.id === comp.id);
      if (ec === undefined) continue;
      for (const layer of comp.layers) {
        const el = ec.layers.find((l) => l.identity.token === `aeb:${layer.id}`);
        if (el === undefined) continue;
        walkTracks(layer, (track, pointer) => {
          if (pointer.startsWith('/doc') || track.keys.length === 0) return;
          let path: string[];
          try {
            path = toMatchPath(qualifyPointer(layer as never, pointer));
          } catch {
            return;
          }
          const native = leaf(el.props, path);
          if (native?.keys === undefined) return;
          const r = row((path[path.length - 1] as string).replace(/:\d+$/, ''));
          const nested = layer.kind === 'precomp' ? e.snapshot.doc.comps.find((c) => c.id === layer.comp)?.fps : undefined;
          const back = keysFromNative(r, native.keys, layer, pointer, comp.height, { ...ctxOf(comp.fps), ...(nested !== undefined ? { nestedFps: nested } : {}) }, track.keys[0]?.v);
          const where = `${e.name} "${layer.name}" ${pointer}`;
          for (let i = 0; i + 1 < track.keys.length; i++) {
            const ir = track.keys[i] as Keyframe<unknown>, next = track.keys[i + 1] as Keyframe<unknown>;
            const k = back[i] as Keyframe<unknown>, kn = back[i + 1] as Keyframe<unknown>;
            // a hold is the IR's own: a key that holds reads as one, and one that does not reads none (the last key's says nothing, since no segment follows it)
            assert.equal(k.hold === true, ir.hold === true, `${where} key ${i} hold`);
            if (ir.hold === true) {
              holds++;
              continue;
            }
            if (ir.easeOut === undefined || next.easeIn === undefined) {
              unauthored++; // ae-authored: the ae block alone says the curve
              continue;
            }
            segments++;
            for (let d = 0; d < arityOf(ir.easeOut); d++) {
              const value = (v: unknown): unknown => (Array.isArray(v) ? v[d] : v);
              // a dimension that does not move has no curve of its own (addHandles calls it lossy), a Z the IR's value has none of, and a handle past AE's influence is clamped by the build
              if ((Array.isArray(ir.v) && d >= ir.v.length) || (typeof value(ir.v) === 'number' && value(ir.v) === value(next.v))) {
                flat++;
                continue;
              }
              const [o, n] = [handleAt(ir.easeOut, d), handleAt(next.easeIn, d)];
              if ([o.x, n.x].some((x) => x < MIN_HANDLE_X || x > MAX_HANDLE_X)) {
                clamped++;
                continue;
              }
              assert.ok(k.easeOut !== undefined && kn.easeIn !== undefined, `${where} seg ${i}: no handles back`);
              for (let s = 1; s < 30; s++) {
                const want = cubicAt(o, n, s / 30), got = cubicAt(handleAt(k.easeOut, d), handleAt(kn.easeIn, d), s / 30);
                assert.ok(Math.abs(got - want) <= 1e-6, `${where} seg ${i} dim ${d} at ${s}/30: ${got} for ${want}`);
              }
              compared++;
              if (r.mn === 'ADBE Time Remapping') remaps.add(`${e.name} ${layer.name}${nested !== comp.fps ? ` nested ${nested} in ${comp.fps}` : ''}`);
            }
          }
        });
      }
    }
  }
  // 1098 segments with the IR's handles on both sides, 367 of their dimensions moving inside AE's influence, each held at 29 points of its curve (502 dimensions flat, 1252 clamped, 104
  // segments with no IR handles, 4 held keys, when this was written)
  assert.ok(segments > 1000 && compared > 300, `${segments} segments, ${compared} dimensions compared`);
  assert.ok([...remaps].some((x) => x === 'live-kitchen Remap keyed nested 24 in 30'), `the kitchen's keyed remap, at 24 in 30: ${[...remaps].join('; ')}`);
  assert.ok(holds >= 4, `${holds} held keys`);
  assert.ok(flat > 0 && clamped > 0 && unauthored > 0, `counted and left out: ${flat} flat, ${clamped} clamped, ${unauthored} with no IR handles`);
});

test('a remap ease\'s y depends on neither rate: speed in nested seconds per host second over a value in nested seconds (D-remap-handles-nested-rate)', () => {
  const layer = { kind: 'precomp', comp: 'c2', stretch: 100, effects: [], contents: [], transform: {} } as unknown as Layer;
  // 0 s to 1 s of the nested comp over 1 s of the host, out at 0.5 s/s and influence 33: y = 0.5 x 1 s x 0.33 / 1 s
  const keys: Keyframe<unknown>[] = [
    { t: 0, v: 0, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed: 0.5, influence: 33 }] } },
    { t: 1, v: 1, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0.5, influence: 33 }], easeOut: [{ speed: 0, influence: 33 }] } },
  ];
  for (const [host, nested] of [[30, 24], [24, 60], [30, 30]] as const) {
    const back = keysFromNative(row('ADBE Time Remapping'), keys, layer, '/timeRemap', 300, { ...ctxOf(host), nestedFps: nested });
    const out = back[0]?.easeOut as { x: number[]; y: number[] };
    assert.ok(Math.abs((out.x[0] as number) - 0.33) < 1e-12 && Math.abs((out.y[0] as number) - 0.165) < 1e-12, `nested ${nested} in ${host}: ${JSON.stringify(out)}`);
    assert.deepEqual(back.map((k) => k.v), [0, nested], 'the values are frames of the nested comp');
  }
});

test('a key AE holds, by interpOut HOLD at key 0, at an interior key or both, reads hold on exactly those keys, on every kind of track a forward layer holds (D-hold-flag-dropped)', () => {
  const layer = { kind: 'shape', stretch: 100, effects: [], contents: [], transform: {} } as unknown as Layer;
  for (const [mn, pointer, values] of [
    ['ADBE Rotate Z', '/transform/rotation', [0, 90, 180]],
    ['ADBE Scale', '/transform/scale', [[100, 100, 100], [50, 50, 100], [80, 80, 100]]],
    ['ADBE Position', '/transform/position', [[0, 0, 0], [100, 0, 0], [100, 100, 0]]],
    ['ADBE Vector Fill Color', '/contents/0/items/0/color', [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]]],
  ] as const) {
    const arity = Math.max(1, row(mn).arity ?? 1);
    const ease = (): { speed: number; influence: number }[] => Array.from({ length: arity }, () => ({ speed: 0, influence: 16.667 }));
    for (const held of [[0], [1], [0, 1]]) {
      const keys: Keyframe<unknown>[] = values.map((v, i) => ({ t: i, v: structuredClone(v), ae: { interpIn: 'LINEAR', interpOut: held.includes(i) ? 'HOLD' : 'LINEAR', easeIn: ease(), easeOut: ease(), ...(mn === 'ADBE Position' ? { tanIn: [0, 0, 0], tanOut: [0, 0, 0] } : {}) } }));
      const back = keysFromNative(row(mn), keys, layer, pointer, 300, ctxOf());
      assert.deepEqual(back.map((k, i) => [i, k.hold === true]), values.map((_, i) => [i, held.includes(i) && i < values.length - 1]), `${mn}, HOLD on ${held.join(' and ')}`);
    }
  }
});
