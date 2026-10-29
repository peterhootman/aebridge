#include "evidence.jsx"
// p13_blur_shadow.jsx : probe P10 of ARCHITECTURE section 16 (blur and shadow calibration), ES3.
// One comp per case (320 x 320, a white solid at the bottom, one 80 x 80 square at 120,120; the background-blur cases
// are 900 x 200 with the Figma stripes), so no case's tail reaches another. Every comp is saved at frames 0 and 1
// through saveFrameToPng at 8 bpc (PROBE.savePng). The payload's `cases` array lists, per case, the comp, the files,
// the geometry in comp pixels and the parameter written, in the shape fit-p13.mjs reads:
//   blur          ADBE Gaussian Blur 2, Repeat Edge Pixels OFF (the importer's layer-blur rule), blurriness bracket
//   bgblur        the runtime's background-blur construction: an adjustment solid grown by ceil(3 x 0.2625 x
//                 blurriness), a mask (mode Add) of the panel region, Gaussian Blur with Repeat Edge Pixels ON, the
//                 panel's 20% white fill above it, the Figma stripes below
//   fxshadow      ADBE Drop Shadow, direction 180, distance 8, raw opacity 127.5 (0..255 scale), softness bracket;
//                 fxshadow-opacity repeats softness 16 at raw 255
//   styleshadow   Drop Shadow layer style through executeCommand(9000): angle 90 (light from the top), distance 8,
//                 opacity 50, spread 0, size bracket; styleshadow-opacity varies the opacity; styleshadow-spread sets
//                 chokeMatte (Spread)
//   styleinner    Inner Shadow layer style through executeCommand(9001): angle 135, distance 5.6569 (4, 4), opacity 50,
//                 choke 0, size bracket, on a 217 grey square
// Layer-style parameter ranges and defaults are read back once (payload styleReadback).
(function () {
  PROBE.begin("p13_blur_shadow");
  PROBE.add("os", $.os);
  var FPS = 30;
  var DUR = 2 / FPS;
  var DARK = 32 / 255;
  var LIGHT = 217 / 255;
  var SIGMA_PER_BLURRINESS = 0.2625; // M3, the runtime's background-blur margin rule
  var cases = [];
  var readback = {};

  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function pad(n) { var s = String(n); return s.replace(".", "p"); }

  function mkComp(name, w, h) {
    var c = app.project.items.addComp(name, w, h, 1, DUR, FPS);
    c.bgColor = [1, 1, 1];
    c.layers.addSolid([1, 1, 1], "bg white", w, h, 1);
    return c;
  }

  // a shape layer holding one rectangle centred on (cx, cy); every property is fetched again by path after an add
  function addRect(comp, name, cx, cy, w, h, grey, fillOpacity) {
    var l = comp.layers.addShape();
    l.name = name;
    l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
    l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(1).property("ADBE Vector Rect Size").setValue([w, h]);
    l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
    var fill = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(2);
    fill.property("ADBE Vector Fill Color").setValue([grey, grey, grey, 1]);
    if (fillOpacity !== undefined) fill.property("ADBE Vector Fill Opacity").setValue(fillOpacity);
    l.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy]);
    return l;
  }

  // adds an effect by matchName and writes [paramMatchName, value] pairs; returns the read-back values
  function addEffect(layer, mn, values) {
    var fx = layer.property("ADBE Effect Parade").addProperty(mn);
    var idx = fx.propertyIndex;
    var out = {};
    for (var i = 0; i < values.length; i++) {
      var p = layer.property("ADBE Effect Parade").property(idx).property(values[i][0]);
      p.setValue(values[i][1]);
      out[values[i][0]] = p.value;
    }
    return out;
  }

  function deselect(comp) {
    safe(function () { app.executeCommand(2004); return "ok"; });
    PROBE.deselectAll(comp);
  }

  function describe(p) {
    var d = { value: safe(function () { return p.value; }) };
    d.min = safe(function () { return p.hasMin ? p.minValue : null; });
    d.max = safe(function () { return p.hasMax ? p.maxValue : null; });
    return d;
  }

  // switches a layer style on through its measured command id (p07) and writes [matchName, value] pairs in order
  function applyStyle(comp, layer, cmd, group, values, recordRanges) {
    comp.openInViewer();
    deselect(comp);
    layer.selected = true;
    var res = { exec: safe(function () { app.executeCommand(cmd); return "ok"; }) };
    res.enabled = safe(function () { return layer.property("ADBE Layer Styles").property(group).enabled === true; });
    if (res.enabled !== true) {
      // one retry, as the runtime does (47-select)
      deselect(comp);
      layer.selected = true;
      res.retry = safe(function () { app.executeCommand(cmd); return "ok"; });
      res.enabled = safe(function () { return layer.property("ADBE Layer Styles").property(group).enabled === true; });
    }
    var ranges = {};
    var after = {};
    for (var i = 0; i < values.length; i++) {
      var mn = values[i][0];
      var p = layer.property("ADBE Layer Styles").property(group).property(mn);
      if (recordRanges) ranges[mn] = describe(p);
      after[mn] = safe(function () { p.setValue(values[i][1]); return p.value; });
    }
    if (recordRanges) {
      var g = layer.property("ADBE Layer Styles").property(group);
      for (var k = 1; k <= g.numProperties; k++) {
        var q = g.property(k);
        if (!ranges.hasOwnProperty(q.matchName)) ranges[q.matchName] = describe(q);
      }
      res.ranges = ranges;
    }
    res.after = after;
    deselect(comp);
    return res;
  }

  function save(comp, id, c) {
    c.files = [];
    for (var f = 0; f < 2; f++) {
      var file = "p13_" + id + "_f" + f + ".png";
      PROBE.savePng(comp, f / FPS, file);
      c.files.push(file);
    }
  }

  function squareCase(id, group, kind, value) {
    return { id: id, group: group, kind: kind, value: value, comp: "p13_" + id, size: [320, 320], rect: [120, 120, 80, 80], margin: 116 };
  }

  function run(id, fn) {
    try { fn(); } catch (e) { PROBE.err(id, e); }
  }

  // ---- 1. layer blur: Gaussian Blur, Repeat Edge Pixels off
  var BLUR = [2, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
  for (var b = 0; b < BLUR.length; b++) {
    (function (v) {
      run("blur_" + v, function () {
        var c = squareCase("blur_" + pad(v), "blur", "blur", v);
        c.fg = 32;
        c.guess = SIGMA_PER_BLURRINESS * v;
        var comp = mkComp(c.comp, 320, 320);
        var l = addRect(comp, "square", 160, 160, 80, 80, DARK);
        c.readback = addEffect(l, "ADBE Gaussian Blur 2", [["ADBE Gaussian Blur 2-0001", v], ["ADBE Gaussian Blur 2-0002", 1], ["ADBE Gaussian Blur 2-0003", 0]]);
        save(comp, c.id, c);
        cases.push(c);
      });
    })(BLUR[b]);
  }

  // ---- 2. background blur: the runtime's adjustment-layer construction over the Figma stripes
  var BG = [8, 12, 16, 20, 24, 32, 48];
  var STRIPES = [];
  for (var s = 0; s < 8; s++) STRIPES.push([220 + 80 * s, 260 + 80 * s]);
  for (var g = 0; g < BG.length; g++) {
    (function (v) {
      run("bgblur_" + v, function () {
        var id = "bgblur_" + pad(v);
        var c = { id: id, group: "bgblur", kind: "bgblur", value: v, comp: "p13_" + id, size: [900, 200], rect: [400, 65, 320, 70], stripes: STRIPES, inset: 12, guess: SIGMA_PER_BLURRINESS * v };
        var comp = mkComp(c.comp, 900, 200);
        for (var k = 0; k < STRIPES.length; k++) addRect(comp, "stripe " + (k + 1), STRIPES[k][0] + 20, 100, 40, 200, DARK);
        var margin = Math.ceil(3 * SIGMA_PER_BLURRINESS * v);
        var W = 320 + 2 * margin;
        var H = 70 + 2 * margin;
        var adj = comp.layers.addSolid([1, 1, 1], "bg blur adjustment " + W + "x" + H, W, H, 1);
        adj.adjustmentLayer = true;
        adj.property("ADBE Transform Group").property("ADBE Position").setValue([560, 100]);
        adj.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
        var shp = new Shape();
        shp.vertices = [[margin, margin], [margin + 320, margin], [margin + 320, margin + 70], [margin, margin + 70]];
        shp.closed = true;
        adj.property("ADBE Mask Parade").property(1).property("ADBE Mask Shape").setValue(shp);
        c.construction = { margin: margin, solid: [W, H], maskMode: safe(function () { return String(adj.property("ADBE Mask Parade").property(1).maskMode); }) };
        c.readback = addEffect(adj, "ADBE Gaussian Blur 2", [["ADBE Gaussian Blur 2-0001", v], ["ADBE Gaussian Blur 2-0002", 1], ["ADBE Gaussian Blur 2-0003", 1]]);
        addRect(comp, "panel fill white 20%", 560, 100, 320, 70, 1, 20);
        save(comp, c.id, c);
        cases.push(c);
      });
    })(BG[g]);
  }

  // ---- 3. Drop Shadow effect: direction 180, distance 8, raw opacity 127.5, softness bracket
  var SOFT = [2, 4, 8, 12, 16, 24, 32, 48, 64];
  function fxShadow(id, group, soft, raw) {
    run(id, function () {
      var c = squareCase(id, group, "shadow", soft);
      c.opacity = raw;
      c.offset = [0, 8];
      c.fixSpread = 0;
      c.guess = soft / 3;
      var comp = mkComp(c.comp, 320, 320);
      var l = addRect(comp, "square", 160, 160, 80, 80, DARK);
      c.readback = addEffect(l, "ADBE Drop Shadow", [["ADBE Drop Shadow-0001", [0, 0, 0, 1]], ["ADBE Drop Shadow-0002", raw], ["ADBE Drop Shadow-0003", 180], ["ADBE Drop Shadow-0004", 8], ["ADBE Drop Shadow-0005", soft], ["ADBE Drop Shadow-0006", 0]]);
      save(comp, c.id, c);
      cases.push(c);
    });
  }
  for (var d = 0; d < SOFT.length; d++) fxShadow("fxshadow_" + pad(SOFT[d]), "fxshadow", SOFT[d], 127.5);
  fxShadow("fxshadow_opacity255", "fxshadow-opacity", 16, 255);

  // ---- 4. Drop Shadow layer style (9000)
  var first = true;
  function styleShadow(id, group, size, opacity, spread) {
    run(id, function () {
      var c = squareCase(id, group, "shadow", size);
      c.opacity = opacity;
      c.spread = spread;
      c.offset = [0, 8];
      if (spread === 0) c.fixSpread = 0;
      c.guess = size / 3;
      var comp = mkComp(c.comp, 320, 320);
      var l = addRect(comp, "square", 160, 160, 80, 80, DARK);
      var res = applyStyle(comp, l, 9000, "dropShadow/enabled", [["dropShadow/color", [0, 0, 0, 1]], ["dropShadow/useGlobalAngle", 0], ["dropShadow/localLightingAngle", 90], ["dropShadow/distance", 8], ["dropShadow/chokeMatte", spread], ["dropShadow/blur", size], ["dropShadow/opacity", opacity]], first);
      if (first) {
        readback.dropShadow = res.ranges;
        first = false;
      }
      c.style = { exec: res.exec, enabled: res.enabled, retry: res.retry };
      c.readback = res.after;
      save(comp, c.id, c);
      cases.push(c);
    });
  }
  var SIZE = [2, 4, 8, 12, 16, 24, 32, 48];
  for (var z = 0; z < SIZE.length; z++) styleShadow("styleshadow_" + pad(SIZE[z]), "styleshadow", SIZE[z], 50, 0);
  styleShadow("styleshadow_opacity100", "styleshadow-opacity", 16, 100, 0);
  styleShadow("styleshadow_opacity25", "styleshadow-opacity", 16, 25, 0);
  styleShadow("styleshadow_spread43", "styleshadow-spread", 14, 50, 43);
  styleShadow("styleshadow_spread50", "styleshadow-spread", 8, 50, 50);

  // ---- 5. Inner Shadow layer style (9001) on a 217 grey square
  var firstInner = true;
  var INNER = [2, 4, 6, 8, 12, 16, 24];
  for (var n = 0; n < INNER.length; n++) {
    (function (size) {
      var id = "styleinner_" + pad(size);
      run(id, function () {
        var c = squareCase(id, "styleinner", "inner", size);
        c.opacity = 50;
        c.offset = [4, 4];
        c.fixSpread = 0;
        c.fill = 217;
        c.guess = size / 3;
        var comp = mkComp(c.comp, 320, 320);
        var l = addRect(comp, "square", 160, 160, 80, 80, LIGHT);
        var res = applyStyle(comp, l, 9001, "innerShadow/enabled", [["innerShadow/color", [0, 0, 0, 1]], ["innerShadow/useGlobalAngle", 0], ["innerShadow/localLightingAngle", 135], ["innerShadow/distance", 5.656854], ["innerShadow/chokeMatte", 0], ["innerShadow/blur", size], ["innerShadow/opacity", 50]], firstInner);
        if (firstInner) {
          readback.innerShadow = res.ranges;
          firstInner = false;
        }
        c.style = { exec: res.exec, enabled: res.enabled, retry: res.retry };
        c.readback = res.after;
        save(comp, c.id, c);
        cases.push(c);
      });
    })(INNER[n]);
  }

  PROBE.add("bitsPerChannel", safe(function () { return app.project.bitsPerChannel; }));
  PROBE.add("styleReadback", readback);
  PROBE.add("cases", cases);
  PROBE.end();
})();
