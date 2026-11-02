#include "evidence.jsx"
// p42_keys: what an update does to keys it edits one at a time. Neighbours around removeKey and addKey on Position, Rotation, Opacity, Scale and a Bezier path, with eased,
// auto-Bezier and LINEAR neighbours; what a property holds after its last key goes; a keyed Rotation under an expression, cleared and rewritten; one-sided LINEAR written back.
// Docs/dev-notes/phase3-contracts.md P3-10 and P3-12 rest on it. Run with `aeb probe run p42_keys`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p42_keys");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function E(s, i) { return new KeyframeEase(s, i); }
  var BEZ = KeyframeInterpolationType.BEZIER, LIN = KeyframeInterpolationType.LINEAR;
  var comp = app.project.items.addComp("p42", 400, 300, 1, 4, 30);
  function shapeOf(a, b) {
    var s = new Shape();
    s.vertices = [[0, 0], [a, 0], [a, b], [0, b]];
    s.inTangents = [[0, 0], [0, 0], [0, 0], [0, 0]];
    s.outTangents = [[0, 0], [0, 0], [0, 0], [0, 0]];
    s.closed = true;
    return s;
  }
  function shapeLayer(name) {
    var l = comp.layers.addShape(), c;
    l.name = name;
    c = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group").property("ADBE Vectors Group");
    c.addProperty("ADBE Vector Shape - Group").property("ADBE Vector Shape").setValue(shapeOf(100, 60));
    c.addProperty("ADBE Vector Graphic - Fill");
    return l;
  }
  var TR = "ADBE Transform Group";
  var PROPS = {
    Position: { get: function (l) { return l.property(TR).property("ADBE Position"); }, v: [[50, 50, 0], [200, 120, 0], [300, 60, 0]], spatial: true, arity: 1, s: 150 },
    Rotation: { get: function (l) { return l.property(TR).property("ADBE Rotate Z"); }, v: [0, 30, 90], arity: 1, s: 45 },
    Opacity: { get: function (l) { return l.property(TR).property("ADBE Opacity"); }, v: [0, 100, 20], arity: 1, s: 80 },
    Scale: { get: function (l) { return l.property(TR).property("ADBE Scale"); }, v: [[100, 100, 100], [150, 120, 100], [80, 90, 100]], arity: 3, s: 40 },
    Path: { get: function (l) { return l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(1).property("ADBE Vector Shape"); }, v: [shapeOf(100, 60), shapeOf(140, 90), shapeOf(60, 30)], arity: 1, s: 1 }
  };
  function plain(v) {
    if (v && v.vertices) { return { verts: v.vertices, closed: v.closed }; }
    return v;
  }
  function row(p, k, spatial) {
    var o = {
      t: p.keyTime(k), v: plain(p.keyValue(k)),
      inT: PROBE.interpName(p.keyInInterpolationType(k)), outT: PROBE.interpName(p.keyOutInterpolationType(k)),
      inE: PROBE.ease(p.keyInTemporalEase(k)), outE: PROBE.ease(p.keyOutTemporalEase(k)),
      tAuto: p.keyTemporalAutoBezier(k), tCont: p.keyTemporalContinuous(k)
    };
    if (spatial) {
      o.sAuto = p.keySpatialAutoBezier(k);
      o.sCont = p.keySpatialContinuous(k);
      o.inTan = p.keyInSpatialTangent(k);
      o.outTan = p.keyOutSpatialTangent(k);
      o.roving = p.keyRoving(k);
    }
    return o;
  }
  function rows(p, spatial) {
    var a = [], k;
    for (k = 1; k <= p.numKeys; k++) { a.push(row(p, k, spatial)); }
    return a;
  }
  function samples(p, ts) {
    var a = [], i;
    for (i = 0; i < ts.length; i++) { a.push(plain(p.valueAtTime(ts[i], false))); }
    return a;
  }
  function vals(n, s, inf) { var a = [], i; for (i = 0; i < n; i++) { a.push(E(s, inf)); } return a; }
  var TIMES = [0, 1, 2], SAMPLE = [0.25, 0.5, 0.75, 1.25, 1.5, 1.75];
  // style: eased writes known speeds on all three keys, auto sets temporal auto-Bezier on all three, linear leaves what setValuesAtTimes made
  function style(p, c, st) {
    var k;
    if (st === "eased") {
      p.setTemporalEaseAtKey(1, vals(c.arity, 0, 33), vals(c.arity, c.s, 40));
      p.setTemporalEaseAtKey(2, vals(c.arity, c.s * 0.5, 50), vals(c.arity, c.s * 1.5, 25));
      p.setTemporalEaseAtKey(3, vals(c.arity, c.s * 0.75, 60), vals(c.arity, 0, 33));
    } else if (st === "auto") {
      for (k = 1; k <= 3; k++) { p.setTemporalAutoBezierAtKey(k, true); }
    }
  }
  function neighbours(name, c, st) {
    var l = shapeLayer(name + "_" + st), p = c.get(l), r = {}, oldIn, oldOut, oldV, oldTan, k;
    p.setValuesAtTimes(TIMES, c.v);
    style(p, c, st);
    r.s0_start = rows(p, c.spatial);
    r.s0_samples = samples(p, SAMPLE);
    oldV = p.keyValue(2);
    oldIn = p.keyInTemporalEase(2);
    oldOut = p.keyOutTemporalEase(2);
    if (c.spatial) { oldTan = [p.keyInSpatialTangent(2), p.keyOutSpatialTangent(2)]; }
    p.removeKey(2);
    r.s1_after_remove = rows(p, c.spatial);
    r.s1_samples = samples(p, SAMPLE);
    k = p.addKey(1.25);
    r.s2_addKey_index = k;
    r.s2_after_add = rows(p, c.spatial);
    p.setValueAtKey(k, oldV);
    r.s3_after_value = rows(p, c.spatial);
    if (st === "auto") { p.setTemporalAutoBezierAtKey(k, true); } else if (st === "eased") { p.setTemporalEaseAtKey(k, oldIn, oldOut); }
    if (c.spatial) { p.setSpatialTangentsAtKey(k, oldTan[0], oldTan[1]); }
    r.s4_restored = rows(p, c.spatial);
    r.s4_samples = samples(p, SAMPLE);
    return r;
  }
  function clearTo(name, c, cti, order) {
    var l = shapeLayer(name), p = c.get(l), r = { cti: cti, order: order };
    p.setValuesAtTimes([0.5, 1.5, 2.5], c.v);
    comp.time = cti;
    r.time_read = comp.time;
    r.before_at_cti = plain(p.value);
    while (p.numKeys > 0) { p.removeKey(order === "last_first" ? p.numKeys : 1); }
    r.numKeys = p.numKeys;
    r.isTimeVarying = p.isTimeVarying;
    r.value_at_cti = plain(p.value);
    r.valueAtTime_0 = plain(p.valueAtTime(0, false));
    r.valueAtTime_1 = plain(p.valueAtTime(1, false));
    r.valueAtTime_2 = plain(p.valueAtTime(2, false));
    comp.time = 0;
    r.value_at_0 = plain(p.value);
    comp.time = 1;
    r.value_at_1 = plain(p.value);
    comp.time = 0;
    return r;
  }
  function expr(name, disabled) {
    var l = shapeLayer(name), p = l.property(TR).property("ADBE Rotate Z"), r = {}, ts = [0, 0.5, 0.75, 1, 1.25, 1.5, 2], i;
    function read() {
      var o = { expression: p.expression, expressionEnabled: p.expressionEnabled, expressionError: p.expressionError, numKeys: p.numKeys, canSetExpression: p.canSetExpression, pre: [], post: [] };
      for (i = 0; i < ts.length; i++) { o.pre.push(p.valueAtTime(ts[i], true)); o.post.push(p.valueAtTime(ts[i], false)); }
      return o;
    }
    p.setValuesAtTimes([0, 2], [0, 90]);
    p.expression = "value + 10";
    if (disabled) { p.expressionEnabled = false; }
    r.r0_keyed_under_expression = read();
    while (p.numKeys > 0) { p.removeKey(p.numKeys); }
    r.r1_cleared = read();
    p.setValuesAtTimes([0.5, 1.5], [10, 50]);
    r.r2_rewritten = read();
    p.setTemporalEaseAtKey(1, [E(0, 33)], [E(120, 40)]);
    p.setTemporalEaseAtKey(2, [E(20, 70)], [E(0, 33)]);
    r.r3_eased = read();
    r.keys = rows(p, false);
    return r;
  }
  function oneSided(name, c) {
    var o = {}, ts = [0.25, 0.5, 0.75, 1.25, 1.5, 1.75], layerOf = function (s) { var l = shapeLayer(name + s), p = c.get(l); p.setValuesAtTimes(TIMES, c.v); return p; }, p;
    function read(q) { return { keys: rows(q, c.spatial), played: samples(q, ts) }; }
    // eases on every key, then the one call on key 2
    function eased(q) {
      q.setTemporalEaseAtKey(1, vals(c.arity, 0, 33), vals(c.arity, c.s, 40));
      q.setTemporalEaseAtKey(2, vals(c.arity, c.s * 0.5, 50), vals(c.arity, c.s * 1.5, 25));
      q.setTemporalEaseAtKey(3, vals(c.arity, c.s * 0.75, 60), vals(c.arity, 0, 33));
    }
    p = layerOf("_control"); eased(p); o.control = read(p);
    p = layerOf("_LB"); eased(p); p.setInterpolationTypeAtKey(2, LIN, BEZ); o.in_linear_out_bezier = read(p);
    p = layerOf("_BL"); eased(p); p.setInterpolationTypeAtKey(2, BEZ, LIN); o.in_bezier_out_linear = read(p);
    // back to BEZIER on both: does the ease come back
    p = layerOf("_LBB"); eased(p); p.setInterpolationTypeAtKey(2, LIN, BEZ); p.setInterpolationTypeAtKey(2, BEZ, BEZ); o.back_to_bezier = read(p);
    // the call first on LINEAR keys, then an ease: does the ease undo the one side
    p = layerOf("_first"); p.setInterpolationTypeAtKey(2, LIN, BEZ); o.on_linear_key = read(p);
    p.setTemporalEaseAtKey(2, vals(c.arity, c.s * 0.5, 50), vals(c.arity, c.s * 1.5, 25)); o.then_ease = read(p);
    // the neighbour's side: key 1 out LINEAR against key 2 in BEZIER
    p = layerOf("_nb"); eased(p); p.setInterpolationTypeAtKey(1, BEZ, LIN); o.key1_out_linear = read(p);
    // the same curve read back: reassert what reads, the update's way
    p = layerOf("_re"); eased(p); p.setInterpolationTypeAtKey(2, LIN, BEZ);
    var inE = p.keyInTemporalEase(2), outE = p.keyOutTemporalEase(2);
    p.setTemporalEaseAtKey(2, inE, outE);
    o.reasserted_through_ease = read(p);
    p.setInterpolationTypeAtKey(2, LIN, BEZ);
    o.reasserted_then_type = read(p);
    return o;
  }
  try {
    var name, st, ST = ["eased", "auto", "linear"], cti, j;
    comp.openInViewer();
    for (name in PROPS) {
      if (!PROPS.hasOwnProperty(name)) { continue; }
      for (j = 0; j < ST.length; j++) {
        (function (n, c, s) { PROBE.attempt("nb_" + n + "_" + s, function () { return neighbours(n, c, s); }); })(name, PROPS[name], ST[j]);
      }
    }
    // The other ways a key goes into a track of eased keys: do they split the curve and move the neighbours as addKey does, and does a write on an existing time keep its eases.
    function intoTrack(n, c, how) {
      var l = shapeLayer("add_" + n + "_" + how), p = c.get(l), r = {};
      p.setValuesAtTimes(TIMES, c.v);
      style(p, c, "eased");
      if (how === "valueAtTime") { p.setValueAtTime(1.25, c.v[1]); }
      if (how === "valuesAtTimes") { p.setValuesAtTimes([1.25], [c.v[1]]); }
      if (how === "valueAtKeyTime") { p.setValueAtTime(1, c.v[0]); }
      if (how === "valuesAtKeyTime") { p.setValuesAtTimes([1], [c.v[0]]); }
      if (how === "valuesAtAllKeyTimes") { p.setValuesAtTimes(TIMES, [c.v[1], c.v[2], c.v[0]]); }
      r.keys = rows(p, c.spatial);
      r.played = samples(p, SAMPLE);
      return r;
    }
    var HOW = ["valueAtTime", "valuesAtTimes", "valueAtKeyTime", "valuesAtKeyTime", "valuesAtAllKeyTimes"], h;
    for (h = 0; h < HOW.length; h++) {
      (function (w) {
        PROBE.attempt("into_Rotation_" + w, function () { return intoTrack("R", PROPS.Rotation, w); });
        PROBE.attempt("into_Position_" + w, function () { return intoTrack("P", PROPS.Position, w); });
      })(HOW[h]);
    }
    var CTI = [0, 1, 3], ORD = ["last_first", "first_last"], i, o;
    for (i = 0; i < CTI.length; i++) {
      for (o = 0; o < ORD.length; o++) {
        (function (t, ord) {
          PROBE.attempt("clear_Rotation_" + t + "_" + ord, function () { return clearTo("cR" + t + ord, PROPS.Rotation, t, ord); });
          PROBE.attempt("clear_Position_" + t + "_" + ord, function () { return clearTo("cP" + t + ord, PROPS.Position, t, ord); });
        })(CTI[i], ORD[o]);
      }
    }
    PROBE.attempt("clear_Path_1_last_first", function () { return clearTo("cS", PROPS.Path, 1, "last_first"); });
    PROBE.attempt("expr_enabled", function () { return expr("e1", false); });
    PROBE.attempt("expr_disabled", function () { return expr("e2", true); });
    PROBE.attempt("one_Rotation", function () { return oneSided("oR", PROPS.Rotation); });
    PROBE.attempt("one_Position", function () { return oneSided("oP", PROPS.Position); });
    PROBE.attempt("one_Opacity", function () { return oneSided("oO", PROPS.Opacity); });
    PROBE.attempt("one_Scale", function () { return oneSided("oS", PROPS.Scale); });
    PROBE.attempt("one_Path", function () { return oneSided("oB", PROPS.Path); });
    comp.time = 0;
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
