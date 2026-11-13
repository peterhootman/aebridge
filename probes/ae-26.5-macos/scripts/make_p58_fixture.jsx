#include "evidence.jsx"
// make_p58_fixture: makes the project p58_reopen opens. Run it, then `node probes/ae-26.5-macos/make-p58-fixture.mjs`, which writes data/p58_missing.aep.
// One comp holding a PNG footage layer, the PNG written by saveFrameToPng into the staging folder (which the runner deletes after the run, so the project's
// path to it leads nowhere), and three text layers: one on AE's default font, one set to a PostScript name no machine has, read back to see whether AE keeps
// it, and one on Menlo-Regular, a macOS system font, which the Node step renames in the saved bytes for the case where AE does not keep the first. Saved as
// p58_src.aep beside the probe's results. Run with `aeb probe run make_p58_fixture`, alone: it closes the open project unsaved, and where that project holds
// unsaved changes it stops before touching anything.
(function () {
  var busy = false;
  try { busy = app.project !== null && app.project.dirty === true && app.project.numItems > 0; } catch (g0) { busy = false; }
  if (busy) { return; }
  try { PROBE.begin("make_p58_fixture"); } catch (e0) { }
  var OUT = PROBE.outDir, PNG = "p58_footage.png", SRC = OUT + "/p58_src.aep", NOFONT = "AebProbeNoFont-Regular", RENAMED = "Menlo-Regular";
  function safe(fn) { try { var v = fn(); return v === undefined ? "ok" : v; } catch (e) { return "ERR " + e.toString(); } }
  function textProp(l) { return l.property("ADBE Text Properties").property("ADBE Text Document"); }
  function fontOf(l) {
    var td = textProp(l).value;
    return {
      font: safe(function () { return td.font; }),
      postScript: safe(function () { return td.fontObject.postScriptName; }),
      family: safe(function () { return td.fontObject.familyName; }),
      substitute: safe(function () { return td.fontObject.isSubstitute; }),
      location: safe(function () { return td.fontObject.location; })
    };
  }
  function setFont(l, name) {
    var tp = textProp(l), td = tp.value;
    td.font = name;
    tp.setValue(td);
    return fontOf(l);
  }
  try {
    var src = app.project.items.addComp("p58 png", 64, 64, 1, 1, 30), c, f, t0, foot, t1, t2, t3;
    src.layers.addSolid([0.9, 0.4, 0.1], "orange", 64, 64, 1);
    PROBE.savePng(src, 0, PNG);
    f = new File(OUT + "/" + PNG);
    t0 = PROBE.now();
    while (!f.exists && PROBE.now() - t0 < 10000) { $.sleep(100); f = new File(OUT + "/" + PNG); }
    PROBE.add("png", { exists: f.exists, waited_ms: PROBE.now() - t0 });
    c = app.project.items.addComp("p58 main", 320, 180, 1, 2, 30);
    foot = app.project.importFile(new ImportOptions(f));
    foot.name = "p58 footage";
    c.layers.add(foot).name = "footage";
    src.remove();
    t1 = c.layers.addText("default font");
    t1.name = "default font";
    t2 = c.layers.addText("no such font");
    t2.name = "no such font";
    t3 = c.layers.addText("renamed font");
    t3.name = "renamed font";
    PROBE.add("default", fontOf(t1));
    PROBE.add("menlo_installed", safe(function () { return app.fonts.getFontsByPostScriptName(RENAMED).length; }));
    PROBE.add("no_such", safe(function () { return setFont(t2, NOFONT); }));
    PROBE.add("menlo", safe(function () { return setFont(t3, RENAMED); }));
    PROBE.add("footage", { file: safe(function () { return foot.file.fsName; }), missing: safe(function () { return foot.footageMissing; }) });
    PROBE.add("missing_fonts", safe(function () { var a = app.fonts.missingOrSubstitutedFonts, o = [], i; for (i = 0; i < a.length; i++) { o.push(a[i].postScriptName); } return o; }));
    PROBE.add("save", safe(function () { app.project.save(new File(SRC)); return app.project.file.fsName; }));
  } catch (e) {
    try { PROBE.err("main", e); } catch (e1) { }
  }
  // The runner deletes the staging folder after the run, the PNG with it. A project left open on that PNG raised "A file could not be found ( 3 :: 88 )"
  // as a modal on its own when After Effects next reached for the file (2026-11-13, REPORT.md section 24), so the channel goes into a new project.
  try { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.newProject(); } catch (e3) { PROBE.err("fresh_end", e3); }
  try { PROBE.end(); } catch (e2) { }
})();
