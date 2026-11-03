#include "evidence.jsx"
// p48_style_off: what tells a layer style switched off from one a human removed, or one never applied, since every layer holds all eleven style groups from the start (p07). The
// exporter has to say which (P3-29), and it reads no more than a script can. Run with `aeb probe run p48_style_off`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p48_style_off");
  var comp = app.project.items.addComp("p48", 400, 300, 1, 4, 30), TOP = "ADBE Layer Styles", MN = "dropShadow/enabled", DIST = "dropShadow/distance";
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  comp.openInViewer();
  function solid(name) { return comp.layers.addSolid([0.5, 0.5, 0.5], name, 200, 100, 1); }
  function only(l) { var i; for (i = 1; i <= comp.numLayers; i++) { comp.layer(i).selected = false; } l.selected = true; }
  function state(l) {
    var top = l.property(TOP), g = top.property(MN), kid = g.property(DIST), o = {};
    o.top = { enabled: safe(function () { return top.enabled; }), canSetEnabled: safe(function () { return top.canSetEnabled; }), isModified: safe(function () { return top.isModified; }), numProperties: top.numProperties };
    o.group = { enabled: safe(function () { return g.enabled; }), canSetEnabled: safe(function () { return g.canSetEnabled; }), active: safe(function () { return g.active; }), elided: safe(function () { return g.elided; }), isModified: safe(function () { return g.isModified; }), numProperties: g.numProperties, name: g.name };
    o.distance = { value: safe(function () { return kid.value; }), active: safe(function () { return kid.active; }), enabled: safe(function () { return kid.enabled; }), isModified: safe(function () { return kid.isModified; }), canSetExpression: safe(function () { return kid.canSetExpression; }), canVaryOverTime: safe(function () { return kid.canVaryOverTime; }), setValue: null };
    return o;
  }
  try {
    PROBE.add("menu_ids", { removeAll: safe(function () { return app.findMenuCommandId("Remove All"); }), showAll: safe(function () { return app.findMenuCommandId("Show All"); }) });
    var never = solid("never");
    PROBE.attempt("never", function () { return state(never); });
    var on = solid("on"), off = solid("off"), gone = solid("gone"), gone2 = solid("gone2"), both;
    both = [on, off, gone, gone2];
    (function () {
      var i;
      for (i = 0; i < both.length; i++) {
        only(both[i]);
        PROBE.add("apply_" + both[i].name, safe(function () { app.executeCommand(9000); return "ok"; }));
        both[i].property(TOP).property(MN).property(DIST).setValue(33);
      }
    })();
    PROBE.attempt("on", function () { return state(on); });
    PROBE.add("off_write", safe(function () { off.property(TOP).property(MN).enabled = false; return "ok"; }));
    PROBE.attempt("off", function () { return state(off); });
    PROBE.add("off_write_true", safe(function () { off.property(TOP).property(MN).enabled = true; return "ok"; }));
    PROBE.attempt("off_on_again", function () { return state(off); });
    PROBE.add("off_write_again", safe(function () { off.property(TOP).property(MN).enabled = false; return "ok"; }));
    PROBE.add("gone_remove", safe(function () { gone.property(TOP).property(MN).remove(); return "ok"; }));
    PROBE.attempt("gone", function () { return state(gone); });
    only(gone2);
    PROBE.add("gone2_command", safe(function () { var id = app.findMenuCommandId("Remove All"); if (!id) { return "no id"; } app.executeCommand(id); return id; }));
    PROBE.attempt("gone2", function () { return state(gone2); });
    PROBE.add("top_write", safe(function () { on.property(TOP).enabled = false; return "ok"; }));
    PROBE.attempt("on_top_off", function () { return state(on); });
    PROBE.add("write_in_off", safe(function () { off.property(TOP).property(MN).property(DIST).setValue(44); return off.property(TOP).property(MN).property(DIST).value; }));
    PROBE.add("write_in_never", safe(function () { never.property(TOP).property(MN).property(DIST).setValue(44); return never.property(TOP).property(MN).property(DIST).value; }));
    var ROUND = PROBE.outDir + "/p48_round.aep";
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.attempt("reopened", function () {
      var i, c = null, o = {};
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "p48") { c = app.project.item(i); } }
      for (i = 1; i <= c.numLayers; i++) { o[c.layer(i).name] = state(c.layer(i)); }
      return o;
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
