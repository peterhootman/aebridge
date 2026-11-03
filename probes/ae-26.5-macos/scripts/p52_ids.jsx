#include "evidence.jsx"
// p52_ids: Layer.id and CompItem.id, which P3-28 makes the join after the token. Whether an id comes back after a delete, in one session and across a reopen; what a
// project import does to ids, comments and markers, into a project whose ids collide, twice, and into an empty one; reduceProject; copy and paste through
// app.executeCommand, within a comp, across comps, and a cut; what a duplicate is called when its name was never set; replaceSource. Run with
// `aeb probe run p52_ids`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p52_ids");
  var FILE_A = PROBE.outDir + "/p52_a.aep", FILE_B = PROBE.outDir + "/p52_b.aep", FILE_R = PROBE.outDir + "/p52_reuse.aep";
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function fresh() { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.newProject(); }
  function aebMarker(prop, t, nodeId) {
    var mv = new MarkerValue("aeb");
    mv.setParameters({ nodeId: nodeId, fileKey: "CJPPf3LE3pSL703NxzaEV0", url: "https://www.figma.com/design/CJPPf3LE3pSL703NxzaEV0?node-id=" + nodeId });
    mv.protectedRegion = true;
    prop.setValueAtTime(t, mv);
  }
  function identity(l, n) {
    l.comment = "aeb:fig:1:" + n + "\rnote";
    aebMarker(l.property("ADBE Marker"), 0, "1:" + n);
    l.property("ADBE Transform Group").property("ADBE Position").setValuesAtTimes([0.5, 1.5], [[100 + n, 100, 0], [300, 140, 0]]);
  }
  function shape(c, name) {
    var l = c.layers.addShape(), g;
    l.name = name;
    g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    g.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
    g.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
    return l;
  }
  function markers(m) {
    var a = [], k, v;
    for (k = 1; k <= m.numKeys; k++) {
      v = m.keyValue(k);
      a.push({ t: m.keyTime(k), comment: v.comment, protectedRegion: safe(function () { return v.protectedRegion; }), params: safe(function () { return v.getParameters(); }) });
    }
    return a;
  }
  function layerRow(l) {
    var o = { i: l.index, name: l.name, id: safe(function () { return l.id; }), comment: l.comment };
    o.isNameSet = safe(function () { return l.isNameSet; });
    o.markers = safe(function () { return markers(l.property("ADBE Marker")); });
    o.source = safe(function () { return l.source ? l.source.name + " id " + l.source.id : "none"; });
    o.parent = safe(function () { return l.parent ? l.parent.name + " id " + l.parent.id : "none"; });
    o.matte = safe(function () { return l.trackMatteLayer ? l.trackMatteLayer.name + " id " + l.trackMatteLayer.id : "none"; });
    o.posKeys = safe(function () { var p = l.property("ADBE Transform Group").property("ADBE Position"), a = [], k; for (k = 1; k <= p.numKeys; k++) { a.push([p.keyTime(k), p.keyValue(k)]); } return a; });
    return o;
  }
  function compRow(c) {
    var o = { name: c.name, id: c.id, comment: c.comment, folder: safe(function () { return c.parentFolder.name + " id " + c.parentFolder.id; }), compMarkers: safe(function () { return markers(c.markerProperty); }), numLayers: c.numLayers, layers: [] }, i;
    for (i = 1; i <= c.numLayers; i++) { o.layers.push(safe(function () { return layerRow(c.layer(i)); })); }
    return o;
  }
  function project() {
    var o = [], i, it;
    for (i = 1; i <= app.project.numItems; i++) {
      it = app.project.item(i);
      if (it instanceof CompItem) { o.push(compRow(it)); }
      else { o.push({ name: it.name, id: it.id, type: it.typeName, folder: safe(function () { return it.parentFolder.name; }) }); }
    }
    return o;
  }
  function brief(c) {
    var o = [], i;
    for (i = 1; i <= c.numLayers; i++) { (function (l) { o.push({ i: l.index, name: l.name, id: l.id, comment: l.comment, markers: safe(function () { return markers(l.property("ADBE Marker")).length; }), isNameSet: safe(function () { return l.isNameSet; }), parent: safe(function () { return l.parent ? l.parent.id : "none"; }), posKeys: safe(function () { return l.property("ADBE Transform Group").property("ADBE Position").numKeys; }) }); })(c.layer(i)); }
    return o;
  }
  function find(name) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === name) { return app.project.item(i); } }
    return null;
  }
  function only(c, l) {
    var i;
    safe(function () { app.executeCommand(2004); return "ok"; });
    for (i = 1; i <= c.numLayers; i++) { c.layer(i).selected = false; }
    l.selected = true;
  }
  function byName(c, n) {
    var i;
    for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name === n) { return c.layer(i); } }
    return null;
  }

  try {
    // 1. Reuse of a Layer.id.
    (function () {
      var c = app.project.items.addComp("reuse", 200, 200, 1, 2, 30), o = {}, i, l, ids = [], hi = 0;
      o.comp_id = c.id;
      for (i = 0; i < 6; i++) { l = shape(c, "L" + i); ids.push(l.id); }
      o.first_ids = ids;
      o.high = (function () { var m = 0, k; for (k = 1; k <= c.numLayers; k++) { if (c.layer(k).id > m) { m = c.layer(k).id; } } return m; })();
      hi = o.high;
      for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).id === hi) { c.layer(i).remove(); break; } }
      l = shape(c, "after_delete");
      o.after_delete_id = l.id;
      o.after_delete_second = shape(c, "after_delete2").id;
      o.list_1 = brief(c);
      // The last few go, then a reopen, then a new layer.
      var sorted = [], k;
      for (k = 1; k <= c.numLayers; k++) { sorted.push(c.layer(k).id); }
      sorted.sort(function (a, b) { return b - a; });
      o.removed = sorted.slice(0, 3);
      for (i = 0; i < 3; i++) {
        for (k = 1; k <= c.numLayers; k++) { if (c.layer(k).id === sorted[i]) { c.layer(k).remove(); break; } }
      }
      o.list_2 = brief(c);
      o.save = safe(function () { app.project.save(new File(FILE_R)); return "ok"; });
      o.reopen = safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(FILE_R)); return "ok"; });
      c = find("reuse");
      o.list_3 = brief(c);
      o.after_reopen_id = shape(c, "after_reopen").id;
      o.after_reopen_second = shape(c, "after_reopen2").id;
      o.after_reopen_comp_id = app.project.items.addComp("after_reopen_comp", 100, 100, 1, 1, 30).id;
      o.after_reopen_next_layer = shape(c, "after_reopen3").id;
      PROBE.add("reuse_layer", o);
    })();

    // 2. Reuse of a comp's item id.
    fresh();
    (function () {
      var o = {}, a = app.project.items.addComp("a", 100, 100, 1, 1, 30), b = app.project.items.addComp("b", 100, 100, 1, 1, 30), c = app.project.items.addComp("c", 100, 100, 1, 1, 30), d, e, f;
      o.ids = [a.id, b.id, c.id];
      c.remove();
      d = app.project.items.addComp("d", 100, 100, 1, 1, 30);
      o.after_delete = d.id;
      e = app.project.items.addComp("e", 100, 100, 1, 1, 30);
      o.next = e.id;
      e.remove();
      d.remove();
      o.save = safe(function () { app.project.save(new File(FILE_R)); return "ok"; });
      o.reopen = safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(FILE_R)); return "ok"; });
      o.items_after_reopen = project();
      f = app.project.items.addComp("f", 100, 100, 1, 1, 30);
      o.after_reopen = f.id;
      o.after_reopen_next = app.project.items.addComp("g", 100, 100, 1, 1, 30).id;
      PROBE.add("reuse_comp", o);
    })();

    // 3. Import. Project A: a main comp with a nested comp, comments, aeb markers, a parent and a matte.
    fresh();
    (function () {
      var nested = app.project.items.addComp("A_nested", 200, 200, 1, 2, 30), main = app.project.items.addComp("A_main", 400, 300, 1, 4, 30), inner = shape(nested, "A_inner"), l1, l2, l3, l4, l5;
      nested.comment = "aeb:fig:9:nested\rnote";
      aebMarker(nested.markerProperty, 0, "9:nested");
      identity(inner, 10);
      l1 = shape(main, "A_child"); l2 = shape(main, "A_parent"); l3 = shape(main, "A_matte"); l4 = shape(main, "A_consumer");
      l5 = main.layers.add(nested);
      identity(l1, 1); identity(l2, 2); identity(l3, 3); identity(l4, 4); identity(l5, 5);
      main.comment = "aeb:fig:9:main\rnote";
      aebMarker(main.markerProperty, 0, "9:main");
      l1.parent = l2;
      byName(main, "A_consumer").setTrackMatte(byName(main, "A_matte"), TrackMatteType.ALPHA);
      main.layers.addSolid([1, 0, 0], "A_solid", 50, 50, 1);
      PROBE.add("A_before", project());
      PROBE.add("A_save", safe(function () { app.project.save(new File(FILE_A)); return "ok"; }));
    })();
    fresh();
    function buildB() {
      var nested = app.project.items.addComp("B_nested", 200, 200, 1, 2, 30), main = app.project.items.addComp("B_main", 400, 300, 1, 4, 30), inner = shape(nested, "B_inner"), i, l;
      nested.comment = "aeb:fig:8:nested";
      identity(inner, 80);
      for (i = 0; i < 4; i++) { l = shape(main, "B_" + i); identity(l, 81 + i); }
      main.layers.add(nested);
      main.comment = "aeb:fig:8:main";
    }
    buildB();
    PROBE.add("B_before", project());
    function importA() {
      var io = new ImportOptions(new File(FILE_A)), r = {};
      r.canImportAs = safe(function () { return io.canImportAs(ImportAsType.PROJECT); });
      r.set = safe(function () { io.importAs = ImportAsType.PROJECT; return "ok"; });
      r.call = safe(function () { var it = app.project.importFile(io); return it ? it.name + " id " + it.id + " " + it.typeName : "returned nothing"; });
      return r;
    }
    PROBE.add("import_1", importA());
    PROBE.add("B_after_import_1", project());
    PROBE.add("import_2", importA());
    PROBE.add("B_after_import_2", project());
    PROBE.add("B_next_id", shape(find("B_main"), "B_new").id);
    PROBE.add("B_save", safe(function () { app.project.save(new File(FILE_B)); return "ok"; }));
    PROBE.add("B_reopen", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(FILE_B)); return "ok"; }));
    PROBE.add("B_after_reopen", project());
    fresh();
    PROBE.add("empty_import", importA());
    PROBE.add("empty_after_import", project());
    PROBE.add("empty_next_id", safe(function () { return app.project.items.addComp("next", 100, 100, 1, 1, 30).id; }));

    // 4. replaceSource.
    fresh();
    (function () {
      var a = app.project.items.addComp("rs_a", 200, 200, 1, 2, 30), b = app.project.items.addComp("rs_b", 300, 100, 1, 3, 24), h = app.project.items.addComp("rs_host", 400, 300, 1, 4, 30), l, o = {}, rows = {};
      l = h.layers.add(a); identity(l, 1);
      l = h.layers.add(a); l.name = "named"; identity(l, 2);
      l = h.layers.add(a); l.name = "remap"; l.timeRemapEnabled = true; identity(l, 3);
      l = h.layers.addSolid([1, 0, 0], "solid_rs", 50, 50, 1); identity(l, 4);
      o.before = compRow(h);
      function remapRow() {
        var la = byName(h, "remap"), rm = la.property("ADBE Time Remapping"), a = [], k;
        for (k = 1; k <= rm.numKeys; k++) { a.push([rm.keyTime(k), rm.keyValue(k)]); }
        return { keys: a, enabled: la.timeRemapEnabled, inPoint: la.inPoint, outPoint: la.outPoint, source: la.source.name };
      }
      function timing() { var a = [], i; for (i = 1; i <= h.numLayers; i++) { a.push([h.layer(i).name, h.layer(i).inPoint, h.layer(i).outPoint, h.layer(i).startTime]); } return a; }
      o.remap_before = safe(remapRow);
      o.timing_before = timing();
      (function () {
        var i, r = [];
        for (i = h.numLayers; i >= 1; i--) {
          (function (la) { r.push(safe(function () { var v = la.replaceSource(b, false); return la.name + " " + (v === undefined ? "returned undefined" : String(v)); })); })(h.layer(i));
        }
        o.calls = r;
      })();
      o.after = compRow(h);
      o.remap_after = safe(remapRow);
      o.timing_after = timing();
      PROBE.add("replace_source", o);
    })();

    // 5. The name of a duplicate whose name was never set.
    fresh();
    (function () {
      var src = app.project.items.addComp("src_comp", 100, 100, 1, 2, 30), c = app.project.items.addComp("dup_names", 200, 200, 1, 2, 30), o = {}, l;
      function dup(key, make) {
        var r = {};
        l = make();
        r.first = { name: l.name, isNameSet: safe(function () { return l.isNameSet; }), isNameFromSource: safe(function () { return l.isNameFromSource; }), id: l.id };
        r.dup = safe(function () { var d = l.duplicate(); return { name: d.name, isNameSet: d.isNameSet, isNameFromSource: d.isNameFromSource, id: d.id, comment: d.comment, source: d.source ? d.source.name : "none" }; });
        r.dup2 = safe(function () { var d = l.duplicate(); return { name: d.name, isNameSet: d.isNameSet, id: d.id }; });
        o[key] = r;
      }
      dup("precomp", function () { return c.layers.add(src); });
      dup("solid", function () { return c.layers.addSolid([1, 0, 0], "plain_solid", 50, 50, 1); });
      var solidItem = find("plain_solid");
      dup("footage_solid_item", function () { return c.layers.add(solidItem); });
      var svg = safe(function () { return app.project.importFile(new ImportOptions(new File(PROBE.dataDir + "/test.svg"))).name; });
      o.svg = svg;
      dup("footage_file", function () { return c.layers.add(find("test.svg")); });
      dup("null", function () { return c.layers.addNull(); });
      dup("camera_default_name", function () { return c.layers.addCamera("Camera 1", [100, 100]); });
      dup("camera_other_name", function () { return c.layers.addCamera("cam", [100, 100]); });
      dup("light", function () { return c.layers.addLight("Light 1", [100, 100]); });
      dup("shape", function () { return c.layers.addShape(); });
      dup("text", function () { return c.layers.addText("words"); });
      dup("named_precomp", function () { var x = c.layers.add(src); x.name = "given"; return x; });
      dup("name_cleared", function () { var x = c.layers.add(src); x.name = "given2"; x.name = ""; return x; });
      o.comp_duplicate = safe(function () { var d = src.duplicate(), e = src.duplicate(), f = d.duplicate(); return [{ name: d.name, id: d.id }, { name: e.name, id: e.id }, { name: f.name, id: f.id }]; });
      o.layers = brief(c);
      PROBE.add("dup_names", o);
    })();

    // 6. Copy, paste and cut through the menu, the comp open in the viewer and the layer selected.
    fresh();
    (function () {
      var CMD = {}, P = app.project.items.addComp("paste_src", 400, 300, 1, 4, 30), Q = app.project.items.addComp("paste_dst", 400, 300, 1, 4, 30), o = {}, names = ["Copy", "Cut", "Paste", "Clear", "Undo", "Duplicate", "Copy with Relative Expressions", "Select All"], i, fallback = { Copy: 19, Cut: 18, Paste: 20, Clear: 21, Undo: 16 };
      for (i = 0; i < names.length; i++) { CMD[names[i]] = safe(function () { return app.findMenuCommandId(names[i]); }); }
      PROBE.add("menu_ids", CMD);
      function cmd(n) { var id = (typeof CMD[n] === "number" && CMD[n] > 0) ? CMD[n] : fallback[n]; return safe(function () { app.executeCommand(id); return id; }); }
      var orig = shape(P, "orig"), other = shape(P, "other"), cutme = shape(P, "cutme"), bg = shape(Q, "bg"), cut2 = shape(P, "cut_other_comp");
      identity(orig, 1); identity(cutme, 2); identity(bg, 3); identity(cut2, 4);
      P.openInViewer();
      o.active = safe(function () { return app.project.activeItem ? app.project.activeItem.name : "none"; });
      o.viewer = safe(function () { return app.activeViewer ? String(app.activeViewer.type) + " active " + app.activeViewer.active : "none"; });
      o.before = brief(P);
      only(P, orig);
      o.selected = safe(function () { return P.selectedLayers.length; });
      o.copy = cmd("Copy");
      o.paste = cmd("Paste");
      o.after_same_comp = brief(P);
      o.selected_after = safe(function () { return P.selectedLayers.length ? P.selectedLayers[0].name + " id " + P.selectedLayers[0].id : "none"; });
      Q.openInViewer();
      o.active_q = safe(function () { return app.project.activeItem ? app.project.activeItem.name : "none"; });
      o.paste_other = cmd("Paste");
      o.after_other_comp = brief(Q);
      P.openInViewer();
      only(P, byName(P, "cutme"));
      o.cut_id = byName(P, "cutme").id;
      o.cut = cmd("Cut");
      o.after_cut = brief(P);
      o.paste_after_cut = cmd("Paste");
      o.after_cut_paste = brief(P);
      only(P, byName(P, "cut_other_comp"));
      o.cut2_id = byName(P, "cut_other_comp").id;
      o.cut2 = cmd("Cut");
      o.after_cut2 = brief(P);
      Q.openInViewer();
      o.paste_cut2 = cmd("Paste");
      o.after_cut2_paste = brief(Q);
      // A copy, the original deleted, then the paste.
      P.openInViewer();
      only(P, byName(P, "other"));
      o.other_id = byName(P, "other").id;
      o.copy3 = cmd("Copy");
      byName(P, "other").remove();
      o.paste3 = cmd("Paste");
      o.after_copy_delete_paste = brief(P);
      // Undo of a delete.
      P.openInViewer();
      var victim = shape(P, "victim");
      identity(victim, 5);
      o.victim_id = victim.id;
      app.beginUndoGroup("drop");
      victim.remove();
      app.endUndoGroup();
      o.after_remove = brief(P);
      o.undo_16 = safe(function () { app.executeCommand(16); return 16; });
      o.after_undo = brief(P);
      o.undo_by_name_id = CMD.Undo;
      // A child and its parent together, pasted.
      var kid = shape(P, "kid"), mum = shape(P, "mum");
      kid.parent = mum;
      kid.selected = false;
      only(P, kid);
      mum.selected = true;
      o.selected_two = safe(function () { return P.selectedLayers.length; });
      o.copy4 = cmd("Copy");
      o.paste4 = cmd("Paste");
      o.after_pair = brief(P);
      PROBE.add("paste", o);
    })();

    // 7. reduceProject: last, so a dialog it might raise costs only this section.
    fresh();
    (function () {
      var nested = app.project.items.addComp("R_nested", 200, 200, 1, 2, 30), main = app.project.items.addComp("R_main", 400, 300, 1, 4, 30), other = app.project.items.addComp("R_other", 400, 300, 1, 4, 30), unused = app.project.items.addComp("R_unused", 100, 100, 1, 1, 30), l1, l2;
      l1 = shape(nested, "R_inner"); identity(l1, 1);
      l1 = main.layers.add(nested); identity(l1, 2);
      l2 = shape(main, "R_top"); identity(l2, 3);
      l1 = shape(other, "R_o"); identity(l1, 4);
      unused.layers.addSolid([1, 0, 0], "R_solid", 50, 50, 1);
      var o = {};
      o.before = project();
      o.call = safe(function () { return app.project.reduceProject([main]); });
      o.after = project();
      PROBE.add("reduce_one", o);
    })();
    fresh();
    (function () {
      var a = app.project.items.addComp("S_a", 100, 100, 1, 1, 30), b = app.project.items.addComp("S_b", 100, 100, 1, 1, 30), c = app.project.items.addComp("S_c", 100, 100, 1, 1, 30), o = {};
      shape(a, "a"); shape(b, "b"); shape(c, "c");
      o.before = project();
      o.call = safe(function () { return app.project.reduceProject([a, b]); });
      o.after = project();
      o.next_id = safe(function () { return app.project.items.addComp("S_next", 100, 100, 1, 1, 30).id; });
      PROBE.add("reduce_two", o);
    })();
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
