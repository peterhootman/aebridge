#include "evidence.jsx"
(function () {
  PROBE.begin("p09_throughput");
  var D = PROBE.dataDir;
  function now() { return new Date().getTime(); }
  function bezierShape(cx, cy, r) {
    var s = new Shape(), v = [], it = [], ot = [], N = 20;
    for (var i = 0; i < N; i++) {
      var a = i / N * Math.PI * 2, rr = r * (i % 2 ? 0.7 : 1);
      v.push([cx + Math.cos(a) * rr, cy + Math.sin(a) * rr]);
      var tl = rr * 0.2;
      it.push([Math.sin(a) * tl, -Math.cos(a) * tl]); ot.push([-Math.sin(a) * tl, Math.cos(a) * tl]);
    }
    s.vertices = v; s.inTangents = it; s.outTangents = ot; s.closed = true;
    return s;
  }
  function buildShapeLayers(comp, n, withEase) {
    var t0 = now();
    for (var i = 0; i < n; i++) {
      var l = comp.layers.addShape(); l.name = "s" + i;
      var g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      var c = g.property("ADBE Vectors Group");
      var p = c.addProperty("ADBE Vector Shape - Group");
      p.property("ADBE Vector Shape").setValue(bezierShape(0, 0, 40));
      var st = c.addProperty("ADBE Vector Graphic - Stroke");
      st.property("ADBE Vector Stroke Color").setValue([0, 0, 0, 1]); st.property("ADBE Vector Stroke Width").setValue(2);
      var f = c.addProperty("ADBE Vector Graphic - Fill");
      f.property("ADBE Vector Fill Color").setValue([(i % 10) / 10, 0.5, 1 - (i % 10) / 10, 1]);
      var pos = l.property("ADBE Transform Group").property("ADBE Position");
      pos.setValuesAtTimes([0, 1], [[100 + (i % 30) * 20, 100 + Math.floor(i / 30) * 40], [140 + (i % 30) * 20, 120 + Math.floor(i / 30) * 40]]);
      if (withEase) {
        pos.setInterpolationTypeAtKey(1, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
        pos.setInterpolationTypeAtKey(2, KeyframeInterpolationType.BEZIER, KeyframeInterpolationType.BEZIER);
        pos.setTemporalEaseAtKey(1, [new KeyframeEase(0, 75)], [new KeyframeEase(0, 75)]);
        pos.setTemporalEaseAtKey(2, [new KeyframeEase(0, 75)], [new KeyframeEase(0, 75)]);
      }
    }
    return now() - t0;
  }
  try {
    var comp = app.project.items.addComp("p09", 800, 600, 1, 2, 30);
    comp.openInViewer();
    // 300 shape layers inside one undo group
    app.beginUndoGroup("build");
    var ms50 = buildShapeLayers(comp, 50, true);
    var per = ms50 / 50;
    var more = Math.min(250, Math.floor((45000 - ms50) / Math.max(per, 1)));
    if (more < 0) more = 0;
    var msMore = more > 0 ? buildShapeLayers(comp, more, true) : 0;
    app.endUndoGroup();
    var nTot = 50 + more, msTot = ms50 + msMore;
    PROBE.add("shapeLayers_withUndoGroup", { first50_ms: ms50, first50_per_layer_ms: Math.round(per * 100) / 100, extra_layers: more, extra_ms: msMore, total_layers: nTot, total_ms: msTot, per_layer_ms: Math.round(msTot / nTot * 100) / 100, budget_note: "50 timed first, then filled to a 45 s budget, max 300" });
    // 100 without undo group vs 100 with, in fresh comps
    var c1 = app.project.items.addComp("p09_noUndo", 800, 600, 1, 2, 30); c1.openInViewer();
    var msNo = buildShapeLayers(c1, 50, true);
    var c2 = app.project.items.addComp("p09_undo", 800, 600, 1, 2, 30); c2.openInViewer();
    app.beginUndoGroup("build50"); var msYes = buildShapeLayers(c2, 50, true); app.endUndoGroup();
    var c3 = app.project.items.addComp("p09_noUndo2", 800, 600, 1, 2, 30); c3.openInViewer();
    var msNo2 = buildShapeLayers(c3, 50, true);
    PROBE.add("shape50_undoGroup_compare", { noUndo_ms: msNo, withUndo_ms: msYes, noUndo_again_ms: msNo2 });
    // viewer closed (comp not active) vs open
    var c4 = app.project.items.addComp("p09_notViewed", 800, 600, 1, 2, 30);
    comp.openInViewer();
    var msHidden = buildShapeLayers(c4, 50, true);
    PROBE.add("shape50_compNotInViewer_ms", msHidden);
    // 50 text layers
    var t0 = now();
    for (var i = 0; i < 50; i++) {
      var tl = comp.layers.addText("Text layer " + i);
      var tp = tl.property("ADBE Text Properties").property("ADBE Text Document");
      var td = tp.value; td.fontSize = 24; td.font = "Helvetica"; td.fillColor = [0, 0, 0]; td.text = "Label " + i + "\rsecond line"; tp.setValue(td);
      tl.property("ADBE Transform Group").property("ADBE Position").setValue([50 + (i % 10) * 70, 50 + Math.floor(i / 10) * 100]);
    }
    var msText = now() - t0;
    PROBE.add("text50", { total_ms: msText, per_layer_ms: Math.round(msText / 50 * 100) / 100 });
    // 20 gradient presets
    var ffx = new File(D + "/a2.ffx");
    t0 = now();
    var applied = 0;
    for (var k = 0; k < 20; k++) {
      var l = comp.layers.addShape(); l.name = "g" + k;
      var g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      var c = g.property("ADBE Vectors Group");
      c.addProperty("ADBE Vector Shape - Rect").property("ADBE Vector Rect Size").setValue([60, 40]);
      var gf = c.addProperty("ADBE Vector Graphic - G-Fill");
      PROBE.deselectAll(comp);
      gf.selected = true;
      var before = comp.numLayers;
      l.applyPreset(ffx);
      if (comp.numLayers === before) applied++;
      gf.selected = false; l.selected = false;
    }
    var msGrad = now() - t0;
    PROBE.add("gradient20", { total_ms: msGrad, per_layer_ms: Math.round(msGrad / 20 * 100) / 100, applied_ok: applied });
    // deselectAll cost note: time a deselectAll over 400 layers
    t0 = now(); PROBE.deselectAll(comp); PROBE.add("deselectAll_allLayers_ms", { ms: now() - t0, layers: comp.numLayers });
    PROBE.add("final_numLayers", comp.numLayers);
    PROBE.savePng(comp, 0.5, "p09_throughput.png");
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
