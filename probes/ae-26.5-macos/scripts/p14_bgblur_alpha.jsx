#include "evidence.jsx"
// p14_bgblur_alpha.jsx : the glass chip alpha deficit (M5 of docs/research/ae-26.5-phase1-measurements.md), ES3.
// An adjustment layer with Gaussian Blur over an opaque backdrop, the construction varied one switch at a time:
// mask (Add) or no mask or a track matte, Repeat Edge Pixels on or off, the solid grown past the region or not,
// parented to a layer at a half-pixel position or not, a rounded region, the legacy blur. Every comp is 900 x 200
// with an opaque white solid and eight dark stripes (the p13 backdrop), or a flat opaque grey for the "flat" cases;
// the region is the p13 panel (400, 65, 320 x 70). No fill above the adjustment layer, so the frame shows the blur
// alone. Frames 0 and 1 are saved through saveFrameToPng at 8 bpc. The payload lists every case's switches.
(function () {
  PROBE.begin("p14_bgblur_alpha");
  PROBE.add("os", $.os);
  var FPS = 30;
  var DUR = 2 / FPS;
  var DARK = 32 / 255;
  var SIGMA = 0.2805; // p13: AE Gaussian Blur sigma per unit of blurriness
  var RX = 400, RY = 65, RW = 320, RH = 70;
  var cases = [];

  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }

  function addRect(comp, name, cx, cy, w, h, grey, round) {
    var l = comp.layers.addShape();
    l.name = name;
    l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    var g = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    g.addProperty("ADBE Vector Shape - Rect");
    g = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    g.property(1).property("ADBE Vector Rect Size").setValue([w, h]);
    if (round) g.property(1).property("ADBE Vector Rect Roundness").setValue(round);
    g.addProperty("ADBE Vector Graphic - Fill");
    g = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    g.property(2).property("ADBE Vector Fill Color").setValue([grey, grey, grey, 1]);
    l.property("ADBE Transform Group").property("ADBE Position").setValue([cx, cy]);
    return l;
  }

  // a rectangle (optionally rounded with circular-arc handles) as a mask Shape, in layer space offset by (ox, oy)
  function regionShape(ox, oy, r) {
    var s = new Shape();
    var x0 = ox, y0 = oy, x1 = ox + RW, y1 = oy + RH;
    if (!r) {
      s.vertices = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    } else {
      var k = r * 0.5523;
      s.vertices = [[x0 + r, y0], [x1 - r, y0], [x1, y0 + r], [x1, y1 - r], [x1 - r, y1], [x0 + r, y1], [x0, y1 - r], [x0, y0 + r]];
      s.inTangents = [[-k, 0], [0, 0], [0, -k], [0, 0], [k, 0], [0, 0], [0, k], [0, 0]];
      s.outTangents = [[0, 0], [k, 0], [0, 0], [0, k], [0, 0], [-k, 0], [0, 0], [0, -k]];
    }
    s.closed = true;
    return s;
  }

  // one case: c.v blurriness, c.mask "mask" | "none" | "matte", c.re 0 | 1, c.grow true | false, c.parent false | true,
  // c.round 0 | radius, c.flat backdrop flat grey, c.legacy the legacy Gaussian Blur matchName, c.sigmas the margin in sigmas
  function build(c) {
    var comp = app.project.items.addComp("p14_" + c.id, 900, 200, 1, DUR, FPS);
    comp.bgColor = [1, 1, 1];
    if (c.flat) {
      comp.layers.addSolid([0.5, 0.5, 0.5], "bg grey", 900, 200, 1);
    } else {
      comp.layers.addSolid([1, 1, 1], "bg white", 900, 200, 1);
      for (var k = 0; k < 8; k++) addRect(comp, "stripe " + (k + 1), 240 + 80 * k, 100, 40, 200, DARK, 0);
    }
    var margin = c.grow ? Math.ceil(c.sigmas * SIGMA * c.v) : 0;
    var W = RW + 2 * margin, H = RH + 2 * margin;
    var adj = comp.layers.addSolid([1, 1, 1], "adj " + c.id, W, H, 1);
    adj.adjustmentLayer = true;
    // layer space: the region sits at (margin, margin); comp space: the region at (RX, RY)
    adj.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([0, 0]);
    adj.property("ADBE Transform Group").property("ADBE Position").setValue([RX - margin, RY - margin]);
    if (c.parent) {
      // a parent at a half-pixel position, as the glass chip's precomp layer (281, 110.5) carries the plate
      var host = addRect(comp, "host", 300.5, 100.5, 10, 10, DARK, 0);
      host.enabled = false;
      host.moveToEnd();
      adj.parent = host;
    }
    if (c.mask === "mask") {
      adj.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
      adj.property("ADBE Mask Parade").property(1).property("ADBE Mask Shape").setValue(regionShape(margin, margin, c.round));
    }
    var mn = c.legacy ? "ADBE Gaussian Blur" : "ADBE Gaussian Blur 2";
    var fx = adj.property("ADBE Effect Parade").addProperty(mn);
    var idx = fx.propertyIndex;
    var e = adj.property("ADBE Effect Parade").property(idx);
    c.readback = {};
    c.readback.blurriness = safe(function () { e.property(1).setValue(c.v); return e.property(1).value; });
    c.params = [];
    for (var p = 1; p <= e.numProperties; p++) c.params.push(safe(function () { return e.property(p).matchName + "=" + e.property(p).value; }));
    if (!c.legacy) {
      c.readback.dimensions = safe(function () { e.property("ADBE Gaussian Blur 2-0002").setValue(1); return e.property("ADBE Gaussian Blur 2-0002").value; });
      c.readback.repeatEdge = safe(function () { e.property("ADBE Gaussian Blur 2-0003").setValue(c.re); return e.property("ADBE Gaussian Blur 2-0003").value; });
    }
    if (c.mask === "matte") {
      var m = addRect(comp, "matte " + c.id, RX + RW / 2, RY + RH / 2, RW, RH, 1, c.round);
      // the matte goes directly above its consumer, as the runtime's matte rule places it
      m.moveBefore(comp.layer(adj.index));
      c.readback.matte = safe(function () { adj.setTrackMatte(m, TrackMatteType.ALPHA); return String(adj.trackMatteType); });
    }
    c.margin = margin;
    c.comp = comp.name;
    c.files = [];
    for (var f = 0; f < 2; f++) {
      var file = "p14_" + c.id + "_f" + f + ".png";
      PROBE.savePng(comp, f / FPS, file);
      c.files.push(file);
    }
    cases.push(c);
  }

  function run(c) {
    try { build(c); } catch (e) { PROBE.err(c.id, e); }
  }

  var VS = [12, 32];
  for (var i = 0; i < VS.length; i++) {
    var v = VS[i];
    run({ id: "mask_re1_v" + v, v: v, mask: "mask", re: 1, grow: true, sigmas: 3, parent: false, round: 0 });
    run({ id: "mask_re0_v" + v, v: v, mask: "mask", re: 0, grow: true, sigmas: 3, parent: false, round: 0 });
    run({ id: "mask_re0_4s_v" + v, v: v, mask: "mask", re: 0, grow: true, sigmas: 4, parent: false, round: 0 });
    run({ id: "none_re1_v" + v, v: v, mask: "none", re: 1, grow: true, sigmas: 3, parent: false, round: 0 });
    run({ id: "none_re0_v" + v, v: v, mask: "none", re: 0, grow: true, sigmas: 3, parent: false, round: 0 });
    run({ id: "exact_re1_v" + v, v: v, mask: "none", re: 1, grow: false, sigmas: 0, parent: false, round: 0 });
    run({ id: "matte_re1_v" + v, v: v, mask: "matte", re: 1, grow: true, sigmas: 3, parent: false, round: 0 });
    run({ id: "matte_re0_v" + v, v: v, mask: "matte", re: 0, grow: true, sigmas: 3, parent: false, round: 0 });
    run({ id: "mask_re1_parent_v" + v, v: v, mask: "mask", re: 1, grow: true, sigmas: 3, parent: true, round: 0 });
    run({ id: "mask_re1_round_v" + v, v: v, mask: "mask", re: 1, grow: true, sigmas: 3, parent: false, round: 14 });
    run({ id: "mask_re0_round_v" + v, v: v, mask: "mask", re: 0, grow: true, sigmas: 3, parent: false, round: 14 });
    run({ id: "mask_re1_flat_v" + v, v: v, mask: "mask", re: 1, grow: true, sigmas: 3, parent: false, round: 0, flat: true });
    run({ id: "mask_re0_flat_v" + v, v: v, mask: "mask", re: 0, grow: true, sigmas: 3, parent: false, round: 0, flat: true });
    run({ id: "none_re1_flat_v" + v, v: v, mask: "none", re: 1, grow: true, sigmas: 3, parent: false, round: 0, flat: true });
    run({ id: "legacy_mask_v" + v, v: v, mask: "mask", re: 1, grow: true, sigmas: 3, parent: false, round: 0, legacy: true });
  }

  PROBE.add("bitsPerChannel", safe(function () { return app.project.bitsPerChannel; }));
  PROBE.add("region", [RX, RY, RW, RH]);
  PROBE.add("cases", cases);
  PROBE.end();
})();
