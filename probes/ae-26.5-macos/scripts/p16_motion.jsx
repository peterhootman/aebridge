#include "evidence.jsx"
// p16_motion: the Phase 2 key questions p04 and p06 did not measure. Written for the live stage, NOT RUN YET: nothing here
// is a result. Each case below is keyed by its letter in docs/dev-notes/phase2-contracts.md section 7 (a to i) and
// docs/dev-notes/phase2-live-cases.md (j on). Run with `aeb probe run p16_motion`, alone, with AE free.
// Numbers that matter go out as toPrecision(17) strings: PROBE.toJSON writes String(v), which is the 15-digit channel that
// case a is asking about, and p04's r3 rounded every ease to 3 decimals.
(function () {
  PROBE.begin("p16_motion");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  function p17(v) { try { return v.toPrecision(17); } catch (e) { return "no toPrecision: " + String(v); } }
  function E(s, i) { return new KeyframeEase(s, i); }
  function raw(list) {
    var o = [];
    if (typeof list === "string") return list;
    for (var i = 0; i < list.length; i++) o.push({ speed: p17(list[i].speed), influence: p17(list[i].influence) });
    return o;
  }
  function keyInfo(p, k) {
    return {
      t: safe(function () { return p17(p.keyTime(k)); }),
      inT: safe(function () { return PROBE.interpName(p.keyInInterpolationType(k)); }),
      outT: safe(function () { return PROBE.interpName(p.keyOutInterpolationType(k)); }),
      inE: safe(function () { return raw(p.keyInTemporalEase(k)); }),
      outE: safe(function () { return raw(p.keyOutTemporalEase(k)); }),
      tAuto: safe(function () { return p.keyTemporalAutoBezier(k); }),
      tCont: safe(function () { return p.keyTemporalContinuous(k); })
    };
  }
  function spatialInfo(p, k) {
    var o = keyInfo(p, k);
    o.sAuto = safe(function () { return p.keySpatialAutoBezier(k); });
    o.sCont = safe(function () { return p.keySpatialContinuous(k); });
    o.inTan = safe(function () { return p.keyInSpatialTangent(k); });
    o.outTan = safe(function () { return p.keyOutSpatialTangent(k); });
    o.roving = safe(function () { return p.keyRoving(k); });
    return o;
  }
  function allKeys(p, fn) {
    var a = [];
    for (var k = 1; k <= p.numKeys; k++) a.push((fn || keyInfo)(p, k));
    return a;
  }
  function vals(n, v) { var a = []; for (var i = 0; i < n; i++) a.push(v); return a; }
  function shapeOf(w) {
    var s = new Shape();
    s.vertices = [[0, 0], [w, 0], [w, w], [0, w]];
    s.closed = true;
    return s;
  }
  var BEZ = KeyframeInterpolationType.BEZIER, LIN = KeyframeInterpolationType.LINEAR, HOLD = KeyframeInterpolationType.HOLD;
  var comp;
  function shapeLayer(name) {
    var sl = comp.layers.addShape();
    sl.name = name;
    return sl;
  }
  function group(sl) {
    return sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
  }
  // the p04 reference trap: re-fetch a paint after adding a sibling
  function paint(sl, g, mn) {
    var idx = g.property("ADBE Vectors Group").addProperty(mn).propertyIndex;
    return sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(idx);
  }

  // a: the number channel (P2-3)
  function caseA() {
    var third = 1 / 3, back = safe(function () { return parseFloat(third.toPrecision(17)) === third; });
    return {
      str_third: String(third),
      str_large: String(1234567.1234567891),
      // eq15 applies 14 decimals below 1, inferred from p04 numbers near 0.03 and 0.00004 (phase2-requests-export-fake.md)
      str_thirtieth: String(1 / 30),
      str_half_range: String(0.123456789012345678),
      str_small: String(1 / 3000000),
      prec17: p17(third),
      prec17_roundtrip: back,
      literal_17_digits_equal: 0.33333333333333331 === third,
      str_roundtrip: parseFloat(String(third)) === third
    };
  }

  // b: what AE stores for a speed and an influence: double or float32 (P2-3)
  function caseB() {
    var sl = shapeLayer("b"), op = sl.property("ADBE Transform Group").property("ADBE Opacity"), out = [];
    var pairs = [[8.333333333333334, 33.33], [1 / 3, 100 / 6], [16.666666666666668, 16.666666666666668], [12345.678901234567, 99.99999], [0.000001234567890123, 0.1], [27500.123456789012, 33.33]];
    op.setValuesAtTimes([0, 1], [0, 100]);
    for (var i = 0; i < pairs.length; i++) {
      var s = pairs[i][0], f = pairs[i][1];
      op.setTemporalEaseAtKey(1, [E(0, f)], [E(s, f)]);
      var got = op.keyOutTemporalEase(1)[0];
      out.push({ setSpeed: p17(s), readSpeed: p17(got.speed), equalSpeed: got.speed === s, setInf: p17(f), readInf: p17(got.influence), equalInf: got.influence === f });
    }
    return out;
  }

  // c: one-sided HOLD on every value family; does setInterpolationTypeAtKey keep the BEZIER side's ease (6.5 step 5)
  function holdOn(p, values, arity) {
    var r = {};
    p.setValuesAtTimes([0, 1, 2, 3], values);
    p.setTemporalEaseAtKey(2, vals(arity, E(10, 40)), vals(arity, E(20, 60)));
    r.before = keyInfo(p, 2);
    p.setInterpolationTypeAtKey(2, BEZ, HOLD);
    r.bez_in_hold_out = keyInfo(p, 2);
    r.key3_in_after = keyInfo(p, 3);
    p.setTemporalEaseAtKey(3, vals(arity, E(30, 50)), vals(arity, E(40, 70)));
    p.setInterpolationTypeAtKey(3, HOLD, BEZ);
    r.hold_in_bez_out = keyInfo(p, 3);
    r.key2_out_after = keyInfo(p, 2);
    p.setInterpolationTypeAtKey(4, HOLD, LIN);
    r.hold_in_lin_out = keyInfo(p, 4);
    p.setInterpolationTypeAtKey(1, LIN, HOLD);
    r.lin_in_hold_out = keyInfo(p, 1);
    return r;
  }
  function caseC() {
    var sl = shapeLayer("c"), T = sl.property("ADBE Transform Group"), g = group(sl);
    var fill = paint(sl, g, "ADBE Vector Graphic - Fill");
    return {
      oneD: safe(function () { return holdOn(T.property("ADBE Rotate Z"), [0, 10, 20, 30], 1); }),
      threeD: safe(function () { return holdOn(T.property("ADBE Scale"), [[100, 100, 100], [90, 90, 100], [80, 80, 100], [70, 70, 100]], 3); }),
      spatial: safe(function () { return holdOn(T.property("ADBE Position"), [[0, 0, 0], [10, 0, 0], [20, 0, 0], [30, 0, 0]], 1); }),
      color: safe(function () { return holdOn(fill.property("ADBE Vector Fill Color"), [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1], [1, 1, 0, 1]], 1); })
    };
  }

  // d: negative and positive speeds by value family (P2-8). p04's COLOR speed checks ended in "Object is invalid", so even
  // the positive COLOR speed the REPORT calls stored as given has no reading behind it.
  function speedOn(p, values, arity, speed) {
    p.setValuesAtTimes([0, 1], values);
    p.setTemporalEaseAtKey(1, vals(arity, E(0, 50)), vals(arity, E(speed, 50)));
    return keyInfo(p, 1);
  }
  function caseD() {
    var sl = shapeLayer("d"), T = sl.property("ADBE Transform Group"), g = group(sl);
    var fill = paint(sl, g, "ADBE Vector Graphic - Fill"), rect = paint(sl, g, "ADBE Vector Shape - Rect"), path = paint(sl, g, "ADBE Vector Shape - Group");
    var stroke = paint(sl, g, "ADBE Vector Graphic - Stroke");
    fill = sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(1);
    rect = sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(2);
    path = sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(3);
    return {
      color_positive_255: safe(function () { return speedOn(fill.property("ADBE Vector Fill Color"), [[1, 0, 0, 1], [0, 1, 0, 1]], 1, 255); }),
      color_negative: safe(function () { return speedOn(stroke.property("ADBE Vector Stroke Color"), [[1, 0, 0, 1], [0, 1, 0, 1]], 1, -120); }),
      scale_negative: safe(function () { return speedOn(T.property("ADBE Scale"), [[100, 100, 100], [50, 50, 100]], 3, -30); }),
      twoD_negative: safe(function () { return speedOn(rect.property("ADBE Vector Rect Size"), [[10, 10], [20, 20]], 2, -30); }),
      shape_negative: safe(function () { return speedOn(path.property("ADBE Vector Shape"), [shapeOf(10), shapeOf(20)], 1, -1); })
    };
  }

  // e: keys at exactly the comp duration and before the layer starts (P2-21, P12)
  function caseE() {
    var sl = shapeLayer("e"), T = sl.property("ADBE Transform Group"), rot = T.property("ADBE Rotate Z"), inner, pre, tr, r = {};
    rot.setValuesAtTimes([0, comp.duration], [0, 90]);
    r.transform = { numKeys: rot.numKeys, duration: p17(comp.duration), last: p17(rot.keyTime(rot.numKeys)), atEnd: p17(rot.valueAtTime(comp.duration - comp.frameDuration, false)) };
    inner = app.project.items.addComp("p16 inner", 100, 100, 1, 3, 30);
    pre = comp.layers.add(inner);
    pre.timeRemapEnabled = true;
    tr = pre.property("ADBE Time Remapping");
    r.remap_default = { numKeys: tr.numKeys, keys: allKeys(tr) };
    while (tr.numKeys > 0) tr.removeKey(tr.numKeys);
    r.remap_cleared = { numKeys: tr.numKeys, enabled: pre.timeRemapEnabled };
    r.remap_write = safe(function () {
      tr.setValuesAtTimes([0, comp.duration], [0, 1]);
      return { numKeys: tr.numKeys, keys: allKeys(tr), enabled: pre.timeRemapEnabled, outPoint: p17(pre.outPoint) };
    });
    r.negative_layer_time = safe(function () {
      var o = sl.property("ADBE Transform Group").property("ADBE Opacity");
      o.setValuesAtTimes([-0.5, 0.5], [0, 100]);
      return { numKeys: o.numKeys, first: p17(o.keyTime(1)) };
    });
    return r;
  }

  // f: text animators keyed (P2-25); p06 proved they can be added, not keyed
  function caseF() {
    var tl = comp.layers.addText("Animate me"), tp = tl.property("ADBE Text Properties"), r = {};
    var anims = tp.property("ADBE Text Animators");
    var an = anims.addProperty("ADBE Text Animator"), idx = an.propertyIndex;
    r.animator_name = safe(function () { an.name = "aeb"; return an.name; });
    function animator() { return tl.property("ADBE Text Properties").property("ADBE Text Animators").property(idx); }
    r.selectors_before = animator().property("ADBE Text Selectors").numProperties;
    var si = animator().property("ADBE Text Selectors").addProperty("ADBE Text Selector").propertyIndex;
    function selector() { return animator().property("ADBE Text Selectors").property(si); }
    var props = animator().property("ADBE Text Animator Properties");
    r.props_type = safe(function () { return props.propertyType === PropertyType.INDEXED_GROUP ? "indexed" : (props.propertyType === PropertyType.NAMED_GROUP ? "named" : String(props.propertyType)); });
    r.props_before = props.numProperties;
    // out of AE's order on purpose, and a held reference across the next addProperty
    var held = props.addProperty("ADBE Text Tracking Amount");
    var heldScale = props.addProperty("ADBE Text Scale 3D");
    r.held_after_sibling = safe(function () { return held.matchName; });
    props.addProperty("ADBE Text Position 3D");
    props.addProperty("ADBE Text Fill Color");
    props.addProperty("ADBE Text Opacity");
    var names = [];
    for (var i = 1; i <= props.numProperties; i++) names.push(props.property(i).matchName);
    r.props_order = names;
    function ap(mn) { return animator().property("ADBE Text Animator Properties").property(mn); }
    r.tracking = safe(function () { var p = ap("ADBE Text Tracking Amount"); p.setValuesAtTimes([0, 1], [200, 0]); p.setTemporalEaseAtKey(1, [E(0, 40)], [E(-100, 40)]); return allKeys(p); });
    r.position = safe(function () {
      var p = ap("ADBE Text Position 3D");
      p.setValuesAtTimes([0, 1, 2], [[0, 0, 0], [50, 0, 0], [100, 0, 0]]);
      p.setTemporalEaseAtKey(1, [E(0, 40)], [E(50, 40)]);
      p.setSpatialTangentsAtKey(1, [0, 0, 0], [10, 0, 0]);
      r.position_roving = safe(function () { p.setRovingAtKey(2, true); return spatialInfo(p, 2); });
      return allKeys(p, spatialInfo);
    });
    r.scale = safe(function () { var p = ap("ADBE Text Scale 3D"); p.setValuesAtTimes([0, 1], [[100, 100, 100], [50, 50, 100]]); p.setTemporalEaseAtKey(1, vals(3, E(0, 40)), vals(3, E(-50, 40))); return allKeys(p); });
    r.fill = safe(function () { var p = ap("ADBE Text Fill Color"); p.setValuesAtTimes([0, 1], [[1, 0, 0, 1], [0, 0, 1, 1]]); p.setTemporalEaseAtKey(1, [E(0, 40)], [E(100, 40)]); return allKeys(p); });
    r.percent_start = safe(function () { var p = selector().property("ADBE Text Percent Start"); p.setValuesAtTimes([0, 1], [0, 100]); return allKeys(p); });
    r.index_while_units_1 = safe(function () { selector().property("ADBE Text Index Start").setValue(2); return selector().property("ADBE Text Index Start").value; });
    r.units_2 = safe(function () { var adv = selector().property("ADBE Text Range Advanced"); adv.property("ADBE Text Range Units").setValue(2); return adv.property("ADBE Text Range Units").value; });
    r.index_while_units_2 = safe(function () { var p = selector().property("ADBE Text Index End"); p.setValuesAtTimes([0, 1], [1, 5]); return allKeys(p); });
    r.percent_while_units_2 = safe(function () { selector().property("ADBE Text Percent End").setValue(50); return selector().property("ADBE Text Percent End").value; });
    r.advanced = safe(function () {
      var adv = selector().property("ADBE Text Range Advanced");
      adv.property("ADBE Text Range Type2").setValue(3);
      adv.property("ADBE Text Selector Mode").setValue(2);
      adv.property("ADBE Text Range Shape").setValue(2);
      return [adv.property("ADBE Text Range Type2").value, adv.property("ADBE Text Selector Mode").value, adv.property("ADBE Text Range Shape").value];
    });
    r.tracking_baseline = safe(function () { var td = tl.property("ADBE Text Properties").property("ADBE Text Document").value; return td.baselineLocs; });
    return r;
  }

  // g: a flag after an ease: what reads back (P2-24)
  function caseG() {
    var sl = shapeLayer("g"), op = sl.property("ADBE Transform Group").property("ADBE Rotate Z"), r = {};
    op.setValuesAtTimes([0, 1, 2], [0, 100, 50]);
    op.setTemporalEaseAtKey(2, [E(40, 16.667)], [E(40, 16.667)]);
    op.setTemporalAutoBezierAtKey(2, true);
    r.auto_after_ease = keyInfo(op, 2);
    r.neighbours_auto = [keyInfo(op, 1), keyInfo(op, 3)];
    op.setTemporalEaseAtKey(2, [E(10, 40)], [E(30, 60)]);
    r.ease_on_auto = keyInfo(op, 2);
    op.setTemporalContinuousAtKey(2, true);
    r.continuous_after_unequal_ease = keyInfo(op, 2);
    op.setTemporalEaseAtKey(2, [E(10, 40)], [E(30, 60)]);
    r.ease_after_continuous = keyInfo(op, 2);
    // bake({ every: 2, smooth: true }) writes auto-bezier on a path too, and on no measured property of that type
    var g = group(sl), path = paint(sl, g, "ADBE Vector Shape - Group").property("ADBE Vector Shape");
    r.shape = safe(function () {
      path.setValuesAtTimes([0, 1, 2], [shapeOf(10), shapeOf(20), shapeOf(15)]);
      path.setTemporalEaseAtKey(2, [E(1, 16.667)], [E(1, 16.667)]);
      path.setTemporalAutoBezierAtKey(2, true);
      return keyInfo(path, 2);
    });
    return r;
  }

  // h: eases around a roving key (P2-33): p04 saw key 1's out influence go from 100 to 19.637 and did not say at which step
  function caseH() {
    var sl = shapeLayer("h"), pos = sl.property("ADBE Transform Group").property("ADBE Position"), r = {};
    pos.setValuesAtTimes([0, 2, 4], [[0, 0, 0], [100, 0, 0], [100, 100, 0]]);
    pos.setTemporalEaseAtKey(1, [E(0, 50)], [E(300, 100)]);
    pos.setTemporalEaseAtKey(2, [E(300, 100)], [E(50, 50)]);
    pos.setTemporalEaseAtKey(3, [E(50, 50)], [E(0, 50)]);
    r.before = allKeys(pos, spatialInfo);
    pos.setRovingAtKey(2, true);
    r.roved = allKeys(pos, spatialInfo);
    pos.setRovingAtKey(2, false);
    r.unroved = allKeys(pos, spatialInfo);
    return r;
  }

  // i: the channel at the sizes a full key export needs (P2-26): 574 folders for 159 keys; only 182 were ever measured
  function caseI() {
    var pad = "", r = {}, made = [], t0, i, stop = 60000;
    while (pad.length < 200) pad += "0123456789abcdef";
    pad = pad.substring(0, 200);
    t0 = PROBE.now();
    for (i = 0; i < 2622 && PROBE.now() - t0 < stop; i++) {
      made.push(app.project.items.addFolder("P16:" + i + ":" + pad));
      if (i === 599) r.ms_600 = PROBE.now() - t0;
    }
    r.count = made.length;
    r.ms_total = PROBE.now() - t0;
    t0 = PROBE.now();
    for (i = made.length - 1; i >= 0; i--) made[i].remove();
    r.ms_remove = PROBE.now() - t0;
    return r;
  }

  // j: arity and tangents on the families p04 never touched
  function caseJ() {
    var sl = shapeLayer("j"), g = group(sl), r = {};
    var rect = paint(sl, g, "ADBE Vector Shape - Rect");
    var size = rect.property("ADBE Vector Rect Size");
    size.setValuesAtTimes([0, 1], [[10, 10], [20, 30]]);
    r.rect_size_pvt = PROBE.pvtName(size.propertyValueType);
    r.twoD_one_ease = safe(function () { size.setTemporalEaseAtKey(1, [E(0, 50)], [E(0, 50)]); return keyInfo(size, 1); });
    r.twoD_two_eases = safe(function () { size.setTemporalEaseAtKey(1, [E(1, 40), E(2, 50)], [E(3, 60), E(4, 70)]); return keyInfo(size, 1); });
    var gp = sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vector Transform Group").property("ADBE Vector Position");
    gp.setValuesAtTimes([0, 1], [[0, 0], [10, 10]]);
    r.group_position_pvt = PROBE.pvtName(gp.propertyValueType);
    r.twoD_spatial_ease = safe(function () { gp.setTemporalEaseAtKey(1, [E(0, 50)], [E(10, 50)]); return spatialInfo(gp, 1); });
    r.twoD_spatial_tangents = safe(function () { gp.setSpatialTangentsAtKey(1, [0, 0], [3, 4]); gp.setSpatialContinuousAtKey(1, false); gp.setSpatialAutoBezierAtKey(1, false); return spatialInfo(gp, 1); });
    return r;
  }

  // k: dashes keyed through the object addProperty returned, with a sibling added in between
  function caseK() {
    var sl = shapeLayer("k"), g = group(sl), r = {};
    paint(sl, g, "ADBE Vector Shape - Rect");
    var stroke = paint(sl, g, "ADBE Vector Graphic - Stroke"), dashes = stroke.property("ADBE Vector Stroke Dashes");
    var d1 = dashes.addProperty("ADBE Vector Stroke Dash 1");
    r.dash = safe(function () { d1.setValuesAtTimes([0, 1], [4, 8]); return allKeys(d1); });
    var g1 = dashes.addProperty("ADBE Vector Stroke Gap 1");
    r.dash_ref_after_sibling = safe(function () { return d1.matchName; });
    r.gap = safe(function () { g1.setValuesAtTimes([0, 1], [2, 4]); return allKeys(g1); });
    var off = dashes.addProperty("ADBE Vector Stroke Offset");
    r.offset = safe(function () { off.setValuesAtTimes([0, 1], [0, 8]); return allKeys(off); });
    return r;
  }

  // l: setValuesAtTimes with TextDocuments (p04 used setValueAtTime)
  function caseL() {
    var tl = comp.layers.addText("one"), st = tl.property("ADBE Text Properties").property("ADBE Text Document");
    var a = st.value, b = st.value;
    a.text = "one";
    b.text = "two";
    st.setValuesAtTimes([0, 1], [a, b]);
    return { numKeys: st.numKeys, first: String(st.keyValue(1).text), second: String(st.keyValue(2).text), k1: keyInfo(st, 1) };
  }

  // m: keys on a gradient's Start and End across an applyPreset (the runtime writes keyed ones after it)
  function caseM() {
    var sl = shapeLayer("m"), g = group(sl), r = {};
    paint(sl, g, "ADBE Vector Shape - Rect");
    var gf = paint(sl, g, "ADBE Vector Graphic - G-Fill"), start = gf.property("ADBE Vector Grad Start Pt");
    start.setValuesAtTimes([0, 1], [[0, 0], [50, 0]]);
    start.setTemporalEaseAtKey(1, [E(0, 40)], [E(10, 40)]);
    start.setSpatialTangentsAtKey(1, [0, 0], [3, 4]);
    r.before = allKeys(start, spatialInfo);
    PROBE.deselectAll(comp);
    gf.selected = true;
    sl.applyPreset(new File(PROBE.dataDir + "/a2.ffx"));
    PROBE.deselectAll(comp);
    r.numLayers = comp.numLayers;
    var again = sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(2).property("ADBE Vector Grad Start Pt");
    r.after = allKeys(again, spatialInfo);
    return r;
  }

  // n: effect keys on the raw 0..255 scale, speeds with them (the emitter multiplies both, P2-30)
  function caseN() {
    var sl = shapeLayer("n"), r = {};
    var fx = sl.property("ADBE Effect Parade").addProperty("ADBE Drop Shadow");
    var op = fx.property("ADBE Drop Shadow-0002");
    op.setValuesAtTimes([0, 1], [0, 255]);
    op.setTemporalEaseAtKey(1, [E(0, 40)], [E(100, 40)]);
    r.drop_shadow_opacity = allKeys(op);
    return r;
  }

  // o: a marker's duration and time on a stretched, shifted layer (keys and markers are written before the shift)
  function caseO() {
    var sl = shapeLayer("o"), mk = sl.property("ADBE Marker"), mv = new MarkerValue("spring k=220 c=18 m=1 v=0 settle=47"), r = {};
    mv.duration = 0.5;
    mk.setValueAtTime(0.4, mv);
    sl.stretch = 50;
    sl.startTime = 0.2;
    r.time = p17(mk.keyTime(1));
    r.duration = p17(mk.keyValue(1).duration);
    r.comment = mk.keyValue(1).comment;
    return r;
  }

  try {
    comp = app.project.items.addComp("p16", 400, 300, 1, 2, 30);
    var cases = [["a_number_channel", caseA], ["b_stored_precision", caseB], ["c_one_sided_hold", caseC], ["d_speeds", caseD], ["e_comp_end", caseE],
      ["f_text_animators", caseF], ["g_flags_after_ease", caseG], ["h_roving", caseH], ["i_channel_size", caseI], ["j_arity", caseJ], ["k_dashes", caseK],
      ["l_text_keys", caseL], ["m_gradient_keys", caseM], ["n_effect_keys", caseN], ["o_marker_stretch", caseO]];
    for (var ci = 0; ci < cases.length; ci++) PROBE.attempt(cases[ci][0], cases[ci][1]);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
