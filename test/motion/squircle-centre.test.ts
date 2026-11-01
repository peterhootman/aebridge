// L-42: rect(n).size on a squircle regenerates the path, and squirclePath runs from 0 to w, so the shape's top left stayed still while a
// plain RectItem beside it grew around its position, under the same handle name. A pill at 110,60 keyed from 120x40 to 200x80 landed
// centred on 150,80, and a progress bar written the usual way, size and position keyed together, ran off its track. Nothing reported it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BezierPath, Comp, Keyframe, Layer, PathItem, ShapeGroup } from '../../src/ir/types.ts';
import { ease } from '../../src/motion/ease.ts';
import { bounds } from '../../src/shared/bounds.ts';
import { session } from './api-util.ts';

const itemOf = (layer: Layer): PathItem => ((layer as Extract<Layer, { kind: 'shape' }>).contents[0] as ShapeGroup).items[0] as PathItem;
const keysOf = (layer: Layer): Keyframe<BezierPath>[] => (itemOf(layer).path as { keys: Keyframe<BezierPath>[] }).keys;

function box(p: BezierPath): number[] {
  const xs = p.v.map((q) => q[0]), ys = p.v.map((q) => q[1]);
  return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
}

test('a keyed size grows around where the shape rests, as a plain rect does beside it', () => {
  const s = session();
  const h = s.api.comp.add.squircle('Pill', { size: [120, 40], radii: 12, smoothing: 0.6, fill: '#6C4DFF', at: [110, 60] });
  h.rect(0).size.keys([[0, [120, 40]], [30, [200, 80]]], { ease: ease.inOutCubic });
  const plain = s.api.comp.add.shape('Plain', [
    { kind: 'rect', id: 'r', name: 'Rect', enabled: true, size: { k: [120, 40] }, position: { k: [0, 0] }, roundness: { k: 0 }, direction: 1 },
    { kind: 'fill', id: 'f', name: 'Fill', enabled: true, color: { k: [0, 1, 0] }, opacity: { k: 100 }, fillRule: 1 },
  ] as never);
  plain.position.keys([[0, [110, 60]]]);
  plain.rect(0).size.keys([[0, [120, 40]], [30, [200, 80]]], { ease: ease.inOutCubic });
  const pill = s.layer('Pill');
  assert.deepEqual(box(keysOf(pill)[0]?.v as BezierPath), [0, 120, 0, 40], 'the rest frame is where comp.add put it');
  assert.deepEqual(box(keysOf(pill)[1]?.v as BezierPath), [-40, 160, -20, 60]);
  const atEnd = (name: string): number[] => {
    const b = bounds(s.doc, s.comp.id, s.layer(name).id, { space: 'comp', at: 30 });
    return [b.x + b.width / 2, b.y + b.height / 2, b.width, b.height].map((v) => Math.round(v * 1e6) / 1e6);
  };
  assert.deepEqual(atEnd('Pill'), [110, 60, 200, 80]);
  assert.deepEqual(atEnd('Pill'), atEnd('Plain'));
});

test('a bar that fills from its left edge, size and position keyed together as an animator keys them, stays on its track', () => {
  const s = session();
  const bar = s.api.comp.add.squircle('Bar', { size: [2, 10], radii: 5, smoothing: 0, fill: '#6C4DFF', at: [46, 60] });
  bar.rect(0).size.keys([[10, [2, 10]], [70, [300, 10]]], { ease: ease.inOutCubic });
  bar.position.keys([[10, [46, 60]], [70, [195, 60]]], { ease: ease.inOutCubic });
  for (const f of [10, 40, 70]) {
    const b = bounds(s.doc, s.comp.id, s.layer('Bar').id, { space: 'comp', at: f });
    assert.ok(Math.abs(b.x - 45) < 1e-6, `frame ${f}: the left edge stays on 45, read ${b.x}`);
  }
});

test('the path keeps its middle whatever the anchor says, and radii or smoothing alone move nothing', () => {
  const s = session();
  const h = s.api.comp.add.squircle('Pill', { size: [100, 60], radii: 8, smoothing: 0.6 });
  const layer = s.layer('Pill');
  const rest = structuredClone((itemOf(layer).path as { k: BezierPath }).k);
  layer.transform.anchor = { k: [0, 0] };
  h.rect(0).size.keys([[0, [100, 60]], [20, [40, 20]]]);
  assert.deepEqual(box(keysOf(layer)[1]?.v as BezierPath), [30, 70, 20, 40], 'smaller too, around 50,30');
  assert.deepEqual(keysOf(layer)[0]?.v.v, rest.v, 'byte for byte at rest');

  const t = session();
  const g = t.api.comp.add.squircle('Tile', { size: [100, 60], radii: 8, smoothing: 0.6 });
  const was = structuredClone((itemOf(t.layer('Tile')).path as { k: BezierPath }).k.v);
  g.rect(0).radii.keys([[0, [8, 8, 8, 8]], [20, [20, 20, 20, 20]]]);
  assert.deepEqual(keysOf(t.layer('Tile'))[0]?.v.v, was);
  assert.equal((t.doc.comps[0] as Comp).layers.includes(t.layer('Tile')), true);
  assert.deepEqual(box(keysOf(t.layer('Tile'))[1]?.v as BezierPath), [0, 100, 0, 60]);
});

test('a size that starts away from the rest size still reads around the rest size', () => {
  const s = session();
  const h = s.api.comp.add.squircle('Pill', { size: [100, 60], radii: 8, smoothing: 0.6, at: [200, 200] });
  h.rect(0).size.keys([[0, [20, 20]], [20, [100, 60]]]);
  assert.deepEqual(box(keysOf(s.layer('Pill'))[0]?.v as BezierPath), [40, 60, 20, 40]);
  assert.deepEqual(box(keysOf(s.layer('Pill'))[1]?.v as BezierPath), [0, 100, 0, 60]);
});
