#include "evidence.jsx"
// p57_expression_error: what Property.expressionError says, and when, for the exporter's read of a broken expression (docs/dev-notes/phase3-contracts.md
// section 6, runtime/src/export/30-props.jsx AEB.X.expressionError). On a fresh comp: an expression naming a layer the comp lacks (p55's case after a comp
// delete), one that does not parse, one that fails only after a second, one that runs, one switched off, a broken one on Source Text and one on a keyed
// property. Each reads expressionEnabled and expressionError before anything evaluates it, after valueAtTime(0, true), after valueAtTime(0, false), after
// value, and after valueAtTime(2, false), with the time each read took, all under beginSuppressDialogs (PROBE.begin): a run that ends says no read raised a
// modal there. Then the same after the layer an expression named is deleted, and after a save, close and open. The engine is recorded. Every call stands in
// its own try, and the whole in one more, so nothing reaches a modal. Run with `aeb probe run p57`, alone: it closes the open project unsaved.
(function () {
  try { PROBE.begin("p57_expression_error"); } catch (e0) { }
  var ROUND = PROBE.outDir + "/p57_round.aep", TF = "ADBE Transform Group";
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function state(p) {
    return { enabled: safe(function () { return p.expressionEnabled; }), error: safe(function () { return p.expressionError; }) };
  }
  // the reads in the exporter's order and the others, each timed, each followed by what the property says
  function reads(p) {
    var o = {}, t0;
    o.fresh = state(p);
    t0 = PROBE.now();
    o.pre = { value: safe(function () { var v = p.valueAtTime(0, true); return typeof v === "object" ? "object" : v; }), ms: PROBE.now() - t0 };
    o.after_pre = state(p);
    t0 = PROBE.now();
    o.post = { value: safe(function () { var v = p.valueAtTime(0, false); return typeof v === "object" ? "object" : v; }), ms: PROBE.now() - t0 };
    o.after_post = state(p);
    t0 = PROBE.now();
    o.value = { value: safe(function () { var v = p.value; return typeof v === "object" ? "object" : v; }), ms: PROBE.now() - t0 };
    o.after_value = state(p);
    t0 = PROBE.now();
    o.later = { value: safe(function () { var v = p.valueAtTime(2, false); return typeof v === "object" ? "object" : v; }), ms: PROBE.now() - t0 };
    o.after_later = state(p);
    return o;
  }
  function solid(c, name) {
    var l = c.layers.addSolid([0.2, 0.4, 0.8], name, 50, 50, 1);
    return l;
  }
  function pos(l) { return l.property(TF).property("ADBE Position"); }
  function opa(l) { return l.property(TF).property("ADBE Opacity"); }
  function all(list) {
    var o = {}, k;
    for (k in list) { if (list.hasOwnProperty(k)) { o[k] = safe(function () { return reads(list[k]); }); } }
    return o;
  }
  try {
    PROBE.add("engine", safe(function () { return String(app.project.expressionEngine); }));
    var c = app.project.items.addComp("host", 400, 300, 1, 4, 30);
    var target = solid(c, "target");
    var missing = solid(c, "missing");
    var bad = solid(c, "syntax");
    var late = solid(c, "late");
    var good = solid(c, "good");
    var off = solid(c, "off");
    var keyed = solid(c, "keyed");
    var named = solid(c, "named");
    var text = c.layers.addText("words");
    text.name = "text";
    PROBE.add("set", {
      missing: safe(function () { pos(missing).expression = "thisComp.layer(\"nobody\").transform.position"; return "ok"; }),
      syntax: safe(function () { pos(bad).expression = "value +"; return "ok"; }),
      late: safe(function () { pos(late).expression = "time > 1 ? thisComp.layer(\"nobody\").transform.position : value"; return "ok"; }),
      good: safe(function () { pos(good).expression = "thisComp.layer(\"target\").transform.position"; return "ok"; }),
      off: safe(function () { pos(off).expression = "thisComp.layer(\"nobody\").transform.position"; pos(off).expressionEnabled = false; return "ok"; }),
      keyed: safe(function () { opa(keyed).setValuesAtTimes([0, 1], [0, 100]); opa(keyed).expression = "thisComp.layer(\"nobody\").transform.opacity"; return "ok"; }),
      named: safe(function () { pos(named).expression = "thisComp.layer(\"target\").transform.position"; return "ok"; }),
      text: safe(function () { text.property("ADBE Text Properties").property("ADBE Text Document").expression = "thisComp.layer(\"nobody\").name"; return "ok"; })
    });
    PROBE.add("first", all({
      missing: pos(missing), syntax: pos(bad), late: pos(late), good: pos(good), off: pos(off), keyed: opa(keyed), named: pos(named),
      text: text.property("ADBE Text Properties").property("ADBE Text Document")
    }));
    // p55's way in: the layer an expression named goes
    PROBE.add("delete", safe(function () { target.remove(); return "ok"; }));
    PROBE.add("after_delete", all({ good: pos(good), named: pos(named) }));
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    var again = null, i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === "host") { again = app.project.item(i); } }
    if (again !== null) {
      PROBE.add("reopened", all({
        missing: pos(again.layer("missing")), syntax: pos(again.layer("syntax")), good: pos(again.layer("good")), off: pos(again.layer("off")),
        text: again.layer("text").property("ADBE Text Properties").property("ADBE Text Document")
      }));
    } else {
      PROBE.add("reopened", "no comp host");
    }
  } catch (e) {
    try { PROBE.err("main", e); } catch (e1) { }
  }
  try { PROBE.end(); } catch (e2) { }
})();
