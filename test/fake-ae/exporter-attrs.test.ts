// What the exporter sends beyond its first contract (P3-35, P3-36, P3-39): every attribute AE reports, each only where it differs from what p49 read at AE's default, the
// project's comps walked or not, and a root that says which build it is. An untouched export holds none of the new fields but the ones a build moves.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EXPORT_DEFAULTS } from '../../src/ae/export-defaults.ts';
import { buildAe } from '../../src/build/index.ts';
import { validate, validateContract, type Snapshot } from '../../src/ir/index.ts';
import type { AeirProject, ExportComp, ExportDoc, ExportLayer, ExportMarker, PropertyGroup, RawProperty } from '../../src/ir/types.ts';
import { readExport } from '../../src/roundtrip/index.ts';
import { readEntry, CORPUS_DIR } from '../roundtrip/corpus.ts';
import { FakeSession } from './session.ts';
import { REPO } from './test-helpers.ts';

const doc = (name: string): AeirProject => readEntry(path.join(CORPUS_DIR, `${name}.json.gz`)).snapshot.doc;
const BUILD = '01JBEXP0RTER00000000000000';

function withSession(ir: AeirProject, f: (s: FakeSession, dir: string, tmp: string) => void, o: { appVersion?: string; aeTarget?: string } = {}): void {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-attrs-'));
  try {
    const res = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: BUILD, aeTarget: o.aeTarget ?? '26.5', assetRoot: tmp, planner: null, force: true });
    const s = new FakeSession({ appVersion: o.appVersion ?? '26.5', failOnViolation: false });
    s.build(res.dir);
    f(s, res.dir, tmp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

const all = (e: ExportDoc): ExportLayer[] => e.comps.flatMap((c) => c.layers);
const FIND = `
  function layerBy(t) {
    var i, j, c;
    for (i = 1; i <= app.project.numItems; i++) {
      c = app.project.item(i);
      if (!(c instanceof CompItem)) { continue; }
      for (j = 1; j <= c.numLayers; j++) { if (c.layer(j).comment.split('\\r')[0].split('\\n')[0] === t) { return c.layer(j); } }
    }
    return null;
  }
  function compBy(n) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === n) { return app.project.item(i); } }
    return null;
  }`;

/** Every text document of an export, static or keyed, with the layer that holds it. */
function textValues(e: ExportDoc): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const walk = (g: PropertyGroup | RawProperty): void => {
    if ('children' in g) for (const c of g.children) walk(c);
    else if (g.type === 'TextDocument') {
      if (g.value !== undefined) out.push(g.value as Record<string, unknown>);
      for (const k of g.keys ?? []) out.push(k.v as Record<string, unknown>);
    }
  };
  for (const l of all(e)) walk(l.props);
  return out;
}

test('the defaults live in one table on each side, and the two agree', () => {
  const prelude = readFileSync(path.join(REPO, 'runtime', 'src', 'export', '00-prelude.jsx'), 'utf8');
  const text = /AEB\.X\.ATTRS = (\{[\s\S]*?\n\});/.exec(prelude)?.[1] as string;
  const table = new Function(`return ${text};`)() as Record<string, [string, unknown, string?][]>;
  const onExporter = Object.fromEntries(Object.entries(table).map(([section, rows]) => [section, Object.fromEntries(rows.map((r) => [r[0], r[1]]))]));
  assert.deepEqual(onExporter, EXPORT_DEFAULTS);
});

test('the 25 members of a character range are all read: the four every run sends and the table\'s, the list p49 measured', () => {
  const p49 = JSON.parse(readFileSync(path.join(REPO, 'probes', 'results', '26.5-mac', 'p49_attrs.json'), 'utf8')) as { run_writes: { attr: string; first_run: { t: string }; second_run: { t: string; v: unknown }; whole_range: { t: string } }[] };
  const perRun = [...new Set(p49.run_writes.filter((r) => r.whole_range.t === 'undefined' && r.second_run.t !== 'undefined').map((r) => r.attr))];
  const sent = [...Object.keys(EXPORT_DEFAULTS.run), 'font', 'fontSize', 'fillColor', 'tracking'];
  assert.deepEqual(perRun.filter((a) => !sent.includes(a)), [], 'what p49 read per run and the exporter does not');
  assert.equal(sent.length, 25);
});

test('an untouched export sends none of the new fields but the ones a build moves, and an export with no such field reads as it did', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    const e = s.export(dir).export;
    assert.deepEqual(validateContract('ExportDoc', e), []);
    const keys = (o: object, known: string[]): string[] => Object.keys(o).filter((k) => !known.includes(k));
    assert.deepEqual([...new Set(all(e).flatMap((l) => keys(l.flags, ['enabled', 'shy', 'guide', 'locked', 'solo', 'label', 'blend', 'parent', 'matte', 'inPoint', 'outPoint', 'startTime', 'stretch', 'collapse', 'motionBlur', 'dimensionsSeparated'])))], ['timeRemapEnabled'], 'a build writes a time remap, and nothing else on the table');
    assert.deepEqual(e.comps.flatMap((c) => keys(c.settings, ['width', 'height', 'fps', 'duration', 'bgColor', 'workArea', 'hideShyLayers'])), []);
    assert.deepEqual([...new Set(textValues(e).flatMap((t) => keys(t['ae'] as object, ['justification', 'autoLeading', 'pointText', 'composedLineCount', 'baselineLocs', 'fontCapsOption', 'fontObject'])))], []);
  });
});

test('P3-36: a camera or a light exports blend NORMAL, and what it does not have stays out, with no throw', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`${FIND} var c = compBy('Home'); c.layers.addCamera('Cam', [50, 50]); c.layers.addLight('Lamp', [50, 50]);`);
    const e = s.export(dir).export;
    assert.deepEqual(validateContract('ExportDoc', e), []);
    for (const name of ['Cam', 'Lamp']) {
      const l = all(e).find((x) => x.identity.name === name) as ExportLayer;
      assert.equal(l.flags.blend, 'NORMAL');
      assert.equal(l.flags.autoOrient, 'CAMERA_OR_POINT_OF_INTEREST', 'it reads, and it differs');
      for (const f of ['threeDLayer', 'threeDPerChar', 'quality', 'samplingQuality', 'frameBlendingType', 'preserveTransparency', 'effectsActive', 'audioEnabled', 'timeRemapEnabled']) assert.ok(!(f in l.flags), f);
    }
    assert.ok(!JSON.stringify(e.comps).includes('"undefined"'));
  });
});

test('P3-36, replay [1]: a human camera or light ingests: a null stands for it, at blend NORMAL, and the document validates', () => {
  withSession(doc('motion-example-80'), (s, dir, tmp) => {
    const read = <T>(file: string): T => JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as T;
    assert.ok(tmp.length > 0);
    const snapshot = read<Snapshot>('snapshot.json');
    s.edit(`${FIND} var c = compBy('Home'); c.layers.addCamera('Cam', [50, 50]); c.layers.addLight('Lamp', [50, 50]);`);
    const r = readExport(snapshot.doc, read<ExportDoc>('expected.export.json'), s.export(dir).export);
    assert.deepEqual(validate(r.doc, 'ae'), []);
    assert.deepEqual(r.doc.comps.flatMap((c) => c.layers).filter((l) => ['Cam', 'Lamp'].includes(l.name)).map((l) => [l.kind, l.blend]), [['null', 'NORMAL'], ['null', 'NORMAL']].reverse());
  });
});

test('P3-39: layer attributes, comp settings, marker and mask attributes go out where they moved, each under AE\'s name', () => {
  withSession(doc('ui-card-80'), (s, dir) => {
    const before = s.export(dir).export;
    const layer = all(before).find((l) => l.flags.matte === null && l.source?.kind === 'shape') as ExportLayer;
    const masked = all(before).find((l) => l.props.children.some((c) => c.mn === 'ADBE Mask Parade' && (c as PropertyGroup).children.length > 0)) as ExportLayer;
    const compName = before.comps[0]?.name as string;
    s.edit(`${FIND}
      var l = layerBy(${JSON.stringify(layer.identity.token)}), c = compBy(${JSON.stringify(compName)}), m = layerBy(${JSON.stringify(masked.identity.token)}).property('ADBE Mask Parade').property(1);
      l.threeDLayer = true; l.preserveTransparency = true; l.effectsActive = false; l.audioEnabled = false; l.quality = LayerQuality.DRAFT; l.samplingQuality = LayerSamplingQuality.BICUBIC;
      l.frameBlendingType = FrameBlendingType.PIXEL_MOTION; l.autoOrient = AutoOrientType.ALONG_PATH;
      c.motionBlur = true; c.frameBlending = true; c.pixelAspect = 2; c.shutterAngle = 90; c.shutterPhase = -45; c.displayStartTime = 10; c.dropFrame = true; c.resolutionFactor = [2, 2];
      c.preserveNestedFrameRate = true; c.preserveNestedResolution = true; c.renderer = 'ADBE Calder'; c.motionBlurSamplesPerFrame = 32; c.motionBlurAdaptiveSampleLimit = 256;
      m.rotoBezier = true; m.maskFeatherFalloff = MaskFeatherFalloff.FFO_LINEAR; m.maskMotionBlur = MaskMotionBlur.OFF;
      var v = new MarkerValue('note', 'ch', 'http://x', 'tgt', 'cue'); v.eventCuePoint = false;
      l.property('ADBE Marker').setValueAtTime(1, v);`);
    const e = s.export(dir).export;
    assert.deepEqual(validateContract('ExportDoc', e), []);
    const l = all(e).find((x) => x.identity.token === layer.identity.token) as ExportLayer;
    const { threeDLayer, preserveTransparency, effectsActive, audioEnabled, quality, samplingQuality, frameBlendingType, autoOrient } = l.flags;
    assert.deepEqual({ threeDLayer, preserveTransparency, effectsActive, audioEnabled, quality, samplingQuality, frameBlendingType, autoOrient }, { threeDLayer: true, preserveTransparency: true, effectsActive: false, audioEnabled: false, quality: 'DRAFT', samplingQuality: 'BICUBIC', frameBlendingType: 'PIXEL_MOTION', autoOrient: 'ALONG_PATH' });
    const { width: _w, height: _h, fps: _f, duration: _d, bgColor: _b, workArea: _a, hideShyLayers: _s, ...settings } = (e.comps[0] as ExportComp).settings;
    assert.deepEqual(settings, { motionBlur: true, frameBlending: true, pixelAspect: 2, shutterAngle: 90, shutterPhase: -45, displayStartTime: 10, dropFrame: true, resolutionFactor: [2, 2], preserveNestedFrameRate: true, preserveNestedResolution: true, renderer: 'ADBE Calder', motionBlurSamplesPerFrame: 32, motionBlurAdaptiveSampleLimit: 256 });
    const attrs = ((all(e).find((x) => x.identity.token === masked.identity.token) as ExportLayer).props.children.find((c) => c.mn === 'ADBE Mask Parade') as PropertyGroup).children[0] as PropertyGroup;
    assert.deepEqual(attrs.attrs, { maskMode: attrs.attrs?.maskMode, inverted: false, locked: false, rotoBezier: true, maskFeatherFalloff: 'FFO_LINEAR', maskMotionBlur: 'OFF' });
    const marker = ((l.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty).value as ExportMarker[]).find((m) => m.comment === 'note') as ExportMarker;
    const { chapter, url, frameTarget, cuePointName, eventCuePoint } = marker;
    assert.deepEqual({ chapter, url, frameTarget, cuePointName, eventCuePoint }, { chapter: 'ch', url: 'http://x', frameTarget: 'tgt', cuePointName: 'cue', eventCuePoint: false });
  });
});

test('P3-39: a document\'s members go out where they moved, and all 25 of a run through its range, under AE\'s names, with leading and kerning read where a number was written', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    const before = s.export(dir).export;
    const text = all(before).find((l) => l.source?.kind === 'text') as ExportLayer;
    s.edit(`${FIND}
      var p = layerBy(${JSON.stringify(text.identity.token)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value;
      d.fauxBold = true; d.fauxItalic = true; d.horizontalScale = 0.8; d.verticalScale = 1.2; d.tsume = 0.5; d.firstLineIndent = 20; d.startIndent = 3; d.endIndent = 4;
      d.fontCapsOption = FontCapsOption.FONT_ALL_CAPS; d.fontBaselineOption = FontBaselineOption.FONT_FAUXED_SUPERSCRIPT; d.ligature = true; d.autoHyphenate = false; d.digitSet = DigitSet.HINDI_DIGITS;
      d.direction = ParagraphDirection.DIRECTION_RIGHT_TO_LEFT; d.leadingType = LeadingType.JAPANESE_LEADING_TYPE; d.lineJoinType = LineJoinType.LINE_JOIN_ROUND; d.noBreak = true;
      p.setValue(d);`);
    const ae = (textValues(s.export(dir).export).find((t) => t['text'] === textOf(text)) as Record<string, unknown>)['ae'] as Record<string, unknown>;
    assert.deepEqual([ae['fauxBold'], ae['fauxItalic'], ae['horizontalScale'], ae['verticalScale'], ae['tsume'], ae['firstLineIndent'], ae['startIndent'], ae['endIndent']], [true, true, 0.8, 1.2, 0.5, 20, 3, 4]);
    assert.deepEqual([ae['allCaps'], ae['smallCaps'], ae['superscript'], ae['subscript']], [true, undefined, true, undefined]);
    assert.deepEqual([ae['ligature'], ae['autoHyphenate'], ae['digitSet'], ae['direction'], ae['leadingType'], ae['lineJoinType'], ae['noBreak']], [true, false, 'HINDI_DIGITS', 'DIRECTION_RIGHT_TO_LEFT', 'JAPANESE_LEADING_TYPE', 'LINE_JOIN_ROUND', true]);
    s.edit(`${FIND}
      var p = layerBy(${JSON.stringify(text.identity.token)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value;
      d.fauxBold = false; d.horizontalScale = 1; d.fontCapsOption = FontCapsOption.FONT_NORMAL_CAPS; d.fontBaselineOption = FontBaselineOption.FONT_NORMAL_BASELINE;
      d.characterRange(0, 2).fauxBold = true; d.characterRange(0, 2).horizontalScale = 1.5; d.characterRange(0, 2).noBreak = true; d.characterRange(0, 2).digitSet = DigitSet.ARABIC_DIGITS;
      d.characterRange(2, 3).kerning = 50; d.characterRange(2, 3).leading = 77; d.characterRange(2, 3).fontCapsOption = FontCapsOption.FONT_SMALL_CAPS; d.characterRange(2, 3).fontBaselineOption = FontBaselineOption.FONT_FAUXED_SUBSCRIPT;
      p.setValue(d);`);
    const runs = (textValues(s.export(dir).export).find((t) => t['text'] === textOf(text)) as Record<string, unknown>)['runs'] as Record<string, unknown>[];
    const pick = (r: Record<string, unknown>, ...f: string[]): unknown[] => f.map((k) => r[k]);
    assert.deepEqual(pick(runs[0] as Record<string, unknown>, 'start', 'end', 'fauxBold', 'horizontalScale', 'noBreak', 'digitSet'), [0, 2, true, 1.5, true, 'ARABIC_DIGITS']);
    assert.deepEqual(pick(runs[1] as Record<string, unknown>, 'start', 'end', 'kerning', 'leading', 'autoLeading', 'autoKernType', 'fontCapsOption', 'fontBaselineOption'), [2, 3, 50, 77, false, 'NO_AUTO_KERN', 'FONT_SMALL_CAPS', 'FONT_FAUXED_SUBSCRIPT']);
  });
});

const textOf = (l: ExportLayer): unknown => ((l.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup).children.find((c) => c.mn === 'ADBE Text Document') as RawProperty).value !== undefined ? (((l.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup).children.find((c) => c.mn === 'ADBE Text Document') as RawProperty).value as { text: string }).text : undefined;

test('a text of one style holds no runs, an unwritten leading or kerning splitting nothing', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    const texts = textValues(s.export(dir).export);
    assert.ok(texts.length > 0);
    assert.deepEqual(texts.filter((t) => (t['runs'] as unknown[]).length > 0).map((t) => t['text']), [], 'this document has no styled runs');
  });
});

test('P3-35: identity.copyOf and a comp\'s copyOf stand in the schema as ignored fields, since real exports from the first exporter hold them', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    const e = s.export(dir).export;
    (all(e)[0] as ExportLayer).identity.copyOf = 'aeb:fig:12:21';
    (e.comps[0] as ExportComp).copyOf = 'aeb:fig:12:1';
    assert.deepEqual(validateContract('ExportDoc', e), []);
  });
});

test('every comp in the project goes out, walked or not', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`app.project.items.addComp('Nobody shows me', 100, 100, 1, 2, 30);`);
    const e = s.export(dir).export;
    assert.ok(e.comps.every((c) => e.projectComps?.some((p) => p.itemId === c.itemId && p.name === c.name)));
    assert.ok(e.projectComps?.some((p) => p.name === 'Nobody shows me' && !e.comps.some((c) => c.itemId === p.itemId)));
  });
});

const OTHER_BUILD = `var i, m, p, v; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem) { m = app.project.item(i).markerProperty; v = m.keyValue(1); p = v.getParameters(); p.buildId = 'OTHERBUILD'; v.setParameters(p); m.setValueAtTime(m.keyTime(1), v); } }`;

test('P3-35: a comment makes a comp a root only where it has no marker: one naming another build is no root, whatever its comment holds', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    const first = s.export(dir).export;
    assert.equal(first.rootsBy, 'marker');
    s.edit(`${FIND} ${OTHER_BUILD} compBy('Home').openInViewer();`);
    const e = s.export(dir).export;
    assert.equal(e.rootsBy, 'active', 'no comp is a root of this build');
    assert.equal(e.buildId, 'OTHERBUILD', 'and the id goes out as the project holds it, which an ingest and a verify refuse');
    assert.match(JSON.stringify(s.fake.log), /no comp holds build 01JBEXP0RTER00000000000000, so the active comp Home stands in, and this project holds build OTHERBUILD/);
  });
});

test('P3-35: with no root and no active comp the exporter stops, and NO_COMP names the build the project does hold', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(OTHER_BUILD);
    (s.fake._app as unknown as { _project: { _activeItem: unknown } })._project._activeItem = null;
    const evidence = path.join(dir, 'EVIDENCE');
    assert.throws(() => s.export(dir), /EXPORT_MISSING/);
    assert.match(JSON.stringify(s.fake.log), /NO_COMP: no comp holds build 01JBEXP0RTER00000000000000 and this project holds build OTHERBUILD: open the project of build 01JBEXP0RTER00000000000000 and run its exporter again/);
    assert.ok(evidence.length > 0);
  });
});

test('P3-35, replay [0]: the exporter of build B on the project of build A ends refused, with nothing touched in After Effects', async () => {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-attrs-'));
  try {
    const ir = doc('motion-example-80');
    const a = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBAAAAAAAAAAAAAAAAAAAAAA', aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const changed = structuredClone(ir);
    (changed.comps[0]?.layers.find((l) => l.id === 'fig:12:21') as { opacity: unknown }).opacity = { k: 37 };
    const b = buildAe(changed, { out: path.join(tmp, 'handoff', 'home-02'), stateDir: path.join(tmp, '.aeb'), buildId: '01JBBBBBBBBBBBBBBBBBBBBBBB', aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const s = new FakeSession({ appVersion: '26.5', failOnViolation: false });
    s.build(a.dir);
    s.edit(`${FIND} compBy('Home').openInViewer();`);
    const x = s.export(b.dir);
    assert.equal(x.export.buildId, '01JBAAAAAAAAAAAAAAAAAAAAAA', 'what the project holds, and not the exporter\'s own');
    mkdirSync(path.join(b.dir, 'EVIDENCE'), { recursive: true });
    const out = path.join(b.dir, 'EVIDENCE', path.basename(x.file));
    writeFileSync(out, (s.fake._vfs.readFile(x.file) as Buffer));
    const cli = (args: string[]): { status: number | null; out: string } => {
      const r = spawnSync(process.execPath, [path.join(REPO, 'bin', 'aeb.js'), ...args], { cwd: tmp, encoding: 'utf8', env: { ...process.env, AEB_DEV: '1' } });
      return { status: r.status, out: `${r.stdout}${r.stderr}` };
    };
    for (const args of [['ae', 'ingest', out, '-o', path.join(tmp, 'work', 'x.ae.aeir.json')], ['motion', 'verify', b.dir, '-o', path.join(tmp, 'work2')]]) {
      const r = cli(args);
      assert.equal(r.status, 1, r.out);
    }
    assert.match(readFileSync(path.join(tmp, 'work', 'report.md'), 'utf8'), /BUILD_ID_MISMATCH/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});

// Group F of the second attack (docs/dev-notes/phase3-review/attack-2): what the exporter reads of an edit only AE can make, through the real exporter. mutate.ts moves
// ExportDoc values downstream of the exporter and spells AE's values itself, so none of this can live there.

const HOME = 'aeb:fig:12:12';
const TEXTS = [HOME, 'aeb:fig:12:31', 'aeb:fig:12:32'];
const byToken = (e: ExportDoc, t: string): ExportLayer => all(e).find((l) => l.identity.token === t) as ExportLayer;
const docOf = (l: ExportLayer): Record<string, unknown> => (((l.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup).children.find((c) => c.mn === 'ADBE Text Document') as RawProperty).value) as Record<string, unknown>;
const runsOf = (d: Record<string, unknown>): Record<string, unknown>[] => (d['runs'] ?? []) as Record<string, unknown>[];
const spansOf = (d: Record<string, unknown>): number[][] => runsOf(d).map((r) => [r['start'] as number, r['end'] as number]);
/** A text set fresh, so nothing of an earlier range stands (the fake, like AE, drops ranges with the text), then `body` on its document `d`, then set. */
const onText = (token: string, text: string, body: string): string => `(function () {
  var p = layerBy(${JSON.stringify(token)}).property('ADBE Text Properties').property('ADBE Text Document'), d = p.value;
  d.text = ${JSON.stringify(text)}; p.setValue(d); d = p.value; ${body} p.setValue(d);
}());`;
const prelude = readFileSync(path.join(REPO, 'runtime', 'src', 'export', '00-prelude.jsx'), 'utf8');
const ENUM_LISTS = new Function(`return ${/AEB\.X\.ENUMS = (\{[\s\S]*?\n\});/.exec(prelude)?.[1] as string};`)() as Record<string, string[]>;
const RUN_ROWS = (new Function(`return ${/AEB\.X\.ATTRS = (\{[\s\S]*?\n\});/.exec(prelude)?.[1] as string};`)() as Record<string, [string, unknown, string?][]>)['run'] as [string, unknown, string?][];

/**
 * A value for every member of a character range, one step from AE's default and from what a build writes on every character (tolerance.ts RUN_WRITTEN: leading,
 * autoLeading false, kerning 0, its caps and baseline shift, its stroke), as an ES3 literal and as the export holds it. Literals, never the code's own table.
 */
const RANGE_VALUES: Record<string, { es3: string; out: unknown; as?: string }> = {
  fauxBold: { es3: 'true', out: true }, fauxItalic: { es3: 'true', out: true }, horizontalScale: { es3: '0.5', out: 0.5 }, verticalScale: { es3: '0.5', out: 0.5 },
  baselineShift: { es3: '6', out: 6 }, tsume: { es3: '0.5', out: 0.5 }, leading: { es3: '99', out: 99 }, autoLeading: { es3: 'true', out: true }, ligature: { es3: 'true', out: true },
  kerning: { es3: '40', out: 40 }, digitSet: { es3: 'DigitSet.ARABIC_DIGITS', out: 'ARABIC_DIGITS' }, fontCapsOption: { es3: 'FontCapsOption.FONT_ALL_CAPS', out: 'FONT_ALL_CAPS' },
  fontBaselineOption: { es3: 'FontBaselineOption.FONT_FAUXED_SUPERSCRIPT', out: 'FONT_FAUXED_SUPERSCRIPT' }, autoKernType: { es3: 'AutoKernType.OPTICAL_KERN', out: 'OPTICAL_KERN' },
  applyFill: { es3: 'false', out: false }, applyStroke: { es3: 'true', out: true }, strokeWidth: { es3: '3', out: 3 }, strokeOverFill: { es3: 'false', out: false },
  lineJoinType: { es3: 'LineJoinType.LINE_JOIN_ROUND', out: 'LINE_JOIN_ROUND' }, baselineDirection: { es3: 'BaselineDirection.BASELINE_VERTICAL_ROTATED', out: 'BASELINE_VERTICAL_ROTATED' },
  noBreak: { es3: 'true', out: true },
  font: { es3: '"Georgia-Bold"', out: 'Georgia-Bold' }, fontSize: { es3: '33', out: 33, as: 'size' }, fillColor: { es3: '[1, 0, 0]', out: [1, 0, 0], as: 'fill' }, tracking: { es3: '40', out: 40 },
};

/** The runs a range [a, b) of an 11 character text splits into. */
const partition = (a: number, b: number): number[][] => [[0, a], [a, b], [b, 11]].filter(([x, y]) => (y as number) > (x as number));

test('F-run-merge-reverse-key: every member of a character range goes out on any range of a text, head, middle, tail or last character alone, and the runs split exactly there', () => {
  assert.deepEqual(Object.keys(RANGE_VALUES).sort(), [...Object.keys(EXPORT_DEFAULTS.run), 'font', 'fontSize', 'fillColor', 'tracking'].sort(), 'the 25 members');
  const ranges: [number, number][] = [[0, 5], [3, 8], [6, 11], [10, 11]];
  withSession(doc('motion-example-80'), (s, dir) => {
    const failures: string[] = [];
    for (const [member, v] of Object.entries(RANGE_VALUES)) {
      const name = v.as ?? member;
      const fallback = (EXPORT_DEFAULTS.run as Record<string, unknown>)[member];
      for (let i = 0; i < ranges.length; i += TEXTS.length) {
        const batch = ranges.slice(i, i + TEXTS.length).map((r, j) => ({ r, token: TEXTS[j] as string }));
        s.edit(`${FIND} ${batch.map(({ r, token }) => onText(token, 'Hello world', `d.characterRange(${r[0]}, ${r[1]}).${member} = ${v.es3};`)).join('\n')}`);
        const e = s.export(dir).export;
        for (const { r, token } of batch) {
          const d = docOf(byToken(e, token));
          const at = `${member} on [${r[0]}, ${r[1]}) of ${token}`;
          if (JSON.stringify(spansOf(d)) !== JSON.stringify(partition(r[0], r[1]))) {
            failures.push(`${at}: runs ${JSON.stringify(spansOf(d))}`);
            continue;
          }
          for (const run of runsOf(d)) {
            const got = run[name] ?? (name in run ? run[name] : fallback);
            const over = run['start'] === r[0];
            if (over !== (JSON.stringify(got) === JSON.stringify(v.out))) failures.push(`${at}: the run [${String(run['start'])}, ${String(run['end'])}) holds ${name} ${JSON.stringify(got)}`);
          }
        }
      }
    }
    assert.deepEqual(failures, []);
  });
});

test('F-run-merge-reverse-key: a text of 1,024 characters, every 8th bold, goes out as its 256 runs', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    s.edit(`${FIND} ${onText(HOME, 'a'.repeat(1024), 'var i; for (i = 0; i < 1024; i += 8) { d.characterRange(i, i + 1).fauxBold = true; }')}`);
    const d = docOf(byToken(s.export(dir).export, HOME));
    assert.equal(runsOf(d).length, 256);
    assert.deepEqual(spansOf(d).slice(0, 3), [[0, 1], [1, 8], [8, 9]]);
    assert.ok(runsOf(d).every((r) => (r['fauxBold'] === true) === ((r['start'] as number) % 8 === 0)));
  });
});

/** FontCapsOption by AE's name to the IR's caps, written here by hand: a swap or a drop in the exporter's table fails it. */
const CAPS: Record<string, string> = { FONT_NORMAL_CAPS: 'NORMAL', FONT_SMALL_CAPS: 'SMALL', FONT_ALL_CAPS: 'ALL', FONT_ALL_SMALL_CAPS: 'ALL_SMALL' };
const JUSTIFY = ['LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT', 'FULL_JUSTIFY_LASTLINE_RIGHT', 'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL'];

test('F-caps-small-swapped: each of the four caps options goes out as its IR caps and its AE name, on a document and on a tail range', () => {
  assert.deepEqual(Object.keys(CAPS).sort(), [...(ENUM_LISTS['FontCapsOption'] as string[])].sort());
  withSession(doc('motion-example-80'), (s, dir) => {
    for (const [option, caps] of Object.entries(CAPS)) {
      s.edit(`${FIND} ${onText(HOME, 'Hello world', `d.fontCapsOption = FontCapsOption.${option};`)} ${onText('aeb:fig:12:31', 'Hello world', `d.characterRange(6, 11).fontCapsOption = FontCapsOption.${option};`)}`);
      const e = s.export(dir).export;
      const d = docOf(byToken(e, HOME));
      assert.deepEqual([d['caps'], (d['ae'] as Record<string, unknown>)['fontCapsOption']], [caps, option], option);
      const tail = docOf(byToken(e, 'aeb:fig:12:31'));
      if (option === 'FONT_NORMAL_CAPS') assert.deepEqual(runsOf(tail), [], 'the build wrote normal caps on every character');
      else assert.deepEqual(runsOf(tail).map((r) => [r['start'], r['end'], r['fontCapsOption'] ?? 'FONT_NORMAL_CAPS']), [[0, 6, 'FONT_NORMAL_CAPS'], [6, 11, option]], option);
    }
  });
});

test('F-justify-list-one-short: each of the seven justifications goes out as its index, both ends included, and its AE name', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    JUSTIFY.forEach((name, index) => {
      s.edit(`${FIND} ${onText(HOME, 'Hello world', `d.justification = ParagraphJustification.${name};`)}`);
      const d = docOf(byToken(s.export(dir).export, HOME));
      assert.deepEqual([d['justification'], (d['ae'] as Record<string, unknown>)['justification']], [index, name], name);
    });
  });
});

test('F-sameattr-first-element: an array member that differs at one index alone goes out: a resolution factor, and a tail range\'s fill at each channel', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    const name = s.export(dir).export.comps[0]?.name as string;
    for (const factor of [[1, 2], [2, 1], [2, 2]]) {
      s.edit(`${FIND} compBy(${JSON.stringify(name)}).resolutionFactor = ${JSON.stringify(factor)};`);
      assert.deepEqual((s.export(dir).export.comps.find((c) => c.name === name)?.settings as unknown as Record<string, unknown>)['resolutionFactor'], factor);
    }
    for (const fill of [[0, 1, 1], [1, 0, 1], [1, 1, 0]]) {
      s.edit(`${FIND} ${onText(HOME, 'Hello world', `d.fillColor = [1, 1, 1]; p.setValue(d); d = p.value; d.characterRange(6, 11).fillColor = ${JSON.stringify(fill)};`)}`);
      const d = docOf(byToken(s.export(dir).export, HOME));
      assert.deepEqual(runsOf(d).map((r) => [r['start'], r['end'], r['fill']]), [[0, 6, [1, 1, 1]], [6, 11, fill]], JSON.stringify(fill));
    }
  });
});

test('F-characterrange-gate-24-4: the runs go out on AE 24.3, and on 24.2, where no characterRange stands, the text says its runs went unread', () => {
  for (const [appVersion, aeTarget] of [['24.3', '26.5'], ['24.3x55', '24.3'], ['24.4', '26.5']] as const) {
    withSession(doc('motion-example-80'), (s, dir) => {
      s.edit(`${FIND} ${onText(HOME, 'Hello world', 'd.characterRange(6, 11).fontSize = 33;')}`);
      const d = docOf(byToken(s.export(dir).export, HOME));
      assert.deepEqual(runsOf(d).map((r) => [r['start'], r['end'], r['size']]), [[0, 6, 20], [6, 11, 33]], appVersion);
      assert.equal((d['ae'] as Record<string, unknown>)['runsUnread'], undefined, appVersion);
    }, { appVersion, aeTarget });
  }
  withSession(doc('motion-example-80'), (s, dir) => {
    const d = docOf(byToken(s.export(dir).export, HOME));
    assert.ok(!('runs' in d), 'no runs list: [] would say the text has one style');
    assert.match(String((d['ae'] as Record<string, unknown>)['runsUnread']), /24\.3/);
  }, { appVersion: '24.2', aeTarget: '24.0' });
});

test('F-silhouette-spelling-fix: every blending mode the IR knows goes out by its own name, and the exporter\'s lists hold the IR\'s', () => {
  const enums = JSON.parse(readFileSync(path.join(REPO, 'src', 'ir', 'enums.json'), 'utf8')) as Record<string, { ae: string }[]>;
  const modes = (enums['blendingMode'] as { ae: string }[]).map((m) => m.ae);
  assert.deepEqual([...(ENUM_LISTS['BlendingMode'] as string[])].sort(), [...modes].sort(), 'BlendingMode');
  assert.deepEqual([...(ENUM_LISTS['MaskMode'] as string[])].sort(), (enums['maskMode'] as { ae: string }[]).map((m) => m.ae).sort(), 'MaskMode');
  for (const [list, table] of [['ParagraphJustification', 'justification'], ['TrackMatteType', 'trackMatte']] as const) {
    const missing = (enums[table] as { ae: string }[]).map((m) => m.ae).filter((n) => !(ENUM_LISTS[list] as string[]).includes(n));
    assert.deepEqual(missing, [], list);
  }
  withSession(doc('motion-example-80'), (s, dir) => {
    const tokens = all(s.export(dir).export).filter((l) => l.identity.token.startsWith('aeb:') && l.flags.blend !== undefined).map((l) => l.identity.token);
    assert.ok(tokens.length >= 4);
    const wrong: string[] = [];
    for (let i = 0; i < modes.length; i += tokens.length) {
      const batch = modes.slice(i, i + tokens.length).map((m, j) => ({ m, token: tokens[j] as string }));
      s.edit(`${FIND} ${batch.map(({ m, token }) => `layerBy(${JSON.stringify(token)}).blendingMode = BlendingMode.${m};`).join(' ')}`);
      const e = s.export(dir).export;
      for (const { m, token } of batch) if (byToken(e, token).flags.blend !== m) wrong.push(`${m}: ${String(byToken(e, token).flags.blend)}`);
    }
    assert.deepEqual(wrong, []);
  });
});

test('F-final-cr-guard-newline: every run of a text that ends in a paragraph break ends before it', () => {
  withSession(doc('motion-example-80'), (s, dir) => {
    for (const [text, a, b] of [['Title\r', 0, 2], ['Title\r', 3, 5], ['a\rb\r', 2, 3], ['two\rlines\r', 4, 9]] as const) {
      s.edit(`${FIND} ${onText(HOME, text, `d.characterRange(${a}, ${b}).fauxBold = true;`)}`);
      const d = docOf(byToken(s.export(dir).export, HOME));
      assert.ok(runsOf(d).length >= 2, JSON.stringify(text));
      assert.ok(runsOf(d).every((r) => (r['end'] as number) <= text.length - 1), `${JSON.stringify(text)}: ${JSON.stringify(spansOf(d))}`);
      assert.equal(runsOf(d).at(-1)?.['end'], text.length - 1);
    }
  });
});

test('F-spatial-continuous-from-temporal: each key flag goes out as its own, set where the others hold the opposite, on a spatial track and a plain one', () => {
  const leafOf = (l: ExportLayer, mn: string): RawProperty => ((l.props.children.find((c) => c.mn === 'ADBE Transform Group') as PropertyGroup).children.find((c) => c.mn === mn) as RawProperty);
  // key 2 of three, each case what AE allows: auto Bezier forces continuity on, roving stands on a middle key
  const cases: { set: string; want: Record<string, boolean> }[] = [
    { set: 'p.setTemporalContinuousAtKey(2, true); p.setSpatialContinuousAtKey(2, false);', want: { temporalContinuous: true, spatialContinuous: false } },
    { set: 'p.setTemporalContinuousAtKey(2, false); p.setSpatialContinuousAtKey(2, true);', want: { temporalContinuous: false, spatialContinuous: true } },
    { set: 'p.setTemporalAutoBezierAtKey(2, false); p.setTemporalContinuousAtKey(2, false); p.setSpatialAutoBezierAtKey(2, true);', want: { temporalAutoBezier: false, spatialAutoBezier: true } },
    { set: 'p.setSpatialAutoBezierAtKey(2, false); p.setTemporalAutoBezierAtKey(2, true);', want: { temporalAutoBezier: true, temporalContinuous: true, spatialAutoBezier: false } },
    { set: 'p.setTemporalContinuousAtKey(2, false); p.setTemporalAutoBezierAtKey(2, false); p.setSpatialContinuousAtKey(2, false); p.setRovingAtKey(2, true);', want: { roving: true, temporalContinuous: false, temporalAutoBezier: false, spatialContinuous: false } },
  ];
  withSession(doc('motion-example-80'), (s, dir) => {
    for (const c of cases) {
      s.edit(`${FIND} var L = layerBy(${JSON.stringify(HOME)}), p = L.property('ADBE Transform Group').property('ADBE Position'), v, o = L.property('ADBE Transform Group').property('ADBE Opacity');
        while (p.numKeys > 0) { p.removeKey(1); } v = p.value; p.setValueAtTime(0, v); p.setValueAtTime(1, [v[0] + 50, v[1] + 20, v[2]]); p.setValueAtTime(2, [v[0] + 90, v[1], v[2]]); ${c.set}
        while (o.numKeys > 0) { o.removeKey(1); } o.setValueAtTime(0, 0); o.setValueAtTime(1, 50); o.setValueAtTime(2, 100); ${c.set.replace(/p\.set(Spatial\w+|Roving)AtKey\([^)]*\);/g, '').replace(/p\./g, 'o.')}`);
      const l = byToken(s.export(dir).export, HOME);
      const key = (leafOf(l, 'ADBE Position').keys as unknown as { ae: Record<string, unknown> }[])[1]?.ae as Record<string, unknown>;
      for (const [flag, v] of Object.entries(c.want)) assert.equal(key[flag], v, `${c.set} ${flag}`);
      const plain = (leafOf(l, 'ADBE Opacity').keys as unknown as { ae: Record<string, unknown> }[])[1]?.ae as Record<string, unknown>;
      for (const flag of ['temporalContinuous', 'temporalAutoBezier']) if (flag in c.want) assert.equal(plain[flag], c.want[flag], `Opacity ${c.set} ${flag}`);
      assert.deepEqual(['spatialContinuous', 'spatialAutoBezier', 'roving', 'tanIn', 'tanOut'].filter((f) => f in plain), [], 'Opacity carries no spatial flag');
    }
  });
});

test('exempt audit, boxAutoFitPolicy: each fit policy of a box goes out by the IR\'s name in box.autoFit and by AE\'s in ae.boxAutoFitPolicy, a build\'s HEIGHT as HEIGHT_CURSOR', async () => {
  const { kitchenDoc } = await import('../fixtures/ir/build-kitchen.ts');
  const policies: Record<string, string> = { NONE: 'NONE', HEIGHT_CURSOR: 'HEIGHT', HEIGHT_PRECISE_BOUNDS: 'HEIGHT_PRECISE_BOUNDS', HEIGHT_BASELINE: 'HEIGHT_BASELINE' };
  assert.deepEqual(Object.keys(policies).sort(), [...(ENUM_LISTS['BoxAutoFitPolicy'] as string[])].sort());
  withSession(kitchenDoc(), (s, dir) => {
    const built = docOf(byToken(s.export(dir).export, 'aeb:fig:90:22'));
    assert.deepEqual([(built['box'] as Record<string, unknown>)['autoFit'], (built['ae'] as Record<string, unknown>)['boxAutoFitPolicy']], ['HEIGHT', 'HEIGHT_CURSOR'], 'what a build writes for Figma\'s auto height');
    for (const [policy, name] of Object.entries(policies)) {
      s.edit(`${FIND} (function () { var p = layerBy('aeb:fig:90:22').property('ADBE Text Properties').property('ADBE Text Document'), d = p.value; d.boxAutoFitPolicy = BoxAutoFitPolicy.${policy}; p.setValue(d); }());`);
      const d = docOf(byToken(s.export(dir).export, 'aeb:fig:90:22'));
      assert.deepEqual([(d['box'] as Record<string, unknown>)['autoFit'], (d['ae'] as Record<string, unknown>)['boxAutoFitPolicy']], [name, policy], policy);
    }
  });
});

test('section 6, a broken expression is seen: an enabled expression goes out with what AE says of it once it has run, its error where it fails and nothing where it runs', () => {
  const pos = (e: ExportDoc, token: string): RawProperty => ((byToken(e, token).props.children.find((c) => c.mn === 'ADBE Transform Group') as PropertyGroup).children.find((c) => c.mn === 'ADBE Position') as RawProperty);
  withSession(doc('motion-example-80'), (s, dir) => {
    assert.deepEqual(all(s.export(dir).export).flatMap((l) => JSON.stringify(l.props).includes('expressionError') ? [l.identity.token] : []), [], 'an untouched build holds no expression error');
    // Header title names Header bar, a layer of its own comp; Card title names one no comp holds
    s.edit(`${FIND} layerBy('aeb:fig:12:12').property('ADBE Transform Group').property('ADBE Position').expression = 'thisComp.layer("Header bar").transform.position';
      layerBy('aeb:fig:12:31').property('ADBE Transform Group').property('ADBE Position').expression = 'thisComp.layer("Nobody").transform.position';
      var off = layerBy('aeb:fig:12:32').property('ADBE Transform Group').property('ADBE Position'); off.expression = 'thisComp.layer("Nobody").transform.position'; off.expressionEnabled = false;`);
    const e = s.export(dir).export;
    assert.deepEqual(validateContract('ExportDoc', e), []);
    assert.equal(pos(e, HOME).expressionError, undefined, 'an expression that runs says nothing');
    assert.match(String(pos(e, 'aeb:fig:12:31').expressionError), /^Expression disabled\. Error at line 1 in property .Position. of layer \d+ \(.Card title.\) in comp .Card.\. \rError: layer named .Nobody. is missing/, 'with the lone \\r AE puts between its two sentences (p57)');
    assert.deepEqual([pos(e, 'aeb:fig:12:32').expressionOff, pos(e, 'aeb:fig:12:32').expressionError], ['thisComp.layer("Nobody").transform.position', undefined], 'a switched-off expression runs nothing, so it says nothing');
    // p55: the layer an expression named goes, and the expression stays, enabled, and fails
    s.edit(`${FIND} layerBy('aeb:fig:12:11').remove();`);
    assert.match(String(pos(s.export(dir).export, HOME).expressionError), /layer named .Header bar. is missing/);
  });
});
