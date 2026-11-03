// readExport on what a run through AE cannot be asked for here: edits made to a real export by hand, one at a time, against its own snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { ExportComp, ExportDoc, ExportLayer, ExportMarker, GradientStops, Keyframe, Layer, Mask, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { validate } from '../../src/ir/index.ts';
import { ingestExport, merge, ownMarker, readExport, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { aeLayerId } from '../../src/ir/ids.ts';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';
import { recordsOf } from './mutate.ts';

const records = new WeakMap<CorpusEntry, ReturnType<typeof recordsOf>>();
const entry = (name: string): CorpusEntry => {
  const e = readEntry(path.join(CORPUS_DIR, `${name}.json.gz`));
  records.set(e, recordsOf(e.export)); // what run.json would say of it, untouched
  return e;
};
const on_ = (e: CorpusEntry): { records: ReturnType<typeof recordsOf> } => ({ records: records.get(e) as ReturnType<typeof recordsOf> });
const read = (e: CorpusEntry, opts = {}): ReadExportResult => readExport(e.snapshot.doc, e.expected, e.export, e.gradients, { ...on_(e), ...opts });
const pointers = (r: ReadExportResult): string[] => r.changes.map((c) => `${c.id}${c.pointer}`);
const allLayers = (doc: ExportDoc): ExportLayer[] => doc.comps.flatMap((c) => c.layers);
const layerNamed = (e: CorpusEntry, name: string): ExportLayer => allLayers(e.export).find((l) => l.identity.name === name) as ExportLayer;
const idOf = (l: ExportLayer): string => l.identity.token.slice(4);
const irLayer = (r: ReadExportResult, id: string): Layer => r.doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const group = (l: ExportLayer, mn: string): PropertyGroup => l.props.children.find((c) => c.mn === mn) as PropertyGroup;

test('a deletion is one in a walked comp, and only there; a layer the run failed to build is none at all, and with no run read none can be called one', () => {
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
  const blind = read(e, { records: null });
  assert.deepEqual(blind.deleted, [], 'P3-28: nothing says it was ever built');
  assert.ok(blind.uncompared.some((u) => u.id === idOf(gone) && /no run was read/.test(u.reason)));
  assert.ok(irLayer(blind, idOf(gone)));
  assert.deepEqual(validate(blind.doc, 'ae'), []);
});

test('a token nobody in the ancestor holds is a human\'s, low confidence, with an id from its Layer.id', () => {
  const e = entry('motion-example-80');
  const home = e.export.comps[0] as ExportComp;
  const pasted = structuredClone(home.layers[0] as ExportLayer);
  pasted.identity.token = 'aeb:fig:99:1';
  pasted.identity.layerId = 7777;
  for (const m of (pasted.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty).value as ExportMarker[]) if (m.comment === 'aeb') m.params = { nodeId: '99:1' };
  pasted.identity.name = 'Pasted';
  home.layers.unshift(pasted);
  const r = read(e);
  assert.ok(r.items.some((i) => i.code === 'IDENTITY_LOW_CONFIDENCE' && i.level === 'warn' && /fig:99:1/.test(i.message)));
  assert.deepEqual(r.added.map((a) => a.id), [aeLayerId(7777)]);
  assert.deepEqual(r.deleted, []);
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
    identity: { token: '', layerId: 9999, name: 'Camera 1', comment: '' },
    flags: { ...(home.layers[0] as ExportLayer).flags, parent: null, matte: null },
    source: { kind: 'camera' },
    props: { mn: 'ADBE Camera Layer', name: 'Camera 1', enabled: true, children: [] },
  });
  const r = read(e);
  const l = irLayer(r, aeLayerId(9999));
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

// ---------------------------------------------------------------------------- what the first read found, each on its own (P3-29, P3-30)

const textLeaf = (l: ExportLayer): RawProperty => group(l, 'ADBE Text Properties').children.find((c) => c.mn === 'ADBE Text Document') as RawProperty;
const firstText = (e: CorpusEntry): ExportLayer => allLayers(e.export).find((x) => x.source?.kind === 'text' && textLeaf(x).value !== undefined && (textLeaf(x).value as { runs: unknown[] }).runs.length === 0) as ExportLayer;
const walkedGroup = (g: PropertyGroup, mn: string): PropertyGroup | undefined => {
  for (const c of g.children) {
    if (!('children' in c)) continue;
    if (c.mn === mn) return c;
    const deep = walkedGroup(c, mn);
    if (deep !== undefined) return deep;
  }
  return undefined;
};

test('a swap of Fill and Stroke is one row on the list, and the document takes the order, which a compare by pairs alone never saw', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => {
    const v = walkedGroup(x.props, 'ADBE Vectors Group');
    return v?.children.some((c) => c.mn === 'ADBE Vector Graphic - Fill') && v.children.some((c) => c.mn === 'ADBE Vector Graphic - Stroke');
  }) as ExportLayer;
  const v = walkedGroup(l.props, 'ADBE Vectors Group') as PropertyGroup;
  const fill = v.children.findIndex((c) => c.mn === 'ADBE Vector Graphic - Fill'), stroke = v.children.findIndex((c) => c.mn === 'ADBE Vector Graphic - Stroke');
  [v.children[fill], v.children[stroke]] = [v.children[stroke] as PropertyGroup, v.children[fill] as PropertyGroup];
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => c.kind), ['stack']);
  const items = ((irLayer(r, idOf(l)) as Extract<Layer, { kind: 'shape' }>).contents[0] as { items: { kind: string }[] }).items.map((i) => i.kind);
  assert.ok(items.indexOf('stroke') < items.indexOf('fill') === stroke < fill === false || items.indexOf('fill') !== fill, 'the list follows AE');
  assert.deepEqual(validate(r.doc, 'ae'), []);
});

test('a same-kind effect added above an unnamed one pairs by value: Claude\'s effect stays Claude\'s, and the new one is the human\'s', () => {
  const e = entry('final-stretch-03');
  const l = allLayers(e.export).find((x) => group(x, 'ADBE Effect Parade')?.children.some((c) => c.mn === 'ADBE Drop Shadow')) as ExportLayer;
  const fx = group(l, 'ADBE Effect Parade');
  const mine = structuredClone(fx.children[0] as PropertyGroup);
  for (const c of mine.children as RawProperty[]) {
    delete c.keys;
    c.value = typeof c.value === 'number' ? (c.value as number) + 3 : (c.value ?? 40);
    if (Array.isArray(c.value)) c.value = c.value;
  }
  mine.name = 'Drop Shadow 2';
  fx.children.unshift(mine);
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => c.kind), ['item-added']);
  const was = e.snapshot.doc.comps.flatMap((c) => c.layers).find((x) => x.id === idOf(l)) as Layer;
  assert.deepEqual(irLayer(r, idOf(l)).effects, was.effects, 'its track untouched, no owner human');
});

test('text: what the expected side does not list is held to AE\'s default, each on the document', () => {
  const moves: [string, (d: Record<string, unknown>) => void, (k: Record<string, unknown>) => unknown, unknown][] = [
    ['stroke', (d) => void (d['stroke'] = { color: [1, 0, 0], width: 3, overFill: false }), (k) => k['stroke'], { color: [1, 0, 0], width: 3, overFill: false }],
    ['caps', (d) => void (d['caps'] = 'ALL'), (k) => k['caps'], 'ALL'],
    ['baseline shift', (d) => void (d['baselineShift'] = 12), (k) => k['baselineShift'], 12],
    ['space before', (d) => void (d['spaceBefore'] = 4), (k) => k['spaceBefore'], 4],
    ['space after', (d) => void (d['spaceAfter'] = 4), (k) => k['spaceAfter'], 4],
    ['a box', (d) => void (d['box'] = { size: [300, 80], vAlign: 'TOP' }), (k) => (k['box'] as { size: number[] }).size, [300, 80]],
  ];
  for (const [name, move, get, want] of moves) {
    const e = entry('ui-card-80');
    const l = firstText(e);
    move(textLeaf(l).value as Record<string, unknown>);
    const r = read(e);
    assert.deepEqual(pointers(r), [`${idOf(l)}/doc`], name);
    assert.deepEqual(get(((irLayer(r, idOf(l)) as Extract<Layer, { kind: 'text' }>).doc as unknown as { k: Record<string, unknown> }).k), want, name);
  }
});

test('text: an attribute AE stopped reporting leaves the document, and a change of text takes the runs from AE', () => {
  const e = entry('ui-card-80');
  const l = firstText(e);
  delete (textLeaf(l).value as Record<string, unknown>)['fill'];
  const off = (irLayer(read(e), idOf(l)) as Extract<Layer, { kind: 'text' }>).doc as unknown as { k: { fill?: unknown } };
  assert.equal(off.k.fill, undefined, 'a fill turned off');
  const two = entry('ui-card-80');
  const mixed = allLayers(two.export).find((x) => x.source?.kind === 'text' && textLeaf(x).value !== undefined && (textLeaf(x).value as { runs: unknown[] }).runs.length > 1) as ExportLayer;
  const v = textLeaf(mixed).value as { text: string; runs: { start: number; end: number }[] };
  v.text = `XX${v.text}`;
  for (const run of v.runs) {
    run.start += run.start === 0 ? 0 : 2;
    run.end += 2;
  }
  const held = (irLayer(read(two), idOf(mixed)) as Extract<Layer, { kind: 'text' }>).doc as unknown as { k: { runs: { start: number; end: number }[] } };
  assert.deepEqual(held.k.runs.map((x) => [x.start, x.end]), v.runs.map((x) => [x.start, x.end]));
});

test('a text whose whole style moved over a run at 0 takes the document\'s font from AE, and the run with it', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => x.source?.kind === 'text' && textLeaf(x).value !== undefined && (textLeaf(x).value as { runs: unknown[] }).runs.length > 1) as ExportLayer;
  const v = textLeaf(l).value as Record<string, unknown>;
  v['font'] = 'Georgia-Bold';
  v['size'] = 20;
  v['runs'] = [];
  v['ae'] = { fontObject: { postScriptName: 'Georgia-Bold', familyName: 'Georgia', styleName: 'Bold', isSubstitute: false } };
  const r = read(e);
  const k = ((irLayer(r, idOf(l)) as Extract<Layer, { kind: 'text' }>).doc as unknown as { k: { font: string; size: number; runs: unknown[] } }).k;
  assert.deepEqual([r.doc.fonts.find((f) => f.id === k.font)?.postScriptName, k.size, k.runs], ['Georgia-Bold', 20, []]);
});

test('switching off what the schema gives no switch goes to extra with a row, and the ingest holds a document that validates', () => {
  const e = entry('final-sq-02');
  const l = allLayers(e.export).find((x) => group(x, 'ADBE Effect Parade')?.children.length) as ExportLayer;
  (group(l, 'ADBE Effect Parade').children[0] as PropertyGroup).enabled = false;
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  assert.deepEqual(r.changes.map((c) => c.kind), ['untyped']);
  assert.ok(r.items.some((i) => i.code === 'HUMAN_NOT_TYPED'));
  assert.deepEqual(r.items.filter((i) => i.level === 'error'), []);
  assert.ok(JSON.stringify(irLayer(r, idOf(l)).extra).includes('"enabled":false'));
});

test('a keyed or expressed value on a plain IR field goes to extra with a row', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => group(x, 'ADBE Layer Styles')?.children.some((c) => c.mn === 'innerShadow/enabled')) as ExportLayer;
  const style = group(l, 'ADBE Layer Styles').children.find((c) => c.mn === 'innerShadow/enabled') as PropertyGroup;
  const opacity = style.children.find((c) => c.mn === 'innerShadow/opacity') as RawProperty;
  delete opacity.value;
  opacity.keys = [{ t: 0, v: 10 }, { t: 1, v: 20 }];
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  assert.deepEqual(r.changes.map((c) => c.kind), ['untyped']);
  assert.deepEqual(r.items.filter((i) => i.level === 'error'), []);
  const held = irLayer(r, idOf(l)).styles.find((s) => s.kind === 'innerShadow') as { opacity: number };
  assert.equal(typeof held.opacity, 'number');
});

test('a property deleted from an animator is that property, and a second removal takes nothing else', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => (irLayerOf(e, idOf(x)) as { animators?: { props: object }[] }).animators?.some((a) => Object.keys(a.props).length > 1)) as ExportLayer;
  const props = walkedGroup(l.props, 'ADBE Text Animator Properties') as PropertyGroup;
  const before = (irLayerOf(e, idOf(l)) as Extract<Layer, { kind: 'text' }>).animators;
  const gone = props.children.shift() as RawProperty;
  const r = read(e);
  const now = (irLayer(r, idOf(l)) as Extract<Layer, { kind: 'text' }>).animators;
  assert.equal(now.length, before.length, 'the animator stands');
  assert.equal(Object.keys(now[0]?.props ?? {}).length, Object.keys(before[0]?.props ?? {}).length - 1, gone.mn);
  assert.equal(now[0]?.selectors.length, before[0]?.selectors.length);
  assert.deepEqual(r.changes.map((c) => c.kind), ['item-removed']);
});
const irLayerOf = (e: CorpusEntry, id: string): Layer => e.snapshot.doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;

test('a comp\'s rate rescales every frame of it, and of what reads it', () => {
  const e = entry('motion-example-80');
  const home = e.export.comps[0] as ExportComp;
  (home.settings as { fps: number }).fps = 60;
  const r = read(e);
  assert.deepEqual(pointers(r), [`${home.id}/fps`]);
  const was = e.snapshot.doc.comps[0], now = r.doc.comps[0];
  assert.equal(now?.durationFrames, (was?.durationFrames as number) * 2);
  assert.deepEqual(now?.workArea, was?.workArea?.map((x) => x * 2));
  const hero = now?.layers.find((l) => l.name === 'Hero') as Layer, heroWas = was?.layers.find((l) => l.name === 'Hero') as Layer;
  assert.equal(hero.outPoint, heroWas.outPoint * 2);
  const keys = (x: Layer): number[] => (x.transform.scale as unknown as { keys: { t: number }[] }).keys.map((k) => k.t);
  assert.deepEqual(keys(hero), keys(heroWas).map((t) => t * 2));
  assert.deepEqual(ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e)).items.filter((i) => i.code === 'HUMAN_NOT_TYPED'), [], 'the second read finds it held');
});

test('Position Z and Scale Z differ, a row says the IR has no field, and X and Y stand', () => {
  const e = entry('motion-example-80');
  const l = allLayers(e.export).find((x) => {
    const p = group(x, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Position') as RawProperty;
    return p.keys === undefined;
  }) as ExportLayer;
  const position = group(l, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Position') as RawProperty;
  (position.value as number[])[2] = 120;
  const r = read(e);
  assert.deepEqual(r.changes.map((c) => [c.kind, c.pointer]), [['untyped', '/transform/position']]);
  assert.ok(r.items.some((i) => i.code === 'HUMAN_NOT_TYPED'));
  assert.deepEqual(irLayer(r, idOf(l)).transform.position, irLayerOf(e, idOf(l)).transform.position);
});

test('a marker\'s Protected Region is a change', () => {
  const e = entry('motion-example-80');
  const home = e.export.comps[0] as ExportComp;
  home.markers.push({ t: 0.5, comment: 'a beat' });
  const base = read(e);
  assert.deepEqual(pointers(base), [`${home.id}/markers`]);
  (home.markers.at(-1) as { protected?: boolean }).protected = true;
  assert.equal(read(e).doc.comps[0]?.markers.at(-1)?.protected, true);
});

test('what follows a human change: a mask touched is no longer derived, a path moved no squircle, a primary gone no helper', () => {
  const e = entry('live-ui-card');
  const l = allLayers(e.export).find((x) => (irLayerOf(e, idOf(x)).masks ?? []).some((m) => m.derivedFrom !== undefined)) as ExportLayer;
  const atom = group(l, 'ADBE Mask Parade').children[0] as PropertyGroup;
  atom.attrs = { ...atom.attrs, maskMode: 'NONE' };
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  assert.ok(irLayer(r, idOf(l)).masks.every((m) => m.derivedFrom === undefined));
  assert.deepEqual(r.items.filter((i) => i.level === 'error'), []);
  const helpers = entry('ui-card-80');
  const helper = helpers.snapshot.doc.comps.flatMap((c) => c.layers).find((x) => x.helperOf !== undefined) as Layer;
  const comp = helpers.export.comps.find((c) => c.layers.some((x) => x.identity.token === `aeb:${helper.helperOf as string}`)) as ExportComp;
  comp.layers = comp.layers.filter((x) => x.identity.token !== `aeb:${helper.helperOf as string}`);
  for (const x of comp.layers) {
    if (x.flags.parent === `aeb:${helper.helperOf as string}`) x.flags.parent = null;
    if (x.flags.matte?.source === `aeb:${helper.helperOf as string}`) x.flags.matte = null;
  }
  const gone = ingestExport(helpers.snapshot.doc, helpers.expected, helpers.export, helpers.gradients, on_(helpers));
  assert.equal(irLayer(gone, helper.id).helperOf, undefined);
  assert.deepEqual(gone.items.filter((i) => i.level === 'error'), []);
});

test('a time remap on a layer the union gives none is not written to it', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => x.source?.kind === 'footage') as ExportLayer;
  l.props.children.push({ mn: 'ADBE Time Remapping', type: 'OneD', keys: [{ t: 0, v: 0 }, { t: 1, v: 0.5 }] });
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  assert.deepEqual(r.items.filter((i) => i.level === 'error'), []);
  assert.deepEqual(r.changes.map((c) => c.kind), ['untyped']);
  assert.equal((irLayer(r, idOf(l)) as unknown as { timeRemap?: unknown }).timeRemap, undefined);
});

test('the second read says what the document does not hold, and writes where, for the merge: an expression on Source Text, which no build writes', () => {
  const e = entry('ui-card-80');
  const l = firstText(e);
  textLeaf(l).expression = 'text.sourceText + "!"';
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  const held = (irLayer(r, idOf(l)) as Extract<Layer, { kind: 'text' }>).doc as { expression?: string };
  assert.equal(held.expression, 'text.sourceText + "!"', 'the document holds it, and');
  assert.ok(r.items.some((i) => i.code === 'HUMAN_NOT_TYPED' && /the document holds this expression, and a build would not write it/.test(i.message) && i.at?.startsWith(idOf(l)) === true), 'a build drops it, which the second read sees, and says so of what the document does hold');
  const source = r.doc.meta.source;
  assert.deepEqual(source.kind === 'ae' ? source.notHeld : null, [{ id: idOf(l), pointer: '/doc' }]);
});

test('the second read is clean on what a slide, a reversal and a rate leave, and it is a row and never a failure', () => {
  const e = entry('motion-example-80');
  const untouched = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  assert.deepEqual(untouched.items.filter((i) => i.code === 'HUMAN_NOT_TYPED'), []);
  const source = untouched.doc.meta.source;
  assert.equal(source.kind === 'ae' ? source.notHeld : 'not ae', undefined);
});

test('P3-29: a style switched off is no style deleted: the exporter says which, off keeps it in the document with a row, and gone takes it out', () => {
  const off = entry('ui-card-80');
  const l = allLayers(off.export).find((x) => group(x, 'ADBE Layer Styles')?.children.some((c) => c.mn === 'innerShadow/enabled')) as ExportLayer;
  (group(l, 'ADBE Layer Styles').children.find((c) => c.mn === 'innerShadow/enabled') as PropertyGroup).enabled = false;
  const r = ingestExport(off.snapshot.doc, off.expected, off.export, off.gradients, on_(off));
  assert.deepEqual(r.changes.map((c) => c.kind), ['untyped']);
  assert.ok(r.items.some((i) => i.code === 'HUMAN_NOT_TYPED'));
  assert.equal(irLayer(r, idOf(l)).styles.length, 1, 'it stands in the document');
  const source = r.doc.meta.source;
  assert.equal(source.kind === 'ae' ? source.notHeld?.length : 0, 1, 'and a merge knows the document does not hold it');
  const gone = entry('ui-card-80');
  const m = allLayers(gone.export).find((x) => x.identity.token === l.identity.token) as ExportLayer;
  const styles = group(m, 'ADBE Layer Styles');
  styles.children = styles.children.filter((c) => c.mn !== 'innerShadow/enabled');
  const g = ingestExport(gone.snapshot.doc, gone.expected, gone.export, gone.gradients, on_(gone));
  assert.deepEqual(g.changes.map((c) => [c.kind, c.pointer]), [['item-removed', '/styles/innerShadow']]);
  assert.equal(irLayer(g, idOf(l)).styles.length, 0);
  assert.deepEqual(g.items.filter((i) => i.level === 'error'), []);
});

test('a merge reads what the second read found: next cannot write over a human\'s value the document does not hold', () => {
  const e = entry('motion-example-80');
  const l = allLayers(e.export).find((x) => {
    const p = group(x, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Position') as RawProperty;
    return p.keys === undefined;
  }) as ExportLayer;
  ((group(l, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Position') as RawProperty).value as number[])[2] = 120;
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  const source = r.doc.meta.source;
  assert.deepEqual(source.kind === 'ae' ? source.notHeld : null, [{ id: idOf(l), pointer: '/transform/position' }]);
  const next = structuredClone(e.snapshot.doc);
  const moved = next.comps.flatMap((c) => c.layers).find((x) => x.id === idOf(l)) as Layer;
  moved.transform.position = { k: [1, 2] };
  const m = merge(e.snapshot.doc, r.doc, next);
  const at = `${idOf(l)}/transform/position`;
  assert.equal(m.doc.merge?.changed[at]?.result, 'ae', 'AE keeps what the IR cannot say');
  const carried = m.doc.meta.source;
  assert.equal(carried.kind === 'ae' ? carried.ids?.layers[idOf(l)] : 0, l.identity.layerId, 'and the ids an op will address go with the document');
  assert.ok(m.items.some((i) => i.level === 'conflict' && i.at === at));
  assert.deepEqual(irLayer({ doc: m.doc } as ReadExportResult, idOf(l)).transform.position, irLayerOf(e, idOf(l)).transform.position);
});

test('a merge says the human\'s order, which the document holds and no op moves', () => {
  const e = entry('ui-card-80');
  const l = allLayers(e.export).find((x) => {
    const v = walkedGroup(x.props, 'ADBE Vectors Group');
    return (v?.children.length ?? 0) >= 2;
  }) as ExportLayer;
  const v = walkedGroup(l.props, 'ADBE Vectors Group') as PropertyGroup;
  [v.children[0], v.children[1]] = [v.children[1] as PropertyGroup, v.children[0] as PropertyGroup];
  const r = read(e);
  const m = merge(e.snapshot.doc, r.doc, null);
  assert.ok(Object.keys(m.doc.merge?.changed ?? {}).some((k) => k.startsWith(idOf(l)) && k.endsWith('/items')));
});

test('a repeated token: two layers of one comp on one stream each say so and compare no stops, where a copy elsewhere is told apart by its comp', () => {
  const e = entry('ui-card-80');
  const token = Object.keys(e.gradients)[0] as string;
  const list = e.gradients[token] as NonNullable<CorpusEntry['gradients'][string]>;
  const comp = e.export.comps.find((c) => c.layers.some((l) => l.identity.token === token)) as ExportComp;
  const stream = list[0] as NonNullable<CorpusEntry['gradients'][string]>[number];
  const other = structuredClone(stream);
  (other.stops as GradientStops).color[0] = { ...((other.stops as GradientStops).color[0] as GradientStops['color'][number]), rgb: [0.1, 0.2, 0.3] };
  stream.comp = comp.name;
  stream.layer = 5;
  other.comp = 'A scratch comp';
  other.layer = 9;
  list.unshift(other);
  assert.deepEqual(read(e).changes, [], 'the copy\'s preset is the copy\'s, in a comp nothing reaches');
  other.comp = comp.name;
  const r = read(e);
  assert.deepEqual(r.changes, []);
  assert.ok(r.items.some((i) => i.code === 'GRADIENT_TOKEN_REPEATED'));
  assert.ok(r.uncompared.some((u) => /token repeats/.test(u.reason)));
});

/** One paint of UI Card with its stream moved in the saved project, and the layer that holds it. */
function gradientCase(): { e: CorpusEntry; layer: ExportLayer; comp: ExportComp; token: string; stream: NonNullable<CorpusEntry['gradients'][string]>[number]; moved: GradientStops } {
  const e = entry('ui-card-80');
  const token = Object.keys(e.gradients)[0] as string;
  const comp = e.export.comps.find((c) => c.layers.some((l) => l.identity.token === token)) as ExportComp;
  const layer = comp.layers.find((l) => l.identity.token === token) as ExportLayer;
  const stream = (e.gradients[token] as NonNullable<CorpusEntry['gradients'][string]>)[0] as NonNullable<CorpusEntry['gradients'][string]>[number];
  const moved = structuredClone(stream.stops) as GradientStops;
  moved.color[0] = { ...(moved.color[0] as GradientStops['color'][number]), rgb: [0.1, 0.2, 0.3] };
  stream.stops = moved;
  stream.comp = comp.name;
  stream.name = layer.identity.name;
  stream.layer = 5;
  return { e, layer, comp, token, stream, moved };
}

test('P3-40, replay [6], identity [7]: a gradient edited on a layer that lost its token joins by comp and name, and the edit has its row', () => {
  const { e, layer, token, stream } = gradientCase();
  const id = token.slice(4);
  layer.identity.token = '';
  layer.identity.comment = 'a note of a client';
  e.gradients[''] = [stream];
  delete e.gradients[token];
  const r = read(e);
  assert.ok(r.changes.some((c) => c.id === id && c.pointer.endsWith('/stops')), JSON.stringify(r.changes.map((c) => c.pointer)));
  assert.deepEqual(r.uncompared.filter((u) => u.pointer.endsWith('/stops')), []);
});

test('P3-40: two layers of a comp that hold one token join by name, since AE numbers a copy\'s', () => {
  const { e, layer, comp, token, stream } = gradientCase();
  const copy = { ...structuredClone(stream), name: `${layer.identity.name} 2`, layer: 6, stops: structuredClone((entry('ui-card-80').gradients[token] as NonNullable<CorpusEntry['gradients'][string]>)[0]?.stops) as GradientStops };
  (e.gradients[token] as unknown[]).push(copy);
  assert.ok(comp.layers.includes(layer));
  const r = read(e);
  assert.ok(r.changes.some((c) => c.id === token.slice(4) && c.pointer.endsWith('/stops')), 'the stream of the layer with its name');
  assert.ok(!r.items.some((i) => i.code === 'GRADIENT_TOKEN_REPEATED'));
});

test('P3-40: a layer that lost its token and where no stream stands under its comp and name says so at warn, with the true reason', () => {
  const { e, layer, token, stream } = gradientCase();
  layer.identity.token = '';
  layer.identity.comment = 'a note of a client';
  stream.name = 'Renamed since';
  e.gradients[''] = [stream];
  delete e.gradients[token];
  const r = read(e);
  const row = r.items.find((i) => i.code === 'AE_UNCOMPARED');
  assert.equal(row?.level, 'warn');
  assert.match(row?.message ?? '', /lost its token and no stream of the saved project stands in comp/);
});

test('an untouched read of what no stream joins stays at info: nothing here says a paint held anything', () => {
  const e = entry('ui-card-80');
  e.gradients = {};
  const r = read(e);
  assert.equal(r.items.find((i) => i.code === 'AE_UNCOMPARED')?.level, 'info');
});

test('a reversal moves what a list of one holds too: one key, and a marker', () => {
  const e = entry('motion-example-80');
  const l = allLayers(e.export).find((x) => {
    const leaves = group(x, 'ADBE Transform Group').children as RawProperty[];
    return leaves.some((c) => c.keys?.length === 1) || leaves.every((c) => c.keys === undefined);
  }) as ExportLayer;
  const f = l.flags;
  const end = f.outPoint, begin = f.startTime;
  const on = (t: number): number => end - (t - begin);
  (group(l, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Rotate Z') as RawProperty).keys = [{ t: 1, v: 15, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.666 }], easeOut: [{ speed: 0, influence: 16.666 }] } }];
  delete (group(l, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Rotate Z') as RawProperty).value;
  l.props.children.unshift({ mn: 'ADBE Marker', type: 'Custom', value: [{ t: 0.5, comment: 'beat' }] });
  const before = readExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  const start = before.doc;
  const expected = structuredClone(e.expected);
  // the build of that document is what the reversal is read against
  const built = allLayers(expected).find((x) => x.identity.token === l.identity.token) as ExportLayer;
  (group(built, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Rotate Z') as RawProperty).keys = structuredClone((group(l, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Rotate Z') as RawProperty).keys) as Keyframe<unknown>[];
  delete (group(built, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Rotate Z') as RawProperty).value;
  built.props.children.unshift({ mn: 'ADBE Marker', type: 'Custom', value: [{ t: 0.5, comment: 'beat' }] });
  const rotate = group(l, 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Rotate Z') as RawProperty;
  (rotate.keys as Keyframe<unknown>[])[0]!.t = on(1);
  const markers = l.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty;
  (markers.value as { t: number }[])[0]!.t = on(0.5);
  [f.startTime, f.inPoint, f.outPoint] = [end, f.inPoint, end + (end - f.startTime) - (end - f.outPoint)];
  [f.inPoint, f.outPoint] = [Math.min(on(f.inPoint), f.inPoint), Math.max(on(f.inPoint), f.inPoint)];
  f.stretch = -100;
  const r = readExport(start, expected, e.export, e.gradients, on_(e));
  const held = irLayer(r, idOf(l));
  assert.deepEqual((held.transform.rotation as unknown as { keys: { t: number }[] }).keys.map((k) => k.t), [on(1) * 30]);
  assert.deepEqual(held.markers.filter((m) => m.comment === 'beat').map((m) => m.t), [on(0.5) * 30]);
});

test('a matte a human took away leaves its source off in AE, and the document says so, with no row of its own', () => {
  const e = entry('ui-card-80');
  const consumer = allLayers(e.export).find((x) => x.flags.matte !== null) as ExportLayer;
  const source = consumer.flags.matte?.source as string;
  consumer.flags.matte = null;
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  assert.deepEqual(r.changes.map((c) => c.pointer), ['/matte']);
  assert.equal(irLayer(r, source.slice(4)).ae.enabled, false);
  assert.deepEqual(r.items.filter((i) => i.code === 'HUMAN_NOT_TYPED'), [], 'the second read finds it held');
});

test('a matte a human moved below its consumer, which AE takes since 23.0, reads and lints clean, and a rename of what the IR left unnamed is said', () => {
  const e = entry('ui-card-80');
  const comp = e.export.comps.find((c) => c.layers.some((l) => l.flags.matte !== null)) as ExportComp;
  const consumer = comp.layers.find((l) => l.flags.matte !== null) as ExportLayer;
  const at = comp.layers.findIndex((l) => l.identity.token === consumer.flags.matte?.source);
  const source = comp.layers.splice(at, 1)[0] as ExportLayer;
  comp.layers.push(source);
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
  assert.deepEqual(r.items.filter((i) => i.level === 'error'), []);
  assert.ok(r.changes.some((c) => c.kind === 'stack'));
  const two = entry('final-stretch-03');
  const l = allLayers(two.export).find((x) => group(x, 'ADBE Effect Parade')?.children.some((c) => c.mn === 'ADBE Drop Shadow')) as ExportLayer;
  (group(l, 'ADBE Effect Parade').children[0] as PropertyGroup).name = 'My shadow';
  const renamed = read(two);
  assert.deepEqual(renamed.changes.map((c) => c.pointer), ['/effects/0/name']);
  assert.equal(irLayer(renamed, idOf(l)).effects[0]?.kind === 'dropShadow' ? (irLayer(renamed, idOf(l)).effects[0] as { name?: string }).name : '', 'My shadow');
  const three = entry('ui-card-80');
  const text = allLayers(three.export).find((x) => walkedGroup(x.props, 'ADBE Text Selector') !== undefined) as ExportLayer;
  (walkedGroup(text.props, 'ADBE Text Selector') as PropertyGroup).name = 'Mine';
  const selector = ingestExport(three.snapshot.doc, three.expected, three.export, three.gradients, on_(three));
  assert.deepEqual(selector.changes.map((c) => c.kind), ['untyped'], 'a selector has no name in the IR');
  assert.deepEqual(selector.items.filter((i) => i.level === 'error'), []);
});
