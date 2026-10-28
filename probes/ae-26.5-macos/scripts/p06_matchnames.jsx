#include "evidence.jsx"
(function () {
  PROBE.begin("p06_matchnames");
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function val(p) {
    try {
      var v = p.value;
      if (typeof v === "number") return r3(v);
      if (typeof v === "boolean") return v;
      if (v instanceof Array) { var o = []; for (var i = 0; i < v.length && i < 6; i++) o.push(typeof v[i] === "number" ? r3(v[i]) : String(v[i])); return o; }
      return "custom";
    } catch (e) { return "n/a"; }
  }
  function leaf(p) {
    var o = { mn: p.matchName, nm: p.name, t: PROBE.pvtName(p.propertyValueType), v: val(p) };
    try { o.cs = (typeof p.canSetValue === "undefined") ? "undef" : p.canSetValue; } catch (e) { o.cs = "ERR"; }
    try { if (p.elided) o.el = true; } catch (e) {}
    try { if (p.hasMin) o.min = r3(p.minValue); } catch (e) {}
    try { if (p.hasMax) o.max = r3(p.maxValue); } catch (e) {}
    try { if (p.isDropdownEffect) o.dd = true; } catch (e) {}
    return o;
  }
  function walk(g, out, depth) {
    for (var i = 1; i <= g.numProperties; i++) {
      var p = g.property(i);
      if (p.propertyType === PropertyType.PROPERTY) out.push(leaf(p));
      else { var kids = []; walk(p, kids, depth + 1); out.push({ mn: p.matchName, nm: p.name, grp: (p.propertyType === PropertyType.INDEXED_GROUP ? "indexed" : "named"), kids: kids }); }
    }
  }
  function table(container, mn, prep) {
    try {
      var p = container.addProperty(mn);
      if (prep) prep(p);
      var out = [];
      walk(p, out, 0);
      PROBE.add("T_" + mn, { name: p.name, children: out });
      return p;
    } catch (e) { PROBE.err("T_" + mn, e); return null; }
  }
  try {
    var comp = app.project.items.addComp("p06", 400, 300, 1, 1, 30);
    var solid = comp.layers.addSolid([0.5, 0.5, 0.5], "fx", 400, 300, 1);
    var fx = solid.property("ADBE Effect Parade");
    var effects = ["ADBE Drop Shadow", "ADBE Gaussian Blur 2", "ADBE Fill", "ADBE Set Matte", "ADBE Set Matte3", "ADBE Set Matte2", "ADBE Tint", "ADBE Ramp", "ADBE 4ColorGradient", "ADBE Tile", "ADBE Motion Tile"];
    var can = {};
    for (var i = 0; i < effects.length; i++) can[effects[i]] = fx.canAddProperty(effects[i]);
    PROBE.add("effects_canAddProperty", can);
    var ds = table(fx, "ADBE Drop Shadow");
    if (ds) {
      var o = ds.property("ADBE Drop Shadow-0002");
      var raw = { name: o.name, pvt: PROBE.pvtName(o.propertyValueType), def: o.value, hasMin: o.hasMin, hasMax: o.hasMax };
      try { raw.min = o.minValue; raw.max = o.maxValue; } catch (e) {}
      o.setValue(50); raw.set50_read = o.value;
      try { o.setValue(255); raw.set255_read = o.value; } catch (e) { raw.set255_err = e.toString(); }
      try { o.setValue(1); raw.set1_read = o.value; } catch (e) { raw.set1_err = e.toString(); }
      try { o.setValue(128); raw.set128_read = o.value; } catch (e) { raw.set128_err = e.toString(); }
      try { raw.expr_value = (function () { o.expression = "value"; var v = o.valueAtTime(0, false); o.expression = ""; return v; })(); } catch (e) { raw.expr_err = e.toString(); }
      // the same for the Fill effect opacity and Tint "amount"
      PROBE.add("dropShadow_opacity_scale", raw);
    }
    table(fx, "ADBE Gaussian Blur 2");
    table(fx, "ADBE Fill");
    table(fx, "ADBE Set Matte3");
    table(fx, "ADBE Tint");
    table(fx, "ADBE Ramp");
    table(fx, "ADBE 4ColorGradient");
    if (can["ADBE Tile"]) table(fx, "ADBE Tile"); else if (can["ADBE Motion Tile"]) table(fx, "ADBE Motion Tile");
    // shape operators
    var sl = comp.layers.addShape(); sl.name = "shape";
    var grp = sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    var c = grp.property("ADBE Vectors Group");
    table(c, "ADBE Vector Shape - Rect");
    table(c, "ADBE Vector Shape - Ellipse");
    table(c, "ADBE Vector Shape - Star");
    table(c, "ADBE Vector Shape - Group");
    table(c, "ADBE Vector Graphic - Fill");
    table(c, "ADBE Vector Graphic - Stroke", function (p) {
      var d = p.property("ADBE Vector Stroke Dashes");
      var info = { numBefore: d.numProperties, can: {} };
      var names = ["ADBE Vector Stroke Dash 1", "ADBE Vector Stroke Gap 1", "ADBE Vector Stroke Dash 2", "ADBE Vector Stroke Gap 2", "ADBE Vector Stroke Dash 3", "ADBE Vector Stroke Gap 3", "ADBE Vector Stroke Offset"];
      for (var k = 0; k < names.length; k++) info.can[names[k]] = d.canAddProperty(names[k]);
      try { d.addProperty("ADBE Vector Stroke Dash 1"); d.addProperty("ADBE Vector Stroke Gap 1"); d.addProperty("ADBE Vector Stroke Offset"); } catch (e) { info.addErr = e.toString(); }
      info.numAfter = d.numProperties;
      PROBE.add("stroke_dashes_info", info);
    });
    table(c, "ADBE Vector Graphic - G-Fill");
    table(c, "ADBE Vector Graphic - G-Stroke");
    table(c, "ADBE Vector Filter - Merge");
    table(c, "ADBE Vector Filter - Offset");
    table(c, "ADBE Vector Filter - Trim");
    table(c, "ADBE Vector Filter - RC");
    table(c, "ADBE Vector Filter - Repeater");
    // group transform
    var gt = [];
    walk(grp.property("ADBE Vector Transform Group"), gt, 0);
    PROBE.add("T_ADBE Vector Transform Group", { name: grp.property("ADBE Vector Transform Group").name, children: gt });
    var gl = []; for (var gi = 1; gi <= grp.numProperties; gi++) gl.push(grp.property(gi).matchName + " | " + grp.property(gi).name);
    PROBE.add("vectorGroup_children", gl);
    var ll = []; for (var li = 1; li <= sl.property("ADBE Root Vectors Group").numProperties; li++) ll.push(sl.property("ADBE Root Vectors Group").property(li).matchName);
    PROBE.add("rootVectors_children", ll);
    var sll = []; for (var si = 1; si <= sl.numProperties; si++) sll.push(sl.property(si).matchName + " | " + sl.property(si).name);
    PROBE.add("shapeLayer_topLevel", sll);
    // text animators
    var tl = comp.layers.addText("Animate me");
    var tp = tl.property("ADBE Text Properties");
    var tpl = []; for (var ti = 1; ti <= tp.numProperties; ti++) tpl.push(tp.property(ti).matchName + " | " + tp.property(ti).name);
    PROBE.add("textProperties_children", tpl);
    var anims = tp.property("ADBE Text Animators");
    var an = anims.addProperty("ADBE Text Animator");
    var anl = []; for (var ai = 1; ai <= an.numProperties; ai++) anl.push(an.property(ai).matchName + " | " + an.property(ai).name);
    PROBE.add("textAnimator_children", anl);
    var sels = an.property("ADBE Text Selectors");
    var selCan = {}; var selNames = ["ADBE Text Selector", "ADBE Text Wiggly Selector", "ADBE Text Expressible Selector"];
    for (var s = 0; s < selNames.length; s++) selCan[selNames[s]] = sels.canAddProperty(selNames[s]);
    PROBE.add("selectors_canAdd", selCan);
    table(sels, "ADBE Text Selector");
    table(sels, "ADBE Text Wiggly Selector");
    table(sels, "ADBE Text Expressible Selector");
    var ap = an.property("ADBE Text Animator Properties");
    var apNames = ["ADBE Text Anchor Point 3D", "ADBE Text Position 3D", "ADBE Text Scale 3D", "ADBE Text Skew", "ADBE Text Skew Axis", "ADBE Text Rotation X", "ADBE Text Rotation Y", "ADBE Text Rotation", "ADBE Text Opacity", "ADBE Text Fill Color", "ADBE Text Fill Opacity", "ADBE Text Fill Hue", "ADBE Text Fill Saturation", "ADBE Text Fill Brightness", "ADBE Text Stroke Color", "ADBE Text Stroke Opacity", "ADBE Text Stroke Width", "ADBE Text Tracking Type", "ADBE Text Tracking Amount", "ADBE Text Line Anchor", "ADBE Text Line Spacing", "ADBE Text Character Change Type", "ADBE Text Character Range", "ADBE Text Character Replace", "ADBE Text Character Offset", "ADBE Text Blur"];
    var apTable = [];
    for (var a = 0; a < apNames.length; a++) {
      var row = { mn: apNames[a], can: ap.canAddProperty(apNames[a]) };
      if (row.can) { try { var pp = ap.addProperty(apNames[a]); row.nm = pp.name; row.t = PROBE.pvtName(pp.propertyValueType); row.v = val(pp); try { if (pp.hasMin) row.min = r3(pp.minValue); if (pp.hasMax) row.max = r3(pp.maxValue); } catch (e2) {} } catch (e) { row.err = e.toString(); } }
      apTable.push(row);
    }
    PROBE.add("T_ADBE Text Animator Properties", apTable);
    // layer styles group listing + mask atom + transform group for completeness
    var tg = []; walk(sl.property("ADBE Transform Group"), tg, 0); PROBE.add("T_ADBE Transform Group", tg);
    var mk = solid.property("ADBE Mask Parade").addProperty("ADBE Mask Atom"); var mkl = []; walk(mk, mkl, 0); PROBE.add("T_ADBE Mask Atom", mkl);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
