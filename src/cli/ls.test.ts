// aeb ls on test/fixtures/ir/phase0.aeir.json and on a variant with a parent, a helper, a matte, a flip and a
// nested precomp.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { AeirProject, Comp, Layer, PrecompLayer } from '../ir/index.ts';
import { formatLs, lsRows, type LsRow } from './ls.ts';
import { fixtureDir, loadFixture, run } from './test-util.ts';

const close = (a: number, b: number, eps = 1e-6): boolean => Math.abs(a - b) <= eps;

test('ls lists the three Phase 0 layers top to bottom with ids, kinds, roles and bounds', () => {
  const doc = loadFixture();
  const rows = lsRows(doc);
  assert.deepEqual(
    rows.map((r) => [r.index, r.path, r.id, r.kind, r.role]),
    [
      [1, 'Hello bridge', 'fig:1:4', 'text', 'content'],
      [2, 'Card', 'fig:1:3', 'shape', 'content'],
      [3, '\u25a0 BG', 'cl:01JBG7QZ7V3M2X9K4N5P6R8SBG', 'shape', 'bg'],
    ],
  );
  const bg = rows[2] as LsRow;
  assert.deepEqual(bg.bounds, { x: 0, y: 0, width: 400, height: 300 });
  assert.deepEqual(bg.position, [200, 150]);
  assert.deepEqual(bg.compPosition, [200, 150]);
  assert.equal(bg.locked, true);
  // Card: 200 x 120 rect, anchor [100, 60], keyed position [200, 170] at frame 0, plus half of the 2 px stroke
  const card = rows[1] as LsRow;
  const b = card.bounds as { x: number; y: number; width: number; height: number };
  assert.ok(close(b.x, 99) && close(b.y, 109) && close(b.width, 202) && close(b.height, 122), JSON.stringify(b));
  assert.deepEqual(card.position, [200, 170]);
  assert.deepEqual(card.keyed, ['/transform/position', '/opacity']);
  assert.deepEqual(card.flips, { x: false, y: false });
  for (const r of rows) {
    assert.equal(r.comp, 'fig:1:1');
    assert.equal(r.depth, 0);
    assert.equal(r.contents, undefined);
    assert.equal(r.keys, undefined);
  }
  // point text: bounds are the shared estimate around the baseline pivot, present and non-empty
  const text = rows[0] as LsRow;
  assert.ok(text.bounds && text.bounds.width > 0 && text.bounds.height > 0);
});

test('--contents prints the per-kind handles of the motion API and --keys the keyed tracks with owner', () => {
  const rows = lsRows(loadFixture(), { contents: true, keys: true });
  const card = rows[1] as LsRow;
  assert.deepEqual(
    (card.contents ?? []).map((c) => [c.handle, c.pointer, c.depth]),
    [
      ['group(0)', '/contents/0', 0],
      ['rect(0)', '/contents/0/items/0', 1],
      ['stroke(0)', '/contents/0/items/1', 1],
      ['fill(0)', '/contents/0/items/2', 1],
    ],
  );
  assert.deepEqual(
    (card.keys ?? []).map((k) => [k.pointer, k.keys, k.from, k.to, k.owner]),
    [
      ['/transform/position', 2, 0, 15, 'motion'],
      ['/opacity', 2, 0, 15, 'motion'],
    ],
  );
  assert.deepEqual(rows[0]?.contents, []);
  assert.deepEqual(rows[2]?.keys, []);
  const text = formatLs(loadFixture(), rows);
  assert.ok(text.startsWith('comp Phase0 (fig:1:1) 400x300 30 fps 60 frames\n'));
  assert.ok(text.includes('rect(0) Rectangle Path 1'));
  assert.ok(text.includes('key /opacity'));
  assert.ok(text.includes('owner motion'));
});

function variant(): AeirProject {
  const doc = loadFixture();
  const main = doc.comps[0] as Comp;
  const [textLayer, card, bg] = main.layers as [Layer, Layer, Layer];
  const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
  // the text rides on the keyed card: comp bounds fall back to sampling the parent at frame 0
  textLayer.parent = card.id;
  // a matte above the card, a helper of the card, a flipped copy of the background
  const matte = { ...clone(bg), id: 'cl:matte', name: 'Card matte', role: 'matte' as const };
  matte.ae.locked = false;
  card.matte = { source: 'cl:matte', type: 'ALPHA' };
  const helper = { ...clone(bg), id: 'cl:helper', name: 'Card stroke', role: 'stroke' as const, helperOf: card.id };
  const flipped = { ...clone(bg), id: 'cl:flip', name: 'Flipped' };
  flipped.transform.scale = { k: [-100, 100] };
  // a nested comp reached through a precomp layer
  const nested: Comp = { ...clone(main), id: 'cl:nested', name: 'Nested', layers: [{ ...clone(bg), id: 'cl:inner', name: 'Inner' }], markers: [] };
  delete nested.origin;
  const pre = { ...clone(bg), id: 'cl:pre', name: 'Button', kind: 'precomp', comp: 'cl:nested' } as unknown as PrecompLayer;
  delete (pre as unknown as { contents?: unknown }).contents;
  main.layers = [textLayer, matte, card, helper, pre, flipped, bg];
  doc.comps.push(nested);
  return doc;
}

test('helpers nest under their primary, mattes are marked, parents shape the path, precomps nest their comp', () => {
  const doc = variant();
  const rows = lsRows(doc);
  assert.deepEqual(
    rows.map((r) => [r.path, r.depth, r.comp]),
    [
      ['Card/Hello bridge', 1, 'fig:1:1'],
      ['Card matte', 0, 'fig:1:1'],
      ['Card', 0, 'fig:1:1'],
      ['Card stroke', 1, 'fig:1:1'],
      ['Button', 0, 'fig:1:1'],
      ['Button/Inner', 1, 'cl:nested'],
      ['Flipped', 0, 'fig:1:1'],
      ['\u25a0 BG', 0, 'fig:1:1'],
    ],
  );
  const by = new Map(rows.map((r) => [r.id, r] as const));
  assert.equal(by.get('cl:matte')?.isMatte, true);
  assert.deepEqual(by.get('fig:1:3')?.matte, { source: 'cl:matte', type: 'ALPHA' });
  assert.equal(by.get('cl:helper')?.helperOf, 'fig:1:3');
  assert.deepEqual(by.get('cl:flip')?.flips, { x: true, y: false });
  const text = by.get('fig:1:4') as LsRow;
  assert.equal(text.parent, 'fig:1:3');
  assert.ok(text.bounds, 'comp bounds sampled through the animated parent');
  assert.match(text.boundsNote ?? '', /frame 0/);
  // [120, 160] in the card's layer space: card position [200, 170] minus anchor [100, 60]
  assert.deepEqual(text.compPosition, [220, 270]);
  assert.equal(by.get('cl:pre')?.index, 5);
  const listing = formatLs(doc, rows);
  assert.ok(listing.includes('comp Nested (cl:nested)'));
  assert.ok(listing.includes('MATTE'));
  assert.ok(listing.includes('helper of fig:1:3'));
  assert.ok(listing.includes('flipX'));
});

test('--comp lists one comp; an unknown id is a usage error', () => {
  const doc = variant();
  assert.deepEqual(
    lsRows(doc, { comp: 'cl:nested' }).map((r) => r.path),
    ['Inner'],
  );
  assert.throws(() => lsRows(doc, { comp: 'nope' }), /no comp with that id/);
});

test('aeb ls --json prints { layers } and writes nothing beside the IR', async () => {
  const dir = fixtureDir();
  const r = await run(['ls', 'phase0.aeir.json', '--json', '--keys'], dir);
  assert.equal(r.code, 0, r.stderr);
  const payload = JSON.parse(r.stdout) as { layers: LsRow[] };
  assert.equal(payload.layers.length, 3);
  assert.equal(payload.layers[1]?.keys?.length, 2);
  assert.ok(!existsSync(path.join(dir, 'report.json')));
  assert.ok(!existsSync(path.join(dir, 'report.md')));
  assert.match(r.stderr, /^aeb ls: ok \| no findings\n$/);
  const human = await run(['ls', 'phase0.aeir.json'], dir);
  assert.equal(human.code, 0);
  assert.ok(human.stdout.includes('Hello bridge'));
  writeFileSync(path.join(dir, 'bad.json'), '{"aeir":1}');
  const bad = await run(['ls', 'bad.json'], dir);
  assert.equal(bad.code, 2);
  assert.match(bad.stderr, /INPUT_UNREADABLE/);
});

test('a name or an id holding a line ending or a control shows as the string literal a selector writes, and forges no row of aeb ls', () => {
  const doc = loadFixture();
  const card = doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:1:3') as Layer;
  card.name = card.figmaName = 'Card\n9  Card/CTA  shape  content  fig:9:9';
  (doc.comps[0] as Comp).name = 'Main\r\u001b[2K';
  assert.ok(doc.fonts.length > 0, 'the fixture holds a font');
  (doc.fonts[0] as { id: string }).id = 'font:Helvetica\n  font:Inter-Bold  Inter Bold';
  const text = formatLs(doc, lsRows(doc));
  assert.doesNotMatch(text, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]|\r/);
  const lines = text.split('\n');
  assert.equal(lines.some((l) => l.startsWith('9  Card/CTA')), false, text);
  assert.equal(lines.some((l) => l.startsWith('  font:Inter-Bold')), false, 'a font id forges no font line');
  assert.ok(text.includes('"Card\\n9  Card/CTA  shape  content  fig:9:9"'), text);
  assert.equal(JSON.parse('"Card\\n9  Card/CTA  shape  content  fig:9:9"'), card.figmaName, 'what it shows, pasted, is the name');
  assert.match(text, /^comp "Main\\r\\u001b\[2K" \(/m);
  assert.ok(lines.includes(`  "font:Helvetica\\n  font:Inter-Bold  Inter Bold"  ${doc.fonts[0]?.family} ${doc.fonts[0]?.style}`), text);
});
