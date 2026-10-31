#include "evidence.jsx"
// p17_precision: what p16 raised and could not answer. p16 a measured that String(x) and toPrecision(17) both stop at 15
// digits, so nothing printed with them can say what AE holds; every number that matters here goes out through exactText, 17
// significant digits worked out from the double's bits with limb arithmetic, and ulp distances. Run with
// `aeb probe run p17_precision`, alone. Each case is one PROBE.attempt writing into its own object, so a throw keeps what ran
// before it (the key <case>_partial).
(function () {
  PROBE.begin("p17_precision");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  var LIMB = 10000000, TWO52 = 4503599627370496, TWO53 = 9007199254740992;
  function mulLimbs(l, f) {
    var c = 0, i, x;
    for (i = 0; i < l.length; i++) { x = l[i] * f + c; c = Math.floor(x / LIMB); l[i] = x - c * LIMB; }
    while (c > 0) { l.push(c % LIMB); c = Math.floor(c / LIMB); }
  }
  function zeros(n) { var s = ""; while (n-- > 0) s += "0"; return s; }
  function exactText(v) {
    var neg, m, e = 0, l = [], k = 0, i, t, digits, point, up;
    if (v === 0) return "0";
    if (!isFinite(v)) return "nonfinite";
    neg = v < 0;
    m = neg ? -v : v;
    while (m >= TWO53) { m /= 2; e++; }
    while (m < TWO52) { m *= 2; e--; }
    while (e < 0 && m % 2 === 0) { m /= 2; e++; }
    while (m > 0) { i = m % LIMB; l.push(i); m = (m - i) / LIMB; }
    if (e < 0) {
      k = -e;
      for (i = k; i >= 10; i -= 10) mulLimbs(l, 9765625);
      if (i > 0) mulLimbs(l, Math.pow(5, i));
    } else {
      for (i = e; i >= 20; i -= 20) mulLimbs(l, 1048576);
      if (i > 0) mulLimbs(l, Math.pow(2, i));
    }
    digits = String(l[l.length - 1]);
    for (i = l.length - 2; i >= 0; i--) { t = String(l[i]); digits += zeros(7 - t.length) + t; }
    point = digits.length - k;
    if (digits.length > 17) {
      up = digits.charCodeAt(17) >= 53;
      digits = digits.substring(0, 17);
      for (i = 16; up && i >= 0; i--) {
        if (digits.charAt(i) === "9") digits = digits.substring(0, i) + "0" + digits.substring(i + 1);
        else { digits = digits.substring(0, i) + String(digits.charCodeAt(i) - 47) + digits.substring(i + 1); up = false; }
      }
      if (up) { digits = "1" + digits.substring(0, 16); point++; }
    }
    i = digits.length;
    while (i > 1 && digits.charAt(i - 1) === "0") i--;
    digits = digits.substring(0, i);
    if (point > 21 || point < -5) t = digits.charAt(0) + (digits.length > 1 ? "." + digits.substring(1) : "") + "e" + (point > 0 ? "+" : "-") + Math.abs(point - 1);
    else if (point <= 0) t = "0." + zeros(-point) + digits;
    else if (digits.length <= point) t = digits + zeros(point - digits.length);
    else t = digits.substring(0, point) + "." + digits.substring(point);
    return (neg ? "-" : "") + t;
  }
  function ulp(x) {
    var m = Math.abs(x), e = 0;
    if (m === 0) return 0;
    while (m >= TWO53) { m /= 2; e++; }
    while (m < TWO52) { m *= 2; e--; }
    return Math.pow(2, e);
  }
  function E(s, i) { return new KeyframeEase(s, i); }
  function vals(n, v) { var a = []; for (var i = 0; i < n; i++) a.push(v); return a; }
  function raw(list) {
    var o = [], i;
    if (typeof list === "string") return list;
    for (i = 0; i < list.length; i++) o.push({ speed: exactText(list[i].speed), influence: exactText(list[i].influence) });
    return o;
  }
  function keyInfo(p, k) {
    return {
      t: safe(function () { return exactText(p.keyTime(k)); }),
      inT: safe(function () { return PROBE.interpName(p.keyInInterpolationType(k)); }),
      outT: safe(function () { return PROBE.interpName(p.keyOutInterpolationType(k)); }),
      inE: safe(function () { return raw(p.keyInTemporalEase(k)); }),
      outE: safe(function () { return raw(p.keyOutTemporalEase(k)); }),
      tAuto: safe(function () { return p.keyTemporalAutoBezier(k); }),
      tCont: safe(function () { return p.keyTemporalContinuous(k); })
    };
  }
  function allKeys(p) { var a = []; for (var k = 1; k <= p.numKeys; k++) a.push(keyInfo(p, k)); return a; }
  function shapeOf(w) {
    var s = new Shape();
    s.vertices = [[0, 0], [w, 0], [w, w], [0, w]];
    s.closed = true;
    return s;
  }
  var BEZ = KeyframeInterpolationType.BEZIER, LIN = KeyframeInterpolationType.LINEAR, HOLD = KeyframeInterpolationType.HOLD;
  var comp;
  function shapeLayer(c, name) {
    var sl = c.layers.addShape();
    sl.name = name;
    return sl;
  }
  function group(sl) { return sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group"); }
  function contents(sl) { return sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group"); }
  function paint(sl, g, mn) {
    var idx = g.property("ADBE Vectors Group").addProperty(mn).propertyIndex;
    return contents(sl).property(idx);
  }
  function run(name, fn) {
    var o = {};
    try { fn(o); PROBE.add(name, o); }
    catch (e) { PROBE.add(name + "_partial", o); PROBE.err(name, e); }
  }

  // a: which formatter, if any, prints every digit of a double, and the exact format of String(x)
  function caseForms(o) {
    var x = 1 / 3, y = 8.333333333333334, p, list = [], sample = [], i, n = 2000, t0, ok = 0, v, text;
    function forms(v) {
      return {
        string: String(v),
        toFixed17: safe(function () { return v.toFixed(17); }),
        toFixed20: safe(function () { return v.toFixed(20); }),
        toExponential16: safe(function () { return v.toExponential(16); }),
        toPrecision21: safe(function () { return v.toPrecision(21); }),
        radix2: safe(function () { return v.toString(2); }),
        radix16: safe(function () { return v.toString(16); }),
        toSource: safe(function () { return v.toSource(); }),
        arrayToSource: safe(function () { return [v].toSource(); }),
        objectToSource: safe(function () { return ({ a: v }).toSource(); }),
        localeString: safe(function () { return v.toLocaleString(); })
      };
    }
    o.third = forms(x);
    o.speed = forms(y);
    for (p = -9; p <= 22; p++) list.push([p, String(1.2345678901234567 * Math.pow(10, p)), String(-1.2345678901234567 * Math.pow(10, p)), String(9.876543210987654 * Math.pow(10, p))]);
    o.stringRule = list;
    o.stringEdge = [String(0.1), String(0.30000000000000004), String(0.99999999999999989), String(1.0000000000000002), String(100 / 6), String(1e21), String(1e20), String(123456789012345680), String(1 / 1024)];
    // the same doubles Node computes from the same expression, so Node can compare the digits
    for (i = 1; i <= 64; i++) sample.push(exactText(i * i * 0.0137 + i / 7));
    o.exactSample = sample;
    t0 = PROBE.now();
    for (i = 1; i <= n; i++) {
      v = i * i * 0.0137 + i / 7;
      text = exactText(v);
      if (parseFloat(text) === v) ok++;
    }
    o.exact_ms_per_1000 = (PROBE.now() - t0) * 1000 / n;
    o.exact_parsed_back_equal = ok;
    o.exact_n = n;
    o.exact_tiny = [exactText(5e-324), exactText(1.7976931348623157e308), exactText(1e22), exactText(1e23), exactText(0.1), exactText(-2.5)];
    t0 = PROBE.now();
    for (i = 1; i <= n; i++) { v = i * i * 0.0137 + i / 7; text = String(v); if (parseFloat(text) === v) ok++; }
    o.string_roundtrip_check_ms_per_1000 = (PROBE.now() - t0) * 1000 / n;
  }

  // b: speeds and influences over many doubles, per value family, fps, duration and delta
  function sweep(p, arity, n, seg) {
    var r = { n: 0, unequalSpeed: 0, unequalInf: 0, unequalSpeedIn: 0, unequalInfIn: 0, maxUlpSpeed: 0, maxUlpInf: 0, examples: [] };
    var i, s, f, got, gotIn, d;
    for (i = 1; i <= n; i++) {
      s = i * i * 0.7131 + i / 7;
      if (seg === "tiny") s = s / 1000;
      f = 0.1 + (i * 1.6180339887498949) % 99.8;
      p.setTemporalEaseAtKey(1, vals(arity, E(0, 50)), vals(arity, E(s, f)));
      p.setTemporalEaseAtKey(2, vals(arity, E(s, f)), vals(arity, E(0, 50)));
      got = p.keyOutTemporalEase(1)[0];
      gotIn = p.keyInTemporalEase(2)[0];
      r.n++;
      if (got.speed !== s) {
        r.unequalSpeed++;
        d = Math.abs(got.speed - s) / ulp(s);
        if (d > r.maxUlpSpeed) r.maxUlpSpeed = d;
        if (r.examples.length < 4) r.examples.push({ set: exactText(s), read: exactText(got.speed), ulps: d, inf: exactText(f) });
      }
      if (got.influence !== f) {
        r.unequalInf++;
        d = Math.abs(got.influence - f) / ulp(f);
        if (d > r.maxUlpInf) r.maxUlpInf = d;
        if (r.examples.length < 4) r.examples.push({ setInf: exactText(f), readInf: exactText(got.influence), ulps: d });
      }
      if (gotIn.speed !== s) r.unequalSpeedIn++;
      if (gotIn.influence !== f) r.unequalInfIn++;
    }
    return r;
  }
  function caseStored(o) {
    var rates = [30, 29.97, 24], ri, c, sl, g, T, op, pos, scale, rect, size, fill, path, key, n = 120;
    for (ri = 0; ri < rates.length; ri++) {
      c = app.project.items.addComp("p17 b " + rates[ri], 400, 300, 1, 4, rates[ri]);
      key = "fps_" + rates[ri];
      o[key] = {};
      sl = shapeLayer(c, "b");
      T = sl.property("ADBE Transform Group");
      g = group(sl);
      rect = paint(sl, g, "ADBE Vector Shape - Rect");
      paint(sl, g, "ADBE Vector Shape - Group");
      paint(sl, g, "ADBE Vector Graphic - Fill");
      op = T.property("ADBE Rotate Z");
      op.setValuesAtTimes([0, 1], [0, 100]);
      o[key].oneD = sweep(op, 1, n);
      op.setValuesAtTimes([0, 0.7], [0, 1]);
      if (op.numKeys === 3) op.removeKey(2);
      o[key].oneD_short = safe(function () { return sweep(op, 1, n); });
      pos = T.property("ADBE Position");
      pos.setValuesAtTimes([0, 1], [[0, 0, 0], [100, 0, 0]]);
      o[key].spatial = sweep(pos, 1, n);
      scale = T.property("ADBE Scale");
      scale.setValuesAtTimes([0, 1], [[100, 100, 100], [50, 50, 100]]);
      o[key].threeD = sweep(scale, 3, n);
      size = contents(sl).property(1).property("ADBE Vector Rect Size");
      size.setValuesAtTimes([0, 1], [[10, 10], [20, 20]]);
      o[key].twoD = sweep(size, 2, n);
      path = contents(sl).property(2).property("ADBE Vector Shape");
      path.setValuesAtTimes([0, 1], [shapeOf(10), shapeOf(20)]);
      o[key].shape = sweep(path, 1, n);
      fill = contents(sl).property(3).property("ADBE Vector Fill Color");
      fill.setValuesAtTimes([0, 1], [[1, 0, 0, 1], [0, 1, 0, 1]]);
      o[key].color = sweep(fill, 1, n);
      o[key].tiny = sweep(op, 1, n, "tiny");
    }
  }

  // b2: the rest of what the bit tier and the readback touch: tangents, values, times, the LINEAR influence
  function caseValues(o) {
    var sl = shapeLayer(comp, "b2"), T = sl.property("ADBE Transform Group"), rot = T.property("ADBE Rotate Z"), pos = T.property("ADBE Position"), g = group(sl);
    var third = 1 / 3, sp = 8.333333333333334, gp, fill, got, a, b;
    rot.setValuesAtTimes([1 / 3, 7 / 30], [third, sp]);
    o.keyTime_t1 = [exactText(rot.keyTime(1)), exactText(rot.keyTime(2)), rot.keyTime(2) === 1 / 3, rot.keyTime(1) === 7 / 30];
    o.keyValue = [exactText(rot.keyValue(1)), exactText(rot.keyValue(2)), rot.keyValue(1) === sp, rot.keyValue(2) === third];
    o.defaultInfluence = [exactText(rot.keyOutTemporalEase(1)[0].influence), exactText(rot.keyOutTemporalEase(1)[0].speed)];
    T.property("ADBE Opacity").setValue(third);
    o.staticValue = [exactText(T.property("ADBE Opacity").value), T.property("ADBE Opacity").value === third];
    pos.setValuesAtTimes([0, 1, 2], [[0, 0, 0], [100, 0, 0], [100, 100, 0]]);
    pos.setSpatialTangentsAtKey(2, [third, sp, 0], [sp, third, 0]);
    a = pos.keyInSpatialTangent(2);
    b = pos.keyOutSpatialTangent(2);
    o.tangentThreeD = { read: [exactText(a[0]), exactText(a[1]), exactText(b[0]), exactText(b[1])], equal: [a[0] === third, a[1] === sp, b[0] === sp, b[1] === third], ulps: [(a[0] - third) / ulp(third), (a[1] - sp) / ulp(sp)] };
    got = pos.keyValue(2);
    o.positionValue = [exactText(got[0]), exactText(got[1])];
    gp = sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vector Transform Group").property("ADBE Vector Position");
    gp.setValuesAtTimes([0, 1, 2], [[0, 0], [10, 10], [20, 5]]);
    gp.setSpatialTangentsAtKey(2, [third, sp], [sp, third]);
    a = gp.keyInSpatialTangent(2);
    o.tangentTwoD = { read: [exactText(a[0]), exactText(a[1])], equal: [a[0] === third, a[1] === sp], ulps: [(a[0] - third) / ulp(third), (a[1] - sp) / ulp(sp)] };
    fill = paint(sl, group(sl), "ADBE Vector Graphic - Fill");
    o.colorValue = safe(function () {
      fill = sl.property("ADBE Root Vectors Group").property(2).property("ADBE Vectors Group").property(1);
      fill.property("ADBE Vector Fill Color").setValue([third, 0.2, 0.7, 1]);
      var c = fill.property("ADBE Vector Fill Color").value;
      return [exactText(c[0]), exactText(c[1]), exactText(c[2])];
    });
  }

  // c: the write sequence for time remap once clearing to zero keys is known to switch it off (p16 e)
  function caseRemap(o) {
    function pre(name, dur) {
      var inner = app.project.items.addComp("p17 inner " + name, 100, 100, 1, dur, 30), l = comp.layers.add(inner);
      l.timeRemapEnabled = true;
      return { l: l, tr: l.property("ADBE Time Remapping") };
    }
    function brief(x) {
      var r = { numKeys: x.tr.numKeys, enabled: x.l.timeRemapEnabled, outPoint: exactText(x.l.outPoint), keys: [] }, k;
      for (k = 1; k <= x.tr.numKeys; k++) r.keys.push([exactText(x.tr.keyTime(k)), exactText(x.tr.keyValue(k)), PROBE.interpName(x.tr.keyInInterpolationType(k)), PROBE.interpName(x.tr.keyOutInterpolationType(k))]);
      return r;
    }
    o.key_at_leftover = safe(function () {
      var x = pre("a", 3), r = {};
      r.defaults = brief(x);
      x.tr.removeKey(2);
      r.one_left = brief(x);
      x.tr.setValuesAtTimes([0, 1], [0, 2]);
      r.written = brief(x);
      return r;
    });
    o.no_key_at_leftover = safe(function () {
      var x = pre("b", 3), r = {};
      x.tr.removeKey(2);
      x.tr.setValuesAtTimes([0.5, 1], [0, 2]);
      r.written = brief(x);
      x.tr.removeKey(1);
      r.left_removed = brief(x);
      return r;
    });
    o.remove_first_key_of_two = safe(function () {
      var x = pre("c", 3), r = {};
      x.tr.removeKey(1);
      r.left = brief(x);
      return r;
    });
    o.write_past_default_end = safe(function () {
      var x = pre("d", 1), r = {};
      x.tr.removeKey(2);
      x.tr.setValuesAtTimes([0, comp.duration], [0, 1]);
      r.written = brief(x);
      return r;
    });
    o.static_one_key = safe(function () {
      var x = pre("e", 3), r = {};
      x.tr.removeKey(2);
      r.setValueAtKey = safe(function () { x.tr.setValueAtKey(1, 0.5); return "ok"; });
      r.after = brief(x);
      r.valueAt1 = exactText(x.tr.valueAtTime(1, false));
      r.setValue = safe(function () { x.tr.setValue(0.25); return "ok"; });
      r.after_setValue = brief(x);
      return r;
    });
    o.reenable_after_clear = safe(function () {
      var x = pre("f", 3), r = {};
      x.tr.removeKey(2);
      x.tr.removeKey(1);
      r.cleared = { numKeys: x.tr.numKeys, enabled: x.l.timeRemapEnabled };
      x.l.timeRemapEnabled = true;
      r.reenabled = brief({ l: x.l, tr: x.l.property("ADBE Time Remapping") });
      return r;
    });
    o.default_keys_on_trimmed_layer = safe(function () {
      var inner = app.project.items.addComp("p17 inner g", 100, 100, 1, 3, 30), l = comp.layers.add(inner), r = {};
      l.startTime = 0.5;
      l.inPoint = 1;
      l.outPoint = 2;
      l.timeRemapEnabled = true;
      r.keys = brief({ l: l, tr: l.property("ADBE Time Remapping") });
      r.inPoint = exactText(l.inPoint);
      return r;
    });
  }

  // d: the unit of Tracking Amount, against the document's own tracking at two sizes; the frames settle it in Node
  function caseTracking(o) {
    function textComp(name, size, docTracking, amount) {
      var c = app.project.items.addComp("p17 tr " + name, 1800, 240, 1, 1, 30), tl, tp, td, an, p;
      c.layers.addSolid([1, 1, 1], "white", 1800, 240, 1, 1);
      tl = c.layers.addText("HHHHHHHHHH");
      tp = tl.property("ADBE Text Properties").property("ADBE Text Document");
      td = tp.value;
      td.font = "Helvetica";
      td.fontSize = size;
      td.applyFill = true;
      td.fillColor = [0, 0, 0];
      td.tracking = docTracking;
      tp.setValue(td);
      tl.property("ADBE Transform Group").property("ADBE Position").setValue([40, 160, 0]);
      if (amount !== null) {
        an = tl.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
        an.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
        tl.property("ADBE Text Properties").property("ADBE Text Animators").property(1).property("ADBE Text Animator Properties").addProperty("ADBE Text Tracking Amount");
        p = tl.property("ADBE Text Properties").property("ADBE Text Animators").property(1).property("ADBE Text Animator Properties").property("ADBE Text Tracking Amount");
        p.setValue(amount);
      }
      var r = safe(function () { return tl.sourceRectAtTime(0, false); });
      var bl = safe(function () { return tl.property("ADBE Text Properties").property("ADBE Text Document").value.baselineLocs; });
      PROBE.savePng(c, 0, "p17_tr_" + name + ".png");
      o[name] = { size: size, docTracking: docTracking, amount: amount, width: typeof r === "string" ? r : r.width, left: typeof r === "string" ? r : r.left, baseline: bl };
    }
    textComp("s100_none", 100, 0, null);
    textComp("s100_doc100", 100, 100, null);
    textComp("s100_anim0", 100, 0, 0);
    textComp("s100_anim100", 100, 0, 100);
    textComp("s100_anim10", 100, 0, 10);
    textComp("s100_animneg10", 100, 0, -10);
    textComp("s50_none", 50, 0, null);
    textComp("s50_doc100", 50, 100, null);
    textComp("s50_anim100", 50, 0, 100);
    textComp("s50_anim10", 50, 0, 10);
  }

  // e: Animator Properties lists all 103 children from the start (p16 f); what tells the added ones from the rest
  function caseProps(o) {
    var tl = comp.layers.addText("Props"), an = tl.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
    function animator() { return tl.property("ADBE Text Properties").property("ADBE Text Animators").property(1); }
    function attrs(p) {
      return {
        mn: p.matchName,
        pvt: safe(function () { return PROBE.pvtName(p.propertyValueType); }),
        enabled: safe(function () { return p.enabled; }),
        active: safe(function () { return p.active; }),
        elided: safe(function () { return p.elided; }),
        isModified: safe(function () { return p.isModified; }),
        canVaryOverTime: safe(function () { return p.canVaryOverTime; }),
        canSetExpression: safe(function () { return p.canSetExpression; }),
        numKeys: safe(function () { return p.numKeys; }),
        value: safe(function () { return p.value; })
      };
    }
    function survey(label) {
      var props = animator().property("ADBE Text Animator Properties"), i, p, c = { numProperties: props.numProperties, elidedTrue: 0, activeTrue: 0, enabledTrue: 0, isModifiedTrue: 0, valueThrows: 0, canAddTrue: 0 }, v;
      for (i = 1; i <= props.numProperties; i++) {
        p = props.property(i);
        if (safe(function () { return p.elided; }) === true) c.elidedTrue++;
        if (safe(function () { return p.active; }) === true) c.activeTrue++;
        if (safe(function () { return p.enabled; }) === true) c.enabledTrue++;
        if (safe(function () { return p.isModified; }) === true) c.isModifiedTrue++;
        v = safe(function () { return p.value; });
        if (typeof v === "string" && v.indexOf("ERR ") === 0) c.valueThrows++;
        if (safe(function () { return props.canAddProperty(p.matchName); }) === true) c.canAddTrue++;
      }
      o[label] = c;
    }
    o.animatorType = safe(function () { return String(an.propertyType); });
    o.animatorsType = safe(function () { return tl.property("ADBE Text Properties").property("ADBE Text Animators").propertyType === PropertyType.INDEXED_GROUP; });
    survey("before_add");
    o.unadded_before = [attrs(animator().property("ADBE Text Animator Properties").property("ADBE Text Tracking Amount")), attrs(animator().property("ADBE Text Animator Properties").property("ADBE Text Position 3D"))];
    o.setValue_unadded = safe(function () { animator().property("ADBE Text Animator Properties").property("ADBE Text Opacity").setValue(50); return "ok"; });
    animator().property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    animator().property("ADBE Text Animator Properties").addProperty("ADBE Text Tracking Amount");
    survey("after_add");
    o.added = [attrs(animator().property("ADBE Text Animator Properties").property("ADBE Text Tracking Amount")), attrs(animator().property("ADBE Text Animator Properties").property("ADBE Text Track Type")), attrs(animator().property("ADBE Text Animator Properties").property("ADBE Text Position 3D"))];
    o.add_twice = safe(function () { animator().property("ADBE Text Animator Properties").addProperty("ADBE Text Tracking Amount"); return animator().property("ADBE Text Animator Properties").numProperties; });
    o.hidden_triple_read = safe(function () {
      var sel = animator().property("ADBE Text Selectors").property(1);
      return { indexStart: attrs(sel.property("ADBE Text Index Start")), percentStart: attrs(sel.property("ADBE Text Percent Start")), numProperties: sel.numProperties };
    });
    o.walk_ms = safe(function () {
      var t0 = PROBE.now(), props = animator().property("ADBE Text Animator Properties"), i, p, x;
      for (i = 1; i <= props.numProperties; i++) { p = props.property(i); x = p.matchName; try { x = p.value; } catch (e) { x = null; } }
      return PROBE.now() - t0;
    });
  }

  // f: auto-Bezier on end keys and uneven spacing, per value family; p16 g never ran the end key the fake's trap models
  function caseAuto(o) {
    var sl = shapeLayer(comp, "f"), T = sl.property("ADBE Transform Group"), g = group(sl), fill, path;
    function auto(p, times, values, arity) {
      var r = {}, k;
      p.setValuesAtTimes(times, values);
      for (k = 1; k <= p.numKeys; k++) p.setTemporalAutoBezierAtKey(k, true);
      r.keys = allKeys(p);
      return r;
    }
    o.oneD = safe(function () { return auto(T.property("ADBE Rotate Z"), [0, 1, 3, 4], [0, 100, 50, 80], 1); });
    o.oneD_single_interior = safe(function () {
      var p = T.property("ADBE Opacity");
      p.setValuesAtTimes([0, 1, 3, 4], [0, 100, 50, 80]);
      p.setTemporalAutoBezierAtKey(2, true);
      return allKeys(p);
    });
    o.threeD = safe(function () { return auto(T.property("ADBE Scale"), [0, 1, 3], [[100, 100, 100], [50, 80, 100], [90, 60, 100]], 3); });
    o.spatial = safe(function () { return auto(T.property("ADBE Position"), [0, 1, 3], [[0, 0, 0], [100, 0, 0], [100, 100, 0]], 1); });
    fill = paint(sl, g, "ADBE Vector Graphic - Fill");
    o.color = safe(function () { return auto(fill.property("ADBE Vector Fill Color"), [0, 1, 3], [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]], 1); });
    path = paint(sl, g, "ADBE Vector Shape - Group");
    o.shape = safe(function () { return auto(contents(sl).property(2).property("ADBE Vector Shape"), [0, 1, 3], [shapeOf(10), shapeOf(20), shapeOf(15)], 1); });
    o.auto_then_continuous_false = safe(function () {
      var p = T.property("ADBE Rotate X");
      p.setValuesAtTimes([0, 1, 2], [0, 100, 50]);
      p.setTemporalAutoBezierAtKey(2, true);
      p.setTemporalContinuousAtKey(2, false);
      return keyInfo(p, 2);
    });
  }

  // g: setTemporalContinuousAtKey on a key whose flag reads false (p16 g set it on a key that already read true)
  function caseContinuous(o) {
    var sl = shapeLayer(comp, "g2"), T = sl.property("ADBE Transform Group");
    function first(p, values, arity) {
      var r = {};
      p.setValuesAtTimes([0, 1, 2], values);
      p.setTemporalEaseAtKey(2, vals(arity, E(10, 40)), vals(arity, E(30, 60)));
      r.eased = keyInfo(p, 2);
      p.setTemporalContinuousAtKey(2, true);
      r.flag_true = keyInfo(p, 2);
      p.setTemporalEaseAtKey(2, vals(arity, E(10, 40)), vals(arity, E(30, 60)));
      r.ease_again = keyInfo(p, 2);
      p.setTemporalContinuousAtKey(2, false);
      r.flag_false = keyInfo(p, 2);
      p.setTemporalContinuousAtKey(2, false);
      r.flag_false_again = keyInfo(p, 2);
      return r;
    }
    o.oneD = safe(function () { return first(T.property("ADBE Rotate Z"), [0, 100, 50], 1); });
    o.threeD = safe(function () { return first(T.property("ADBE Scale"), [[100, 100, 100], [50, 50, 100], [80, 80, 100]], 3); });
    o.spatial = safe(function () { return first(T.property("ADBE Position"), [[0, 0, 0], [100, 0, 0], [100, 100, 0]], 1); });
  }

  // h: roving times for the fake's curve: p04 and p16 h are two points
  function caseRoving(o) {
    function rove(name, times, setup) {
      var sl = shapeLayer(comp, "h " + name), pos = sl.property("ADBE Transform Group").property("ADBE Position"), r = {};
      pos.setValuesAtTimes(times, [[0, 0, 0], [100, 0, 0], [100, 100, 0]]);
      if (setup) setup(pos);
      r.before = allKeys(pos);
      pos.setRovingAtKey(2, true);
      r.roved = allKeys(pos);
      o[name] = r;
    }
    rove("linear", [0, 2, 4], null);
    rove("eased_33", [0, 2, 4], function (p) { p.setTemporalEaseAtKey(1, [E(0, 33.33)], [E(100, 33.33)]); p.setTemporalEaseAtKey(3, [E(100, 33.33)], [E(0, 33.33)]); });
    rove("eased_75", [0, 1, 4], function (p) { p.setTemporalEaseAtKey(1, [E(0, 16.7)], [E(0, 75)]); p.setTemporalEaseAtKey(3, [E(0, 75)], [E(0, 16.7)]); });
    rove("slow_out", [0, 2, 4], function (p) { p.setTemporalEaseAtKey(1, [E(0, 50)], [E(20, 50)]); p.setTemporalEaseAtKey(3, [E(90, 50)], [E(0, 50)]); });
  }

  // i: keys and markers on a shifted, stretched layer, with numbers that cannot collide as p16 o's did (0.4 x 0.5 + 0.2 = 0.4)
  function caseStretch(o) {
    var sl = shapeLayer(comp, "i"), T = sl.property("ADBE Transform Group"), rot = T.property("ADBE Rotate Z"), mk = sl.property("ADBE Marker"), mv = new MarkerValue("m");
    mv.duration = 0.5;
    mk.setValueAtTime(0.3, mv);
    rot.setValuesAtTimes([0.3, 0.9], [0, 60]);
    rot.setTemporalEaseAtKey(1, [E(0, 30)], [E(70, 30)]);
    o.before = { marker: exactText(mk.keyTime(1)), rot: [exactText(rot.keyTime(1)), exactText(rot.keyTime(2))] };
    sl.stretch = 50;
    o.stretched = { marker: exactText(mk.keyTime(1)), rot: [exactText(rot.keyTime(1)), exactText(rot.keyTime(2))], duration: exactText(mk.keyValue(1).duration), out: raw(rot.keyOutTemporalEase(1)) };
    sl.startTime = 0.5;
    o.shifted = {
      marker: exactText(mk.keyTime(1)),
      rot: [exactText(rot.keyTime(1)), exactText(rot.keyTime(2))],
      duration: exactText(mk.keyValue(1).duration),
      out: raw(rot.keyOutTemporalEase(1)),
      valueAt_065_preExp: exactText(rot.valueAtTime(0.65, false)),
      valueAt_095_preExp: exactText(rot.valueAtTime(0.95, false)),
      valueAt_03_preExp: exactText(rot.valueAtTime(0.3, false)),
      inPoint: exactText(sl.inPoint),
      outPoint: exactText(sl.outPoint)
    };
    var op = T.property("ADBE Opacity");
    op.setValuesAtTimes([0.65, 0.95], [10, 90]);
    o.written_after_shift = { times: [exactText(op.keyTime(1)), exactText(op.keyTime(2))], valueAt_065: exactText(op.valueAtTime(0.65, false)) };
    var plain = shapeLayer(comp, "i2"), ro2 = plain.property("ADBE Transform Group").property("ADBE Rotate Z");
    ro2.setValuesAtTimes([0.4, 1], [0, 60]);
    plain.startTime = 0.5;
    o.shift_only = { rot: [exactText(ro2.keyTime(1)), exactText(ro2.keyTime(2))], valueAt_09: exactText(ro2.valueAtTime(0.9, false)) };
  }

  // j: negative speeds on the families p16 d did not reach, and HOLD beside LINEAR
  function caseSides(o) {
    var sl = shapeLayer(comp, "j"), T = sl.property("ADBE Transform Group"), tl = comp.layers.addText("Neg"), an, props;
    an = tl.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator");
    function ap(mn) { return tl.property("ADBE Text Properties").property("ADBE Text Animators").property(1).property("ADBE Text Animator Properties").property(mn); }
    function neg(p, values, arity) {
      p.setValuesAtTimes([0, 1], values);
      p.setTemporalEaseAtKey(1, vals(arity, E(0, 50)), vals(arity, E(-30, 50)));
      p.setTemporalEaseAtKey(2, vals(arity, E(-30, 50)), vals(arity, E(0, 50)));
      return [keyInfo(p, 1), keyInfo(p, 2)];
    }
    an.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
    props = tl.property("ADBE Text Properties").property("ADBE Text Animators").property(1).property("ADBE Text Animator Properties");
    props.addProperty("ADBE Text Fill Color");
    props.addProperty("ADBE Text Position 3D");
    o.text_fill_negative = safe(function () { return neg(ap("ADBE Text Fill Color"), [[1, 0, 0, 1], [0, 0, 1, 1]], 1); });
    o.text_position_negative = safe(function () { return neg(ap("ADBE Text Position 3D"), [[0, 0, 0], [50, 0, 0]], 1); });
    o.linear_side_at_hold = safe(function () {
      var p = T.property("ADBE Rotate Z"), r = {};
      p.setValuesAtTimes([0, 1, 2, 3], [0, 10, 30, 60]);
      r.before = allKeys(p);
      p.setInterpolationTypeAtKey(2, LIN, HOLD);
      r.hold_out_key2 = allKeys(p);
      return r;
    });
    o.hold_ease_comes_back = safe(function () {
      var p = T.property("ADBE Opacity"), r = {};
      p.setValuesAtTimes([0, 1, 2], [0, 50, 100]);
      p.setTemporalEaseAtKey(2, [E(10, 40)], [E(20, 60)]);
      p.setInterpolationTypeAtKey(2, BEZ, HOLD);
      r.hold = keyInfo(p, 2);
      p.setInterpolationTypeAtKey(2, BEZ, BEZ);
      r.bezier_again = keyInfo(p, 2);
      return r;
    });
  }

  try {
    comp = app.project.items.addComp("p17", 400, 300, 1, 2, 30);
    run("a_forms", caseForms);
    run("b_stored", caseStored);
    run("b_values", caseValues);
    run("c_remap", caseRemap);
    run("d_tracking", caseTracking);
    run("e_props", caseProps);
    run("f_auto", caseAuto);
    run("g_continuous", caseContinuous);
    run("h_roving", caseRoving);
    run("i_stretch", caseStretch);
    run("j_sides", caseSides);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
