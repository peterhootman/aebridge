#include "evidence.jsx"
// p45_gradient: what a human's gradient work leaves in the saved file. Two presets in turn on one G-Fill; a G-Fill and a G-Stroke on one layer; two G-Fills in nested groups; a paint added
// above one that exists; a paint left untouched between two; and the layer comment's cmta chunk with a second line and non-ASCII. This script writes the projects; the reads are
// a Node script through src/ae/rifx.ts, and REPORT.md section 20 keeps its numbers. Docs/dev-notes/phase3-contracts.md P3-17 rests on it. Run with `aeb probe run p45_gradient`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p45_gradient");
  var D = PROBE.dataDir, S1 = PROBE.outDir + "/p45_s1.aep", S2 = PROBE.outDir + "/p45_s2.aep";
  var GF = "ADBE Vector Graphic - G-Fill", GS = "ADBE Vector Graphic - G-Stroke", RECT = "ADBE Vector Shape - Rect", GROUP = "ADBE Vector Group";
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  var comp = app.project.items.addComp("p45", 480, 320, 1, 1, 30);
  comp.openInViewer();
  function contents(layer, path) {
    var p = layer.property("ADBE Root Vectors Group"), i;
    for (i = 0; i < path.length; i++) { p = p.property(path[i]).property("ADBE Vectors Group"); }
    return p;
  }
  function add(layer, path, mn) {
    var p = contents(layer, path).addProperty(mn), idx = p.propertyIndex;
    if (mn === RECT) { p.property("ADBE Vector Rect Size").setValue([100, 60]); }
    if (mn === GS) { p.property("ADBE Vector Stroke Width").setValue(6); }
    return idx;
  }
  function apply(layer, path, idx, ffx) {
    var r = { path: path.join("."), idx: idx, ffx: ffx }, target, before = comp.numLayers;
    PROBE.deselectAll(comp);
    target = contents(layer, path).property(idx);
    r.mn = target.matchName;
    target.selected = true;
    r.selected = comp.selectedProperties.length;
    r.apply = safe(function () { layer.applyPreset(new File(D + "/" + ffx)); return "ok"; });
    r.layers_added = comp.numLayers - before;
    PROBE.deselectAll(comp);
    return r;
  }
  function shape(name, comment) {
    var l = comp.layers.addShape();
    l.name = name;
    l.comment = comment;
    return l;
  }
  // the exporter's order: property 1 to numProperties, depth first
  function walk(p, path, out) {
    var i, q;
    for (i = 1; i <= p.numProperties; i++) {
      q = p.property(i);
      if (q.matchName === GF || q.matchName === GS) { out.push({ path: path + "/" + i, mn: q.matchName, name: q.name }); }
      if (q.propertyType !== PropertyType.PROPERTY) { walk(q, path + "/" + i + ":" + q.name, out); }
    }
    return out;
  }
  function tree(l) { return walk(l.property("ADBE Root Vectors Group"), "", []); }
  var calls = {}, L = {}, l;
  try {
    // two presets in turn on one G-Fill, both ways
    l = L.two_a2_a7 = shape("L_two_a2_a7", "aeb:fig:45:1");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF);
    calls.two_a2_a7 = [apply(l, [1], 2, "a2.ffx"), apply(l, [1], 2, "a7.ffx")];
    l = L.two_a7_a2 = shape("L_two_a7_a2", "aeb:fig:45:2");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF);
    calls.two_a7_a2 = [apply(l, [1], 2, "a7.ffx"), apply(l, [1], 2, "a2.ffx")];
    // the same preset twice
    l = L.two_same = shape("L_two_same", "aeb:fig:45:3");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF);
    calls.two_same = [apply(l, [1], 2, "b2.ffx"), apply(l, [1], 2, "b2.ffx")];
    // G-Fill then G-Stroke, and G-Stroke then G-Fill
    l = L.fill_stroke = shape("L_fill_stroke", "aeb:fig:45:4");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF); add(l, [1], GS);
    calls.fill_stroke = [apply(l, [1], 2, "b2.ffx"), apply(l, [1], 3, "d2.ffx")];
    l = L.stroke_fill = shape("L_stroke_fill", "aeb:fig:45:5");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GS); add(l, [1], GF);
    calls.stroke_fill = [apply(l, [1], 2, "d7.ffx"), apply(l, [1], 3, "b7.ffx")];
    // applied in the other order than they stand
    l = L.applied_backwards = shape("L_applied_backwards", "aeb:fig:45:6");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF); add(l, [1], GF);
    calls.applied_backwards = [apply(l, [1], 3, "c2.ffx"), apply(l, [1], 2, "c7.ffx")];
    // nested: the inner group's paint before the outer paint
    l = L.nested = shape("L_nested", "aeb:fig:45:7");
    contents(l, []).addProperty(GROUP);
    contents(l, [1]).addProperty(GROUP);
    add(l, [1, 1], RECT); add(l, [1, 1], GF);
    add(l, [1], RECT); add(l, [1], GF);
    calls.nested = [apply(l, [1, 1], 2, "c2.ffx"), apply(l, [1], 3, "c7.ffx")];
    // nested: the outer paint before the inner group
    l = L.nested_rev = shape("L_nested_rev", "aeb:fig:45:8");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF);
    contents(l, [1]).addProperty(GROUP);
    add(l, [1, 3], RECT); add(l, [1, 3], GF);
    calls.nested_rev = [apply(l, [1], 2, "a2.ffx"), apply(l, [1, 3], 2, "a7.ffx")];
    // sibling groups
    l = L.siblings = shape("L_siblings", "aeb:fig:45:9");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF);
    contents(l, []).addProperty(GROUP);
    add(l, [2], RECT); add(l, [2], GF);
    calls.siblings = [apply(l, [2], 2, "b2.ffx"), apply(l, [1], 2, "a2.ffx")];
    // an untouched paint between two
    l = L.three = shape("L_three", "aeb:fig:45:10");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF); add(l, [1], GF); add(l, [1], GF);
    calls.three = [apply(l, [1], 2, "a2.ffx"), apply(l, [1], 4, "b2.ffx")];
    // to be added to after the first save
    l = L.above = shape("L_above", "aeb:fig:45:11");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF);
    calls.above = [apply(l, [1], 2, "a7.ffx")];
    l = L.above_stroke = shape("L_above_stroke", "aeb:fig:45:12");
    contents(l, []).addProperty(GROUP);
    add(l, [1], RECT); add(l, [1], GF);
    calls.above_stroke = [apply(l, [1], 2, "b7.ffx")];
    // comments, on layers with a paint and on one without
    var e = "\u00e9", ja = "\u65e5\u672c", emoji = "\ud83d\ude00";
    var C = comp.layers.addShape(); C.name = "C_second_line"; C.comment = "aeb:fig:45:20\rsecond line";
    var D2 = comp.layers.addShape(); D2.name = "C_nonascii"; D2.comment = "aeb:fig:45:21\rcaf" + e + " " + ja + " " + emoji;
    var D3 = comp.layers.addShape(); D3.name = "C_lf"; D3.comment = "aeb:fig:45:22\nlf line";
    var D4 = comp.layers.addShape(); D4.name = "C_empty"; D4.comment = "";
    var D5 = comp.layers.addSolid([1, 1, 1], "C_solid", 10, 10, 1); D5.comment = "aeb:fig:45:24\rsolid";
    var D6 = comp.layers.addText("t"); D6.name = "C_text"; D6.comment = "aeb:fig:45:25\rtext";
    comp.comment = "aeb:fig:45:0\rcomp caf" + e;
    PROBE.add("calls_s1", calls);
    var names = {}, k, trees1 = {}, order1 = [];
    for (k in L) { if (L.hasOwnProperty(k)) { trees1[k] = tree(L[k]); } }
    PROBE.add("walk_s1", trees1);
    for (k = 1; k <= comp.numLayers; k++) { order1.push({ index: comp.layer(k).name, id: comp.layer(k).id }); }
    PROBE.add("stack_s1", order1);
    PROBE.add("save_s1", safe(function () { app.project.save(new File(S1)); return "ok"; }));

    // a paint above one that exists: added, moved to stand above it, then given a preset
    var calls2 = {}, trees2 = {}, q;
    l = L.above;
    q = contents(l, [1]).addProperty(GF);
    calls2.above_move = safe(function () { contents(l, [1]).property(3).moveTo(2); return "ok"; });
    calls2.above = apply(l, [1], 2, "a2.ffx");
    l = L.above_stroke;
    q = contents(l, [1]).addProperty(GS);
    calls2.above_stroke_move = safe(function () { contents(l, [1]).property(3).moveTo(2); return "ok"; });
    calls2.above_stroke = apply(l, [1], 2, "d2.ffx");
    // a paint moved, nothing else: the same stops, new order
    l = L.fill_stroke;
    calls2.fill_stroke_move = safe(function () { contents(l, [1]).property(3).moveTo(2); return "ok"; });
    PROBE.add("calls_s2", calls2);
    for (k in L) { if (L.hasOwnProperty(k)) { trees2[k] = tree(L[k]); } }
    PROBE.add("walk_s2", trees2);
    PROBE.add("save_s2", safe(function () { app.project.save(new File(S2)); return "ok"; }));

    // the comments after a real reopen
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.open(new File(S2));
    var c2 = null, i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "p45") { c2 = app.project.item(i); } }
    var cm = {};
    cm.comp = c2.comment;
    for (i = 1; i <= c2.numLayers; i++) { cm[c2.layer(i).name] = c2.layer(i).comment; }
    PROBE.add("comments_reopened", cm);
    var trees3 = {};
    for (i = 1; i <= c2.numLayers; i++) { if (c2.layer(i).name.indexOf("L_") === 0) { trees3[c2.layer(i).name] = tree(c2.layer(i)); } }
    PROBE.add("walk_reopened", trees3);
  } catch (e2) { PROBE.err("main", e2); }
  PROBE.end();
})();
