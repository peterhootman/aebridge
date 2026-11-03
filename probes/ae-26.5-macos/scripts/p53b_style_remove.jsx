#include "evidence.jsx"
// p53b_style_remove: the rest of a human's delete of a layer style. p53 found Edit Clear on the selected group works. Here: a style at its defaults cleared, against one
// never applied; a write in a cleared style; the style applied again after a clear; and Layer Styles, Remove All. "Remove All" by name finds Effect, Remove All (2072),
// and "Show All" 3743 and "Convert to Editable Styles" 3740 sit in the same submenu, so this tries 3744 and reads what it did. Kept apart from p53 because an id tried
// by guess is the one thing here that could raise a dialog. Run with `aeb probe run p53b_style_remove`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p53b_style_remove");
  var ROUND = PROBE.outDir + "/p53b_round.aep", TOP = "ADBE Layer Styles", MN = "dropShadow/enabled", DIST = "dropShadow/distance", CLEAR = 21, TRY_ID = 3744;
  var comp = app.project.items.addComp("p53b", 400, 300, 1, 4, 30);
  comp.openInViewer();
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function deselect() { safe(function () { app.executeCommand(2004); return "ok"; }); }
  function only(l) { var i; deselect(); for (i = 1; i <= comp.numLayers; i++) { comp.layer(i).selected = false; } l.selected = true; }
  function solid(name) { return comp.layers.addSolid([0.5, 0.5, 0.5], name, 200, 100, 1); }
  function apply(l, id) { only(l); var r = safe(function () { app.executeCommand(id); return "ok"; }); deselect(); return r; }
  function style(g) {
    return { enabled: safe(function () { return g.enabled; }), canSetEnabled: safe(function () { return g.canSetEnabled; }), active: safe(function () { return g.active; }), isModified: safe(function () { return g.isModified; }) };
  }
  function state(l) {
    var top = l.property(TOP), g = top.property(MN), h = top.property("innerShadow/enabled"), o = {};
    o.top = style(top);
    o.blend = style(top.property("ADBE Blend Options Group"));
    o.drop = style(g);
    o.drop.distance = safe(function () { return g.property(DIST).value; });
    o.drop.distance_mod = safe(function () { return g.property(DIST).isModified; });
    o.inner = style(h);
    o.inner.distance = safe(function () { return h.property("innerShadow/distance").value; });
    return o;
  }
  function clear(l, g) { deselect(); g.selected = true; return safe(function () { app.executeCommand(CLEAR); return "ok"; }); }

  try {
    PROBE.add("never", state(solid("never")));

    // 1. A style at its defaults, cleared.
    (function () {
      var l = solid("default_cleared"), o = {};
      o.apply = apply(l, 9000);
      o.applied = state(l);
      o.clear = clear(l, l.property(TOP).property(MN));
      o.cleared = state(l);
      PROBE.add("default_cleared", o);
    })();

    // 2. A write in a cleared style, and the style applied again.
    (function () {
      var l = solid("again"), o = {};
      o.apply = apply(l, 9000);
      o.write = safe(function () { l.property(TOP).property(MN).property(DIST).setValue(33); return "ok"; });
      o.color = safe(function () { l.property(TOP).property(MN).property("dropShadow/color").setValue([1, 0, 0, 1]); return "ok"; });
      o.clear = clear(l, l.property(TOP).property(MN));
      o.cleared = state(l);
      o.write_in_cleared = safe(function () { l.property(TOP).property(MN).property(DIST).setValue(44); return l.property(TOP).property(MN).property(DIST).value; });
      o.enabled_write = safe(function () { l.property(TOP).property(MN).enabled = true; return "ok"; });
      o.after_enabled_write = state(l);
      o.apply_again = apply(l, 9000);
      o.applied_again = state(l);
      o.color_after = safe(function () { return l.property(TOP).property(MN).property("dropShadow/color").value; });
      PROBE.add("again", o);
    })();

    // 3. A style switched off, then cleared.
    (function () {
      var l = solid("off_then_cleared"), o = {};
      o.apply = apply(l, 9000);
      l.property(TOP).property(MN).property(DIST).setValue(33);
      o.off = safe(function () { l.property(TOP).property(MN).enabled = false; return "ok"; });
      o.off_state = state(l);
      o.clear = clear(l, l.property(TOP).property(MN));
      o.cleared = state(l);
      PROBE.add("off_then_cleared", o);
    })();

    // 4. Layer Styles, Remove All, by the id next to Show All.
    (function () {
      var l = solid("remove_all"), o = {};
      o.tried = TRY_ID;
      o.apply1 = apply(l, 9000);
      o.apply2 = apply(l, 9001);
      l.property(TOP).property(MN).property(DIST).setValue(33);
      l.property(TOP).property("innerShadow/enabled").property("innerShadow/distance").setValue(11);
      o.before = state(l);
      comp.openInViewer();
      safe(function () { app.activeViewer.setActive(); return "ok"; });
      only(l);
      o.selected = safe(function () { return comp.selectedLayers.length; });
      o.numItems_before = app.project.numItems;
      o.numLayers_before = comp.numLayers;
      o.call = safe(function () { app.executeCommand(TRY_ID); return "ok"; });
      o.after = state(l);
      o.numItems_after = app.project.numItems;
      o.numLayers_after = comp.numLayers;
      o.dirty = app.project.dirty;
      PROBE.add("remove_all", o);
    })();

    // 5. After a real save, close and open.
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.attempt("reopened", function () {
      var i, c = null, o = {};
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "p53b") { c = app.project.item(i); } }
      for (i = 1; i <= c.numLayers; i++) { o[c.layer(i).name] = state(c.layer(i)); }
      return o;
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
