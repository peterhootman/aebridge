#include "evidence.jsx"
// p29_channel_cost: what the folder channel costs in a built project. p18 measured 780 folders a second in an empty project, and an
// export of 100 layers spent 21 ms a folder. This opens the built matrix and writes 1,000 folders of 200 characters each way, at the
// root and then moved (what lib/aeb-evidence.jsx does), directly under the parent through parent.items, each with and without an undo
// group, then removes them, then saves. It also times two cheaper ways to quote a name, and opens and drops the export's progress
// palette once, since an unattended export never opens it. Closes the project without saving. Run with `aeb probe run p29_channel_cost`, alone.
(function () {
  PROBE.begin("p29_channel_cost");
  var BUDGET = 25000;
  function name(i) { var s = "AEB:probe:" + i + ":", k = "0123456789abcdefghijklmnopqrstuvwxyz"; while (s.length < 200) s += k; return s.substring(0, 200); }
  function bench(parent, how, n, undo) {
    var i, f, t0 = PROBE.now(), items = app.project.items;
    if (undo) app.beginUndoGroup("p29");
    for (i = 0; i < n; i++) {
      if (how === "moved") { f = items.addFolder(name(i)); f.parentFolder = parent; }
      else if (how === "root") { f = items.addFolder(name(i)); }
      else { f = parent.items.addFolder(name(i)); }
      if (PROBE.now() - t0 > BUDGET) { n = i + 1; break; }
    }
    if (undo) app.endUndoGroup();
    return { n: n, ms: PROBE.now() - t0, inParent: parent.numItems };
  }
  try {
    $.global.AEB_EXPORT_DEFER = true;
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/lib/aeb-stringify.jsx"));
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/lib/aeb-evidence.jsx"));
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/aeb-export.jsx"));
    PROBE.attempt("quote", function () {
      var names = ["temporalContinuous", "interpOut", "speed", "ADBE Vector Group Name", "easeIn"], o = {}, i, t0, m = 20000, re = /[^\x20\x21\x23-\x5b\x5d-\x7e]/, cache = {}, has = Object.prototype.hasOwnProperty, s, r;
      t0 = PROBE.now();
      for (i = 0; i < m; i++) AEB.quote(names[i % 5]);
      o.loop = PROBE.now() - t0;
      t0 = PROBE.now();
      for (i = 0; i < m; i++) { s = names[i % 5]; r = re.test(s) ? AEB.quote(s) : '"' + s + '"'; }
      o.regex = PROBE.now() - t0;
      t0 = PROBE.now();
      for (i = 0; i < m; i++) { s = names[i % 5]; if (has.call(cache, s)) { r = cache[s]; } else { r = AEB.quote(s); cache[s] = r; } }
      o.cache = PROBE.now() - t0;
      return o;
    });
    PROBE.attempt("palette", function () {
      var ctx = AEB.X.newContext(), t0 = PROBE.now();
      ctx.unattended = false;
      ctx.t0 = t0 - 60000;
      AEB.X.progress(ctx, "Reading layer 1 of 366 in p29");
      var opened = !!AEB.ui.exportProgress;
      ctx.progressAt = 0;
      AEB.X.progress(ctx, "Saving part 1 of 5");
      var text = ctx.progressLine ? ctx.progressLine.text : null;
      AEB.X.progressClose(ctx);
      return { opened: opened, text: text, gone: !AEB.ui.exportProgress, ms: PROBE.now() - t0 };
    });
    var f = new File(PROBE.dataDir + "/../../../handoff/ease-matrix-01/ease-matrix.aep");
    var pr = app.open(f), i, cases = [["moved", false], ["direct", false], ["moved", true], ["direct", true], ["root", false]], out = [], parent, r, t0;
    PROBE.add("items", pr.numItems);
    for (i = 0; i < cases.length; i++) {
      parent = pr.items.addFolder(AEB.evidence.PARENT);
      r = bench(parent, cases[i][0], 1000, cases[i][1]);
      r.how = cases[i][0];
      r.undo = cases[i][1];
      r.items = pr.numItems;
      t0 = PROBE.now();
      pr.save(new File(PROBE.outDir + "/p29_save.aep"));
      r.save = PROBE.now() - t0;
      t0 = PROBE.now();
      parent.remove();
      r.remove = PROBE.now() - t0;
      out.push(r);
      if (cases[i][0] === "root") {
        // the root case leaves its folders where they are
        t0 = PROBE.now();
        var k, removed = 0;
        for (k = pr.numItems; k >= 1 && removed < r.n; k--) { if (pr.item(k).name.indexOf("AEB:probe:") === 0) { pr.item(k).remove(); removed++; } }
        r.removeRoot = PROBE.now() - t0;
      }
    }
    PROBE.add("channel", out);
    pr.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.newProject();
    app.project.items.addFolder("p29");
  } catch (e2) { PROBE.err("main", e2); }
  try { $.global.AEB_EXPORT_DEFER = false; } catch (e3) { }
  try { new File(PROBE.outDir + "/p29_save.aep").remove(); } catch (e4) { }
  PROBE.end();
})();
