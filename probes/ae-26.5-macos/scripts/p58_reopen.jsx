#include "evidence.jsx"
// p58_reopen: whether app.open() raises a modal on a project whose footage file is gone and whose fonts are not installed, and whether the script keeps
// running, under beginSuppressDialogs (docs/dev-notes/phase3-update-plan.md, "The run in After Effects", step 4: where one Undo does not take a failed
// update back, the run closes without saving and reopens; P3-13 rests on p44, which reopened projects holding everything they named). The project is
// data/p58_missing.aep, made by make_p58_fixture and make-p58-fixture.mjs: one PNG footage layer whose file is in no folder AE looks in, a text set to a
// PostScript name no machine has, and one on a font renamed in the saved bytes. Opened once from data/ and saved to a working copy in the staging folder (the
// fixture is never written), then P3-13's rollback on that copy: closed and opened, a copy saved and saved back (P3-27), a write to the footage layer and to
// each text, closed without saving and opened; then the same rollback inside an open undo group. What AE reads at each step: the file, dirty, the footage
// item's footageMissing, source and missing path, each text's string, font and fontObject, app.fonts.missingOrSubstitutedFonts, and how long each open took.
// A modal holds the script at the open that raised it, so the run never reaches PROBE.end() and `aeb probe run` waits on osascript: the modal on the
// screen is then the result. Run with `aeb probe run p58_reopen`, alone: it closes the open project unsaved, and where that project holds unsaved changes
// it stops before touching anything.
(function () {
  var busy = false;
  try { busy = app.project !== null && app.project.dirty === true && app.project.numItems > 0; } catch (g0) { busy = false; }
  if (busy) { return; }
  try { PROBE.begin("p58_reopen"); } catch (e0) { }
  var FIX = PROBE.dataDir + "/p58_missing.aep", WORK = PROBE.outDir + "/p58_work.aep", BEFORE = PROBE.outDir + "/p58_before.aep", t0;
  function safe(fn) { try { var v = fn(); return v === undefined ? "ok" : v; } catch (e) { return "ERR " + e.toString(); } }
  function textProp(l) { return l.property("ADBE Text Properties").property("ADBE Text Document"); }
  function find(type, name) {
    var i, it;
    for (i = 1; i <= app.project.numItems; i++) { it = app.project.item(i); if (it instanceof type && it.name === name) { return it; } }
    return null;
  }
  function fontOf(l) {
    var td = textProp(l).value;
    return {
      text: safe(function () { return td.text; }),
      font: safe(function () { return td.font; }),
      postScript: safe(function () { return td.fontObject.postScriptName; }),
      family: safe(function () { return td.fontObject.familyName; }),
      substitute: safe(function () { return td.fontObject.isSubstitute; }),
      location: safe(function () { return td.fontObject.location; })
    };
  }
  function state() {
    var o = {}, c = find(CompItem, "p58 main"), foot = find(FootageItem, "p58 footage"), i, l;
    o.file = safe(function () { return app.project.file === null ? null : app.project.file.fsName.replace(/^.*\//, ""); });
    o.dirty = safe(function () { return app.project.dirty; });
    o.numItems = safe(function () { return app.project.numItems; });
    o.footage = foot === null ? null : {
      missing: safe(function () { return foot.footageMissing; }),
      source: safe(function () { return foot.mainSource instanceof FileSource ? "FileSource" : (foot.mainSource instanceof PlaceholderSource ? "PlaceholderSource" : String(foot.mainSource)); }),
      file: safe(function () { return foot.file === null ? null : foot.file.fsName; }),
      missingPath: safe(function () { return foot.mainSource.missingFootagePath; })
    };
    o.texts = {};
    if (c !== null) {
      o.footage_opacity = safe(function () { return c.layer("footage").property("ADBE Transform Group").property("ADBE Opacity").value; });
      for (i = 1; i <= c.numLayers; i++) {
        l = c.layer(i);
        if (l instanceof TextLayer) { o.texts[l.name] = fontOf(l); }
      }
    } else {
      o.comp = "no comp p58 main";
    }
    o.missing_fonts = safe(function () { var a = app.fonts.missingOrSubstitutedFonts, out = [], j; for (j = 0; j < a.length; j++) { out.push(a[j].postScriptName); } return out; });
    return o;
  }
  // what an update would write here: the footage layer's opacity and each text's string
  function writes() {
    var c = find(CompItem, "p58 main"), r = {}, i, l;
    if (c === null) { return "no comp p58 main"; }
    r.footage_opacity = safe(function () { c.layer("footage").property("ADBE Transform Group").property("ADBE Opacity").setValue(50); });
    for (i = 1; i <= c.numLayers; i++) {
      l = c.layer(i);
      if (l instanceof TextLayer) { r[l.name] = safe(function () { var tp = textProp(l), td = tp.value; td.text = "written " + l.name; tp.setValue(td); return fontOf(l); }); }
    }
    return r;
  }
  function reopen(path) { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(path)); }
  try {
    PROBE.add("fixture", safe(function () { return new File(FIX).exists; }));
    t0 = PROBE.now();
    PROBE.add("open_fixture", safe(function () { app.open(new File(FIX)); }));
    PROBE.add("open_fixture_ms", PROBE.now() - t0);
    PROBE.add("fixture_state", state());
    PROBE.add("save_work", safe(function () { app.project.save(new File(WORK)); }));
    t0 = PROBE.now();
    PROBE.add("reopen_work", safe(function () { reopen(WORK); }));
    PROBE.add("reopen_work_ms", PROBE.now() - t0);
    PROBE.add("work_state", state());
    PROBE.add("save_before", safe(function () { app.project.save(new File(BEFORE)); }));
    PROBE.add("save_back", safe(function () { app.project.save(new File(WORK)); }));
    PROBE.add("saved_state", state());
    PROBE.add("writes", writes());
    PROBE.add("written_state", state());
    t0 = PROBE.now();
    PROBE.add("rollback", safe(function () { reopen(WORK); }));
    PROBE.add("rollback_ms", PROBE.now() - t0);
    PROBE.add("rolled_back_state", state());
    app.beginUndoGroup("aeb update p58");
    PROBE.add("group_writes", writes());
    t0 = PROBE.now();
    PROBE.add("group_rollback", safe(function () { reopen(WORK); }));
    PROBE.add("group_rollback_ms", PROBE.now() - t0);
    PROBE.add("group_end", safe(function () { app.endUndoGroup(); }));
    PROBE.add("group_rolled_back_state", state());
  } catch (e) {
    try { PROBE.err("main", e); } catch (e1) { }
  }
  // the channel goes into a new project, so nothing is saved over the working copy
  try { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.newProject(); } catch (e2) { PROBE.err("fresh_end", e2); }
  try { PROBE.end(); } catch (e3) { }
})();
