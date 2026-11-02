// readExport on what a run through AE cannot be asked for here: edits made to a real export by hand, one at a time, against its own snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { ExportComp, ExportDoc, ExportLayer, GradientStops, Layer, Mask, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { validate } from '../../src/ir/index.ts';
import { ownMarker, readExport, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';

const entry = (name: string): CorpusEntry => readEntry(path.join(CORPUS_DIR, `${name}.json.gz`));
const read = (e: CorpusEntry, opts = {}): ReadExportResult => readExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
const pointers = (r: ReadExportResult): string[] => r.changes.map((c) => `${c.id}${c.pointer}`);
const allLayers = (doc: ExportDoc): ExportLayer[] => doc.comps.flatMap((c) => c.layers);
const layerNamed = (e: CorpusEntry, name: string): ExportLayer => allLayers(e.export).find((l) => l.identity.name === name) as ExportLayer;
const idOf = (l: ExportLayer): string => l.identity.token.slice(4);
const irLayer = (r: ReadExportResult, id: string): Layer => r.doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const group = (l: ExportLayer, mn: string): PropertyGroup => l.props.children.find((c) => c.mn === mn) as PropertyGroup;

test('a deletion is one in a walked comp, and only there; a layer the run failed to build is none at all', () => {
  const e = entry('motion-example-80');
  const home = e.export.comps[0] as ExportComp;
  const gone = home.layers.splice(1, 1)[0] as ExportLayer;
  const r = read(e);
  assert.deepEqual(r.deleted, [idOf(gone)]);
  assert.equal(r.doc.comps.flatMap((c) => c.layers).some((l) => l.id === idOf(gone)), false);
  const failed = read(e, { failed: new Set([gone.identity.token]) });
  assert.deepEqual(failed.deleted, []);
  assert.ok(failed.uncompared.some((u) => /could not build/.test(u.reason)));
  assert.ok(irLayer(failed, idOf(gone)), 'the document keeps it');
});

test('a token nobody in the ancestor holds is read as a human\'s, low confidence', () => {
  const e = entry('motion-example-80');
  const l = (e.export.comps[0] as ExportComp).layers[0] as ExportLayer;
  const was = l.identity.token;
  l.identity.token = 'aeb:fig:99:1';
  const r = read(e);
  assert.ok(r.items.some((i) => i.code === 'IDENTITY_LOW_CONFIDENCE' && i.level === 'warn'));
  assert.deepEqual(r.added.map((a) => a.id), ['fig:99:1']);
  assert.deepEqual(r.deleted, [was.slice(4)]);
});

test('the stack: an order a human changed is one change on the comp', () => {
  const e = entry('motion-example-80');
  const home = e.export.comps[0] as ExportComp;
  const [a, b] = [home.layers[0] as ExportLayer, home.layers[1] as ExportLayer];
  home.layers[0] = b;
  home.layers[1] = a;
  const r = read(e);
  assert.deepEqual(pointers(r), [`${home.id}/layers`]);
  assert.deepEqual(r.doc.comps[0]?.layers.slice(0, 2).map((l) => l.id), [idOf(b), idOf(a)]);
});

test('a human effect shifts nothing after it: paired by matchName, it lands in extra with a row, and the sibling stays unchanged', () => {
  const e = entry('final-tile-eased-03');
  const l = allLayers(e.export).find((x) => group(x, 'ADBE Effect Parade')?.children.length) as ExportLayer;
  const fx = group(l, 'ADBE Effect Parade');
  fx.children.unshift({ mn: 'ADBE Gaussian Blur 2', name: 'Human blur', enabled: true, children: [{ mn: 'ADBE Gaussian Blur 2-0001', type: 'OneD', value: 7 }] });
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => c.kind), ['item-added']);
  assert.ok(r.items.some((i) => i.code === 'HUMAN_ITEM_ADDED'));
  const extra = irLayer(r, idOf(l)).extra?.at(-1) as PropertyGroup;
  assert.equal(extra.mn, 'ADBE Effect Parade');
  assert.equal(extra.children[0]?.mn, 'ADBE Gaussian Blur 2');
  assert.equal((r.changes[0]?.path as string[])[1], 'ADBE Gaussian Blur 2:1', 'the live AE path as exported');
  assert.deepEqual(validate(r.doc, 'ae'), []);
});

test('an expression a human took off is gone from the ae document, where a nudge on its track would have kept it', () => {
  const e = entry('final-expr-03');
  const l = allLayers(e.expected).find((x) => JSON.stringify(x.props).includes('"expression"')) as ExportLayer;
  const leaf = (props: PropertyGroup): RawProperty => {
    const stack: (PropertyGroup | RawProperty)[] = [props];
    while (stack.length) {
      const n = stack.pop() as PropertyGroup | RawProperty;
      if ('children' in n) stack.push(...n.children);
      else if (n.expression !== undefined) return n;
    }
    throw new Error('no expression');
  };
  const live = leaf(layerNamed(e, l.identity.name).props);
  delete live.expression;
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => c.id), [idOf(l)]);
  assert.equal(r.changes[0]?.path.at(-1), live.mn);
  const held = r.changes[0]?.pointer as string;
  const was = held.split('/').slice(1).reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], irLayer(r, idOf(l)));
  assert.equal((was as { expression?: string }).expression, undefined);
});

test('P3-9: where a human\'s item moved a group, the ae document says where it stands now, for a merge to name', () => {
  const e = entry('final-tile-eased-03');
  const l = allLayers(e.export).find((x) => group(x, 'ADBE Effect Parade')?.children.length) as ExportLayer;
  const fx = group(l, 'ADBE Effect Parade');
  const first = fx.children[0] as PropertyGroup;
  fx.children.unshift({ mn: 'ADBE Gaussian Blur 2', name: 'Human blur', enabled: true, children: [{ mn: 'ADBE Gaussian Blur 2-0001', type: 'OneD', value: 7 }] });
  const r = read(e);
  const source = r.doc.meta.source;
  assert.deepEqual(source.kind === 'ae' ? source.shifted : null, { [idOf(l)]: { [`ADBE Effect Parade/${first.mn}:1`]: ['ADBE Effect Parade', `${first.mn}:2`] } });
});

test('control, P3-9: an untouched export moves no group', () => {
  const source = read(entry('final-tile-eased-03')).doc.meta.source;
  assert.equal(source.kind === 'ae' ? source.shifted : 'not ae', undefined);
});

test('on a layer with no effect, mask or style of its own, what a human adds is an item at any value, default or not', () => {
  const e = entry('motion-example-80');
  const l = layerNamed(e, 'Hero');
  const parade = group(l, 'ADBE Effect Parade');
  parade.children.push({ mn: 'ADBE Gaussian Blur 2', name: 'Blur at its default', enabled: true, children: [{ mn: 'ADBE Gaussian Blur 2-0001', type: 'OneD', value: 0 }] });
  l.props.children.push({ mn: 'ADBE Layer Styles', enabled: true, children: [{ mn: 'dropShadow/enabled', enabled: true, children: [{ mn: 'dropShadow/distance', type: 'OneD', value: 5 }] }] });
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => [c.kind, c.path.at(-1)]), [['item-added', 'ADBE Gaussian Blur 2:1'], ['item-added', 'dropShadow/enabled']]);
  assert.equal(irLayer(r, idOf(l)).extra?.length, 2);
});

test('time remap: a human switching it on is a track of the IR\'s, and switching it off takes it away', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => x.source?.kind === 'precomp') as ExportLayer;
  l.props.children.push({ mn: 'ADBE Time Remapping', type: 'OneD', keys: [{ t: 0, v: 0 }, { t: 1, v: 0.5 }] });
  const on = read(e);
  assert.deepEqual(pointers(on), [`${idOf(l)}/timeRemap`]);
  const remap = (irLayer(on, idOf(l)) as Extract<Layer, { kind: 'precomp' }>).timeRemap as { keys: { t: number }[]; owner?: string };
  assert.equal(remap.owner, 'human');
  assert.equal(remap.keys.length, 2);
  const later = entry('ui-card-80');
  const hasRemap = later.snapshot.doc;
  const held = allLayers(later.expected).find((x) => x.source?.kind === 'precomp') as ExportLayer;
  held.props.children.push({ mn: 'ADBE Time Remapping', type: 'OneD', value: 0 });
  const mine = hasRemap.comps.flatMap((c) => c.layers).find((x) => x.id === idOf(held)) as Extract<Layer, { kind: 'precomp' }>;
  mine.timeRemap = { k: 0 };
  const off = read(later);
  assert.deepEqual(pointers(off), [`${idOf(held)}/timeRemap`]);
  assert.equal((irLayer(off, idOf(held)) as Extract<Layer, { kind: 'precomp' }>).timeRemap, undefined);
});

test('a shape item a human deleted leaves the IR, and writes through other indices are not thrown off by it', () => {
  const e = entry('motion-example-80');
  const l = layerNamed(e, 'Hero');
  const contents = (group(l, 'ADBE Root Vectors Group').children[0] as PropertyGroup).children.find((c) => c.mn === 'ADBE Vectors Group') as PropertyGroup;
  const items = contents.children;
  const fill = items.findIndex((c) => c.mn === 'ADBE Vector Graphic - Fill');
  const removed = items.splice(fill, 1)[0] as PropertyGroup;
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => c.kind), ['item-removed']);
  const before = e.snapshot.doc.comps.flatMap((c) => c.layers).find((x) => x.id === idOf(l)) as Extract<Layer, { kind: 'shape' }>;
  const after = irLayer(r, idOf(l)) as Extract<Layer, { kind: 'shape' }>;
  const count = (x: typeof before): number => (x.contents[0] as { items: unknown[] }).items.length;
  assert.equal(count(after), count(before) - 1, removed.mn);
});

test('mask attributes go through: mode, inverted and locked each on their pointer', () => {
  const e = entry('ui-card-80');
  const expectedMask = allLayers(e.expected).find((l) => group(l, 'ADBE Mask Parade')?.children.length) as ExportLayer;
  const atom = group(expectedMask, 'ADBE Mask Parade').children[0] as PropertyGroup;
  atom.attrs = { maskMode: 'ADD', inverted: false, locked: false };
  const mine = allLayers(e.export).find((l) => l.identity.token === expectedMask.identity.token) as ExportLayer;
  const live = group(mine, 'ADBE Mask Parade').children[0] as PropertyGroup;
  live.attrs = { maskMode: 'SUBTRACT', inverted: true, locked: false };
  const r = read(e);
  assert.deepEqual(pointers(r).sort(), [`${idOf(mine)}/masks/0/inverted`, `${idOf(mine)}/masks/0/mode`]);
  const mask = irLayer(r, idOf(mine)).masks[0] as Mask;
  assert.deepEqual([mask.mode, mask.inverted], ['SUBTRACT', true]);
});

test('Separate Dimensions on a layer is one change, and the two axes are what the IR then holds', () => {
  const e = entry('motion-example-80');
  const l = layerNamed(e, 'Fab');
  const xf = group(l, 'ADBE Transform Group');
  const joint = xf.children.findIndex((c) => c.mn === 'ADBE Position');
  xf.children.splice(joint, 1, { mn: 'ADBE Position_0', type: 'OneD', value: 10 }, { mn: 'ADBE Position_1', type: 'OneD', value: 20 });
  l.flags.dimensionsSeparated = true;
  const r = read(e);
  assert.deepEqual(pointers(r), [`${idOf(l)}/transform/position`]);
  const position = irLayer(r, idOf(l)).transform.position as { separated: boolean; x: { k: number }; y: { k: number } };
  assert.deepEqual([position.separated, position.x.k, position.y.k], [true, 10, 20]);
});

test('a text document moves by the attribute: a font nobody shipped becomes a FontRef, and what did not move stays the ancestor\'s', () => {
  const e = entry('ui-card-80');
  const docOf = (x: ExportLayer): RawProperty => group(x, 'ADBE Text Properties').children.find((c) => c.mn === 'ADBE Text Document') as RawProperty;
  const l = allLayers(e.export).find((x) => x.source?.kind === 'text' && docOf(x).value !== undefined) as ExportLayer;
  const doc = docOf(l);
  const native = doc.value as Record<string, unknown>;
  native['text'] = `${native['text'] as string} (edited)`;
  native['font'] = 'Georgia-Bold';
  native['ae'] = { fontObject: { postScriptName: 'Georgia-Bold', familyName: 'Georgia', styleName: 'Bold', isSubstitute: false } };
  const r = read(e);
  assert.deepEqual(pointers(r), [`${idOf(l)}/doc`]);
  const held = (irLayer(r, idOf(l)) as Extract<Layer, { kind: 'text' }>).doc as { k: { text: string; font: string; size: number } };
  assert.match(held.k.text, /\(edited\)$/);
  const font = r.doc.fonts.find((f) => f.id === held.k.font);
  assert.deepEqual([font?.family, font?.style, font?.postScriptName], ['Georgia', 'Bold', 'Georgia-Bold']);
  assert.deepEqual(validate(r.doc, 'ae'), []);
});

test('gradients: stops join a paint by token and order, a keyed stream is rejected, and a bad blob reports without stopping', () => {
  const e = entry('ui-card-80');
  const token = Object.keys(e.gradients)[0] as string;
  const stream = (e.gradients[token] as NonNullable<CorpusEntry['gradients'][string]>)[0] as NonNullable<CorpusEntry['gradients'][string]>[number];
  const stops = stream.stops as GradientStops;
  const was = stops.color[0]?.rgb[0] as number;
  (stops.color[0] as { rgb: number[] }).rgb[0] = 0.123;
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => [c.kind, c.pointer.endsWith('/stops')]), [['stops', true]]);
  (stops.color[0] as { rgb: number[] }).rgb[0] = was;
  stream.keyed = true;
  assert.ok(read(e).items.some((i) => i.code === 'GRADIENT_ANIM_REJECTED' && i.level === 'loss'));
  stream.keyed = false;
  stream.error = 'prop.map blob has no Color Stops section';
  const bad = read(e);
  assert.ok(bad.items.some((i) => i.code === 'GRADIENT_BLOB_UNPARSED'));
  assert.deepEqual(bad.changes, []);
  assert.ok(bad.uncompared.some((u) => u.pointer.endsWith('/stops')));
  const none = readExport(e.snapshot.doc, e.expected, e.export);
  assert.ok(none.uncompared.some((u) => /no stream joined/.test(u.reason)), 'the file channel brings no project, and the row says so');
});

test('P3-18: the markers the pipeline wrote are nobody\'s, wherever a slide took them, and a human\'s are', () => {
  for (const c of ['aeb', 'aeb conflict: /opacity', 'needs-human: add the style', 'AEB FAILED AT x/y', 'spring k=170 c=26 m=1 v=0 settle=30']) assert.equal(ownMarker(c), true, c);
  assert.equal(ownMarker('intro'), false);
  assert.equal(ownMarker('aeb2'), false);
  const e = entry('motion-example-80');
  const l = layerNamed(e, 'Fab');
  const markers = l.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty;
  (markers.value as unknown[]).push({ t: 2, comment: 'needs-human: check this' });
  assert.deepEqual(read(e).changes, [], 'an own marker in AE changes nothing');
  (markers.value as unknown[]).push({ t: 2.5, comment: 'a note', duration: 0.5 });
  const r = read(e);
  assert.deepEqual(pointers(r), [`${idOf(l)}/markers`]);
  assert.deepEqual(irLayer(r, idOf(l)).markers.filter((m) => !ownMarker(m.comment)).map((m) => [m.t, m.comment, m.duration]), [[75, 'a note', 15]]);
});

test('a camera is held by a null with its export in extra, since the union has no kind for it (P3-16)', () => {
  const e = entry('motion-example-80');
  const home = e.export.comps[0] as ExportComp;
  home.layers.unshift({
    identity: { token: 'aeb:ae:01JBCAMERA0000000000000000', layerId: 9999, name: 'Camera 1', comment: '' },
    flags: { ...(home.layers[0] as ExportLayer).flags, parent: null, matte: null },
    source: { kind: 'camera' },
    props: { mn: 'ADBE Camera Layer', name: 'Camera 1', enabled: true, children: [] },
  });
  const r = read(e);
  const l = irLayer(r, 'ae:01JBCAMERA0000000000000000');
  assert.equal(l.kind, 'null');
  assert.equal(l.extra?.[0]?.mn, 'ADBE Camera Layer');
  assert.deepEqual(validate(r.doc, 'ae'), []);
});

test('a stretch in AE keeps the numbers AE stores: the IR\'s speeds move, keys scale about the start, and it reads as one change', () => {
  const e = entry('motion-example-80');
  const l = layerNamed(e, 'Hero');
  const f = l.flags;
  const scale = (t: number): number => f.startTime + (t - f.startTime) * 2;
  f.outPoint = scale(f.outPoint);
  f.inPoint = scale(f.inPoint);
  const xf = group(l, 'ADBE Transform Group');
  for (const c of xf.children as RawProperty[]) for (const k of c.keys ?? []) k.t = scale(k.t);
  f.stretch = 200;
  const r = read(e);
  assert.deepEqual(pointers(r), [`${idOf(l)}/stretch`]);
  const was = e.snapshot.doc.comps.flatMap((c) => c.layers).find((x) => x.id === idOf(l)) as Layer;
  const now = irLayer(r, idOf(l));
  assert.equal(now.stretch, 200);
  const keys = (x: Layer): { t: number; ae?: { easeOut: { speed: number }[] } }[] => (x.transform.scale as unknown as { keys: { t: number; ae?: { easeOut: { speed: number }[] } }[] }).keys;
  assert.deepEqual(keys(now).map((k) => k.t), keys(was).map((k) => was.startTime + (k.t - was.startTime) * 2));
  assert.equal(keys(now)[0]?.ae?.easeOut[0]?.speed, (keys(was)[0]?.ae?.easeOut[0]?.speed as number) / 2, 'per comp second, over twice the time');
});

test('a replaced source says the document does not follow it', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => x.source?.kind === 'footage') as ExportLayer;
  (l.source as { name: string }).name = 'other.png';
  const r = read(e);
  assert.deepEqual(pointers(r), [`${idOf(l)}/source`]);
  assert.ok(r.items.some((i) => i.code === 'HUMAN_NOT_TYPED'));
});

test('old exports read as new ones: the Materials group goes uncounted as a human\'s, and what the exporter left out is counted', () => {
  const e = entry('motion-example-80');
  assert.ok(allLayers(e.export).some((l) => JSON.stringify(l.props).includes('ADBE Vector Materials Group')));
  assert.deepEqual(read(e).changes, []);
  e.export.filtered = { materials: 4, text: 2, modified: 1 };
  const r = read(e);
  const row = r.items.find((i) => i.code === 'AE_FILTERED');
  assert.equal(row?.level, 'info', 'an untouched build reads some as modified too');
  assert.match(row?.message as string, /4 materials, 2 text, 1 of them read as modified/);
});
