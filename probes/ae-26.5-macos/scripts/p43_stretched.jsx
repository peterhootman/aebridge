#include "evidence.jsx"
// p43_stretched: keys written on a layer already shifted and stretched, which no build has ever done: every build wrote keys before the stretch (L-38, L-40). Is the time written
// comp time, and in what unit does AE hold a speed written then. Read by what AE plays: valueAtTime at every frame of the segment, beside a twin written before the stretch with the
// same numbers and a third with the number L-40's unit gives it. Docs/dev-notes/phase3-contracts.md P3-12 rests on it. Run with `aeb probe run p43_stretched`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p43_stretched");
  var FPS = 30, T1 = 1, T2 = 2, V1 = 10, V2 = 100, S_OUT = 156.2, I_OUT = 40, S_IN = 45, I_IN = 70;
  var comp = app.project.items.addComp("p43", 400, 300, 1, 6, FPS);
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
  function rot(l) { return l.property("ADBE Transform Group").property("ADBE Rotate Z"); }
  function keys(p) {
    var a = [], k;
    for (k = 1; k <= p.numKeys; k++) {
      a.push({ k: k, t: p.keyTime(k), dtT1: p.keyTime(k) - T1, dtT2: p.keyTime(k) - T2, v: p.keyValue(k), inT: PROBE.interpName(p.keyInInterpolationType(k)), outT: PROBE.interpName(p.keyOutInterpolationType(k)), inE: PROBE.ease(p.keyInTemporalEase(k)), outE: PROBE.ease(p.keyOutTemporalEase(k)) });
    }
    return a;
  }
  function played(p, t1, t2) {
    var a = [], f, n = 30;
    for (f = 0; f <= n; f++) { a.push(p.valueAtTime(t1 + (t2 - t1) * f / n, false)); }
    return a;
  }
  function timing(l) { return { startTime: l.startTime, stretch: l.stretch, inPoint: l.inPoint, outPoint: l.outPoint }; }
  // After the stretch: written on the layer as it stands, keys named in comp time.
  function after(name, S, T0, swap, factor) {
    var l = shapeLayer(name), p = rot(l), r = {}, i1, i2;
    l.stretch = S;
    l.startTime = T0;
    r.timing = timing(l);
    p.setValuesAtTimes([T1, T2], [V1, V2]);
    r.linear = keys(p);
    i1 = Math.abs(p.keyTime(1) - T1) < Math.abs(p.keyTime(p.numKeys) - T1) ? 1 : p.numKeys;
    i2 = i1 === 1 ? p.numKeys : 1;
    r.index_of_T1 = i1;
    if (swap) {
      p.setTemporalEaseAtKey(i1, [E(S_OUT * factor, I_OUT)], [E(0, 33)]);
      p.setTemporalEaseAtKey(i2, [E(0, 33)], [E(S_IN * factor, I_IN)]);
    } else {
      p.setTemporalEaseAtKey(i1, [E(0, 33)], [E(S_OUT * factor, I_OUT)]);
      p.setTemporalEaseAtKey(i2, [E(S_IN * factor, I_IN)], [E(0, 33)]);
    }
    r.eased = keys(p);
    r.played = played(p, T1, T2);
    return r;
  }
  // Before the stretch: the build's way, at layer time, then setTiming. factor scales the speed the way L-40 converts it.
  function before(name, S, T0, factor) {
    var l = shapeLayer(name), p = rot(l), r = {}, L1 = (T1 - T0) * 100 / S, L2 = (T2 - T0) * 100 / S;
    if (S > 0) {
      p.setValuesAtTimes([L1, L2], [V1, V2]);
      p.setTemporalEaseAtKey(1, [E(0, 33)], [E(S_OUT * factor, I_OUT)]);
      p.setTemporalEaseAtKey(2, [E(S_IN * factor, I_IN)], [E(0, 33)]);
    } else {
      // layer time runs against comp time: the layer's first key is the comp's last
      p.setValuesAtTimes([L2, L1], [V2, V1]);
      p.setTemporalEaseAtKey(1, [E(0, 33)], [E(-S_IN * factor, I_IN)]);
      p.setTemporalEaseAtKey(2, [E(-S_OUT * factor, I_OUT)], [E(0, 33)]);
    }
    r.layerTimes = [L1, L2];
    r.written = keys(p);
    l.stretch = S;
    l.startTime = T0;
    r.timing = timing(l);
    r.stretched = keys(p);
    r.played = played(p, T1, T2);
    return r;
  }
  // Other families, written after: does the unit hold on spatial, ThreeD, COLOR and SHAPE.
  function family(name, S, T0, get, a, b, arity, s1, s2, before_) {
    var l = shapeLayer(name), p, E1, E2, r = {}, i;
    function arr(sp, inf) { var o = []; for (i = 0; i < arity; i++) { o.push(E(sp, inf)); } return o; }
    p = get(l);
    if (before_) {
      p.setValuesAtTimes([(T1 - T0) * 100 / S, (T2 - T0) * 100 / S], [a, b]);
      p.setTemporalEaseAtKey(1, arr(0, 33), arr(s1, I_OUT));
      p.setTemporalEaseAtKey(2, arr(s2, I_IN), arr(0, 33));
      l.stretch = S;
      l.startTime = T0;
    } else {
      l.stretch = S;
      l.startTime = T0;
      p.setValuesAtTimes([T1, T2], [a, b]);
      r.linearOut = PROBE.ease(p.keyOutTemporalEase(1));
      p.setTemporalEaseAtKey(1, arr(0, 33), arr(s1, I_OUT));
      p.setTemporalEaseAtKey(2, arr(s2, I_IN), arr(0, 33));
    }
    r.keyTimes = [p.keyTime(1), p.keyTime(2)];
    r.storedOut = PROBE.ease(p.keyOutTemporalEase(1));
    r.storedIn = PROBE.ease(p.keyInTemporalEase(2));
    r.played = [];
    for (i = 0; i <= 8; i++) {
      var v = p.valueAtTime(T1 + (T2 - T1) * i / 8, false);
      r.played.push(v && v.vertices ? v.vertices[1] : v);
    }
    return r;
  }
  function pathShape(a) {
    var s = new Shape();
    s.vertices = [[0, 0], [a, 0], [a, a], [0, a]];
    s.closed = true;
    return s;
  }
  var GET = {
    position: function (l) { return l.property("ADBE Transform Group").property("ADBE Position"); },
    scale: function (l) { return l.property("ADBE Transform Group").property("ADBE Scale"); },
    opacity: function (l) { return l.property("ADBE Transform Group").property("ADBE Opacity"); },
    fill: function (l) { return l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color"); },
    path: function (l) {
      var c = l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group");
      if (c.property("ADBE Vector Shape - Group") === null) { c.addProperty("ADBE Vector Shape - Group"); }
      return l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property("ADBE Vector Shape - Group").property("ADBE Vector Shape");
    }
  };
  try {
    var CASES = [[100, 0.4, "control"], [200, 0.4, "s200"], [50, 0.4, "s50"], [133, 0.4, "s133"], [-100, 0.4, "neg100_t04"], [-100, 3.4, "neg100"], [-200, 3.4, "neg200"], [-50, 3.4, "neg50"]], i;
    PROBE.add("constants", { T1: T1, T2: T2, V1: V1, V2: V2, S_OUT: S_OUT, I_OUT: I_OUT, S_IN: S_IN, I_IN: I_IN, FPS: FPS });
    for (i = 0; i < CASES.length; i++) {
      (function (S, T0, tag) {
        PROBE.attempt(tag + "_after", function () { return after(tag + "_a", S, T0, false, 1); });
        PROBE.attempt(tag + "_after_L40", function () { return after(tag + "_al", S, T0, S < 0, S / 100); });
        if (S < 0) { PROBE.attempt(tag + "_after_swapped", function () { return after(tag + "_as", S, T0, true, 1); }); }
        PROBE.attempt(tag + "_before_same", function () { return before(tag + "_b", S, T0, 1); });
        PROBE.attempt(tag + "_before_L40", function () { return before(tag + "_c", S, T0, Math.abs(S) / 100); });
      })(CASES[i][0], CASES[i][1], CASES[i][2]);
    }
    // Keys at every frame on a stretch that lands off the tick: what comes back
    PROBE.attempt("grid_s133", function () {
      var l = shapeLayer("grid133"), p = rot(l), ts = [], vs = [], f, worst = 0, out = [], d;
      l.stretch = 133;
      l.startTime = 0.4;
      for (f = 15; f <= 45; f++) { ts.push(f / FPS); vs.push(f); }
      p.setValuesAtTimes(ts, vs);
      for (f = 1; f <= p.numKeys; f++) { d = p.keyTime(f) - ts[f - 1]; out.push(d); if (Math.abs(d) > worst) { worst = Math.abs(d); } }
      return { numKeys: p.numKeys, written: ts.length, worstAbs: worst, diffs: out };
    });
    PROBE.attempt("grid_s50", function () {
      var l = shapeLayer("grid50"), p = rot(l), ts = [], vs = [], f, worst = 0, out = [], d;
      l.stretch = 50;
      l.startTime = 0.4;
      for (f = 15; f <= 45; f++) { ts.push(f / FPS); vs.push(f); }
      p.setValuesAtTimes(ts, vs);
      for (f = 1; f <= p.numKeys; f++) { d = p.keyTime(f) - ts[f - 1]; out.push(d); if (Math.abs(d) > worst) { worst = Math.abs(d); } }
      return { numKeys: p.numKeys, written: ts.length, worstAbs: worst, diffs: out };
    });
    // addKey, setValueAtTime and a marker on a stretched, shifted layer: the same clock?
    PROBE.attempt("other_writers_s200", function () {
      var l = shapeLayer("w200"), p = rot(l), mk = l.property("ADBE Marker"), r = {};
      l.stretch = 200;
      l.startTime = 0.4;
      r.addKey_index = p.addKey(1);
      r.addKey_time = p.keyTime(1);
      p.setValueAtTime(1.5, 20);
      r.valueAtTime_time = p.keyTime(2);
      mk.setValueAtTime(1, new MarkerValue("m"));
      r.marker_time = mk.keyTime(1);
      return r;
    });
    // The families at 200 and 50, written after, written before with the same number, written before with L-40's number.
    var F = [
      ["position", [100, 100, 0], [190, 160, 0], 1, S_OUT, S_IN],
      ["scale", [100, 100, 100], [150, 120, 100], 3, 80, 30],
      ["opacity", 10, 90, 1, 120, 40],
      ["fill", [0.1, 0.2, 0.3, 1], [0.9, 0.4, 0.5, 1], 1, 200, 60],
      ["path", pathShape(100), pathShape(160), 1, 1.5, 0.5]
    ], j, s;
    for (j = 0; j < F.length; j++) {
      for (s = 0; s < 3; s++) {
        (function (c, S, tag) {
          var T0 = 0.4;
          PROBE.attempt("fam_" + c[0] + "_" + tag + "_after", function () { return family("fa" + c[0] + tag, S, T0, GET[c[0]], c[1], c[2], c[3], c[4], c[5], false); });
          PROBE.attempt("fam_" + c[0] + "_" + tag + "_before_same", function () { return family("fb" + c[0] + tag, S, T0, GET[c[0]], c[1], c[2], c[3], c[4], c[5], true); });
          PROBE.attempt("fam_" + c[0] + "_" + tag + "_before_L40", function () { return family("fc" + c[0] + tag, S, T0, GET[c[0]], c[1], c[2], c[3], c[4] * S / 100, c[5] * S / 100, true); });
        })(F[j], [100, 200, 50][s], ["s100", "s200", "s50"][s]);
      }
    }
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
