#include "evidence.jsx"
(function () {
  PROBE.begin("p05_groupopacity");
  // Geometry (comp 300x200, layer centred at 150,100): red rect 120x100 centred at x=-30, blue rect 120x100 centred at x=+30
  // => red-only x in [60,120), overlap x in [120,180), blue-only x in [180,240) in comp pixels; y in [50,150)
  function mkComp(name) { var c = app.project.items.addComp(name, 300, 200, 1, 1, 30); c.layers.addSolid([1, 1, 1], "bg", 300, 200, 1); return c; }
  function rectGroup(parentContents, name, cx, color) {
    var g = parentContents.addProperty("ADBE Vector Group"); g.name = name;
    var c = g.property("ADBE Vectors Group");
    var r = c.addProperty("ADBE Vector Shape - Rect"); r.property("ADBE Vector Rect Size").setValue([120, 100]); r.property("ADBE Vector Rect Position").setValue([cx, 0]);
    var f = c.addProperty("ADBE Vector Graphic - Fill"); f.property("ADBE Vector Fill Color").setValue(color);
    return g;
  }
  var RED = [1, 0, 0, 1], BLUE = [0, 0, 1, 1];
  try {
    // A: one group (opacity 50) holding two nested groups
    var cA = mkComp("A_groupOpacity50");
    var lA = cA.layers.addShape(); lA.name = "shape";
    var gA = lA.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"); gA.name = "Group 1";
    rectGroup(gA.property("ADBE Vectors Group"), "Red", -30, RED);
    rectGroup(gA.property("ADBE Vectors Group"), "Blue", 30, BLUE);
    var gA1 = lA.property("ADBE Root Vectors Group").property(1);
    var op = gA1.property("ADBE Vector Transform Group").property("ADBE Vector Group Opacity");
    PROBE.add("A_groupOpacity_prop", { mn: op.matchName, name: op.name, pvt: PROBE.pvtName(op.propertyValueType), before: op.value });
    op.setValue(50);
    var order = []; for (var i = 1; i <= gA1.property("ADBE Vectors Group").numProperties; i++) order.push(gA1.property("ADBE Vectors Group").property(i).name);
    PROBE.add("A_contents_order_top_to_bottom", order);
    PROBE.savePng(cA, 0, "p05_A_group50.png");
    // B: same structure, group opacity 100, LAYER opacity 50
    var cB = mkComp("B_layerOpacity50");
    var lB = cB.layers.addShape(); lB.name = "shape";
    var gB = lB.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"); gB.name = "Group 1";
    rectGroup(gB.property("ADBE Vectors Group"), "Red", -30, RED);
    rectGroup(gB.property("ADBE Vectors Group"), "Blue", 30, BLUE);
    lB.property("ADBE Transform Group").property("ADBE Opacity").setValue(50);
    PROBE.savePng(cB, 0, "p05_B_layer50.png");
    // C: two separate top-level groups, each with group opacity 50
    var cC = mkComp("C_twoGroups50");
    var lC = cC.layers.addShape(); lC.name = "shape";
    rectGroup(lC.property("ADBE Root Vectors Group"), "Red", -30, RED);
    rectGroup(lC.property("ADBE Root Vectors Group"), "Blue", 30, BLUE);
    lC.property("ADBE Root Vectors Group").property(1).property("ADBE Vector Transform Group").property("ADBE Vector Group Opacity").setValue(50);
    lC.property("ADBE Root Vectors Group").property(2).property("ADBE Vector Transform Group").property("ADBE Vector Group Opacity").setValue(50);
    PROBE.savePng(cC, 0, "p05_C_twoGroups50.png");
    // D: flat group [Rect red, Fill red, Rect blue, Fill blue] with group opacity 50 (documents paint-scope semantics)
    var cD = mkComp("D_flat50");
    var lD = cD.layers.addShape(); lD.name = "shape";
    var gD = lD.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"); gD.name = "Group 1";
    var cd = gD.property("ADBE Vectors Group");
    var r1 = cd.addProperty("ADBE Vector Shape - Rect"); r1.property("ADBE Vector Rect Size").setValue([120, 100]); r1.property("ADBE Vector Rect Position").setValue([-30, 0]);
    var f1 = cd.addProperty("ADBE Vector Graphic - Fill"); f1.property("ADBE Vector Fill Color").setValue(RED);
    var r2 = cd.addProperty("ADBE Vector Shape - Rect"); r2.property("ADBE Vector Rect Size").setValue([120, 100]); r2.property("ADBE Vector Rect Position").setValue([30, 0]);
    var f2 = cd.addProperty("ADBE Vector Graphic - Fill"); f2.property("ADBE Vector Fill Color").setValue(BLUE);
    lD.property("ADBE Root Vectors Group").property(1).property("ADBE Vector Transform Group").property("ADBE Vector Group Opacity").setValue(50);
    PROBE.savePng(cD, 0, "p05_D_flat50.png");
    // E: same as D with group opacity 100 (paint scope reference)
    var cE = mkComp("E_flat100");
    var lE = cE.layers.addShape(); lE.name = "shape";
    var gE = lE.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"); gE.name = "Group 1";
    var ce = gE.property("ADBE Vectors Group");
    var r3 = ce.addProperty("ADBE Vector Shape - Rect"); r3.property("ADBE Vector Rect Size").setValue([120, 100]); r3.property("ADBE Vector Rect Position").setValue([-30, 0]);
    var f3 = ce.addProperty("ADBE Vector Graphic - Fill"); f3.property("ADBE Vector Fill Color").setValue(RED);
    var r4 = ce.addProperty("ADBE Vector Shape - Rect"); r4.property("ADBE Vector Rect Size").setValue([120, 100]); r4.property("ADBE Vector Rect Position").setValue([30, 0]);
    var f4 = ce.addProperty("ADBE Vector Graphic - Fill"); f4.property("ADBE Vector Fill Color").setValue(BLUE);
    PROBE.savePng(cE, 0, "p05_E_flat100.png");
    // F: nested group where the Fill opacity (ADBE Vector Fill Opacity) is 50 on both (per-paint reference)
    var cF = mkComp("F_fillOpacity50");
    var lF = cF.layers.addShape(); lF.name = "shape";
    var gF = lF.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"); gF.name = "Group 1";
    rectGroup(gF.property("ADBE Vectors Group"), "Red", -30, RED);
    rectGroup(gF.property("ADBE Vectors Group"), "Blue", 30, BLUE);
    var gF1 = lF.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
    gF1.property(1).property("ADBE Vectors Group").property(2).property("ADBE Vector Fill Opacity").setValue(50);
    gF1.property(2).property("ADBE Vectors Group").property(2).property("ADBE Vector Fill Opacity").setValue(50);
    PROBE.savePng(cF, 0, "p05_F_fillOpacity50.png");
    PROBE.add("samplePoints", { redOnly: [90, 100], overlap: [150, 100], blueOnly: [210, 100], bg: [20, 20] });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
