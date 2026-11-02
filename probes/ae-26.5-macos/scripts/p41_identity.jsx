#include "evidence.jsx"
// p41_identity: what precompose(indices, name, true) and (.., false), layer.duplicate(), copyToComp and comp.duplicate() do to a layer's identity: comment, the
// aeb marker, Layer.id, keys, parent both ways, a matte across the line, the new comp's size and rate, activeItem; each read again after a real save, close and open.
// Docs/dev-notes/phase3-contracts.md P3-7 rests on it. Run with `aeb probe run p41_identity`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p41_identity");
  var ROUND = PROBE.outDir + "/p41_round.aep";
  var W = 640, H = 360, DUR = 7.5, FPS = 24;
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function tmName(t) { var n = ["NO_TRACK_MATTE", "ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED"]; for (var i = 0; i < n.length; i++) { try { if (TrackMatteType[n[i]] === t) return n[i]; } catch (e) {} } return "?" + t; }
  function active() { return safe(function () { return app.project.activeItem ? app.project.activeItem.name : null; }); }
  function ref(l) { return l ? l.name + "#" + l.index + " id " + safe(function () { return l.id; }) : null; }
  function shapeLayer(comp, name) {
    var l = comp.layers.addShape(), g, c;
    l.name = name;
    g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    c = g.property("ADBE Vectors Group");
    c.addProperty("ADBE Vector Shape - Rect").property("ADBE Vector Rect Size").setValue([100, 60]);
    c.addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color").setValue([0.2, 0.4, 0.8, 1]);
    return l;
  }
  function aebMarker(prop, t, nodeId) {
    var mv = new MarkerValue("aeb");
    mv.setParameters({ nodeId: nodeId, fileKey: "CJPPf3LE3pSL703NxzaEV0", url: "https://www.figma.com/design/CJPPf3LE3pSL703NxzaEV0?node-id=" + nodeId });
    mv.protectedRegion = true;
    prop.setValueAtTime(t, mv);
  }
  function identity(l, n) {
    var pos = l.property("ADBE Transform Group").property("ADBE Position"), k;
    l.comment = "aeb:fig:1:" + n + "\rnote";
    aebMarker(l.property("ADBE Marker"), 0, "1:" + n);
    pos.setValuesAtTimes([0.5, 1.5, 2.5], [[100 + 10 * n, 100, 0], [300, 140, 0], [320 + n, 200, 0]]);
    pos.setTemporalEaseAtKey(1, [new KeyframeEase(0, 33)], [new KeyframeEase(120, 40)]);
    k = pos.numKeys;
    return k;
  }
  // The stack, top to bottom, with what stays out of the selection between what goes in: 1 OUT_top, 2 S1_keyed, 3 S2_stretched, 4 OUT_parent, 5 S3_parentOut,
  // 6 S4_parentIn, 7 S5_matteSrc, 8 OUT_consumer, 9 OUT_bg. The selection is 2, 3, 5, 6, 7.
  function build(name, keepViewer) {
    var comp = app.project.items.addComp(name, W, H, 1, DUR, FPS), names = ["OUT_bg", "OUT_consumer", "S5_matteSrc", "S4_parentIn", "S3_parentOut", "OUT_parent", "S2_stretched", "S1_keyed", "OUT_top"], i, l = {};
    comp.comment = "aeb:fig:1:" + name + "\rnote";
    aebMarker(comp.markerProperty, 0, "1:" + name);
    for (i = 0; i < names.length; i++) { l[names[i]] = shapeLayer(comp, names[i]); }
    identity(l.S1_keyed, 1);
    identity(l.S2_stretched, 2);
    identity(l.S3_parentOut, 3);
    identity(l.S4_parentIn, 4);
    identity(l.S5_matteSrc, 5);
    identity(l.OUT_parent, 10);
    identity(l.OUT_consumer, 11);
    l.S2_stretched.stretch = 200;
    l.S2_stretched.startTime = 0.5;
    l.S3_parentOut.parent = l.OUT_parent;
    l.S4_parentIn.parent = l.S1_keyed;
    l.OUT_consumer.setTrackMatte(l.S5_matteSrc, TrackMatteType.ALPHA);
    if (!keepViewer) { comp.openInViewer(); }
    return { comp: comp, l: l };
  }
  function keysOf(p) {
    var a = [], k;
    for (k = 1; k <= p.numKeys; k++) {
      a.push({ t: p.keyTime(k), v: p.keyValue(k), inT: PROBE.interpName(p.keyInInterpolationType(k)), outT: PROBE.interpName(p.keyOutInterpolationType(k)), inE: PROBE.ease(p.keyInTemporalEase(k)), outE: PROBE.ease(p.keyOutTemporalEase(k)) });
    }
    return a;
  }
  function markersOf(m) {
    var a = [], k, v;
    for (k = 1; k <= m.numKeys; k++) {
      v = m.keyValue(k);
      a.push({ t: m.keyTime(k), comment: v.comment, duration: v.duration, label: v.label, protectedRegion: safe(function () { return v.protectedRegion; }), params: safe(function () { return v.getParameters(); }) });
    }
    return a;
  }
  function layerRow(l) {
    var pos = l.property("ADBE Transform Group").property("ADBE Position");
    return {
      index: l.index, name: l.name, id: safe(function () { return l.id; }), comment: l.comment,
      markers: safe(function () { return markersOf(l.property("ADBE Marker")); }),
      posKeys: safe(function () { return keysOf(pos); }),
      posValue: pos.value,
      inPoint: l.inPoint, outPoint: l.outPoint, startTime: l.startTime, stretch: l.stretch,
      parent: safe(function () { return ref(l.parent); }),
      hasTrackMatte: safe(function () { return l.hasTrackMatte; }), isTrackMatte: safe(function () { return l.isTrackMatte; }),
      trackMatteType: safe(function () { return tmName(l.trackMatteType); }), trackMatteLayer: safe(function () { return ref(l.trackMatteLayer); }),
      enabled: l.enabled, source: safe(function () { return l.source ? l.source.name + " id " + l.source.id : null; })
    };
  }
  function compRow(c) {
    var o = { name: c.name, id: c.id, comment: c.comment, width: c.width, height: c.height, pixelAspect: c.pixelAspect, duration: c.duration, frameRate: c.frameRate, displayStartTime: c.displayStartTime, workAreaStart: c.workAreaStart, workAreaDuration: c.workAreaDuration, numLayers: c.numLayers, compMarkers: safe(function () { return markersOf(c.markerProperty); }), layers: [] }, i;
    for (i = 1; i <= c.numLayers; i++) { o.layers.push(safe(function () { return layerRow(c.layer(i)); })); }
    return o;
  }
  function findComp(name) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === name && app.project.item(i) instanceof CompItem) { return app.project.item(i); } }
    return null;
  }
  function byName(comp, name) {
    var i;
    for (i = 1; i <= comp.numLayers; i++) { if (comp.layer(i).name === name) { return comp.layer(i); } }
    return null;
  }
  try {
    // 1. The whole selection, attributes moved.
    var A = build("true_main");
    PROBE.add("true_before", compRow(A.comp));
    PROBE.add("true_active_before", active());
    var pre = PROBE.attempt("true_call", function () { return A.comp.layers.precompose([2, 3, 5, 6, 7], "true_new", true).name; });
    var pc = findComp("true_new");
    PROBE.add("true_active_after", active());
    PROBE.add("true_old", compRow(A.comp));
    if (pc) { PROBE.add("true_new", compRow(pc)); }

    // 2. The same with another comp in the viewer: what activeItem and the new comp do when the comp is not in front.
    var B = build("true_notviewer");
    var other = app.project.items.addComp("elsewhere", 100, 100, 1, 1, 24);
    other.openInViewer();
    PROBE.add("notviewer_active_before", active());
    PROBE.attempt("notviewer_call", function () { return B.comp.layers.precompose([2, 3], "notviewer_new", true).name; });
    PROBE.add("notviewer_active_after", active());
    if (findComp("notviewer_new")) { PROBE.add("notviewer_new", compRow(findComp("notviewer_new"))); }

    // 3. One layer of each kind, attributes moved, for the new comp's size and duration when one layer goes.
    var C = build("true_single");
    PROBE.attempt("single_true_call", function () { return C.comp.layers.precompose([3], "single_new", true).name; });
    PROBE.add("single_true_old", compRow(C.comp));
    if (findComp("single_new")) { PROBE.add("single_true_new", compRow(findComp("single_new"))); }

    // 4. moveAllAttributes false, one layer of each kind, each in a fresh comp, with a solid and a text layer beside the shapes.
    var KINDS = [["keyed", 2], ["stretched", 3], ["parentOut", 5], ["parentIn", 6], ["matteSrc", 7]], i;
    for (i = 0; i < KINDS.length; i++) {
      (function (kind, idx) {
        var S = build("false_" + kind);
        var before = layerRow(S.comp.layer(idx));
        PROBE.attempt("false_call_" + kind, function () { return S.comp.layers.precompose([idx], "false_new_" + kind, false).name; });
        PROBE.add("false_old_" + kind, { before: before, comp: compRow(S.comp) });
        if (findComp("false_new_" + kind)) { PROBE.add("false_new_" + kind, compRow(findComp("false_new_" + kind))); }
        PROBE.add("false_active_" + kind, active());
      })(KINDS[i][0], KINDS[i][1]);
    }
    var SOLID = app.project.items.addComp("false_solid", W, H, 1, DUR, FPS), sl = SOLID.layers.addSolid([1, 0, 0], "solid", 200, 100, 1), tl = SOLID.layers.addText("text");
    SOLID.openInViewer();
    identity(sl, 20);
    identity(tl, 21);
    sl.stretch = 200;
    sl.startTime = 0.5;
    PROBE.add("false_solid_before", layerRow(sl));
    PROBE.attempt("false_call_solid", function () { return SOLID.layers.precompose([sl.index], "false_new_solid", false).name; });
    PROBE.attempt("false_call_text", function () { return SOLID.layers.precompose([byName(SOLID, "text").index], "false_new_text", false).name; });
    PROBE.add("false_old_solid_text", compRow(SOLID));
    if (findComp("false_new_solid")) { PROBE.add("false_new_solid", compRow(findComp("false_new_solid"))); }
    if (findComp("false_new_text")) { PROBE.add("false_new_text", compRow(findComp("false_new_text"))); }

    // 5. The consumer inside and the matte outside, the other way across the line.
    var D = build("cross_consumer_in");
    PROBE.attempt("cross_call", function () { return D.comp.layers.precompose([8], "cross_new", true).name; });
    PROBE.add("cross_old", compRow(D.comp));
    if (findComp("cross_new")) { PROBE.add("cross_new", compRow(findComp("cross_new"))); }

    // 5b. The parent left outside, with the playhead off zero: what time the jump is worked out at.
    var T = build("time_main");
    T.comp.time = 1.5;
    PROBE.add("time_comp_time_before", T.comp.time);
    PROBE.attempt("time_call", function () { return T.comp.layers.precompose([5], "time_new", true).name; });
    PROBE.add("time_comp_time_after", T.comp.time);
    if (findComp("time_new")) { PROBE.add("time_new", compRow(findComp("time_new"))); }
    T.comp.time = 0;

    // 6. duplicate, copyToComp, comp.duplicate.
    var E = build("dup_main");
    var dup = {};
    dup.S1 = PROBE.attempt("dup_S1_call", function () { return ref(E.l.S1_keyed.duplicate()); });
    dup.S2 = PROBE.attempt("dup_S2_call", function () { return ref(byName(E.comp, "S2_stretched").duplicate()); });
    dup.S3 = PROBE.attempt("dup_S3_call", function () { return ref(byName(E.comp, "S3_parentOut").duplicate()); });
    dup.S4 = PROBE.attempt("dup_S4_call", function () { return ref(byName(E.comp, "S4_parentIn").duplicate()); });
    dup.S5 = PROBE.attempt("dup_S5_call", function () { return ref(byName(E.comp, "S5_matteSrc").duplicate()); });
    dup.C = PROBE.attempt("dup_consumer_call", function () { return ref(byName(E.comp, "OUT_consumer").duplicate()); });
    PROBE.add("dup_active", active());
    PROBE.add("dup_after", compRow(E.comp));
    var F = build("copy_main");
    var into = app.project.items.addComp("copy_into", W, H, 1, DUR, FPS);
    into.comment = "aeb:fig:1:copy_into";
    PROBE.attempt("copy_S1_call", function () { var r = F.l.S1_keyed.copyToComp(into); return r === undefined ? "returned undefined" : String(r); });
    PROBE.attempt("copy_S2_call", function () { byName(F.comp, "S2_stretched").copyToComp(into); });
    PROBE.attempt("copy_S3_call", function () { byName(F.comp, "S3_parentOut").copyToComp(into); });
    PROBE.attempt("copy_S5_call", function () { byName(F.comp, "S5_matteSrc").copyToComp(into); });
    PROBE.attempt("copy_consumer_call", function () { byName(F.comp, "OUT_consumer").copyToComp(into); });
    PROBE.add("copy_active", active());
    PROBE.add("copy_source_after", compRow(F.comp));
    PROBE.add("copy_into_after", compRow(into));
    var G = build("compdup_main");
    var g2 = PROBE.attempt("compdup_call", function () { var c = G.comp.duplicate(); return c.name; });
    PROBE.add("compdup_active", active());
    PROBE.add("compdup_source", compRow(G.comp));
    if (findComp(g2)) { PROBE.add("compdup_copy", compRow(findComp(g2))); }

    // 7. Everything again, after a real save, close and open.
    PROBE.add("item_count_before_close", app.project.numItems);
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return app.project.file ? app.project.file.name : null; }));
    PROBE.add("dirty_after_save", app.project.dirty);
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return app.project.file ? app.project.file.name : null; }));
    PROBE.add("item_count_after_open", app.project.numItems);
    PROBE.add("active_after_open", active());
    PROBE.add("dirty_after_open", app.project.dirty);
    var r = {}, n;
    for (n = 1; n <= app.project.numItems; n++) {
      if (app.project.item(n) instanceof CompItem) { r[app.project.item(n).name] = compRow(app.project.item(n)); }
    }
    PROBE.add("reopened", r);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
