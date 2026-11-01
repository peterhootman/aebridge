#include "evidence.jsx"
// p34_spatial_calls: what the per-key spatial calls of AEB.writeKeys cost on a long track, and what a new key reads without them. 2,000 LINEAR
// keys on Position, the shape of a baked spring, each call in a loop of its own on a fresh layer, three rounds. Run with
// `aeb probe run p34_spatial_calls`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p34_spatial_calls");
  try {
    var comp = app.project.items.addComp("c", 800, 800, 1, 2100 / 30, 30), N = 2000, i, r, t0;
    var zero = [0, 0, 0];
    function fresh() {
      var l = comp.layers.addNull();
      var p = l.property("ADBE Transform Group").property("ADBE Position"), ts = [], vs = [];
      for (i = 0; i < N; i++) { ts.push(i / 30); vs.push([100 + i * 0.1, 200 + Math.sin(i / 30) * 50, 0]); }
      t0 = PROBE.now();
      p.setValuesAtTimes(ts, vs);
      return { p: p, ms: PROBE.now() - t0 };
    }
    var rounds = [];
    for (r = 0; r < 3; r++) {
      var o = {}, f, k;
      f = fresh();
      o.setValuesAtTimes = f.ms;
      var def = { spatialContinuous: 0, spatialAutoBezier: 0, roving: 0, tanNonZero: 0, inLinear: 0 };
      t0 = PROBE.now();
      for (k = 1; k <= N; k++) {
        if (f.p.keySpatialContinuous(k)) def.spatialContinuous++;
        if (f.p.keySpatialAutoBezier(k)) def.spatialAutoBezier++;
        if (f.p.keyRoving(k)) def.roving++;
        var a = f.p.keyInSpatialTangent(k), b = f.p.keyOutSpatialTangent(k);
        if (a[0] !== 0 || a[1] !== 0 || a[2] !== 0 || b[0] !== 0 || b[1] !== 0 || b[2] !== 0) def.tanNonZero++;
      }
      o.readDefaults = PROBE.now() - t0;
      o.defaults = def;
      t0 = PROBE.now();
      for (k = 1; k <= N; k++) f.p.setSpatialTangentsAtKey(k, zero, zero);
      o.tangents = PROBE.now() - t0;
      f = fresh();
      t0 = PROBE.now();
      for (k = 1; k <= N; k++) f.p.setSpatialContinuousAtKey(k, false);
      o.continuous = PROBE.now() - t0;
      f = fresh();
      t0 = PROBE.now();
      for (k = 1; k <= N; k++) f.p.setSpatialAutoBezierAtKey(k, false);
      o.autoBezier = PROBE.now() - t0;
      f = fresh();
      t0 = PROBE.now();
      for (k = 1; k <= N; k++) { f.p.setSpatialTangentsAtKey(k, zero, zero); f.p.setSpatialContinuousAtKey(k, false); f.p.setSpatialAutoBezierAtKey(k, false); }
      o.allThree = PROBE.now() - t0;
      t0 = PROBE.now();
      for (k = 1; k <= N; k++) { f.p.keyTime(k); f.p.keyValue(k); }
      o.readTimeValue = PROBE.now() - t0;
      rounds.push(o);
    }
    PROBE.add("rounds", rounds);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
