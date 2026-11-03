#include "evidence.jsx"
// p50_remap: the time remap edges. What Time Remapping writes on a precomp layer at four nested lengths and rates, at full precision; what shortening the nested comp
// below the last key does, before and after a reopen, and lengthening it again; lengthening past the last key; a remap key written past the comp's duration. The IR
// holds a remap value within 0 and the nested comp's length (IR_VALUE_RANGE), and a human can shorten a nested comp under a build's keys. Run with
// `aeb probe run p50_remap`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p50_remap");
  var ROUND = PROBE.outDir + "/p50_round.aep";
  var RM = "ADBE Time Remapping";
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  // 17 significant digits worked out from the bits, as AEB.exactText does: nothing native prints what a double holds (runtime/lib/aeb-stringify.jsx).
  var LIMB = 10000000;
  function zeros(n) { var s = ""; while (n-- > 0) { s += "0"; } return s; }
  function mul(l, f) { var c = 0, i, x; for (i = 0; i < l.length; i++) { x = l[i] * f + c; c = Math.floor(x / LIMB); l[i] = x - c * LIMB; } while (c > 0) { l.push(c % LIMB); c = Math.floor(c / LIMB); } }
  function digitsOf(v) {
    var m = v, e = 0, limbs = [], k = 0, i, t, d;
    while (m >= 9007199254740992) { m /= 2; e++; }
    while (m < 4503599627370496) { m *= 2; e--; }
    while (e < 0 && m % 2 === 0) { m /= 2; e++; }
    while (m > 0) { i = m % LIMB; limbs.push(i); m = (m - i) / LIMB; }
    if (e < 0) { k = -e; for (i = k; i >= 10; i -= 10) { mul(limbs, 9765625); } if (i > 0) { mul(limbs, Math.pow(5, i)); } }
    else { for (i = e; i >= 20; i -= 20) { mul(limbs, 1048576); } if (i > 0) { mul(limbs, Math.pow(2, i)); } }
    d = String(limbs[limbs.length - 1]);
    for (i = limbs.length - 2; i >= 0; i--) { t = String(limbs[i]); d += zeros(7 - t.length) + t; }
    return { digits: d, point: d.length - k };
  }
  function ex(v) {
    var neg, d, digits, point, i, up;
    if (typeof v !== "number") { return String(v); }
    if (!isFinite(v)) { return String(v); }
    if (v === 0) { return "0"; }
    if (Math.floor(v) === v && Math.abs(v) < 1e15) { return String(v); }
    neg = v < 0;
    d = digitsOf(neg ? -v : v);
    digits = d.digits;
    point = d.point;
    if (digits.length > 17) {
      up = digits.charCodeAt(17) >= 53;
      digits = digits.substring(0, 17);
      for (i = 16; up && i >= 0; i--) {
        if (digits.charAt(i) === "9") { digits = digits.substring(0, i) + "0" + digits.substring(i + 1); }
        else { digits = digits.substring(0, i) + String(digits.charCodeAt(i) - 47) + digits.substring(i + 1); up = false; }
      }
      if (up) { digits = "1" + digits.substring(0, 16); point++; }
    }
    i = digits.length;
    while (i > 1 && digits.charAt(i - 1) === "0") { i--; }
    digits = digits.substring(0, i);
    if (point > 21 || point < -5) { digits = digits.charAt(0) + (digits.length > 1 ? "." + digits.substring(1) : "") + "e" + (point > 0 ? "+" : "-") + Math.abs(point - 1); }
    else if (point <= 0) { digits = "0." + zeros(-point) + digits; }
    else if (digits.length <= point) { digits += zeros(point - digits.length); }
    else { digits = digits.substring(0, point) + "." + digits.substring(point); }
    return (neg ? "-" : "") + digits;
  }
  function keysOf(p) {
    var a = [], k;
    for (k = 1; k <= p.numKeys; k++) { a.push({ t: ex(p.keyTime(k)), v: ex(p.keyValue(k)), inT: PROBE.interpName(p.keyInInterpolationType(k)), outT: PROBE.interpName(p.keyOutInterpolationType(k)), inE: PROBE.ease(p.keyInTemporalEase(k)), outE: PROBE.ease(p.keyOutTemporalEase(k)) }); }
    return a;
  }
  function comp(name, frames, fps) { return app.project.items.addComp(name, 200, 200, 1, frames / fps, fps); }
  function fill(c) { c.layers.addSolid([0.5, 0.5, 0.5], c.name + "_s", 200, 200, 1); return c; }
  function read(l) {
    var o = {}, rm = l.property(RM), s = l.source, last, d;
    o.enabled = safe(function () { return l.timeRemapEnabled; });
    o.source = { name: s.name, duration: ex(s.duration), frameDuration: ex(s.frameDuration), frameRate: ex(s.frameRate) };
    o.inPoint = ex(l.inPoint); o.outPoint = ex(l.outPoint); o.startTime = ex(l.startTime); o.stretch = ex(l.stretch);
    o.numKeys = safe(function () { return rm.numKeys; });
    o.keys = safe(function () { return keysOf(rm); });
    o.bounds = { hasMin: safe(function () { return rm.hasMin; }), hasMax: safe(function () { return rm.hasMax; }), minValue: safe(function () { return ex(rm.minValue); }), maxValue: safe(function () { return ex(rm.maxValue); }) };
    if (rm.numKeys > 0) {
      last = rm.numKeys;
      d = s.duration - rm.keyValue(last);
      o.duration_minus_last_value = ex(d);
      o.in_frames = ex(d / s.frameDuration);
      o.duration_minus_last_time = ex(s.duration - rm.keyTime(last));
      o.value_at = {};
      o.value_at.t0 = safe(function () { return ex(rm.valueAtTime(0, false)); });
      o.value_at.last_key = safe(function () { return ex(rm.valueAtTime(rm.keyTime(last), false)); });
      o.value_at.outPoint = safe(function () { return ex(rm.valueAtTime(l.outPoint, false)); });
      o.value_at.past = safe(function () { return ex(rm.valueAtTime(rm.keyTime(last) + 2, false)); });
    }
    return o;
  }
  function findComp(name) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === name && app.project.item(i) instanceof CompItem) { return app.project.item(i); } }
    return null;
  }
  function byName(c, name) {
    var i;
    for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name === name) { return c.layer(i); } }
    return null;
  }

  try {
    // 1. Enabling it, in a host at 30 and in a host at the nested rate.
    var CASES = [["n96_30", 96, 30], ["n7_24", 7, 24], ["n1001_2997", 1001, 29.97], ["n100_60", 100, 60], ["n1001_ntsc", 1001, 30000 / 1001]], host30 = app.project.items.addComp("host30", 400, 300, 1, 60, 30), i;
    PROBE.add("cases", CASES);
    for (i = 0; i < CASES.length; i++) {
      (function (c) {
        var n = fill(comp(c[0], c[1], c[2])), l = host30.layers.add(n), same = app.project.items.addComp("host_" + c[0], 400, 300, 1, 60, c[2]), ls = same.layers.add(n), o = {};
        o.nested = { asked: ex(c[1] / c[2]), duration: ex(n.duration), frameDuration: ex(n.frameDuration), frameRate: ex(n.frameRate), frames: ex(n.duration / n.frameDuration) };
        o.before = { host30: read(l), same: read(ls) };
        o.call_host30 = safe(function () { l.timeRemapEnabled = true; return "ok"; });
        o.call_same = safe(function () { ls.timeRemapEnabled = true; return "ok"; });
        o.host30 = read(l);
        o.same = read(ls);
        PROBE.add("enable_" + c[0], o);
      })(CASES[i]);
    }

    // 2. Shorten below the last key: a layer with the two keys AE made, one with a key in the middle, and a control with no remap.
    var ns = fill(comp("short", 96, 30)), hostS = app.project.items.addComp("hostS", 400, 300, 1, 10, 30);
    var lA = hostS.layers.add(ns), lB = hostS.layers.add(ns), lC = hostS.layers.add(ns);
    lA.name = "two_keys"; lB.name = "mid_key"; lC.name = "control";
    lA.timeRemapEnabled = true;
    lB.timeRemapEnabled = true;
    lB.property(RM).setValueAtTime(1, 2.5);
    function stage() { return { nested_duration: ex(findComp("short").duration), two_keys: read(byName(findComp("hostS"), "two_keys")), mid_key: read(byName(findComp("hostS"), "mid_key")), control: read(byName(findComp("hostS"), "control")) }; }
    PROBE.add("short_before", stage());
    PROBE.add("short_call", safe(function () { ns.duration = 15 / 30; return "ok"; }));
    PROBE.add("short_after", stage());

    // 3. Lengthen past the last key.
    var nl = fill(comp("long", 30, 30)), hostL = app.project.items.addComp("hostL", 400, 300, 1, 10, 30), lL = hostL.layers.add(nl), lM = hostL.layers.add(nl), lN = hostL.layers.add(nl);
    lL.name = "two_keys"; lM.name = "mid_key"; lN.name = "control";
    lL.timeRemapEnabled = true;
    lM.timeRemapEnabled = true;
    lM.property(RM).setValueAtTime(0.5, 0.25);
    function stageL() { return { nested_duration: ex(findComp("long").duration), two_keys: read(byName(findComp("hostL"), "two_keys")), mid_key: read(byName(findComp("hostL"), "mid_key")), control: read(byName(findComp("hostL"), "control")) }; }
    PROBE.add("long_before", stageL());
    PROBE.add("long_call", safe(function () { nl.duration = 96 / 30; return "ok"; }));
    PROBE.add("long_after", stageL());

    // 4. A remap key written past the comp's duration, by script.
    var np = fill(comp("past", 96, 30)), hostP = app.project.items.addComp("hostP", 400, 300, 1, 20, 30);
    function fresh(name) { var l = hostP.layers.add(np); l.name = name; l.timeRemapEnabled = true; return l; }
    (function () {
      var l, o;
      l = fresh("value_past");
      o = {};
      o.call = safe(function () { l.property(RM).setValueAtTime(1, 5); return "ok"; });
      o.read = read(l);
      o.at_1 = safe(function () { return ex(l.property(RM).valueAtTime(1, false)); });
      PROBE.add("past_value_new_time", o);
      l = fresh("value_past_lastkey");
      o = {};
      o.before = read(l);
      o.call = safe(function () { l.property(RM).setValueAtKey(2, 5); return "ok"; });
      o.read = read(l);
      PROBE.add("past_value_last_key", o);
      l = fresh("value_negative");
      o = {};
      o.call = safe(function () { l.property(RM).setValueAtTime(1, -1); return "ok"; });
      o.read = read(l);
      o.at_1 = safe(function () { return ex(l.property(RM).valueAtTime(1, false)); });
      PROBE.add("past_value_negative", o);
      l = fresh("time_past");
      o = {};
      o.call = safe(function () { l.property(RM).setValueAtTime(10, 1); return "ok"; });
      o.read = read(l);
      PROBE.add("past_time", o);
      l = fresh("values_past");
      o = {};
      o.call = safe(function () { l.property(RM).setValuesAtTimes([0.5, 1.5], [7, -2]); return "ok"; });
      o.read = read(l);
      PROBE.add("past_valuesAtTimes", o);
      l = fresh("set_value");
      o = {};
      o.call = safe(function () { l.property(RM).setValue(9); return "ok"; });
      o.read = read(l);
      PROBE.add("past_setValue_keyed", o);
    })();

    // 5. After a real save, close and open.
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.attempt("short_reopened", function () { return stage(); });
    PROBE.attempt("long_reopened", function () { return stageL(); });
    PROBE.attempt("past_reopened", function () {
      var c = findComp("hostP"), o = {}, i;
      for (i = 1; i <= c.numLayers; i++) { o[c.layer(i).name] = read(c.layer(i)); }
      return o;
    });
    PROBE.attempt("short_back_call", function () { findComp("short").duration = 96 / 30; return "ok"; });
    PROBE.attempt("short_lengthened_again", function () { return stage(); });
    PROBE.attempt("long_back_call", function () { findComp("long").duration = 30 / 30; return "ok"; });
    PROBE.attempt("long_shortened_again", function () { return stageL(); });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
