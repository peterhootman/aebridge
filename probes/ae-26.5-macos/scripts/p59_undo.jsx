#include "evidence.jsx"
// p59_undo: whether one Undo takes back a whole update, for the update's failure path and for the animator's own Undo of a good update
// (docs/dev-notes/phase3-update-plan.md, "The run in After Effects", steps 3 and 4; docs/dev-notes/phase3-contracts.md section 6, "The update's failure
// path, proved, and one Undo"). Every case starts on a new project, so no case's history reaches another's.
// Case all: inside one app.beginUndoGroup, a sentinel folder first, then every kind of write an update makes (P3-15): a static, a key list rewritten whole
// with its eases, keys cleared to a static, a path, an effect param, a text document and one of its runs, a layer style switched on through its menu
// command and one of its values, a gradient preset on a selected G-Fill, a parent with jump, timing, label and switch, a layer marker, a comp marker, the
// aeb marker's buildId rewritten in place, a shape layer and a text layer added and moved, and a gradient layer added with its preset as a build adds one.
// Then executeCommand(16) once, and every value read against what it held before the group, layers matched by Layer.id.
// The other cases ask what the run's order does to that one Undo: P3-27's save to a copy and back before the group, the same save inside an open group, a
// save after the group (a good update saved, then the animator's Undo), the run.json folder channel (AEB.evidence.saveChannel's steps) after the group, in
// a group of its own and inside the update's group, an op that throws inside the group, an empty group after a write outside one (why the sentinel), a
// group opened inside the group (the builder opens one per comp), and an Undo on a project just reopened.
// Every step stands in its own try. Run with `aeb probe run p59_undo`, alone: it closes the open project unsaved, and where that project holds unsaved
// changes it stops before touching anything, so no p59_undo.aep is saved and the run says the probe did not reach PROBE.end().
(function () {
  var busy = false;
  try { busy = app.project !== null && app.project.dirty === true && app.project.numItems > 0; } catch (g0) { busy = false; }
  if (busy) { return; }
  try { PROBE.begin("p59_undo"); } catch (e0) { }
  var D = PROBE.dataDir, OUT = PROBE.outDir, TF = "ADBE Transform Group", UNDO = 16, DESELECT = 2004, DROP_SHADOW = 9000;
  var SENTINEL = "aeb-update-sentinel", GROUP = "aeb update p59";
  var WORK = OUT + "/p59_work.aep", COPY = OUT + "/p59_before.aep", RUN = OUT + "/p59_run.aep";
  var held = {};
  function safe(fn) { try { var v = fn(); return v === undefined ? "ok" : v; } catch (e) { return "ERR " + e.toString(); } }
  function E(s, i) { return new KeyframeEase(s, i); }
  function fresh() { held = {}; app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.newProject(); }
  function undo() { var t0 = PROBE.now(); app.executeCommand(UNDO); return PROBE.now() - t0; }
  function save(path) { app.project.save(new File(path)); }
  function tf(l, mn) { return l.property(TF).property(mn); }
  function shapeOf(vs) { var s = new Shape(); s.vertices = vs; s.closed = true; return s; }
  function group(l, name) { return l.property("ADBE Root Vectors Group").property(name).property("ADBE Vectors Group"); }
  function textProp(l) { return l.property("ADBE Text Properties").property("ADBE Text Document"); }
  function styleGroup(l) { return l.property("ADBE Layer Styles").property("dropShadow/enabled"); }
  function blur(l) { return l.property("ADBE Effect Parade").property(1).property("ADBE Gaussian Blur 2-0001"); }
  function cut(s) { return s.length > 240 ? s.substring(0, 240) + "..." : s; }

  // ---- reads
  function keys(p) {
    var a = [], k, v;
    for (k = 1; k <= p.numKeys; k++) {
      v = p.keyValue(k);
      a.push({ t: p.keyTime(k), v: v, inE: PROBE.ease(p.keyInTemporalEase(k)), outE: PROBE.ease(p.keyOutTemporalEase(k)), it: p.keyInInterpolationType(k), ot: p.keyOutInterpolationType(k) });
    }
    return a;
  }
  function track(p) { return p.numKeys > 0 ? { keys: keys(p) } : { value: p.value }; }
  function markers(m) {
    var a = [], k, v;
    for (k = 1; k <= m.numKeys; k++) { v = m.keyValue(k); a.push({ t: m.keyTime(k), comment: v.comment, prot: v.protectedRegion, params: v.getParameters() }); }
    return a;
  }
  function text(l) {
    var td = textProp(l).value;
    return { text: td.text, size: td.fontSize, fill: td.fillColor, run: safe(function () { return td['characterRange'](0, 2).fontSize; }) };
  }
  function gfill(l) { return group(l, "Group 1").property("ADBE Vector Graphic - G-Fill"); }
  function shapeContents(l) {
    return {
      path: safe(function () { var s = group(l, "Group 1").property("ADBE Vector Shape - Group").property("ADBE Vector Shape").value; return { closed: s.closed, v: s.vertices }; }),
      gStart: safe(function () { return gfill(l).property("ADBE Vector Grad Start Pt").value; }),
      gEnd: safe(function () { return gfill(l).property("ADBE Vector Grad End Pt").value; }),
      gType: safe(function () { return gfill(l).property("ADBE Vector Grad Type").value; })
    };
  }
  function layerState(l) {
    return {
      name: safe(function () { return l.name; }),
      id: safe(function () { return l.id; }),
      index: safe(function () { return l.index; }),
      enabled: safe(function () { return l.enabled; }),
      label: safe(function () { return l.label; }),
      start: safe(function () { return l.startTime; }),
      inP: safe(function () { return l.inPoint; }),
      outP: safe(function () { return l.outPoint; }),
      parent: safe(function () { return l.parent === null ? null : l.parent.name; }),
      comment: safe(function () { return l.comment; }),
      locked: safe(function () { return l.locked; }),
      markers: safe(function () { return markers(l.property("ADBE Marker")); }),
      position: safe(function () { return track(tf(l, "ADBE Position")); }),
      rotation: safe(function () { return track(tf(l, "ADBE Rotate Z")); }),
      opacity: safe(function () { return track(tf(l, "ADBE Opacity")); }),
      effect: safe(function () { return l.property("ADBE Effect Parade").numProperties > 0 ? blur(l).value : null; }),
      style: safe(function () { var g = styleGroup(l); return { on: g.enabled, opacity: g.property("dropShadow/opacity").value }; }),
      text: safe(function () { return (l instanceof TextLayer) ? text(l) : null; }),
      shape: safe(function () { return (l instanceof ShapeLayer) ? shapeContents(l) : null; })
    };
  }
  function compState(c) {
    var o = { numLayers: c.numLayers, markers: safe(function () { return markers(c.markerProperty); }), layers: [] }, i;
    for (i = 1; i <= c.numLayers; i++) { o.layers.push(layerState(c.layer(i))); }
    return o;
  }
  function items() {
    var a = [], i, it;
    for (i = 1; i <= app.project.numItems; i++) { it = app.project.item(i); a.push(it.name + " | " + it.typeName); }
    return a;
  }
  function sentinels() {
    var n = 0, i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === SENTINEL) { n++; } }
    return n;
  }
  function project() {
    return {
      file: safe(function () { return app.project.file === null ? null : app.project.file.fsName.replace(/^.*\//, ""); }),
      dirty: safe(function () { return app.project.dirty; }),
      numItems: safe(function () { return app.project.numItems; }),
      sentinels: safe(sentinels)
    };
  }
  function byId(s) { var m = {}, i; for (i = 0; i < s.layers.length; i++) { m["id" + s.layers[i].id] = s.layers[i]; } return m; }
  // what differs between two compStates, layers matched by Layer.id
  function diff(a, b) {
    var out = [], ma = byId(a), mb = byId(b), k, f, la, lb, sa, sb;
    sa = PROBE.toJSON(a.markers); sb = PROBE.toJSON(b.markers);
    if (sa !== sb) { out.push({ at: "comp markers", was: cut(sa), now: cut(sb) }); }
    for (k in ma) {
      if (!ma.hasOwnProperty(k)) { continue; }
      la = ma[k];
      lb = mb.hasOwnProperty(k) ? mb[k] : null;
      if (lb === null) { out.push({ at: la.name, was: "a layer", now: null }); continue; }
      for (f in la) {
        if (!la.hasOwnProperty(f)) { continue; }
        sa = PROBE.toJSON(la[f]); sb = PROBE.toJSON(lb[f]);
        if (sa !== sb) { out.push({ at: la.name + " " + f, was: cut(sa), now: cut(sb) }); }
      }
    }
    for (k in mb) { if (mb.hasOwnProperty(k) && !ma.hasOwnProperty(k)) { out.push({ at: mb[k].name, was: null, now: "a layer" }); } }
    return out;
  }
  function names(list) { var a = [], i; for (i = 0; i < list.length; i++) { a.push(list[i].at); } return a; }

  // ---- the scene every case starts from, and the writes
  // p02's structure A, the one its presets address: Group 1 holding a Rect and a G-Fill
  function gradLayer(c, name) {
    var l = c.layers.addShape(), g;
    l.name = name;
    g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    g.name = "Group 1";
    g.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
    g.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - G-Fill");
    return l;
  }
  function scene() {
    var c = app.project.items.addComp("p59", 640, 360, 1, 4, 30), bg, sh, g1, tl, td, mv, locked;
    bg = c.layers.addSolid([1, 1, 1], "bg", 640, 360, 1);
    bg.property("ADBE Effect Parade").addProperty("ADBE Gaussian Blur 2").property("ADBE Gaussian Blur 2-0001").setValue(5);
    c.layers.addSolid([0.2, 0.6, 0.3], "timed", 100, 100, 1);
    c.layers.addNull().name = "nul";
    c.layers.addSolid([0.3, 0.3, 0.9], "styled", 120, 80, 1);
    gradLayer(c, "grad");
    locked = c.layers.addSolid([0.5, 0.5, 0.5], "locked", 60, 60, 1);
    sh = c.layers.addShape();
    sh.name = "shape";
    g1 = sh.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    g1.name = "Group 1";
    g1.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group").property("ADBE Vector Shape").setValue(shapeOf([[0, 0], [100, 0], [100, 100], [0, 100]]));
    g1.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
    tf(sh, "ADBE Position").setValuesAtTimes([0, 1, 2], [[100, 100], [320, 180], [540, 260]]);
    tf(sh, "ADBE Position").setTemporalEaseAtKey(2, [E(150, 40)], [E(150, 60)]);
    tf(sh, "ADBE Rotate Z").setValuesAtTimes([0, 2], [0, 90]);
    sh.property("ADBE Marker").setValueAtTime(0.5, new MarkerValue("p59 layer marker"));
    tl = c.layers.addText("before words");
    tl.name = "text";
    td = textProp(tl).value;
    td.fontSize = 30;
    td.fillColor = [0, 0, 0];
    textProp(tl).setValue(td);
    mv = new MarkerValue("aeb");
    mv.setParameters({ buildId: "B1", kind: "aeb" });
    mv.duration = 0.5;
    mv.protectedRegion = true;
    c.markerProperty.setValueAtTime(0, mv);
    locked.locked = true;
    return c;
  }
  function rewrite(p) {
    var k;
    for (k = p.numKeys; k >= 1; k--) { p.removeKey(k); }
    p.setValuesAtTimes([0, 0.5, 1.5], [[200, 120], [300, 150], [500, 200]]);
    p.setTemporalEaseAtKey(1, [E(0, 33)], [E(0, 50)]);
    p.setTemporalEaseAtKey(2, [E(120, 40)], [E(120, 45)]);
    p.setTemporalEaseAtKey(3, [E(0, 70)], [E(0, 33)]);
  }
  function setText(l) {
    var tp = textProp(l), td = tp.value;
    td.text = "after words";
    td.fontSize = 48;
    td.fillColor = [0.8, 0.1, 0.1];
    tp.setValue(td);
    td = tp.value;
    td['characterRange'](0, 2).fontSize = 20;
    tp.setValue(td);
  }
  // p02's case G2: g2_startend.ffx on a selected G-Fill sets start [-90,-50], end [90,50] and type 2
  function preset(c, l) {
    c.openInViewer();
    app.executeCommand(DESELECT);
    gfill(l).selected = true;
    l.applyPreset(new File(D + "/g2_startend.ffx"));
    app.executeCommand(DESELECT);
    return { start: gfill(l).property("ADBE Vector Grad Start Pt").value, end: gfill(l).property("ADBE Vector Grad End Pt").value, type: gfill(l).property("ADBE Vector Grad Type").value };
  }
  function setBuildId(c) {
    var m = c.markerProperty, k, v, p;
    for (k = 1; k <= m.numKeys; k++) {
      v = m.keyValue(k);
      if (v.comment !== "aeb") { continue; }
      p = v.getParameters();
      p.buildId = "B2";
      v.setParameters(p);
      m.setValueAtKey(k, v);
      return v.protectedRegion;
    }
    return "no aeb marker";
  }
  function firstOps(c, r) {
    r.sentinel = safe(function () { held.sentinel = app.project.items.addFolder(SENTINEL); });
    r.setStatic = safe(function () { tf(c.layer("shape"), "ADBE Opacity").setValue(40); });
  }
  function secondOps(c, r) {
    r.setKeys = safe(function () { rewrite(tf(c.layer("shape"), "ADBE Position")); });
    r.text = safe(function () { setText(c.layer("text")); });
    r.addShape = safe(function () { var l = c.layers.addShape(); l.name = "added shape"; l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Shape - Ellipse"); l.moveBefore(c.layer("text")); held.addedShape = l; return l.index; });
    r.buildId = safe(function () { return setBuildId(c); });
  }
  function allOps(c, r) {
    var sh = c.layer("shape"), bg = c.layer("bg"), timed = c.layer("timed"), nul = c.layer("nul"), styled = c.layer("styled");
    firstOps(c, r);
    r.setKeys = safe(function () { rewrite(tf(sh, "ADBE Position")); });
    r.clearKeys = safe(function () { var p = tf(sh, "ADBE Rotate Z"), k; for (k = p.numKeys; k >= 1; k--) { p.removeKey(k); } p.setValue(15); });
    r.path = safe(function () { group(sh, "Group 1").property("ADBE Vector Shape - Group").property("ADBE Vector Shape").setValue(shapeOf([[0, 0], [120, 40], [60, 120]])); });
    r.effect = safe(function () { blur(bg).setValue(25); });
    r.text = safe(function () { setText(c.layer("text")); });
    r.style = safe(function () { c.openInViewer(); app.executeCommand(DESELECT); styled.selected = true; app.executeCommand(DROP_SHADOW); return styleGroup(styled).enabled; });
    r.styleValue = safe(function () { styleGroup(styled).property("dropShadow/opacity").setValue(50); app.executeCommand(DESELECT); });
    r.preset = safe(function () { return preset(c, c.layer("grad")); });
    r.addGrad = safe(function () { var l = gradLayer(c, "added grad"); held.addedGrad = l; return preset(c, l); });
    r.parent = safe(function () { sh.setParentWithJump(nul); });
    r.timing = safe(function () { timed.startTime = 0.5; timed.outPoint = 3; });
    r.relabel = safe(function () { timed.label = 5; });
    r.disable = safe(function () { bg.enabled = false; });
    r.marker = safe(function () { sh.property("ADBE Marker").setValueAtTime(1, new MarkerValue("p59 note")); });
    r.compMarker = safe(function () { c.markerProperty.setValueAtTime(2, new MarkerValue("p59 comp note")); });
    r.buildId = safe(function () { return setBuildId(c); });
    r.addShape = safe(function () { var l = c.layers.addShape(); l.name = "added shape"; l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Shape - Ellipse"); l.moveBefore(c.layer("text")); held.addedShape = l; return l.index; });
    r.addText = safe(function () { var l = c.layers.addText("added words"); l.name = "added text"; l.moveAfter(c.layer("bg")); held.addedText = l; return l.index; });
  }
  // AEB.evidence.saveChannel's steps: a parent folder, chunk folders under it, an END folder, the evidence copy saved, the parent removed, the working
  // project saved back
  function channel() {
    var parent = app.project.items.addFolder("AEB:channel"), f, i;
    for (i = 0; i < 3; i++) { f = app.project.items.addFolder("AEB:run:00" + i + ":{p59}"); f.parentFolder = parent; }
    f = app.project.items.addFolder("AEB:run:END:3");
    f.parentFolder = parent;
    save(RUN);
    parent.remove();
    save(WORK);
  }
  // after each Undo: how many items, the sentinel, and how many of the update's writes are still there
  function undoes(c, before, n) {
    var a = [], i, left;
    for (i = 0; i < n; i++) {
      left = null;
      a.push({ ms: safe(undo), items: safe(function () { return app.project.numItems; }), sentinels: safe(sentinels), left: safe(function () { left = diff(before, compState(c)); return names(left); }) });
    }
    return a;
  }

  // ---- the cases
  function caseAll() {
    var r = {}, c, before, t0;
    fresh();
    c = scene();
    before = compState(c);
    // a gradient's stops are not readable by script: three saves let rifx.ts readGradients read them before the preset, after it and after the Undo
    r.save_grad_before = safe(function () { save(OUT + "/p59_grad_before.aep"); });
    r.project_before = project();
    t0 = PROBE.now();
    app.beginUndoGroup(GROUP);
    r.ops = {};
    allOps(c, r.ops);
    r.save_grad_applied = safe(function () { save(OUT + "/p59_grad_applied.aep"); });
    app.endUndoGroup();
    r.ops_ms = PROBE.now() - t0;
    r.changed = names(diff(before, compState(c)));
    r.project_after = project();
    r.undo_ms = safe(undo);
    r.left = diff(before, compState(c));
    r.project_undone = project();
    r.save_grad_undone = safe(function () { save(OUT + "/p59_grad_undone.aep"); });
    r.sentinel_held = safe(function () { return held.sentinel.name; });
    r.added_shape_held = safe(function () { return held.addedShape.name; });
    r.added_text_held = safe(function () { return held.addedText.name; });
    r.added_grad_held = safe(function () { return held.addedGrad.name; });
    r.comp_held = safe(function () { return c.name + " " + c.numLayers; });
    r.second_undo = undoes(c, before, 1);
    r.before = before;
    return r;
  }
  function caseSavedBefore() {
    var r = {}, c, before;
    fresh();
    c = scene();
    r.save_work = safe(function () { save(WORK); });
    r.save_copy = safe(function () { save(COPY); return project().file; });
    r.save_back = safe(function () { save(WORK); return project().file; });
    before = compState(c);
    r.project_before = project();
    app.beginUndoGroup(GROUP);
    r.ops = {};
    firstOps(c, r.ops);
    secondOps(c, r.ops);
    app.endUndoGroup();
    r.changed = names(diff(before, compState(c)));
    r.undo_ms = safe(undo);
    r.left = diff(before, compState(c));
    r.project_undone = project();
    r.sentinel_held = safe(function () { return held.sentinel.name; });
    return r;
  }
  function caseSaveInside() {
    var r = {}, c, before;
    fresh();
    c = scene();
    r.save_work = safe(function () { save(WORK); });
    before = compState(c);
    app.beginUndoGroup(GROUP);
    r.first = {};
    firstOps(c, r.first);
    r.save_copy = safe(function () { save(COPY); return project().file; });
    r.save_back = safe(function () { save(WORK); return project().file; });
    r.second = {};
    secondOps(c, r.second);
    app.endUndoGroup();
    r.changed = names(diff(before, compState(c)));
    r.undoes = undoes(c, before, 2);
    r.project_undone = project();
    return r;
  }
  function caseSaveAfter() {
    var r = {}, c, before;
    fresh();
    c = scene();
    r.save_work = safe(function () { save(WORK); });
    before = compState(c);
    app.beginUndoGroup(GROUP);
    r.ops = {};
    firstOps(c, r.ops);
    secondOps(c, r.ops);
    app.endUndoGroup();
    r.changed = names(diff(before, compState(c)));
    r.save = safe(function () { save(WORK); });
    r.project_saved = project();
    r.undoes = undoes(c, before, 1);
    r.project_undone = project();
    return r;
  }
  // the run.json channel after the update's group, outside any group; then in a group of its own; then inside the update's group
  function caseChannel(where) {
    var r = { where: where }, c, before;
    fresh();
    c = scene();
    r.save_work = safe(function () { save(WORK); });
    before = compState(c);
    app.beginUndoGroup(GROUP);
    r.ops = {};
    firstOps(c, r.ops);
    secondOps(c, r.ops);
    if (where === "inside") { r.channel = safe(channel); }
    app.endUndoGroup();
    if (where === "after") { r.channel = safe(channel); }
    if (where === "own group") {
      app.beginUndoGroup("aeb channel p59");
      r.channel = safe(channel);
      app.endUndoGroup();
    }
    r.changed = names(diff(before, compState(c)));
    r.project_after = project();
    r.undoes = undoes(c, before, where === "after" ? 12 : 2);
    r.items_end = items();
    return r;
  }
  // an op that throws inside the group, after the sentinel, a static and a key list: the run stops at its first error, ends the group and undoes
  function caseFailure() {
    var r = {}, c, before;
    fresh();
    c = scene();
    r.save_work = safe(function () { save(WORK); });
    before = compState(c);
    app.beginUndoGroup(GROUP);
    r.ops = {};
    firstOps(c, r.ops);
    r.ops.setKeys = safe(function () { rewrite(tf(c.layer("shape"), "ADBE Position")); });
    r.ops.locked = safe(function () { c.layer("locked").comment = "p59"; });
    r.end = safe(function () { app.endUndoGroup(); });
    r.changed = names(diff(before, compState(c)));
    r.undo_ms = safe(undo);
    r.left = diff(before, compState(c));
    r.project_undone = project();
    r.sentinel_held = safe(function () { return held.sentinel.name; });
    return r;
  }
  // a write outside any group, then an empty group, then Undo: does it take the write back; then the same with the sentinel alone in the group
  function caseEmpty() {
    var r = {}, c, before, renamed;
    fresh();
    c = scene();
    before = compState(c);
    r.outside = safe(function () { c.layer("timed").name = "renamed"; });
    app.beginUndoGroup(GROUP);
    app.endUndoGroup();
    r.empty_undo_ms = safe(undo);
    r.empty_left = names(diff(before, compState(c)));
    r.outside2 = safe(function () { c.layer(c.numLayers - 1).name = "renamed again"; });
    renamed = compState(c);
    app.beginUndoGroup(GROUP);
    r.sentinel = safe(function () { held.sentinel = app.project.items.addFolder(SENTINEL); });
    app.endUndoGroup();
    r.sentinel_undo_ms = safe(undo);
    r.sentinel_left = names(diff(renamed, compState(c)));
    r.sentinels = safe(sentinels);
    return r;
  }
  // a group opened and closed inside the update's group
  function caseNested() {
    var r = {}, c, before;
    fresh();
    c = scene();
    before = compState(c);
    app.beginUndoGroup(GROUP);
    r.outer = {};
    firstOps(c, r.outer);
    r.inner_begin = safe(function () { app.beginUndoGroup("aebridge inner"); });
    r.inner = safe(function () { var p = tf(c.layer("shape"), "ADBE Rotate Z"), k; for (k = p.numKeys; k >= 1; k--) { p.removeKey(k); } p.setValue(15); });
    r.inner_end = safe(function () { app.endUndoGroup(); });
    r.after_inner = safe(function () { setText(c.layer("text")); });
    app.endUndoGroup();
    r.changed = names(diff(before, compState(c)));
    r.undoes = undoes(c, before, 2);
    return r;
  }
  // an Undo on a project just saved, closed and opened, which holds no history of its own
  function caseReopen() {
    var r = {}, c, before, i;
    fresh();
    c = scene();
    r.save_work = safe(function () { save(WORK); });
    app.beginUndoGroup(GROUP);
    r.ops = {};
    firstOps(c, r.ops);
    app.endUndoGroup();
    r.save = safe(function () { save(WORK); });
    r.close_open = safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(WORK)); });
    c = null;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i) instanceof CompItem && app.project.item(i).name === "p59") { c = app.project.item(i); } }
    if (c === null) { r.comp = "no comp p59"; return r; }
    before = compState(c);
    r.project_before = project();
    r.undoes = undoes(c, before, 1);
    r.project_undone = project();
    return r;
  }

  PROBE.attempt("all", caseAll);
  PROBE.attempt("saved_before", caseSavedBefore);
  PROBE.attempt("save_inside", caseSaveInside);
  PROBE.attempt("save_after", caseSaveAfter);
  PROBE.attempt("channel_after", function () { return caseChannel("after"); });
  PROBE.attempt("channel_own_group", function () { return caseChannel("own group"); });
  PROBE.attempt("channel_inside", function () { return caseChannel("inside"); });
  PROBE.attempt("failure", caseFailure);
  PROBE.attempt("empty_group", caseEmpty);
  PROBE.attempt("nested", caseNested);
  PROBE.attempt("reopen", caseReopen);
  try { fresh(); } catch (e1) { PROBE.err("fresh_end", e1); }
  try { PROBE.end(); } catch (e2) { }
})();
