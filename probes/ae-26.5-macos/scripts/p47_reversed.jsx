#include "evidence.jsx"
// p47_reversed: what real AE stores and plays on a reversed Position and a reversed Fill Color, the two families P3-25's signed unit is wrong on (P3-33). Each is written before the
// stretch and after it, with the speed in the unit in question, and held to a twin at stretch 100 at the quarter points. A reversal of keys that stand is read too, as a human's is.
// Rotation is the control, which p43 read. Run with `aeb probe run p47_reversed`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p47_reversed");
  var FPS = 30, T1 = 1, T2 = 2, T0 = 3.4, S_OUT = 156.2, I_OUT = 40, S_IN = 45, I_IN = 70, N = 8;
  var comp = app.project.items.addComp("p47", 800, 600, 1, 6, FPS);
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function E(s, i) { return new KeyframeEase(s, i); }
  function shapeLayer(name) {
    var l = comp.layers.addShape(), c;
    l.name = name;
    c = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group").property("ADBE Vectors Group");
    c.addProperty("ADBE Vector Shape - Rect");
    c.addProperty("ADBE Vector Graphic - Fill");
    return l;
  }
  var FAM = {
    rotation: { a: 10, b: 100, get: function (l) { return l.property("ADBE Transform Group").property("ADBE Rotate Z"); } },
    position: { a: [100, 100, 0], b: [300, 200, 0], tan: true, get: function (l) { return l.property("ADBE Transform Group").property("ADBE Position"); } },
    fill: { a: [1, 0, 0, 1], b: [0, 0, 1, 1], get: function (l) { return l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color"); } }
  };
  var TAN_OUT = [60, 0, 0], TAN_IN = [0, -40, 0], ZERO = [0, 0, 0];
  function keys(p, fam) {
    var a = [], k, r;
    for (k = 1; k <= p.numKeys; k++) {
      r = { k: k, t: p.keyTime(k), v: p.keyValue(k), inT: PROBE.interpName(p.keyInInterpolationType(k)), outT: PROBE.interpName(p.keyOutInterpolationType(k)), inE: PROBE.ease(p.keyInTemporalEase(k)), outE: PROBE.ease(p.keyOutTemporalEase(k)) };
      if (fam.tan) { r.inTan = p.keyInSpatialTangent(k); r.outTan = p.keyOutSpatialTangent(k); }
      a.push(r);
    }
    return a;
  }
  function played(p) {
    var a = [], i;
    for (i = 0; i <= N; i++) { a.push(p.valueAtTime(T1 + (T2 - T1) * i / N, false)); }
    return a;
  }
  // the keys with the comp's first at index i1: on a reversed layer a layer side is the other comp side, so what the comp holds as out goes in as in
  function ease(p, fam, i1, i2, swapped, f) {
    if (swapped) {
      p.setTemporalEaseAtKey(i1, [E(S_OUT * f, I_OUT)], [E(0, 33)]);
      p.setTemporalEaseAtKey(i2, [E(0, 33)], [E(S_IN * f, I_IN)]);
      if (fam.tan) { p.setSpatialTangentsAtKey(i1, TAN_OUT, ZERO); p.setSpatialTangentsAtKey(i2, ZERO, TAN_IN); }
    } else {
      p.setTemporalEaseAtKey(i1, [E(0, 33)], [E(S_OUT * f, I_OUT)]);
      p.setTemporalEaseAtKey(i2, [E(S_IN * f, I_IN)], [E(0, 33)]);
      if (fam.tan) { p.setSpatialTangentsAtKey(i1, ZERO, TAN_OUT); p.setSpatialTangentsAtKey(i2, TAN_IN, ZERO); }
    }
  }
  function twin(name, fam) {
    var l = shapeLayer(name), p = fam.get(l);
    p.setValuesAtTimes([T1, T2], [fam.a, fam.b]);
    ease(p, fam, 1, 2, false, 1);
    return { keys: keys(p, fam), played: played(p) };
  }
  // after the stretch: the layer as it stands, keys in comp time, whatever index they land on
  function after(name, fam, S, f) {
    var l = shapeLayer(name), p = fam.get(l), i1, i2;
    l.stretch = S;
    l.startTime = T0;
    p.setValuesAtTimes([T1, T2], [fam.a, fam.b]);
    i1 = Math.abs(p.keyTime(1) - T1) < Math.abs(p.keyTime(p.numKeys) - T1) ? 1 : p.numKeys;
    i2 = i1 === 1 ? p.numKeys : 1;
    ease(p, fam, i1, i2, S < 0, f);
    return { stretch: l.stretch, startTime: l.startTime, index_of_T1: i1, keys: keys(p, fam), played: played(p) };
  }
  // before it: the build's way, at layer time, the comp's last key first
  function before(name, fam, S, f) {
    var l = shapeLayer(name), p = fam.get(l), L1 = (T1 - T0) * 100 / S, L2 = (T2 - T0) * 100 / S;
    if (S > 0) {
      p.setValuesAtTimes([L1, L2], [fam.a, fam.b]);
      ease(p, fam, 1, 2, false, f);
    } else {
      p.setValuesAtTimes([L2, L1], [fam.b, fam.a]);
      ease(p, fam, 2, 1, true, f);
    }
    l.stretch = S;
    l.startTime = T0;
    return { layerTimes: [L1, L2], keys: keys(p, fam), played: played(p) };
  }
  // keys that stand, reversed: what a human's Time-Reverse leaves, read by order, stored speed and what it plays mirrored
  function reversal(name, fam, S) {
    var l = shapeLayer(name), p = fam.get(l), o = {}, i, end = T1 + T2, out = [];
    p.setValuesAtTimes([T1, T2], [fam.a, fam.b]);
    ease(p, fam, 1, 2, false, 1);
    o.before = keys(p, fam);
    l.stretch = S;
    l.startTime = end;
    o.stretch = l.stretch;
    o.startTime = l.startTime;
    o.keys = keys(p, fam);
    for (i = 0; i <= N; i++) { out.push(p.valueAtTime(end - (T1 + (T2 - T1) * i / N) * (S / -100), false)); }
    o.mirrored = out;
    return o;
  }
  // one key, reversed: where it lands, and its sides
  function oneKey(name, fam, S) {
    var l = shapeLayer(name), p = fam.get(l), o = {};
    p.setValueAtTime(T1, fam.a);
    o.before = keys(p, fam);
    l.stretch = S;
    l.startTime = T1 + T2;
    o.keys = keys(p, fam);
    return o;
  }
  try {
    var S_LIST = [-100, -200, -50], name, s, S, fam;
    PROBE.add("constants", { T1: T1, T2: T2, T0: T0, S_OUT: S_OUT, I_OUT: I_OUT, S_IN: S_IN, I_IN: I_IN, N: N, FPS: FPS, TAN_OUT: TAN_OUT, TAN_IN: TAN_IN });
    for (name in FAM) {
      fam = FAM[name];
      PROBE.attempt(name + "_twin", (function (n, f) { return function () { return twin(n + "_twin", f); }; })(name, fam));
      for (s = 0; s < S_LIST.length; s++) {
        S = S_LIST[s];
        (function (n, f, st) {
          var mag = Math.abs(st) / 100, tag = n + "_" + Math.abs(st);
          PROBE.attempt(tag + "_after_magnitude", function () { return after(tag + "_am", f, st, mag); });
          PROBE.attempt(tag + "_after_signed", function () { return after(tag + "_as", f, st, st / 100); });
          PROBE.attempt(tag + "_after_inverse", function () { return after(tag + "_ai", f, st, 100 / Math.abs(st)); });
          PROBE.attempt(tag + "_before_magnitude", function () { return before(tag + "_bm", f, st, mag); });
          PROBE.attempt(tag + "_before_signed", function () { return before(tag + "_bs", f, st, st / 100); });
          PROBE.attempt(tag + "_reversal", function () { return reversal(tag + "_r", f, st); });
          PROBE.attempt(tag + "_one_key", function () { return oneKey(tag + "_o", f, st); });
        })(name, fam, S);
      }
    }
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
