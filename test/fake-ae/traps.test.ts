// Every trap of test/fake-ae/traps.json, each exercised by a small ES3 script run in a fresh fake AE, with the
// measured wording and numbers asserted where the probe suite recorded them (probes/ae-26.5-macos/REPORT.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readAepBuffer } from '../../src/ae/rifx.ts';
import { decodePng } from '../../src/ae/png.ts';
import { FakeAe } from './host.ts';
import { HERE, REPO, snippet as run, TINY } from './test-helpers.ts';
import type { FakeAeOptions } from './types.ts';
import { realToVirtual } from './vfs.ts';

const TRAPS = JSON.parse(readFileSync(path.join(HERE, 'traps.json'), 'utf8')) as {
  traps: { id: string; evidence: string; fake: string; behavior: string }[];
  violations: { code: string }[];
};
const hit = new Set<string>();
const vio = new Set<string>();

function snippet(src: string, opts: FakeAeOptions = {}): { value: unknown; error: string | null; fake: FakeAe } {
  const r = run(src, opts);
  for (const id of Object.keys(r.fake.log.traps)) hit.add(id);
  for (const v of r.fake.log.violations) vio.add(v.code);
  assert.deepEqual(r.fake.log.internalErrors, [], 'the fake itself threw');
  return r;
}

const V = (real: string): string => JSON.stringify(realToVirtual(real));
const PRESET = (name: string): string => V(path.join(TINY, 'presets', name));
const PROBE_DATA = path.join(REPO, 'probes', 'ae-26.5-macos', 'data');

// Common prelude: one comp, one shape layer, and a helper that turns a throw into its text.
const SETUP = `
var comp = app.project.items.addComp('C', 400, 300, 1, 4, 30);
var shape = comp.layers.addShape();
var root = shape.property('ADBE Root Vectors Group');
function T(fn) { try { var v = fn(); return v === undefined ? 'ok' : v; } catch (e) { return 'ERR ' + e.toString(); } }
function E(s, i) { return new KeyframeEase(s, i); }
`;
const AE = 'After Effects error: ';

test('stale-reference: references under an indexed group die when a sibling is added; re-fetch by index works', () => {
  const { value, fake } = snippet(`${SETUP}
    var g1 = root.addProperty('ADBE Vector Group');
    var contents = g1.property('ADBE Vectors Group');
    var fill = contents.addProperty('ADBE Vector Graphic - Fill');
    root.addProperty('ADBE Vector Group');
    ({ group: T(function () { return g1.name; }), contents: T(function () { return contents.numProperties; }),
       fill: T(function () { return fill.matchName; }), valid: isValid(fill), rootStill: root.numProperties,
       refetched: root.property(1).property('ADBE Vectors Group').property(1).matchName })`);
  assert.deepEqual(value, {
    group: 'ERR ReferenceError: Object is invalid', contents: 'ERR ReferenceError: Object is invalid',
    fill: 'ERR ReferenceError: Object is invalid', valid: false, rootStill: 2, refetched: 'ADBE Vector Graphic - Fill',
  });
  assert.ok((fake.log.traps['stale-reference'] ?? 0) >= 3);
});

test('preset-nothing-selected, preset-layer-only, preset-fill-leaf: the two failure signatures and the Fill leaf', () => {
  const { value } = snippet(`${SETUP}
    var g = root.addProperty('ADBE Vector Group');
    g.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Rect');
    g.property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - G-Fill');
    comp.openInViewer();
    app.executeCommand(2004);
    var n0 = comp.numLayers;
    shape.applyPreset(new File(${PRESET('a2.ffx')}));
    var nothing = [n0, comp.numLayers, comp.layer(1).name, comp.selectedProperties.length];
    app.executeCommand(2004);
    shape.selected = true;
    var g0 = root.numProperties;
    shape.applyPreset(new File(${PRESET('a2.ffx')}));
    var g = root.property(root.numProperties);
    var layerOnly = [g0, root.numProperties, g.name, g.property('ADBE Vectors Group').property(1).matchName];
    app.executeCommand(2004);
    shape.selected = true;
    var leaf = T(function () { shape.applyPreset(new File(${PRESET('e7_fill_leaf.ffx')})); });
    var last = root.property(root.numProperties).property('ADBE Vectors Group').property(1).matchName;
    ({ nothing: nothing, layerOnly: layerOnly, leaf: leaf, leafAppended: last, groups: root.numProperties })`);
  assert.deepEqual(value, {
    nothing: [1, 2, 'Shape Layer 2', 1],
    layerOnly: [1, 2, 'Group 2', 'ADBE Vector Graphic - G-Fill'],
    leaf: `ERR Error: ${AE}internal verification failure, sorry! {unexpected match name searched for in group}`,
    leafAppended: 'ADBE Vector Graphic - Fill',
    groups: 3,
  });
});

test('preset-raw-template, grad-colors-untouched-absent: placeholders are ignored; untouched streams are not saved; stops come back sorted', () => {
  const fake = new FakeAe();
  const out = realToVirtual(path.join(REPO, 'tmp-fake-ae-never-written'));
  fake._vfs.mkdir(out);
  fake.run({
    file: '/fake-ae-snippet/s.jsx',
    label: 'snippet',
    text: `${SETUP}
      function paint(name) {
        var l = comp.layers.addShape(); l.name = name;
        var g = l.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
        g.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Rect');
        return g.property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - G-Fill');
      }
      comp.openInViewer();
      var raw = paint('L_raw'); app.executeCommand(2004); raw.selected = true;
      comp.layer(1).applyPreset(new File(${PRESET('f0_raw.ffx')}));
      var uns = paint('L_unsorted'); app.executeCommand(2004); uns.property('ADBE Vector Grad Colors').selected = true;
      comp.layer(1).applyPreset(new File(${V(path.join(PROBE_DATA, 'l2_unsorted.ffx'))}));
      paint('L_untouched');
      app.project.save(new File(${JSON.stringify(out)} + '/g.aep'));`,
  });
  for (const id of Object.keys(fake.log.traps)) hit.add(id);
  assert.deepEqual(fake.log.uncaught, []);
  const saved = fake._vfs.readFile(`${out}/g.aep`);
  assert.ok(saved);
  const g = readAepBuffer(saved).gradients;
  assert.deepEqual(g['L_raw'], { keyed: false, stops: null });
  assert.deepEqual(g['L_untouched'], { keyed: false, stops: null });
  // l2_unsorted.ffx lists position 1 first; AE re-sorts (measured p02 L2)
  assert.deepEqual(g['L_unsorted']?.stops?.color.map((c) => c.pos), [0, 1]);
  assert.deepEqual(g['L_unsorted']?.stops?.color[0]?.rgb, [0, 0.85, 1]);
  assert.ok((fake.log.traps['preset-raw-template'] ?? 0) >= 1);
  assert.ok((fake.log.traps['grad-colors-untouched-absent'] ?? 0) >= 2);
});

test('grad-colors-no-value: value, setValue and expression throw the measured NO_VALUE error; addKey works', () => {
  const { value } = snippet(`${SETUP}
    var gf = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - G-Fill');
    var c = gf.property('ADBE Vector Grad Colors');
    ({ type: c.propertyValueType === PropertyValueType.NO_VALUE, value: T(function () { return c.value; }), set: T(function () { c.setValue(1); }),
       expr: T(function () { c.expression = 'value'; }), addKey: T(function () { c.addKey(0.5); return c.numKeys; }) })`);
  const nv = `ERR Error: ${AE}Can not get or set a value from this property (matchname is “ADBE Vector Grad Colors”). This property’s propertyValueType is PropertyValueType.NO_VALUE.`;
  assert.deepEqual(value, { type: true, value: nv, set: nv, expr: `ERR Error: ${AE}Can not set expression or expressionEnabled on this property.`, addKey: 1 });
});

test('dash-hidden: Dashes children throw until addProperty names them; the count stays 7; returned objects stay valid', () => {
  const { value } = snippet(`${SETUP}
    var st = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - Stroke');
    var d = st.property('ADBE Vector Stroke Dashes');
    var before = d.numProperties;
    var hidden = T(function () { d.property('ADBE Vector Stroke Dash 1').setValue(10); });
    var pd = d.addProperty('ADBE Vector Stroke Dash 1'); var pg = d.addProperty('ADBE Vector Stroke Gap 1'); var po = d.addProperty('ADBE Vector Stroke Offset');
    pd.setValue(10); pg.setValue(5); po.setValue(-5);
    ({ before: before, after: d.numProperties, hidden: hidden, read: [d.property(1).value, d.property(2).value, d.property(7).value],
       canAdd: d.canAddProperty('ADBE Vector Stroke Dash 3') })`);
  assert.deepEqual(value, {
    before: 7, after: 7,
    hidden: `ERR Error: ${AE}Can not “set value” with this property, because the property or a parent property is hidden.`,
    read: [10, 5, -5], canAdd: true,
  });
});

test('ease-linear-to-bezier, linear-reassert-discards-ease: the ease converts LINEAR; a LINEAR re-assert wipes it and fails the run', () => {
  const { value, fake } = snippet(`${SETUP}
    var op = shape.property('ADBE Transform Group').property('ADBE Opacity');
    op.setValuesAtTimes([0, 1, 3], [0, 100, 50]);
    var lin = [op.keyInTemporalEase(2)[0].speed, op.keyOutTemporalEase(2)[0].speed, op.keyOutTemporalEase(2)[0].influence];
    op.setTemporalEaseAtKey(2, [E(0, 33)], [E(0, 33)]);
    var after = [op.keyInInterpolationType(2) === KeyframeInterpolationType.BEZIER, op.keyOutTemporalEase(2)[0].influence, op.keyTemporalAutoBezier(2)];
    op.setInterpolationTypeAtKey(2, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);
    ({ lin: lin, after: after, reassert: [op.keyInTemporalEase(2)[0].speed, op.keyInTemporalEase(2)[0].influence] })`);
  assert.deepEqual(value, { lin: [100, -25, 16.667], after: [true, 33, false], reassert: [100, 16.667] });
  assert.equal(fake.log.violations[0]?.code, 'LINEAR_REASSERT_AFTER_EASE');
  assert.ok((fake.log.traps['ease-linear-to-bezier'] ?? 0) >= 1);
  assert.ok((fake.log.traps['linear-reassert-discards-ease'] ?? 0) >= 1);
});

test('ease-arity: 1 KeyframeEase for OneD, spatial, COLOR and SHAPE, 3 for layer Scale (measured messages)', () => {
  const { value } = snippet(`${SETUP}
    var tr = shape.property('ADBE Transform Group');
    var op = tr.property('ADBE Opacity'); op.setValuesAtTimes([0, 1], [0, 100]);
    var sc = tr.property('ADBE Scale'); sc.setValuesAtTimes([0, 1], [[0, 0, 100], [100, 100, 100]]);
    var fc = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - Fill').property('ADBE Vector Fill Color');
    fc.setValuesAtTimes([0, 1], [[0, 0, 0, 1], [1, 0.5, 0, 1]]);
    ({ op2: T(function () { op.setTemporalEaseAtKey(1, [E(0, 50), E(0, 50)], [E(0, 50)]); }),
       sc1: T(function () { sc.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); }),
       sc3: T(function () { sc.setTemporalEaseAtKey(1, [E(0, 30), E(0, 40), E(0, 50)], [E(0, 60), E(0, 70), E(0, 80)]); return sc.keyOutTemporalEase(1).length; }),
       out3: T(function () { op.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50), E(0, 50), E(0, 50)]); }),
       color: [fc.keyOutTemporalEase(1)[0].speed, T(function () { fc.setTemporalEaseAtKey(1, [E(0, 50), E(0, 50), E(0, 50), E(0, 50)], [E(0, 50)]); })] })`);
  const msg = (n: number, k: number) => `ERR Error: ${AE}Unable to call “setTemporalEaseAtKey” because of parameter ${n}. Value array does not have ${k} elements.`;
  assert.deepEqual(value, { op2: msg(2, 1), sc1: msg(2, 3), sc3: 3, out3: msg(3, 1), color: [285.099, msg(2, 1)] });
});

test('influence-range: the KeyframeEase constructor refuses 0, 0.01 and 101 with the measured message; speed is unbounded', () => {
  const { value } = snippet(`${SETUP}
    ({ zero: T(function () { return E(0, 0); }), small: T(function () { return E(0, 0.01); }), big: T(function () { return E(0, 101); }),
       hundred: E(0, 100).influence, speeds: [E(-200, 50).speed, E(5000, 50).speed] })`);
  const msg = (v: string) => `ERR Error: ${AE}Unable to call “Constructor” because of parameter 2. Value ${v} out of range 0.1 to 100.`;
  assert.deepEqual(value, { zero: msg('0'), small: msg('0.01'), big: msg('101'), hundred: 100, speeds: [-200, 5000] });
});

test('spatial-negative-speed, spatial-tangent-arity, position-third-element: Position on a 2D layer', () => {
  const { value } = snippet(`${SETUP}
    var pos = shape.property('ADBE Transform Group').property('ADBE Position');
    pos.setValuesAtTimes([0, 2, 4], [[0, 0], [100, 0], [100, 100]]);
    var lin = pos.keyOutTemporalEase(2)[0].speed;
    var t2 = T(function () { pos.setSpatialTangentsAtKey(2, [10, 20], [30, 40]); });
    pos.setSpatialTangentsAtKey(2, [10, 20, 0], [30, 40, 0]);
    pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(-50, 50)]);
    ({ type: pos.propertyValueType === PropertyValueType.ThreeD_SPATIAL, len: pos.value.length, key: pos.keyValue(2), speed: pos.keyOutTemporalEase(1)[0].speed,
       lin: [lin, pos.keyOutTemporalEase(2)[0].speed], t2: t2, tan: [pos.keyInSpatialTangent(2), pos.keyOutSpatialTangent(2)],
       flags: [pos.keySpatialContinuous(1), pos.keySpatialAutoBezier(1)] })`);
  assert.deepEqual(value, {
    // a LINEAR side reads the segment's path length per second: 50 px/s straight, longer once the out tangent bends it
    type: true, len: 3, key: [100, 0, 0], speed: 0, lin: [50, 52.4],
    t2: `ERR Error: ${AE}Unable to call “setSpatialTangentsAtKey” because of parameter 2. Value array does not have 3 elements.`,
    tan: [[10, 20, 0], [30, 40, 0]], flags: [true, false],
  });
});

test('roving-first-key, roving-moves-key: the measured p04 numbers (2 s to 0.7 s, then 83.352 / 44.523 / 36.36 and 19.637)', () => {
  const { value } = snippet(`${SETUP}
    var pos = shape.property('ADBE Transform Group').property('ADBE Position');
    pos.setValuesAtTimes([0, 2, 4], [[0, 0], [100, 0], [100, 100]]);
    var B = KeyframeInterpolationType.BEZIER;
    pos.setInterpolationTypeAtKey(1, B, B); pos.setInterpolationTypeAtKey(2, B, B); pos.setInterpolationTypeAtKey(3, B, B);
    pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(300, 100)]);
    pos.setTemporalEaseAtKey(2, [E(300, 100)], [E(0, 50)]);
    var mid = [pos.valueAtTime(0.5, false)[0], pos.valueAtTime(1, false)[0], pos.valueAtTime(1.5, false)[0]];
    pos.setRovingAtKey(2, true);
    var roving = [pos.keyTime(2), pos.keyRoving(2)];
    pos.setRovingAtKey(2, false);
    var off = [pos.keyInTemporalEase(2)[0].speed, pos.keyInTemporalEase(2)[0].influence, pos.keyOutTemporalEase(2)[0].influence];
    pos.setRovingAtKey(1, true);
    ({ mid: mid, roving: roving, off: off, first: [pos.keyRoving(1), pos.keyOutTemporalEase(1)[0].speed, pos.keyOutTemporalEase(1)[0].influence] })`);
  const v = value as { mid: number[]; roving: [number, boolean]; off: number[]; first: [boolean, number, number] };
  // valueAtTime on the overflowing ease: 46.448 / 50 / 53.553 measured
  assert.deepEqual(v.mid.map((x) => Math.round(x * 100) / 100), [46.45, 50, 53.55]);
  assert.equal(Math.round(v.roving[0] * 1000) / 1000, 0.7);
  assert.equal(v.roving[1], true);
  assert.deepEqual(v.off, [83.352, 44.523, 36.36]);
  assert.deepEqual(v.first.slice(0, 2), [false, 300]);
  assert.ok(Math.abs(v.first[2] - 19.637) < 0.002, `first key out influence ${v.first[2]}`);
});

test('roving-not-spatial: spatial key methods on a OneD property throw the measured error', () => {
  const { value } = snippet(`${SETUP}
    var op = shape.property('ADBE Transform Group').property('ADBE Opacity'); op.setValuesAtTimes([0, 1, 2], [0, 50, 100]);
    [T(function () { op.setRovingAtKey(2, true); }), T(function () { return op.keyInSpatialTangent(1); })]`);
  const msg = `ERR Error: ${AE}This property does not have a spatial PropertyValueType (ThreeD_SPATIAL or TwoD_SPATIAL).`;
  assert.deepEqual(value, [msg, msg]);
});

test('separate-discards-eases, position-hidden-when-joined: keys move to Position_0/_1 as LINEAR and come back LINEAR', () => {
  const { value } = snippet(`${SETUP}
    var tr = shape.property('ADBE Transform Group');
    var pos = tr.property('ADBE Position');
    var joined = T(function () { tr.property('ADBE Position_0').setValue(5); });
    pos.setValuesAtTimes([0, 2, 4], [[0, 0], [100, 0], [100, 100]]);
    pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(10, 60)]);
    pos.dimensionsSeparated = true;
    var px = tr.property('ADBE Position_0');
    var sep = [pos.numKeys, px.numKeys, px.propertyValueType === PropertyValueType.OneD, px.keyOutInterpolationType(1) === KeyframeInterpolationType.LINEAR, px.keyTemporalContinuous(1)];
    var setPos = T(function () { pos.setValue([1, 2]); });
    px.setInterpolationTypeAtKey(1, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
    px.setTemporalEaseAtKey(1, [E(0, 80)], [E(0, 80)]);
    pos.dimensionsSeparated = false;
    ({ joined: joined, sep: sep, setPos: setPos, back: [pos.numKeys, pos.keyOutInterpolationType(1) === KeyframeInterpolationType.LINEAR, pos.keyOutTemporalEase(1)[0].speed, px.numKeys] })`);
  const hidden = `ERR Error: ${AE}Can not “set value” with this property, because the property or a parent property is hidden.`;
  assert.deepEqual(value, { joined: hidden, sep: [0, 3, true, true, true], setPos: hidden, back: [3, true, 50, 0] });
});

test('text-document-hold-only: Source Text keys are HOLD; LINEAR, BEZIER and eases throw the measured errors', () => {
  const { value } = snippet(`${SETUP}
    var t = comp.layers.addText('one');
    var st = t.property('ADBE Text Properties').property('ADBE Text Document');
    var d = st.value; d.text = 'two'; st.setValueAtTime(1, d); st.setValueAtTime(0, st.valueAtTime(0, false));
    ({ n: st.numKeys, hold: st.keyInInterpolationType(1) === KeyframeInterpolationType.HOLD, ease: [st.keyInTemporalEase(1)[0].speed, st.keyInTemporalEase(1)[0].influence],
       bez: T(function () { st.setInterpolationTypeAtKey(1, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER); }),
       setEase: T(function () { st.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); }), at05: st.valueAtTime(0.5, false).text })`);
  assert.deepEqual(value, {
    n: 2, hold: true, ease: [0, 0],
    bez: `ERR Error: ${AE}Invalid interpolation type for this property.`,
    setEase: `ERR Error: ${AE}Can not set temporal ease. BEZIER interpolation required for ease, but not permitted for this property.`,
    at05: 'two',
  });
});

test('addboxtext-two-args, box-text-centred, newline-reads-cr, leading-turns-autoleading-off: the p03 text facts', () => {
  const { value } = snippet(`
    var comp = app.project.items.addComp('p03', 900, 700, 1, 1, 30);
    var bx = comp.layers.addBoxText([300, 150], 'Hxg\\nline two');
    var st = bx.property('ADBE Text Properties').property('ADBE Text Document');
    var d = st.value;
    var created = [d.text.charCodeAt(3), d.boxTextPos, d.boxTextSize, bx.property('ADBE Transform Group').property('ADBE Position').value];
    d.font = 'Helvetica'; d.fontSize = 64; st.setValue(d);
    var a = st.value;
    var auto = [a.autoLeading, a.leading, a.baselineLocs, a.composedLineCount];
    a.leading = 96; st.setValue(a);
    var b = st.value;
    var codes = [];
    var forms = ['a\\nb', 'a\\rb', 'a\\r\\nb', 'a' + String.fromCharCode(3) + 'b', 'a' + String.fromCharCode(0x2028) + 'b'];
    for (var i = 0; i < forms.length; i++) { var x = st.value; x.text = forms[i]; st.setValue(x); var y = st.value; codes.push([y.text.charCodeAt(1), y.composedLineCount]); }
    ({ created: created, auto: auto, set96: [b.autoLeading, b.leading, b.baselineLocs[5] - b.baselineLocs[1]], codes: codes })`);
  const v = value as { created: unknown; auto: [boolean, number, number[], number]; set96: unknown; codes: unknown };
  assert.deepEqual(v.created, [13, [-150, -75], [300, 150], [450, 350, 0]]);
  // measured p03 m_Helvetica_64.box: [-150,-28.98,-36.19,-28.98, -150,47.82,67,47.82], leading 76.8000030517578;
  // the fake's Helvetica AFM advances land within 0.05 px of AE's line widths
  assert.deepEqual([v.auto[0], v.auto[1], v.auto[3]], [true, Math.fround(76.8), 2]);
  const want = [-150, -28.98, -36.19, -28.98, -150, 47.82, 67, 47.82];
  v.auto[2].forEach((x, i) => assert.ok(Math.abs(x - (want[i] as number)) <= 0.05, `baselineLocs[${i}] ${x} vs ${want[i]}`));
  assert.deepEqual(v.set96, [false, 96, 96]);
  assert.deepEqual(v.codes, [[13, 2], [13, 2], [13, 2], [3, 2], [0x2028, 1]]);
});

test('first-baseline-minimum-absolute: 40 and 10 are offsets from the box top, 0 restores ASCENT; absent below 24.6', () => {
  const src = `
    var comp = app.project.items.addComp('p03', 900, 700, 1, 1, 30);
    var st = comp.layers.addBoxText([300, 150], 'Hxg').property('ADBE Text Properties').property('ADBE Text Document');
    var d = st.value; d.font = 'Helvetica'; d.fontSize = 64; st.setValue(d);
    var out = [typeof st.value.boxFirstBaselineAlignmentMinimum];
    if (out[0] !== 'undefined') {
      var mins = [40, 10, 0];
      for (var i = 0; i < mins.length; i++) { var x = st.value; x.boxFirstBaselineAlignmentMinimum = mins[i]; st.setValue(x); var y = st.value; out.push(Math.round((y.baselineLocs[1] - y.boxTextPos[1]) * 100) / 100); }
    }
    out`;
  assert.deepEqual(snippet(src).value, ['number', 40, 10, 46.02]);
  assert.deepEqual(snippet(src, { appVersion: '24.0' }).value, ['undefined']);
});

test('font-substitute-same-run: a missing PostScript name reads back, isSubstitute true, one substitute listed afterwards', () => {
  const { value } = snippet(`
    var comp = app.project.items.addComp('C', 400, 300, 1, 1, 30);
    var st = comp.layers.addText('bogus').property('ADBE Text Properties').property('ADBE Text Document');
    var before = app.fonts.getFontsByPostScriptName('NoSuchFont-BogusPS').length;
    var d = st.value; d.font = 'NoSuchFont-BogusPS'; st.setValue(d); var r = st.value;
    ({ before: before, font: r.font, sub: r.fontObject.isSubstitute, ps: r.fontObject.postScriptName, family: r.fontObject.familyName,
       after: app.fonts.getFontsByPostScriptName('NoSuchFont-BogusPS').length, helvetica: app.fonts.getFontsByPostScriptName('Helvetica')[0].isSubstitute })`);
  assert.deepEqual(value, { before: 0, font: 'NoSuchFont-BogusPS', sub: true, ps: 'NoSuchFont-BogusPS', family: 'NoSuchFont', after: 1, helvetica: false });
});

test('text-setvalue-order: setValue(string) resets every run; TextDocument.text assignment resets that document', () => {
  const { value } = snippet(`
    var comp = app.project.items.addComp('C', 400, 300, 1, 1, 30);
    var st = comp.layers.addText('Hello world').property('ADBE Text Properties').property('ADBE Text Document');
    var d = st.value; d.characterRange(0, 5).fauxBold = true; st.setValue(d);
    var kept = st.value.characterRange(0, 5).fauxBold;
    st.setValue('Hello world');
    var afterString = st.value.characterRange(0, 5).fauxBold;
    var e = st.value; e.characterRange(0, 5).fauxBold = true; e.text = 'Hello there'; st.setValue(e);
    ({ kept: kept, afterString: afterString, afterText: st.value.characterRange(0, 5).fauxBold })`);
  assert.deepEqual(value, { kept: true, afterString: false, afterText: false });
});

test('deselect-all-clears, command-inactive-comp, new-layer-selected: 2004 acts on the active comp only', () => {
  const { value } = snippet(`${SETUP}
    var g = root.addProperty('ADBE Vector Group');
    g.selected = true;
    var before = [shape.selected, comp.selectedLayers.length, comp.selectedProperties.length, app.project.activeItem === null];
    app.executeCommand(2004);
    var inactive = [comp.selectedLayers.length, comp.selectedProperties.length];
    comp.openInViewer();
    app.executeCommand(2004);
    ({ before: before, inactive: inactive, active: [comp.selectedLayers.length, comp.selectedProperties.length], activeItem: app.project.activeItem.name })`);
  assert.deepEqual(value, { before: [true, 1, 1, true], inactive: [1, 1], active: [0, 0], activeItem: 'C' });
});

test('layer-style-command, style-enabled-readonly: 9000..9008 with one layer selected; 9009..9012 do nothing', () => {
  const { value } = snippet(`${SETUP}
    var ls = shape.property('ADBE Layer Styles');
    var names = []; for (var i = 1; i <= ls.numProperties; i++) names.push(ls.property(i).matchName + '=' + ls.property(i).enabled);
    comp.openInViewer(); app.executeCommand(2004);
    app.executeCommand(9000);
    var none = shape.property('ADBE Layer Styles').property('dropShadow/enabled').enabled;
    shape.selected = true;
    app.executeCommand(9000); app.executeCommand(9008); app.executeCommand(9010);
    ls = shape.property('ADBE Layer Styles');
    ({ count: ls.numProperties, start: names.join(','), none: none, ds: ls.property('dropShadow/enabled').enabled, stroke: ls.property('frameFX/enabled').enabled,
       blend: ls.property('ADBE Blend Options Group').enabled, inner: ls.property('innerShadow/enabled').enabled,
       direct: T(function () { ls.property('innerShadow/enabled').enabled = true; }), canAdd: ls.canAddProperty('dropShadow/enabled') })`);
  const v = value as Record<string, unknown>;
  assert.equal(v['count'], 11);
  assert.match(String(v['start']), /^ADBE Blend Options Group=false,dropShadow\/enabled=false,innerShadow\/enabled=false,/);
  assert.deepEqual([v['none'], v['ds'], v['stroke'], v['blend'], v['inner'], v['canAdd']], [false, true, true, true, false, false]);
  assert.match(String(v['direct']), /^ERR Error: After Effects error: Can not set/);
});

test('hide-shy-command-noop: the menu id is negative and does nothing; the property works', () => {
  const { value } = snippet(`${SETUP}
    comp.openInViewer();
    var id = app.findMenuCommandId('Hide Shy Layers');
    app.executeCommand(id);
    var after = comp.hideShyLayers;
    comp.hideShyLayers = true;
    ({ id: id, after: after, prop: comp.hideShyLayers, deselect: app.findMenuCommandId('Deselect All'), missing: app.findMenuCommandId('Trim Paths') })`);
  assert.deepEqual(value, { id: -16580618, after: false, prop: true, deselect: 2004, missing: 0 });
});

test('track-matte-disables-matte, track-matte-self: shared non-adjacent matte, video off, edge cases (p10)', () => {
  const { value } = snippet(`
    var comp = app.project.items.addComp('C', 400, 300, 1, 1, 30);
    var bg = comp.layers.addSolid([1, 1, 1], 'bg', 400, 300, 1);
    var c = comp.layers.addSolid([0, 0.8, 0], 'C', 400, 300, 1);
    var y = comp.layers.addSolid([0, 0, 0], 'Y_dummy', 400, 300, 1);
    var b = comp.layers.addSolid([0, 0, 1], 'B', 100, 200, 1);
    var x = comp.layers.addSolid([0, 0, 0], 'X_dummy', 400, 300, 1);
    var a = comp.layers.addSolid([1, 0, 0], 'A_matte', 200, 100, 1);
    b.setTrackMatte(a, TrackMatteType.ALPHA); c.setTrackMatte(a, TrackMatteType.ALPHA);
    var shared = [b.hasTrackMatte, b.trackMatteLayer.name, c.trackMatteLayer.name, a.isTrackMatte, a.enabled, a.trackMatteType === TrackMatteType.NO_TRACK_MATTE];
    var self = T(function () { b.setTrackMatte(b, TrackMatteType.ALPHA); });
    c.removeTrackMatte();
    var removed = [c.hasTrackMatte, c.trackMatteType === TrackMatteType.ALPHA];
    c.setTrackMatte(null, TrackMatteType.NO_TRACK_MATTE);
    var reset = [c.hasTrackMatte, c.trackMatteType === TrackMatteType.NO_TRACK_MATTE];
    c.trackMatteType = TrackMatteType.ALPHA;
    ({ shared: shared, self: self, removed: removed, reset: reset, legacy: c.trackMatteLayer.name })
    function T(fn) { try { var v = fn(); return v === undefined ? 'ok' : v; } catch (e) { return 'ERR ' + e.toString(); } }`);
  assert.deepEqual(value, {
    shared: [true, 'A_matte', 'A_matte', true, false, true],
    self: `ERR Error: ${AE}Invalid parameters passed to setTrackMatte()`,
    removed: [false, true], reset: [false, true], legacy: 'Y_dummy',
  });
});

test('file-write-pref-off, file-remove-pref-off, folder-create-pref-off: refusals with the preference off, writes with it on', () => {
  const src = `
    var f = new File(Folder.temp.absoluteURI + '/fake-ae-write-test.txt');
    var open = T(function () { return f.open('w'); });
    var left = [f.exists, f.length];
    var rm = T(function () { return f.remove(); });
    var mk = T(function () { return new Folder(Folder.temp.absoluteURI + '/fake-ae-new-folder').create(); });
    var save = T(function () { app.project.save(new File(Folder.temp.absoluteURI + '/fake-ae-save.aep')); return new File(Folder.temp.absoluteURI + '/fake-ae-save.aep').exists; });
    var pref = [app.preferences.havePref('Main Pref Section', 'Pref_SCRIPTING_FILE_NETWORK_SECURITY'), app.preferences.getPrefAsLong('Main Pref Section', 'Pref_SCRIPTING_FILE_NETWORK_SECURITY'),
      app.preferences.havePref('Main Pref Section v2', 'Pref_SCRIPTING_FILE_NETWORK_SECURITY')];
    var wrote = 'n/a';
    if (open === true) { f.encoding = 'UTF-8'; f.lineFeed = 'Unix'; f.write('ok'); f.close(); f.open('r'); wrote = f.read(); f.close(); }
    ({ open: open, left: left, rm: rm, mk: mk, save: save, pref: pref, wrote: wrote })
    function T(fn) { try { var v = fn(); return v === undefined ? 'ok' : v; } catch (e) { return 'ERR ' + e.toString() + ' line ' + e.line; } }`;
  const denied = 'ERR ReferenceError: Permission denied (is Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network enabled?)';
  const off = snippet(src).value as Record<string, unknown>;
  assert.deepEqual(off, { open: `${denied} line 3`, left: [true, 0], rm: `${denied} line 5`, mk: `${denied} line 6`, save: true, pref: [true, 0, false], wrote: 'n/a' });
  const on = snippet(src, { writePref: true }).value as Record<string, unknown>;
  assert.deepEqual(on, { open: true, left: [true, 0], rm: true, mk: true, save: true, pref: [true, 1, false], wrote: 'ok' });
  // no readable preference section: the runtime has to settle the state empirically
  const none = snippet(`[app.preferences.havePref('Main Pref Section', 'Pref_SCRIPTING_FILE_NETWORK_SECURITY'), (function () { try { app.preferences.getPrefAsLong('Main Pref Section', 'Pref_SCRIPTING_FILE_NETWORK_SECURITY'); return 'read'; } catch (e) { return 'threw'; } })()]`, { prefSection: 'none' });
  assert.deepEqual(none.value, [false, 'threw']);
});

test('save-frame-async: the PNG appears a few hundred ms later, decodes at the comp size, 32 bpc is far too dark', () => {
  const fake = new FakeAe();
  const out = realToVirtual(path.join(REPO, 'tmp-fake-ae-frames'));
  fake._vfs.mkdir(out);
  const r = fake.run({
    file: '/fake-ae-snippet/s.jsx',
    label: 'snippet',
    text: `
      var comp = app.project.items.addComp('C', 40, 30, 1, 1, 30); comp.bgColor = [0.5, 0.2, 0.9];
      var f = new File(${JSON.stringify(out)} + '/frame-0.png');
      comp.saveFrameToPng(0, f);
      var now = f.exists;
      $.sleep(400);
      var later = f.exists;
      app.project.bitsPerChannel = 32;
      comp.saveFrameToPng(0, new File(${JSON.stringify(out)} + '/frame-32.png'));
      [now, later]`,
  });
  for (const id of Object.keys(fake.log.traps)) hit.add(id);
  assert.deepEqual(r.value, [false, true]);
  const png8 = decodePng(fake._vfs.readFile(`${out}/frame-0.png`) as Buffer);
  assert.deepEqual([png8.width, png8.height, png8.depth], [40, 30, 8]);
  assert.deepEqual(png8.px8(0, 0), [128, 51, 230, 255]);
  // the end of the run lands every pending frame (all PNGs existed by the end, measured p01)
  const png32 = decodePng(fake._vfs.readFile(`${out}/frame-32.png`) as Buffer);
  assert.equal(png32.depth, 16);
  assert.ok((png32.px8(0, 0)[0] as number) < 20);
});

test('active-item-null, item-name-trim, can-set-value-undefined', () => {
  const { value } = snippet(`${SETUP}
    var f = app.project.items.addFolder('  spaced  ');
    [app.project.activeItem, f.name, typeof shape.property('ADBE Transform Group').property('ADBE Opacity').canSetValue]`);
  assert.deepEqual(value, [null, 'spaced', 'undefined']);
});

test('setvalue-keyed, value-range, time-remap-two-keys', () => {
  const { value } = snippet(`${SETUP}
    var op = shape.property('ADBE Transform Group').property('ADBE Opacity');
    var range = T(function () { op.setValue(120); });
    op.setValuesAtTimes([0, 1], [0, 100]);
    var keyed = T(function () { op.setValue(50); });
    var inner = app.project.items.addComp('Inner', 100, 100, 1, 2, 30);
    var pl = comp.layers.add(inner);
    pl.inPoint = 0.5; pl.outPoint = 1.5;
    pl.timeRemapEnabled = true;
    var tr = pl.property('ADBE Time Remapping');
    ({ range: range, keyed: keyed, remap: [tr.numKeys, tr.keyTime(1), tr.keyValue(1), tr.keyTime(2), tr.keyValue(2)], solid: comp.layers.addSolid([1, 1, 1], 's', 10, 10, 1).canSetTimeRemapEnabled })`);
  assert.deepEqual(value, {
    range: `ERR Error: ${AE}Unable to call “setValue” because of parameter 1. Value 120 out of range 0 to 100.`,
    keyed: `ERR Error: ${AE}Unable to call “setValue” because the property has keyframes. Use setValueAtTime or setValueAtKey.`,
    remap: [2, 0.5, 0.5, 1.5, 1.5],
    solid: false,
  });
});

test('parent-setter-compensates: layer.parent = x keeps the layer in place; setParentWithJump keeps the values', () => {
  const { value } = snippet(`${SETUP}
    function mk(name) { var l = comp.layers.addNull(); l.name = name; return l; }
    var p = mk('P'); p.transform.position.setValue([100, 100]); p.transform.rotation.setValue(30); p.transform.anchorPoint.setValue([0, 0]);
    var a = mk('A'); a.transform.position.setValue([150, 100]); a.transform.anchorPoint.setValue([0, 0]);
    var b = mk('B'); b.transform.position.setValue([150, 100]); b.transform.anchorPoint.setValue([0, 0]);
    a.parent = p;
    b.setParentWithJump(p);
    function r(v) { return Math.round(v * 1000) / 1000; }
    var ap = a.transform.position.value;
    ({ a: [r(ap[0]), r(ap[1]), r(a.transform.rotation.value)], b: [b.transform.position.value[0], b.transform.position.value[1], b.transform.rotation.value], parentName: a.parent.name })`);
  // 50 px along x in comp space is (50 cos 30, -50 sin 30) in the rotated parent's space
  assert.deepEqual(value, { a: [43.301, -25, -30], b: [150, 100, 0], parentName: 'P' });
});

test('one-vertex-shape, unequal-shapes, shape-tangent-lengths: refused or failed', () => {
  const tangents = snippet(`${SETUP}
    var p = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Group').property('ADBE Vector Shape');
    var s = new Shape(); s.vertices = [[0, 0], [10, 0]]; s.inTangents = [[0, 0]]; s.outTangents = [[0, 0], [0, 0]];
    var only = new Shape(); only.vertices = [[0, 0], [10, 0], [10, 10]]; only.closed = false;
    p.setValue(only);
    [T(function () { p.setValue(s); }), p.value.inTangents.length, p.value.closed]`);
  assert.deepEqual(tangents.value, [`ERR Error: ${AE}Unable to call “setValue” because of parameter 1. The Shape vertices, inTangents and outTangents arrays must have the same length.`, 3, false]);
  const one = snippet(`${SETUP}
    var p = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Group').property('ADBE Vector Shape');
    var s = new Shape(); s.vertices = [[0, 0]]; p.setValue(s); p.value.vertices.length`);
  assert.equal(one.value, 1);
  assert.equal(one.fake.log.violations[0]?.code, 'ONE_VERTEX_SHAPE');
  const unequal = snippet(`${SETUP}
    var m = shape.property('ADBE Mask Parade').addProperty('ADBE Mask Atom').property('ADBE Mask Shape');
    var a = new Shape(); a.vertices = [[0, 0], [10, 0], [10, 10], [0, 10]];
    var b = new Shape(); b.vertices = [[0, 0], [10, 0], [5, 10]];
    m.setValuesAtTimes([0, 1], [a, b]); m.numKeys`);
  assert.equal(unequal.value, 2);
  assert.equal(unequal.fake.log.violations[0]?.code, 'UNEQUAL_SHAPE_KEYS');
});

test('stack-overrun: a call deeper than runtime.maxDepth (400) throws InternalError: Stack overrun and fails the run', () => {
  const src = (n: number) => `function down(k) { return k === 0 ? 0 : 1 + down(k - 1); }
    (function () { try { return down(${n}); } catch (e) { return e.name + ': ' + e.message; } })()`;
  const ok = snippet(src(390));
  assert.equal(ok.value, 390);
  assert.deepEqual(ok.fake.log.violations, []);
  assert.ok(ok.fake.log.maxDepthSeen >= 391);
  const deep = snippet(src(450));
  assert.equal(deep.value, 'InternalError: Stack overrun');
  assert.equal(deep.fake.log.violations[0]?.code, 'STACK_OVERRUN');
});

test('edittext-cap: an EditText keeps editTextMaxChars characters so the pages channel can re-page', () => {
  const { value } = snippet(`
    var w = new Window('palette', 'AEB');
    var et = w.add('edittext', undefined, '');
    var page = ''; for (var i = 0; i < 100; i++) page += 'x';
    et.text = page;
    [et.text.length === page.length, et.text.length]`, { editTextMaxChars: 64 });
  assert.deepEqual(value, [false, 64]);
});

test('every trap in traps.json was exercised above, and traps.json lists exactly the ids the fake raises', () => {
  const ids = TRAPS.traps.map((t) => t.id);
  assert.equal(new Set(ids).size, ids.length, 'duplicate trap ids');
  for (const t of TRAPS.traps) {
    assert.ok(['measured', 'documented', 'likely', 'pessimistic'].includes(t.evidence), `${t.id}: evidence tag`);
    assert.ok(['throws', 'records', 'violation'].includes(t.fake), `${t.id}: fake mode`);
  }
  const missing = ids.filter((id) => !hit.has(id));
  assert.deepEqual(missing, [], `traps never hit: ${missing.join(', ')}`);
  // every id raised in the sources is documented
  const sources = [...readdirSync(HERE), ...readdirSync(path.join(HERE, 'model')).map((f) => `model/${f}`)]
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && f !== 'test-helpers.ts')
    .map((f) => readFileSync(path.join(HERE, f), 'utf8'))
    .join('\n');
  const raised = new Set<string>();
  for (const m of sources.matchAll(/_trap\('([a-z0-9-]+)'/g)) raised.add(m[1] as string);
  for (const m of sources.matchAll(/(?:aeError|paramError|AeError)\([^;]*?'([a-z0-9]+(?:-[a-z0-9]+)+)'\)/g)) raised.add(m[1] as string);
  assert.deepEqual([...raised].filter((id) => !ids.includes(id)).sort(), []);
  const vcodes = TRAPS.violations.map((v) => v.code);
  for (const code of vio) assert.ok(vcodes.includes(code), `violation ${code} is not listed in traps.json`);
});
