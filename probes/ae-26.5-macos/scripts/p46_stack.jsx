#include "evidence.jsx"
// p46_stack: what the update's structural ops stand on. moveAfter and moveBefore with a parent and a matte across the move; a LayerIndex param across a move; what a locked layer refuses,
// one attempt each; setParentWithJump against the parent setter; boxTextSize on an existing box text layer; a long marker param at 1 KB, 64 KB and 1 MB, read after a real reopen.
// Docs/dev-notes/phase3-contracts.md P3-14, P3-15 and P3-18 rest on it. Run with `aeb probe run p46_stack`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p46_stack");
  var ROUND = PROBE.outDir + "/p46_round.aep";
  function safe(fn) { try { var v = fn(); return v === undefined ? "ok" : v; } catch (e) { return "ERR " + e.toString(); } }
  function E(s, i) { return new KeyframeEase(s, i); }
  function tmName(t) { var n = ["NO_TRACK_MATTE", "ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED"], i; for (i = 0; i < n.length; i++) { try { if (TrackMatteType[n[i]] === t) { return n[i]; } } catch (e) {} } return "?" + t; }
  function shape(comp, name) {
    var l = comp.layers.addShape(), c;
    l.name = name;
    c = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group").property("ADBE Vectors Group");
    c.addProperty("ADBE Vector Shape - Rect");
    c.addProperty("ADBE Vector Graphic - Fill");
    return l;
  }
  function pos(l) { return l.property("ADBE Transform Group").property("ADBE Position"); }
  function stack(c) {
    var a = [], i, l;
    for (i = 1; i <= c.numLayers; i++) {
      l = c.layer(i);
      a.push({ i: i, name: l.name, id: l.id, parent: l.parent ? l.parent.name + "#" + l.parent.index : null, matte: l.trackMatteLayer ? l.trackMatteLayer.name + "#" + l.trackMatteLayer.index : null, hasTM: l.hasTrackMatte, isTM: l.isTrackMatte, type: tmName(l.trackMatteType), enabled: l.enabled });
    }
    return a;
  }
  function moves() {
    var c = app.project.items.addComp("moves", 400, 300, 1, 3, 30), names = ["E", "D_consumer", "C_matte", "B_child", "A_parent", "T"], i, l = {}, o = {};
    for (i = 0; i < names.length; i++) { l[names[i]] = shape(c, names[i]); }
    l.B_child.parent = l.A_parent;
    l.D_consumer.setTrackMatte(l.C_matte, TrackMatteType.ALPHA);
    o.s0 = stack(c);
    o.a_call = safe(function () { l.D_consumer.moveBefore(l.T); });
    o.a_consumer_above_all = stack(c);
    o.b_call = safe(function () { l.C_matte.moveAfter(l.E); });
    o.b_matte_to_bottom = stack(c);
    o.c_call = safe(function () { l.B_child.moveBefore(l.T); });
    o.c_child_above_parent = stack(c);
    o.d_call = safe(function () { l.A_parent.moveAfter(l.C_matte); });
    o.d_parent_to_bottom = stack(c);
    o.e_call = safe(function () { l.C_matte.moveToBeginning(); });
    o.e_matte_to_top = stack(c);
    o.f_call = safe(function () { l.D_consumer.moveToEnd(); });
    o.f_consumer_to_end = stack(c);
    // a matte moved past its consumer on the legacy adjacency: the type alone
    o.g_new_layer_call = safe(function () { shape(c, "ADDED_TOP"); });
    o.g_new_layer_on_top = stack(c);
    o.h_new_moved = safe(function () { c.layer("ADDED_TOP").moveAfter(l.D_consumer); });
    o.h_new_moved_to_bottom = stack(c);
    return o;
  }
  function layerIndex() {
    var c = app.project.items.addComp("set_matte", 400, 300, 1, 3, 30), o = {}, b = shape(c, "bottom"), s = shape(c, "source"), m = shape(c, "middle"), u = shape(c, "user"), t = shape(c, "top"), fx, p;
    fx = u.property("ADBE Effect Parade").addProperty("ADBE Set Matte3");
    p = fx.property("ADBE Set Matte3-0001");
    o.type = PROBE.pvtName(p.propertyValueType);
    o.default_value = p.value;
    p.setValue(s.index);
    function read() { return { value: p.value, source_index: s.index, user_index: u.index, stack: [c.layer(1).name, c.layer(2).name, c.layer(3).name, c.layer(4).name, c.layer(5).name].concat(c.numLayers > 5 ? [c.layer(6).name] : []) }; }
    o.s0 = read();
    o.a = safe(function () { s.moveBefore(t); return read(); });
    o.b = safe(function () { u.moveBefore(s); return read(); });
    o.c = safe(function () { s.moveToEnd(); return read(); });
    o.d_new_layer = safe(function () { shape(c, "added"); return read(); });
    o.e_rename = safe(function () { s.name = "renamed"; return read(); });
    // what a duplicate of the source and a duplicate of the user read
    o.f_dup_source = safe(function () { s.duplicate(); return read(); });
    o.g_dup_user = safe(function () { var d = u.duplicate(), q = d.property("ADBE Effect Parade").property(1).property("ADBE Set Matte3-0001"); return { dup_value: q.value, dup_index: d.index, read: read() }; });
    return o;
  }
  function locked() {
    var c = app.project.items.addComp("locked", 400, 300, 1, 3, 30), o = {}, bottom = shape(c, "bottom"), L = shape(c, "L"), n = shape(c, "neighbour"), parent = shape(c, "parent"), T = L.property("ADBE Transform Group"), rot = T.property("ADBE Rotate Z"), op = T.property("ADBE Opacity");
    rot.setValuesAtTimes([0, 1, 2], [0, 30, 90]);
    L.comment = "aeb:fig:46:1";
    L.locked = true;
    o.locked_reads = L.locked;
    function row(label, fn, read) { o[label] = { call: safe(fn), reads: safe(read) }; }
    row("setValue", function () { op.setValue(40); }, function () { return op.value; });
    row("setValueAtTime", function () { op.setValueAtTime(0.5, 40); }, function () { return op.numKeys; });
    row("setValuesAtTimes", function () { rot.setValuesAtTimes([0.5], [10]); }, function () { return rot.numKeys; });
    row("setValueAtKey", function () { rot.setValueAtKey(1, 5); }, function () { return rot.keyValue(1); });
    row("removeKey", function () { rot.removeKey(2); }, function () { return rot.numKeys; });
    row("addKey", function () { rot.addKey(1.5); }, function () { return rot.numKeys; });
    row("setTemporalEaseAtKey", function () { rot.setTemporalEaseAtKey(1, [E(0, 40)], [E(10, 40)]); }, function () { return rot.keyOutTemporalEase(1)[0].speed; });
    row("setInterpolationTypeAtKey", function () { rot.setInterpolationTypeAtKey(1, KeyframeInterpolationType.HOLD, KeyframeInterpolationType.HOLD); }, function () { return PROBE.interpName(rot.keyOutInterpolationType(1)); });
    row("expression", function () { op.expression = "value"; }, function () { return op.expression; });
    row("comment", function () { L.comment = "x"; }, function () { return L.comment; });
    row("name", function () { L.name = "renamed"; }, function () { return L.name; });
    row("enabled", function () { L.enabled = false; }, function () { return L.enabled; });
    row("label", function () { L.label = 5; }, function () { return L.label; });
    row("shy", function () { L.shy = true; }, function () { return L.shy; });
    row("startTime", function () { L.startTime = 0.5; }, function () { return L.startTime; });
    row("stretch", function () { L.stretch = 200; }, function () { return L.stretch; });
    row("inPoint", function () { L.inPoint = 0.2; }, function () { return L.inPoint; });
    row("parent", function () { L.parent = parent; }, function () { return L.parent ? L.parent.name : null; });
    row("setParentWithJump", function () { L.setParentWithJump(parent); }, function () { return L.parent ? L.parent.name : null; });
    row("marker", function () { L.property("ADBE Marker").setValueAtTime(0, new MarkerValue("aeb")); }, function () { return L.property("ADBE Marker").numKeys; });
    row("addProperty_effect", function () { L.property("ADBE Effect Parade").addProperty("ADBE Fill"); }, function () { return L.property("ADBE Effect Parade").numProperties; });
    row("addProperty_paint", function () { L.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke"); }, function () { return L.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").numProperties; });
    row("setTrackMatte", function () { L.setTrackMatte(n, TrackMatteType.ALPHA); }, function () { return L.hasTrackMatte; });
    row("moveAfter_of_it", function () { L.moveAfter(parent); }, function () { return L.index; });
    row("moveBefore_of_it", function () { L.moveBefore(bottom); }, function () { return L.index; });
    row("moveToBeginning_of_it", function () { L.moveToBeginning(); }, function () { return L.index; });
    row("moveAfter_of_neighbour_against_it", function () { n.moveAfter(L); }, function () { return [n.index, L.index]; });
    row("moveBefore_of_neighbour_against_it", function () { n.moveBefore(L); }, function () { return [n.index, L.index]; });
    row("child_parented_to_it", function () { n.parent = L; }, function () { return n.parent ? n.parent.name : null; });
    row("remove_never_run", function () { return "not attempted: remove is not an op"; }, function () { return c.numLayers; });
    o.locked_after = L.locked;
    o.stack = stack(c);
    o.values_after = { rotKeys: rot.numKeys, rotValues: [rot.keyValue(1), rot.keyValue(rot.numKeys)], opacity: op.value, comment: L.comment, name: L.name, enabled: L.enabled, startTime: L.startTime, stretch: L.stretch };
    L.locked = false;
    o.unlocked_write = safe(function () { L.comment = "aeb:fig:46:1\rafter"; return L.comment; });
    return o;
  }
  function parents() {
    var c = app.project.items.addComp("parents", 400, 300, 1, 3, 30), o = {}, comp = c;
    function rig(tag) {
      var p = shape(comp, "P_" + tag), a = shape(comp, "C_" + tag), T = p.property("ADBE Transform Group");
      pos(p).setValue([200, 100]);
      T.property("ADBE Rotate Z").setValue(30);
      T.property("ADBE Scale").setValue([50, 50]);
      pos(a).setValue([100, 150]);
      return { p: p, a: a };
    }
    function worldOf(l) {
      // an expression on a throwaway null gives the point AE draws: read and removed
      var n = comp.layers.addNull(), q = pos(n), v;
      q.expression = "thisComp.layer(\"" + l.name + "\").toComp([0,0,0])";
      v = q.value;
      n.remove();
      return v;
    }
    var S = rig("setter");
    o.setter_before = { value: pos(S.a).value, world: worldOf(S.a), scale: S.a.property("ADBE Transform Group").property("ADBE Scale").value, rot: S.a.property("ADBE Transform Group").property("ADBE Rotate Z").value };
    o.setter_call = safe(function () { S.a.parent = S.p; });
    o.setter_after = { value: pos(S.a).value, world: worldOf(S.a), scale: S.a.property("ADBE Transform Group").property("ADBE Scale").value, rot: S.a.property("ADBE Transform Group").property("ADBE Rotate Z").value, parent: S.a.parent ? S.a.parent.name : null };
    o.setter_null_call = safe(function () { S.a.parent = null; });
    o.setter_null = { value: pos(S.a).value, world: worldOf(S.a), scale: S.a.property("ADBE Transform Group").property("ADBE Scale").value, rot: S.a.property("ADBE Transform Group").property("ADBE Rotate Z").value };
    var J = rig("jump");
    o.jump_before = { value: pos(J.a).value, world: worldOf(J.a) };
    o.jump_call = safe(function () { J.a.setParentWithJump(J.p); });
    o.jump_after = { value: pos(J.a).value, world: worldOf(J.a), scale: J.a.property("ADBE Transform Group").property("ADBE Scale").value, rot: J.a.property("ADBE Transform Group").property("ADBE Rotate Z").value, parent: J.a.parent ? J.a.parent.name : null };
    o.jump_null_call = safe(function () { J.a.setParentWithJump(null); });
    o.jump_null = { value: pos(J.a).value, world: worldOf(J.a) };
    o.jump_noarg_call = safe(function () { J.a.setParentWithJump(); });
    // keyed child, moving parent, playhead off zero: the setter's compensation
    var K = rig("keyed"), Kp = pos(K.p), Ka = pos(K.a);
    Kp.setValuesAtTimes([0, 2], [[200, 100, 0], [300, 200, 0]]);
    K.p.property("ADBE Transform Group").property("ADBE Rotate Z").setValue(0);
    K.p.property("ADBE Transform Group").property("ADBE Scale").setValue([100, 100]);
    Ka.setValuesAtTimes([0, 1, 2], [[100, 150, 0], [110, 160, 0], [120, 170, 0]]);
    Ka.setTemporalEaseAtKey(1, [E(0, 33)], [E(30, 40)]);
    comp.time = 1;
    o.keyed_parent_at_cti = Kp.value;
    o.keyed_setter_call = safe(function () { K.a.parent = K.p; });
    o.keyed_after = { k: [Ka.keyValue(1), Ka.keyValue(2), Ka.keyValue(3)], speed: Ka.keyOutTemporalEase(1)[0].speed, influence: Ka.keyOutTemporalEase(1)[0].influence };
    comp.time = 0;
    return o;
  }
  function box() {
    var c = app.project.items.addComp("box", 800, 600, 1, 3, 30), o = {}, l = c.layers.addBoxText([200, 100], "The quick brown fox jumps over the lazy dog and keeps running along"), doc = l.property("ADBE Text Properties").property("ADBE Text Document");
    function read() {
      var d = doc.value;
      return { boxText: d.boxText, pointText: d.pointText, boxTextSize: safe(function () { return d.boxTextSize; }), boxTextPos: safe(function () { return d.boxTextPos; }), baselineLocs: safe(function () { return d.baselineLocs; }), lines: safe(function () { return d.composedLineCount; }), size: d.fontSize, text: String(d.text).length };
    }
    var d0 = doc.value;
    d0.fontSize = 30;
    doc.setValue(d0);
    o.s0 = read();
    o.a_no_setValue = safe(function () { var d = doc.value; d.boxTextSize = [400, 200]; return read(); });
    o.b_call = safe(function () { var d = doc.value; d.boxTextSize = [400, 200]; doc.setValue(d); });
    o.b_grown = read();
    o.c_call = safe(function () { var d = doc.value; d.boxTextSize = [120, 300]; doc.setValue(d); });
    o.c_narrow = read();
    o.d_pos_call = safe(function () { var d = doc.value; d.boxTextPos = [0, 0]; doc.setValue(d); });
    o.d_pos_written = read();
    o.position_value = pos(l).value;
    o.anchor_value = l.property("ADBE Transform Group").property("ADBE Anchor Point").value;
    o.e_keyed_call = safe(function () { var d = doc.value; doc.setValueAtTime(1, d); d.boxTextSize = [300, 100]; doc.setValueAtTime(2, d); return doc.numKeys; });
    o.e_keyed = safe(function () { return [doc.valueAtTime(1, false).boxTextSize, doc.valueAtTime(2, false).boxTextSize]; });
    var p = c.layers.addText("point text");
    var pd = p.property("ADBE Text Properties").property("ADBE Text Document");
    o.point_call = safe(function () { var d = pd.value; d.boxTextSize = [100, 50]; pd.setValue(d); });
    o.point_after = safe(function () { var d = pd.value; return { boxText: d.boxText, size: safe(function () { return d.boxTextSize; }) }; });
    return o;
  }
  // A string of n characters whose last characters say it is whole, with no array: the text doubles, then is cut.
  function text(n) {
    var s = "0123456789abcdef";
    while (s.length < n) { s = s + s; }
    return s.substring(0, n - 3) + "END";
  }
  function longParam() {
    var c = app.project.items.addComp("long_param", 200, 100, 1, 2, 30), l = shape(c, "holder"), mk = l.property("ADBE Marker"), o = {}, SIZES = [1024, 65536, 1048576], i;
    for (i = 0; i < SIZES.length; i++) {
      (function (n, t) {
        var s = text(n), t0 = PROBE.now(), r = {};
        r.call = safe(function () { var m = new MarkerValue("aeb conflict: /a/" + n); m.setParameters({ other: s }); mk.setValueAtTime(t, m); });
        r.write_ms = PROBE.now() - t0;
        t0 = PROBE.now();
        var v = mk.keyValue(mk.nearestKeyIndex(t)), g = safe(function () { return v.getParameters().other; });
        r.read_ms = PROBE.now() - t0;
        r.length = typeof g === "string" ? g.length : String(g);
        r.same = g === s;
        o["param_" + n] = r;
      })(SIZES[i], (i + 1) * 0.1);
    }
    o.quotes_call = safe(function () { var m = new MarkerValue("q"); m.setParameters({ a: "with \"quotes\" and \\ and \rreturn and \nnewline", b: "\u00e9\u65e5\ud83d\ude00" }); mk.setValueAtTime(0.5, m); });
    o.comment_64k_call = safe(function () { var m = new MarkerValue(text(65536)); c.markerProperty.setValueAtTime(0, m); return c.markerProperty.keyValue(1).comment.length; });
    o.comment_1m_call = safe(function () { var m = new MarkerValue(text(1048576)); c.markerProperty.setValueAtTime(0.2, m); return c.markerProperty.keyValue(2).comment.length; });
    o.layer_comment_64k = safe(function () { l.comment = text(65536); return l.comment.length; });
    o.layer_comment_1m = safe(function () { l.comment = text(1048576); return l.comment.length; });
    o.dirty = app.project.dirty;
    return o;
  }
  function reread() {
    var i, c = null, o = {}, mk, k, v, g;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "long_param") { c = app.project.item(i); } }
    if (!c) { return "no long_param"; }
    mk = c.layer("holder").property("ADBE Marker");
    o.numKeys = mk.numKeys;
    for (k = 1; k <= mk.numKeys; k++) {
      v = mk.keyValue(k);
      g = safe(function () { return v.getParameters(); });
      o["key" + k] = { t: mk.keyTime(k), comment: String(v.comment).substring(0, 24), other_length: g && g.other ? g.other.length : null, other_end: g && g.other ? g.other.substring(g.other.length - 3) : null, a: g ? g.a : null, b: g ? g.b : null };
    }
    o.comp_marker_lengths = [c.markerProperty.keyValue(1).comment.length, c.markerProperty.numKeys > 1 ? c.markerProperty.keyValue(2).comment.length : null];
    o.layer_comment = c.layer("holder").comment.length;
    return o;
  }
  try {
    PROBE.attempt("moves", moves);
    PROBE.attempt("layer_index", layerIndex);
    PROBE.attempt("locked", locked);
    PROBE.attempt("parents", parents);
    PROBE.attempt("box", box);
    PROBE.attempt("long_param", longParam);
    var t0 = PROBE.now();
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return new File(ROUND).length; }));
    PROBE.add("save_ms", PROBE.now() - t0);
    t0 = PROBE.now();
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open_ms", PROBE.now() - t0);
    PROBE.attempt("reopened", reread);
    // the box and the matte stack after the reopen
    PROBE.attempt("reopened_moves", function () { var i; for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "moves") { return stack(app.project.item(i)); } } return null; });
    PROBE.attempt("reopened_setmatte", function () {
      var i, c = null;
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "set_matte") { c = app.project.item(i); } }
      return { value: c.layer("user").property("ADBE Effect Parade").property(1).property("ADBE Set Matte3-0001").value, renamed_index: c.layer("renamed").index };
    });
    // the long comments and params go out of the project before the channel save, so the evidence file stays small: the reads are already in the record
    PROBE.attempt("cleanup", function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.newProject(); });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
