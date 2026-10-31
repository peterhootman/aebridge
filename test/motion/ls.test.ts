// ls(doc, opts) on the section 7 fixture: the path column is what a selector matches, indexes are what a handle takes.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comp, Layer, ShapeGroup, ShapeLayer } from '../../src/ir/types.ts';
import { formatLs, ls, lsRows, type LsRow } from '../../src/motion/ls.ts';
import { select } from '../../src/motion/selectors.ts';
import { fixture, session } from './api-util.ts';

const row = (rows: LsRow[], id: string): LsRow => rows.find((r) => r.id === id) as LsRow;

test('the path column is a selector: every non-helper row selects exactly its own layer', () => {
  const doc = fixture();
  const rows = lsRows(doc, { comp: 'fig:12:1' });
  const home = doc.comps[0] as Comp;
  assert.equal(row(rows, 'fig:12:34').path, 'Card/List/Item 1');
  assert.equal(row(rows, 'fig:12:30').path, 'Card');
  assert.equal(row(rows, 'fig:I12:60;12:63').path, 'Spinner/Spinner dot');
  for (const r of rows) {
    const hits = select(doc, r.path, { comp: home });
    assert.deepEqual(hits.map((l) => l.id), [r.id], `${r.path} selects ${r.id}`);
  }
});

test('a helper row prints its literal name under its primary and selects as itself', () => {
  const doc = fixture();
  const rows = lsRows(doc);
  const bg = rows.find((r) => r.role === 'bg' && r.helperOf !== null) as LsRow;
  assert.equal(bg.path, 'Card/» Card bg');
  assert.equal(bg.helperOf, 'fig:12:30');
  assert.ok(bg.depth > row(rows, 'fig:12:30').depth);
});

test('--contents prints the 0-based indexes the handles take', () => {
  const s = session();
  const rows = lsRows(s.doc, { contents: true });
  const hero = row(rows, 'fig:12:50');
  assert.deepEqual(hero.contents?.map((c) => c.handle), ['group(0)', 'rect(0)', 'fill(0)']);
  assert.ok(s.api.sel('Hero').rect(0) && s.api.sel('Hero').fill(0));
});

test('a squircle path prints both handles, and a second one counts on', () => {
  const s = session();
  s.api.comp.add.squircle('A', { size: [10, 10], radii: 2, smoothing: 0.5 });
  const a = s.comp.layers[0] as ShapeLayer;
  const group = a.contents[0] as ShapeGroup;
  group.items.push(structuredClone(group.items[0] as ShapeGroup['items'][number]));
  (group.items[1] as Layer['id'] extends string ? { id: string } : never).id = 'second';
  const rows = lsRows(s.doc, { contents: true });
  assert.deepEqual(row(rows, a.id).contents?.map((c) => c.handle), ['group(0)', 'path(0) rect(0)', 'path(1) rect(1)']);
  s.api.sel('A').rect(1).smoothing.keys([[0, 0], [5, 1]]);
  assert.ok('keys' in (group.items[1] as { path: object }).path);
});

test('--keys lists every keyed track with its owner and provenance', () => {
  const s = session();
  s.api.sel('Hero').opacity.keys([[0, 0], [10, 100]], { ease: ease() });
  s.api.sel('Fab').position.spring({ to: [320, 640], stiffness: 220, damping: 18, at: 12 });
  const rows = lsRows(s.doc, { keys: true });
  assert.deepEqual(row(rows, 'fig:12:50').keys?.map((k) => [k.pointer, k.keys, k.owner]), [['/opacity', 2, 'motion']]);
  const fab = row(rows, 'fig:12:40').keys?.[0];
  assert.equal(fab?.baked, true);
  assert.equal(fab?.authored, 'spring');
});
function ease(): { kind: 'linear' } {
  return { kind: 'linear' };
}

test('flips are printed, and ls() is formatLs over lsRows', () => {
  const doc = fixture();
  ((doc.comps[0] as Comp).layers.find((l) => l.name === 'Hero') as Layer).transform.scale = { k: [-100, 100] };
  const text = ls(doc, { contents: true });
  assert.equal(text, formatLs(doc, lsRows(doc, { contents: true })));
  assert.ok(text.startsWith('comp Home (fig:12:1) 400x800 30 fps 90 frames\n'));
  assert.match(text, /Card\/List\/Item 1 .*fig:12:34/);
  assert.match(text, /flipX/);
  assert.match(text, /fill\(0\) Fill 1/);
  assert.match(ls(doc, { comp: 'fig:12:1' }), /» Card bg/);
});

test('an unknown comp names what there is', () => {
  assert.throws(() => lsRows(fixture(), { comp: 'nope' }), /--comp nope: no comp with that id \(comps: fig:12:1, cl:/);
});
