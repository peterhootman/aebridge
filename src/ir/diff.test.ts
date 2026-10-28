import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diff, exactChanges } from './diff.ts';
import type { Keyframe, Vec2 } from './types.ts';
import { loadPhase0, cardLayer, bgLayer, textLayer } from './test-util.ts';

test('identical documents produce no changes', () => {
  assert.deepEqual(diff(loadPhase0(), loadPhase0()), []);
});

test('a changed scalar, an added key and a removed key carry pointers and values', () => {
  const a = loadPhase0();
  a.comps[0]!.comment = 'designer note';
  const b = loadPhase0();
  b.comps[0]!.width = 800;
  b.comps[0]!.comment = undefined as unknown as string;
  delete b.comps[0]!.comment;
  cardLayer(b).figmaName = 'Card (Figma)';
  const changes = diff(a, b);
  assert.deepEqual(changes, [
    { pointer: '/comps/0/width', kind: 'changed', before: 400, after: 800, tolerance: 'exact' },
    { pointer: '/comps/0/layers/1/figmaName', kind: 'added', after: 'Card (Figma)', tolerance: 'exact' },
    { pointer: '/comps/0/comment', kind: 'removed', before: 'designer note', tolerance: 'exact' },
  ]);
});

test('numbers within readback tolerance are marked readback and can be filtered', () => {
  const a = loadPhase0();
  const b = loadPhase0();
  (bgLayer(b).transform.position as { k: Vec2 }).k = [200.0001, 150];
  (textLayer(b).opacity as { k: number }).k = 100.05;
  (cardLayer(b).opacity as { keys: Keyframe<number>[] }).keys[1]!.v = 90;
  const changes = diff(a, b);
  assert.deepEqual(
    changes.map((c) => [c.pointer, c.tolerance]),
    [
      ['/comps/0/layers/0/opacity/k', 'readback'],
      ['/comps/0/layers/1/opacity/keys/1/v', 'exact'],
      ['/comps/0/layers/2/transform/position/k/0', 'readback'],
    ],
  );
  assert.deepEqual(exactChanges(changes).map((c) => c.pointer), ['/comps/0/layers/1/opacity/keys/1/v']);
});

test('arrays of id-bearing objects match by id, so an inserted layer is one addition', () => {
  const a = loadPhase0();
  const b = loadPhase0();
  const inserted = structuredClone(bgLayer(b));
  inserted.id = 'cl:01ARZ3NDEKTSV4RRFFQ69G5FAV';
  inserted.name = 'Dim';
  b.comps[0]!.layers.unshift(inserted);
  const changes = diff(a, b);
  assert.deepEqual(changes.map((c) => [c.pointer, c.kind]), [['/comps/0/layers/0', 'added']]);
  assert.equal((changes[0]!.after as { name: string }).name, 'Dim');

  // The reverse direction removes it, addressed by its index in the first document.
  const back = diff(b, a);
  assert.deepEqual(back.map((c) => [c.pointer, c.kind]), [['/comps/0/layers/0', 'removed']]);
});

test('plain arrays compare by index and type changes are reported whole', () => {
  const changes = diff({ v: [1, 2, 3], w: { x: 1 }, s: 'a' }, { v: [1, 5], w: [1], s: 'a' });
  assert.deepEqual(changes, [
    { pointer: '/v/1', kind: 'changed', before: 2, after: 5, tolerance: 'exact' },
    { pointer: '/v/2', kind: 'removed', before: 3, tolerance: 'exact' },
    { pointer: '/w', kind: 'changed', before: { x: 1 }, after: [1], tolerance: 'exact' },
  ]);
});

test('pointer segments are escaped per RFC 6901', () => {
  const changes = diff({ 'a/b': { '~x': 1 } }, { 'a/b': { '~x': 2 } });
  assert.deepEqual(changes.map((c) => c.pointer), ['/a~1b/~0x']);
});
