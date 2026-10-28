#include "evidence.jsx"
(function () {
  PROBE.begin("p12_misc");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function rectShape(cx, cy, w, h) { var s = new Shape(); s.vertices = [[cx - w / 2, cy - h / 2], [cx + w / 2, cy - h / 2], [cx + w / 2, cy + h / 2], [cx - w / 2, cy + h / 2]]; s.closed = true; return s; }
  function shapeRect(comp, name, pos, w, h, fill, strokeW, strokeColor) {
    var l = comp.layers.addShape(); l.name = name;
    var g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    var c = g.property("ADBE Vectors Group");
    var p = c.addProperty("ADBE Vector Shape - Group"); p.property("ADBE Vector Shape").setValue(rectShape(0, 0, w, h));
    if (strokeW) { var st = c.addProperty("ADBE Vector Graphic - Stroke"); st.property("ADBE Vector Stroke Width").setValue(strokeW); st.property("ADBE Vector Stroke Color").setValue(strokeColor); st.property("ADBE Vector Stroke Line Join").setValue(2); }
    var f = c.addProperty("ADBE Vector Graphic - Fill"); f.property("ADBE Vector Fill Color").setValue(fill);
    l.property("ADBE Transform Group").property("ADBE Position").setValue(pos);
    return l;
  }
  try {
    // (a) inside-stroke emulation
    var cA = app.project.items.addComp("a_inside", 400, 200, 1, 1, 30);
    cA.layers.addSolid([1, 1, 1], "bg", 400, 200, 1);
    shapeRect(cA, "ref_center10", [100, 100], 120, 80, [0.8, 0.8, 0.8, 1], 10, [0, 0, 1, 1]);
    var lIn = shapeRect(cA, "inside_20_masked", [300, 100], 120, 80, [0.8, 0.8, 0.8, 1], 20, [0, 0, 1, 1]);
    var mask = lIn.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    mask.property("ADBE Mask Shape").setValue(rectShape(0, 0, 120, 80));
    var A = { maskMode: String(mask.maskMode), maskVerts_sameAsShape: true, maskPathValue: safe(function () { return mask.property("ADBE Mask Shape").value.vertices; }) };
    A.layer_anchor = lIn.property("ADBE Transform Group").property("ADBE Anchor Point").value;
    A.layer_pos = lIn.property("ADBE Transform Group").property("ADBE Position").value;
    A.sourceRect = safe(function () { var r = lIn.sourceRectAtTime(0, false); return [r.left, r.top, r.width, r.height]; });
    PROBE.add("a_inside", A);
    PROBE.savePng(cA, 0, "p12_a_inside.png");
    // alternative: mask placed at comp-centre offset (if mask space origin is the layer's top-left rather than the anchor)
    var cA2 = app.project.items.addComp("a_inside_alt", 400, 200, 1, 1, 30);
    cA2.layers.addSolid([1, 1, 1], "bg", 400, 200, 1);
    var lIn2 = shapeRect(cA2, "inside_20_masked_alt", [300, 100], 120, 80, [0.8, 0.8, 0.8, 1], 20, [0, 0, 1, 1]);
    var mask2 = lIn2.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    mask2.property("ADBE Mask Shape").setValue(rectShape(200, 100, 120, 80));
    PROBE.savePng(cA2, 0, "p12_a_inside_alt.png");
    PROBE.add("a_samples", { note: "ref: stroke band x in [35,45] and [155,165]; inside: expect blue only in [240,250] and [350,360]; sample (237,100) (245,100) (300,100) (355,100) (363,100)" });
    // (b) dash offset sign + dash activation
    var cB = app.project.items.addComp("b_dash", 400, 240, 1, 1, 30);
    cB.layers.addSolid([1, 1, 1], "bg", 400, 240, 1);
    function dashLine(name, y, offset, useAddProperty) {
      var l = cB.layers.addShape(); l.name = name;
      var g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      var c = g.property("ADBE Vectors Group");
      var p = c.addProperty("ADBE Vector Shape - Group"); var s = new Shape(); s.vertices = [[-180, 0], [180, 0]]; s.closed = false; p.property("ADBE Vector Shape").setValue(s);
      var st = c.addProperty("ADBE Vector Graphic - Stroke"); st.property("ADBE Vector Stroke Width").setValue(6); st.property("ADBE Vector Stroke Color").setValue([0, 0, 0, 1]); st.property("ADBE Vector Stroke Line Cap").setValue(1);
      var d = st.property("ADBE Vector Stroke Dashes");
      var r = { name: name, y: y, offset: offset, useAddProperty: useAddProperty, numDashProps_before: d.numProperties };
      r.flags_before = safe(function () { var q = d.property("ADBE Vector Stroke Dash 1"); return { elided: q.elided, enabled: q.enabled, isModified: q.isModified, active: q.active }; });
      if (useAddProperty === true) {
        var pd = safe(function () { return d.addProperty("ADBE Vector Stroke Dash 1"); });
        var pg = safe(function () { return d.addProperty("ADBE Vector Stroke Gap 1"); });
        var po = safe(function () { return d.addProperty("ADBE Vector Stroke Offset"); });
        r.set = safe(function () { pd.setValue(10); pg.setValue(10); po.setValue(offset); return "ok"; });
        r.flags_after = safe(function () { var q = d.property("ADBE Vector Stroke Dash 1"); return { elided: q.elided, enabled: q.enabled, isModified: q.isModified, active: q.active }; });
      } else if (useAddProperty === false) {
        r.set = safe(function () { d.property("ADBE Vector Stroke Dash 1").setValue(10); d.property("ADBE Vector Stroke Gap 1").setValue(10); d.property("ADBE Vector Stroke Offset").setValue(offset); return "ok"; });
      }
      r.numDashProps_after = d.numProperties;
      r.readback = safe(function () { return { dash: d.property("ADBE Vector Stroke Dash 1").value, gap: d.property("ADBE Vector Stroke Gap 1").value, offset: d.property("ADBE Vector Stroke Offset").value }; });
      l.property("ADBE Transform Group").property("ADBE Position").setValue([200, y]);
      return r;
    }
    PROBE.add("b_dash_rows", [dashLine("off0_add", 40, 0, true), dashLine("offP5_add", 80, 5, true), dashLine("offM5_add", 120, -5, true), dashLine("off0_noAdd", 160, 0, false), dashLine("solid_ref", 200, 0, null)]);
    PROBE.savePng(cB, 0, "p12_b_dash.png");
    // (c) shape direction
    var cC = app.project.items.addComp("c_dir", 100, 100, 1, 1, 30);
    var lC = cC.layers.addShape();
    var gC = lC.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group").property("ADBE Vectors Group");
    var rc = gC.addProperty("ADBE Vector Shape - Rect");
    var C = { rect_children: [] }; for (var i = 1; i <= rc.numProperties; i++) { var pc = rc.property(i); var row = pc.matchName + "|" + pc.name; row += "|" + safe(function () { var v = pc.value; return (v instanceof Array) ? v.join(",") : String(v); }); C.rect_children.push(row); }
    var dirR = safe(function () { return rc.property("ADBE Vector Shape Direction"); });
    C.rect_dir_default = safe(function () { return dirR.value; });
    C.rect_dir_set2 = safe(function () { dirR.setValue(2); return dirR.value; });
    C.rect_dir_set3 = safe(function () { dirR.setValue(3); return dirR.value; });
    C.rect_dir_minmax = safe(function () { return [dirR.hasMin ? dirR.minValue : null, dirR.hasMax ? dirR.maxValue : null]; });
    var pg = gC.addProperty("ADBE Vector Shape - Group");
    C.path_children = []; for (var j = 1; j <= pg.numProperties; j++) C.path_children.push(pg.property(j).matchName + "|" + pg.property(j).name);
    var cw = new Shape(); cw.vertices = [[0, 0], [50, 0], [50, 50], [0, 50]]; cw.closed = true;
    var ccw = new Shape(); ccw.vertices = [[0, 0], [0, 50], [50, 50], [50, 0]]; ccw.closed = true;
    pg.property("ADBE Vector Shape").setValue(cw);
    C.path_dir_after_cw = safe(function () { return pg.property("ADBE Vector Shape Direction").value; });
    pg.property("ADBE Vector Shape").setValue(ccw);
    C.path_dir_after_ccw = safe(function () { return pg.property("ADBE Vector Shape Direction").value; });
    C.path_vertices_readback_ccw = safe(function () { return pg.property("ADBE Vector Shape").value.vertices; });
    C.path_dir_set2 = safe(function () { pg.property("ADBE Vector Shape Direction").setValue(2); return pg.property("ADBE Vector Shape Direction").value; });
    C.path_vertices_after_dir2 = safe(function () { return pg.property("ADBE Vector Shape").value.vertices; });
    var ell = gC.addProperty("ADBE Vector Shape - Ellipse"); C.ellipse_dir = safe(function () { return ell.property("ADBE Vector Shape Direction").value; });
    PROBE.add("c_direction", C);
    // (d) 8 vs 16 bpc PNG
    var cD = app.project.items.addComp("d_bpc", 60, 40, 1, 1, 30);
    cD.layers.addSolid([0.5, 0.5, 0.5], "gray50", 60, 40, 1);
    var sD = cD.layers.addSolid([0.2, 0.6, 0.9], "color", 30, 40, 1); sD.property("ADBE Transform Group").property("ADBE Position").setValue([45, 20]);
    var Dd = {};
    app.project.bitsPerChannel = 8; cD.openInViewer();
    Dd.png8 = safe(function () { cD.saveFrameToPng(0, new File(PROBE.outDir + "/p12_d_8bpc.png")); return "ok"; }); PROBE.pngs.push("p12_d_8bpc.png");
    app.project.bitsPerChannel = 16;
    Dd.bpc_read16 = app.project.bitsPerChannel;
    Dd.png16 = safe(function () { cD.saveFrameToPng(0, new File(PROBE.outDir + "/p12_d_16bpc.png")); return "ok"; }); PROBE.pngs.push("p12_d_16bpc.png");
    app.project.bitsPerChannel = 32;
    Dd.bpc_read32 = app.project.bitsPerChannel;
    Dd.png32 = safe(function () { cD.saveFrameToPng(0, new File(PROBE.outDir + "/p12_d_32bpc.png")); return "ok"; }); PROBE.pngs.push("p12_d_32bpc.png");
    app.project.bitsPerChannel = 8;
    Dd.linearizeWorkingSpace = safe(function () { return app.project.linearizeWorkingSpace; });
    Dd.workingSpace = safe(function () { return app.project.workingSpace; });
    Dd.colorEngine = safe(function () { return String(app.project.colorEngine); });
    PROBE.add("d_bpc", Dd);
    // (e) comments + markers round trip through save/reopen
    var cE = app.project.items.addComp("e_meta", 100, 100, 1, 2, 30);
    cE.comment = "item comment " + String.fromCharCode(0xe9) + " <xml> & \"quotes\"";
    var lE = cE.layers.addSolid([1, 1, 1], "withMeta", 100, 100, 1);
    lE.comment = "layer comment line1\rline2";
    var mv = new MarkerValue("marker comment");
    mv.setParameters({ figmaId: "12:34", kind: "frame", n: "42" });
    mv.duration = 0.5; mv.label = 3; mv.protectedRegion = false;
    lE.property("ADBE Marker").setValueAtTime(1, mv);
    var cm = new MarkerValue("comp marker"); cm.setParameters({ a: "1" }); cE.markerProperty.setValueAtTime(0.5, cm);
    var E = { before: { itemComment: cE.comment, layerComment: lE.comment, params: lE.property("ADBE Marker").keyValue(1).getParameters(), compMarkerParams: cE.markerProperty.keyValue(1).getParameters() } };
    var savePath = PROBE.outDir + "/p12_meta_roundtrip.aep";
    E.save = safe(function () { app.project.save(new File(savePath)); return "ok"; });
    E.closeOpen = safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(savePath)); return app.project.file ? app.project.file.name : null; });
    var cE2 = null; for (var q = 1; q <= app.project.numItems; q++) if (app.project.item(q).name === "e_meta") cE2 = app.project.item(q);
    if (cE2) {
      var lE2 = cE2.layer(1), mk = lE2.property("ADBE Marker");
      E.after = { itemComment: cE2.comment, layerComment: lE2.comment, numMarkers: mk.numKeys, markerTime: mk.keyTime(1), params: mk.keyValue(1).getParameters(), comment: mk.keyValue(1).comment, duration: mk.keyValue(1).duration, label: mk.keyValue(1).label, compMarkerParams: cE2.markerProperty.keyValue(1).getParameters(), compMarkerComment: cE2.markerProperty.keyValue(1).comment };
    } else E.after = "comp e_meta not found after reopen";
    PROBE.add("e_meta", E);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
