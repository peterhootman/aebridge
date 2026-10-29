#include "evidence.jsx"
// p15_bgblur_kernel.jsx : which blur draws a clean Gaussian through an adjustment layer (follow-up to p14, ES3).
// p14 found that Gaussian Blur (ADBE Gaussian Blur 2) applied by an adjustment layer over the p13 stripes rings (the
// dark side of every edge dips below the darkest backdrop value) while the same effect on a shape layer fits a Gaussian
// (p13), and that the legacy Gaussian Blur through the same adjustment layer does not ring. This run brackets the curves:
// the adjustment construction with Repeat Edge Pixels off (the p14 answer to the alpha deficit) for Gaussian Blur,
// Gaussian Blur (Legacy) and Fast Box Blur, plus Gaussian Blur on a precomp layer of the same backdrop (not an
// adjustment layer). Every comp is 900 x 200, the p13 stripes over opaque white, the region (400, 65, 320 x 70), no fill.
(function () {
  PROBE.begin("p15_bgblur_kernel");
  PROBE.add("os", $.os);
  var FPS = 30;
  var DUR = 2 / FPS;
  var DARK = 32 / 255;
  var RX = 400, RY = 65, RW = 320, RH = 70;
  var cases = [];

  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }

  function addRect(comp, name, cx, cy, w, h, grey) {
    var l = comp.layers.addShape();
    l.name = name;
    l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    var g = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    g.addProperty("ADBE Vector Shape - Rect");
    g = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    g.property(1).property("ADBE Vector Rect Size").setValue([w, h]);
    g.addProperty("ADBE Vector Graphic - Fill");
    g = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    g.property(2).property("ADBE Vector Fill Color").setValue([grey, grey, grey, 1]);
    l.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy]);
    return l;
  }

  function backdrop(comp) {
    comp.layers.addSolid([1, 1, 1], "bg white", 900, 200, 1);
    for (var k = 0; k < 8; k++) addRect(comp, "stripe " + (k + 1), 240 + 80 * k, 100, 40, 200, DARK);
  }

  // writes [index, value] pairs on an effect by parameter index and records every parameter's matchName=value
  function addFx(layer, mn, pairs, c) {
    var fx = layer.property("ADBE Effect Parade").addProperty(mn);
    var idx = fx.propertyIndex;
    var e = layer.property("ADBE Effect Parade").property(idx);
    c.written = [];
    for (var i = 0; i < pairs.length; i++) {
      c.written.push(safe(function () { e.property(pairs[i][0]).setValue(pairs[i][1]); return e.property(pairs[i][0]).matchName + "=" + e.property(pairs[i][0]).value; }));
    }
    c.params = [];
    for (var p = 1; p <= e.numProperties; p++) c.params.push(safe(function () { return e.property(p).matchName + "=" + e.property(p).value; }));
  }

  function save(comp, c) {
    c.comp = comp.name;
    c.files = [];
    for (var f = 0; f < 2; f++) {
      var file = "p15_" + c.id + "_f" + f + ".png";
      PROBE.savePng(comp, f / FPS, file);
      c.files.push(file);
    }
    cases.push(c);
  }

  // the adjustment construction: a solid grown by `margin`, a mask (Add) of the region, the effect
  function adjustment(c, mn, pairs, margin) {
    var comp = app.project.items.addComp("p15_" + c.id, 900, 200, 1, DUR, FPS);
    comp.bgColor = [1, 1, 1];
    backdrop(comp);
    var W = RW + 2 * margin, H = RH + 2 * margin;
    var adj = comp.layers.addSolid([1, 1, 1], "adj " + c.id, W, H, 1);
    adj.adjustmentLayer = true;
    adj.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([0, 0]);
    adj.property("ADBE Transform Group").property("ADBE Position").setValue([RX - margin, RY - margin]);
    adj.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    var s = new Shape();
    s.vertices = [[margin, margin], [margin + RW, margin], [margin + RW, margin + RH], [margin, margin + RH]];
    s.closed = true;
    adj.property("ADBE Mask Parade").property(1).property("ADBE Mask Shape").setValue(s);
    c.margin = margin;
    addFx(adj, mn, pairs, c);
    save(comp, c);
  }

  function run(c, fn) {
    try { fn(c); } catch (e) { PROBE.err(c.id, e); }
  }

  var GB = [4, 8, 12, 16, 24, 32, 48];
  for (var i = 0; i < GB.length; i++) {
    (function (v) {
      run({ id: "gb2_v" + v, kind: "gb2", v: v }, function (c) {
        adjustment(c, "ADBE Gaussian Blur 2", [[1, v], [2, 1], [3, 0]], Math.ceil(3 * 0.2805 * v));
      });
      run({ id: "legacy_v" + v, kind: "legacy", v: v }, function (c) {
        adjustment(c, "ADBE Gaussian Blur", [[1, v], [2, 1]], Math.ceil(3 * 0.45 * v));
      });
    })(GB[i]);
  }
  var BOX = [2, 4, 6, 8, 12, 16];
  for (var b = 0; b < BOX.length; b++) {
    (function (r) {
      run({ id: "box3_r" + r, kind: "box3", v: r }, function (c) {
        adjustment(c, "ADBE Box Blur2", [[1, r], [2, 3], [3, 1], [4, 0]], 4 * r);
      });
    })(BOX[b]);
  }
  // Gaussian Blur on a precomp layer of the same backdrop (an ordinary layer, not an adjustment layer)
  var PRE = [12, 32];
  for (var q = 0; q < PRE.length; q++) {
    (function (v) {
      run({ id: "precomp_gb2_v" + v, kind: "precomp-gb2", v: v }, function (c) {
        var inner = app.project.items.addComp("p15_backdrop_" + v, 900, 200, 1, DUR, FPS);
        backdrop(inner);
        var comp = app.project.items.addComp("p15_" + c.id, 900, 200, 1, DUR, FPS);
        comp.bgColor = [1, 1, 1];
        var l = comp.layers.add(inner);
        addFx(l, "ADBE Gaussian Blur 2", [[1, v], [2, 1], [3, 1]], c);
        save(comp, c);
      });
    })(PRE[q]);
  }

  PROBE.add("bitsPerChannel", safe(function () { return app.project.bitsPerChannel; }));
  PROBE.add("region", [RX, RY, RW, RH]);
  PROBE.add("cases", cases);
  PROBE.end();
})();
