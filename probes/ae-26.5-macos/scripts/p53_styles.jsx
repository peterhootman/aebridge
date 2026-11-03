#include "evidence.jsx"
// p53_styles: every leaf of every layer style, at AE's default, applied through the commands the runtime uses (90-effects.jsx, 9000 to 9008) and never applied: the
// table a build's unwritten leaves are held to, since a build writes only the leaves it names (P3-29 holds an absent field to AE's default). Then a human's delete of
// one style as near as a script gets: the group selected, Edit Clear, and Remove All by name. Run with `aeb probe run p53_styles`, alone: it closes the open project
// unsaved.
(function () {
  PROBE.begin("p53_styles");
  var ROUND = PROBE.outDir + "/p53_round.aep", TOP = "ADBE Layer Styles", MN = "dropShadow/enabled", DIST = "dropShadow/distance";
  var STYLES = [["dropShadow", 9000], ["innerShadow", 9001], ["outerGlow", 9002], ["innerGlow", 9003], ["bevelEmboss", 9004], ["chromeFX", 9005], ["solidFill", 9006], ["gradientFill", 9007], ["frameFX", 9008]];
  var comp = app.project.items.addComp("p53", 400, 300, 1, 4, 30);
  comp.openInViewer();
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function show(v) {
    var t = typeof v, i, a;
    if (t === "undefined") { return "undefined"; }
    if (t === "function") { return "function"; }
    if (v === null) { return "null"; }
    if (v instanceof Array) { a = []; for (i = 0; i < v.length; i++) { a.push(show(v[i])); } return a; }
    if (t === "object") { try { return "object " + String(v); } catch (e) { return "object"; } }
    return v;
  }
  function row(p) {
    var o = { mn: p.matchName, name: p.name };
    o.type = (p.propertyType === PropertyType.PROPERTY) ? "PROPERTY" : ((p.propertyType === PropertyType.INDEXED_GROUP) ? "INDEXED_GROUP" : "NAMED_GROUP");
    o.enabled = safe(function () { return p.enabled; });
    o.canSetEnabled = safe(function () { return p.canSetEnabled; });
    o.isModified = safe(function () { return p.isModified; });
    o.active = safe(function () { return p.active; });
    if (p.propertyType === PropertyType.PROPERTY) {
      o.value = safe(function () { return show(p.value); });
      o.pvt = PROBE.pvtName(p.propertyValueType);
      o.canVary = safe(function () { return p.canVaryOverTime; });
      o.canExpr = safe(function () { return p.canSetExpression; });
      o.hasMin = safe(function () { return p.hasMin; });
      o.hasMax = safe(function () { return p.hasMax; });
      o.min = safe(function () { return p.hasMin ? p.minValue : "none"; });
      o.max = safe(function () { return p.hasMax ? p.maxValue : "none"; });
    }
    return o;
  }
  function tree(g) {
    var o = row(g), i, a = [];
    if (g.propertyType !== PropertyType.PROPERTY) {
      for (i = 1; i <= g.numProperties; i++) { a.push(safe(function () { return tree(g.property(i)); })); }
      o.kids = a;
    }
    return o;
  }
  function only(l) {
    var i;
    safe(function () { app.executeCommand(2004); return "ok"; });
    for (i = 1; i <= comp.numLayers; i++) { comp.layer(i).selected = false; }
    l.selected = true;
  }
  function solid(name) { return comp.layers.addSolid([0.5, 0.5, 0.5], name, 200, 100, 1); }
  function apply(l, id) { only(l); var r = safe(function () { app.executeCommand(id); return "ok"; }); safe(function () { app.executeCommand(2004); return "ok"; }); return r; }
  function state(l) {
    var top, g, kid, o = {};
    o.layer = safe(function () { return l.name + " index " + l.index; });
    top = l.property(TOP);
    g = top.property(MN);
    kid = g.property(DIST);
    o.top = { enabled: safe(function () { return top.enabled; }), canSetEnabled: safe(function () { return top.canSetEnabled; }), isModified: safe(function () { return top.isModified; }), numProperties: safe(function () { return top.numProperties; }) };
    o.group = { enabled: safe(function () { return g.enabled; }), canSetEnabled: safe(function () { return g.canSetEnabled; }), active: safe(function () { return g.active; }), elided: safe(function () { return g.elided; }), isModified: safe(function () { return g.isModified; }), numProperties: safe(function () { return g.numProperties; }), name: g.name };
    o.distance = { value: safe(function () { return kid.value; }), active: safe(function () { return kid.active; }), enabled: safe(function () { return kid.enabled; }), isModified: safe(function () { return kid.isModified; }) };
    o.inner = safe(function () { var h = top.property("innerShadow/enabled"); return { enabled: h.enabled, canSetEnabled: h.canSetEnabled, isModified: h.isModified, distance: h.property("innerShadow/distance").value }; });
    return o;
  }
  function selected() { return safe(function () { var a = [], i, s = comp.selectedProperties; for (i = 0; i < s.length; i++) { a.push(s[i].matchName); } return a; }); }
  function layers() { return safe(function () { var a = [], i; for (i = 1; i <= comp.numLayers; i++) { a.push(comp.layer(i).name); } return a; }); }

  try {
    PROBE.add("menu_ids", (function () {
      var names = ["Remove All", "Show All", "Convert to Editable Styles", "Clear", "Layer Styles", "Blending Options", "Drop Shadow", "Remove All Layer Styles", "Remove All Styles", "Reveal Layer Styles", "Copy", "Paste"], o = {}, i;
      for (i = 0; i < names.length; i++) { o[names[i]] = safe(function () { return app.findMenuCommandId(names[i]); }); }
      return o;
    })());

    // 1. Never applied, on a solid: every group, patternFill and Blending Options included.
    var never = solid("never");
    PROBE.attempt("never_tree", function () { return tree(never.property(TOP)); });

    // 2. Each style, on its own solid.
    (function () {
      var i, l, o;
      for (i = 0; i < STYLES.length; i++) {
        l = solid("S_" + STYLES[i][0]);
        o = { apply: apply(l, STYLES[i][1]) };
        o.top = safe(function () { return tree(l.property(TOP)); });
        PROBE.add("style_" + STYLES[i][0], o);
      }
    })();

    // 3. All of them on one solid, and on a shape layer, and one on text: the same list.
    (function () {
      var all = solid("S_all"), i, r = [], sh, tx;
      for (i = 0; i < STYLES.length; i++) { r.push(apply(all, STYLES[i][1])); }
      PROBE.add("all_apply", r);
      PROBE.add("all_tree", safe(function () { return tree(all.property(TOP)); }));
      sh = comp.layers.addShape();
      sh.name = "S_shape";
      PROBE.add("shape_before", safe(function () { return tree(sh.property(TOP)); }));
      PROBE.add("shape_apply", apply(sh, 9000));
      PROBE.add("shape_tree", safe(function () { return tree(sh.property(TOP)); }));
      tx = comp.layers.addText("t");
      tx.name = "S_text";
      PROBE.add("text_apply", apply(tx, 9000));
      PROBE.add("text_tree", safe(function () { return tree(tx.property(TOP)); }));
    })();

    // 4. Edit Clear on the selected style group.
    var cases = [];
    function prep(name, inner) {
      var l = solid(name), v;
      apply(l, 9000);
      l.property(TOP).property(MN).property(DIST).setValue(33);
      if (inner) { apply(l, 9001); l.property(TOP).property("innerShadow/enabled").property("innerShadow/distance").setValue(11); }
      cases.push(name);
      return l;
    }
    (function () {
      var clear = safe(function () { return app.findMenuCommandId("Clear"); }), o, l, g;
      PROBE.add("clear_id", clear);
      // The layer selected and the group selected.
      l = prep("clear_with_layer", true);
      o = {};
      o.before = state(l);
      comp.openInViewer();
      only(l);
      o.layer_selected = safe(function () { return comp.selectedLayers.length; });
      g = l.property(TOP).property(MN);
      o.select = safe(function () { g.selected = true; return g.selected; });
      o.selected_props = selected();
      o.layers_before = layers();
      o.call = safe(function () { app.executeCommand(clear); return "ok"; });
      o.layers_after = layers();
      o.after = state(l);
      PROBE.add("clear_with_layer", o);
      // The group selected and the layer not.
      l = prep("clear_group_only", true);
      o = {};
      o.before = state(l);
      safe(function () { app.executeCommand(2004); return "ok"; });
      g = l.property(TOP).property(MN);
      o.select = safe(function () { g.selected = true; return g.selected; });
      o.selected_props = selected();
      o.layer_selected = safe(function () { return l.selected; });
      o.layers_before = layers();
      o.call = safe(function () { app.executeCommand(clear); return "ok"; });
      o.layers_after = layers();
      o.after = state(l);
      PROBE.add("clear_group_only", o);
      // Every style at once: the Layer Styles group selected.
      l = prep("clear_top", true);
      o = {};
      safe(function () { app.executeCommand(2004); return "ok"; });
      g = l.property(TOP);
      o.select = safe(function () { g.selected = true; return g.selected; });
      o.selected_props = selected();
      o.layers_before = layers();
      o.call = safe(function () { app.executeCommand(clear); return "ok"; });
      o.layers_after = layers();
      o.after = state(l);
      PROBE.add("clear_top", o);
      safe(function () { app.executeCommand(2004); return "ok"; });
    })();

    // 5. Remove All by the id its name finds, with the layer selected and the viewer active.
    (function () {
      var id = safe(function () { return app.findMenuCommandId("Remove All"); }), l = prep("remove_all_by_name", true), o = {};
      o.id = id;
      o.before = state(l);
      comp.openInViewer();
      safe(function () { app.activeViewer.setActive(); return "ok"; });
      only(l);
      o.selected = safe(function () { return comp.selectedLayers.length; });
      o.call = safe(function () { app.executeCommand(id); return "ok"; });
      o.after = state(l);
      o.layers_after = layers();
      PROBE.add("remove_all_by_name", o);
    })();

    // 6. After a real save, close and open.
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.attempt("reopened", function () {
      var i, c = null, o = {};
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "p53") { c = app.project.item(i); } }
      for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name.indexOf("clear") === 0 || c.layer(i).name.indexOf("remove") === 0) { o[c.layer(i).name] = state(c.layer(i)); } }
      return o;
    });
    PROBE.attempt("reopened_never_same", function () {
      var i, c = null;
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "p53") { c = app.project.item(i); } }
      for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name === "never") { return tree(c.layer(i).property(TOP)); } }
      return "not found";
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
