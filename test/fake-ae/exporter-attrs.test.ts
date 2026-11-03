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

function withSession(ir: AeirProject, f: (s: FakeSession, dir: string, tmp: string) => void): void {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-attrs-'));
  try {
    const res = buildAe(ir, { out: path.join(tmp, 'handoff', 'home-01'), stateDir: path.join(tmp, '.aeb'), buildId: BUILD, aeTarget: '26.5', assetRoot: tmp, planner: null, force: true });
    const s = new FakeSession({ appVersion: '26.5', failOnViolation: false });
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
