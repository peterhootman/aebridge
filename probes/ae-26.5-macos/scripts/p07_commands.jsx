#include "evidence.jsx"
(function () {
  PROBE.begin("p07_commands");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  try {
    var names = ["Deselect All", "Convert Expression to Keyframes", "Rove Across Time", "Hide Shy Layers", "Create Shapes from Vector Layer", "Preferences...", "Drop Shadow", "Inner Shadow", "Outer Glow", "Inner Glow", "Bevel and Emboss", "Satin", "Color Overlay", "Gradient Overlay", "Stroke", "Convert To Bezier Path", "Easy Ease", "Select All", "Keyframe Interpolation...", "Separate Dimensions", "Create Shapes from Text", "Precompose...", "Fit to Comp", "Reveal in Project", "Auto-Orient...", "Trim Paths"];
    var ids = {};
    for (var i = 0; i < names.length; i++) ids[names[i]] = safe(function () { return app.findMenuCommandId(names[i]); });
    PROBE.add("findMenuCommandId", ids);
    var comp = app.project.items.addComp("p07", 400, 300, 1, 1, 30);
    comp.openInViewer();
    var a = comp.layers.addSolid([1, 0, 0], "A", 100, 100, 1), b = comp.layers.addSolid([0, 1, 0], "B", 100, 100, 1);
    a.selected = true; b.selected = true;
    var sel = { before: comp.selectedLayers.length };
    sel.exec2004 = safe(function () { app.executeCommand(2004); return "ok"; });
    sel.after = comp.selectedLayers.length;
    a.selected = true; a.property("ADBE Transform Group").property("ADBE Opacity").selected = true;
    sel.props_before = comp.selectedProperties.length;
    sel.exec2004_again = safe(function () { app.executeCommand(2004); return "ok"; });
    sel.layers_after2 = comp.selectedLayers.length; sel.props_after2 = comp.selectedProperties.length;
    sel.execByName = safe(function () { b.selected = true; app.executeCommand(app.findMenuCommandId("Deselect All")); return comp.selectedLayers.length; });
    PROBE.add("deselectAll", sel);
    // layer styles via executeCommand 9000..9012 with layer A selected
    var ls = a.property("ADBE Layer Styles");
    function styleList() { var o = []; for (var k = 1; k <= ls.numProperties; k++) o.push(ls.property(k).matchName + " | " + ls.property(k).name + " | enabled=" + ls.property(k).enabled); return o; }
    PROBE.add("layerStyles_before", styleList());
    PROBE.add("layerStyles_canAddProperty", { dropShadow: safe(function () { return ls.canAddProperty("ADBE Layer Styles Drop Shadow"); }), dropShadow2: safe(function () { return ls.canAddProperty("dropShadow/enabled"); }), stroke: safe(function () { return ls.canAddProperty("ADBE Stroke"); }) });
    var res = {};
    for (var id = 9000; id <= 9012; id++) {
      PROBE.deselectAll(comp); a.selected = true;
      var before = ls.numProperties;
      var r = safe(function () { app.executeCommand(id); return "ok"; });
      var after = ls.numProperties, added = [];
      for (var k = 1; k <= ls.numProperties; k++) { var pr = ls.property(k); if (pr.enabled || pr.matchName.indexOf("blendingOption") >= 0) added.push(pr.matchName + ":" + (pr.enabled ? "on" : "off")); }
      res["cmd_" + id] = { exec: r, numBefore: before, numAfter: after, enabled: added.join(",") };
    }
    PROBE.add("layerStyles_exec", res);
    PROBE.add("layerStyles_after", styleList());
    // walk the drop shadow style properties if present
    var dsl = [];
    for (var k2 = 1; k2 <= ls.numProperties; k2++) { var g = ls.property(k2); var kids = []; try { for (var j = 1; j <= g.numProperties; j++) { var q = g.property(j); kids.push(q.matchName + "|" + q.name + "|" + PROBE.pvtName(q.propertyValueType)); } } catch (e) { kids.push("ERR " + e.toString()); } dsl.push({ mn: g.matchName, name: g.name, kids: kids }); }
    PROBE.add("layerStyles_tree", dsl);
    // also test executeCommand for "Hide Shy Layers" toggle via comp.hideShyLayers readback
    var hs = { before: comp.hideShyLayers };
    hs.exec = safe(function () { app.executeCommand(app.findMenuCommandId("Hide Shy Layers")); return "ok"; });
    hs.after = comp.hideShyLayers;
    PROBE.add("hideShy", hs);
    // Convert Expression to Keyframes on a property with an expression
    var op = b.property("ADBE Transform Group").property("ADBE Opacity");
    op.expression = "time*10";
    PROBE.deselectAll(comp); b.selected = true; op.selected = true;
    var cx = { numKeysBefore: op.numKeys, exprBefore: op.expression };
    cx.exec = safe(function () { app.executeCommand(app.findMenuCommandId("Convert Expression to Keyframes")); return "ok"; });
    cx.numKeysAfter = op.numKeys; cx.exprAfter = op.expression; cx.exprEnabled = op.expressionEnabled;
    PROBE.add("convertExpression", cx);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
