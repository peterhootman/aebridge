// What a human can do that reads as a row and never a refusal (P3-36 to P3-42): the real exporter on the fake where the fake holds the behaviour, each a trap row of
// test/fake-ae/traps.json, and a real export edited by hand into a shape a probe read where it does not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { paintsByToken } from '../../src/ae/rifx.ts';
import { STYLE_DEFAULTS } from '../../src/ae/style-defaults.ts';
import { buildAe } from '../../src/build/index.ts';
import { lint, validate, validateContract, type AeirProject, type ExportDoc, type IdMap, type Snapshot } from '../../src/ir/index.ts';
import type { ExportComp, ExportLayer, ExportMarker, Keyframe, Layer, PropertyGroup, RawProperty, SourceInfo, TextDocument } from '../../src/ir/types.ts';
import { align, ingestExport, merge, type ReadExportResult } from '../../src/roundtrip/index.ts';
import { atDefault } from '../../src/roundtrip/tolerance.ts';
import { FakeSession } from '../fake-ae/session.ts';
import { REPO } from '../fake-ae/test-helpers.ts';
import { kitchenDoc } from '../fixtures/ir/build-kitchen.ts';
import { genFfx } from '../../src/build/ffx.ts';
import { realToVirtual } from '../fake-ae/vfs.ts';
import { HUMAN_STOPS } from './edit-kitchen.ts';
import { writeFileSync } from 'node:fs';
import { CORPUS_DIR, readEntry, type CorpusEntry } from './corpus.ts';
import { recordsOf } from './mutate.ts';

interface Run {
  s: FakeSession;
  dir: string;
  snapshot: Snapshot;
  expected: ExportDoc;
  records: IdMap;
}

const corpusDoc = (name: string): AeirProject => readEntry(path.join(CORPUS_DIR, `${name}.json.gz`)).snapshot.doc;

function withRun(ir: AeirProject, f: (run: Run) => void, o: { appVersion?: string } = {}): void {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-reads-'));
  try {
    const res = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBREADS00000000000000000', aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const s = new FakeSession({ appVersion: o.appVersion ?? '26.5', failOnViolation: false });
    s.build(res.dir);
    const read = <T>(file: string): T => JSON.parse(readFileSync(path.join(res.dir, file), 'utf8')) as T;
    f({ s, dir: res.dir, snapshot: read<Snapshot>('snapshot.json'), expected: read<ExportDoc>('expected.export.json'), records: recordsOf(s.export(res.dir).export) });
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

function ingest(run: Run): ReadExportResult {
  const x = run.s.export(run.dir);
  assert.deepEqual(validateContract('ExportDoc', x.export), []);
  return ingestExport(run.snapshot.doc, run.expected, x.export, paintsByToken(x.chunks), { records: run.records });
}

const FIND = `
  function layerBy(t) {
    var i, j, c;
    for (i = 1; i <= app.project.numItems; i++) {
      c = app.project.item(i);
      if (!(c instanceof CompItem)) { continue; }
      for (j = 1; j <= c.numLayers; j++) { if (c.layer(j).comment.indexOf(t) >= 0) { return c.layer(j); } }
    }
    throw new Error('no ' + t);
  }
  function compBy(n) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === n) { return app.project.item(i); } }
    throw new Error('no ' + n);
  }`;

const records = new WeakMap<CorpusEntry, IdMap>();
const entry = (name: string): CorpusEntry => {
  const e = readEntry(path.join(CORPUS_DIR, `${name}.json.gz`));
  records.set(e, recordsOf(e.export));
  return e;
};
const read = (e: CorpusEntry): ReadExportResult => ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, { records: records.get(e) as IdMap });

const all = (e: ExportDoc): ExportLayer[] => e.comps.flatMap((c) => c.layers);
const child = (g: PropertyGroup, mn: string): (PropertyGroup & RawProperty) => g.children.find((c) => c.mn === mn) as PropertyGroup & RawProperty;
const leaves = (g: PropertyGroup | RawProperty): RawProperty[] => ('children' in g ? g.children.flatMap(leaves) : [g]);
const layerIn = (doc: AeirProject, id: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => l.id === id) as Layer;
const rows = (r: ReadExportResult, code = 'HUMAN_NOT_TYPED'): string[] => r.items.filter((i) => i.code === code).map((i) => i.at ?? '');
const noErrors = (r: ReadExportResult): void => {
  assert.deepEqual(r.items.filter((i) => i.level === 'error').map((i) => `${i.code} ${i.at} ${i.message}`), []);
  assert.deepEqual(validate(r.doc, 'ae'), []);
};
const notHeld = (r: ReadExportResult): { id: string; pointer: string }[] => ((r.doc.meta.source as Extract<SourceInfo, { kind: 'ae' }>).notHeld ?? []);

/** A token as the build wrote it, of the first layer of an export that holds to `pick`. */
const pick = (run: Run, f: (l: ExportLayer) => boolean): ExportLayer => all(run.s.export(run.dir).export).find(f) as ExportLayer;
const isText = (l: ExportLayer): boolean => l.source?.kind === 'text';
const isShape = (l: ExportLayer): boolean => l.source?.kind === 'shape';

test('the 97 leaves of a layer style are p53\'s, every one, as literals', () => {
  const p53 = JSON.parse(readFileSync(path.join(REPO, 'probes', 'results', '26.5-mac', 'p53_styles.json'), 'utf8')) as { never_tree: Tree };
  interface Tree { mn: string; type: string; value?: unknown; pvt?: string; kids?: Tree[] }
  const walk = (t: Tree): Tree[] => (t.kids ?? []).flatMap((k) => (k.type === 'PROPERTY' ? [k] : walk(k)));
  const measured = Object.fromEntries(walk(p53.never_tree).map((k) => [k.mn, k.pvt === 'NO_VALUE' ? null : k.value]));
  assert.equal(Object.keys(measured).length, 97);
  assert.deepEqual({ ...STYLE_DEFAULTS }, measured);
});

test('P3-39: a layer\'s attributes read a row each, with the value in extra, and what the IR does not hold stays out of it', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const l = pick(run, isShape);
    const id = l.identity.token.slice(4);
    run.s.edit(`${FIND}
      var l = layerBy(${JSON.stringify(l.identity.token)});
      l.threeDLayer = true; l.preserveTransparency = true; l.effectsActive = false; l.audioEnabled = false; l.quality = LayerQuality.DRAFT; l.samplingQuality = LayerSamplingQuality.BICUBIC;
      l.frameBlendingType = FrameBlendingType.PIXEL_MOTION; l.autoOrient = AutoOrientType.ALONG_PATH;`);
    const r = ingest(run);
    noErrors(r);
    const names = ['threeDLayer', 'preserveTransparency', 'effectsActive', 'audioEnabled', 'quality', 'samplingQuality', 'frameBlendingType', 'autoOrient'];
    assert.deepEqual(rows(r).sort(), names.map((n) => `${id} flags/${n}`).sort(), 'one row each, and the second read says the same row');
    assert.deepEqual(notHeld(r).filter((n) => n.id === id).map((n) => n.pointer).sort(), names.map((n) => `flags/${n}`).sort());
    const extra = leaves({ mn: '', children: layerIn(r.doc, id).extra ?? [] });
    assert.equal(extra.find((x) => x.mn === 'flags/quality')?.value, 'DRAFT');
    assert.equal(extra.find((x) => x.mn === 'flags/threeDLayer')?.value, true);
    assert.deepEqual(lint(r.doc, 'ae', { stage: 'ae' }).filter((i) => i.level === 'error'), []);
  });
});

test('P3-39: a comp\'s settings read a row each, in the comp\'s extra, and a comp label is a field', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const { id, name } = run.s.export(run.dir).export.comps[0] as ExportComp;
    run.s.edit(`${FIND}
      var c = compBy(${JSON.stringify(name)});
      c.motionBlur = true; c.frameBlending = true; c.pixelAspect = 2; c.shutterAngle = 90; c.shutterPhase = -45; c.displayStartTime = 10; c.dropFrame = true; c.resolutionFactor = [2, 2];
      c.preserveNestedFrameRate = true; c.preserveNestedResolution = true; c.renderer = 'ADBE Calder'; c.motionBlurSamplesPerFrame = 32; c.motionBlurAdaptiveSampleLimit = 256; c.label = 5;`);
    const r = ingest(run);
    noErrors(r);
    const names = ['motionBlur', 'frameBlending', 'pixelAspect', 'shutterAngle', 'shutterPhase', 'displayStartTime', 'dropFrame', 'resolutionFactor', 'preserveNestedFrameRate', 'preserveNestedResolution', 'renderer', 'motionBlurSamplesPerFrame', 'motionBlurAdaptiveSampleLimit'];
    assert.deepEqual(rows(r).sort(), names.map((n) => `${id} settings/${n}`).sort());
    assert.ok(r.changes.some((c) => c.id === id && c.pointer === '/label' && c.kind === 'comp'), 'replay [10], skeptic1 [6]: a label is a row');
    const comp = r.doc.comps.find((c) => c.id === id);
    assert.equal(comp?.label, 5);
    assert.deepEqual(leaves({ mn: '', children: comp?.extra ?? [] }).find((x) => x.mn === 'settings/resolutionFactor')?.value, [2, 2]);
  });
});

test('P3-39: a marker\'s attributes read a row, on a layer and on a comp, with the marker in extra', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const l = pick(run, isShape);
    const id = l.identity.token.slice(4);
    const comp = run.s.export(run.dir).export.comps[0] as ExportComp;
    run.s.edit(`${FIND}
      var v = new MarkerValue('note', 'ch', 'http://x', 'tgt', 'cue'); v.eventCuePoint = false;
      layerBy(${JSON.stringify(l.identity.token)}).property('ADBE Marker').setValueAtTime(1, v);
      compBy(${JSON.stringify(comp.name)}).markerProperty.setValueAtTime(1, v);`);
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(rows(r).sort(), [`${comp.id} markers/attributes`, `${id} ADBE Marker`].sort());
    const held = leaves({ mn: '', children: layerIn(r.doc, id).extra ?? [] }).find((x) => x.mn === 'ADBE Marker')?.value as ExportMarker[];
    assert.deepEqual(held.map((m) => [m.comment, m.chapter, m.url, m.frameTarget, m.cuePointName, m.eventCuePoint]), [['note', 'ch', 'http://x', 'tgt', 'cue', false]]);
    assert.ok(r.changes.some((c) => c.id === id && c.pointer === '/markers'), 'and the marker itself is the document\'s');
  });
});

test('P3-39: a mask\'s attributes read a row, and its color, which cycles, reads nothing', () => {
  withRun(corpusDoc('ui-card-80'), (run) => {
    const l = pick(run, (x) => (child(x.props, 'ADBE Mask Parade')?.children.length ?? 0) > 0);
    const id = l.identity.token.slice(4);
    run.s.edit(`${FIND} layerBy(${JSON.stringify(l.identity.token)}).property('ADBE Mask Parade').property(1).color = [1, 0, 0];`);
    assert.deepEqual(ingest(run).changes, []);
    run.s.edit(`${FIND} var m = layerBy(${JSON.stringify(l.identity.token)}).property('ADBE Mask Parade').property(1); m.rotoBezier = true; m.maskFeatherFalloff = MaskFeatherFalloff.FFO_LINEAR; m.maskMotionBlur = MaskMotionBlur.OFF;`);
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(rows(r), [`${id} /masks/0/attrs`]);
    assert.match(r.items.find((i) => i.code === 'HUMAN_NOT_TYPED')?.message ?? '', /rotoBezier, maskFeatherFalloff, maskMotionBlur/);
    const kept = JSON.stringify(layerIn(r.doc, id).extra);
    assert.match(kept, /FFO_LINEAR/);
  });
});

test('P3-39: a document\'s members read one row at /doc, with the document in extra, where the IR holds no field, and what it holds is written', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const l = pick(run, isText);
    const id = l.identity.token.slice(4);
    const before = structuredClone((layerIn(run.snapshot.doc, id) as Extract<Layer, { kind: 'text' }>).doc);
    run.s.edit(`${FIND} var p = layerBy(${JSON.stringify(l.identity.token)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value;
      d.fauxBold = true; d.horizontalScale = 0.8; d.firstLineIndent = 20; d.fontBaselineOption = FontBaselineOption.FONT_FAUXED_SUPERSCRIPT; d.ligature = true; p.setValue(d);`);
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(rows(r), [`${id} /doc`], 'one row, and the second read repeats it and says nothing of its own');
    assert.match(r.items.find((i) => i.code === 'HUMAN_NOT_TYPED')?.message ?? '', /fauxBold, horizontalScale, ligature, fontBaselineOption, firstLineIndent/);
    assert.deepEqual((layerIn(r.doc, id) as Extract<Layer, { kind: 'text' }>).doc, before, 'nothing the IR holds moved, so nothing is written');
    assert.deepEqual(r.changes.map((c) => c.kind), ['untyped']);
    assert.deepEqual(notHeld(r), [{ id, pointer: '/doc', members: ['fauxBold', 'firstLineIndent', 'fontBaselineOption', 'horizontalScale', 'ligature'] }], 'the row names what it locks (P3-41)');
    const kept = leaves({ mn: '', children: layerIn(r.doc, id).extra ?? [] }).find((x) => x.mn === 'ADBE Text Document')?.value as { ae: Record<string, unknown> };
    assert.equal(kept.ae['fauxBold'], true);
    run.s.edit(`${FIND} var p = layerBy(${JSON.stringify(l.identity.token)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value; d.tracking = 77; p.setValue(d);`);
    const both = ingest(run);
    assert.deepEqual(both.changes.map((c) => c.kind).sort(), ['leaf', 'untyped'], 'the tracking is typed and the rest is not');
    assert.equal(((layerIn(both.doc, id) as Extract<Layer, { kind: 'text' }>).doc as { k: TextDocument }).k.tracking, 77);
  });
});

test('P3-39: all 21 members of a run read, on part of a text, and a text of two runs of one style reads nothing', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const l = pick(run, isText);
    const id = l.identity.token.slice(4);
    run.s.edit(`${FIND} var p = layerBy(${JSON.stringify(l.identity.token)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value;
      d.characterRange(0, 2).fauxBold = true; d.characterRange(0, 2).horizontalScale = 1.5; d.characterRange(1, 3).baselineShift = 4; p.setValue(d);`);
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(rows(r), [`${id} /doc`]);
    assert.match(r.items.find((i) => i.code === 'HUMAN_NOT_TYPED')?.message ?? '', /fauxBold, horizontalScale, baselineShift/);
    assert.equal(r.changes.filter((c) => c.kind !== 'untyped').length, 0, 'font, size, fill and tracking stand');
  });
});

test('P3-39: a keyed text reads what the IR has no field for too, and a key of a document with it stays in extra', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const l = pick(run, isText);
    const id = l.identity.token.slice(4);
    run.s.edit(`${FIND} var p = layerBy(${JSON.stringify(l.identity.token)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value;
      p.setValueAtTime(0, d); d.fauxBold = true; p.setValueAtTime(1, d);`);
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(rows(r), [`${id} /doc`]);
    assert.ok(r.changes.some((c) => c.kind === 'keys'), 'the keys are the document\'s');
  });
});

test('P3-39: an untouched Spinner reads nothing, since timeRemapEnabled is held to the IR\'s time remap, and the flag alone reads a row', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const x = run.s.export(run.dir).export;
    const spinner = all(x).find((l) => l.flags.timeRemapEnabled === true) as ExportLayer;
    assert.ok(spinner, 'a build holds one');
    const r = ingestExport(run.snapshot.doc, run.expected, x, {}, { records: run.records });
    assert.deepEqual(r.changes, []);
    delete spinner.flags.timeRemapEnabled;
    const flipped = ingestExport(run.snapshot.doc, run.expected, x, {}, { records: run.records });
    assert.deepEqual(flipped.changes.map((c) => c.pointer), ['flags/timeRemapEnabled']);
  });
});

test('contract [8] a: an expression switched off reads a row that says so, and the document keeps it', () => {
  const e = entry('final-expr-03');
  const l = all(e.export).find((x) => leaves(x.props).some((p) => p.expression !== undefined)) as ExportLayer;
  const leaf = leaves(l.props).find((p) => p.expression !== undefined) as RawProperty;
  const text = leaf.expression as string;
  leaf.expressionOff = text;
  delete leaf.expression;
  const r = read(e);
  noErrors(r);
  const id = l.identity.token.slice(4);
  const row = r.items.find((i) => i.code === 'HUMAN_NOT_TYPED' && i.at?.startsWith(id) === true);
  assert.match(row?.message ?? '', /switched off, which the document keeps/);
  assert.deepEqual(r.changes.map((c) => c.kind), ['untyped']);
  assert.ok(JSON.stringify(layerIn(r.doc, id)).includes(JSON.stringify(text)));
  assert.equal(JSON.stringify(layerIn(r.doc, id)).split(JSON.stringify(text)).length, 3, 'the document\'s own, and the leaf in extra');
});

test('contract [8] a, P3-29: an expression switched off beside a value or a key moved keeps its text in the document, with the value moved, as the exporter sends it (off holds the text, and the expression is gone)', () => {
  // live-kitchen: fig:90:40 holds a static opacity with an expression, fig:90:42 a keyed rotation with one (real AE)
  for (const [id, mn, pointer] of [['fig:90:40', 'ADBE Opacity', '/opacity'], ['fig:90:42', 'ADBE Rotate Z', '/transform/rotation']] as const) {
    const e = entry('live-kitchen');
    const leaf = leaves((all(e.export).find((l) => l.identity.token === `aeb:${id}`) as ExportLayer).props).find((q) => q.mn === mn) as RawProperty;
    const text = leaf.expression as string;
    assert.ok(text !== undefined, `${id}: AE holds an expression there`);
    leaf.expressionOff = text;
    delete leaf.expression;
    if (leaf.keys !== undefined) (leaf.keys[0] as Keyframe<number>).v += 5;
    else leaf.value = (leaf.value as number) + 5;
    const r = read(e);
    noErrors(r);
    const track = (layerIn(r.doc, id) as unknown as Record<string, unknown>);
    const held = pointer.split('/').slice(1).reduce<unknown>((o, k) => (o as Record<string, unknown>)[k], track) as { k?: number; keys?: Keyframe<number>[]; expression?: string };
    assert.equal(held.expression, text, `${id}: the document keeps the text`);
    assert.ok(r.changes.some((c) => c.id === id && c.pointer === pointer && c.kind === 'untyped') && r.changes.some((c) => c.id === id && c.pointer === pointer && c.kind !== 'untyped'), `${id}: ${r.changes.map((c) => `${c.kind} ${c.pointer}`).join(', ')}`);
  }
});

test('P3-29: a text member no field holds, beside an expression typed on that text, is a row, and the document takes the expression all the same, static or keyed', () => {
  // the members of a document the IR has no field for, off AE's default as blind-rules spells them, each under `ae` where the exporter sends it
  const members: [string, unknown][] = [['fauxBold', true], ['horizontalScale', 0.5], ['tsume', 0.5], ['ligature', true], ['kerning', 40], ['autoLeading', true]];
  const text = 'text.sourceText + "?"';
  // live-kitchen: fig:90:41 holds an expression the ancestor has and no build wrote, on a static document; fig:90:25 keys its Source Text and holds none
  for (const [id, keyed] of [['fig:90:41', false], ['fig:90:25', true]] as const) {
    for (const [member, value] of members) {
      const e = entry('live-kitchen');
      const leaf = child(child((all(e.export).find((l) => l.identity.token === `aeb:${id}`) as ExportLayer).props, 'ADBE Text Properties'), 'ADBE Text Document');
      assert.equal(leaf.keys !== undefined, keyed, id);
      const docs = (keyed ? (leaf.keys as Keyframe<unknown>[]).map((k) => k.v) : [leaf.value]) as { ae?: Record<string, unknown> }[];
      for (const d of docs) d.ae = { ...(d.ae ?? {}), [member]: value };
      leaf.expression = text;
      const r = read(e);
      noErrors(r);
      const what = `${id} ${member}`;
      assert.equal((layerIn(r.doc, id) as unknown as { doc: { expression?: string } }).doc.expression, text, `${what}: the document holds AE's expression`);
      assert.ok(r.changes.some((c) => c.id === id && c.pointer === '/doc' && c.kind === 'untyped'), `${what}: ${r.changes.map((c) => `${c.kind} ${c.pointer}`).join(', ')}`);
      assert.ok(rows(r).includes(`${id} /doc`), `${what}: a HUMAN_NOT_TYPED row at /doc`);
    }
  }
});

test('secondread [6]: Noise on a built style and Shadow Only on a built effect read a row, on what p53 and the table of matchnames say they read', () => {
  const e = entry('ui-card-80');
  const l = all(e.export).find((x) => leaves(x.props).some((p) => p.mn === 'innerShadow/noise')) as ExportLayer;
  (leaves(l.props).find((p) => p.mn === 'innerShadow/noise') as RawProperty).value = 42;
  const r = read(e);
  noErrors(r);
  assert.ok(rows(r).some((at) => at.endsWith('innerShadow/noise')), JSON.stringify(rows(r)));
  assert.equal(r.uncompared.length, 0);
  // a drop shadow the corpus does not hold: what the row above rests on, for each leaf a build leaves alone
  assert.equal(atDefault('dropShadow/noise', 'OneD', 42, null), false);
  assert.equal(atDefault('dropShadow/noise', 'OneD', 0, null), true);
  assert.equal(atDefault('dropShadow/layerConceals', 'OneD', 1, null), true);
  assert.equal(atDefault('bevelEmboss/softness', 'OneD', 3, null), false);
  const s = entry('final-sq-02');
  const shadow = all(s.export).find((x) => leaves(x.props).some((p) => p.mn === 'ADBE Drop Shadow-0006')) as ExportLayer;
  (leaves(shadow.props).find((p) => p.mn === 'ADBE Drop Shadow-0006') as RawProperty).value = 1;
  const only = read(s);
  noErrors(only);
  assert.ok(only.changes.some((c) => c.path.at(-1) === 'ADBE Drop Shadow-0006'), JSON.stringify(only.changes));
});

test('P3-39: AE_FILTERED names what no export reads', () => {
  const r = read(entry('live-section7'));
  const row = r.items.find((i) => i.code === 'AE_FILTERED')?.message ?? '';
  for (const name of ['Text Path', 'Compositing Options', 'Blending Options', "mask's color", 'Material', 'Draft 3D']) assert.ok(row.includes(name), name);
});

// ---------------------------------------------------------------------------- P3-36

const blurs = `
  var s = compBy('Home').layers.addSolid([1, 0, 0], 'Human solid', 160, 90, 1);
  s.property('ADBE Effect Parade').addProperty('ADBE Gaussian Blur 2'); s.property('ADBE Effect Parade').addProperty('ADBE Gaussian Blur 2');`;

test('P3-36: two Gaussian Blurs on a solid a human added read a layer, and no IR_GROUP_ORDER', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    run.s.edit(`${FIND} ${blurs}`);
    const r = ingest(run);
    noErrors(r);
    assert.equal(r.added.length, 1);
    assert.deepEqual(rows(r, 'INGEST_LINT'), []);
    // a solid that is not square holds its own width and height, the way round AE holds them
    const solid = layerIn(r.doc, (r.added[0] as { id: string }).id) as Extract<Layer, { kind: 'solid' }>;
    assert.deepEqual(r.doc.footage.find((f) => f.id === solid.footage)?.source, { kind: 'solid', color: [1, 0, 0], width: 160, height: 90 });
  });
});

test('P3-36, p51: a path of one vertex, and a keyed path across two counts, read a change: AE holds both', () => {
  for (const change of ['one vertex', 'two counts'] as const) {
    const e = entry('motion-example-80');
    const l = all(e.export).find((x) => leaves(x.props).some((p) => p.type === 'Shape' && p.value !== undefined)) as ExportLayer;
    const leaf = leaves(l.props).find((p) => p.type === 'Shape') as RawProperty;
    const path0 = leaf.value as { closed: boolean; v: number[][]; i: number[][]; o: number[][] };
    if (change === 'one vertex') leaf.value = { closed: true, v: path0.v.slice(0, 1), i: path0.i.slice(0, 1), o: path0.o.slice(0, 1) };
    else {
      const ae = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.666666667 }], easeOut: [{ speed: 0, influence: 16.666666667 }] };
      delete leaf.value;
      leaf.keys = [{ t: 0, v: path0, ae }, { t: 1, v: { ...path0, v: path0.v.slice(1), i: path0.i.slice(1), o: path0.o.slice(1) }, ae }] as Keyframe<unknown>[];
    }
    const r = read(e);
    noErrors(r);
    assert.ok(r.changes.some((c) => c.id === l.identity.token.slice(4)), change);
    assert.deepEqual(rows(r, 'INGEST_LINT'), [], change);
  }
});

test('identity [3], replay [2]: a token half deleted in a comment is a note, on a layer and a comp, and the document holds it', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const comp = run.s.export(run.dir).export.comps[1] as ExportComp;
    const l = pick(run, isShape);
    const id = l.identity.token.slice(4);
    run.s.edit(`${FIND} layerBy(${JSON.stringify(l.identity.token)}).comment = ${JSON.stringify(`${l.identity.token}\raeb:fig:12`)}; compBy(${JSON.stringify(comp.name)}).comment = 'aeb:cl:3WF9VV';`);
    const r = ingest(run);
    noErrors(r);
    assert.equal(layerIn(r.doc, id).ae.comment, 'aeb:fig:12');
    assert.deepEqual(rows(r, 'INGEST_LINT'), []);
  });
});

test('contract [2]: a human layer takes the overlay\'s rules: reversed keys in comp order, a keyed text anchor to extra with a row', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    run.s.edit(`${FIND}
      var c = compBy('Home'), s = c.layers.addShape(), g = s.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
      var r = g.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Rect');
      r.property('ADBE Vector Rect Size').setValueAtTime(0, [10, 10]); r.property('ADBE Vector Rect Size').setValueAtTime(1, [20, 20]);
      s.name = 'Reversed shape'; s.stretch = -100;
      var t = c.layers.addText('words'); t.name = 'Reversed text';
      var p = t.property('ADBE Text Properties').property('ADBE Text Document'), d = p.value; p.setValueAtTime(0, d); d.text = 'other'; p.setValueAtTime(1, d); t.stretch = -100;
      var a = c.layers.addText('anchored'); a.name = 'Anchored'; a.property('ADBE Transform Group').property('ADBE Anchor Point').setValueAtTime(0, [0, 0, 0]);
      a.property('ADBE Transform Group').property('ADBE Anchor Point').setValueAtTime(1, [10, 0, 0]);
      var b = c.layers.addText('anchored back'); b.name = 'Anchored reversed'; b.property('ADBE Transform Group').property('ADBE Anchor Point').setValueAtTime(0, [0, 0, 0]);
      b.property('ADBE Transform Group').property('ADBE Anchor Point').setValueAtTime(1, [10, 0, 0]); b.stretch = -100;
      var k = c.layers.addText('first'); k.name = 'Keyed text';
      var q = k.property('ADBE Text Properties').property('ADBE Text Document'), e = q.value; q.setValueAtTime(0.5, e); e.text = 'second'; q.setValueAtTime(1, e);`);
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(rows(r, 'INGEST_LINT'), [], 'IR_KEY_ORDER and TEXT_ANCHOR_LOCKED read nothing');
    const held = r.doc.comps.flatMap((c) => c.layers);
    const anchored = held.find((l) => l.name === 'Anchored') as Layer;
    assert.ok(rows(r).includes(`${anchored.id} /transform/anchor`));
    assert.ok('k' in anchored.transform.anchor, 'the IR\'s text anchor takes no keys');
    assert.ok(JSON.stringify(anchored.extra).includes('ADBE Anchor Point'));
    // the static anchor the IR holds is the comp's first key, as AE plays it from the start: on a negative stretch AE lists that one last (p43, P3-36)
    assert.deepEqual(anchored.transform.anchor, { k: [0, 0] });
    const back = held.find((l) => l.name === 'Anchored reversed') as Layer;
    assert.ok(rows(r).includes(`${back.id} /transform/anchor`));
    assert.deepEqual(back.transform.anchor, { k: [10, 0] }, 'at -100 the last key AE lists is the comp\'s first');
    const doc = (held.find((l) => l.name === 'Reversed text') as Extract<Layer, { kind: 'text' }>).doc as { keys: Keyframe<TextDocument>[] };
    assert.ok((doc.keys[0] as Keyframe<TextDocument>).t < (doc.keys[1] as Keyframe<TextDocument>).t);
    assert.deepEqual(doc.keys.map((k) => k.v.text), ['other', 'words'], 'at -100 the last key AE lists is the comp\'s first');
    // a key's time in the comp's frames, read off what AE holds, forward and reversed
    const live = run.s.export(run.dir).export;
    const comp = live.comps[0] as ExportComp;
    for (const name of ['Reversed text', 'Keyed text']) {
      const exported = child(child((comp.layers.find((l) => l.identity.name === name) as ExportLayer).props, 'ADBE Text Properties'), 'ADBE Text Document').keys as Keyframe<unknown>[];
      const typed = ((held.find((l) => l.name === name) as Extract<Layer, { kind: 'text' }>).doc as { keys: Keyframe<TextDocument>[] }).keys;
      const want = exported.map((k) => k.t).sort((x, y) => x - y).map((t) => t * comp.settings.fps);
      assert.ok(typed.length === want.length && typed.every((k, i) => Math.abs(k.t - (want[i] as number)) < 1e-6), `${name}: ${JSON.stringify(typed.map((k) => k.t))} against ${JSON.stringify(want)}`);
    }
    assert.deepEqual(((held.find((l) => l.name === 'Keyed text') as Extract<Layer, { kind: 'text' }>).doc as { keys: Keyframe<TextDocument>[] }).keys.map((k) => [k.t, k.v.text]), [[15, 'first'], [30, 'second']]);
  });
});

test('P3-36: any other lint error at ingest is a warn and the ingest says ok, and a schema failure stays an error', () => {
  const e = entry('motion-example-80');
  const l = all(e.export).find((x) => leaves(x.props).some((p) => p.type === 'Shape' && p.value !== undefined)) as ExportLayer;
  const leaf = leaves(l.props).find((p) => p.type === 'Shape') as RawProperty;
  (leaf.value as { i: unknown[] }).i = [];
  const r = read(e);
  assert.deepEqual(r.items.filter((i) => i.level === 'error'), []);
  assert.ok(r.items.some((i) => i.code === 'INGEST_LINT' && i.level === 'warn' && /^IR_PATH_LENGTHS:/.test(i.message)));
  const s = entry('motion-example-80');
  (s.export.comps[0] as ExportComp).settings.fps = 'thirty' as unknown as number;
  const bad = read(s);
  assert.ok(bad.items.some((i) => i.level === 'error'), 'what the document cannot say');
});

test('P3-36: a warn of lint on the document read is the ingest\'s to say, at its place: a key past the comp\'s end, a scale keyed through its sign, an unbaked track', () => {
  const edits: [string, (e: CorpusEntry) => void][] = [
    ['KEY_OUTSIDE_COMP', (e) => {
      const c = e.export.comps[0] as ExportComp;
      const leaf = c.layers.flatMap((x) => leaves(x.props)).find((q) => (q.keys?.length ?? 0) >= 2) as RawProperty;
      (leaf.keys?.at(-1) as Keyframe<unknown>).t = c.settings.duration + 2;
    }],
    ['FLIP_SIGN_CHANGED', (e) => {
      const l = all(e.export).find((x) => x.source?.kind === 'shape' && leaves(x.props).some((q) => q.mn === 'ADBE Scale' && q.value !== undefined)) as ExportLayer;
      const p = leaves(l.props).find((q) => q.mn === 'ADBE Scale') as RawProperty;
      const ae = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [0, 1, 2].map(() => ({ speed: 0, influence: 16.666666667 })), easeOut: [0, 1, 2].map(() => ({ speed: 0, influence: 16.666666667 })) } as const;
      const v = p.value as number[];
      delete p.value;
      p.keys = [{ t: l.flags.inPoint, v, ae: structuredClone(ae) as never }, { t: l.flags.inPoint + 0.5, v: [-(v[0] as number), v[1], v[2]], ae: structuredClone(ae) as never }];
    }],
    ['TRACK_UNBAKED', (e) => {
      const layer = e.snapshot.doc.comps.flatMap((c) => c.layers).find((l) => JSON.stringify(l.transform).includes('"keys"')) as Layer;
      const track = Object.values(layer.transform).find((t) => Array.isArray((t as { keys?: unknown }).keys)) as { keys: Keyframe<unknown>[]; unbaked?: unknown };
      track.unbaked = { kind: 'spring', from: (track.keys[0] as Keyframe<unknown>).t, to: (track.keys.at(-1) as Keyframe<unknown>).t, everyFrame: 1, smooth: false };
    }],
  ];
  for (const [code, edit] of edits) {
    const e = entry('motion-example-80');
    edit(e);
    const r = read(e);
    noErrors(r);
    const want = lint(r.doc, 'ae', { stage: 'ae' }).filter((i) => i.code === code);
    assert.ok(want.length > 0 && want.every((i) => i.level === 'warn'), `${code}: lint warns on the document read`);
    for (const w of want) assert.ok(r.items.some((i) => i.code === code && i.level === 'warn' && i.at === w.at), `${code} at ${w.at}: the ingest says it`);
  }
});

// ---------------------------------------------------------------------------- P3-37, P3-38

test('P3-37: a rate moved reads one row: frames by the ratio, comp fields up to whole frames, and a key of any stretch on no row, there and back', () => {
  for (const fps of [60, 24, 29.97]) {
    withRun(corpusDoc('motion-example-80'), (run) => {
      const comp = run.s.export(run.dir).export.comps[0] as ExportComp;
      run.s.edit(`${FIND} compBy(${JSON.stringify(comp.name)}).frameRate = ${fps};`);
      const r = ingest(run);
      noErrors(r);
      assert.deepEqual(r.changes.map((c) => `${c.id}${c.pointer}`), [`${comp.id}/fps`], String(fps));
      assert.deepEqual(notHeld(r), [], 'the second read reads the document at the rate it holds, and the keys at the rate a build wrote');
      const held = r.doc.comps.find((c) => c.id === comp.id);
      assert.equal(held?.durationFrames, Math.ceil(comp.settings.duration * fps - 1e-6), 'a whole number of frames');
      assert.deepEqual(Object.keys(merge(run.snapshot.doc, r.doc, null).doc.merge?.changed ?? {}).filter((k) => !k.startsWith(`${comp.id}/`)), [], 'and the merge reads what the frames moved to as no change of a key');
    });
  }
  withRun(corpusDoc('motion-example-80'), (run) => {
    const comp = run.s.export(run.dir).export.comps[0] as ExportComp;
    run.s.edit(`${FIND} var c = compBy(${JSON.stringify(comp.name)}); c.frameRate = 24; c.frameRate = 29.97; c.frameRate = 30;`);
    const r = ingest(run);
    assert.deepEqual(r.changes, [], 'a trip back is a tick off, which is no row');
  });
  // a work area that starts off a frame of the new rate (0.1 s to 1.9 s): AE snaps its start and its length apart (p54), so at 24 the two carries add to more than a frame and at
  // 25, 60 and 29.97 they do not, and what a human then does to the comp reads at the new rate
  const ir = corpusDoc('motion-example-80');
  (ir.comps[0] as AeirProject['comps'][number]).workArea = [3, 57];
  const up = (seconds: number, fps: number): number => Math.ceil(seconds * fps - 1e-6);
  for (const fps of [24, 25, 60, 29.97]) {
    for (const more of [false, true]) {
      withRun(ir, (run) => {
        const comp = run.s.export(run.dir).export.comps[0] as ExportComp;
        run.s.edit(`${FIND} var c = compBy(${JSON.stringify(comp.name)}); c.frameRate = ${fps};${more ? ` c.duration = 3; c.markerProperty.setValueAtTime(0.5, new MarkerValue('a human comp marker'));` : ''}`);
        const r = ingest(run);
        const what = `${fps}${more ? ', then a duration and a marker' : ''}`;
        noErrors(r);
        assert.deepEqual(r.changes.map((c) => `${c.id}${c.pointer}`).sort(), (more ? ['/durationFrames', '/fps', '/markers'] : ['/fps']).map((p) => `${comp.id}${p}`).sort(), what);
        assert.deepEqual(notHeld(r), [], what);
        const held = r.doc.comps.find((c) => c.id === comp.id) as AeirProject['comps'][number];
        const start = up(0.1, fps);
        assert.deepEqual(held.workArea, [start, start + up(1.8, fps)], `${what}: the work area`);
        assert.ok(Math.abs(held.fps - fps) < 1e-5, `${what}: ${held.fps} fps, float32 as AE reads it`);
        if (more) {
          // in frames of the rate the document holds: AE snaps a duration up to whole frames, 90 of them at 29.97, read back through float32
          assert.ok(Math.abs(held.durationFrames - up(3, fps)) < 1e-4, `${what}: ${held.durationFrames} frames`);
          const marks = held.markers.filter((m) => m.comment === 'a human comp marker').map((m) => m.t);
          assert.ok(marks.length === 1 && Math.abs((marks[0] as number) - 0.5 * held.fps) < 1e-6, `${what}: the marker at ${JSON.stringify(marks)}`);
        }
      });
    }
  }
});

test('P3-5, p33: an untouched build at 29.97, 23.976 and 59.94 reads no change, since AE reads a rate as float32, and a rate moved off one to 30 reads that', () => {
  for (const rate of [29.97, 23.976, 59.94]) {
    const ir = corpusDoc('motion-example-80');
    for (const c of ir.comps) c.fps = rate;
    withRun(ir, (run) => {
      const live = run.s.export(run.dir).export;
      assert.ok(live.comps.every((c) => c.settings.fps !== rate && Math.abs(c.settings.fps - rate) < 1e-5), `${rate}: AE reads ${live.comps.map((c) => c.settings.fps).join(', ')}, float32`);
      const r = ingest(run);
      noErrors(r);
      assert.deepEqual(r.changes, [], String(rate));
      assert.deepEqual(notHeld(r), [], String(rate));
      assert.deepEqual(r.doc.comps, run.snapshot.doc.comps, `${rate}: nothing was rescaled`);
      const home = live.comps[0] as ExportComp;
      run.s.edit(`${FIND} compBy(${JSON.stringify(home.name)}).frameRate = 30;`);
      const moved = ingest(run);
      assert.deepEqual(moved.changes.map((c) => `${c.id}${c.pointer}`), [`${home.id}/fps`], `${rate} to 30`);
      assert.deepEqual(notHeld(moved), [], `${rate} to 30`);
    });
  }
});

test('P3-37, sabotage [17]: a rate raised on a reversed layer reads the rate, and no track becomes a human\'s', () => {
  const ir = corpusDoc('motion-example-80');
  const layer = ir.comps[0]?.layers.find((l) => !('expression' in l) && JSON.stringify(l.transform).includes('"keys"')) as Layer;
  (layer as { stretch?: number }).stretch = -200;
  withRun(ir, (run) => {
    const comp = run.s.export(run.dir).export.comps[0] as ExportComp;
    assert.deepEqual(ingest(run).changes, [], 'the control');
    run.s.edit(`${FIND} compBy(${JSON.stringify(comp.name)}).frameRate = 60;`);
    const r = ingest(run);
    assert.deepEqual(r.changes.map((c) => c.pointer), ['/fps']);
    assert.deepEqual(notHeld(r), []);
  });
});

test('P3-72: a hold a human sets on a layer that plays backwards says so, and the track stays the human\'s; forwards the hold reaches the document', () => {
  const doc = (stretch: number): { ir: AeirProject; id: string } => {
    const ir = corpusDoc('motion-example-80');
    const layer = ir.comps[0]?.layers.find((l) => 'keys' in (l.transform.rotation ?? {})) as Layer;
    (layer as { stretch?: number }).stretch = stretch;
    return { ir, id: layer.id };
  };
  const hold = (run: Run, id: string, key: number, sides: string): ReadExportResult => {
    run.s.edit(`${FIND} var p = layerBy('aeb:${id}').property('ADBE Transform Group').property('ADBE Rotate Z'); p.setInterpolationTypeAtKey(${key}, ${sides});`);
    return ingest(run);
  };
  const OUT = 'p.keyInInterpolationType(K), KeyframeInterpolationType.HOLD', BOTH = 'KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD';
  const track = (r: ReadExportResult, id: string): { keys: Keyframe<number>[]; owner?: string } => layerIn(r.doc, id).transform.rotation as unknown as { keys: Keyframe<number>[]; owner?: string };
  for (const [what, key, sides, said] of [['the out side of key 1', 1, OUT, ['1 out']], ['both sides of key 2', 2, BOTH, ['2 in', '2 out']]] as const) {
    const back = doc(-200);
    withRun(back.ir, (run) => {
      assert.deepEqual(rows(ingest(run), 'REVERSED_LAYER_HOLD'), [], 'the control');
      const r = hold(run, back.id, key, sides.replace('(K)', `(${key})`));
      const row = r.items.filter((i) => i.code === 'REVERSED_LAYER_HOLD');
      assert.deepEqual(row.map((i) => [i.level, i.at, (i.data as { keys: string[] }).keys]), [['needs-human', `${back.id} /transform/rotation`, said]], what);
      assert.equal(track(r, back.id).owner, 'human', what);
      assert.equal(merge(run.snapshot.doc, r.doc, null).doc.merge?.changed?.[`${back.id}/transform/rotation`]?.result, 'ae', what);
    });
  }
  const on = doc(100);
  withRun(on.ir, (run) => {
    const r = hold(run, on.id, 1, OUT.replace('(K)', '(1)'));
    assert.deepEqual(rows(r, 'REVERSED_LAYER_HOLD'), [], 'forwards');
    assert.equal(track(r, on.id).keys[0]?.hold, true, 'forwards the hold is a key of the document');
  });
});

test('P3-38, p50: a nested comp shortened under a time remap changes a duration, the read that clamps is no change, and the document keeps its keys', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const x = run.s.export(run.dir).export;
    const spinner = all(x).find((l) => l.flags.timeRemapEnabled === true) as ExportLayer;
    const nested = x.comps.find((c) => c.id === spinner.source?.comp) as ExportComp;
    const id = spinner.identity.token.slice(4);
    const before = structuredClone((layerIn(run.snapshot.doc, id) as { timeRemap?: unknown }).timeRemap);
    run.s.edit(`${FIND} compBy(${JSON.stringify(nested.name)}).duration = 0.5;`);
    const short = run.s.export(run.dir).export;
    const leaf = child((all(short).find((l) => l.identity.token === spinner.identity.token) as ExportLayer).props, 'ADBE Time Remapping');
    assert.ok(leaf.keys?.every((k) => (k.v as number) <= 0.5), 'p50 short_after: every read clamps');
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(r.changes.map((c) => `${c.id}${c.pointer}`), [`${nested.id}/durationFrames`, `${nested.id}/workArea`].slice(0, r.changes.length));
    assert.deepEqual((layerIn(r.doc, id) as { timeRemap?: unknown }).timeRemap, before);
    assert.deepEqual(rows(r, 'INGEST_LINT'), []);
    assert.deepEqual(notHeld(r).filter((n) => n.id === id), []);
    assert.ok(r.items.every((i) => i.code !== 'PRECOMP_RUNS_OUT'), 'a rule that advises a script says nothing to this');
    run.s.edit(`${FIND} compBy(${JSON.stringify(nested.name)}).duration = ${nested.settings.duration};`);
    assert.deepEqual(ingest(run).changes.filter((c) => c.id === id), [], 'p50: lengthened, the stored values are back, and nothing was ever said of them');
  });
});

test('p50: Enable Time Remapping on a 96 frame comp is a keyed remap, its end key on its end, and no refusal', () => {
  const ir = corpusDoc('motion-example-80');
  withRun(ir, (run) => {
    const x = run.s.export(run.dir).export;
    const plain = all(x).find((l) => l.source?.kind === 'precomp' && l.flags.timeRemapEnabled !== true) as ExportLayer;
    assert.ok(plain, 'a precomp with no remap');
    run.s.edit(`${FIND} layerBy(${JSON.stringify(plain.identity.token)}).timeRemapEnabled = true;`);
    const r = ingest(run);
    noErrors(r);
    assert.ok(r.changes.some((c) => c.pointer === '/timeRemap'));
  });
});

// ---------------------------------------------------------------------------- P3-41

function keyed(leaf: RawProperty, to: number): void {
  const ae = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [{ speed: 0, influence: 16.666666667 }], easeOut: [{ speed: 0, influence: 16.666666667 }] };
  const v = leaf.value as number;
  delete leaf.value;
  leaf.keys = [{ t: 0, v, ae }, { t: 1, v: to, ae }] as Keyframe<unknown>[];
}

test('P3-41, contract [0]: the merge reads a style\'s row by its list index, so next does not write over a human\'s keyed style value', () => {
  const e = entry('ui-card-80');
  const id = 'fig:6:43';
  const l = all(e.export).find((x) => x.identity.token === `aeb:${id}`) as ExportLayer;
  keyed(leaves(l.props).find((p) => p.mn === 'innerShadow/opacity') as RawProperty, 40);
  const r = read(e);
  noErrors(r);
  assert.deepEqual(notHeld(r), [{ id, pointer: '/styles/0/opacity' }], 'the document\'s pointer, by list index');
  const next = structuredClone(e.snapshot.doc);
  (layerIn(next, id).styles[0] as unknown as { opacity: number }).opacity = 0.8;
  const m = merge(e.snapshot.doc, r.doc, next);
  assert.equal(m.doc.merge?.changed[`${id}/styles/0/opacity`]?.result, 'ae');
  assert.ok(m.items.some((i) => i.code === 'MERGE_CONFLICT' && i.at === `${id}/styles/0/opacity`));
  assert.notEqual((layerIn(m.doc, id).styles[0] as unknown as { opacity: number }).opacity, 0.8);
});

test('P3-41, secondread [1]: the merge reads a row on the document\'s index when a human deleted a sibling too', () => {
  const e = entry('live-ui-card');
  const id = 'fig:6:37';
  const list = child(child(all(e.export).find((x) => x.identity.token === `aeb:${id}`)?.props as PropertyGroup, 'ADBE Root Vectors Group').children[0] as PropertyGroup, 'ADBE Vectors Group');
  const before = list.children.map((c) => c.mn);
  const stroke = before.indexOf('ADBE Vector Graphic - Stroke');
  keyed(child(list.children[stroke] as PropertyGroup, 'ADBE Vector Stroke Miter Limit'), 10);
  list.children = list.children.filter((c) => c.mn !== 'ADBE Vector Graphic - Fill');
  const r = read(e);
  noErrors(r);
  const next = structuredClone(e.snapshot.doc);
  const items = (layerIn(next, id) as unknown as { contents: { items: Record<string, unknown>[] }[] }).contents[0]?.items as Record<string, unknown>[];
  (items[stroke] as Record<string, unknown>)['miterLimit'] = 9;
  const m = merge(e.snapshot.doc, r.doc, next);
  const held = (layerIn(m.doc, id) as unknown as { contents: { items: { kind: string; miterLimit: number }[] }[] }).contents[0]?.items.find((x) => x.kind === 'stroke');
  assert.notEqual(held?.miterLimit, 9, 'next does not write over a value a human keyed');
  assert.ok(m.items.some((i) => i.level === 'conflict'), 'and it says so');
});

test('P3-41, replay [12]: a row the overlay gave is the one row, on any indices', () => {
  const e = entry('motion-example-80');
  const l = all(e.export).find((x) => x.source?.kind === 'solid') as ExportLayer;
  (l.source as { kind: string }).kind = 'adjustment';
  const r = read(e);
  assert.deepEqual(rows(r), [`${l.identity.token.slice(4)} /source`]);
  const s = entry('live-ui-card');
  const list = child(child(all(s.export).find((x) => x.identity.token === 'aeb:fig:6:37')?.props as PropertyGroup, 'ADBE Root Vectors Group').children[0] as PropertyGroup, 'ADBE Vectors Group');
  keyed(child(list.children.find((c) => c.mn === 'ADBE Vector Graphic - Stroke') as PropertyGroup, 'ADBE Vector Stroke Miter Limit'), 10);
  list.children = list.children.filter((c) => c.mn !== 'ADBE Vector Graphic - Fill');
  assert.equal(rows(read(s)).filter((at) => /miterLimit|Miter/.test(at)).length, 1);
});

test('secondread [12]: a modern expression is held by the document, and its row says what is true of it', () => {
  const e = entry('final-expr-03');
  const l = all(e.export).find((x) => leaves(x.props).some((p) => p.expression !== undefined)) as ExportLayer;
  (leaves(l.props).find((p) => p.expression !== undefined) as RawProperty).expression = 'const a = 1; value + a';
  const r = read(e);
  noErrors(r);
  assert.ok(JSON.stringify(layerIn(r.doc, l.identity.token.slice(4))).includes('const a = 1'));
  const row = r.items.find((i) => i.code === 'HUMAN_NOT_TYPED' && i.at?.startsWith(l.identity.token.slice(4)) === true);
  assert.match(row?.message ?? '', /the document holds this expression, and a build would not write it/);
  assert.doesNotMatch(row?.message ?? '', /does not hold/);
});

// ---------------------------------------------------------------------------- P3-42

test('P3-42, sabotage [16]: the first of two like items gone reads as that', () => {
  assert.deepEqual(align([{ mn: 'F' }, { mn: 'F' }], [{ mn: 'F' }], (i) => [1, 0][i] as number), { pairs: [[1, 0]], added: [], removed: [0] });
  assert.deepEqual(align([{ mn: 'F' }, { mn: 'F' }], [{ mn: 'F' }, { mn: 'F' }], () => 0), { pairs: [[0, 0], [1, 1]], added: [], removed: [] }, 'ties by order');
  assert.deepEqual(align([{ mn: 'F' }, { mn: 'F' }], [{ mn: 'F' }, { mn: 'F' }], (i, j) => (i === j ? 1 : 0)), { pairs: [[0, 1], [1, 0]], added: [], removed: [] }, 'over all pairs, not the first free in expected order');
});

test('P3-42, sabotage [15]: a fill renamed with one added above it keeps its own values, since a pair\'s children join by matchName', () => {
  const e = entry('reveal-80');
  const l = all(e.export).find((x) => {
    const root = child(x.props, 'ADBE Root Vectors Group');
    return root?.children[0]?.mn === 'ADBE Vector Group' && child(root.children[0] as PropertyGroup, 'ADBE Vectors Group').children.some((c) => c.mn === 'ADBE Vector Graphic - Fill');
  }) as ExportLayer;
  const list = child(child(l.props, 'ADBE Root Vectors Group').children[0] as PropertyGroup, 'ADBE Vectors Group');
  const at = list.children.findIndex((c) => c.mn === 'ADBE Vector Graphic - Fill');
  const fill = list.children[at] as PropertyGroup;
  const color = structuredClone(child(fill, 'ADBE Vector Fill Color').value);
  fill.name = 'Brand';
  const human = structuredClone(fill);
  human.name = 'Human blue';
  child(human, 'ADBE Vector Fill Color').value = [0, 0, 1, 1];
  list.children.splice(at, 0, human);
  const r = read(e);
  noErrors(r);
  const held = (layerIn(r.doc, l.identity.token.slice(4)) as unknown as { contents: { items: { kind: string; name: string; color: { k: number[] } }[] }[] }).contents[0]?.items.find((x) => x.kind === 'fill');
  assert.equal(held?.name, 'Brand', 'Claude\'s fill keeps its place under its new name');
  assert.deepEqual(held?.color.k.slice(0, 3).map((x) => Math.round(x * 1e4)), (color as number[]).slice(0, 3).map((x) => Math.round(x * 1e4)));
  assert.ok(r.changes.some((c) => c.kind === 'item-added'));
  assert.ok(!r.changes.some((c) => c.pointer.endsWith('/color')), 'and its color did not move');
});

// ---------------------------------------------------------------------------- P3-44

test('P3-44, secondread [9]: Solid Settings go to the document, in a footage of the layer\'s own, and the second read reads nothing', () => {
  const e = entry('motion-example-80');
  const l = all(e.export).find((x) => x.source?.kind === 'solid') as ExportLayer;
  const source = l.source as { width: number; color: number[] };
  source.width += 40;
  source.color = [0.2, 0.4, 0.6];
  const r = read(e);
  noErrors(r);
  const id = l.identity.token.slice(4);
  assert.deepEqual(r.changes.map((c) => `${c.id}${c.pointer}`), [`${id}/footage`]);
  assert.deepEqual(notHeld(r), []);
  const footage = r.doc.footage.find((f) => f.id === (layerIn(r.doc, id) as Extract<Layer, { kind: 'solid' }>).footage);
  assert.deepEqual(footage?.source, { kind: 'solid', color: [0.2, 0.4, 0.6], width: source.width, height: (l.source as { height: number }).height });
  assert.equal(e.snapshot.doc.footage.some((f) => f.id === footage?.id), false, 'a shared one stays as it stood for the layers that still read it');
});

test('P3-44, secondread [9]: a keyed text made box text drops `place`, as a static one does, and the second read holds its box', () => {
  const e = entry('motion-example-80');
  const l = all(e.export).find(isText) as ExportLayer;
  const leaf = child(child(l.props, 'ADBE Text Properties'), 'ADBE Text Document');
  const value = leaf.value as Record<string, unknown>;
  const box = { size: [200, 60], vAlign: 'TOP' };
  const ae = { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] };
  delete leaf.value;
  leaf.keys = [{ t: 0, v: { ...value, box, ae: { ...(value['ae'] as object), boxTextPos: [-100, -30] } }, ae }, { t: 1, v: { ...value, box, ae: { ...(value['ae'] as object), boxTextPos: [-100, -30] } }, ae }] as Keyframe<unknown>[];
  const r = read(e);
  noErrors(r);
  assert.equal((layerIn(r.doc, l.identity.token.slice(4)) as { place?: unknown }).place, undefined);
  assert.deepEqual(notHeld(r), []);
});

// Group F of the second attack: what an edit only AE can make reads as, through the real exporter on the fake, and what the read keeps where AE could not say.

const HOME_ID = 'fig:12:12';
const TEXT_IDS = [HOME_ID, 'fig:12:31', 'fig:12:32'];
const textDoc = (doc: AeirProject, id: string): TextDocument => ((layerIn(doc, id) as Extract<Layer, { kind: 'text' }>).doc as { k: TextDocument }).k;
const onDoc = (id: string, body: string): string => `(function () { var p = layerBy(${JSON.stringify(`aeb:${id}`)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value; ${body} p.setValue(d); }());`;
const changesOf = (r: ReadExportResult, id: string): string[] => r.changes.filter((c) => c.id === id).map((c) => `${c.kind} ${c.id}${c.pointer}`);
/** The build of motion-example-80 with Home's text set to 'Hello world' and a run of size 33 over its last word. */
const withRuns = (): AeirProject => {
  const ir = structuredClone(corpusDoc('motion-example-80'));
  const k = textDoc(ir, HOME_ID);
  k.text = 'Hello world';
  k.runs = [{ start: 6, end: 11, size: 33 }];
  return ir;
};
/** An export whose text documents say their runs went unread, as the exporter sends one past its scan budget. */
function unread(x: ExportDoc, why: string): ExportDoc {
  const e = structuredClone(x);
  for (const l of all(e)) {
    const tp = l.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup | undefined;
    const td = tp?.children.find((c) => c.mn === 'ADBE Text Document') as RawProperty | undefined;
    for (const v of [td?.value, ...(td?.keys ?? []).map((k) => k.v)] as Record<string, unknown>[]) {
      if (v === undefined || v === null) continue;
      delete v['runs'];
      (v['ae'] as Record<string, unknown>)['runsUnread'] = why;
    }
  }
  return e;
}

test('F-run-scan-limit-drift: a text whose runs went unread reads no change of its runs and keeps the build\'s, at warn, past the scan budget and on AE 24.2, and what else moved still reads', () => {
  withRun(withRuns(), (run) => {
    const x = run.s.export(run.dir);
    const before = ingestExport(run.snapshot.doc, run.expected, x.export, paintsByToken(x.chunks), { records: run.records });
    assert.deepEqual(before.changes, [], 'read whole, the runs are the build\'s');
    const r = ingestExport(run.snapshot.doc, run.expected, unread(x.export, 'scan limit: more than 4000 ranges read, so its runs are not exported'), paintsByToken(x.chunks), { records: run.records });
    noErrors(r);
    assert.deepEqual(r.changes, [], 'one style is no reading of a text whose runs were not read');
    assert.deepEqual(textDoc(r.doc, HOME_ID).runs, [{ start: 6, end: 11, size: 33 }]);
    assert.deepEqual(rows(r, 'TEXT_RUNS_UNREAD').sort(), TEXT_IDS.map((id) => `${id} /doc`).sort());
    assert.ok(r.items.filter((i) => i.code === 'TEXT_RUNS_UNREAD').every((i) => i.level === 'warn' && /scan limit/.test(i.message)));
    assert.match(r.items.find((i) => i.code === 'TEXT_RUNS_UNREAD' && i.at === `${HOME_ID} /doc`)?.message ?? '', /Header title/);
    // a change the document holds beside the unread runs still reads, and the runs stay the build's
    run.s.edit(`${FIND} ${onDoc(HOME_ID, 'd.tracking = 77;')}`);
    const y = run.s.export(run.dir);
    const moved = ingestExport(run.snapshot.doc, run.expected, unread(y.export, 'scan limit'), paintsByToken(y.chunks), { records: run.records });
    assert.deepEqual(changesOf(moved, HOME_ID), [`leaf ${HOME_ID}/doc`]);
    assert.equal(textDoc(moved.doc, HOME_ID).tracking, 77);
    assert.deepEqual(textDoc(moved.doc, HOME_ID).runs, [{ start: 6, end: 11, size: 33 }]);
    // a text a human shortened keeps the runs it held on the characters it still has, so the document stays one a build can write
    for (const [text, runs] of [['Hello wor', [{ start: 6, end: 9, size: 33 }]], ['Hello', []], ['Hello world\r', [{ start: 6, end: 11, size: 33 }]]] as const) {
      run.s.edit(`${FIND} ${onDoc(HOME_ID, `d.text = ${JSON.stringify(text)};`)}`);
      const z = run.s.export(run.dir);
      const cut = ingestExport(run.snapshot.doc, run.expected, unread(z.export, 'scan limit'), paintsByToken(z.chunks), { records: run.records });
      noErrors(cut);
      assert.deepEqual(rows(cut, 'INGEST_LINT'), [], JSON.stringify(text));
      assert.deepEqual([textDoc(cut.doc, HOME_ID).text, textDoc(cut.doc, HOME_ID).runs], [text, runs], JSON.stringify(text));
    }
  });
  withRun(withRuns(), (run) => {
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(r.changes, [], 'AE 24.2 has no characterRange: the build\'s run stands unread, no human\'s edit');
    assert.deepEqual(textDoc(r.doc, HOME_ID).runs, [{ start: 6, end: 11, size: 33 }]);
    assert.ok(rows(r, 'TEXT_RUNS_UNREAD').includes(`${HOME_ID} /doc`));
    assert.match(r.items.find((i) => i.code === 'TEXT_RUNS_UNREAD')?.message ?? '', /24\.3/);
  }, { appVersion: '24.2' });
});

test('F-run-merge-reverse-key, P3-39: each of the 25 members of a range set alone on the tail of an unchanged text reads at /doc: the four a run holds as a change, the rest as a row naming it', () => {
  const values: Record<string, string> = {
    fauxBold: 'true', fauxItalic: 'true', horizontalScale: '0.5', verticalScale: '0.5', baselineShift: '6', tsume: '0.5', leading: '99', autoLeading: 'true', ligature: 'true', kerning: '40',
    digitSet: 'DigitSet.ARABIC_DIGITS', fontCapsOption: 'FontCapsOption.FONT_ALL_CAPS', fontBaselineOption: 'FontBaselineOption.FONT_FAUXED_SUPERSCRIPT', autoKernType: 'AutoKernType.OPTICAL_KERN',
    applyFill: 'false', applyStroke: 'true', strokeWidth: '3', strokeOverFill: 'false', lineJoinType: 'LineJoinType.LINE_JOIN_ROUND', baselineDirection: 'BaselineDirection.BASELINE_VERTICAL_ROTATED',
    noBreak: 'true', font: '"Georgia-Bold"', fontSize: '33', fillColor: '[1, 0, 0]', tracking: '40',
  };
  const typed: Record<string, keyof TextDocument['runs'][number]> = { font: 'font', fontSize: 'size', fillColor: 'fill', tracking: 'tracking' };
  withRun(corpusDoc('motion-example-80'), (run) => {
    const failures: string[] = [];
    const members = Object.keys(values);
    for (let i = 0; i < members.length; i += TEXT_IDS.length) {
      const batch = members.slice(i, i + TEXT_IDS.length).map((m, j) => ({ m, id: TEXT_IDS[j] as string }));
      run.s.edit(`${FIND} ${TEXT_IDS.map((id) => onDoc(id, `d.text = ${JSON.stringify(textDoc(run.snapshot.doc, id).text)}; p.setValue(d); d = p.value;`)).join(' ')}
        ${batch.map(({ m, id }) => onDoc(id, `d.characterRange(2, 4).${m} = ${values[m] as string};`)).join(' ')}`);
      const r = ingest(run);
      for (const { m, id } of batch) {
        const said = r.items.filter((x) => x.code === 'HUMAN_NOT_TYPED' && x.at === `${id} /doc`);
        if (m in typed) {
          const runs = textDoc(r.doc, id).runs;
          if (JSON.stringify(changesOf(r, id)) !== JSON.stringify([`leaf ${id}/doc`]) || said.length > 0) failures.push(`${m} on ${id}: ${JSON.stringify(changesOf(r, id))} ${said.map((x) => x.message).join('; ')}`);
          else if (!runs.some((x) => x.start === 2 && x.end === 4 && x[typed[m] as 'size'] !== undefined)) failures.push(`${m} on ${id}: runs ${JSON.stringify(runs)}`);
        } else if (said.length !== 1 || !new RegExp(`\\b${m}\\b`).test(said[0]?.message ?? '') || changesOf(r, id).some((c) => !c.startsWith('untyped '))) {
          failures.push(`${m} on ${id}: ${JSON.stringify(changesOf(r, id))} ${said.map((x) => x.message).join('; ')}`);
        }
      }
    }
    assert.deepEqual(failures, []);
  });
});

test('F-caps-small-swapped: a human\'s small caps is the document\'s caps SMALL, and all small caps, which the IR cannot say, a row that keeps the old caps', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    run.s.edit(`${FIND} ${onDoc(HOME_ID, 'd.fontCapsOption = FontCapsOption.FONT_SMALL_CAPS;')}`);
    const small = ingest(run);
    noErrors(small);
    assert.deepEqual(changesOf(small, HOME_ID), [`leaf ${HOME_ID}/doc`]);
    assert.equal(textDoc(small.doc, HOME_ID).caps, 'SMALL');
    assert.deepEqual(rows(small), []);
    run.s.edit(`${FIND} ${onDoc(HOME_ID, 'd.fontCapsOption = FontCapsOption.FONT_ALL_SMALL_CAPS;')}`);
    const allSmall = ingest(run);
    assert.deepEqual(rows(allSmall), [`${HOME_ID} /doc`]);
    assert.equal(textDoc(allSmall.doc, HOME_ID).caps, textDoc(run.snapshot.doc, HOME_ID).caps);
  });
});

test('F-justify-list-one-short: a human\'s justification, each of the seven, reads at /doc and the document holds its index', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const names = ['LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT', 'FULL_JUSTIFY_LASTLINE_RIGHT', 'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL'];
    const was = textDoc(run.snapshot.doc, HOME_ID).justification;
    names.forEach((name, index) => {
      run.s.edit(`${FIND} ${onDoc(HOME_ID, `d.justification = ParagraphJustification.${name};`)}`);
      const r = ingest(run);
      assert.deepEqual(changesOf(r, HOME_ID), index === was ? [] : [`leaf ${HOME_ID}/doc`], name);
      assert.equal(textDoc(r.doc, HOME_ID).justification, index, name);
      assert.deepEqual(rows(r).filter((x) => x.startsWith(HOME_ID)), [], name);
    });
  });
});

test('F-sameattr-first-element: a fill on the tail of an unchanged text that differs from its own at one channel reads, and so does a resolution factor that differs past its first', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    // Home is white: [0, 1, 1] differs at the first channel alone, [1, 0, 1] and [1, 1, 0] past it
    for (const fill of [[0, 1, 1], [1, 0, 1], [1, 1, 0]]) {
      run.s.edit(`${FIND} ${onDoc(HOME_ID, `d.text = 'Home'; p.setValue(d); d = p.value; d.characterRange(2, 4).fillColor = ${JSON.stringify(fill)};`)}`);
      const r = ingest(run);
      assert.deepEqual(changesOf(r, HOME_ID), [`leaf ${HOME_ID}/doc`], JSON.stringify(fill));
      assert.deepEqual(textDoc(r.doc, HOME_ID).runs.map((x) => [x.start, x.end, x.fill]), [[0, 2, [1, 1, 1]], [2, 4, fill]], JSON.stringify(fill));
    }
    const { id, name } = run.s.export(run.dir).export.comps[0] as ExportComp;
    run.s.edit(`${FIND} ${onDoc(HOME_ID, `d.text = 'Home'; p.setValue(d); d = p.value;`)} compBy(${JSON.stringify(name)}).resolutionFactor = [1, 2];`);
    const r = ingest(run);
    assert.deepEqual(rows(r), [`${id} settings/resolutionFactor`]);
  });
});

test('F-final-cr-guard-newline: a human\'s run on a text that ends in a paragraph break reads, and lints clean', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    run.s.edit(`${FIND} ${onDoc(HOME_ID, `d.text = 'Title\\r'; p.setValue(d); d = p.value; d.characterRange(0, 2).fontSize = 33;`)}`);
    const r = ingest(run);
    noErrors(r);
    assert.deepEqual(rows(r, 'INGEST_LINT'), []);
    assert.deepEqual(changesOf(r, HOME_ID), [`leaf ${HOME_ID}/doc`]);
    assert.deepEqual(textDoc(r.doc, HOME_ID).runs.map((x) => [x.start, x.end, x.size]), [[0, 2, 33], [2, 5, 20]]);
  });
});

test('F-spatial-continuous-from-temporal: a lone flip of any flag on a built spatial key reads as the keys of that track', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    const pos = child(child(pick(run, (l) => l.identity.token === 'aeb:fig:12:40').props, 'ADBE Transform Group'), 'ADBE Position');
    const n = pos.keys?.length ?? 0;
    assert.ok(n >= 2, 'Fab\'s Position is keyed');
    const at = n > 2 ? 2 : 1;
    const ae = (pos.keys?.[at - 1]?.ae ?? {}) as Record<string, unknown>;
    const flips: [string, string][] = [
      ['setSpatialContinuousAtKey', 'spatialContinuous'], ['setSpatialAutoBezierAtKey', 'spatialAutoBezier'], ['setTemporalContinuousAtKey', 'temporalContinuous'],
    ];
    for (const [verb, flag] of flips) {
      run.s.edit(`${FIND} var p = layerBy('aeb:fig:12:40').property('ADBE Transform Group').property('ADBE Position'); p.${verb}(${at}, ${String(ae[flag] !== true)});`);
      const r = ingest(run);
      assert.deepEqual(changesOf(r, 'fig:12:40'), ['keys fig:12:40/transform/position'], `${flag} to ${String(ae[flag] !== true)}`);
      run.s.edit(`${FIND} var p = layerBy('aeb:fig:12:40').property('ADBE Transform Group').property('ADBE Position'); p.${verb}(${at}, ${String(ae[flag] === true)});`);
      assert.deepEqual(changesOf(ingest(run), 'fig:12:40'), [], `${flag} back`);
    }
  });
});

test('exempt audit, boxAutoFitPolicy: a human\'s fit policy on a fitted box reads at /doc, every one of AE\'s, the document holds it, and the merge holds it: beside next\'s text (P3-73), or in a conflict on the box that carries it', () => {
  const FIT = 'fig:90:22';
  const policies: [string, string][] = [['HEIGHT_PRECISE_BOUNDS', 'HEIGHT_PRECISE_BOUNDS'], ['HEIGHT_BASELINE', 'HEIGHT_BASELINE'], ['NONE', 'NONE']];
  withRun(kitchenDoc(), (run) => {
    for (const [policy, name] of policies) {
      run.s.edit(`${FIND} ${onDoc(FIT, `d.boxAutoFitPolicy = BoxAutoFitPolicy.${policy};`)}`);
      const r = ingest(run);
      assert.deepEqual(changesOf(r, FIT), [`leaf ${FIT}/doc`], policy);
      assert.equal(textDoc(r.doc, FIT).box?.autoFit, name, policy);
      const next = structuredClone(run.snapshot.doc);
      textDoc(next, FIT).text = 'Box fit, typo fixed';
      // the human's box and next's text are members apart (P3-73): next's text lands, the human's policy stands, and nothing is a conflict
      const m = merge(run.snapshot.doc, r.doc, next);
      const entry = m.doc.merge?.changed[`${FIT}/doc`];
      assert.deepEqual([entry?.ae, entry?.next, entry?.result, entry?.other], [true, true, 'next', undefined], `${policy}: the merge says the human changed this document`);
      assert.ok(!m.items.some((i) => i.level === 'conflict'), `${policy}: no conflict`);
      assert.deepEqual(m.items.filter((i) => i.code === 'TEXT_MEMBERS_MERGED' && i.at === `${FIT}/doc`).map((i) => i.data), [{ ae: ['box'], next: ['text'] }], policy);
      assert.deepEqual([textDoc(m.doc, FIT).box?.autoFit, textDoc(m.doc, FIT).text], [name, 'Box fit, typo fixed'], `${policy}: the human's policy beside next's text`);
      // next's box too is one member changed on both sides, one conflict (11.3): next's document wins and the marker carries AE's, policy and all, which --prefer ae keeps
      const boxed = structuredClone(next);
      textDoc(boxed, FIT).box = { ...(textDoc(boxed, FIT).box as NonNullable<TextDocument['box']>), vAlign: 'CENTER' };
      const both = merge(run.snapshot.doc, r.doc, boxed);
      const conflict = both.doc.merge?.changed[`${FIT}/doc`];
      assert.equal(conflict?.result, 'next', policy);
      assert.ok(both.items.some((i) => i.code === 'MERGE_CONFLICT' && i.at === `${FIT}/doc`), `${policy}: and says what it did not keep`);
      assert.equal((conflict?.other as { k: TextDocument } | undefined)?.k.box?.autoFit, name, `${policy}: the conflict carries the human's policy`);
      const kept = merge(run.snapshot.doc, r.doc, boxed, { prefer: 'ae' });
      assert.equal(textDoc(kept.doc, FIT).box?.autoFit, name, `${policy}: --prefer ae keeps it, for the update to write`);
      const alone = merge(run.snapshot.doc, r.doc, run.snapshot.doc);
      assert.equal(textDoc(alone.doc, FIT).box?.autoFit, name, `${policy}: a next that leaves the text alone keeps the human's policy with no conflict`);
      assert.ok(!alone.items.some((i) => i.level === 'conflict'), policy);
    }
    run.s.edit(`${FIND} ${onDoc(FIT, 'd.boxAutoFitPolicy = BoxAutoFitPolicy.HEIGHT_CURSOR;')}`);
    assert.deepEqual(changesOf(ingest(run), FIT), [], 'back to the build\'s policy');
  });
});

test('section 6, a broken expression is seen: the ingest says each expression AE evaluates to an error at warn, on a built layer and a human\'s, and an untouched build says none', () => {
  withRun(corpusDoc('motion-example-80'), (run) => {
    assert.deepEqual(rows(ingest(run), 'EXPRESSION_ERROR'), []);
    run.s.edit(`${FIND} layerBy('aeb:fig:12:12').property('ADBE Transform Group').property('ADBE Position').expression = 'thisComp.layer("Header bar").transform.position';
      var c = compBy('Card'), s = c.layers.addShape(); s.name = 'Human shape'; s.property('ADBE Transform Group').property('ADBE Opacity').expression = 'thisComp.layer("Nobody").transform.opacity';`);
    const runs = ingest(run);
    noErrors(runs);
    assert.deepEqual(rows(runs, 'EXPRESSION_ERROR').filter((x) => x.startsWith(HOME_ID)), [], 'an expression that runs says nothing');
    const human = runs.items.filter((i) => i.code === 'EXPRESSION_ERROR');
    assert.equal(human.length, 1);
    assert.ok(human[0]?.level === 'warn' && /"Human shape"/.test(human[0].message) && /layer named .Nobody. is missing/.test(human[0].message), human[0]?.message ?? 'no row');
    assert.match(human[0]?.at ?? '', /^ae:\S+ ADBE Transform Group\/ADBE Opacity$/);
    run.s.edit(`${FIND} layerBy('aeb:fig:12:11').remove();`);
    const broken = ingest(run);
    noErrors(broken);
    const row = broken.items.find((i) => i.code === 'EXPRESSION_ERROR' && i.at === `${HOME_ID} ADBE Transform Group/ADBE Position`);
    assert.equal(row?.level, 'warn');
    assert.match(row?.message ?? '', /"Header title" in comp "Header" ADBE Transform Group > ADBE Position: [^]*layer named .Header bar. is missing/);
    assert.ok((row?.message ?? '').includes('\u2019. \rError: layer named'), 'the row holds AE\'s text as it came, its lone \\r included (p57): report.md folds it, report.json keeps it');
    assert.deepEqual((row?.data as { expression?: string } | undefined)?.expression, 'thisComp.layer("Header bar").transform.position');
  });
});

test('F-rifx-comp-is-layer-name: a human\'s stops on the kitchen, by a preset as edit-kitchen does on AE, read on the stream of that layer in its comp, and the document holds them', () => {
  const GRAD = 'fig:90:12';
  withRun(kitchenDoc(), (run) => {
    const preset = path.join(run.dir, 'human-stops.ffx');
    writeFileSync(preset, genFfx(HUMAN_STOPS, 'fill'));
    // the fake kitchen reads false style rows untouched (its style leaves are not p53's), so only the stops are read here
    const stops = (r: ReadExportResult): string[] => r.changes.filter((c) => c.pointer.endsWith('/stops')).map((c) => `${c.kind} ${c.id} ${c.pointer}`);
    assert.deepEqual(stops(ingest(run)), []);
    run.s.edit(`${FIND} var l = layerBy('aeb:${GRAD}'), g = l.property('ADBE Root Vectors Group').property(1).property('ADBE Vectors Group'), i, paint = null;
      for (i = 1; i <= g.numProperties; i++) { if (g.property(i).matchName === 'ADBE Vector Graphic - G-Fill') { paint = g.property(i); } }
      l.containingComp.openInViewer(); app.executeCommand(2004); paint.selected = true; l.applyPreset(new File(${JSON.stringify(realToVirtual(preset))})); app.executeCommand(2004);`);
    const r = ingest(run);
    assert.deepEqual(stops(r), [`stops ${GRAD} /contents/0/items/1/stops`]);
    assert.deepEqual(r.uncompared.filter((u) => u.id === GRAD), [], 'every stream of it joined its paint');
    const items = (layerIn(r.doc, GRAD) as unknown as { contents: { items: { stops?: unknown }[] }[] }).contents[0]?.items;
    assert.deepEqual(items?.[1]?.stops, HUMAN_STOPS);
  });
});
