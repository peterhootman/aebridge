import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walk } from './walk.ts';
import type { WalkKind } from './walk.ts';
import { loadPhase0, cardLayer } from './test-util.ts';

test('walk visits comps, layers, items and keys in document order with JSON pointers', () => {
  const doc = loadPhase0();
  const seen: [WalkKind, string][] = [];
  walk(doc, (_node, pointer, _parent, kind) => {
    seen.push([kind, pointer]);
  });
  assert.deepEqual(seen, [
    ['comp', '/comps/0'],
    ['layer', '/comps/0/layers/0'],
    ['layer', '/comps/0/layers/1'],
    ['key', '/comps/0/layers/1/transform/position/keys/0'],
    ['key', '/comps/0/layers/1/transform/position/keys/1'],
    ['key', '/comps/0/layers/1/opacity/keys/0'],
    ['key', '/comps/0/layers/1/opacity/keys/1'],
    ['item', '/comps/0/layers/1/contents/0'],
    ['item', '/comps/0/layers/1/contents/0/items/0'],
    ['item', '/comps/0/layers/1/contents/0/items/1'],
    ['item', '/comps/0/layers/1/contents/0/items/2'],
    ['layer', '/comps/0/layers/2'],
    ['item', '/comps/0/layers/2/contents/0'],
    ['item', '/comps/0/layers/2/contents/0/items/0'],
    ['item', '/comps/0/layers/2/contents/0/items/1'],
  ]);
});

test('walk passes the parent node and the node itself', () => {
  const doc = loadPhase0();
  const card = cardLayer(doc);
  let checked = 0;
  walk(doc, (node, pointer, parent, kind) => {
    if (kind === 'layer' && pointer === '/comps/0/layers/1') {
      assert.equal(node, card);
      assert.equal(parent, doc.comps[0]);
      checked++;
    }
    if (kind === 'key' && pointer === '/comps/0/layers/1/opacity/keys/1') {
      assert.equal(parent, card.opacity);
      assert.equal((node as { v: number }).v, 100);
      checked++;
    }
    if (kind === 'item' && pointer === '/comps/0/layers/1/contents/0/items/2') {
      assert.equal(parent, card.contents[0]);
      checked++;
    }
  });
  assert.equal(checked, 3);
});

test('returning false skips the children of that node only', () => {
  const doc = loadPhase0();
  const seen: string[] = [];
  walk(doc, (_node, pointer, _parent, kind) => {
    seen.push(pointer);
    if (kind === 'layer' && pointer === '/comps/0/layers/1') return false;
    return undefined;
  });
  assert.deepEqual(seen, ['/comps/0', '/comps/0/layers/0', '/comps/0/layers/1', '/comps/0/layers/2', '/comps/0/layers/2/contents/0', '/comps/0/layers/2/contents/0/items/0', '/comps/0/layers/2/contents/0/items/1']);
});

test('walk visits masks, effects and their keys, nested groups and animator keys, without recursion', () => {
  const doc = loadPhase0();
  const card = cardLayer(doc);
  card.masks = [
    {
      id: 'mask:a',
      name: 'a',
      mode: 'ADD',
      inverted: false,
      path: { k: { closed: true, v: [[0, 0], [1, 0], [1, 1]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] } },
      opacity: { keys: [{ t: 0, v: 100, hold: true }] },
      feather: { k: [0, 0] },
      expansion: { k: 0 },
    },
  ];
  card.effects = [{ kind: 'gaussianBlur', blurriness: { keys: [{ t: 0, v: 0, hold: true }, { t: 5, v: 10, hold: true }] }, dimensions: 1, repeatEdge: true }];
  // A deep chain of nested groups: an explicit stack handles it without a recursion limit.
  let items = card.contents;
  for (let depth = 0; depth < 5000; depth++) {
    const group = {
      kind: 'group' as const,
      id: `fig:1:3#g${depth}`,
      name: `g${depth}`,
      enabled: true,
      items: [],
      transform: { anchor: { k: [0, 0] as [number, number] }, position: { k: [0, 0] as [number, number] }, scale: { k: [100, 100] as [number, number] }, rotation: { k: 0 }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity: { k: 100 } },
    };
    items.push(group);
    items = group.items;
  }
  const seen: [WalkKind, string][] = [];
  walk(doc, (_node, pointer, _parent, kind) => {
    if (pointer.startsWith('/comps/0/layers/1/masks') || pointer.startsWith('/comps/0/layers/1/effects')) seen.push([kind, pointer]);
  });
  assert.deepEqual(seen, [
    ['mask', '/comps/0/layers/1/masks/0'],
    ['key', '/comps/0/layers/1/masks/0/opacity/keys/0'],
    ['effect', '/comps/0/layers/1/effects/0'],
    ['key', '/comps/0/layers/1/effects/0/blurriness/keys/0'],
    ['key', '/comps/0/layers/1/effects/0/blurriness/keys/1'],
  ]);
  let deepest = 0;
  walk(doc, (_node, pointer, _parent, kind) => {
    if (kind === 'item') deepest = Math.max(deepest, (pointer.match(/\/items\//g) ?? []).length);
  });
  assert.equal(deepest, 4999); // the first group sits in contents, the other 4999 under items
});
