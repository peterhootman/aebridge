// Every trap of test/fake-ae/traps.json, each exercised by a small ES3 script run in a fresh fake AE, with the
// measured wording and numbers asserted where the probe suite recorded them (probes/ae-26.5-macos/REPORT.md).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { paintsByToken, readAepBuffer, walkRifx } from '../../src/ae/rifx.ts';
import { decodePng } from '../../src/ae/png.ts';
import { FakeAe } from './host.ts';
import { HERE, makePng, REPO, snippet as run, snippetWith, TINY } from './test-helpers.ts';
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

/** snippet() with files written into the fake's disk first. */
function snippetFiles(src: string, files: Record<string, Buffer>, opts: FakeAeOptions = {}): { value: unknown; error: string | null; fake: FakeAe } {
  const r = snippetWith(src, (fake) => {
    for (const [v, data] of Object.entries(files)) fake._vfs.writeFile(v, data);
  }, opts);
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
  // a paint that never took a preset has no Grad Colors stream at all, so a stream's ordinal is no paint's (measured p45 L_three)
  assert.equal(g['L_raw'], undefined);
  assert.equal(g['L_untouched'], undefined);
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

test('miter-hidden-without-miter-join: Miter Limit throws once Line Join is Round; written before the join it is kept', () => {
  const { value } = snippet(`${SETUP}
    var st = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - Stroke');
    st.property('ADBE Vector Stroke Miter Limit').setValue(7);
    st.property('ADBE Vector Stroke Line Join').setValue(2);
    ({ hidden: T(function () { st.property('ADBE Vector Stroke Miter Limit').setValue(3); }),
       kept: st.property('ADBE Vector Stroke Miter Limit').value })`);
  assert.deepEqual(value, {
    hidden: `ERR Error: ${AE}Can not “set value” with this property, because the property or a parent property is hidden.`,
    kept: 7,
  });
});

test('offset-miter-hidden-without-miter-join: Offset Paths Miter Limit is modeled hidden once Line Join is Round; written first it is kept', () => {
  const { value } = snippet(`${SETUP}
    var off = root.addProperty('ADBE Vector Filter - Offset');
    off.property('ADBE Vector Offset Miter Limit').setValue(6);
    off.property('ADBE Vector Offset Line Join').setValue(2);
    ({ hidden: T(function () { off.property('ADBE Vector Offset Miter Limit').setValue(3); }),
       kept: off.property('ADBE Vector Offset Miter Limit').value })`);
  assert.deepEqual(value, {
    hidden: `ERR Error: ${AE}Can not “set value” with this property, because the property or a parent property is hidden.`,
    kept: 6,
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
  assert.deepEqual(value, { lin: [100, -25, 16.666666666999998], after: [true, 33, false], reassert: [100, 16.666666666999998] });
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
  assert.deepEqual(value, { op2: msg(2, 1), sc1: msg(2, 3), sc3: 3, out3: msg(3, 1), color: [285.0986671312232, msg(2, 1)] });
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
  // a LINEAR side reads the segment's path length per second: 50 px/s straight, longer once the out tangent bends it. The fake sums
  // that length with Math.hypot, which differs in the last bit between V8 versions, so it compares at 1e-12: exact failed on Node 22.12.
  const { lin, ...rest } = value as { lin: [number, number] } & Record<string, unknown>;
  assert.equal(lin[0], 50);
  assert.ok(Math.abs(lin[1] - 52.3995154651834) < 1e-12, String(lin[1]));
  assert.deepEqual(rest, {
    type: true, len: 3, key: [100, 0, 0], speed: 0,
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

test('text-takes-panel: a new point or box text takes the panels for every member a script leaves alone, and a write takes each back', () => {
  const panel = { fauxItalic: true, horizontalScale: 0.9, fontCapsOption: 'FONT_ALL_CAPS', spaceAfter: 12, digitSet: 'HINDI_DIGITS' };
  const script = `
    var comp = app.project.items.addComp('C', 400, 300, 1, 1, 30);
    function st(l) { return l.property('ADBE Text Properties').property('ADBE Text Document'); }
    function read(d) { return [d.fauxItalic, d.horizontalScale, d.allCaps, d.spaceAfter, d.digitSet === DigitSet.HINDI_DIGITS]; }
    var t = comp.layers.addText('Panel'), b = comp.layers.addBoxText([200, 80], 'Box');
    var taken = [read(st(t).value), read(st(b).value)];
    var d = st(t).value;
    d.fauxItalic = false; d.horizontalScale = 1; d.fontCapsOption = FontCapsOption.FONT_NORMAL_CAPS; d.spaceAfter = 0; d.digitSet = DigitSet.DEFAULT_DIGITS;
    st(t).setValue(d);
    ({ taken: taken, written: read(st(t).value), box: read(st(b).value) })`;
  const { value, fake } = snippet(script, { textPanel: panel });
  assert.deepEqual(value, { taken: [[true, 0.9, true, 12, true], [true, 0.9, true, 12, true]], written: [false, 1, false, 0, false], box: [true, 0.9, true, 12, true] });
  assert.equal(fake.log.traps['text-takes-panel'], 2);
  assert.deepEqual(snippet(script).value, { taken: [[false, 1, false, 0, false], [false, 1, false, 0, false]], written: [false, 1, false, 0, false], box: [false, 1, false, 0, false] }, 'with no panel, AE\'s own defaults');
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
    keyed: `ERR Error: ${AE}Can not call setValue() on a property with keyframes. Use setValueAtTime() or setValueAtKey() instead.`,
    remap: [2, 0, 0, 2, 2],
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

const TEST_SVG = readFileSync(path.join(PROBE_DATA, 'test.svg'));

test('import-comp-cropped-null, shapes-from-vector-layer: the p11 SVG as footage, as a shape comp, and outlined', () => {
  const { value, fake } = snippetFiles(`
    function kids(layer) {
      var root = layer.property('ADBE Root Vectors Group'), out = [], g, c, k, names;
      for (g = 1; g <= root.numProperties; g++) {
        c = root.property(g).property('ADBE Vectors Group'); names = [];
        for (k = 1; k <= c.numProperties; k++) names.push(c.property(k).matchName.replace('ADBE Vector ', ''));
        out.push(root.property(g).name + ': ' + names.join(','));
      }
      return out;
    }
    var f = new File('/fake-data/test.svg');
    var io = new ImportOptions(f);
    var can = [io.canImportAs(ImportAsType.FOOTAGE), io.canImportAs(ImportAsType.COMP), io.canImportAs(ImportAsType.COMP_CROPPED_LAYERS), io.canImportAs(ImportAsType.PROJECT)];
    var foot = app.project.importFile(io);
    var io2 = new ImportOptions(f);
    io2.importAs = ImportAsType.COMP_CROPPED_LAYERS;
    var n0 = app.project.numItems;
    var r = app.project.importFile(io2);
    var added = app.project.numItems - n0;
    var c = app.project.item(app.project.numItems), sl = c.layer(1);
    var g1 = sl.property('ADBE Root Vectors Group').property(1).property('ADBE Vectors Group');
    var comp = app.project.items.addComp('p11', 200, 120, 1, 1, 30);
    var lay = comp.layers.add(foot);
    comp.openInViewer();
    lay.selected = true;
    app.executeCommand(app.findMenuCommandId('Create Shapes from Vector Layer'));
    ({ can: can, footage: [foot.name, foot.typeName, foot.width, foot.height, foot.mainSource.isStill, foot.mainSource.alphaMode === AlphaMode.STRAIGHT],
       returned: r, added: added, comp: [c.name, c.typeName, c.width, c.height, c.numLayers, sl.name, sl instanceof ShapeLayer],
       groups: kids(sl), firstPath: g1.property(1).property('ADBE Vector Shape').value.vertices, firstFill: g1.property(2).property('ADBE Vector Fill Color').value,
       footageLayer: [lay.canSetCollapseTransformation, lay.numProperties],
       outlines: [comp.numLayers, comp.layer(1).name, comp.layer(1) instanceof ShapeLayer, comp.layer(2).enabled, kids(comp.layer(1)).length] })`, { '/fake-data/test.svg': TEST_SVG });
  const groups = ['Group 1: Shape - Group,Graphic - Fill', 'Group 2: Shape - Group,Graphic - Stroke,Graphic - Fill', 'Group 3: Shape - Group,Graphic - Fill'];
  assert.deepEqual(value, {
    can: [true, false, true, false],
    footage: ['test.svg', 'Footage', 200, 120, true, true],
    returned: null,
    added: 1,
    comp: ['test.svg 2', 'Composition', 200, 120, 1, 'test.svg 2', true],
    groups,
    firstPath: [[10, 10], [90, 10], [90, 60], [10, 60]],
    firstFill: [1, 0, 0, 1],
    footageLayer: [true, 15],
    outlines: [2, 'test Outlines', true, false, 3],
  });
  assert.equal(fake.log.traps['import-comp-cropped-null'], 1);
  assert.equal(fake.log.traps['shapes-from-vector-layer'], 1);
});

test('import-as-refused, footage-from-header: PNG footage takes size and alpha from the header; other import types throw', () => {
  const { value } = snippetFiles(`${SETUP}
    function info(it) { return [it.width, it.height, it.mainSource.hasAlpha, it.mainSource.alphaMode === AlphaMode.STRAIGHT ? 'STRAIGHT' : it.mainSource.alphaMode === AlphaMode.IGNORE ? 'IGNORE' : '?']; }
    var io = new ImportOptions(new File('/fake-data/rgba.png'));
    var can = [io.canImportAs(ImportAsType.FOOTAGE), io.canImportAs(ImportAsType.COMP_CROPPED_LAYERS), io.canImportAs(ImportAsType.COMP)];
    var refused = T(function () { io.importAs = ImportAsType.COMP_CROPPED_LAYERS; });
    var rgba = app.project.importFile(io);
    var svgIo = new ImportOptions(new File('/fake-data/t.svg'));
    ({ can: can, refused: refused, stillDefault: io.importAs === ImportAsType.FOOTAGE,
       rgba: info(rgba), rgb: info(app.project.importFile(new ImportOptions(new File('/fake-data/rgb.png')))),
       trns: info(app.project.importFile(new ImportOptions(new File('/fake-data/trns.png')))),
       grey: info(app.project.importFile(new ImportOptions(new File('/fake-data/grey.png')))),
       svgComp: T(function () { svgIo.importAs = ImportAsType.COMP; }),
       missing: T(function () { app.project.importFile(new ImportOptions(new File('/fake-data/none.png'))); }),
       damaged: T(function () { app.project.importFile(new ImportOptions(new File('/fake-data/bad.png'))); }) })`, {
    '/fake-data/rgba.png': makePng(37, 21, 6),
    '/fake-data/rgb.png': makePng(10, 5, 2),
    '/fake-data/trns.png': makePng(8, 8, 2, { trns: true }),
    '/fake-data/grey.png': makePng(4, 6, 4),
    '/fake-data/bad.png': Buffer.from('not a png at all, just text'),
    '/fake-data/t.svg': TEST_SVG,
  });
  assert.deepEqual(value, {
    can: [true, false, false],
    refused: `ERR Error: ${AE}ImportOptions: the file can not be imported as COMP_CROPPED_LAYERS.`,
    stillDefault: true,
    rgba: [37, 21, true, 'STRAIGHT'],
    rgb: [10, 5, false, 'IGNORE'],
    trns: [8, 8, true, 'STRAIGHT'],
    grey: [4, 6, true, 'STRAIGHT'],
    svgComp: `ERR Error: ${AE}ImportOptions: the file can not be imported as COMP.`,
    missing: `ERR Error: ${AE}Unable to import file “none.png”: the file does not exist.`,
    damaged: `ERR Error: ${AE}Unable to import file “bad.png”: the file is damaged or is not a PNG.`,
  });
});

test('footage-from-header: JPEG, GIF and WebP footage take their pixel size (and alpha) from their own headers', () => {
  const jpeg = Buffer.concat([
    Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), Buffer.from('JFIF\0'), Buffer.alloc(9),
    Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x30, 0x00, 0x40, 0x03]), Buffer.alloc(9), Buffer.from([0xff, 0xd9]),
  ]);
  const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.from([0x21, 0x00, 0x0b, 0x00]), Buffer.alloc(8)]);
  const webp = Buffer.alloc(30);
  webp.write('RIFF', 0, 'latin1');
  webp.writeUInt32LE(22, 4);
  webp.write('WEBPVP8X', 8, 'latin1');
  webp.writeUInt32LE(10, 16);
  webp[20] = 0x10; // alpha flag
  webp.writeUIntLE(119, 24, 3);
  webp.writeUIntLE(79, 27, 3);
  const { value } = snippetFiles(`${SETUP}
    function info(it) { return [it.width, it.height, it.mainSource.hasAlpha]; }
    ({ jpeg: info(app.project.importFile(new ImportOptions(new File('/fake-data/photo.jpg')))),
       gif: info(app.project.importFile(new ImportOptions(new File('/fake-data/anim.gif')))),
       webp: info(app.project.importFile(new ImportOptions(new File('/fake-data/pic.webp')))) })`, {
    '/fake-data/photo.jpg': jpeg,
    '/fake-data/anim.gif': gif,
    '/fake-data/pic.webp': webp,
  });
  assert.deepEqual(value, { jpeg: [64, 48, false], gif: [33, 11, true], webp: [120, 80, true] });
});

test('null-solid-source, precomp-cycle, collapse-not-settable: nulls, nesting and the collapse switch', () => {
  const { value, fake } = snippetFiles(`${SETUP}
    var n = comp.layers.addNull(), n2 = comp.layers.addNull();
    var a = app.project.items.addComp('A', 100, 100, 1, 2, 30), b = app.project.items.addComp('B', 100, 100, 1, 2, 30), c = app.project.items.addComp('C', 100, 100, 1, 2, 30);
    b.layers.add(c);
    var pb = a.layers.add(b);
    var solid = comp.layers.addSolid([1, 0, 0], 'red', 400, 300, 1);
    var png = comp.layers.add(app.project.importFile(new ImportOptions(new File('/fake-data/p.png'))));
    pb.collapseTransformation = true;
    ({ nul: [n.nullLayer, n.name, n.source.name, n.source.mainSource instanceof SolidSource, n.source.parentFolder.name, n.source.width, n.source.height, n2.source.name],
       cycle: T(function () { c.layers.add(a); }), self: T(function () { a.layers.add(a); }), sibling: T(function () { a.layers.add(c); return a.numLayers; }),
       precomp: [pb.source.name, pb.width, pb.outPoint, pb.canSetCollapseTransformation, pb.collapseTransformation],
       can: [shape.canSetCollapseTransformation, solid.canSetCollapseTransformation, n.canSetCollapseTransformation, png.canSetCollapseTransformation],
       solid: T(function () { solid.collapseTransformation = true; }), nullCt: T(function () { n.collapseTransformation = true; }) })`, { '/fake-data/p.png': makePng(20, 10, 6) });
  const no = `ERR Error: ${AE}Can not set “collapseTransformation” on this layer: it is not a composition or vector layer.`;
  assert.deepEqual(value, {
    nul: [true, 'Null 1', 'Null 1', true, 'Solids', 100, 100, 'Null 2'],
    cycle: `ERR Error: ${AE}Can not add “A” to “C”: it already contains that composition (circular nesting).`,
    self: `ERR Error: ${AE}Unable to call “add” because of parameter 1. A composition can not contain itself.`,
    sibling: 2,
    precomp: ['B', 100, 2, true, true],
    can: [true, false, false, false],
    solid: no,
    nullCt: no,
  });
  assert.ok((fake.log.traps['null-solid-source'] ?? 0) >= 2);
  assert.ok((fake.log.traps['precomp-cycle'] ?? 0) >= 2);
  assert.ok((fake.log.traps['collapse-not-settable'] ?? 0) >= 2);
});

test('one-sided-hold: the BEZIER side keeps its ease, the HOLD side reads speed 0 and gets its ease back, a LINEAR in after a HOLD reads 0 (p16 c, p17 j)', () => {
  const { value, fake } = snippet(`${SETUP}
    var op = shape.property('ADBE Transform Group').property('ADBE Opacity');
    op.setValuesAtTimes([0, 1, 2], [0, 50, 100]);
    op.setTemporalEaseAtKey(2, [E(10, 40)], [E(20, 60)]);
    op.setInterpolationTypeAtKey(2, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.HOLD);
    var held = [op.keyInInterpolationType(2) === KeyframeInterpolationType.BEZIER, op.keyOutInterpolationType(2) === KeyframeInterpolationType.HOLD, op.keyInTemporalEase(2)[0].speed, op.keyOutTemporalEase(2)[0].speed, op.keyOutTemporalEase(2)[0].influence, op.keyInTemporalEase(3)[0].speed];
    op.setInterpolationTypeAtKey(2, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
    [held, op.keyOutTemporalEase(2)[0].speed, op.keyOutTemporalEase(2)[0].influence]`);
  assert.deepEqual(value, [[true, true, 10, 0, 16.666666666999998, 0], 20, 60]);
  assert.equal(fake.log.traps['one-sided-hold'], 1);
});

test('ease-arity-twod: a TwoD property takes 2 eases (p16 j)', () => {
  const { value, fake } = snippet(`${SETUP}
    var g = root.addProperty('ADBE Vector Group');
    var rs = g.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Rect').property('ADBE Vector Rect Size');
    rs.setValuesAtTimes([0, 1], [[10, 20], [30, 40]]);
    ({ one: T(function () { rs.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); }), two: T(function () { rs.setTemporalEaseAtKey(1, [E(1, 50), E(2, 50)], [E(3, 50), E(4, 50)]); return rs.keyOutTemporalEase(1)[1].speed; }) })`);
  assert.deepEqual(value, { one: `ERR Error: ${AE}Unable to call “setTemporalEaseAtKey” because of parameter 2. Value array does not have 2 elements.`, two: 4 });
  assert.equal(fake.log.traps['ease-arity-twod'], 1);
});

test('negative-speed-clamped: Scale keeps a negative speed, COLOR and SHAPE store 0, as spatial does (p16 d, p17 j)', () => {
  const { value, fake } = snippet(`${SETUP}
    var tr = shape.property('ADBE Transform Group');
    var sc = tr.property('ADBE Scale'); sc.setValuesAtTimes([0, 1], [[50, 50, 100], [100, 100, 100]]);
    sc.setTemporalEaseAtKey(1, [E(0, 50), E(0, 50), E(0, 50)], [E(-30, 50), E(-40, 50), E(0, 50)]);
    var contents = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group');
    var fc = contents.addProperty('ADBE Vector Graphic - Fill').property('ADBE Vector Fill Color');
    fc.setValuesAtTimes([0, 1], [[0, 0, 0, 1], [1, 0.5, 0, 1]]);
    fc.setTemporalEaseAtKey(2, [E(-120, 50)], [E(0, 50)]);
    [sc.keyOutTemporalEase(1)[1].speed, fc.keyInTemporalEase(2)[0].speed]`);
  assert.deepEqual(value, [-40, 0]);
  assert.equal(fake.log.traps['negative-speed-clamped'], 1);
});

test('auto-bezier-end-key: the numbers of p17 f_auto, an interior key, both end keys, and the lengths that add on spatial and COLOR', () => {
  const { value, fake } = snippet(`${SETUP}
    var tr = shape.property('ADBE Transform Group'), op = tr.property('ADBE Rotate Z');
    op.setValuesAtTimes([0, 1, 3, 4], [0, 100, 50, 80]);
    var k; for (k = 1; k <= 4; k++) op.setTemporalAutoBezierAtKey(k, true);
    var pos = tr.property('ADBE Position'); pos.setValuesAtTimes([0, 1, 3], [[0, 0, 0], [100, 0, 0], [100, 100, 0]]);
    pos.setTemporalAutoBezierAtKey(2, true);
    var fc = root.addProperty('ADBE Vector Group').property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - Fill').property('ADBE Vector Fill Color');
    fc.setValuesAtTimes([0, 1, 3], [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]]);
    fc.setTemporalAutoBezierAtKey(2, true);
    ({ first: [op.keyInTemporalEase(1)[0].speed, op.keyOutTemporalEase(1)[0].speed], mid: op.keyOutTemporalEase(2)[0].speed, last: [op.keyInTemporalEase(4)[0].speed, op.keyOutTemporalEase(4)[0].speed],
       flags: [op.keyTemporalContinuous(2), op.keyInInterpolationType(1) === KeyframeInterpolationType.BEZIER, op.keyOutTemporalEase(2)[0].influence], spatial: pos.keyOutTemporalEase(2)[0].speed, color: fc.keyOutTemporalEase(2)[0].speed })`);
  const v = value as { first: number[]; mid: number; last: number[]; flags: unknown[]; spatial: number; color: number };
  assert.deepEqual([v.first, v.last, v.flags], [[0, 100], [30, 0], [true, true, 16.666666666999998]]);
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-3;
  assert.ok(near(v.mid, 16.666666666666668), String(v.mid));
  assert.ok(near(v.spatial, 66.66666666666667), String(v.spatial));
  assert.ok(near(v.color, 240.41630560342617), String(v.color));
  assert.equal(fake.log.traps['auto-bezier-end-key'], 2);
});

test('continuous-equalizes-speeds: the flag copies the in speed over the out speed, the ease written after it stands (p16 g, p17 g)', () => {
  const { value, fake } = snippet(`${SETUP}
    var op = shape.property('ADBE Transform Group').property('ADBE Opacity');
    op.setValuesAtTimes([0, 1, 3], [0, 100, 50]);
    op.setTemporalEaseAtKey(2, [E(10, 40)], [E(30, 60)]);
    op.setTemporalContinuousAtKey(2, true);
    var flag = [op.keyInTemporalEase(2)[0].speed, op.keyOutTemporalEase(2)[0].speed];
    op.setTemporalEaseAtKey(2, [E(10, 40)], [E(30, 60)]);
    [flag, op.keyInTemporalEase(2)[0].speed, op.keyOutTemporalEase(2)[0].speed, op.keyTemporalContinuous(2)]`);
  assert.deepEqual(value, [[10, 10], 10, 30, true]);
  assert.equal(fake.log.traps['continuous-equalizes-speeds'], 1);
});

test('key-at-comp-end: a key exactly at the comp duration is kept (P2-21, measured p16 e)', () => {
  const { value, fake } = snippet(`${SETUP}
    var op = shape.property('ADBE Transform Group').property('ADBE Opacity');
    op.setValuesAtTimes([0, 4], [0, 100]);
    [op.numKeys, op.keyTime(2), comp.duration]`);
  assert.deepEqual(value, [2, 4, 4]);
  assert.equal(fake.log.traps['key-at-comp-end'], 1);
});

// One animator with a range selector and the four properties the matrix keys, the structure p06 measured.
const ANIMATOR = `${SETUP}
  var tl = comp.layers.addText('Hello');
  var anims = tl.property('ADBE Text Properties').property('ADBE Text Animators');
  var an = anims.addProperty('ADBE Text Animator');
  an.name = 'aeb';
  var sel = tl.property('ADBE Text Properties').property('ADBE Text Animators').property(1).property('ADBE Text Selectors').addProperty('ADBE Text Selector');
  function group() { return tl.property('ADBE Text Properties').property('ADBE Text Animators').property(1); }
  function selector() { return group().property('ADBE Text Selectors').property(1); }
  function props() { return group().property('ADBE Text Animator Properties'); }
`;

test('animator-keys-unmeasured: animator and selector properties key by value type, tangents and arity included (measured p16 f)', () => {
  const { value, fake } = snippet(`${ANIMATOR}
    props().addProperty('ADBE Text Tracking Amount');
    props().addProperty('ADBE Text Position 3D');
    props().addProperty('ADBE Text Scale 3D');
    props().addProperty('ADBE Text Fill Color');
    var tr = props().property('ADBE Text Tracking Amount'); tr.setValuesAtTimes([0, 1], [200, 0]);
    tr.setTemporalEaseAtKey(1, [E(0, 40)], [E(-90, 60)]);
    var pos = props().property('ADBE Text Position 3D'); pos.setValuesAtTimes([0, 1], [[0, 40, 0], [30, 0, 0]]);
    pos.setSpatialTangentsAtKey(1, [0, 0, 0], [5, 6, 0]);
    var sc = props().property('ADBE Text Scale 3D'); sc.setValuesAtTimes([0, 1], [[80, 90, 100], [120, 110, 100]]);
    var bad = T(function () { sc.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); });
    var fc = props().property('ADBE Text Fill Color'); fc.setValuesAtTimes([0, 1], [[1, 0, 0, 1], [0, 0, 1, 1]]);
    var st = selector().property('ADBE Text Percent Start'); st.setValuesAtTimes([0, 1], [0, 100]);
    ({ names: [props().numProperties, props().property(1).matchName, props().property(2).matchName, props().property(103).matchName, group().name], tracking: [tr.keyOutTemporalEase(1)[0].speed, tr.numKeys], tan: pos.keyOutSpatialTangent(1),
       spatial: pos.propertyValueType === PropertyValueType.ThreeD_SPATIAL, bad: bad, color: fc.keyOutTemporalEase(1).length, start: st.keyValue(2) })`);
  assert.deepEqual(value, {
    names: [103, 'ADBE Text Anchor Point 3D', 'ADBE Text Position 3D', 'ADBE Text VF Axis 8', 'aeb'], tracking: [-90, 2], tan: [5, 6, 0], spatial: true,
    bad: `ERR Error: ${AE}Unable to call “setTemporalEaseAtKey” because of parameter 2. Value array does not have 3 elements.`,
    color: 1, start: 100,
  });
  assert.equal(fake.log.traps['animator-keys-unmeasured'], 5);
});

test('Animator Properties: all 103 exist from the start, hidden until added, and canSetExpression is what tells (p16 f, p17 e_props)', () => {
  const { value } = snippet(`${ANIMATOR}
    var count = props().numProperties, type = props().propertyType === PropertyType.NAMED_GROUP;
    var before = T(function () { props().property('ADBE Text Opacity').setValue(50); });
    var held = props().addProperty('ADBE Text Tracking Amount');
    var twice = T(function () { props().addProperty('ADBE Text Tracking Amount'); return props().numProperties; });
    props().addProperty('ADBE Text Position 3D');
    ({ count: count, named: type, before: before, twice: twice, held: held.matchName,
       expr: [props().property('ADBE Text Tracking Amount').canSetExpression, props().property('ADBE Text Track Type').canSetExpression, props().property('ADBE Text Opacity').canSetExpression, selector().property('ADBE Text Index Start').canSetExpression, selector().property('ADBE Text Percent Start').canSetExpression],
       read: props().property('ADBE Text Opacity').value })`);
  assert.deepEqual(value, {
    count: 103, named: true, twice: 103, held: 'ADBE Text Tracking Amount', read: 100,
    before: `ERR Error: ${AE}Can not “set value” with this property, because the property or a parent property is hidden.`,
    expr: [true, false, false, false, true],
  });
});

test('time-remap-last-key, time-remap-two-keys: where the default keys sit, what removing the last one does, and the parked key (p16 e, p17 c_remap)', () => {
  const { value, fake } = snippet(`${SETUP}
    function pre(dur) { var l = comp.layers.add(app.project.items.addComp('In', 100, 100, 1, dur, 30)); return l; }
    var a = pre(3); a.startTime = 0.5; a.inPoint = 1; a.outPoint = 2; a.timeRemapEnabled = true;
    var at = a.property('ADBE Time Remapping');
    var defaults = [at.numKeys, at.keyTime(1), at.keyValue(1), at.keyTime(2), at.keyValue(2)];
    var b = pre(3); b.timeRemapEnabled = true;
    var tr = b.property('ADBE Time Remapping');
    tr.removeKey(1);
    var left = [tr.numKeys, tr.keyTime(1), b.timeRemapEnabled];
    tr.setValuesAtTimes([0.5, 1], [0, 2]);
    tr.removeKey(tr.numKeys);
    var written = [tr.numKeys, tr.keyTime(1), b.timeRemapEnabled];
    var c = pre(3); c.timeRemapEnabled = true;
    var cr = c.property('ADBE Time Remapping');
    cr.removeKey(2); cr.removeKey(1);
    var cleared = [cr.numKeys, c.timeRemapEnabled];
    var refused = T(function () { cr.setValuesAtTimes([0, 1], [0, 1]); });
    c.timeRemapEnabled = true;
    ({ defaults: defaults, left: left, written: written, cleared: cleared, refused: refused, again: c.property('ADBE Time Remapping').numKeys })`);
  assert.deepEqual(value, {
    defaults: [2, 0.5, 0, 3.5, 3], left: [1, 3, true], written: [2, 0.5, true], cleared: [0, false], again: 2,
    refused: `ERR Error: ${AE}Can not “set value at times” with this property, because the property or a parent property is hidden.`,
  });
  assert.equal(fake.log.traps['time-remap-last-key'], 2);
});

test('AE keeps influences and percent speeds as fractions, values and tangents as float32 (p17 b_stored, b_values)', () => {
  const { value } = snippet(`${SETUP}
    var tr = shape.property('ADBE Transform Group'), op = tr.property('ADBE Opacity'), rot = tr.property('ADBE Rotate Z'), pos = tr.property('ADBE Position');
    op.setValuesAtTimes([0, 1], [0, 100]);
    rot.setValuesAtTimes([0, 1], [1 / 3, 8.333333333333334]);
    pos.setValuesAtTimes([0, 1, 2], [[0, 0, 0], [100, 0, 0], [100, 100, 0]]);
    op.setTemporalEaseAtKey(1, [E(0, 22.75247584249853)], [E(12345.678901234567, 1.718033988749895)]);
    rot.setTemporalEaseAtKey(1, [E(0, 50)], [E(12345.678901234567, 50)]);
    pos.setSpatialTangentsAtKey(2, [1 / 3, 8.333333333333334, 0], [0, 0, 0]);
    ({ speedPercent: op.keyOutTemporalEase(1)[0].speed, speedPlain: rot.keyOutTemporalEase(1)[0].speed, influences: [op.keyOutTemporalEase(1)[0].influence, op.keyInTemporalEase(1)[0].influence],
       value: rot.keyValue(1), tangent: pos.keyInSpatialTangent(2)[1], time: rot.keyTime(2) })`);
  const pct = (x: number): number => x * 0.01 * 100;
  assert.deepEqual(value, {
    speedPercent: pct(12345.678901234567), speedPlain: 12345.678901234567, influences: [1.7180339887498948, 22.752475842498534],
    value: 0.3333333432674408, tangent: 8.333333015441895, time: 1,
  });
  assert.notEqual(pct(12345.678901234567), 12345.678901234567, 'the case that moved on 26.5');
});

test('selector-hidden-triple: Units hides the triple it does not name, so Units goes first (measured p16 f)', () => {
  const { value } = snippet(`${ANIMATOR}
    var before = T(function () { selector().property('ADBE Text Index Start').setValue(1); });
    selector().property('ADBE Text Range Advanced').property('ADBE Text Range Units').setValue(2);
    var after = T(function () { selector().property('ADBE Text Index Start').setValue(1); return selector().property('ADBE Text Index Start').value; });
    var percent = T(function () { selector().property('ADBE Text Percent Start').setValue(10); });
    ({ before: before, after: after, percent: percent, children: selector().numProperties })`);
  const hidden = `ERR Error: ${AE}Can not “set value” with this property, because the property or a parent property is hidden.`;
  assert.deepEqual(value, { before: hidden, after: 1, percent: hidden, children: 7 });
});

test('number-call-snaps: Number and parseFloat move a double whose 15-digit form is whole, and only those two do (p25)', () => {
  const { value, fake } = snippet(`var v = 32 - Math.pow(2, -48);
    ({ number: Number(v), parsed: parseFloat(v), unary: +v, near: Number(16.666666666666668) })`);
  assert.deepEqual(value, { number: 32, parsed: 32, unary: 32 - 2 ** -48, near: 16.666666666666668 });
  assert.equal(fake.log.traps['number-call-snaps'], 2);
});

test('literal-parser-misreads: a long literal in a data chunk reaches the script as the double ExtendScript reads (p21, p24)', () => {
  const chunk = Buffer.from('var AEB_DATA_01 = {"long":0.029490000000151895,"short":0.25,"ratio":9007199254740991/281474976710656,"text":"0.029490000000151895"};\n');
  const { value } = snippetFiles(`var f = new File('/bundle/x.data.01.jsx');
    f.encoding = 'UTF-8'; f.open('r'); var t = f.read(); f.close();
    eval(t);
    ({ long: AEB_DATA_01.long, short: AEB_DATA_01.short, text: AEB_DATA_01.text })`, { '/bundle/x.data.01.jsx': chunk });
  assert.deepEqual(value, { long: 0.0294900000001519, short: 0.25, text: '0.029490000000151895' });
});

test('long-array-quadratic: a push past 10,000 members is a violation and costs the clock what 26.5 charges (p26, p28)', () => {
  const short = snippet(`var a = [], i; for (i = 0; i < 10000; i++) { a.push('x'); } a.join('').length`);
  assert.equal(short.value, 10000);
  assert.deepEqual(short.fake.log.violations, [], '10,000 is the cheap end of the curve');
  const long = snippet(`var a = [], i, t0 = new Date().getTime(); for (i = 0; i < 40000; i++) { a.push('x'); } a.join(''); new Date().getTime() - t0`);
  assert.deepEqual(long.fake.log.violations.map((v) => v.code), ['ARRAY_TOO_LONG'], 'once a run, however many pushes');
  const ms = long.value as number;
  assert.ok(ms > 20000 && ms < 28000, `measured 8 s for the pushes and 15 s for the join, the fake bills ${ms} ms`);
});

// ---------------------------------------------------------------------------------------- what p41 and p43 measured of a human's edits

const PEOPLE = `${SETUP}
  comp.openInViewer();
  function shaped(name, token) {
    var l = comp.layers.addShape(); l.name = name; l.comment = token + '\\rnote';
    l.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
    var mv = new MarkerValue('aeb'); mv.setParameters({ nodeId: '1:1', fileKey: 'K', url: '' }); mv.protectedRegion = true;
    l.property('ADBE Marker').setValueAtTime(0, mv);
    return l;
  }
  function pos(l) { return l.property('ADBE Transform Group').property('ADBE Position'); }
  var mv = new MarkerValue('aeb'); mv.setParameters({ fileKey: 'K', version: '1', buildId: 'B' }); mv.protectedRegion = true;
  comp.comment = 'aeb:fig:1:1\\rthe comp'; comp.markerProperty.setValueAtTime(0, mv);
  var bg = shaped('bg', 'aeb:fig:1:9');
  var parent = shaped('parent', 'aeb:fig:1:8'); pos(parent).setValue([200, 100, 0]);
  var kid = shaped('kid', 'aeb:fig:1:7'); kid.parent = null; kid.setParentWithJump(parent);
  pos(kid).setValuesAtTimes([0, 1], [[-70, 0, 0], [100, 40, 0]]);
  var inner = shaped('inner', 'aeb:fig:1:6'); inner.setParentWithJump(kid);
  var source = shaped('source', 'aeb:fig:1:5');
  var consumer = shaped('consumer', 'aeb:fig:1:4'); consumer.setTrackMatte(source, TrackMatteType.ALPHA);
  var ids = { kid: kid.id, inner: inner.id, source: source.id };
`;

test('precompose with moveAllAttributes: moved layers keep comment, marker and keys on new ids, and the new comp takes the old one\'s comment and marker', () => {
  const { value, error } = snippet(`${PEOPLE}
    var sub = comp.layers.precompose([kid.index, inner.index], 'Group', true);
    var b = sub.layer(1), a = sub.layer(2), held = comp.layers.byName('Group');
    ({ sub: [sub.comment, sub.markerProperty.numKeys, sub.markerProperty.keyValue(1).getParameters().buildId, sub.width, sub.frameRate],
       moved: [a.comment, a.property('ADBE Marker').numKeys, a.id > ids.kid, b.comment, b.id > ids.inner],
       innerParent: b.parent === a,
       keys: [pos(a).numKeys, pos(a).keyValue(1), pos(a).keyValue(2)],
       left: [held.comment, held.property('ADBE Marker').numKeys, held.startTime, held.stretch, held.index, held.source === sub],
       active: app.project.activeItem === comp })`);
  assert.equal(error, null);
  const v = value as { sub: unknown[]; moved: unknown[]; innerParent: boolean; keys: unknown[]; left: unknown[]; active: boolean };
  assert.deepEqual(v.sub, ['aeb:fig:1:1\rthe comp', 1, 'B', 400, 30]);
  assert.deepEqual(v.moved, ['aeb:fig:1:7\rnote', 1, true, 'aeb:fig:1:6\rnote', true]);
  assert.equal(v.innerParent, true, 'a parent that moves too stays, on its new id');
  // [-70,0] reads [130,100] with the parent at [200,100] (p41 true_new)
  assert.deepEqual(v.keys, [2, [130, 100, 0], [300, 140, 0]]);
  assert.deepEqual(v.left, ['', 0, 0, 100, 3, true], 'the topmost selected index');
  assert.equal(v.active, true, 'activeItem does not move');
});

test('precompose-parent-left: a child left behind when its parent moves in loses it, and every key takes the parent\'s value', () => {
  const { value } = snippet(`${PEOPLE}
    pos(inner).setValuesAtTimes([0, 1], [[30, 0, 0], [190, 40, 0]]);
    comp.layers.precompose([kid.index], 'Moved', true);
    ({ parent: inner.parent, keys: [pos(inner).keyValue(1), pos(inner).keyValue(2)] })`);
  // the parent reads [130, 100] once it left its own, and that is what the child takes (p41 reads [30,0] to [140,100] with a parent at [110,100])
  assert.deepEqual(value, { parent: null, keys: [[160, 100, 0], [320, 140, 0]] });
});

test('precompose-comp-time: the new comp stands where the old one does', () => {
  const { value } = snippet(`${PEOPLE}
    comp.time = 1.5;
    var sub = comp.layers.precompose([kid.index], 'Moved', true);
    ({ time: sub.time, held: comp.time })`);
  assert.deepEqual(value, { time: 1.5, held: 1.5 });
});

test('locked-comment: a locked layer refuses a comment, in AE\'s words, and what it held stands', () => {
  const { value } = snippet(`${PEOPLE}
    kid.locked = true;
    var refused = T(function () { kid.comment = 'x'; });
    ({ refused: refused, kept: kid.comment })`);
  assert.deepEqual(value, { refused: `ERR Error: ${AE}Can not set attribute “comment” on Layer “kid” because the Layer is locked.`, kept: 'aeb:fig:1:7\rnote' });
});

test('precompose: new ids go out in the order of the old ones, whatever the stack (p41 true_new)', () => {
  const { value } = snippet(`${PEOPLE}
    var copy = kid.duplicate();
    var sub = comp.layers.precompose([copy.index, kid.index], 'Both', true);
    ({ above: sub.layer(1).name, below: sub.layer(2).name, ordered: sub.layer(2).id < sub.layer(1).id })`);
  assert.deepEqual(value, { above: 'kid 2', below: 'kid', ordered: true });
});

test('precompose and mattes: a moved source leaves its consumer at ALPHA with no source; a moved consumer takes a copy of its matte along', () => {
  const source = snippet(`${PEOPLE}
    var sub = comp.layers.precompose([source.index], 'S', true);
    ({ has: consumer.hasTrackMatte, layer: consumer.trackMatteLayer, type: consumer.trackMatteType === TrackMatteType.ALPHA, moved: [sub.layer(1).isTrackMatte, sub.layer(1).enabled] })`);
  assert.deepEqual(source.value, { has: false, layer: null, type: true, moved: [false, false] });
  const consumer = snippet(`${PEOPLE}
    var sub = comp.layers.precompose([consumer.index], 'C', true);
    var copy = sub.layer(1), moved = sub.layer(2);
    ({ count: sub.numLayers, reads: moved.trackMatteLayer === copy, comment: copy.comment, higher: copy.id > ids.source, stays: [source.comment, source.isTrackMatte, source.enabled] })`);
  assert.deepEqual(consumer.value, { count: 2, reads: true, comment: 'aeb:fig:1:5\rnote', higher: true, stays: ['aeb:fig:1:5\rnote', false, false] });
});

test('precompose without moveAllAttributes refuses a shape and makes nothing; a solid stays the same layer on a new comp', () => {
  const { value } = snippet(`${PEOPLE}
    var n = app.project.numItems;
    var refused = T(function () { comp.layers.precompose([bg.index], 'X', false); });
    var solid = comp.layers.addSolid([1, 0, 0], 'Solid', 200, 100, 1); solid.comment = 'aeb:fig:1:3'; var id = solid.id;
    var made = comp.layers.precompose([solid.index], 'Y', false);
    ({ refused: refused, same: n === app.project.numItems - 2, sameId: solid.id === id, comment: solid.comment, source: solid.source === made, size: [made.width, made.height], inner: made.layer(1).comment })`);
  const v = value as { refused: string; same: boolean; sameId: boolean; comment: string; source: boolean; size: number[]; inner: string };
  assert.equal(v.refused, `ERR Error: ${AE}layer does not have a source.`);
  assert.deepEqual([v.sameId, v.comment, v.source, v.size, v.inner], [true, 'aeb:fig:1:3', true, [200, 100], '']);
});

test('layer-duplicate-identity, copy-to-comp-identity, comp-duplicate-identity: a copy holds the comment and the marker on a higher id, and the original keeps its own', () => {
  const dup = snippet(`${PEOPLE}
    var was = kid.id, copy = kid.duplicate();
    ({ name: copy.name, above: copy.index === kid.index - 1, comment: copy.comment, marker: copy.property('ADBE Marker').numKeys, higher: copy.id > was, kept: kid.id === was, parent: copy.parent === parent, keys: pos(copy).numKeys,
       matte: consumer.duplicate().trackMatteLayer === source, off: [source.duplicate().isTrackMatte] })`);
  assert.deepEqual(dup.value, { name: 'kid 2', above: true, comment: 'aeb:fig:1:7\rnote', marker: 1, higher: true, kept: true, parent: true, keys: 2, matte: true, off: [false] });
  const copied = snippet(`${PEOPLE}
    var other = app.project.items.addComp('O', 100, 100, 1, 4, 30);
    var r = kid.copyToComp(other);
    consumer.copyToComp(other);
    var k = other.layer(2), c = other.layer(1);
    ({ r: r === undefined, comment: k.comment, parent: k.parent, key: pos(k).keyValue(1), higher: k.id > ids.kid, matte: [c.hasTrackMatte, c.trackMatteType === TrackMatteType.ALPHA, c.trackMatteLayer] })`);
  assert.deepEqual(copied.value, { r: true, comment: 'aeb:fig:1:7\rnote', parent: null, key: [130, 100, 0], higher: true, matte: [false, true, null] });
  const whole = snippet(`${PEOPLE}
    var c = comp.duplicate(), i, near;
    near = c.layer(kid.index);
    ({ name: c.name, comment: c.comment, marker: c.markerProperty.keyValue(1).getParameters().buildId, parent: near.parent === c.layer(parent.index), matte: c.layer(consumer.index).trackMatteLayer === c.layer(source.index), higher: near.id > ids.kid, kept: near.comment })`);
  assert.deepEqual(whole.value, { name: 'C 2', comment: 'aeb:fig:1:1\rthe comp', marker: 'B', parent: true, matte: true, higher: true, kept: 'aeb:fig:1:7\rnote' });
});

test('style-off-can-set: a style switched off reads canSetEnabled true, one never applied false, and the exporter sends the first (p48)', () => {
  const { value } = snippet(`${SETUP}
    comp.openInViewer();
    function S(l) { return l.property('ADBE Layer Styles').property('dropShadow/enabled'); }
    var never = comp.layers.addShape(), off = comp.layers.addShape();
    off.selected = true; never.selected = false;
    app.executeCommand(9000);
    S(off).enabled = false;
    ({ never: [S(never).enabled, S(never).canSetEnabled], off: [S(off).enabled, S(off).canSetEnabled] })`);
  assert.deepEqual(value, { never: [false, false], off: [false, true] });
});

test('negative-stretch-size: a reversed Position or color plays its speed as a size, the same curve as a twin at stretch 100 (p47)', () => {
  const { value } = snippet(`${SETUP}
    function P(l) { return l.property('ADBE Transform Group').property('ADBE Position'); }
    var twin = comp.layers.addShape(), back = comp.layers.addShape(), S = -200, out = [], i;
    P(twin).setValuesAtTimes([1, 2], [[100, 100, 0], [300, 200, 0]]);
    P(twin).setTemporalEaseAtKey(1, [E(0, 33)], [E(156.2, 40)]);
    P(twin).setTemporalEaseAtKey(2, [E(45, 70)], [E(0, 33)]);
    P(back).setValuesAtTimes([0.7, 1.2], [[300, 200, 0], [100, 100, 0]]);
    P(back).setTemporalEaseAtKey(2, [E(156.2 * 2, 40)], [E(0, 33)]);
    P(back).setTemporalEaseAtKey(1, [E(0, 33)], [E(45 * 2, 70)]);
    back.stretch = S; back.startTime = 3.4;
    for (i = 0; i <= 4; i++) { out.push(P(back).valueAtTime(1 + i / 4, false)[0] - P(twin).valueAtTime(1 + i / 4, false)[0]); }
    ({ out: out, first: P(back).keyTime(1) })`);
  const v = value as { out: number[]; first: number };
  assert.ok(v.first > 1.9, 'key 1 is the comp\'s last');
  // the keys a stretch finds move early by 0.01 frame x |S| / 100, which is the whole of it (p47: 0.26 px at -200)
  for (const d of v.out) assert.ok(Math.abs(d) < 0.5, String(d));
});

test('negative-stretch-keys, negative-stretch-shift: key 1 is the comp\'s last, the speed is signed and the keys move early by 0.01 frame x |S| / 100', () => {
  const { value } = snippet(`${SETUP}
    var r = shape.property('ADBE Transform Group').property('ADBE Rotate Z');
    r.setValuesAtTimes([0, 1], [10, 100]);
    r.setInterpolationTypeAtKey(1, KeyframeInterpolationType.LINEAR);
    shape.startTime = 2;
    shape.stretch = -100;
    ({ first: r.keyTime(1), second: r.keyTime(2), v: [r.keyValue(1), r.keyValue(2)], speed: r.keyOutTemporalEase(1)[0].speed, mid: r.valueAtTime((r.keyTime(1) + r.keyTime(2)) / 2, true), inPoint: shape.inPoint })`);
  const v = value as { first: number; second: number; v: number[]; speed: number; mid: number; inPoint: number };
  assert.ok(v.first > v.second, 'keyTime descends with the index');
  assert.deepEqual(v.v, [10, 100], 'the order is layer time');
  assert.ok(Math.abs(v.first - (2 - 1 / 3000)) < 1e-9, `${v.first}: 3.3e-4 s early at -100 and 30 fps`);
  assert.equal(Math.round(v.speed), 90, `per layer second, ${v.speed}`);
  assert.ok(Math.abs(v.mid - 55) < 1e-6, String(v.mid));
  assert.ok(Math.abs(v.inPoint - (2 - 1 / 3000)) < 1e-9);
});

test('cmta-keeps-comment, grad-untouched-no-stream: a saved layer holds its comment whole, and streams join by the paint they follow', () => {
  const fake = new FakeAe();
  const out = realToVirtual(path.join(REPO, 'tmp-fake-ae-never-written'));
  fake._vfs.mkdir(out);
  fake.run({
    file: '/fake-ae-snippet/s.jsx',
    label: 'snippet',
    text: `${SETUP}
      comp.openInViewer();
      function paint(l) {
        var g = l.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group');
        g.property('ADBE Vectors Group').addProperty('ADBE Vector Shape - Rect');
        return g.property('ADBE Vectors Group').addProperty('ADBE Vector Graphic - G-Fill');
      }
      var l = comp.layer(1); l.comment = 'aeb:fig:1:2\\rsecond line';
      paint(l);
      var two = paint(l);
      app.executeCommand(2004); two.selected = true;
      l.applyPreset(new File(${V(path.join(PROBE_DATA, 'a2.ffx'))}));
      app.project.save(new File(${JSON.stringify(out)} + '/g.aep'));`,
  });
  for (const id of Object.keys(fake.log.traps)) hit.add(id);
  assert.deepEqual(fake.log.uncaught, []);
  const paints = paintsByToken(walkRifx(fake._vfs.readFile(`${out}/g.aep`) as Buffer));
  assert.deepEqual(Object.keys(paints), ['aeb:fig:1:2']);
  assert.deepEqual(paints['aeb:fig:1:2']?.map((p) => [p.paint, p.keyed, p.stops?.color.length]), [[1, false, 2]], 'the untouched first paint has no stream, so this one is paint 1');
});

test('collapse-reads-true, bg-color-8-bit: what a build wrote is not what these read', () => {
  const { value } = snippet(`${SETUP}
    comp.bgColor = [0.97, 0.5, 0];
    var solid = comp.layers.addSolid([1, 0, 0], 'S', 10, 10, 1);
    ({ bg: comp.bgColor, shape: shape.collapseTransformation, solid: solid.collapseTransformation })`);
  const v = value as { bg: number[]; shape: boolean; solid: boolean };
  assert.deepEqual(v.bg.map((c) => Math.round(c * 255)), [247, 128, 0]);
  assert.equal(v.bg[0], 247 / 255);
  assert.deepEqual([v.shape, v.solid], [true, false]);
});

test('camera-light-members: a camera or a light reads undefined for what it does not have, with no throw', () => {
  const { value } = snippet(`${SETUP}
    var cam = comp.layers.addCamera('C', [50, 50]), light = comp.layers.addLight('L', [50, 50]), out = [];
    ({ blend: [typeof cam.blendingMode, typeof light.blendingMode], flags: [typeof cam.threeDLayer, typeof cam.quality, typeof cam.hasTrackMatte, typeof light.effectsActive], orient: [cam.autoOrient, light.autoOrient], label: [cam.label, light.label] })`);
  assert.deepEqual(value, { blend: ['undefined', 'undefined'], flags: ['undefined', 'undefined', 'undefined', 'undefined'], orient: [4214, 4214], label: [4, 6] });
});

test('attr-defaults, range-reads-undefined-unmixed, text-flags-read-only: what p49 read at AE\'s default, and how a range reads', () => {
  const { value } = snippet(`${SETUP}
    var t = comp.layers.addText('AAABBB'), p = t.property('ADBE Text Properties').property('ADBE Text Document'), d = p.value, thrown = '';
    try { d.allCaps = true; } catch (e) { thrown = e.message; }
    d.characterRange(3, 6).kerning = 50;
    var whole = d.characterRange(0, 6), a = d.characterRange(0, 3), b = d.characterRange(3, 6);
    comp.renderer = 'ADBE Advanced 3d';
    ({ phase: comp.shutterPhase, renderer: comp.renderer, scale: d.horizontalScale, over: d.strokeOverFill, thrown: thrown, leading: typeof a.leading, kern: [typeof a.kerning, b.kerning], auto: [typeof a.autoKernType, b.autoKernType, typeof whole.autoKernType], cue: new MarkerValue('x').eventCuePoint })`);
  assert.deepEqual(value, { phase: 0, renderer: 'ADBE Advanced 3d', scale: 1, over: true, thrown: 'After Effects error: Unable to set “allCaps”. It is a readOnly attribute.', leading: 'undefined', kern: ['undefined', 50], auto: ['undefined', 11412, 'undefined'], cue: true });
});

test('ids-never-reused, copy-name-unnumbered: a deleted id stays gone, and only a layer\'s own name is numbered', () => {
  const { value } = snippet(`${SETUP}
    var s = comp.layers.addSolid([1, 0, 0], 'plain', 10, 10, 1), id = s.id, d = s.duplicate(), t = comp.layers.addText('w'), n = t.duplicate(), n2 = t.duplicate();
    d.remove();
    var next = comp.layers.addSolid([0, 1, 0], 'other', 10, 10, 1);
    ({ fresh: next.id > id + 1, solid: s.name, copies: [n.name, n2.name] })`);
  const v = value as { fresh: boolean; solid: string; copies: string[] };
  assert.equal(v.fresh, true);
  assert.deepEqual(v.copies, ['w 2', 'w 3']);
});

test('paste-new-id: copy and cut go to a new id, the comment and marker stay, a name the comp holds is numbered and one it does not is kept', () => {
  const { value } = snippet(`${SETUP}
    var other = app.project.items.addComp('Other', 100, 100, 1, 2, 30), l = comp.layers.addShape(), id;
    l.name = 'orig'; l.comment = 'aeb:fig:1:1'; id = l.id; comp.openInViewer();
    app.executeCommand(2004); l.selected = true; app.executeCommand(19); app.executeCommand(20);
    var same = comp.selectedLayers[0];
    other.openInViewer(); app.executeCommand(20);
    var there = other.layer(1);
    comp.openInViewer(); app.executeCommand(2004); l.selected = true; app.executeCommand(18); app.executeCommand(20);
    var cut = comp.selectedLayers[0];
    ({ same: [same.name, same.comment, same.id !== id], there: [there.name, there.comment], cut: [cut.name, cut.comment, cut.id !== id && cut.id !== same.id] })`);
  assert.deepEqual(value, { same: ['orig 2', 'aeb:fig:1:1', true], there: ['orig', 'aeb:fig:1:1'], cut: ['orig', 'aeb:fig:1:1', true] });
});

test('comp-remove-takes-layers: a comp goes with every layer that showed it, and a child keeps its keys and loses its parent', () => {
  const { value } = snippet(`${SETUP}
    var inner = app.project.items.addComp('Inner', 100, 100, 1, 2, 30), a = comp.layers.add(inner), kid = comp.layers.addNull();
    kid.parent = a;
    var before = comp.numLayers;
    inner.remove();
    ({ layers: before - comp.numLayers, parent: kid.parent === null })`);
  assert.deepEqual(value, { layers: 1, parent: true });
});

test('project-import-renumbers: every id new and taken from this project, comments and markers verbatim, and a second import a second copy', () => {
  const out = realToVirtual(path.join(REPO, 'tmp-fake-ae-never-written'));
  const { value, fake } = snippetWith(`${SETUP}
      var inner = app.project.items.addComp('Inner', 100, 100, 1, 2, 30), lay = comp.layers.add(inner);
      inner.comment = 'aeb:fig:1:3'; lay.comment = 'aeb:fig:1:4';
      var before = [inner.id, comp.id];
      app.project.save(new File(${JSON.stringify(out)} + '/a.aep'));
      var o = new ImportOptions(new File(${JSON.stringify(out)} + '/a.aep'));
      o.importAs = ImportAsType.PROJECT;
      var folder = app.project.importFile(o);
      app.project.importFile(o);
      var i, held = [], n = 0;
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === 'Inner') { held.push(app.project.item(i)); } }
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === 'C') { n += app.project.item(i).layer(1).source === held[0] ? 1 : 0; } }
      ({ folder: folder.name, tokens: [held[0].comment, held[1].comment, held[2].comment], ids: [held[0].id, held[1].id, held[2].id], first: before[0], shown: n })`, (f) => f._vfs.mkdir(out));
  for (const id of Object.keys(fake.log.traps)) hit.add(id);
  const v = value as { folder: string; tokens: string[]; ids: number[]; first: number; shown: number };
  assert.equal(v.folder, 'a.aep');
  assert.deepEqual(v.tokens, ['aeb:fig:1:3', 'aeb:fig:1:3', 'aeb:fig:1:3']);
  assert.equal(new Set(v.ids).size, 3);
  assert.ok((v.ids[1] as number) > v.first && (v.ids[2] as number) > (v.ids[1] as number), 'new ids, from this project\'s counter');
  assert.equal(v.shown, 1, 'each copy shows its own comp');
});

test('rate-keeps-seconds: seconds on the nearest tick, comp fields up to whole frames, layer timing unmoved, and back at the first rate the comp fields return', () => {
  const { value } = snippet(`${SETUP}
    shape.startTime = 0.5;
    var p = shape.property('ADBE Transform Group').property('ADBE Rotate Z');
    p.setValueAtTime(46 / 30, 10); p.setValueAtTime(1.2345052083333334, 20);
    comp.duration = 10; comp.workAreaStart = 2 / 3; comp.workAreaDuration = 20 / 3; comp.time = 46 / 30;
    var at = function () { return { rate: comp.frameRate, duration: comp.duration, start: comp.workAreaStart, area: comp.workAreaDuration, time: comp.time, key: p.keyTime(2), key1: p.keyTime(1), layer: shape.startTime }; };
    comp.frameRate = 24; var a24 = at(); comp.frameRate = 29.97; var a2997 = at(); comp.frameRate = 30; var a30 = at();
    ({ a24: a24, a2997: a2997, a30: a30 })`);
  const v = value as Record<string, { rate: number; duration: number; start: number; area: number; time: number; key: number; key1: number; layer: number }>;
  assert.equal(v['a24']?.key, 1.5333251953125, 'p54 to_24');
  assert.equal(v['a24']?.time, 1.5416666666666667, 'p54: 46/30 s reads frame 37');
  assert.equal(v['a2997']?.duration, 300 / 29.97, 'p54: 10 s reads 300 frames');
  assert.equal(v['a30']?.duration, 10, 'and back');
  assert.ok(Math.abs((v['a30']?.key1 as number) - 1.23447265625) <= 3.3e-5, 'p54 back_to_30, within a tick');
  assert.equal(v['a24']?.layer, 0.5, 'a layer\'s start does not move');
});

test('remap-read-clamps: a read clamps to the nested duration, the time stands, and lengthening brings the stored value back', () => {
  const { value } = snippet(`${SETUP}
    var nested = app.project.items.addComp('N', 100, 100, 1, 3.2, 30);
    var l = comp.layers.add(nested); l.timeRemapEnabled = true;
    var p = l.property('ADBE Time Remapping'); p.setValueAtTime(1, 2.5);
    var enabled = p.keyValue(3);
    nested.duration = 0.5;
    var short = [p.keyValue(2), p.keyValue(3), p.keyTime(2)];
    nested.duration = 3.2;
    ({ enabled: enabled, short: short, back: p.keyValue(2) })`);
  const v = value as { enabled: number; short: number[]; back: number };
  assert.equal(v.enabled, 3.2, 'p50: a remap end key reads exact, and duration less last value is 0');
  assert.deepEqual(v.short, [0.5, 0.5, 1]);
  assert.equal(v.back, 2.5);
});

test('locked-refuses: a locked layer refuses its name, timing, parent and moves in AE\'s words, and takes every other write (p46)', () => {
  const { value } = snippet(`${SETUP}
    var other = comp.layers.addShape();
    shape.locked = true;
    var op = shape.property('ADBE Transform Group').property('ADBE Opacity');
    ({
      name: shape.name,
      refused: [
        T(function () { shape.name = 'x'; }), T(function () { shape.startTime = 1; }), T(function () { shape.stretch = 50; }),
        T(function () { shape.inPoint = 0.5; }), T(function () { shape.parent = other; }), T(function () { shape.setParentWithJump(other); }),
        T(function () { shape.moveAfter(other); }), T(function () { shape.moveBefore(other); }), T(function () { shape.moveToBeginning(); })
      ],
      taken: [T(function () { op.setValue(40); return op.value; }), T(function () { shape.label = 5; return shape.label; }), T(function () { shape.enabled = false; return shape.enabled; })],
      neighbour: T(function () { other.moveAfter(shape); return other.index; }),
      kept: [shape.name, shape.startTime, shape.stretch, shape.parent === null]
    })`);
  const v = value as { name: string; refused: string[]; taken: unknown[]; neighbour: unknown; kept: unknown[] };
  const attr = (m: string): string => `ERR Error: ${AE}Can not set attribute “${m}” on Layer “${v.name}” because the Layer is locked.`;
  const call = (m: string): string => `ERR Error: ${AE}Can not call method “${m}” on Layer “${v.name}” because the Layer is locked.`;
  assert.deepEqual(v.refused, [attr('name'), attr('startTime'), attr('stretch'), attr('inPoint'), attr('parent'), attr('parent'), call('moveAfter'), call('moveBefore'), call('moveToBeginning')]);
  assert.deepEqual(v.taken, [40, 5, false]);
  assert.equal(v.neighbour, 2, 'a neighbour moves against it');
  assert.deepEqual(v.kept, [v.name, 0, 100, true]);
});

test('marker-rewrite-in-place: setValueAtKey replaces a marker, and one read, changed and written back keeps its protected region (p44)', () => {
  const { value } = snippet(`${SETUP}
    var m = comp.markerProperty, mv = new MarkerValue('aeb');
    mv.setParameters({ buildId: 'B1' });
    mv.protectedRegion = true;
    m.setValueAtTime(0, mv);
    var read = m.keyValue(1), params = read.getParameters();
    params.buildId = 'B2';
    read.setParameters(params);
    m.setValueAtKey(1, read);
    var kept = [m.numKeys, m.keyValue(1).getParameters().buildId, m.keyValue(1).protectedRegion];
    m.setValueAtKey(1, new MarkerValue('aeb'));
    ({ kept: kept, fresh: m.keyValue(1).protectedRegion })`);
  assert.deepEqual(value, { kept: [1, 'B2', true], fresh: false });
});

test('undo-command, undo-empty-group, undo-nothing, dirty-reads-and-writes: one Undo takes back one group, an empty group is no step, and the history goes with a close (p44, p59)', () => {
  const { value } = snippetFiles(`${SETUP}
    var f = new File('/undo/u.aep');
    function compC() { var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === 'C') { return app.project.item(i); } } return null; }
    function opacity() { return compC().layer(1).property('ADBE Transform Group').property('ADBE Opacity').value; }
    shape.property('ADBE Transform Group').property('ADBE Opacity').setValue(90);
    app.project.save(f);
    var saved = app.project.dirty;
    app.beginUndoGroup('update');
    app.project.items.addFolder('sentinel');
    comp.layer(1).property('ADBE Transform Group').property('ADBE Opacity').setValue(40);
    app.project.save(new File('/undo/copy.aep'));
    app.project.save(f);
    app.beginUndoGroup('inside');
    comp.layer(1).property('ADBE Transform Group').property('ADBE Opacity').setValue(30);
    app.endUndoGroup();
    app.endUndoGroup();
    var written = [opacity(), app.project.numItems, app.project.dirty];
    app.executeCommand(16);
    var undone = [opacity(), app.project.numItems, app.project.dirty, app.project.file.name];
    var held = T(function () { return comp.name; });
    compC().layer(1).property('ADBE Transform Group').property('ADBE Opacity').setValue(20);
    app.beginUndoGroup('empty');
    app.endUndoGroup();
    app.executeCommand(16);
    var afterEmpty = opacity();
    app.project.save(f);
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.open(f);
    var reopened = app.project.dirty;
    app.executeCommand(16);
    ({ saved: saved, written: written, undone: undone, held: held, afterEmpty: afterEmpty, reopened: reopened, nothing: [opacity(), app.project.dirty] })`, { '/undo/.keep': Buffer.alloc(0) });
  assert.deepEqual(value, {
    saved: false,
    written: [30, 2, true],
    undone: [90, 1, true, 'u.aep'],
    held: 'ERR ReferenceError: Object is invalid',
    afterEmpty: 90,
    reopened: false,
    nothing: [90, false],
  });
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
