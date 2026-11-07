// What a single move cannot say, on real exports: two edits at once, who is who with no id on record, a reference by AE's own id, the second read's plumbing on a document that does not
// hold what AE holds, the product defects the kitchen fixture found on real AE, and the rule that every script of ours reaches After Effects through guarded.ts. Every expected value is a literal,
// read off what a human did here, never off the code under test (P3-43).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { kitchenDoc } from '../fixtures/ir/build-kitchen.ts';
import type { ExportComp, ExportDoc, ExportLayer, ExportMarker, IdMap, Layer, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { ingestExport, secondRead, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';
import { editScript, RESULT_ON_FAKE } from './edit-script.ts';
import { kitchenEdit } from './edit-kitchen.ts';
import { recordsOf } from './mutate.ts';

const load = (name: string): CorpusEntry & { records: IdMap } => {
  const e = readEntry(path.join(CORPUS_DIR, `${name}.json.gz`));
  return { ...e, records: e.records ?? recordsOf(e.export) };
};
const go = (e: Omit<CorpusEntry, 'records'> & { records: IdMap | null }, extra: { records?: IdMap | null } = {}): ReadExportResult => ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, { records: e.records, ...(e.solved !== undefined ? { solved: e.solved } : {}), ...extra });
const layers = (d: ExportDoc): ExportLayer[] => d.comps.flatMap((c) => c.layers);
const byToken = (d: ExportDoc, token: string): ExportLayer => layers(d).find((l) => l.identity.token === token) as ExportLayer;
const child = (g: PropertyGroup, mn: string): PropertyGroup & RawProperty => g.children.find((c) => c.mn === mn) as PropertyGroup & RawProperty;
const inDoc = (r: ReadExportResult, id: string): Layer => r.doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const said = (r: ReadExportResult): string[] => r.changes.map((c) => `${c.kind} ${c.id} ${c.pointer}`);
const notHeld = (r: ReadExportResult): { id: string; pointer: string }[] | undefined => (r.doc.meta.source.kind === 'ae' ? r.doc.meta.source.notHeld : undefined);
const textOf = (l: ExportLayer): RawProperty => child(child(l.props, 'ADBE Text Properties'), 'ADBE Text Document');

// ---------------------------------------------------------------------------- the product defects the kitchen found on real AE, each a false row on an untouched bundle before

test('kitchen: the anchor of a box the run placed by its readback reads what the run wrote, and a human\'s justification moves no anchor', () => {
  const e = load('live-kitchen');
  assert.deepEqual(said(go(e)), [], 'untouched');
  const centre = textOf(byToken(e.export, 'aeb:fig:90:21'));
  (centre.value as { justification: number }).justification = 1;
  const r = go(e);
  assert.deepEqual(said(r), ['leaf fig:90:21 /doc']);
  assert.deepEqual(r.uncompared, []);
  const { solved: _solved, ...none } = e;
  assert.ok(go({ ...none }).uncompared.some((u) => u.id === 'fig:90:21' && u.pointer === '/transform/anchor'), 'with no run read, nothing says what it should read, and that is said');
});

test('kitchen: a human\'s justification on any box text, pinned at the top or placed by the run\'s readback, reads the document and no anchor, at the first read and the second, and the document builds the anchor where AE holds it; a human who moves the anchor too reads it', () => {
  const anchorOf = (l: ExportLayer): number[] | undefined => child(child(l.props, 'ADBE Transform Group'), 'ADBE Anchor Point').value as number[] | undefined;
  // Box top and Box fit pin a first baseline at the top, and Box centre is placed by what the run read (live-kitchen, real AE)
  let reads = 0;
  for (const id of ['fig:90:20', 'fig:90:21', 'fig:90:22']) {
    const was = (textOf(byToken(load('live-kitchen').export, `aeb:${id}`)).value as { justification: number }).justification;
    for (const j of [0, 1, 2, 3, 4, 5, 6]) {
      if (j === was) continue;
      const e = load('live-kitchen');
      const live = byToken(e.export, `aeb:${id}`);
      (textOf(live).value as { justification: number }).justification = j;
      const r = go(e);
      const what = `${id} justification ${was} to ${j}`;
      assert.deepEqual(said(r), [`leaf ${id} /doc`], what);
      assert.deepEqual(notHeld(r) ?? [], [], what);
      assert.deepEqual(r.items.filter((i) => i.code === 'HUMAN_NOT_TYPED').map((i) => i.at), [], what);
      assert.deepEqual(r.uncompared, [], what);
      assert.equal(((inDoc(r, id) as Extract<Layer, { kind: 'text' }>).doc as { k: { justification: number } }).k.justification, j, what);
      assert.deepEqual(inDoc(r, id).transform.anchor, { k: (anchorOf(live) as number[]).slice(0, 2) }, `${what}: the document holds the anchor AE holds`);
      const moved = load('live-kitchen');
      const both = byToken(moved.export, `aeb:${id}`);
      (textOf(both).value as { justification: number }).justification = j;
      const leaf = child(child(both.props, 'ADBE Transform Group'), 'ADBE Anchor Point');
      leaf.value = [((leaf.value as number[])[0] as number) + 12, (leaf.value as number[])[1], 0];
      const m = go(moved);
      assert.ok(said(m).some((c) => c.endsWith(' /transform/anchor')), `${what}, the anchor moved too: ${said(m).join(', ')}`);
      reads++;
    }
  }
  assert.equal(reads, 18);
});

test('kitchen: a reversed layer lists its markers last first and 0.01 frame early, and that is no change', () => {
  const e = load('live-kitchen');
  const marks = (child(byToken(e.export, 'aeb:fig:90:27').props, 'ADBE Marker').value as { t: number; comment: string }[]).map((m) => m.comment);
  assert.deepEqual(marks, ['a second note on it', 'a note on a reversed layer', 'aeb'], 'what AE holds');
  assert.deepEqual(said(go(e)).filter((c) => c.includes('/markers')), []);
});

test('kitchen: a static time remap is the one key a build parks, and that key moved anywhere else is a human\'s keys', () => {
  const e = load('live-kitchen');
  const remap = child(byToken(e.export, 'aeb:fig:90:34').props, 'ADBE Time Remapping');
  assert.equal(remap.keys?.length, 1, 'what AE holds');
  assert.deepEqual(said(go(e)), []);
  (remap.keys?.[0] as { t: number }).t = 0.5;
  assert.deepEqual(said(go(e)), ['keys fig:90:34 /timeRemap']);
});

test('kitchen: a Set Matte whose layer a human deleted points at its own layer on real AE, which the document holds with its row, and no refusal', () => {
  const e = load('edited/live-kitchen');
  const r = go(e);
  assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT'), []);
  assert.ok(r.deleted.includes('fig:90:15'));
  assert.deepEqual(inDoc(r, 'fig:90:16').effects.map((fx) => [fx.kind, (fx as { source?: string }).source]), [['setMatte', 'fig:90:16']]);
  assert.ok(said(r).includes('leaf fig:90:16 /effects/0/source'));
});

test('kitchen: a layer reversed at -200 that a human set to 200 on real AE reads its stretch, and its markers, untouched, read no change (sabotage o-mapped-abs)', () => {
  const e = load('edited/live-kitchen');
  const live = byToken(e.export, 'aeb:fig:90:27');
  assert.equal(live.flags.stretch, 200, 'what AE holds after the edit');
  assert.deepEqual((child(live.props, 'ADBE Marker').value as { comment: string }[]).map((m) => m.comment), ['a second note on it', 'a note on a reversed layer', 'aeb'], 'listed forward now');
  const r = go(e);
  assert.ok(said(r).includes('flag fig:90:27 /stretch'));
  assert.deepEqual(said(r).filter((c) => c.startsWith('leaf fig:90:27 /markers')), []);
  // where AE shows them now, 3.333 s and 2.667 s at 30 fps, in the ancestor's own order, as a list nobody touched keeps it
  assert.deepEqual(inDoc(r, 'fig:90:27').markers, [{ t: 100, comment: 'a note on a reversed layer', duration: 6 }, { t: 80, comment: 'a second note on it', label: 5 }]);
});

test('stops a human changed leave no .ffx of the old ones in the document: a preset names the stops it was made of (sabotage o-preset-stale)', () => {
  const e = load('live-kitchen');
  const paints = e.snapshot.doc.comps.flatMap((c) => c.layers).find((l) => l.id === 'fig:90:12') as Layer & { contents: { items?: { kind: string; preset?: string }[] }[] };
  const fill = paints.contents.flatMap((g) => g.items ?? []).find((it) => it.kind === 'gradientFill') as { preset?: string };
  fill.preset = 'a preset made of the old stops';
  const stream = (e.gradients['aeb:fig:90:12'] as { stops: { color: { rgb: number[] }[] } | null }[])[0];
  (stream?.stops?.color[1] as { rgb: number[] }).rgb = [1, 1, 1];
  const r = go(e);
  assert.ok(said(r).some((c) => c.startsWith('stops fig:90:12 ')), said(r).join(', '));
  const now = (inDoc(r, 'fig:90:12') as unknown as { contents: { items?: { kind: string; preset?: string; stops: { color: { rgb: number[] }[] } }[] }[] }).contents.flatMap((g) => g.items ?? []).find((it) => it.kind === 'gradientFill');
  assert.deepEqual(now?.stops.color[1]?.rgb, [1, 1, 1]);
  assert.equal(now?.preset, undefined);
});

test('a Set Matte an export leaves naming the layer a human deleted leaves the document with its row, and the document lints clean (sabotage o-setmatte-kept)', () => {
  // AE 26.5 points it at its own layer (the test above); an export that keeps the old reference is what the document must still stand up to
  const e = load('edited/live-kitchen');
  const fx = (child(byToken(e.export, 'aeb:fig:90:16').props, 'ADBE Effect Parade').children[0] as PropertyGroup).children.find((c) => (c as RawProperty).type === 'LayerIndex') as RawProperty;
  assert.equal(fx.value, 'aeb:fig:90:16', 'what AE 26.5 wrote');
  fx.value = 'aeb:fig:90:15';
  const r = go(e);
  assert.ok(r.deleted.includes('fig:90:15'));
  assert.deepEqual(inDoc(r, 'fig:90:16').effects, []);
  assert.ok(r.items.some((i) => i.code === 'HUMAN_NOT_TYPED' && i.at === 'fig:90:16' && /Set Matte read is gone/.test(i.message)));
  assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT'), []);
});

test('a layer no record says was built stays whole when a human moves its comp to 60 fps: its markers keep their times and lengths in seconds (sabotage o-marker-duration-rate)', () => {
  const e = load('live-kitchen');
  const comp = e.export.comps.find((c) => c.id === 'fig:90:1') as ExportComp;
  comp.settings.fps = 60;
  delete e.records.layers['fig:90:26'];
  comp.layers = comp.layers.filter((l) => l.identity.token !== 'aeb:fig:90:26');
  const r = go(e);
  assert.ok(r.uncompared.some((u) => u.id === 'fig:90:26' && u.pointer === ''), 'kept, not read');
  // 20 and 40 frames at 30 fps, the note 6 frames long: 0.667 s, 1.333 s and 0.2 s
  assert.deepEqual(inDoc(r, 'fig:90:26').markers, [{ t: 40, comment: 'a note on a reversed layer', duration: 12 }, { t: 80, comment: 'a second note on it', label: 5 }]);
});

test('kitchen: its source is the IR real AE ran, so the committed export is of this fixture and no later one', () => {
  // irSha256 of handoff/live-kitchen-03/manifest.json, the bundle real AE 26.5 built and exported into test/fixtures/export-corpus/live-kitchen.json.gz
  assert.equal(createHash('sha256').update(JSON.stringify(kitchenDoc())).digest('hex'), 'fe2ec4b6d09483b29fa73641d55000753ccba0282d33d9f35889272e9e5c39b2');
});

test('a human\'s edit to a text keeps an expression the document holds on it and no build wrote, as an edit to any other leaf does', () => {
  const e = load('live-kitchen');
  (textOf(byToken(e.export, 'aeb:fig:90:41')).value as { text: string }).text = 'Held, nudged';
  const r = go(e);
  assert.deepEqual(said(r), ['leaf fig:90:41 /doc']);
  assert.equal((inDoc(r, 'fig:90:41') as Layer & { doc: { expression?: string } }).doc.expression, 'text.sourceText + "!"');
});

test('a value nudged where the ancestor holds an expression no build sent keeps it (sabotage o-ancestor-expr)', () => {
  const e = load('live-kitchen');
  const held = e.snapshot.doc.comps[0]?.layers.find((l) => l.id === 'fig:90:38') as Layer;
  held.opacity = { k: 100, expression: 'value * 0.5' };
  const leaf = child(child(byToken(e.export, 'aeb:fig:90:38').props, 'ADBE Transform Group'), 'ADBE Opacity');
  leaf.value = 60;
  const r = go(e);
  assert.deepEqual(said(r), ['leaf fig:90:38 /opacity']);
  assert.deepEqual(inDoc(r, 'fig:90:38').opacity, { k: 60, expression: 'value * 0.5' });
});

// ---------------------------------------------------------------------------- who is who with no id on record (sabotage [11])

test('no id on record: of two holders of one name the one that differs least is the layer, whatever its id, and of two alike the older is', () => {
  const e = load('live-kitchen');
  const comp = e.export.comps[0] as ExportComp;
  const l = byToken(e.export, 'aeb:fig:90:38');
  const copy = structuredClone(l);
  copy.identity.layerId = l.identity.layerId + 5000;
  comp.layers.unshift(copy);
  let r = go({ ...e, records: null });
  assert.equal(r.identity.ids.layers['fig:90:38'], l.identity.layerId, 'alike: the older');
  child(child(l.props, 'ADBE Transform Group'), 'ADBE Rotate Z').value = 33;
  r = go({ ...e, records: null });
  assert.equal(r.identity.ids.layers['fig:90:38'], copy.identity.layerId, 'the original edited: the copy differs least, and the guess says so');
  assert.ok(r.items.some((i) => i.code === 'IDENTITY_LOW_CONFIDENCE'));
  assert.equal(go(e).identity.ids.layers['fig:90:38'], l.identity.layerId, 'with the record, the record');
});

test('no id on record: a comp duplicated as a backup leaves the comp the older one', () => {
  const e = load('live-kitchen');
  const c = e.export.comps[0] as ExportComp;
  const copy = structuredClone(c);
  copy.itemId = (c.itemId as number) + 5000;
  copy.name = `${c.name} backup`;
  for (const l of copy.layers) l.identity.layerId += 5000;
  e.export.comps.push(copy);
  const r = go({ ...e, records: null });
  assert.equal(r.identity.ids.comps[c.id], c.itemId);
  assert.equal(r.doc.comps.find((x) => x.id === c.id)?.name, 'Kitchen');
});

for (const marker of [false, true]) {
  test(`a token typed over another layer's whose own is gone${marker ? ', its token marker pasted over too,' : ''} reads as the layer its record names, the other uncompared for want of a record, and nothing taken twice${marker ? ' (sabotage d-taken-again)' : ''}`, () => {
    const e = load('live-kitchen');
    const comp = e.export.comps[0] as ExportComp;
    const x = byToken(e.export, 'aeb:fig:90:39'), y = byToken(e.export, 'aeb:fig:90:42');
    delete e.records.layers['fig:90:42'];
    comp.layers = comp.layers.filter((l) => l !== y);
    x.identity.token = 'aeb:fig:90:42';
    // a human copies the Expressions layer's marker onto Switched off and deletes Expressions: the layer the record names now carries the other token where it is read first
    if (marker) child(x.props, 'ADBE Marker').value = structuredClone(child(y.props, 'ADBE Marker').value);
    const r = go(e);
    assert.equal(r.identity.ids.layers['fig:90:39'], x.identity.layerId);
    assert.notEqual(r.identity.ids.layers['fig:90:42'], x.identity.layerId);
    assert.deepEqual(r.deleted, [], 'the layer the record names is there, and the other has no record to say it was built (P3-34)');
    assert.ok(r.uncompared.some((u) => u.id === 'fig:90:42' && u.pointer === ''));
  });
}

test('the ids an op addresses are every layer\'s and every comp\'s', () => {
  const e = load('live-kitchen');
  const ids = go(e).identity.ids;
  assert.equal(Object.keys(ids.comps).length, 2);
  assert.equal(Object.keys(ids.layers).length, layers(e.export).length);
});

// ---------------------------------------------------------------------------- a reference by AE's own id, which the exporter writes where a token names no one layer (P3-28)

test('a matte, a parent and a Set Matte by layer:<id>, and a precomp by comp:<id>, read as the build had them', () => {
  const e = load('live-kitchen');
  const comp = e.export.comps[0] as ExportComp;
  const id = (t: string): string => `layer:${byToken(e.export, t).identity.layerId}`;
  byToken(e.export, 'aeb:fig:90:18').flags.matte = { source: id('aeb:fig:90:17'), type: 'LUMA_INVERTED' };
  byToken(e.export, 'aeb:fig:90:11').flags.parent = id('aeb:fig:90:10');
  child(child(child(byToken(e.export, 'aeb:fig:90:16').props, 'ADBE Effect Parade'), 'ADBE Set Matte3'), 'ADBE Set Matte3-0001').value = id('aeb:fig:90:15');
  const nested = e.export.comps.find((c) => c.id === 'fig:90:2') as ExportComp;
  (byToken(e.export, 'aeb:fig:90:35').source as { comp: string }).comp = `comp:${nested.itemId}`;
  const r = go(e);
  assert.deepEqual(said(r), []);
  assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT'), []);
  assert.equal(inDoc(r, 'fig:90:18').matte?.source, 'fig:90:17');
  void comp;
});

test('a keyed Set Matte source by layer:<id> stands in extra by token, not by an id of this project', () => {
  const e = load('live-kitchen');
  const leaf = child(child(child(byToken(e.export, 'aeb:fig:90:16').props, 'ADBE Effect Parade'), 'ADBE Set Matte3'), 'ADBE Set Matte3-0001');
  const id = `layer:${byToken(e.export, 'aeb:fig:90:15').identity.layerId}`;
  delete leaf.value;
  leaf.keys = [{ t: 0, v: id }, { t: 1, v: id }];
  const r = go(e);
  const extra = JSON.stringify(inDoc(r, 'fig:90:16').extra ?? []);
  assert.ok(extra.includes('aeb:fig:90:15'), extra.slice(0, 200));
  assert.ok(!extra.includes(id));
});

test('a note under a comp\'s token is the human\'s and the document holds it', () => {
  const e = load('live-kitchen');
  const c = e.export.comps.find((x) => x.id === 'fig:90:2') as ExportComp;
  c.comment = 'aeb:fig:90:2\rclient: loop twice';
  const r = go(e);
  assert.deepEqual(r.items.filter((i) => i.level === 'error' || i.code === 'INGEST_LINT'), []);
  assert.equal(r.doc.comps.find((x) => x.id === 'fig:90:2')?.comment, 'client: loop twice');
});

// ---------------------------------------------------------------------------- pairing, two edits at once (sabotage [10])

/** The two unnamed shadows of the kitchen's Effects layer, the second named by AE 'Drop Shadow 2'. */
const shadows = (e: CorpusEntry): PropertyGroup => child(byToken(e.export, 'aeb:fig:90:14').props, 'ADBE Effect Parade');

test('a human\'s shadow of Claude\'s name added above it takes nothing of Claude\'s', () => {
  const e = load('live-kitchen');
  const list = shadows(e);
  const first = list.children[0] as PropertyGroup;
  const human = structuredClone(first);
  child(human, 'ADBE Drop Shadow-0004').value = 88;
  list.children.unshift(human);
  const r = go(e);
  assert.deepEqual(said(r), ['item-added fig:90:14 ADBE Effect Parade/ADBE Drop Shadow:1'], 'an item added is no change of order');
  assert.deepEqual((inDoc(r, 'fig:90:14').effects[0] as { distance: { k: number } }).distance.k, 8);
});

test('a copy of Claude\'s keyed shadow, its keys moved to other values and set above it, takes nothing of Claude\'s: keyed leaves pair by what they hold (sabotage o-distance-keys)', () => {
  const e = load('live-kitchen');
  const list = shadows(e);
  const first = list.children[0] as PropertyGroup;
  assert.equal(child(first, 'ADBE Drop Shadow-0002').keys?.length, 2, 'Shadow A\'s opacity is keyed twice');
  const human = structuredClone(first);
  for (const key of child(human, 'ADBE Drop Shadow-0002').keys ?? []) key.v = (key.v as number) + 40;
  list.children.unshift(human);
  const r = go(e);
  assert.deepEqual(said(r), ['item-added fig:90:14 ADBE Effect Parade/ADBE Drop Shadow:1']);
  const opacity = (inDoc(r, 'fig:90:14').effects[0] as { opacity: { keys: { v: number }[] } }).opacity.keys.map((k) => k.v);
  assert.deepEqual(opacity, [0.2, 0.6], 'Shadow A keeps the values the build wrote');
});

test('a copy of Claude\'s shadow set above it that differs only in what a key or an expression holds takes nothing of Claude\'s: a pairing reads every leaf as the compare does (P3-29, P3-42)', () => {
  // each a copy of Shadow A, which keys its opacity twice, BEZIER both ways (live-kitchen, real AE), with one thing of its own; the expected pairing is the copy as the human's and Shadow A as Claude's
  const forms: [string, (copy: PropertyGroup) => void][] = [
    ['one key more', (copy) => {
      const keys = child(copy, 'ADBE Drop Shadow-0002').keys ?? [];
      keys.push({ ...structuredClone(keys.at(-1) as NonNullable<typeof keys[number]>), t: (keys.at(-1)?.t as number) + 10 / 30, v: (keys.at(-1)?.v as number) + 20 });
    }],
    ['one key fewer', (copy) => void (child(copy, 'ADBE Drop Shadow-0002').keys?.pop())],
    ['a key\'s time', (copy) => void ((child(copy, 'ADBE Drop Shadow-0002').keys?.[1] as { t: number }).t += 3 / 30)],
    ['an ease', (copy) => void (((child(copy, 'ADBE Drop Shadow-0002').keys?.[1]?.ae as { easeIn: { influence: number }[] }).easeIn[0] as { influence: number }).influence += 10)],
    ['an interpolation', (copy) => void ((child(copy, 'ADBE Drop Shadow-0002').keys?.[0]?.ae as { interpOut: string }).interpOut = 'LINEAR')],
    ['an expression on a keyed leaf', (copy) => void (child(copy, 'ADBE Drop Shadow-0002').expression = 'value * 2')],
    ['an expression on a static leaf', (copy) => void (child(copy, 'ADBE Drop Shadow-0003').expression = 'time * 10')],
  ];
  for (const [how, make] of forms) {
    const e = load('live-kitchen');
    const list = shadows(e);
    const copy = structuredClone(list.children[0] as PropertyGroup);
    make(copy);
    list.children.unshift(copy);
    const r = go(e);
    assert.deepEqual(said(r), ['item-added fig:90:14 ADBE Effect Parade/ADBE Drop Shadow:1'], how);
    const claude = inDoc(r, 'fig:90:14').effects[0] as { opacity: { owner?: string; keys: { t: number; v: number }[]; expression?: string }; direction: { k: number; expression?: string } };
    assert.equal(claude.opacity.owner, 'motion', how);
    assert.deepEqual(claude.opacity.keys.map((k) => [k.t, k.v]), [[0, 0.2], [30, 0.6]], how);
    assert.equal(claude.opacity.expression, undefined, how);
    assert.equal(claude.direction.expression, undefined, how);
  }
  // a leaf AE holds and no build wrote (the Fill effect's 0007, which expected leaves out) reads a row off AE's default, so a copy that differs there alone is the human's too
  for (const [how, make] of [
    ['an expression on a leaf no build wrote', (leaf: RawProperty) => void (leaf.expression = 'value + 1')],
    ['a leaf no build wrote off its default', (leaf: RawProperty) => void (leaf.value = 1)],
  ] as const) {
    const e = load('live-kitchen');
    const list = shadows(e);
    const at = list.children.findIndex((c) => c.mn === 'ADBE Fill');
    const fill = list.children[at] as PropertyGroup;
    assert.equal(child(fill, 'ADBE Fill-0007').value, 0, 'what AE holds');
    assert.equal(child(child(byToken(e.expected, 'aeb:fig:90:14').props, 'ADBE Effect Parade').children[at] as PropertyGroup, 'ADBE Fill-0007'), undefined, 'and no build wrote');
    const copy = structuredClone(fill);
    make(child(copy, 'ADBE Fill-0007'));
    list.children.splice(at, 0, copy);
    const r = go(e);
    assert.deepEqual(said(r), [`item-added fig:90:14 ADBE Effect Parade/ADBE Fill:${at + 1}`], how);
  }
});

test('a keyed shadow a human added above an unnamed one leaves the unnamed one\'s track Claude\'s', () => {
  const e = load('live-kitchen');
  const list = shadows(e);
  const second = list.children[1] as PropertyGroup;
  const human = structuredClone(second);
  human.name = 'Human shadow';
  const leaf = child(human, 'ADBE Drop Shadow-0002');
  delete leaf.value;
  leaf.keys = [0, 0.5].map((t, i) => ({ t, v: 5 + i, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.666 }], easeOut: [{ speed: 0, influence: 16.666 }] } }));
  list.children.splice(1, 0, human);
  const r = go(e);
  assert.ok(said(r).every((c) => !c.startsWith('keys') && !c.startsWith('leaf')), said(r).join(', '));
  assert.ok(said(r).some((c) => c.startsWith('item-added')));
});

test('two shadows swapped and renamed read as an order change and two names, and no distance moved', () => {
  const e = load('live-kitchen');
  const list = shadows(e);
  const [a, b] = [list.children[0] as PropertyGroup, list.children[1] as PropertyGroup];
  list.children[0] = b;
  list.children[1] = a;
  a.name = 'Was first';
  b.name = 'Was second';
  const r = go(e);
  assert.deepEqual(said(r).sort(), ['group fig:90:14 /effects/0/name', 'group fig:90:14 /effects/1/name', 'stack fig:90:14 /effects']);
});

test('two unnamed shadows that read the same, untouched, read as nothing: a tie pairs in order', () => {
  const e = load('live-kitchen');
  const twins = child(byToken(e.export, 'aeb:fig:90:43').props, 'ADBE Effect Parade');
  assert.equal(twins.children.length, 2);
  assert.deepEqual(said(go(e)), []);
});

test('a change to the first of two shadows that read the same is a change to the first, and no change of order (kitchen twins)', () => {
  const e = load('live-kitchen');
  const twins = child(byToken(e.export, 'aeb:fig:90:43').props, 'ADBE Effect Parade');
  child(twins.children[0] as PropertyGroup, 'ADBE Drop Shadow-0004').value = 30;
  const r = go(e);
  assert.deepEqual(said(r), ['leaf fig:90:43 /effects/0/distance']);
  assert.deepEqual(inDoc(r, 'fig:90:43').effects.map((fx) => (fx as { distance: { k: number } }).distance.k), [30, 6]);
});

// ---------------------------------------------------------------------------- the second read's plumbing (sabotage [13])

test('two layers that hold what no field can say are two rows, and one layer with two is two rows, each in notHeld', () => {
  const e = load('live-kitchen');
  for (const t of ['aeb:fig:90:20', 'aeb:fig:90:23']) {
    const d = textOf(byToken(e.export, t));
    (d.value as { ae: Record<string, unknown> }).ae['autoLeading'] = true;
  }
  const pos = child(child(byToken(e.export, 'aeb:fig:90:20').props, 'ADBE Transform Group'), 'ADBE Position');
  (pos.value as number[])[2] = 40;
  const r = go(e);
  assert.deepEqual(notHeld(r), [{ id: 'fig:90:20', pointer: '/doc', members: ['autoLeading'] }, { id: 'fig:90:20', pointer: '/transform/position' }, { id: 'fig:90:23', pointer: '/doc', members: ['autoLeading'] }], 'a text\'s row names what it locks, and a Z locks the whole (P3-41)');
  assert.equal(r.items.filter((i) => i.code === 'HUMAN_NOT_TYPED' && i.at?.startsWith('fig:90:20')).length, 2, 'the Z and the auto leading');
});

test('a row the overlay gave on a layer stands for itself alone: the second read\'s other row on that layer is said too (sabotage r-said-by-layer)', () => {
  const e = load('edited/live-kitchen');
  // on real AE the box of Box top went where no field of the IR says, which the second read alone finds; a human adds a cue point there too, which the overlay itself cannot type
  (child(byToken(e.export, 'aeb:fig:90:20').props, 'ADBE Marker').value as ExportMarker[]).push({ t: 1, comment: 'a cue', cuePointName: 'cue 1' });
  const r = go(e);
  assert.ok(said(r).includes('untyped fig:90:20 ADBE Marker'), 'the overlay\'s own');
  assert.ok(!said(r).includes('untyped fig:90:20 /doc'), 'the second read\'s alone');
  assert.deepEqual(r.items.filter((i) => i.code === 'HUMAN_NOT_TYPED' && i.at?.startsWith('fig:90:20 ')).map((i) => i.at).sort(), ['fig:90:20 /doc', 'fig:90:20 ADBE Marker']);
});

test('the second read reads every kind of row: a document that does not hold a key, a flag or a comp setting AE holds says so', () => {
  const e = load('live-kitchen');
  const read = go(e);
  const doc = read.doc;
  const layer = (id: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
  ((layer('fig:90:10').transform.rotation as { keys: { v: number }[] }).keys[1] as { v: number }).v += 3;
  layer('fig:90:38').ae.label = 2;
  (doc.comps[0] as { height: number }).height += 7;
  const rows = secondRead(read, e.expected, e.gradients, { records: e.records, ...(e.solved !== undefined ? { solved: e.solved } : {}) }).rows.map((c) => `${c.kind} ${c.id} ${c.pointer}`).sort();
  assert.deepEqual(rows, ['comp fig:90:1 /height', 'flag fig:90:38 /ae/label', 'keys fig:90:10 /transform/rotation']);
});

test('an ingest that says ok validates and lints: a document that fails the schema is an error, lint is INGEST_LINT, and a build that throws is a row', () => {
  const dangling = load('live-kitchen');
  (dangling.snapshot.doc.comps[0]?.layers.find((l) => l.id === 'fig:90:11') as Layer & { contents: { kind: string; items: { kind: string; path?: unknown }[] }[] }).contents[0]?.items.forEach((i) => {
    if (i.kind === 'path') i.path = { k: { ref: 'no-such-def' } };
  });
  const r = go(dangling);
  assert.ok(r.items.some((i) => i.level === 'warn' && i.code === 'HUMAN_NOT_TYPED' && /could not build/.test(i.message)), 'a build that throws is a row');
  const loop = load('live-kitchen');
  const l = loop.snapshot.doc.comps[0]?.layers.find((x) => x.id === 'fig:90:10') as Layer;
  l.parent = l.id;
  assert.ok(go(loop).items.some((i) => i.code === 'INGEST_LINT'));
  const bad = load('live-kitchen');
  (bad.snapshot.doc.comps[0]?.layers.find((x) => x.id === 'fig:90:10') as unknown as { role: string }).role = 'no such role';
  assert.ok(go(bad).items.some((i) => i.level === 'error' && i.code === 'SCHEMA_INVALID'));
});

// ---------------------------------------------------------------------------- the rule of every script of ours in After Effects

test('every script under test/roundtrip that drives After Effects goes through guarded.ts, and lets no throw out', () => {
  const dir = import.meta.dirname;
  const drivers = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).filter((f) => /app\.project|runOnAe/.test(readFileSync(path.join(dir, f), 'utf8')));
  assert.deepEqual(drivers.sort(), ['edit-kitchen.ts', 'edit-script.ts', 'guarded.ts']);
  for (const f of drivers.filter((x) => x !== 'guarded.ts')) assert.match(readFileSync(path.join(dir, f), 'utf8'), /return guarded\(/, f);
  for (const text of [editScript({ rename: { token: 'aeb:fig:1:1', to: 'x' } }, RESULT_ON_FAKE), kitchenEdit('/a.aep', '/b.aep', '/c.ffx', '/d.result.aep')]) {
    const body = text.slice(text.indexOf('try {', text.indexOf('var outcome')));
    assert.match(body, /^try \{[\s\S]*\} catch \(err\) \{\s*failure = err\.toString\(\);/m, 'the body stands inside the one catch');
    assert.ok(!/\bthrow\b/.test(text.slice(text.lastIndexOf('} catch (err) {'))), 'nothing after the catch throws');
  }
});
