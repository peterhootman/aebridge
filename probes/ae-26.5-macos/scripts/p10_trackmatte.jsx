#include "evidence.jsx"
(function () {
  PROBE.begin("p10_trackmatte");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function tmName(t) { var n = ["NO_TRACK_MATTE", "ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED"]; for (var i = 0; i < n.length; i++) { try { if (TrackMatteType[n[i]] === t) return n[i]; } catch (e) {} } return "?" + t; }
  function info(l) { return { name: l.name, index: l.index, enabled: l.enabled, hasTrackMatte: safe(function () { return l.hasTrackMatte; }), isTrackMatte: safe(function () { return l.isTrackMatte; }), trackMatteType: safe(function () { return tmName(l.trackMatteType); }), trackMatteLayer: safe(function () { return l.trackMatteLayer ? l.trackMatteLayer.name + "#" + l.trackMatteLayer.index : null; }) }; }
  function build(name, matteColor) {
    var c = app.project.items.addComp(name, 400, 200, 1, 1, 30);
    c.layers.addSolid([1, 1, 1], "bg", 400, 200, 1);
    var C = c.layers.addSolid([0, 0.8, 0], "C", 400, 200, 1);
    var Y = c.layers.addSolid([1, 1, 0], "Y_dummy", 10, 10, 1); Y.property("ADBE Transform Group").property("ADBE Position").setValue([390, 190]);
    var B = c.layers.addSolid([0, 0, 1], "B", 100, 200, 1); B.property("ADBE Transform Group").property("ADBE Position").setValue([100, 100]);
    var X = c.layers.addSolid([1, 0, 1], "X_dummy", 10, 10, 1); X.property("ADBE Transform Group").property("ADBE Position").setValue([390, 10]);
    var A = c.layers.addSolid(matteColor, "A_matte", 200, 100, 1); A.property("ADBE Transform Group").property("ADBE Position").setValue([150, 100]);
    return { comp: c, A: A, B: B, C: C };
  }
  try {
    var types = [["ALPHA", TrackMatteType.ALPHA, [1, 0, 0]], ["LUMA", TrackMatteType.LUMA, [0.5, 0.5, 0.5]], ["ALPHA_INVERTED", TrackMatteType.ALPHA_INVERTED, [1, 0, 0]], ["LUMA_INVERTED", TrackMatteType.LUMA_INVERTED, [0.5, 0.5, 0.5]]];
    for (var i = 0; i < types.length; i++) {
      var S = build("tm_" + types[i][0], types[i][2]);
      var R = { order_top_to_bottom: [] };
      for (var k = 1; k <= S.comp.numLayers; k++) R.order_top_to_bottom.push(S.comp.layer(k).name);
      R.before = { A: info(S.A), B: info(S.B), C: info(S.C) };
      R.setB = safe(function () { S.B.setTrackMatte(S.A, types[i][1]); return "ok"; });
      R.setC = safe(function () { S.C.setTrackMatte(S.A, types[i][1]); return "ok"; });
      R.after = { A: info(S.A), B: info(S.B), C: info(S.C) };
      PROBE.add("case_" + types[i][0], R);
      PROBE.savePng(S.comp, 0, "p10_" + types[i][0] + ".png");
    }
    // legacy adjacent API for comparison and removal
    var S2 = build("tm_legacy", [1, 0, 0]);
    var L = {};
    L.legacy_set_nonAdjacent = safe(function () { S2.C.trackMatteType = TrackMatteType.ALPHA; return info(S2.C); });
    L.remove = safe(function () { S2.C.removeTrackMatte(); return info(S2.C); });
    L.setNull = safe(function () { S2.B.setTrackMatte(S2.A, TrackMatteType.ALPHA); S2.B.setTrackMatte(null, TrackMatteType.NO_TRACK_MATTE); return info(S2.B); });
    L.matteBelow = safe(function () { S2.C.setTrackMatte(S2.B, TrackMatteType.ALPHA); return info(S2.C); });
    L.self = safe(function () { S2.B.setTrackMatte(S2.B, TrackMatteType.ALPHA); return info(S2.B); });
    PROBE.add("legacy_and_edge", L);
    PROBE.add("samplePoints", { B_via_A: [100, 100], C_via_A: [200, 100], outsideA: [300, 100], outsideA_top: [100, 20] });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
