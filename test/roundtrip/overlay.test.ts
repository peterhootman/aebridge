// readExport on what a run through AE cannot be asked for here: edits made to a real export by hand, one at a time, against its own snapshot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import type { ExportComp, ExportDoc, ExportLayer, ExportMarker, GradientStops, Keyframe, Layer, Mask, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { lint, validate } from '../../src/ir/index.ts';
import { ingestExport, merge, ownMarker, readExport, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { aeLayerId } from '../../src/ir/ids.ts';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';
import { builtFrom, keyedHumanOf, recordsOf, typedHuman, typedPart } from './mutate.ts';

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
  const keyed = read(e);
  assert.ok(keyed.items.some((i) => i.code === 'GRADIENT_ANIM_REJECTED' && i.level === 'loss'));
  assert.deepEqual(keyed.changes, [], 'keyed, its first key\'s stops as built: nothing moved');
  // keyed, and the first key's stops moved: the loss row and the stops, a colour stop or an alpha stop alike
  const alpha = (stops.alpha[0] as { a: number }).a;
  for (const [what, move] of [
    ['a colour stop', () => void ((stops.color[0] as { rgb: number[] }).rgb[0] = 0.123)],
    ['an alpha stop', () => void ((stops.alpha[0] as { a: number }).a = alpha > 0.5 ? alpha - 0.25 : alpha + 0.25)],
  ] as const) {
    move();
    const r = read(e);
    assert.deepEqual(r.changes.map((c) => c.kind), ['stops'], what);
    assert.ok(r.items.some((i) => i.code === 'GRADIENT_ANIM_REJECTED' && i.level === 'loss'), what);
    const change = r.changes[0] as ReadExportResult['changes'][number];
    const paint = change.pointer.split('/').slice(1, -1).reduce<unknown>((o, seg) => (o as Record<string, unknown>)[seg], irLayer(r, change.id)) as { stops: GradientStops };
    assert.deepEqual(paint.stops, stops, `${what}: the document holds the stream's stops`);
    (stops.color[0] as { rgb: number[] }).rgb[0] = was;
    (stops.alpha[0] as { a: number }).a = alpha;
  }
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
  // a prefix of the pipeline's opens the comment, in its own case: one a human quotes, or types after a space, is the human's
  for (const p of ['aeb conflict:', 'needs-human:', 'AEB FAILED AT', 'spring k=']) {
    assert.equal(ownMarker(`${p}x`), true, p);
    assert.equal(ownMarker(`x ${p}`), false, `x ${p}`);
    assert.equal(ownMarker(` ${p}x`), false, ` ${p}`);
  }
  assert.equal(ownMarker('aeb '), false);
  assert.equal(ownMarker(' aeb'), false);
  assert.equal(ownMarker('AEB conflict: x'), false, 'case kept');
  assert.equal(ownMarker('Needs-human: x'), false, 'case kept');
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

test('a layer that stays uncompared keeps its place among the ancestor\'s layers, whatever else the human did to its comp: a run that failed it, no run read, or no record of it, beside a human\'s layer added at the top or a layer deleted above it (P3-34)', () => {
  let cases = 0;
  for (const [name, compIndex] of [['motion-example-80', 0], ['live-kitchen', 0]] as const) {
    const base = entry(name);
    const untouched = recordsOf(base.export); // taken before any edit: a record of a layer a human deleted stays on record (run.json is the run's)
    const ec = base.expected.comps[compIndex] as ExportComp;
    const ancestor = base.snapshot.doc.comps.find((c) => c.id === ec.id) as NonNullable<ReturnType<typeof base.snapshot.doc.comps.find>>;
    const leaning = (comp: ExportComp, t: string): boolean => comp.layers.some((l) => l.flags.parent === t || l.flags.matte?.source === t || JSON.stringify(l.props).includes(`"${t}"`));
    for (let i = 0; i < ec.layers.length; i++) {
      const token = (ec.layers[i] as ExportLayer).identity.token;
      const id = token.slice(4);
      const above = ec.layers.slice(0, i).map((l) => l.identity.token).filter((t) => !leaning(base.export.comps[compIndex] as ExportComp, t)).at(-1);
      for (const reason of ['failed', 'no run read', 'no record of it'] as const) {
        for (const beside of ['alone', 'a human layer at the top', 'a layer above it deleted'] as const) {
          if (beside === 'a layer above it deleted' && above === undefined) continue;
          const e = { ...base, export: structuredClone(base.export) };
          const comp = e.export.comps[compIndex] as ExportComp;
          comp.layers = comp.layers.filter((l) => l.identity.token !== token);
          if (beside === 'a human layer at the top') {
            const human = structuredClone(comp.layers[0] as ExportLayer);
            human.identity = { token: '', layerId: 900001, name: 'A human layer', comment: '' };
            human.props.children = human.props.children.filter((c) => c.mn !== 'ADBE Marker');
            comp.layers.unshift(human);
          }
          if (beside === 'a layer above it deleted') comp.layers = comp.layers.filter((l) => l.identity.token !== above);
          const rec = structuredClone(untouched);
          if (reason === 'no record of it') delete rec.layers[id];
          const r = readExport(e.snapshot.doc, e.expected, e.export, e.gradients, { records: reason === 'no run read' ? null : rec, ...(reason === 'failed' ? { failed: new Set([token]) } : {}) });
          const what = `${name} ${id} (${i}), ${reason}, ${beside}`;
          const held = r.doc.comps.find((c) => c.id === ec.id) as typeof ancestor;
          const shared = (list: readonly Layer[], other: readonly Layer[]): string[] => list.map((l) => l.id).filter((x) => other.some((o) => o.id === x));
          assert.deepEqual(shared(held.layers, ancestor.layers), shared(ancestor.layers, held.layers), `${what}: the order of what both hold`);
          assert.ok(held.layers.some((l) => l.id === id), `${what}: the document keeps it`);
          assert.ok(r.uncompared.some((u) => u.id === id && u.pointer === ''), `${what}: uncompared`);
          assert.ok(!Object.keys(merge(e.snapshot.doc, r.doc, null).doc.merge?.changed ?? {}).includes(`${ec.id}/layers`), `${what}: the merge reads no restack`);
          cases++;
        }
      }
    }
  }
  assert.ok(cases > 300, `${cases} cases`);
});

test('P3-29, 10.11: every touch of a derived mask list leaves no mask of it derived, a reorder of two included, and the ingest lints clean; a rename and a switch-off keep it, as the product reads them', () => {
  const ID = 'fig:6:32'; // live-ui-card: a mask derived from the fill geometry
  const parade = (l: ExportLayer): PropertyGroup => group(l, 'ADBE Mask Parade');
  const atoms = (l: ExportLayer): PropertyGroup[] => parade(l).children.filter((c) => c.mn === 'ADBE Mask Atom') as PropertyGroup[];
  const leafOf = (atom: PropertyGroup, mn: string): RawProperty => atom.children.find((c) => c.mn === mn) as RawProperty;
  const setup = (two: boolean): { e: CorpusEntry; live: ExportLayer } => {
    const e = entry('live-ui-card');
    if (two) {
      // a second derived subpath, a hole: SUBTRACT and smaller, in the ancestor, the expected export and the export alike
      const anc = e.snapshot.doc.comps.flatMap((c) => c.layers).find((l) => l.id === ID) as Layer;
      const m2 = structuredClone(anc.masks[0] as Mask) as Mask & { path: { k?: { v: number[][] }; v?: number[][] } };
      m2.id = `${m2.id}-2`;
      m2.name = 'Mask 2';
      m2.mode = 'SUBTRACT';
      const p = (m2.path.k ?? m2.path) as { v?: number[][] };
      if (p.v) p.v = p.v.map((v) => [(v[0] as number) * 0.5, (v[1] as number) * 0.5]);
      anc.masks.push(m2);
      for (const doc of [e.expected, e.export]) {
        const l = allLayers(doc).find((x) => x.identity.token === `aeb:${ID}`) as ExportLayer;
        const a2 = structuredClone(atoms(l)[0] as PropertyGroup);
        a2.name = 'Mask 2';
        a2.attrs = { ...a2.attrs, maskMode: 'SUBTRACT' };
        const shape = leafOf(a2, 'ADBE Mask Shape');
        const v = (shape.value ?? shape.keys?.[0]?.v) as { v?: number[][] } | undefined;
        if (v?.v) v.v = v.v.map((x) => [(x[0] as number) * 0.5, (x[1] as number) * 0.5]);
        parade(l).children.push(a2);
      }
    }
    return { e, live: allLayers(e.export).find((x) => x.identity.token === `aeb:${ID}`) as ExportLayer };
  };
  const derived = (r: ReadExportResult): boolean[] => irLayer(r, ID).masks.map((m) => m.derivedFrom !== undefined);
  const clean = (r: ReadExportResult, what: string): void => {
    assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT').map((i) => `${i.code} ${i.message}`), [], what);
    assert.deepEqual(validate(r.doc, 'ae'), [], what);
  };
  {
    const { e } = setup(true);
    const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
    assert.deepEqual(r.changes, [], 'the control: two derived masks, untouched');
    assert.deepEqual(derived(r), [true, true]);
  }
  const touches: [string, boolean, (l: ExportLayer) => void][] = [
    ['mode', false, (l) => void ((atoms(l)[0] as PropertyGroup).attrs = { ...(atoms(l)[0] as PropertyGroup).attrs, maskMode: 'SUBTRACT' })],
    ['inverted', false, (l) => void ((atoms(l)[0] as PropertyGroup).attrs = { ...(atoms(l)[0] as PropertyGroup).attrs, inverted: true })],
    ['locked', false, (l) => void ((atoms(l)[0] as PropertyGroup).attrs = { ...(atoms(l)[0] as PropertyGroup).attrs, locked: true })],
    ['opacity', false, (l) => void (leafOf(atoms(l)[0] as PropertyGroup, 'ADBE Mask Opacity').value = 50)],
    ['feather', false, (l) => void (leafOf(atoms(l)[0] as PropertyGroup, 'ADBE Mask Feather').value = [4, 4])],
    ['expansion', false, (l) => void (leafOf(atoms(l)[0] as PropertyGroup, 'ADBE Mask Offset').value = 3)],
    ['path', false, (l) => {
      const shape = leafOf(atoms(l)[0] as PropertyGroup, 'ADBE Mask Shape');
      const v = (shape.value ?? shape.keys?.[0]?.v) as { v: number[][] };
      (v.v[0] as number[])[0] = ((v.v[0] as number[])[0] as number) + 5;
    }],
    ['the second removed', true, (l) => void parade(l).children.splice(parade(l).children.indexOf(atoms(l)[1] as PropertyGroup), 1)],
    ['two swapped', true, (l) => {
      const g = parade(l);
      const [a, b] = atoms(l) as [PropertyGroup, PropertyGroup];
      const i = g.children.indexOf(a), j = g.children.indexOf(b);
      g.children[i] = b;
      g.children[j] = a;
    }],
  ];
  for (const [what, two, touch] of touches) {
    const { e, live } = setup(two);
    touch(live);
    const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
    assert.ok(r.changes.length > 0, `${what}: a row`);
    assert.ok(derived(r).every((d) => !d), `${what}: ${JSON.stringify(derived(r))}`);
    clean(r, what);
  }
  for (const [what, touch] of [['renamed', (l: ExportLayer) => void ((atoms(l)[0] as PropertyGroup).name = 'Renamed')], ['switched off', (l: ExportLayer) => void ((atoms(l)[0] as PropertyGroup).enabled = false)]] as const) {
    const { e, live } = setup(false);
    touch(live);
    const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
    assert.ok(r.changes.length > 0, `${what}: a row`);
    assert.deepEqual(derived(r), [true], `${what}: the list still lints as derived, which the product keeps (a judgment for Peter, triage C alsoFound 5)`);
    clean(r, what);
  }
});

test('P3-29: every reference followRefs owns, a crop\'s matte layer, a helper\'s primary and a Set Matte\'s source, goes with the layer it names and stands while that layer does', () => {
  const leaning = (comp: ExportComp, t: string): boolean => comp.layers.some((l) => l.flags.parent === t || l.flags.matte?.source === t || JSON.stringify(l.props).includes(`"${t}"`));
  /** A layer of another comp that nothing names, and no precomp: what a human may delete beside the edit, which says nothing of the reference. */
  const unrelated = (e: CorpusEntry, notComp: string): string => {
    for (const c of e.export.comps) {
      if (c.id === notComp) continue;
      const l = c.layers.find((x) => x.source?.kind !== 'precomp' && !leaning(c, x.identity.token));
      if (l !== undefined) return l.identity.token;
    }
    throw new Error('no layer to delete');
  };
  const refs: { name: string; entry: string; setup: (e: CorpusEntry) => { holder: string; target: string }; named: (r: ReadExportResult, holder: string) => string | undefined }[] = [
    {
      name: 'a crop by matte',
      entry: 'live-ui-card',
      setup: (e) => {
        // no corpus layer holds a crop by matte, so the ancestor is given one: the Avatar photo by its mask, which an untouched read keeps
        const avatar = e.snapshot.doc.comps.find((c) => c.name === 'Avatar') as NonNullable<ReturnType<typeof e.snapshot.doc.comps.find>>;
        const photo = avatar.layers.find((l) => l.kind === 'footage') as Extract<Layer, { kind: 'footage' }>;
        const mask = avatar.layers.find((l) => l.id !== photo.id) as Layer;
        photo.crop = { ...(photo.crop ?? {}), by: 'matte', matteLayer: mask.id } as NonNullable<typeof photo.crop>;
        return { holder: photo.id, target: mask.id };
      },
      named: (r, holder) => (irLayer(r, holder) as Extract<Layer, { kind: 'footage' }>).crop?.matteLayer,
    },
    {
      name: 'a helper',
      entry: 'ui-card-80',
      setup: (e) => {
        const helper = e.snapshot.doc.comps.flatMap((c) => c.layers).find((x) => x.helperOf !== undefined) as Layer;
        return { holder: helper.id, target: helper.helperOf as string };
      },
      named: (r, holder) => irLayer(r, holder).helperOf,
    },
    {
      name: 'a Set Matte',
      entry: 'live-kitchen',
      setup: () => ({ holder: 'fig:90:16', target: 'fig:90:15' }),
      named: (r, holder) => (irLayer(r, holder).effects.find((fx) => fx.kind === 'setMatte') as { source?: string } | undefined)?.source,
    },
  ];
  for (const ref of refs) {
    const fresh = (): { e: CorpusEntry; holder: string; target: string } => {
      const e = entry(ref.entry);
      return { e, ...ref.setup(e) };
    };
    const ingest = (e: CorpusEntry): ReadExportResult => ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, { ...on_(e), ...(e.solved !== undefined ? { solved: e.solved } : {}) });
    const clean = (r: ReadExportResult, what: string): void => {
      assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT').map((i) => `${i.code} ${i.message}`), [], what);
      assert.deepEqual(lint(r.doc, 'ae', { stage: 'ae' }).filter((i) => i.code === 'IR_DANGLING_REF' || i.level === 'error').map((i) => `${i.code} ${i.at}`), [], what);
    };
    {
      const { e, holder, target } = fresh();
      const r = ingest(e);
      assert.deepEqual(r.changes, [], `${ref.name}: untouched`);
      assert.equal(ref.named(r, holder), target, `${ref.name}: untouched, it stands`);
      clean(r, `${ref.name} untouched`);
    }
    {
      const { e, holder, target } = fresh();
      const other = unrelated(e, (e.export.comps.find((c) => c.layers.some((l) => l.identity.token === `aeb:${target}`)) as ExportComp).id);
      for (const c of e.export.comps) c.layers = c.layers.filter((l) => l.identity.token !== other);
      const r = ingest(e);
      assert.ok(r.deleted.includes(other.slice(4)), `${ref.name}: the other layer is deleted`);
      assert.equal(ref.named(r, holder), target, `${ref.name}: a layer of another comp gone, it stands`);
      clean(r, `${ref.name} beside another deletion`);
    }
    {
      // records come from the untouched export (on_), so the deletion is one: a record taken after the edit would say the layer was never built
      const { e, holder, target } = fresh();
      for (const c of e.export.comps) {
        c.layers = c.layers.filter((l) => l.identity.token !== `aeb:${target}`);
        for (const l of c.layers) {
          if (l.flags.parent === `aeb:${target}`) l.flags.parent = null;
          if (l.flags.matte?.source === `aeb:${target}`) l.flags.matte = null;
        }
      }
      const r = ingest(e);
      assert.ok(r.deleted.includes(target), `${ref.name}: the layer it names is deleted`);
      assert.equal(ref.named(r, holder), undefined, `${ref.name}: the document names no layer that is gone`);
      if (ref.name === 'a Set Matte') assert.ok(r.items.some((i) => i.code === 'HUMAN_NOT_TYPED' && i.at === holder && /Set Matte read is gone/.test(i.message)), 'and the effect it was has its row');
      clean(r, `${ref.name} gone`);
    }
  }
});

test('P3-34: comps a human deleted together, nested or not, each read deleted, in any order of the build\'s list, and one a layer still in the document shows stays', () => {
  const NAMES = ['Actions', 'Button Message']; // live-ui-card: UI Card shows Actions, and Actions shows Button Message
  const cut = (e: CorpusEntry, gone: string[], failedHolders = false): Set<string> => {
    const items = e.export.comps.filter((c) => gone.includes(c.id)).map((c) => c.itemId);
    const holders = new Set(e.export.comps.flatMap((c) => c.layers).filter((l) => gone.includes(l.source?.comp as string)).map((l) => l.identity.token));
    e.export.comps = e.export.comps.filter((c) => !gone.includes(c.id));
    if (e.export.projectComps !== undefined) e.export.projectComps = e.export.projectComps.filter((x) => !items.includes(x.itemId));
    for (const c of e.export.comps) c.layers = c.layers.filter((l) => !holders.has(l.identity.token));
    return failedHolders ? holders : new Set();
  };
  for (const reversed of [false, true]) {
    const e = entry('live-ui-card'); // records from the untouched export, taken before the edit
    const gone = e.export.comps.filter((c) => NAMES.includes(c.name)).map((c) => c.id);
    assert.equal(gone.length, 2);
    if (reversed) e.expected = { ...e.expected, comps: [...e.expected.comps].reverse() };
    const layersOf = e.snapshot.doc.comps.filter((c) => gone.includes(c.id)).flatMap((c) => c.layers.map((l) => l.id));
    cut(e, gone);
    const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
    const what = reversed ? 'the build\'s list reversed' : 'the build\'s list';
    assert.deepEqual(r.items.filter((i) => i.code === 'HUMAN_COMP_DELETED').map((i) => i.at).sort(), [...gone].sort(), what);
    assert.deepEqual(r.doc.comps.filter((c) => gone.includes(c.id)).map((c) => c.id), [], what);
    for (const id of layersOf) assert.ok(r.deleted.includes(id), `${what}: ${id} is deleted with its comp`);
    const changed = Object.keys(merge(e.snapshot.doc, r.doc, null).doc.merge?.changed ?? {});
    for (const id of gone) assert.ok(changed.some((k) => k.startsWith(id)), `${what}: the merge has ${id}`);
    assert.deepEqual(validate(r.doc, 'ae'), [], what);
  }
  // the kept side: Button Message alone gone, and the Actions layer that shows it gone from the export too, but as a layer the run failed to build, so it stays and shows it
  const e = entry('live-ui-card');
  const message = (e.export.comps.find((c) => c.name === 'Button Message') as ExportComp).id;
  const failed = cut(e, [message], true);
  assert.equal(failed.size, 1);
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, { ...on_(e), failed });
  assert.deepEqual(r.items.filter((i) => i.code === 'HUMAN_COMP_DELETED').map((i) => i.at), []);
  assert.ok(r.doc.comps.some((c) => c.id === message), 'a layer still in the document shows it');
  assert.ok(r.uncompared.some((u) => u.id === message && u.pointer === ''));
  assert.deepEqual(validate(r.doc, 'ae'), []);
});

test('P3-16, P3-25: a human\'s keyed shape run backwards holds its key speeds per comp second, as a built track does, and its typed part builds back as AE holds it', () => {
  let held = 0;
  for (const which of ['final-expr-03', 'live-kitchen', 'motion-example-80', 'ui-card-80']) {
    const base = entry(which);
    const speeds = (l: ExportLayer): boolean => JSON.stringify(l.props).includes('"speed":') && /"speed":-?[1-9]/.test(JSON.stringify(l.props));
    const from = allLayers(base.export).find((l) => l.source?.kind === 'shape' && l.flags.stretch === 100 && speeds(l));
    if (from === undefined) continue;
    for (const reversed of [false, true]) {
      const e = entry(which);
      const what: string = `${which} ${from.identity.name}${reversed ? ', reversed' : ''}`;
      const human = keyedHumanOf(allLayers(e.export).find((l) => l.identity.token === from.identity.token) as ExportLayer, 1, `A keyed human shape${reversed ? ', reversed' : ''}`, reversed);
      (e.export.comps[0] as ExportComp).layers.unshift(human);
      const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
      assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT'), [], what);
      assert.equal(typedHuman(human, human.identity.name)(builtFrom(typedPart(r.doc)), r), null, what);
      held++;
    }
  }
  assert.ok(held >= 4, `${held} held`);
});

test('a comp built at a broadcast rate reads back as float32, and a 1.5-tick nudge on it is still a human\'s, on every time a rate rules (D-rate-tick-float32)', () => {
  const TICK = 1 / 23976;
  const markerOf = (l: ExportLayer): RawProperty => l.props.children.find((x) => x.mn === 'ADBE Marker') as RawProperty;
  // the section 7 example at r: the build wrote r, AE reads it back as float32 (29.9700012207031, REPORT.md line 98), and a human marker stands on Hero at 0.5 s on every side
  const rated = (r: number): CorpusEntry => {
    const e = entry('motion-example-80');
    for (const c of e.expected.comps) c.settings.fps = r;
    for (const c of e.export.comps) c.settings.fps = Math.fround(r);
    for (const c of e.snapshot.doc.comps) c.fps = r;
    (e.snapshot.doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:12:50') as Layer).markers.push({ t: 0.5 * r, comment: 'a human marker' });
    for (const doc of [e.expected, e.export]) (markerOf((doc.comps[0] as ExportComp).layers.find((l) => l.identity.token === 'aeb:fig:12:50') as ExportLayer).value as ExportMarker[]).push({ t: 0.5, comment: 'a human marker' });
    return e;
  };
  const hero = (e: CorpusEntry): ExportLayer => (e.export.comps[0] as ExportComp).layers.find((l) => l.identity.token === 'aeb:fig:12:50') as ExportLayer;
  const nudge = 1.5 * TICK;
  const scaleKey = (e: CorpusEntry): Keyframe<unknown> => ((group(hero(e), 'ADBE Transform Group').children.find((c) => c.mn === 'ADBE Scale') as RawProperty).keys as Keyframe<unknown>[])[1] as Keyframe<unknown>;
  const humanMarker = (e: CorpusEntry): ExportMarker => (markerOf(hero(e)).value as ExportMarker[]).find((m) => m.comment === 'a human marker') as ExportMarker;
  const home = (e: CorpusEntry): ExportComp => e.export.comps[0] as ExportComp;
  const moves: [string, (e: CorpusEntry) => void][] = [
    ['fig:12:50/transform/scale', (e) => { scaleKey(e).t += nudge; }],
    ['fig:12:50/inPoint', (e) => { hero(e).flags.inPoint += nudge; }],
    ['fig:12:50/outPoint', (e) => { hero(e).flags.outPoint -= nudge; }],
    ['fig:12:50/markers', (e) => { humanMarker(e).t += nudge; }],
    ['fig:12:1/workArea', (e) => { const area = home(e).settings.workArea; home(e).settings.workArea = [area[0] + nudge, area[1]]; }],
    ['fig:12:1/durationFrames', (e) => { home(e).settings.duration -= nudge; }],
    ['fig:12:1/markers', (e) => { (home(e).markers.find((m) => m.comment === 'intro') as ExportMarker).t += nudge; }],
  ];
  for (const r of [29.97, 23.976, 59.94]) {
    assert.deepEqual(pointers(read(rated(r))), [], `untouched at ${r}`);
    for (const [want, move] of moves) {
      const e = rated(r);
      move(e);
      assert.deepEqual(pointers(read(e)), [want], `${want} moved 1.5 ticks at ${r}`);
    }
  }
});

test('P3-37: a new rate snaps a comp\'s duration and work area up to whole frames, and that is no human\'s: the rate is the one row, and the document holds the frames AE does (D-whole-frames-round)', () => {
  // AE's own snap (p54), spelled here: up to the whole frame, with a double's noise
  const up = (seconds: number, fps: number): number => Math.ceil(seconds * fps - 1e-6);
  // the kitchen's home comp: 2 s, work area 0.1 s to 1.9 s at 30. At 24 its work area is 2.4 and 43.2 frames, and at 24.1 its duration is 48.2 too: fractions under a half, which go up
  for (const [fps, durationFrames, workArea] of [[24, 48, [3, 47]], [24.1, 49, [3, 47]]] as const) {
    const e = entry('live-kitchen');
    const s = (e.export.comps.find((c) => c.id === 'fig:90:1') as ExportComp).settings;
    const [start, end] = s.workArea as [number, number];
    const d = s.duration;
    s.fps = fps;
    s.duration = up(d, fps) / fps;
    const first = up(start, fps);
    s.workArea = [first / fps, (first + up(end - start, fps)) / fps];
    const r = read(e);
    assert.deepEqual(pointers(r), ['fig:90:1/fps'], `at ${fps}`);
    const comp = r.doc.comps.find((c) => c.id === 'fig:90:1');
    assert.equal(comp?.durationFrames, durationFrames, `duration at ${fps}`);
    assert.deepEqual(comp?.workArea, workArea, `work area at ${fps}`);
    const second = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, on_(e));
    assert.deepEqual(second.changes.map((c) => `${c.id}${c.pointer}`), ['fig:90:1/fps'], `the second read at ${fps}`);
    assert.deepEqual(second.doc.meta.source.kind === 'ae' ? second.doc.meta.source.notHeld ?? [] : null, [], `nothing the document cannot hold at ${fps}`);
  }
});
