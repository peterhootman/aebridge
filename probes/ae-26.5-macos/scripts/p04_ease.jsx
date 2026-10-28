#include "evidence.jsx"
(function () {
  PROBE.begin("p04_ease");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function r3(v) { return Math.round(v * 1000) / 1000; }
  function easeArr(a) { if (typeof a === "string") return a; var o = []; for (var i = 0; i < a.length; i++) o.push([r3(a[i].speed), r3(a[i].influence)]); return o; }
  function keyInfo(p, k) {
    return {
      t: safe(function () { return r3(p.keyTime(k)); }),
      inT: safe(function () { return PROBE.interpName(p.keyInInterpolationType(k)); }),
      outT: safe(function () { return PROBE.interpName(p.keyOutInterpolationType(k)); }),
      inE: safe(function () { return easeArr(p.keyInTemporalEase(k)); }),
      outE: safe(function () { return easeArr(p.keyOutTemporalEase(k)); }),
      tAuto: safe(function () { return p.keyTemporalAutoBezier(k); }),
      tCont: safe(function () { return p.keyTemporalContinuous(k); }),
      sAuto: safe(function () { return p.keySpatialAutoBezier(k); }),
      sCont: safe(function () { return p.keySpatialContinuous(k); }),
      inTan: safe(function () { return p.keyInSpatialTangent(k); }),
      outTan: safe(function () { return p.keyOutSpatialTangent(k); }),
      roving: safe(function () { return p.keyRoving(k); })
    };
  }
  function E(s, i) { return new KeyframeEase(s, i); }
  var BEZ = KeyframeInterpolationType.BEZIER, LIN = KeyframeInterpolationType.LINEAR, HOLD = KeyframeInterpolationType.HOLD;
  try {
    var comp = app.project.items.addComp("p04", 400, 300, 1, 10, 30);
    var sl = comp.layers.addShape(); sl.name = "shape";
    var grp = sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    grp.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
    var fill = grp.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
    var T = sl.property("ADBE Transform Group");
    // ---- 1. Opacity OneD
    var op = T.property("ADBE Opacity");
    op.setValuesAtTimes([0, 1, 3], [0, 100, 50]);
    var R = {};
    R.pvt = PROBE.pvtName(op.propertyValueType);
    R.linear_default = [keyInfo(op, 1), keyInfo(op, 2), keyInfo(op, 3)];
    // setTemporalEase on a LINEAR key: does it switch to BEZIER?
    op.setTemporalEaseAtKey(2, [E(0, 33)], [E(0, 33)]);
    R.after_setEase_on_linear_key2 = keyInfo(op, 2);
    // then force LINEAR again: is the ease discarded?
    op.setInterpolationTypeAtKey(2, LIN, LIN);
    R.after_setLinear_again_key2 = keyInfo(op, 2);
    // bezier + ease, influence limits
    op.setInterpolationTypeAtKey(1, BEZ, BEZ); op.setInterpolationTypeAtKey(2, BEZ, BEZ);
    op.setTemporalEaseAtKey(1, [E(0, 75)], [E(0, 75)]);
    op.setTemporalEaseAtKey(2, [E(0, 75)], [E(0, 75)]);
    R.easyEase75 = [keyInfo(op, 1), keyInfo(op, 2)];
    R.influence_0 = safe(function () { op.setTemporalEaseAtKey(2, [E(0, 0)], [E(0, 0)]); return easeArr(op.keyInTemporalEase(2)); });
    R.influence_0_01 = safe(function () { op.setTemporalEaseAtKey(2, [E(0, 0.01)], [E(0, 0.01)]); return easeArr(op.keyInTemporalEase(2)); });
    R.influence_100 = safe(function () { op.setTemporalEaseAtKey(2, [E(0, 100)], [E(0, 100)]); return easeArr(op.keyInTemporalEase(2)); });
    R.influence_101 = safe(function () { op.setTemporalEaseAtKey(2, [E(0, 101)], [E(0, 101)]); return easeArr(op.keyInTemporalEase(2)); });
    R.speed_neg200 = safe(function () { op.setTemporalEaseAtKey(2, [E(-200, 50)], [E(-200, 50)]); return easeArr(op.keyInTemporalEase(2)); });
    R.speed_5000 = safe(function () { op.setTemporalEaseAtKey(2, [E(5000, 50)], [E(5000, 50)]); return easeArr(op.keyInTemporalEase(2)); });
    // hold
    op.setInterpolationTypeAtKey(3, HOLD, HOLD);
    R.hold_key3 = keyInfo(op, 3);
    R.hold_setEase = safe(function () { op.setTemporalEaseAtKey(3, [E(0, 50)], [E(0, 50)]); return keyInfo(op, 3); });
    // temporal continuous / auto flags behaviour
    op.setInterpolationTypeAtKey(2, BEZ, BEZ);
    op.setTemporalContinuousAtKey(2, true); op.setTemporalAutoBezierAtKey(2, true);
    R.flags_set_true = keyInfo(op, 2);
    op.setTemporalEaseAtKey(2, [E(0, 40)], [E(0, 60)]);
    R.flags_after_setEase_asym = keyInfo(op, 2);
    PROBE.add("opacity", R);
    // ---- 2. Position TwoD spatial
    var pos = T.property("ADBE Position");
    pos.setValuesAtTimes([0, 2, 4], [[0, 0], [100, 0], [100, 100]]);
    var P = { pvt: PROBE.pvtName(pos.propertyValueType), layer_threeD: sl.threeDLayer, valueLen: pos.value.length, value: pos.value };
    P.default = [keyInfo(pos, 1), keyInfo(pos, 2), keyInfo(pos, 3)];
    pos.setInterpolationTypeAtKey(1, BEZ, BEZ); pos.setInterpolationTypeAtKey(2, BEZ, BEZ); pos.setInterpolationTypeAtKey(3, BEZ, BEZ);
    P.bezier_default = [keyInfo(pos, 1), keyInfo(pos, 2)];
    P.setEase_1elem = safe(function () { pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); return keyInfo(pos, 1); });
    P.setEase_2elem = safe(function () { pos.setTemporalEaseAtKey(1, [E(0, 50), E(0, 50)], [E(0, 50), E(0, 50)]); return keyInfo(pos, 1); });
    // overflow: speed*influence*duration/100 > path length (segment 0..2 s, length 100)
    P.overflow_s300_i100 = safe(function () { pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(300, 100)]); pos.setTemporalEaseAtKey(2, [E(300, 100)], [E(0, 50)]); return [keyInfo(pos, 1), keyInfo(pos, 2)]; });
    P.overflow_s100_i90 = safe(function () { pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(100, 90)]); pos.setTemporalEaseAtKey(2, [E(100, 90)], [E(0, 50)]); return [keyInfo(pos, 1), keyInfo(pos, 2)]; });
    P.negative_speed = safe(function () { pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(-50, 50)]); return keyInfo(pos, 1); });
    // value after overflow: sample mid-segment
    P.valueAt1s_after = safe(function () { pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(300, 100)]); pos.setTemporalEaseAtKey(2, [E(300, 100)], [E(0, 50)]); return [pos.valueAtTime(0.5, false), pos.valueAtTime(1, false), pos.valueAtTime(1.5, false)]; });
    // spatial tangents
    P.spatial_flags_before = keyInfo(pos, 2);
    P.setSpatialTangents = safe(function () { pos.setSpatialTangentsAtKey(2, [10, 20, 0], [30, 40, 0]); return keyInfo(pos, 2); });
    P.setSpatialTangents_2elem = safe(function () { pos.setSpatialTangentsAtKey(2, [10, 20], [30, 40]); return keyInfo(pos, 2); });
    P.setSpatialTangents_afterAutoOff = safe(function () { pos.setSpatialAutoBezierAtKey(2, false); pos.setSpatialContinuousAtKey(2, false); pos.setSpatialTangentsAtKey(2, [10, 20, 0], [30, 40, 0]); return keyInfo(pos, 2); });
    P.setSpatialTangents_zero = safe(function () { pos.setSpatialTangentsAtKey(2, [0, 0, 0], [0, 0, 0]); return keyInfo(pos, 2); });
    // roving
    P.roving = safe(function () { pos.setRovingAtKey(2, true); return keyInfo(pos, 2); });
    P.roving_off = safe(function () { pos.setRovingAtKey(2, false); return keyInfo(pos, 2); });
    P.roving_firstKey = safe(function () { pos.setRovingAtKey(1, true); return keyInfo(pos, 1); });
    PROBE.add("position", P);
    // ---- 3. separated position
    var S = {};
    S.sep = safe(function () { pos.dimensionsSeparated = true; return pos.dimensionsSeparated; });
    var px = T.property("ADBE Position_0");
    S.px_pvt = safe(function () { return PROBE.pvtName(px.propertyValueType); });
    S.px_numKeys_after_separate = safe(function () { return px.numKeys; });
    S.px_keys = safe(function () { var a = []; for (var k = 1; k <= px.numKeys; k++) a.push(keyInfo(px, k)); return a; });
    S.px_setEase = safe(function () { px.setInterpolationTypeAtKey(1, BEZ, BEZ); px.setTemporalEaseAtKey(1, [E(0, 80)], [E(0, 80)]); return keyInfo(px, 1); });
    S.pos_after_separate_numKeys = safe(function () { return pos.numKeys; });
    S.pos_after_separate_keyInfo = safe(function () { return keyInfo(pos, 1); });
    S.unsep = safe(function () { pos.dimensionsSeparated = false; return { sep: pos.dimensionsSeparated, numKeys: pos.numKeys, k1: keyInfo(pos, 1) }; });
    PROBE.add("separated", S);
    // ---- 4. Scale ThreeD
    var sc = T.property("ADBE Scale");
    sc.setValuesAtTimes([0, 1], [[0, 0, 100], [100, 100, 100]]);
    var C = { pvt: PROBE.pvtName(sc.propertyValueType), def: keyInfo(sc, 1) };
    sc.setInterpolationTypeAtKey(1, BEZ, BEZ); sc.setInterpolationTypeAtKey(2, BEZ, BEZ);
    C.ease_1elem = safe(function () { sc.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); return keyInfo(sc, 1); });
    C.ease_2elem = safe(function () { sc.setTemporalEaseAtKey(1, [E(0, 50), E(0, 50)], [E(0, 50), E(0, 50)]); return keyInfo(sc, 1); });
    C.ease_3elem = safe(function () { sc.setTemporalEaseAtKey(1, [E(0, 30), E(0, 40), E(0, 50)], [E(0, 60), E(0, 70), E(0, 80)]); return keyInfo(sc, 1); });
    PROBE.add("scale", C);
    // ---- 5. Fill color COLOR
    var fc = fill.property("ADBE Vector Fill Color");
    fc.setValuesAtTimes([0, 1, 3], [[0, 0, 0, 1], [1, 0.5, 0, 1], [0, 0, 0, 1]]);
    var K = { pvt: PROBE.pvtName(fc.propertyValueType), def: [keyInfo(fc, 1), keyInfo(fc, 2), keyInfo(fc, 3)] };
    fc.setInterpolationTypeAtKey(1, BEZ, BEZ); fc.setInterpolationTypeAtKey(2, BEZ, BEZ);
    K.ease_1elem = safe(function () { fc.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); return keyInfo(fc, 1); });
    K.ease_4elem = safe(function () { fc.setTemporalEaseAtKey(1, [E(0, 50), E(0, 50), E(0, 50), E(0, 50)], [E(0, 50), E(0, 50), E(0, 50), E(0, 50)]); return keyInfo(fc, 1); });
    K.ease_3elem = safe(function () { fc.setTemporalEaseAtKey(1, [E(0, 50), E(0, 50), E(0, 50)], [E(0, 50), E(0, 50), E(0, 50)]); return keyInfo(fc, 1); });
    K.alphaOnly_speed = safe(function () { var fc2 = sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color"); fc2.setValuesAtTimes([0, 1], [[0, 0, 0, 1], [0, 0, 0, 0]]); return easeArr(fc2.keyOutTemporalEase(1)); });
    K.speed_set_255 = safe(function () { fc.setTemporalEaseAtKey(2, [E(255, 50)], [E(255, 50)]); return keyInfo(fc, 2); });
    K.speed_set_1 = safe(function () { fc.setTemporalEaseAtKey(2, [E(1, 50)], [E(1, 50)]); return keyInfo(fc, 2); });
    PROBE.add("color", K);
    // ---- 6. mask path SHAPE
    var solid = comp.layers.addSolid([0.5, 0.5, 0.5], "solid", 400, 300, 1);
    var mask = solid.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    var mp = mask.property("ADBE Mask Shape");
    var s1 = new Shape(); s1.vertices = [[0, 0], [100, 0], [100, 100], [0, 100]]; s1.closed = true;
    var s2 = new Shape(); s2.vertices = [[0, 0], [200, 0], [200, 200], [0, 200]]; s2.closed = true;
    var s3 = new Shape(); s3.vertices = [[0, 0], [300, 0], [300, 300], [0, 300]]; s3.closed = true;
    mp.setValuesAtTimes([0, 1, 3], [s1, s2, s3]);
    var M = { pvt: PROBE.pvtName(mp.propertyValueType), def: [keyInfo(mp, 1), keyInfo(mp, 2), keyInfo(mp, 3)] };
    M.setBez = safe(function () { mp.setInterpolationTypeAtKey(1, BEZ, BEZ); mp.setInterpolationTypeAtKey(2, BEZ, BEZ); return [keyInfo(mp, 1), keyInfo(mp, 2)]; });
    M.ease_1elem = safe(function () { mp.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); return keyInfo(mp, 1); });
    M.ease_speed1 = safe(function () { mp.setTemporalEaseAtKey(2, [E(1, 50)], [E(1, 50)]); return keyInfo(mp, 2); });
    M.ease_speed2 = safe(function () { mp.setTemporalEaseAtKey(2, [E(2, 50)], [E(2, 50)]); return keyInfo(mp, 2); });
    M.ease_speed100 = safe(function () { mp.setTemporalEaseAtKey(2, [E(100, 50)], [E(100, 50)]); return keyInfo(mp, 2); });
    // shape path on a shape layer (ADBE Vector Shape - Group)
    var grp2 = sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    var vsh = grp2.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
    var vp = vsh.property("ADBE Vector Shape");
    vp.setValuesAtTimes([0, 2], [s1, s3]);
    M.vectorShape = { pvt: PROBE.pvtName(vp.propertyValueType), def: [keyInfo(vp, 1), keyInfo(vp, 2)] };
    M.vectorShape_setEase = safe(function () { vp.setInterpolationTypeAtKey(1, BEZ, BEZ); vp.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); return keyInfo(vp, 1); });
    PROBE.add("shape", M);
    // ---- 7. Source Text
    var tl = comp.layers.addText("one");
    var st = tl.property("ADBE Text Properties").property("ADBE Text Document");
    var d1 = st.value; d1.text = "two";
    st.setValueAtTime(1, d1);
    st.setValueAtTime(0, st.valueAtTime(0, false));
    var X = { pvt: PROBE.pvtName(st.propertyValueType), numKeys: st.numKeys, k1: keyInfo(st, 1), k2: keyInfo(st, 2) };
    X.setBez = safe(function () { st.setInterpolationTypeAtKey(1, BEZ, BEZ); return keyInfo(st, 1); });
    X.setLin = safe(function () { st.setInterpolationTypeAtKey(1, LIN, LIN); return keyInfo(st, 1); });
    X.setEase = safe(function () { st.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); return keyInfo(st, 1); });
    PROBE.add("sourceText", X);
    // ---- 8. keyTime drift
    var fpsList = [29.97, 23.976, 30, 24, 60];
    var D = {};
    for (var fi = 0; fi < fpsList.length; fi++) {
      var fps = fpsList[fi];
      var N = 20000;
      var c2 = app.project.items.addComp("drift_" + fps, 100, 100, 1, (N + 2) / fps, fps);
      var l2 = c2.layers.addSolid([1, 1, 1], "s", 100, 100, 1);
      var o2 = l2.property("ADBE Transform Group").property("ADBE Opacity");
      var times = [], vals = [], t0 = PROBE.now();
      for (var f = 0; f <= N; f++) { times.push(f / fps); vals.push(f % 100); }
      o2.setValuesAtTimes(times, vals);
      var tSet = PROBE.now() - t0;
      var maxDevFrames = 0, maxAbsSec = 0, worstFrame = -1, mismatches = 0;
      for (var k = 1; k <= o2.numKeys; k++) {
        var kt = o2.keyTime(k), fr = k - 1;
        var dev = Math.abs(Math.round(kt * fps) - fr), ds = Math.abs(kt - fr / fps);
        if (dev > maxDevFrames) { maxDevFrames = dev; worstFrame = fr; }
        if (ds > maxAbsSec) maxAbsSec = ds;
        if (dev !== 0) mismatches++;
      }
      // frame*frameDuration variant on a second property
      var o3 = l2.property("ADBE Transform Group").property("ADBE Rotate Z");
      var times2 = [], fd = c2.frameDuration;
      for (var f2 = 0; f2 <= N; f2++) times2.push(f2 * fd);
      o3.setValuesAtTimes(times2, vals);
      var maxDev2 = 0, mism2 = 0;
      for (var k2 = 1; k2 <= o3.numKeys; k2++) { var d2 = Math.abs(Math.round(o3.keyTime(k2) * fps) - (k2 - 1)); if (d2 > maxDev2) maxDev2 = d2; if (d2 !== 0) mism2++; }
      // nearestKeyIndex consistency at the last frame
      var nk = o2.nearestKeyIndex(N / fps);
      D["fps_" + fps] = { frameRate_read: c2.frameRate, frameDuration_read: c2.frameDuration, numKeys: o2.numKeys, setValuesAtTimes_ms: tSet, maxDevFrames: maxDevFrames, worstFrame: worstFrame, mismatches: mismatches, maxAbsSec: maxAbsSec, lastKeyTime: o2.keyTime(o2.numKeys), expectedLast: N / fps, nearestKeyIndex_last: nk, frameDuration_variant: { maxDevFrames: maxDev2, mismatches: mism2 } };
    }
    PROBE.add("drift", D);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
