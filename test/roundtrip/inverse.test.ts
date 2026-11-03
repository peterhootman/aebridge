// inverse.ts against the forward direction it takes back, on every keyed track the corpus holds, with stretched layers and effect Point params among them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lookup, type MatchRow } from '../../src/ae/matchnames.ts';
import { flipKeys } from '../../src/ae/track-info.ts';
import { qualifyPointer, toMatchPath } from '../../src/ae/typed-map.ts';
import { scaleFor } from '../../src/build/expected.ts';
import { toNative, type LeafContext } from '../../src/build/leaves.ts';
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
