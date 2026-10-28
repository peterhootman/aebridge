import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeirProject, Keyframe, Layer, ShapeLayer, TextLayer, Vec2 } from '../ir/types.ts';
import { compileAe, walkTracks } from './compile.ts';
import { DEFAULT_INFLUENCE } from './ease.ts';
import { comp, fill, group, k, project, rect, shapeLayer, textDoc, textLayer } from './test-helpers.ts';

function keyed<T>(keys: Keyframe<T>[]): { keys: Keyframe<T>[] } { return { keys }; }

function buildDoc(): AeirProject {
  const a = shapeLayer('a', [group('g', [rect('r', [100, 50], [50, 25]), fill('f')])], {
    opacity: keyed([
      { t: 0, v: 0, easeOut: { x: [1 / 3], y: [0] } },
      { t: 30, v: 100, easeIn: { x: [2 / 3], y: [1] } },
      { t: 60, v: 50 },
    ]),
  });
  (a.transform as Layer['transform']).position = keyed<Vec2>([
    { t: 0, v: [0, 0], easeOut: { x: 0.4, y: 0.2 } },
    { t: 30, v: [100, 0], easeIn: { x: 0.6, y: 0.8 }, ti: [-10, -5] },
  ]);
  (a.transform as Layer['transform']).scale = keyed<Vec2>([
    { t: 0, v: [100, 100], easeOut: { x: [0.5], y: [0.5] } },
    { t: 30, v: [200, 100], easeIn: { x: [0.5], y: [0.5] } },
  ]);
  const b = shapeLayer('b', [], {});
  (b.transform as Layer['transform']).position = keyed<Vec2>([
    { t: 0, v: [0, 0], easeOut: { x: [0.4, 0.1], y: [0.2, 0.2] } },
    { t: 30, v: [100, 50], easeIn: { x: [0.6, 0.9], y: [0.8, 0.8] } },
  ]);
  const c = shapeLayer('c', [{
    kind: 'path', id: 'p', name: 'p', enabled: true, direction: 1,
    path: keyed([
      { t: 0, v: { closed: true, v: [[0, 0], [10, 0], [10, 10]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }, easeOut: { x: 0.5, y: 0.2 } },
      { t: 30, v: { closed: true, v: [[0, 0], [20, 0], [20, 20]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }, easeIn: { x: 0.5, y: 0.8 } },
      { t: 60, v: { closed: true, v: [[0, 0], [30, 0], [30, 30]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] } },
    ]),
  }, {
    kind: 'fill', id: 'f2', name: 'f2', enabled: true, fillRule: 1, opacity: k(100),
    color: keyed([{ t: 0, v: [1, 0, 0] }, { t: 30, v: [0, 0, 1] }]),
  }], {
    opacity: keyed([{ t: 0, v: 0, hold: true }, { t: 30, v: 100 }, { t: 45, v: 100, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 5, influence: 40 }], easeOut: [{ speed: 5, influence: 40 }] } }, { t: 60, v: 100 }]),
  });
  const t = textLayer('t', textDoc());
  (t as TextLayer).doc = keyed([{ t: 0, v: textDoc({ text: 'A' }) }, { t: 10, v: textDoc({ text: 'B' }) }]);
  return project([comp('main', [a, b, c, t])]);
}

test('compileAe writes an ae block on every key, leaves the input untouched and keeps existing blocks', () => {
  const doc = buildDoc();
  const snapshot = JSON.stringify(doc);
  const out = compileAe(doc);
  assert.equal(JSON.stringify(doc), snapshot);
  let total = 0, withAe = 0;
  for (const layer of out.comps[0]!.layers) {
    walkTracks(layer, (track) => { for (const key of track.keys) { total += 1; if (key.ae) withAe += 1; } });
  }
  assert.ok(total >= 16, `walked ${total} keys`);
  assert.equal(withAe, total);
  const c = out.comps[0]!.layers.find((l) => l.id === 'c') as ShapeLayer;
  const op = c.opacity as { keys: Keyframe<number>[] };
  assert.deepEqual(op.keys[2]!.ae!.easeIn, [{ speed: 5, influence: 40 }]);   // zero-delta segment, block authoritative
  assert.equal(op.keys[0]!.ae!.interpOut, 'HOLD');
  assert.equal(op.keys[0]!.ae!.interpIn, 'HOLD');
  assert.equal(op.keys[1]!.ae!.interpIn, 'HOLD');
  assert.equal(op.keys[1]!.ae!.interpOut, 'LINEAR');
});

test('compileAe: OneD opacity, joint spatial position with 3-element tangents, layer Scale with three eases', () => {
  const out = compileAe(buildDoc());
  const a = out.comps[0]!.layers.find((l) => l.id === 'a') as ShapeLayer;
  const op = (a.opacity as { keys: Keyframe<number>[] }).keys;
  assert.equal(op[0]!.ae!.interpOut, 'BEZIER');
  assert.equal(op[0]!.ae!.interpIn, 'BEZIER');
  assert.ok(Math.abs(op[0]!.ae!.easeOut[0]!.influence - 33.3333) < 1e-3);
  assert.equal(op[0]!.ae!.easeOut[0]!.speed, 0);
  assert.equal(op[0]!.ae!.temporalContinuous, false);
  assert.equal(op[1]!.ae!.interpIn, 'BEZIER');
  // eased in, linear out: AE holds no such key once eased (6.5), so the linear side is written as BEZIER with the
  // segment's average speed at the default influence, which is what AE reads back
  assert.equal(op[1]!.ae!.interpOut, 'BEZIER');
  assert.deepEqual(op[1]!.ae!.easeOut, [{ speed: -50, influence: DEFAULT_INFLUENCE }]);
  assert.equal(op[2]!.ae!.interpIn, 'LINEAR');
  assert.equal(op[2]!.ae!.interpOut, 'LINEAR');
  const pos = a.transform.position;
  assert.ok(!('separated' in pos), 'a shared ease stays joint');
  const pk = (pos as { keys: Keyframe<Vec2>[] }).keys;
  assert.equal(pk[0]!.ae!.easeOut.length, 1);
  assert.deepEqual(pk[0]!.ae!.tanOut, [0, 0, 0]);
  assert.deepEqual(pk[1]!.ae!.tanIn, [-10, -5, 0]);
  assert.equal(pk[0]!.ae!.spatialContinuous, false);
  assert.ok(pk[0]!.ae!.easeOut[0]!.speed > 0);
  assert.equal(pk[0]!.ae!.easeOut[0]!.influence, 40);
  assert.ok(Math.abs(pk[1]!.ae!.easeIn[0]!.influence - 40) < 1e-9);
  const sk = (a.transform.scale as { keys: Keyframe<Vec2>[] }).keys;
  assert.equal(sk[0]!.ae!.interpOut, 'LINEAR');   // diagonal handles are linear
  assert.deepEqual(sk[0]!.ae!.easeOut, [{ speed: 100, influence: DEFAULT_INFLUENCE }, { speed: 0, influence: DEFAULT_INFLUENCE }, { speed: 0, influence: DEFAULT_INFLUENCE }]);
  assert.equal(a.ae.dimensionsSeparated, undefined);
});

test('compileAe: per-dimension position eases separate the dimensions into two OneD tracks', () => {
  const out = compileAe(buildDoc());
  const b = out.comps[0]!.layers.find((l) => l.id === 'b') as ShapeLayer;
  assert.equal(b.ae.dimensionsSeparated, true);
  const pos = b.transform.position;
  assert.ok('separated' in pos);
  if (!('separated' in pos)) return;
  const x = (pos.x as { keys: Keyframe<number>[] }).keys;
  const y = (pos.y as { keys: Keyframe<number>[] }).keys;
  assert.deepEqual(x.map((key) => key.v), [0, 100]);
  assert.deepEqual(y.map((key) => key.v), [0, 50]);
  assert.equal(x[0]!.ae!.easeOut.length, 1);
  assert.equal(x[0]!.ae!.easeOut[0]!.influence, 40);
  assert.equal(y[0]!.ae!.easeOut[0]!.influence, 10);
  assert.ok(Math.abs(x[0]!.ae!.easeOut[0]!.speed - (0.2 * 100) / (0.4 * 1)) < 1e-9);
  assert.ok(Math.abs(y[0]!.ae!.easeOut[0]!.speed - (0.2 * 50) / (0.1 * 1)) < 1e-9);
  assert.equal(x[0]!.ae!.tanOut, undefined);
  // an overshooting shared handle also separates (the joint property cannot hold y outside [0, 1])
  const over = shapeLayer('o', []);
  over.transform.position = { keys: [{ t: 0, v: [0, 0], easeOut: { x: 0.3, y: 1.4 } }, { t: 30, v: [10, 10], easeIn: { x: 0.7, y: 1 } }] };
  const o = compileAe(project([comp('m', [over])])).comps[0]!.layers[0]!;
  assert.ok('separated' in o.transform.position);
  assert.equal(o.ae.dimensionsSeparated, true);
  // a static position with the flag set becomes a separated static pair
  const flagged = shapeLayer('s', [], { ae: { label: 0, shy: false, guide: false, locked: false, enabled: true, dimensionsSeparated: true } });
  flagged.transform.position = k<Vec2>([3, 4]);
  const f = compileAe(project([comp('m', [flagged])])).comps[0]!.layers[0]!;
  assert.deepEqual(f.transform.position, { separated: true, x: { k: 3 }, y: { k: 4 } });
});

test('compileAe: SHAPE speed 1 per segment, COLOR 255 x norm, TEXT_DOCUMENT hold only, raw type override', () => {
  const out = compileAe(buildDoc());
  const c = out.comps[0]!.layers.find((l) => l.id === 'c') as ShapeLayer;
  const path = c.contents[0] as Extract<ShapeLayer['contents'][number], { kind: 'path' }>;
  const pk = (path.path as { keys: Keyframe<unknown>[] }).keys;
  assert.ok(Math.abs(pk[0]!.ae!.easeOut[0]!.speed - 0.4) < 1e-9);
  assert.equal(pk[0]!.ae!.easeOut[0]!.influence, 50);
  assert.equal(pk[1]!.ae!.interpOut, 'BEZIER', 'the eased-in key is BEZIER on both sides');
  assert.deepEqual(pk[1]!.ae!.easeOut, [{ speed: 1, influence: DEFAULT_INFLUENCE }]);
  assert.equal(pk[0]!.ae!.tanOut, undefined);
  const fillItem = c.contents[1] as Extract<ShapeLayer['contents'][number], { kind: 'fill' }>;
  const ck = (fillItem.color as { keys: Keyframe<unknown>[] }).keys;
  assert.ok(Math.abs(ck[0]!.ae!.easeOut[0]!.speed - 255 * Math.SQRT2) < 1e-6);
  assert.equal(ck[0]!.ae!.easeOut.length, 1);
  const t = out.comps[0]!.layers.find((l) => l.id === 't') as TextLayer;
  const dk = (t.doc as { keys: Keyframe<unknown>[] }).keys;
  for (const key of dk) assert.deepEqual(key.ae, { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] });
  // a RawProperty under extra carries its own type
  const raw = shapeLayer('raw', [], {
    extra: [{ mn: 'ADBE Group', children: [{ mn: 'ADBE Thing', type: 'TwoD', keys: [{ t: 0, v: [0, 0] }, { t: 30, v: [10, 20] }] }] }],
  });
  const r = compileAe(project([comp('m', [raw])])).comps[0]!.layers[0]!;
  const rk = (r.extra![0]!.children[0] as { keys: Keyframe<unknown>[] }).keys;
  assert.equal(rk[0]!.ae!.easeOut.length, 2);
  // the kindOf override wins over the table
  const o = compileAe(project([comp('m', [raw])]), { kindOf: (pointer) => (pointer.endsWith('/0') ? { kind: 'oneD', arity: 1 } : undefined) });
  const ok = (o.comps[0]!.layers[0]!.extra![0]!.children[0] as { keys: Keyframe<unknown>[] }).keys;
  assert.equal(ok[0]!.ae!.easeOut.length, 1);
});

test('compileAe: no key is LINEAR on one side and BEZIER on the other (6.5 steps 5 and 6)', () => {
  const out = compileAe(buildDoc());
  let checked = 0;
  for (const layer of out.comps[0]!.layers) {
    walkTracks(layer, (track) => {
      for (const key of track.keys) {
        const ae = key.ae!;
        const sides = [ae.interpIn, ae.interpOut];
        if (sides.includes('BEZIER')) {
          checked += 1;
          assert.ok(!sides.includes('LINEAR'), `${layer.id}: ${ae.interpIn}/${ae.interpOut}`);
        }
      }
    });
  }
  assert.ok(checked > 0);
});
