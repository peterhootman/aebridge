#include "evidence.jsx"
// p56_comp_motionblur: CompItem.motionBlur written on one comp. Does any other comp read it: one made before, one the comp nests, one nesting it, one made after, a precompose's
// comp; then false written back, true written on another, and all of it after a save, close and open. The edited kitchen (test/fixtures/export-corpus/edited/live-kitchen) reads
// motionBlur true on all four of its comps, where test/roundtrip/edit-kitchen.ts wrote it on the main comp alone. The steps keep that script's order: open the comp in the viewer,
// write, move a nested comp's rate, precompose a layer into a comp of another rate. Every call stands in its own try, and the whole in one more, so nothing reaches a modal. Run with
// `aeb probe run p56`, alone: it closes the open project unsaved.
(function () {
  try { PROBE.begin("p56_comp_motionblur"); } catch (e0) { }
  var ROUND = PROBE.outDir + "/p56_round.aep";
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function one(c) {
    return safe(function () { return { motionBlur: c.motionBlur, frameBlending: c.frameBlending, shutterAngle: c.shutterAngle, fps: c.frameRate, id: c.id }; });
  }
  function all() {
    var o = {}, i, it;
    for (i = 1; i <= app.project.numItems; i++) { it = app.project.item(i); if (it instanceof CompItem) { o[it.name] = one(it); } }
    return o;
  }
  try {
    var before = app.project.items.addComp("before", 200, 150, 1, 2, 25);
    before.layers.addSolid([0, 0.4, 0.8], "inside before", 200, 150, 1);
    var inner = app.project.items.addComp("inner", 200, 150, 1, 2, 24);
    inner.layers.addSolid([1, 0, 0], "inside inner", 100, 100, 1);
    var main = app.project.items.addComp("main", 400, 300, 1, 2, 30);
    main.layers.add(inner);
    var moved = main.layers.addSolid([0, 1, 0], "moved", 50, 50, 1);
    var outer = app.project.items.addComp("outer", 400, 300, 1, 2, 30);
    outer.layers.add(main);
    PROBE.add("fresh", all());
    PROBE.add("open", safe(function () { main.openInViewer(); return "ok"; }));
    PROBE.add("write_main", safe(function () { main.motionBlur = true; return "ok"; }));
    PROBE.add("after_write_main", all());
    var later = app.project.items.addComp("later", 200, 150, 1, 2, 30);
    PROBE.add("after_new_comp", all());
    PROBE.add("rate_inner", safe(function () { inner.frameRate = 30; return "ok"; }));
    PROBE.add("precompose", safe(function () { var c = main.layers.precompose([moved.index], "pre", true); c.frameRate = 24; return "ok"; }));
    PROBE.add("after_precompose", all());
    PROBE.add("write_main_false", safe(function () { main.motionBlur = false; return "ok"; }));
    PROBE.add("after_write_main_false", all());
    PROBE.add("write_later", safe(function () { later.motionBlur = true; return "ok"; }));
    PROBE.add("after_write_later", all());
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.add("reopened", all());
  } catch (e) {
    try { PROBE.err("main", e); } catch (e1) { }
  }
  try { PROBE.end(); } catch (e2) { }
})();
