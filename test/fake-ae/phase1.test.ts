// Phase 1 surface of the fake AE (ARCHITECTURE 12.2, 13 Phase 1): one small hand-written ES3 script per feature the
// Phase 1 runtime calls, each asserting the fake's state and the trap behavior on that path. The trap ids themselves are
// pinned one by one in traps.test.ts; the probe replays (probe-replay.test.ts) compare the same model with AE 26.5.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { MATCHNAMES, type MatchRow } from '../../src/ae/matchnames.ts';
import { genFfx } from '../../src/build/ffx.ts';
import type { GradientStops } from '../../src/ir/types.ts';
import { FakeAe } from './host.ts';
import type { GradState, PropNode } from './model/props.ts';
import { makePng, REPO, snippetWith } from './test-helpers.ts';
import type { FakeAeOptions } from './types.ts';
import { realToVirtual } from './vfs.ts';

const AE = 'After Effects error: ';
const PROBES = path.join(REPO, 'probes', 'ae-26.5-macos');

function run(src: string, opts: FakeAeOptions = {}, files: Record<string, Buffer> = {}): { value: unknown; fake: FakeAe } {
  const r = snippetWith(src, (fake) => {
    for (const [v, data] of Object.entries(files)) fake._vfs.writeFile(v, data);
  }, opts);
  assert.equal(r.error, null, `the snippet threw: ${r.error}`);
  assert.deepEqual(r.fake.log.internalErrors, [], 'the fake itself threw');
  assert.deepEqual(r.fake.log.violations, [], 'violations');
  return { value: r.value, fake: r.fake };
}

// One comp, a helper that turns a throw into its text, and a fresh shape layer.
const SETUP = `
var comp = app.project.items.addComp('Main', 400, 300, 1, 5, 30);
function T(fn) { try { var v = fn(); return v === undefined ? 'ok' : v; } catch (e) { return 'ERR ' + e.toString(); } }
`;

const rowsWhere = (f: (r: MatchRow) => boolean): MatchRow[] => MATCHNAMES.rows.filter(f);
const PVT: Record<string, string> = {
  OneD: 'OneD', TwoD: 'TwoD', TwoDSpatial: 'TwoD_SPATIAL', ThreeD: 'ThreeD', ThreeDSpatial: 'ThreeD_SPATIAL', Color: 'COLOR',
  Shape: 'SHAPE', TextDocument: 'TEXT_DOCUMENT', LayerIndex: 'LAYER_INDEX', MaskIndex: 'MASK_INDEX', NoValue: 'NO_VALUE',
};

test('precomps: a precomp layer spans its comp, takes its size and anchor, and collapses on request', () => {
  const { value, fake } = run(`${SETUP}
    var card = app.project.items.addComp('Card', 200, 100, 1, 2, 30);
    card.layers.addShape();
    var iso = app.project.items.addComp('Iso', 120, 80, 1, 5, 30);
    iso.layers.add(card);
    var clip = comp.layers.add(card, 1);
    var nested = comp.layers.add(iso);
    nested.collapseTransformation = true;
    clip.collapseTransformation = false;
    var tr = clip.transform;
    ({ clip: [clip instanceof AVLayer, clip instanceof ShapeLayer, clip.source.id === card.id, clip.name, clip.isNameFromSource, clip.width, clip.height,
              tr.anchorPoint.value, tr.position.value, clip.outPoint, clip.canSetCollapseTransformation, clip.collapseTransformation],
       nested: [nested.collapseTransformation, nested.source.numLayers, nested.source.layer(1).source.name],
       usedIn: [card.usedIn.length, iso.usedIn[0].name],
       remap: T(function () { clip.timeRemapEnabled = true; return clip.property('ADBE Time Remapping').numKeys; }) })`);
  assert.deepEqual(value, {
    // the duration argument is ignored for a composition (it applies to still footage only)
    clip: [true, false, true, 'Card', true, 200, 100, [100, 50, 0], [200, 150, 0], 2, true, false],
    nested: [true, 1, 'Card'],
    usedIn: [2, 'Main'],
    remap: 2,
  });
  assert.equal(fake.log.traps['time-remap-two-keys'], 1);
});

test('shape contents: every generator and operator of matchnames.json adds by matchName and display name with the table children', () => {
  const rows = rowsWhere((r) => r.container === 'contents');
  assert.equal(rows.length, 14);
  const table = rows.map((r) => ({ mn: r.mn, name: r.name }));
  const { value } = run(`${SETUP}
    var ROWS = ${JSON.stringify(table)};
    var layer = comp.layers.addShape(), out = [], i, k, a, b, c, kids;
    for (i = 0; i < ROWS.length; i++) {
      c = layer.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').property('ADBE Vectors Group');
      a = c.addProperty(ROWS[i].mn);
      b = c.addProperty(ROWS[i].name);
      a = c.property(1);
      kids = [];
      for (k = 1; k <= a.numProperties; k++) kids.push(a.property(k).matchName);
      out.push({ mn: a.matchName, second: b.matchName, names: [a.name, c.property(2).name], kids: kids, can: c.canAddProperty(ROWS[i].mn) });
    }
    var merge = layer.property('ADBE Root Vectors Group').property(10).property('ADBE Vectors Group').property(1).property('ADBE Vector Merge Type');
    var rc = layer.property('ADBE Root Vectors Group').property(12).property('ADBE Vectors Group').property(1).property('ADBE Vector RoundCorner Radius');
    ({ rows: out, mergeOk: T(function () { merge.setValue(5); return merge.value; }), mergeBad: T(function () { merge.setValue(6); }),
       rcBad: T(function () { rc.setValue(-1); }), twist: T(function () { layer.property('ADBE Root Vectors Group').addProperty('ADBE Vector Filter - Twist'); }) })`);
  const v = value as { rows: { mn: string; second: string; names: string[]; kids: string[]; can: boolean }[]; mergeOk: unknown; mergeBad: string; rcBad: string; twist: string };
  const stem: Record<string, string> = { 'ADBE Vector Shape - Rect': 'Rectangle Path', 'ADBE Vector Shape - Ellipse': 'Ellipse Path', 'ADBE Vector Shape - Star': 'Polystar Path', 'ADBE Vector Shape - Group': 'Path' };
  v.rows.forEach((r, i) => {
    const row = rows[i] as MatchRow;
    assert.equal(r.mn, row.mn);
    assert.equal(r.second, row.mn, `${row.mn} by display name ${row.name}`);
    const s = stem[row.mn] ?? row.name;
    assert.deepEqual(r.names, [`${s} 1`, `${s} 2`]);
    assert.equal(r.can, true);
    // the children are the table's rows under this matchName (the measured G-Fill and G-Stroke order differs, p06)
    const kids = rowsWhere((x) => x.parent.includes(row.mn)).map((x) => x.mn);
    assert.deepEqual([...r.kids].sort(), [...kids].sort(), `${row.mn} children`);
  });
  assert.equal(v.mergeOk, 5);
  assert.match(v.mergeBad, /out of range 1 to 5/);
  assert.match(v.rcBad, /out of range 0 to inf/);
  assert.match(v.twist, /is not a matchName or name this group can add/);
});

/** The Grad Colors states of a layer's paints, in tree order. */
function gradsOf(fake: FakeAe, layerName: string): GradState[] {
  for (const c of fake.project._comps()) {
    for (const l of c._layers) {
      if (l.name !== layerName) continue;
      return l._root.descendants().filter((n) => !n.isGroup() && n.mn === 'ADBE Vector Grad Colors').map((n) => (n as PropNode).grad as GradState);
    }
  }
  return [];
}

const sorted = (s: GradientStops): GradientStops => ({ color: [...s.color].sort((a, b) => a.pos - b.pos), alpha: [...s.alpha].sort((a, b) => a.pos - b.pos) });
const r4 = (s: GradientStops | null): unknown =>
  s === null ? null : { color: s.color.map((c) => [c.pos, c.mid, ...c.rgb].map((x) => Math.round(x * 1e4) / 1e4)), alpha: s.alpha.map((a) => [a.pos, a.mid, a.a].map((x) => Math.round(x * 1e4) / 1e4)) };

test('gradients: Grad Colors is NO_VALUE; applyPreset of a genFfx file and a probe file records the stops; both failure signatures', () => {
  const two: GradientStops = { color: [{ pos: 1, mid: 0.5, rgb: [0, 0, 1] }, { pos: 0, mid: 0.5, rgb: [1, 0.5, 0] }], alpha: [{ pos: 0, mid: 0.5, a: 0.5 }, { pos: 1, mid: 0.5, a: 1 }] };
  const seven: GradientStops = {
    color: [0, 1, 2, 3, 4, 5, 6].map((i) => ({ pos: i / 6, mid: 0.5, rgb: [i / 6, 0.25, 1 - i / 6] as [number, number, number] })),
    alpha: [0, 1, 2].map((i) => ({ pos: i / 2, mid: 0.5, a: 1 - i / 4 })),
  };
  const a7 = JSON.stringify(realToVirtual(path.join(PROBES, 'data', 'a7.ffx')));
  const { value, fake } = run(`${SETUP}
    function paints(name) {
      var l = comp.layers.addShape(); l.name = name;
      var c = l.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').property('ADBE Vectors Group');
      c.addProperty('ADBE Vector Shape - Rect'); c.addProperty('ADBE Vector Graphic - G-Fill'); c.addProperty('ADBE Vector Graphic - G-Stroke');
      return l;
    }
    function paint(l, k) { return l.property('ADBE Root Vectors Group').property(1).property('ADBE Vectors Group').property(k); }
    // section 6.6: Deselect All, set Type, Start and End, record n0 and g0, select only the paint, apply, deselect, check
    function apply(l, target, file) {
      app.executeCommand(2004);
      var n0 = comp.numLayers, g0 = l.property('ADBE Root Vectors Group').numProperties;
      if (target) target.selected = true;
      l.applyPreset(new File(file));
      app.executeCommand(2004);
      return [comp.numLayers - n0, l.property('ADBE Root Vectors Group').numProperties - g0];
    }
    var g = paints('Grad'), probe = paints('Probe A7');
    var gf = paint(g, 2), colors = gf.property('ADBE Vector Grad Colors');
    var surface = [colors.propertyValueType === PropertyValueType.NO_VALUE, T(function () { return colors.value; }), T(function () { colors.addKey(0); return colors.numKeys; })];
    colors.removeKey(1);
    gf.property('ADBE Vector Grad Type').setValue(2);
    gf.property('ADBE Vector Grad Start Pt').setValue([0, 0]);
    gf.property('ADBE Vector Grad End Pt').setValue([50, 0]);
    comp.openInViewer();
    var ok = [apply(g, paint(g, 2), '/fake-data/fill.ffx'), apply(g, paint(g, 3).property('ADBE Vector Grad Colors'), '/fake-data/stroke.ffx'), apply(probe, paint(probe, 2), ${a7})];
    var kept = [paint(g, 2).property('ADBE Vector Grad Type').value, paint(g, 2).property('ADBE Vector Grad End Pt').value];
    var layerOnly = (function () { app.executeCommand(2004); g.selected = true; var n0 = comp.numLayers, g0 = g.property('ADBE Root Vectors Group').numProperties;
      g.applyPreset(new File('/fake-data/fill.ffx')); return [comp.numLayers - n0, g.property('ADBE Root Vectors Group').numProperties - g0]; })();
    var nothing = apply(g, null, '/fake-data/fill.ffx');
    ({ surface: surface, ok: ok, kept: kept, layerOnly: layerOnly, nothing: nothing, top: comp.layer(1).name })`, {}, {
    '/fake-data/fill.ffx': genFfx(two, 'fill'),
    '/fake-data/stroke.ffx': genFfx(seven, 'stroke'),
  });
  assert.deepEqual(value, {
    surface: [true, `ERR Error: ${AE}Can not get or set a value from this property (matchname is “ADBE Vector Grad Colors”). This property’s propertyValueType is PropertyValueType.NO_VALUE.`, 1],
    ok: [[0, 0], [0, 0], [0, 0]],
    kept: [2, [50, 0]],
    // the two failure signatures of 6.6: only the layer selected appends a Group; nothing selected adds a Shape Layer
    layerOnly: [0, 1],
    nothing: [1, 0],
    top: 'Shape Layer 1',
  });
  const [gFill, gStroke, gAppended] = gradsOf(fake, 'Grad');
  assert.deepEqual(gFill?.stops, sorted(two));
  assert.equal(gFill?.preset, 'fill.ffx');
  assert.deepEqual(r4(gStroke?.stops ?? null), r4(sorted(seven)));
  assert.deepEqual(gAppended?.stops, sorted(two));
  // the probe's 7-stop file lands exactly as AE 26.5 saved it (p02 L_A7)
  const blobs = JSON.parse(readFileSync(path.join(PROBES, 'results', 'p02_gradients.gradients.json'), 'utf8')) as { layer: string; colorStops: { pos: number; mid: number; rgb: [number, number, number] }[]; alphaStops: { pos: number; mid: number; a: number }[] }[];
  const want = blobs.find((b) => b.layer === 'L_A7');
  assert.ok(want);
  assert.deepEqual(r4(gradsOf(fake, 'Probe A7')[0]?.stops ?? null), r4({ color: want.colorStops.map((c) => ({ pos: c.pos, mid: c.mid, rgb: c.rgb })), alpha: want.alphaStops }));
  assert.equal(gradsOf(fake, 'Probe A7')[1]?.stops, null, 'the untouched G-Stroke keeps the default stream');
  assert.ok((fake.log.traps['preset-layer-only'] ?? 0) === 1 && (fake.log.traps['preset-nothing-selected'] ?? 0) === 1);
});

test('masks: Mask Parade takes Mask Atoms by matchName or name; modes, inversion, path, feather, expansion; held masks go stale', () => {
  const { value } = run(`${SETUP}
    var l = comp.layers.addShape(), masks = l.property('ADBE Mask Parade');
    var m1 = masks.addProperty('ADBE Mask Atom');
    var sh = new Shape(); sh.vertices = [[-60, -40], [60, -40], [60, 40], [-60, 40]]; sh.closed = true;
    m1.property('ADBE Mask Shape').setValue(sh);
    m1.maskMode = MaskMode.ADD;
    masks.addProperty('Mask').maskMode = MaskMode.SUBTRACT;
    var stale = T(function () { return m1.name; });
    var m2 = masks.property(2); m2.inverted = true;
    var m3 = masks.addProperty('ADBE Mask Atom'); m3.maskMode = MaskMode.INTERSECT; m3.locked = true;
    m3.property('ADBE Mask Feather').setValue([4, 4]); m3.property('ADBE Mask Offset').setValue(-5); m3.property('ADBE Mask Opacity').setValue(50);
    var kids = []; for (var k = 1; k <= masks.property(1).numProperties; k++) kids.push(masks.property(1).property(k).matchName);
    var s = comp.layers.addSolid([1, 1, 1], 'plate', 400, 300, 1);
    s.property('ADBE Mask Parade').addProperty('ADBE Mask Atom').maskMode = MaskMode.DIFFERENCE;
    ({ names: [masks.property(1).name, masks.property(2).name, masks.property(3).name], add: MaskMode.ADD,
       modes: [masks.property(1).maskMode === MaskMode.ADD, masks.property(2).maskMode === MaskMode.SUBTRACT, masks.property(3).maskMode === MaskMode.INTERSECT],
       inverted: [masks.property(1).inverted, masks.property(2).inverted], locked: masks.property(3).locked, isMask: masks.property(1).isMask,
       path: masks.property(1).property('ADBE Mask Shape').value.vertices, kids: kids, stale: stale,
       values: [masks.property(3).property('ADBE Mask Feather').value, masks.property(3).property('ADBE Mask Offset').value, masks.property(3).property('ADBE Mask Opacity').value],
       badFeather: T(function () { masks.property(3).property('ADBE Mask Feather').setValue([-1, 0]); }),
       notAFill: masks.canAddProperty('ADBE Vector Graphic - Fill'), solidMask: s.property('ADBE Mask Parade').property(1).maskMode === MaskMode.DIFFERENCE })`);
  assert.deepEqual(value, {
    names: ['Mask 1', 'Mask 2', 'Mask 3'],
    add: 6813,
    modes: [true, true, true],
    inverted: [false, true],
    locked: true,
    isMask: true,
    path: [[-60, -40], [60, -40], [60, 40], [-60, 40]],
    kids: ['ADBE Mask Shape', 'ADBE Mask Feather', 'ADBE Mask Opacity', 'ADBE Mask Offset'],
    stale: 'ERR ReferenceError: Object is invalid',
    values: [[4, 4], -5, 50],
    badFeather: `ERR Error: ${AE}Unable to call “setValue” because of parameter 1. Value -1 out of range 0 to 32000.`,
    notAFill: false,
    solidMask: true,
  });
});

test('track mattes: one matte shared by non-adjacent consumers switches itself off; 23.0+ API gated', () => {
  const src = `${SETUP}
    var c = comp.layers.addSolid([0, 0.8, 0], 'C', 400, 300, 1);
    comp.layers.addShape().name = 'Y_dummy';
    var b = comp.layers.addSolid([0, 0, 1], 'B', 100, 200, 1);
    comp.layers.addShape().name = 'X_dummy';
    var matte = comp.layers.addShape(); matte.name = 'matte';
    if (typeof b.setTrackMatte !== 'function') { ({ api: false, legacy: T(function () { b.trackMatteType = TrackMatteType.ALPHA; return b.trackMatteType === TrackMatteType.ALPHA; }) }); } else {
    b.setTrackMatte(matte, TrackMatteType.ALPHA);
    c.setTrackMatte(matte, TrackMatteType.LUMA);
    ({ api: true, matte: [matte.enabled, matte.isTrackMatte, matte.trackMatteType === TrackMatteType.NO_TRACK_MATTE],
       b: [b.hasTrackMatte, b.trackMatteType === TrackMatteType.ALPHA, b.trackMatteLayer.name, b.trackMatteLayer.index],
       c: [c.hasTrackMatte, c.trackMatteType === TrackMatteType.LUMA, c.trackMatteLayer.name],
       self: T(function () { b.setTrackMatte(b, TrackMatteType.ALPHA); }),
       cleared: (function () { c.setTrackMatte(null, TrackMatteType.NO_TRACK_MATTE); return [c.hasTrackMatte, matte.isTrackMatte]; })() }); }`;
  const now = run(src);
  assert.deepEqual(now.value, {
    api: true,
    matte: [false, true, true],
    b: [true, true, 'matte', 1],
    c: [true, true, 'matte'],
    self: `ERR Error: ${AE}Invalid parameters passed to setTrackMatte()`,
    cleared: [false, true],
  });
  assert.equal(now.fake.log.traps['track-matte-disables-matte'], 1, 'the matte switches off once, on the first consumer');
  // below 23.0 only the legacy setter exists (it takes the layer directly above)
  assert.deepEqual(run(src, { appVersion: '22.6' }).value, { api: false, legacy: true });
});

test('effects: every table effect by matchName with its measured parameters and ranges; absent matchNames refused', () => {
  const effects = rowsWhere((r) => r.container === 'effect');
  const table = effects.map((e) => ({ mn: e.mn, name: e.name }));
  const { value } = run(`${SETUP}
    var ROWS = ${JSON.stringify(table)};
    var l = comp.layers.addShape(), parade = l.property('ADBE Effect Parade'), out = [], i, k, fx, p, params;
    for (i = 0; i < ROWS.length; i++) {
      fx = parade.addProperty(ROWS[i].mn);
      fx = parade.property(parade.numProperties);
      params = [];
      for (k = 1; k <= fx.numProperties; k++) {
        p = fx.property(k);
        params.push(p.propertyType === PropertyType.PROPERTY ? [p.matchName, p.propertyValueType, p.propertyValueType === PropertyValueType.NO_VALUE ? null : p.value] : [p.matchName, 'group']);
      }
      out.push({ mn: fx.matchName, name: fx.name, isEffect: fx.isEffect, params: params });
    }
    parade.addProperty('ADBE Drop Shadow');
    parade.addProperty('Gaussian Blur');
    // re-fetched after the inserts: a handle held across addProperty on the parade is stale (p02)
    var ds = parade.property(1).property('ADBE Drop Shadow-0002');
    var sm = parade.property('ADBE Set Matte3').property('ADBE Set Matte3-0001');
    ({ rows: out, opacity: [ds.value, ds.minValue, ds.maxValue, T(function () { ds.setValue(255); return ds.value; }), T(function () { ds.setValue(256); })],
       second: parade.property(parade.numProperties - 1).name, byName: parade.property(parade.numProperties).matchName,
       setMatte: T(function () { sm.setValue(l.index); return sm.value; }), disabled: T(function () { parade.property(1).enabled = false; return parade.property(1).enabled; }),
       absent: [T(function () { parade.addProperty('ADBE Set Matte'); }), T(function () { parade.addProperty('ADBE Motion Tile'); })],
       canSetMatte2: parade.canAddProperty('ADBE Set Matte2'),
       compositing: parade.property(1).property('ADBE Effect Built In Params').property('ADBE Effect Mask Opacity').value })`);
  const v = value as { rows: { mn: string; name: string; isEffect: boolean; params: unknown[][] }[] } & Record<string, unknown>;
  const pvt = (n: number): string => Object.entries({ NO_VALUE: 6412, ThreeD_SPATIAL: 6413, ThreeD: 6414, TwoD_SPATIAL: 6415, TwoD: 6416, OneD: 6417, COLOR: 6418, CUSTOM_VALUE: 6419, MARKER: 6420, LAYER_INDEX: 6421, MASK_INDEX: 6422, SHAPE: 6423, TEXT_DOCUMENT: 6424 }).find(([, x]) => x === n)?.[0] ?? String(n);
  v.rows.forEach((r, i) => {
    const e = effects[i] as MatchRow;
    assert.equal(r.mn, e.mn);
    assert.equal(r.name, e.name);
    assert.equal(r.isEffect, true);
    const params = rowsWhere((x) => x.container === 'effectParam' && x.kind !== 'group' && x.parent.includes(e.mn));
    const got = r.params.filter((p) => p[1] !== 'group');
    assert.deepEqual(got.map((p) => p[0]), params.map((p) => p.mn), `${e.mn} parameter matchNames`);
    got.forEach((p, k) => {
      const row = params[k] as MatchRow;
      assert.equal(pvt(p[1] as number), PVT[row.type as string], `${row.mn} value type`);
      // defaults measured on a 400 x 300 comp: the size-dependent ones (Ramp, 4-Color, Tile) match there too
      if (row.default !== null && row.type !== 'NoValue') assert.deepEqual(p[2], row.default, `${row.mn} default`);
    });
    assert.ok(r.params.some((p) => p[0] === 'ADBE Effect Built In Params'), `${e.mn} has Compositing Options`);
  });
  const { rows: _rows, ...rest } = v;
  assert.deepEqual(rest, {
    // Drop Shadow opacity is the raw 0..255 scale (measured p06)
    opacity: [127.5, 0, 255, 255, `ERR Error: ${AE}Unable to call “setValue” because of parameter 1. Value 256 out of range 0 to 255.`],
    second: 'Drop Shadow 2',
    byName: 'ADBE Gaussian Blur 2',
    setMatte: 1,
    disabled: false,
    absent: [
      `ERR Error: ${AE}Unable to call “addProperty” because of parameter 1. “ADBE Set Matte” is not a matchName or name this group can add.`,
      `ERR Error: ${AE}Unable to call “addProperty” because of parameter 1. “ADBE Motion Tile” is not a matchName or name this group can add.`,
    ],
    canSetMatte2: true,
    compositing: 100,
  });
});

test('layer styles: 9000..9008 switch a style on only for a selected layer in the active comp; values set by matchName afterwards', () => {
  const { value, fake } = run(`${SETUP}
    var l = comp.layers.addShape(), other = comp.layers.addShape();
    function on(layer) { var s = layer.property('ADBE Layer Styles'), out = []; for (var k = 1; k <= s.numProperties; k++) if (s.property(k).enabled) out.push(s.property(k).matchName); return out; }
    var styles = l.property('ADBE Layer Styles');
    var count = styles.numProperties;
    app.executeCommand(9000);
    var inactive = on(other);
    comp.openInViewer();
    app.executeCommand(2004);
    app.executeCommand(9000);
    var nothing = on(l).length + on(other).length;
    l.selected = true;
    app.executeCommand(9000);
    app.executeCommand(9001);
    app.executeCommand(9009);
    var ds = l.property('ADBE Layer Styles').property('dropShadow/enabled');
    ds.property('dropShadow/opacity').setValue(50);
    ds.property('dropShadow/distance').setValue(12);
    ds.property('dropShadow/color').setValue([0.1, 0.2, 0.3, 1]);
    app.executeCommand(2004);
    ({ count: count, inactive: inactive, nothing: nothing, on: on(l), other: on(other),
       values: [ds.property('dropShadow/opacity').value, ds.property('dropShadow/distance').value, ds.property('dropShadow/color').value],
       direct: T(function () { l.property('ADBE Layer Styles').property('outerGlow/enabled').enabled = true; }),
       ids: [app.findMenuCommandId('Drop Shadow'), app.findMenuCommandId('Inner Shadow'), app.findMenuCommandId('Stroke')] })`);
  assert.deepEqual(value, {
    count: 11,
    inactive: [],
    nothing: 0,
    on: ['ADBE Blend Options Group', 'dropShadow/enabled', 'innerShadow/enabled'],
    other: [],
    values: [50, 12, [Math.fround(0.1), Math.fround(0.2), Math.fround(0.3), 1]], // float32 (measured p17 b_values, p18)
    direct: `ERR Error: ${AE}Can not set “enabled” on a layer style; use the layer-style menu commands (9000..9008) with one layer selected.`,
    ids: [9000, 9001, 9008],
  });
  assert.equal(fake.log.traps['command-inactive-comp'], 1);
});

test('footage: the runtime import path for a PNG asset (canImportAs, importFile, alphaMode, rename, folder, layer scale)', () => {
  const { value, fake } = run(`${SETUP}
    var assets = app.project.items.addFolder('Footage');
    function load(path) {
      var io = new ImportOptions(new File(path));
      if (io.canImportAs(ImportAsType.FOOTAGE)) io.importAs = ImportAsType.FOOTAGE;
      var item = app.project.importFile(io);
      if (item.mainSource.hasAlpha !== false) item.mainSource.alphaMode = AlphaMode.STRAIGHT;
      item.name = 'hero'; item.parentFolder = assets; item.label = 4;
      return item;
    }
    var hero = load('/bundle/assets/img_0123456789abcdef.png');
    var flat = app.project.importFile(new ImportOptions(new File('/bundle/assets/flat.png')));
    var layer = comp.layers.add(hero, 2);
    layer.transform.scale.setValue([50, 50]);
    var ph = app.project.importPlaceholder('gone', 64, 32, 30, 5);
    var phl = comp.layers.add(ph);
    ({ hero: [hero.name, hero.typeName, hero.width, hero.height, hero.mainSource.isStill, hero.mainSource.hasAlpha, hero.mainSource.alphaMode === AlphaMode.STRAIGHT, hero.parentFolder.name, hero.duration, hero.file.name, hero.footageMissing],
       flat: [flat.mainSource.hasAlpha, flat.mainSource.alphaMode === AlphaMode.IGNORE],
       layer: [layer.name, layer.width, layer.height, layer.outPoint, layer.transform.anchorPoint.value, layer.transform.scale.value, layer.canSetCollapseTransformation, layer.numProperties],
       placeholder: [ph.mainSource instanceof PlaceholderSource, phl.width, phl.outPoint] })`, {}, {
    '/bundle/assets/img_0123456789abcdef.png': makePng(240, 160, 6),
    '/bundle/assets/flat.png': makePng(8, 8, 2),
  });
  assert.deepEqual(value, {
    hero: ['hero', 'Footage', 240, 160, true, true, true, 'Footage', 0, 'img_0123456789abcdef.png', false],
    flat: [false, true],
    // 15 top-level properties on a footage layer (measured p11); raster footage cannot collapse (likely)
    layer: ['hero', 240, 160, 2, [120, 80, 0], [50, 50, 100], false, 15],
    placeholder: [true, 64, 5],
  });
  assert.equal(fake.log.traps['footage-from-header'], 2);
});

test('solids, adjustment layers and nulls: one solid item shared by two layers, an adjustment flag, a null with its solid source', () => {
  const { value } = run(`${SETUP}
    var s1 = comp.layers.addSolid([0.2, 0.4, 0.6], 'Fill', 400, 300, 1, 2);
    var item = s1.source;
    var s2 = comp.layers.add(item, 2);
    s2.adjustmentLayer = true;
    var n = comp.layers.addNull(2);
    var folders = 0; for (var i = 1; i <= app.project.numItems; i++) if (app.project.item(i).typeName === 'Folder' && app.project.item(i).name === 'Solids') folders++;
    ({ solid: [item.mainSource instanceof SolidSource, item.mainSource.color, item.parentFolder.name, item.typeName, item.width, s1.outPoint, s1.nullLayer],
       shared: [s2.source.id === item.id, item.usedIn.length, s2.adjustmentLayer, s1.adjustmentLayer, s2.name],
       nul: [n.nullLayer, n.name, n.outPoint, n.source.mainSource instanceof SolidSource, n.source.width],
       folders: folders, selected: comp.selectedLayers.length === 1 && comp.selectedLayers[0].name === n.name })`);
  assert.deepEqual(value, {
    solid: [true, [0.2, 0.4, 0.6], 'Solids', 'Footage', 400, 2, false],
    shared: [true, 1, true, false, 'Fill'],
    nul: [true, 'Null 1', 2, true, 100],
    folders: 1,
    selected: true,
  });
});

test('setParentWithJump keeps the child transform values; the parent setter rewrites them; cycles and other comps refused', () => {
  const { value, fake } = run(`${SETUP}
    var p = comp.layers.addNull(); p.transform.rotation.setValue(30); p.transform.position.setValue([100, 100]);
    var a = comp.layers.addShape(); a.transform.position.setValue([50, 0]);
    var b = comp.layers.addShape(); b.transform.position.setValue([50, 0]);
    a.setParentWithJump(p);
    b.parent = p;
    var other = app.project.items.addComp('Other', 100, 100, 1, 1, 30).layers.addShape();
    ({ jump: [a.parent.name, a.transform.position.value, a.transform.rotation.value], setterMoved: b.transform.rotation.value !== 0,
       cycle: T(function () { p.setParentWithJump(a); }), elsewhere: T(function () { other.setParentWithJump(p); }),
       unparent: (function () { a.setParentWithJump(null); return [a.parent, a.transform.position.value]; })() })`);
  assert.deepEqual(value, {
    jump: ['Null 1', [50, 0, 0], 0],
    setterMoved: true,
    cycle: `ERR Error: ${AE}Can not parent a layer to itself or to one of its children.`,
    elsewhere: `ERR Error: ${AE}Can not parent a layer to a layer in another composition.`,
    unparent: [null, [50, 0, 0]],
  });
  assert.equal(fake.log.traps['parent-setter-compensates'], 1);
});

test('text runs: the 60-text order on 24.3+ (text, attributes, one setValue, then characterRange runs); absent below 24.3', () => {
  const src = `${SETUP}
    var t = comp.layers.addBoxText([300, 100], 'Hello bold world');
    var prop = t.property('ADBE Text Properties').property('ADBE Text Document');
    var d = prop.value;
    d.font = 'Helvetica'; d.fontSize = 24; d.leading = 30; d.fillColor = [1, 1, 1];
    prop.setValue(d);
    d = prop.value;
    if (typeof d.characterRange !== 'function') { ({ runs: false, font: prop.value.font }); } else {
    var r = d.characterRange(6, 10); r.font = 'Helvetica-Bold'; r.fillColor = [1, 0, 0];
    prop.setValue(d);
    var back = prop.value;
    ({ runs: true, text: back.text, doc: [back.font, back.fontSize, back.leading, back.autoLeading],
       spans: [back.characterRange(0, 5).font, back.characterRange(6, 10).font, back.characterRange(6, 10).fillColor, back.characterRange(11, 16).fillColor],
       mixed: back.characterRange(0, 16).font === undefined }); }`;
  assert.deepEqual(run(src).value, {
    runs: true,
    text: 'Hello bold world',
    doc: ['Helvetica', 24, 30, false],
    spans: ['Helvetica', 'Helvetica-Bold', [1, 0, 0], [1, 1, 1]],
    mixed: true,
  });
  assert.deepEqual(run(src, { appVersion: '24.3' }).value, run(src).value);
  assert.deepEqual(run(src, { appVersion: '24.0' }).value, { runs: false, font: 'Helvetica' });
});

test('box text fields: boxVerticalAlignment, boxFirstBaselineAlignmentMinimum and boxAutoFitPolicy from 24.6, absent before', () => {
  const src = `${SETUP}
    var t = comp.layers.addBoxText([300, 100], 'Box');
    var prop = t.property('ADBE Text Properties').property('ADBE Text Document');
    var d = prop.value; d.font = 'Helvetica'; d.fontSize = 64;
    if (typeof BoxVerticalAlignment === 'undefined' || typeof d.boxVerticalAlignment === 'undefined') { prop.setValue(d); ({ fields: false, firstBaseline: prop.value.baselineLocs[1] }); } else {
    d.boxVerticalAlignment = BoxVerticalAlignment.TOP; d.boxFirstBaselineAlignmentMinimum = 40; d.boxAutoFitPolicy = BoxAutoFitPolicy.HEIGHT_CURSOR;
    prop.setValue(d);
    var b = prop.value;
    ({ fields: true, read: [b.boxVerticalAlignment === BoxVerticalAlignment.TOP, b.boxFirstBaselineAlignmentMinimum, b.boxAutoFitPolicy === BoxAutoFitPolicy.HEIGHT_CURSOR],
       box: [b.boxText, b.boxTextSize, b.boxTextPos], firstBaseline: b.baselineLocs[1] }); }`;
  assert.deepEqual(run(src).value, { fields: true, read: [true, 40, true], box: [true, [300, 100], [-150, -50]], firstBaseline: -10 });
  assert.deepEqual(run(src, { appVersion: '24.6' }).value, run(src).value);
  // below 24.6 the box keeps AE's own ASCENT hang: Helvetica 64 is 46.02 px below the box top (measured p03)
  assert.deepEqual(run(src, { appVersion: '24.0' }).value, { fields: false, firstBaseline: -3.98 });
});

test('app.fonts: Inter is not installed, so it reads back as set and isSubstitute in the same run; Helvetica is found', () => {
  const src = `${SETUP}
    var before = app.fonts.getFontsByPostScriptName('Inter-Regular').length;
    var t = comp.layers.addText('Inter text');
    var prop = t.property('ADBE Text Properties').property('ADBE Text Document');
    var d = prop.value; d.font = 'Inter-Regular'; prop.setValue(d);
    var after = prop.value, list = app.fonts.getFontsByPostScriptName('Inter-Regular'), hv = app.fonts.getFontsByPostScriptName('Helvetica');
    ({ before: before, font: after.font, isSub: after.fontObject.isSubstitute, family: after.fontObject.familyName, list: [list.length, list.length ? list[0].isSubstitute : null],
       helvetica: [hv.length, hv[0].isSubstitute, hv[0].location],
       missing: typeof app.fonts.missingOrSubstitutedFonts === 'undefined' ? 'n/a' : app.fonts.missingOrSubstitutedFonts.length,
       freeze: typeof app.fonts.freezeSyncSubstitutedFonts === 'undefined' ? 'n/a' : app.fonts.freezeSyncSubstitutedFonts })`;
  const now = run(src);
  assert.deepEqual(now.value, {
    before: 0, font: 'Inter-Regular', isSub: true, family: 'Inter', list: [1, true],
    helvetica: [1, false, '/System/Library/Fonts/Helvetica.ttc'], missing: 1, freeze: false,
  });
  assert.equal(now.fake.log.traps['font-substitute-same-run'], 1);
  const v24 = run(src, { appVersion: '24.0' }).value as Record<string, unknown>;
  assert.deepEqual([v24['isSub'], v24['missing'], v24['freeze']], [true, 'n/a', 'n/a']);
});

test('markers: comp and layer markers carry comment, duration, label, protection and parameters; markers are keyed only', () => {
  const { value } = run(`${SETUP}
    var l = comp.layers.addShape();
    var mv = new MarkerValue('aeb'); mv.protectedRegion = true; mv.setParameters({ fileKey: 'ABC', version: '1', buildId: '01X' });
    comp.markerProperty.setValueAtTime(0, mv);
    var lm = new MarkerValue('fig'); lm.label = 3; lm.duration = 0.5; lm.setParameters({ nodeId: '12:34', kind: 'frame' });
    l.property('ADBE Marker').setValueAtTime(1, lm);
    var note = new MarkerValue('needs-human: apply presets/x.ffx'); note.duration = 1;
    comp.markerProperty.setValueAtTime(2, note);
    var k = comp.markerProperty.keyValue(1), lk = l.property('ADBE Marker').keyValue(1);
    ({ comp: [comp.markerProperty.numKeys, k.comment, k.protectedRegion, k.getParameters().fileKey, k.getParameters().buildId, comp.markerProperty.keyTime(2)],
       layer: [lk.comment, lk.label, lk.duration, lk.getParameters().nodeId, l.property('ADBE Marker').keyTime(1)],
       setValue: T(function () { comp.markerProperty.setValue(mv); }), notMarker: T(function () { comp.markerProperty.setValueAtTime(3, 'text'); }) })`);
  assert.deepEqual(value, {
    comp: [2, 'aeb', true, 'ABC', '01X', 2],
    layer: ['fig', 3, 0.5, '12:34', 1],
    setValue: `ERR Error: ${AE}Can not set the value of a marker property; use setValueAtTime with a MarkerValue.`,
    notMarker: `ERR Error: ${AE}Unable to call “setValuesAtTimes” because of parameter 2. Value is not a MarkerValue.`,
  });
});
