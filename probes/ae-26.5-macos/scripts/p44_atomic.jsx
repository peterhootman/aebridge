#include "evidence.jsx"
// p44_atomic: what an atomic update stands on. (a) rewriting a protected comp marker; (b) project.save to a copy and back with the preference off, as saveChannel does; (c) close
// without saving and reopen as the rollback; (d) project.dirty after reads, writes and saves; (e) a comment on a locked layer and on a layer outside the viewer; (f) the undo option;
// (g) noise: every number before and after a real save, close and open, on hand-made keys and on real built projects, opened from a copy and saved to the staging folder.
// Docs/dev-notes/phase3-contracts.md P3-13 and P3-6 rest on it. Run with `aeb probe run p44_atomic`, alone: it closes the open project unsaved. Everything it saves is in the staging folder.
(function () {
  PROBE.begin("p44_atomic");
  var ORIG = PROBE.outDir + "/p44_orig.aep", COPY = PROBE.outDir + "/p44_copy.aep";
  // Copies of real built projects (handoff/motion-example-81, handoff/ui-card-80), never the bundles themselves. Absent, case g says so and goes on with the hand-made comp.
  var REAL = ["/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/p3probe/noise/motion-example.aep",
    "/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/p3probe/noise/ui-card.aep"];
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function E(s, i) { return new KeyframeEase(s, i); }
  function fileName() { return safe(function () { return app.project.file ? app.project.file.fsName.replace(/^.*\//, "") : null; }); }
  function state() { return { file: fileName(), dirty: safe(function () { return app.project.dirty; }), numItems: safe(function () { return app.project.numItems; }), active: safe(function () { return app.project.activeItem ? app.project.activeItem.name : null; }) }; }
  function mv(comment, params, prot, dur) {
    var m = new MarkerValue(comment);
    if (params) { m.setParameters(params); }
    if (prot !== undefined) { m.protectedRegion = prot; }
    if (dur) { m.duration = dur; }
    return m;
  }
  function markers(prop) {
    var a = [], k, v;
    for (k = 1; k <= prop.numKeys; k++) {
      v = prop.keyValue(k);
      a.push({ t: prop.keyTime(k), comment: v.comment, duration: v.duration, label: v.label, prot: v.protectedRegion, params: v.getParameters() });
    }
    return a;
  }
  function comp(name) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === name && app.project.item(i) instanceof CompItem) { return app.project.item(i); } }
    return null;
  }
  function shapeLayer(c, name) {
    var l = c.layers.addShape(), g;
    l.name = name;
    g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group").property("ADBE Vectors Group");
    g.addProperty("ADBE Vector Shape - Rect");
    g.addProperty("ADBE Vector Graphic - Fill");
    return l;
  }
  function closeOpen(path) {
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.open(new File(path));
  }
  var B1 = { nodeId: "1:1", fileKey: "CJPPf3LE3pSL703NxzaEV0", buildId: "build-one" }, B2 = { nodeId: "1:1", fileKey: "CJPPf3LE3pSL703NxzaEV0", buildId: "build-two" };

  function caseA() {
    var o = {}, names = ["A1_setValueAtTime", "A2_setValueAtKey", "A3_setValueAtTime_noflag", "A4_read_modify_write", "A5_region", "A6_two_markers", "A7_setValueAtKey_noflag"], i, c, mp;
    for (i = 0; i < names.length; i++) {
      c = app.project.items.addComp(names[i], 200, 100, 1, 2, 30);
      mp = c.markerProperty;
      mp.setValueAtTime(0, mv("aeb", B1, true, names[i] === "A5_region" ? 0.5 : 0));
      if (names[i] === "A6_two_markers") { mp.setValueAtTime(0.4, mv("needs-human: x", null, false)); }
      o[names[i]] = { before: markers(mp) };
    }
    o.A1 = safe(function () { comp(names[0]).markerProperty.setValueAtTime(0, mv("aeb", B2, true)); return "ok"; });
    o.A2 = safe(function () { comp(names[1]).markerProperty.setValueAtKey(1, mv("aeb", B2, true)); return "ok"; });
    o.A3 = safe(function () { comp(names[2]).markerProperty.setValueAtTime(0, mv("aeb", B2)); return "ok"; });
    o.A4 = safe(function () { var p = comp(names[3]).markerProperty, v = p.keyValue(1); v.setParameters(B2); p.setValueAtKey(1, v); return "ok"; });
    o.A5 = safe(function () { comp(names[4]).markerProperty.setValueAtKey(1, mv("aeb", B2, true, 0.5)); return "ok"; });
    o.A6 = safe(function () { comp(names[5]).markerProperty.setValueAtKey(1, mv("aeb", B2, true)); return "ok"; });
    o.A7 = safe(function () { comp(names[6]).markerProperty.setValueAtKey(1, mv("aeb", B2)); return "ok"; });
    for (i = 0; i < names.length; i++) { o[names[i]].after = markers(comp(names[i]).markerProperty); }
    app.project.save(new File(ORIG));
    closeOpen(ORIG);
    for (i = 0; i < names.length; i++) { o[names[i]].reopened = markers(comp(names[i]).markerProperty); }
    return o;
  }

  function caseB() {
    var o = {}, c = comp("A1_setValueAtTime");
    o.opened = state();
    c.name = "A1_renamed";
    o.after_edit = state();
    o.save_copy = safe(function () { app.project.save(new File(COPY)); return "ok"; });
    o.after_copy = state();
    o.copy_exists = new File(COPY).exists;
    o.copy_length = new File(COPY).length;
    o.save_back = safe(function () { app.project.save(new File(ORIG)); return "ok"; });
    o.after_back = state();
    o.orig_length = new File(ORIG).length;
    // as saveChannel: a folder in the copy that is not in the original
    var f = app.project.items.addFolder("CHANNEL_ONLY");
    o.after_folder = state();
    o.save_copy2 = safe(function () { app.project.save(new File(COPY)); return "ok"; });
    f.remove();
    o.after_remove = state();
    o.save_back2 = safe(function () { app.project.save(new File(ORIG)); return "ok"; });
    o.after_back2 = state();
    // and from the copy's side: does the copy hold the folder, the original not
    closeOpen(COPY);
    o.copy_has_channel = safe(function () { var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "CHANNEL_ONLY") { return true; } } return false; });
    closeOpen(ORIG);
    o.orig_has_channel = safe(function () { var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "CHANNEL_ONLY") { return true; } } return false; });
    o.after_reopen = state();
    return o;
  }

  function buildC() {
    var c = app.project.items.addComp("C_main", 400, 300, 1, 3, 30), l = shapeLayer(c, "C_layer"), p = l.property("ADBE Transform Group").property("ADBE Rotate Z");
    l.comment = "aeb:fig:1:9\rnote";
    p.setValuesAtTimes([0.5, 1.5], [10, 50]);
    p.setTemporalEaseAtKey(1, [E(0, 33)], [E(70, 40)]);
    l.property("ADBE Transform Group").property("ADBE Opacity").setValue(60);
    c.openInViewer();
    app.project.save(new File(ORIG));
  }
  function readC() {
    var c = comp("C_main"), o;
    if (!c) { return "no C_main"; }
    var l = c.layer("C_layer"), p = l ? l.property("ADBE Transform Group").property("ADBE Rotate Z") : null;
    o = { numLayers: c.numLayers, comment: l ? l.comment : null, opacity: l ? l.property("ADBE Transform Group").property("ADBE Opacity").value : null };
    if (p) {
      o.numKeys = p.numKeys;
      o.k1 = [p.keyTime(1), p.keyValue(1), p.keyOutTemporalEase(1)[0].speed, p.keyOutTemporalEase(1)[0].influence];
      o.k2 = [p.keyTime(2), p.keyValue(2)];
      o.mid = p.valueAtTime(1, false);
    }
    return o;
  }
  function mutateC(c) {
    var l = c.layer("C_layer");
    l.property("ADBE Transform Group").property("ADBE Opacity").setValue(11);
    l.property("ADBE Transform Group").property("ADBE Rotate Z").setValueAtKey(1, 99);
    c.layers.addSolid([1, 0, 0], "added_after_save", 50, 50, 1);
  }
  function caseC() {
    var o = {}, t0, c, held;
    buildC();
    c = comp("C_main");
    o.saved = readC();
    o.saved_state = state();
    held = c.layer("C_layer");
    mutateC(c);
    o.changed = readC();
    o.changed_state = state();
    t0 = PROBE.now();
    o.close = safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); return "ok"; });
    o.close_ms = PROBE.now() - t0;
    o.after_close_script_alive = true;
    o.after_close_state = state();
    o.after_close_app_project = safe(function () { return app.project ? "project object" : "null"; });
    o.held_reference = safe(function () { return held.name; });
    t0 = PROBE.now();
    o.open = safe(function () { app.open(new File(ORIG)); return "ok"; });
    o.open_ms = PROBE.now() - t0;
    o.reopened = readC();
    o.reopened_state = state();
    // inside an open undo group, as a failure inside the runtime's group would be
    c = comp("C_main");
    app.beginUndoGroup("p44 open group");
    mutateC(c);
    o.ingroup_changed = readC();
    t0 = PROBE.now();
    o.ingroup_close = safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ORIG)); return "ok"; });
    o.ingroup_ms = PROBE.now() - t0;
    o.ingroup_end = safe(function () { app.endUndoGroup(); return "ok"; });
    o.ingroup_reopened = readC();
    o.ingroup_state = state();
    return o;
  }

  function caseD() {
    var o = {}, c = comp("C_main"), l = c.layer("C_layer"), i, n = 0;
    function save() { app.project.save(new File(ORIG)); }
    o.d00_after_open = app.project.dirty;
    for (i = 1; i <= c.numLayers; i++) { n += String(c.layer(i).comment).length + c.layer(i).property("ADBE Transform Group").property("ADBE Rotate Z").numKeys; }
    o.d01_after_reads = app.project.dirty;
    c.time = 1;
    o.d02_after_comp_time = app.project.dirty;
    c.openInViewer();
    o.d03_after_openInViewer = app.project.dirty;
    l.selected = true;
    o.d04_after_select = app.project.dirty;
    l.selected = false;
    o.d05_after_deselect = app.project.dirty;
    save();
    o.d06_after_save = app.project.dirty;
    l.comment = l.comment + "\rmore";
    o.d07_after_comment_write = app.project.dirty;
    save();
    o.d08_after_save = app.project.dirty;
    l.comment = l.comment;
    o.d09_after_same_comment = app.project.dirty;
    save();
    o.d10_after_save = app.project.dirty;
    c.comment = "aeb:ae:01TESTTESTTESTTESTTESTTESTA";
    o.d11_after_comp_comment = app.project.dirty;
    save();
    o.d12_after_save = app.project.dirty;
    var f = app.project.items.addFolder("x");
    o.d13_after_addFolder = app.project.dirty;
    f.remove();
    o.d14_after_remove = app.project.dirty;
    save();
    o.d15_after_save = app.project.dirty;
    closeOpen(ORIG);
    o.d16_after_reopen = app.project.dirty;
    c = comp("C_main");
    c.markerProperty.setValueAtTime(0, mv("aeb", B1, true));
    o.d17_after_marker = app.project.dirty;
    save();
    o.d18_after_save = app.project.dirty;
    o.sum = n;
    return o;
  }

  function caseE() {
    var o = {}, c = comp("C_main"), other = app.project.items.addComp("E_other", 200, 100, 1, 1, 30), l = shapeLayer(c, "E_locked"), far = shapeLayer(other, "E_far");
    l.comment = "aeb:fig:1:7";
    l.locked = true;
    c.openInViewer();
    o.active = app.project.activeItem ? app.project.activeItem.name : null;
    o.locked_read = l.locked;
    o.locked_write = safe(function () { l.comment = "aeb:ae:minted\raeb:fig:1:7"; return "ok"; });
    o.locked_after = { comment: l.comment, locked: l.locked };
    o.locked_marker = safe(function () { l.property("ADBE Marker").setValueAtTime(0, mv("aeb", B1, true)); return "ok"; });
    o.locked_marker_count = l.property("ADBE Marker").numKeys;
    l.locked = false;
    far.comment = "";
    o.far_write = safe(function () { far.comment = "aeb:ae:minted-far"; return "ok"; });
    o.far_after = far.comment;
    o.far_comp_comment = safe(function () { other.comment = "aeb:ae:minted-comp"; return other.comment; });
    o.far_marker = safe(function () { other.markerProperty.setValueAtTime(0, mv("aeb", B2, true)); return other.markerProperty.numKeys; });
    app.project.save(new File(ORIG));
    closeOpen(ORIG);
    c = comp("C_main");
    o.reopened = { locked: c.layer("E_locked").comment, far: comp("E_other").layer("E_far").comment, comp: comp("E_other").comment };
    return o;
  }

  function caseF() {
    var o = {}, c = comp("C_main"), p = c.layer("C_layer").property("ADBE Transform Group").property("ADBE Rotate Z");
    function read() { var a = [], k; for (k = 1; k <= p.numKeys; k++) { a.push([p.keyTime(k), p.keyValue(k), p.keyOutTemporalEase(k)[0].speed]); } return a; }
    o.before = read();
    o.state_before = state();
    app.beginUndoGroup("p44 rewrite");
    while (p.numKeys > 0) { p.removeKey(p.numKeys); }
    p.setValuesAtTimes([0.2, 0.8, 1.4], [1, 2, 3]);
    p.setTemporalEaseAtKey(1, [E(0, 33)], [E(5, 40)]);
    app.endUndoGroup();
    o.after_group = read();
    o.state_group = state();
    o.undo = safe(function () { app.executeCommand(16); return "ok"; });
    o.after_undo = safe(function () { return read(); });
    o.state_undo = state();
    // a held reference after the undo, then a fresh one
    p = comp("C_main").layer("C_layer").property("ADBE Transform Group").property("ADBE Rotate Z");
    o.after_undo_refetched = safe(function () { return read(); });
    // two closed groups, one undo
    app.beginUndoGroup("p44 g1");
    p.setValueAtKey(1, 77);
    app.endUndoGroup();
    app.beginUndoGroup("p44 g2");
    p.setValueAtKey(2, 88);
    app.endUndoGroup();
    o.two_groups = read();
    app.executeCommand(16);
    o.two_groups_one_undo = read();
    app.executeCommand(16);
    o.two_groups_two_undos = read();
    return o;
  }

  // Case g. Every number under a layer, as rows of [path, field, value], one list a layer, so no list grows past the house limit.
  var FIELDS;
  function row(out, path, field, v) { out.push([path, field, v]); }
  function pushValue(out, path, field, v) {
    var i, j;
    if (v === null || v === undefined) { return; }
    if (typeof v === "number" || typeof v === "string" || typeof v === "boolean") { row(out, path, field, v); return; }
    if (v instanceof Array) { for (i = 0; i < v.length; i++) { pushValue(out, path + "[" + i + "]", field, v[i]); } return; }
    if (v.vertices) {
      pushValue(out, path + ".v", "shape", v.vertices);
      pushValue(out, path + ".i", "shape", v.inTangents);
      pushValue(out, path + ".o", "shape", v.outTangents);
      row(out, path + ".closed", "flag", v.closed);
      return;
    }
    if (typeof v.text === "string") { row(out, path + ".text", "text", v.text); pushValue(out, path + ".size", "text_size", safe(function () { return v.fontSize; })); return; }
    if (typeof v.comment === "string") { row(out, path + ".comment", "text", v.comment); row(out, path + ".params", "text", PROBE.toJSON(v.getParameters())); row(out, path + ".duration", "marker_duration", v.duration); return; }
  }
  function walkProp(p, path, out) {
    var k, n, i, q, e;
    if (p.propertyType === PropertyType.PROPERTY) {
      if (p.propertyValueType === PropertyValueType.NO_VALUE || p.propertyValueType === PropertyValueType.CUSTOM_VALUE) { return; }
      n = p.numKeys;
      if (n === 0) { pushValue(out, path, "static", safe(function () { return p.value; })); return; }
      row(out, path, "numKeys", n);
      for (k = 1; k <= n; k++) {
        q = path + "#" + k;
        row(out, q, "keyTime", p.keyTime(k));
        pushValue(out, q, "keyValue", p.keyValue(k));
        if (p.propertyValueType === PropertyValueType.MARKER) { continue; }
        row(out, q, "interp", p.keyInInterpolationType(k) + "/" + p.keyOutInterpolationType(k));
        if (p.propertyValueType === PropertyValueType.TEXT_DOCUMENT) { continue; }
        e = p.keyInTemporalEase(k);
        for (i = 0; i < e.length; i++) { row(out, q + ".in" + i, "speed", e[i].speed); row(out, q + ".in" + i, "influence", e[i].influence); }
        e = p.keyOutTemporalEase(k);
        for (i = 0; i < e.length; i++) { row(out, q + ".out" + i, "speed", e[i].speed); row(out, q + ".out" + i, "influence", e[i].influence); }
        row(out, q, "flag", String(p.keyTemporalAutoBezier(k)) + String(p.keyTemporalContinuous(k)));
        if (p.propertyValueType === PropertyValueType.TwoD_SPATIAL || p.propertyValueType === PropertyValueType.ThreeD_SPATIAL) {
          pushValue(out, q + ".tanIn", "tangent", p.keyInSpatialTangent(k));
          pushValue(out, q + ".tanOut", "tangent", p.keyOutSpatialTangent(k));
          row(out, q, "flag", String(p.keySpatialAutoBezier(k)) + String(p.keySpatialContinuous(k)) + String(p.keyRoving(k)));
        }
      }
      return;
    }
    for (i = 1; i <= p.numProperties; i++) {
      q = p.property(i);
      walkProp(q, path + "/" + q.matchName + ":" + i, out);
    }
  }
  function dump() {
    var d = [], i, j, c, l, out;
    for (i = 1; i <= app.project.numItems; i++) {
      c = app.project.item(i);
      if (!(c instanceof CompItem)) { continue; }
      out = [];
      row(out, c.name, "comp_duration", c.duration);
      row(out, c.name, "comp_rate", c.frameRate);
      pushValue(out, c.name + ".bg", "comp_bg", c.bgColor);
      row(out, c.name, "text", c.comment);
      walkProp(c.markerProperty, c.name + "/M", out);
      d.push(out);
      for (j = 1; j <= c.numLayers; j++) {
        l = c.layer(j);
        out = [];
        row(out, c.name + ":" + l.name, "layer_id", safe(function () { return l.id; }));
        row(out, c.name + ":" + l.name, "startTime", l.startTime);
        row(out, c.name + ":" + l.name, "stretch", l.stretch);
        row(out, c.name + ":" + l.name, "inPoint", l.inPoint);
        row(out, c.name + ":" + l.name, "outPoint", l.outPoint);
        row(out, c.name + ":" + l.name, "text", l.comment);
        walkProp(l, c.name + ":" + l.name, out);
        d.push(out);
      }
    }
    return d;
  }
  function diff(a, b) {
    var o = { lists: [a.length, b.length], rows: 0, mismatched: 0, fields: {} }, i, j, x, y, f, d;
    for (i = 0; i < a.length && i < b.length; i++) {
      for (j = 0; j < a[i].length; j++) {
        x = a[i][j];
        y = b[i][j];
        o.rows++;
        if (!y || y[0] !== x[0] || y[1] !== x[1]) { o.mismatched++; if (o.mismatched < 6) { o["mismatch_" + o.mismatched] = [x, y]; } continue; }
        f = o.fields[x[1]];
        if (!f) { f = o.fields[x[1]] = { n: 0, differ: 0, max: 0, where: null, a: null, b: null }; }
        f.n++;
        if (x[2] === y[2]) { continue; }
        f.differ++;
        d = (typeof x[2] === "number" && typeof y[2] === "number") ? Math.abs(x[2] - y[2]) : 1;
        if (d > f.max) { f.max = d; f.where = x[0]; f.a = x[2]; f.b = y[2]; }
      }
    }
    return o;
  }
  function count(d) { var n = 0, i; for (i = 0; i < d.length; i++) { n += d[i].length; } return n; }
  function handMade() {
    var c = app.project.items.addComp("G_hand", 500, 300, 1, 4, 29.97), i, l, p, t = [];
    for (i = 0; i < 4; i++) {
      l = shapeLayer(c, "G" + i);
      l.comment = "aeb:fig:1:" + (100 + i);
      p = l.property("ADBE Transform Group").property("ADBE Rotate Z");
      p.setValuesAtTimes([0.1, 1 / 3, 7 / 30, 2.0123456789], [1 / 3, 2 / 3, 8.333333333333334, 90.1]);
      p.setTemporalEaseAtKey(2, [E(1 / 3, 100 / 3)], [E(16.666666666666668, 31.999999999999996)]);
      p = l.property("ADBE Transform Group").property("ADBE Position");
      p.setValuesAtTimes([0, 1, 2], [[1 / 3, 2 / 3, 0], [100.1, 200.2, 0], [300.3, 10.7, 0]]);
      p.setSpatialTangentsAtKey(2, [10 / 3, 1 / 7, 0], [-10 / 3, -1 / 7, 0]);
      p.setTemporalEaseAtKey(2, [E(123.456789012345, 33.3)], [E(98.7654321098765, 66.6)]);
      p = l.property("ADBE Transform Group").property("ADBE Scale");
      p.setValuesAtTimes([0, 1], [[100, 100, 100], [133.33333333333334, 66.66666666666667, 100]]);
      p.setTemporalAutoBezierAtKey(1, true);
      p = l.property("ADBE Transform Group").property("ADBE Opacity");
      p.setValue(33.333333333333336);
      l.stretch = [100, 200, 50, 133][i];
      l.startTime = [0, 0.4, 0.2, 0.4][i];
    }
  }
  function noise(label, open) {
    var o = {}, t0, a, b, c;
    a = dump();
    o.rows = count(a);
    t0 = PROBE.now();
    app.project.save(new File(open));
    o.save_ms = PROBE.now() - t0;
    t0 = PROBE.now();
    closeOpen(open);
    o.close_open_ms = PROBE.now() - t0;
    o.state = state();
    b = dump();
    o.first_trip = diff(a, b);
    app.project.save(new File(open));
    closeOpen(open);
    c = dump();
    o.second_trip = diff(a, c);
    return o;
  }

  try {
    PROBE.attempt("a_marker", caseA);
    PROBE.attempt("b_save_copy", caseB);
    PROBE.attempt("c_rollback", caseC);
    PROBE.attempt("d_dirty", caseD);
    PROBE.attempt("e_locked", caseE);
    PROBE.attempt("f_undo", caseF);
    PROBE.attempt("g_hand", function () {
      handMade();
      return noise("hand", PROBE.outDir + "/p44_noise_hand.aep");
    });
    var i;
    for (i = 0; i < REAL.length; i++) {
      (function (path, tag) {
        PROBE.attempt("g_real_" + tag, function () {
          var f = new File(path), o, t0, c;
          if (!f.exists) { return "missing " + path; }
          app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
          t0 = PROBE.now();
          app.open(f);
          o = { open_ms: PROBE.now() - t0, opened: state() };
          o.noise = noise(tag, PROBE.outDir + "/p44_noise_" + tag + ".aep");
          // the rollback on a real project: a before copy, an edit, close, open
          t0 = PROBE.now();
          app.project.save(new File(PROBE.outDir + "/p44_before_" + tag + ".aep"));
          o.before_copy_ms = PROBE.now() - t0;
          t0 = PROBE.now();
          app.project.save(new File(PROBE.outDir + "/p44_noise_" + tag + ".aep"));
          o.save_back_ms = PROBE.now() - t0;
          o.after_back = state();
          t0 = PROBE.now();
          closeOpen(PROBE.outDir + "/p44_noise_" + tag + ".aep");
          o.rollback_ms = PROBE.now() - t0;
          return o;
        });
      })(REAL[i], i === 0 ? "motion_example" : "ui_card");
    }
    // Which real files read dirty the moment they open, with nothing touched: P3-13 refuses a dirty project, so a project that opens dirty would be refused for nothing.
    var NOISE = "/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/p3probe/noise/", OPEN = ["motion-example.aep", "ui-card.aep", "reveal.aep", "ui-card-run-01.aep", "ui-card-export-01.aep"], h;
    for (h = 0; h < OPEN.length; h++) {
      (function (nm) {
        PROBE.attempt("h_open_" + nm, function () {
          var f = new File(NOISE + nm), o = {}, re = PROBE.outDir + "/p44_h_" + nm;
          if (!f.exists) { return "missing"; }
          app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
          app.open(f);
          o.first = state();
          app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
          app.open(f);
          o.second = state();
          app.project.save(new File(re));
          o.saved = state();
          closeOpen(re);
          o.resaved_reopened = state();
          return o;
        });
      })(OPEN[h]);
    }
    // Why: the footage of the file that opens dirty, read from the copy beside its assets and from the lone copy.
    function footage() {
      var a = [], i, it;
      for (i = 1; i <= app.project.numItems; i++) {
        it = app.project.item(i);
        if (it instanceof FootageItem) { a.push({ name: it.name, missing: it.footageMissing, file: safe(function () { return it.file ? it.file.fsName : null; }), solid: safe(function () { return it.mainSource instanceof SolidSource; }) }); }
      }
      return a;
    }
    PROBE.attempt("h_footage_lone", function () {
      app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
      app.open(new File(NOISE + "ui-card.aep"));
      return { state: state(), footage: footage() };
    });
    PROBE.attempt("h_footage_bundle_copy", function () {
      app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
      app.open(new File(NOISE + "bundle/ui-card-80/ui-card.aep"));
      return { state: state(), footage: footage() };
    });
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.newProject();
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
