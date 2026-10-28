#include "evidence.jsx"
(function () {
  PROBE.begin("p02_gradients");
  var D = PROBE.dataDir;
  function mkComp(name) {
    var c = app.project.items.addComp(name, 240, 160, 1, 1, 30);
    c.layers.addSolid([1, 1, 1], "bg", 240, 160, 1);
    return c;
  }
  function addRectGroup(layer, gname, kinds, size, pos) {
    var grp = layer.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    grp.name = gname;
    var cont = grp.property("ADBE Vectors Group");
    var rect = cont.addProperty("ADBE Vector Shape - Rect");
    rect.property("ADBE Vector Rect Size").setValue(size || [200, 120]);
    if (pos) rect.property("ADBE Vector Rect Position").setValue(pos);
    var made = {};
    for (var i = 0; i < kinds.length; i++) {
      var p = cont.addProperty(kinds[i]);
      made[kinds[i]] = p;
      if (kinds[i] === "ADBE Vector Graphic - Stroke") { p.property("ADBE Vector Stroke Width").setValue(6); p.property("ADBE Vector Stroke Color").setValue([0, 0, 0, 1]); }
      if (kinds[i] === "ADBE Vector Graphic - G-Stroke") { p.property("ADBE Vector Stroke Width").setValue(30); }
      if (kinds[i] === "ADBE Vector Graphic - Fill") { p.property("ADBE Vector Fill Color").setValue([0.5, 0.5, 0.5, 1]); }
    }
    return { group: grp, contents: cont, made: made };
  }
  function contentsOf(cont) { var a = []; for (var i = 1; i <= cont.numProperties; i++) a.push(cont.property(i).matchName); return a; }
  function build(id, kinds, structureName) {
    var comp = mkComp(id);
    var layer = comp.layers.addShape();
    layer.name = "L_" + id;
    var g1, g2, target;
    if (structureName === "C") {
      g1 = addRectGroup(layer, "Group 1", ["ADBE Vector Graphic - Fill"], [200, 120], [0, 0]);
      g2 = addRectGroup(layer, "Group 2", kinds, [120, 70], [40, 20]);
      target = g2.made[kinds[kinds.length - 1]];
      // sibling-reference validity after adding Group 2 (ExtendScript invalidation check)
      var inv = {};
      try { inv.g1_group_name = g1.group.name; } catch (e) { inv.g1_group_err = e.toString(); }
      try { inv.g1_contents_num = g1.contents.numProperties; } catch (e) { inv.g1_contents_err = e.toString(); }
      try { inv.g1_fill_mn = g1.made["ADBE Vector Graphic - Fill"].matchName; } catch (e) { inv.g1_fill_err = e.toString(); }
      PROBE.add("siblingRef_after_addGroup2_" + id, inv);
      // re-fetch by index
      g1 = { group: layer.property("ADBE Root Vectors Group").property(1) };
      g1.contents = g1.group.property("ADBE Vectors Group");
    } else {
      g1 = addRectGroup(layer, "Group 1", kinds);
      target = g1.made[kinds[kinds.length - 1]];
    }
    var r = { structure: structureName, group1: contentsOf(g1.contents) };
    if (g2) r.group2 = contentsOf(g2.contents);
    PROBE.add("structure_" + id, r);
    return { comp: comp, layer: layer, target: target, g1: g1, g2: g2 };
  }
  function applyCase(id, S, ffxName, opts) {
    opts = opts || {};
    var comp = S.comp, layer = S.layer, target = opts.target || S.target;
    var r = { ffx: ffxName };
    var file = new File(D + "/" + ffxName);
    r.ffx_exists = file.exists;
    if (!opts.skipViewer) comp.openInViewer();
    PROBE.deselectAll(comp);
    r.selProps_before_select = comp.selectedProperties.length;
    if (!opts.noSelect) { try { target.selected = true; } catch (e) { r.select_err = e.toString(); } }
    r.selProps = comp.selectedProperties.length;
    r.selProps_mn = [];
    for (var i = 0; i < comp.selectedProperties.length; i++) r.selProps_mn.push(comp.selectedProperties[i].matchName);
    r.selLayers = comp.selectedLayers.length;
    r.numLayers_before = comp.numLayers;
    r.activeItem = app.project.activeItem ? app.project.activeItem.name : null;
    var t0 = PROBE.now();
    try { layer.applyPreset(file); r.apply = "ok"; } catch (e) { r.apply = "err " + e.toString(); }
    r.apply_ms = PROBE.now() - t0;
    r.numLayers_after = comp.numLayers;
    r.selProps_after = comp.selectedProperties.length;
    r.layerNames_after = []; for (var j = 1; j <= comp.numLayers; j++) r.layerNames_after.push(comp.layer(j).name);
    r.target_numProps_after = target.numProperties;
    PROBE.deselectAll(comp);
    PROBE.add("case_" + id, r);
    if (!opts.skipPng) PROBE.savePng(comp, 0, "p02_" + id + ".png");
    return r;
  }
  var GF = "ADBE Vector Graphic - G-Fill", GS = "ADBE Vector Graphic - G-Stroke", ST = "ADBE Vector Graphic - Stroke";
  try {
    // --- Grad Colors scripting surface on a fresh G-Fill
    var S0 = build("probe0", [GF], "A");
    var gc = S0.target.property("ADBE Vector Grad Colors");
    var info = { gfill_children: [] };
    for (var i = 1; i <= S0.target.numProperties; i++) info.gfill_children.push(S0.target.property(i).matchName + " | " + S0.target.property(i).name + " | " + PROBE.pvtName(S0.target.property(i).propertyValueType));
    info.gradColors_pvt = PROBE.pvtName(gc.propertyValueType);
    info.gradColors_canSetValue = gc.canSetValue;
    info.gradColors_canVaryOverTime = gc.canVaryOverTime;
    info.gradColors_numKeys = gc.numKeys;
    info.gradColors_isTimeVarying = gc.isTimeVarying;
    try { var v = gc.value; info.gradColors_value = (v === undefined) ? "undefined" : String(v); } catch (e) { info.gradColors_value_err = e.toString(); }
    try { gc.addKey(0.5); info.addKey = "ok numKeys=" + gc.numKeys; } catch (e) { info.addKey_err = e.toString(); }
    try { gc.setValue(1); info.setValue = "ok"; } catch (e) { info.setValue_err = e.toString(); }
    try { gc.expression = "value"; info.expression_set = "ok"; } catch (e) { info.expression_err = e.toString(); }
    info.gradType_value = S0.target.property("ADBE Vector Grad Type").value;
    info.gradStart_default = S0.target.property("ADBE Vector Grad Start Pt").value;
    info.gradEnd_default = S0.target.property("ADBE Vector Grad End Pt").value;
    PROBE.add("gradColors_surface", info);

    var S;
    S = build("A2", [GF], "A"); applyCase("A2", S, "a2.ffx");
    S = build("A7", [GF], "A"); applyCase("A7", S, "a7.ffx");
    S = build("B2", [ST, GF], "B"); applyCase("B2", S, "b2.ffx");
    S = build("B7", [ST, GF], "B"); applyCase("B7", S, "b7.ffx");
    S = build("C2", [GF], "C"); applyCase("C2", S, "c2.ffx");
    S = build("C7", [GF], "C"); applyCase("C7", S, "c7.ffx");
    S = build("D2", [GS], "D"); applyCase("D2", S, "d2.ffx");
    S = build("D7", [GS], "D"); applyCase("D7", S, "d7.ffx");
    S = build("E2", [ST, GF], "B"); applyCase("E2", S, "e2_wrongidx.ffx");
    S = build("E7", [ST, GF], "B"); applyCase("E7", S, "e7_wrongall.ffx");
    S = build("F0", [ST, GF], "B"); applyCase("F0", S, "f0_template_raw.ffx");
    S = build("F1", [ST, GF], "B"); applyCase("F1", S, "f1_template_subst.ffx");
    S = build("F1a", [GF], "A"); applyCase("F1a", S, "f1_template_subst.ffx");
    // G: start/end set before apply
    S = build("G2", [GF], "A");
    S.target.property("ADBE Vector Grad Start Pt").setValue([-90, -50]);
    S.target.property("ADBE Vector Grad End Pt").setValue([90, 50]);
    S.target.property("ADBE Vector Grad Type").setValue(2);
    var rg = applyCase("G2", S, "g2_startend.ffx");
    PROBE.add("G2_after", { start: S.target.property("ADBE Vector Grad Start Pt").value, end: S.target.property("ADBE Vector Grad End Pt").value, type: S.target.property("ADBE Vector Grad Type").value });
    // H: nothing selected
    S = build("H2", [GF], "A"); applyCase("H2", S, "h2_nosel.ffx", { noSelect: true });
    // I: comp not in viewer (open another comp first)
    var other = mkComp("I_other"); other.openInViewer();
    S = build("I2", [GF], "A");
    // build() does not open the viewer; make sure 'other' is active again
    other.openInViewer();
    applyCase("I2", S, "i2_notviewer.ffx", { skipViewer: true });
    // J: select the Grad Colors property itself
    S = build("J2", [GF], "A"); applyCase("J2", S, "j2_selcolors.ffx", { target: S.target.property("ADBE Vector Grad Colors") });
    // K: G-Fill-pathed file applied to a G-Stroke (AEUX practice)
    S = build("K2", [GS], "D"); applyCase("K2", S, "k2_gfillpath_on_gstroke.ffx");
    // L: unsorted stop positions
    S = build("L2", [GF], "A"); applyCase("L2", S, "l2_unsorted.ffx");
    // M: layer selected but no property selected
    S = build("M2", [GF], "A");
    PROBE.deselectAll(S.comp); S.comp.openInViewer(); S.layer.selected = true;
    var rm = { numLayers_before: S.comp.numLayers, selLayers: S.comp.selectedLayers.length, selProps: S.comp.selectedProperties.length };
    try { S.layer.applyPreset(new File(D + "/a2.ffx")); rm.apply = "ok"; } catch (e) { rm.apply = "err " + e.toString(); }
    rm.numLayers_after = S.comp.numLayers;
    rm.numGroups_after = S.layer.property("ADBE Root Vectors Group").numProperties;
    rm.groups_after = [];
    for (var gi2 = 1; gi2 <= rm.numGroups_after; gi2++) { var gg2 = S.layer.property("ADBE Root Vectors Group").property(gi2); rm.groups_after.push({ name: gg2.name, contents: contentsOf(gg2.property("ADBE Vectors Group")) }); }
    rm.layerNames_after = []; for (var j = 1; j <= S.comp.numLayers; j++) rm.layerNames_after.push(S.comp.layer(j).name);
    PROBE.add("case_M2_layerOnly", rm);
    PROBE.savePng(S.comp, 0, "p02_M2.png");
    // N/O/P: layer-only selection, does the tdsp path decide the target?
    function layerOnly(id, S, ffx) {
      PROBE.deselectAll(S.comp); S.comp.openInViewer(); S.layer.selected = true;
      var r = { ffx: ffx, numLayers_before: S.comp.numLayers, selLayers: S.comp.selectedLayers.length, selProps: S.comp.selectedProperties.length };
      try { S.layer.applyPreset(new File(D + "/" + ffx)); r.apply = "ok"; } catch (e) { r.apply = "err " + e.toString(); }
      r.numLayers_after = S.comp.numLayers;
      r.layerNames_after = []; for (var j = 1; j <= S.comp.numLayers; j++) r.layerNames_after.push(S.comp.layer(j).name);
      r.numGroups_after = S.layer.property("ADBE Root Vectors Group").numProperties;
      r.groups_after = [];
      for (var gi = 1; gi <= r.numGroups_after; gi++) { var gg = S.layer.property("ADBE Root Vectors Group").property(gi); r.groups_after.push({ name: gg.name, mn: gg.matchName, contents: contentsOf(gg.property("ADBE Vectors Group")) }); }
      PROBE.add("case_" + id + "_layerOnly", r);
      PROBE.savePng(S.comp, 0, "p02_" + id + ".png");
    }
    S = build("N2", [ST, GF], "B"); layerOnly("N2", S, "e7_wrongall.ffx");   // path: group 3 / Fill idx 7
    S = build("O2", [ST, GF], "B"); layerOnly("O2", S, "a2.ffx");            // path: group 0 / G-Fill idx 1, but idx 1 is the Stroke here
    S = build("P2", [ST, GF], "B"); layerOnly("P2", S, "c2.ffx");            // path: group 1 (does not exist) / G-Fill idx 1
    S = build("Q2", [GS], "D"); layerOnly("Q2", S, "a2.ffx");                // G-Fill path, layer has only a G-Stroke
    PROBE.add("frontmost_note", "shell-side check after run");
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
