#include "evidence.jsx"
// p54_rate: what a change of a comp's rate does. A comp at 30 fps with layers at stretch 100, 200, -100 and -200, keyed on Position and Rotation with an ease, on the frame
// grid and off it, with layer and comp markers, and a nested comp under a time remap with keys. Every time at full precision, then comp.frameRate to 60, 24, 29.97 and
// back to 30, each read in full, and again after a real save, close and open. P3-29 rescales a comp's frame fields on an fps change, so what AE holds is the question.
// Run with `aeb probe run p54_rate`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p54_rate");
  var ROUND = PROBE.outDir + "/p54_round.aep";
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
    var neg, d, digits, point, i, up, o, j;
    if (v instanceof Array) { o = []; for (j = 0; j < v.length; j++) { o.push(ex(v[j])); } return o; }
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
  function easeOf(a) { var o = [], i; for (i = 0; i < a.length; i++) { o.push([ex(a[i].speed), ex(a[i].influence)]); } return o; }
  function keys(p) {
    var a = [], k;
    for (k = 1; k <= p.numKeys; k++) { a.push({ t: ex(p.keyTime(k)), v: ex(p.keyValue(k)), inE: easeOf(p.keyInTemporalEase(k)), outE: easeOf(p.keyOutTemporalEase(k)), it: PROBE.interpName(p.keyInInterpolationType(k)), ot: PROBE.interpName(p.keyOutInterpolationType(k)) }); }
    return a;
  }
  function markers(m) { var a = [], k, v; for (k = 1; k <= m.numKeys; k++) { v = m.keyValue(k); a.push({ t: ex(m.keyTime(k)), comment: v.comment, duration: ex(v.duration) }); } return a; }
  function layerRead(l) {
    var o = { name: l.name, startTime: ex(l.startTime), inPoint: ex(l.inPoint), outPoint: ex(l.outPoint), stretch: ex(l.stretch) };
    o.markers = safe(function () { return markers(l.property("ADBE Marker")); });
    o.pos = safe(function () { return keys(l.property("ADBE Transform Group").property("ADBE Position")); });
    o.rot = safe(function () { return keys(l.property("ADBE Transform Group").property("ADBE Rotate Z")); });
    if (l.timeRemapEnabled) { o.remap = safe(function () { return keys(l.property("ADBE Time Remapping")); }); }
    return o;
  }
  function snap(c) {
    var o = { frameRate: ex(c.frameRate), frameDuration: ex(c.frameDuration), duration: ex(c.duration), workAreaStart: ex(c.workAreaStart), workAreaDuration: ex(c.workAreaDuration), displayStartTime: ex(c.displayStartTime), time: ex(c.time), compMarkers: markers(c.markerProperty), layers: [] }, i;
    for (i = 1; i <= c.numLayers; i++) { o.layers.push(safe(function () { return layerRead(c.layer(i)); })); }
    return o;
  }
  function find(name) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === name) { return app.project.item(i); } }
    return null;
  }
  function stage(key) {
    PROBE.add(key, { main: snap(find("main")), nested: snap(find("nested")), plain: snap(find("plain")) });
  }

  try {
    // The nested comp has keys of its own, and a rate of its own.
    var nested = app.project.items.addComp("nested", 200, 200, 1, 96 / 30, 30), inner = nested.layers.addSolid([0.5, 0.5, 0.5], "inner", 100, 100, 1);
    inner.property("ADBE Transform Group").property("ADBE Rotate Z").setValuesAtTimes([10 / 30, 40 / 30], [0, 90]);
    nested.markerProperty.setValueAtTime(15 / 30, new MarkerValue("nested marker"));
    // A comp at the same start whose rate does not change, as a control.
    var plain = app.project.items.addComp("plain", 400, 300, 1, 10, 30), p1 = plain.layers.addSolid([0.5, 0.5, 0.5], "control", 100, 100, 1);
    p1.property("ADBE Transform Group").property("ADBE Rotate Z").setValuesAtTimes([1, 46 / 30], [0, 90]);
    var main = app.project.items.addComp("main", 400, 300, 1, 10, 30);
    main.workAreaStart = 20 / 30;
    main.workAreaDuration = 200 / 30;
    main.time = 46 / 30;
    main.displayStartTime = 0;
    main.markerProperty.setValueAtTime(46 / 30, new MarkerValue("comp grid"));
    main.markerProperty.setValueAtTime(1.2345, new MarkerValue("comp off grid"));
    (function () {
      var CASES = [[100, 0.5], [200, 0.5], [50, 0.5], [133, 0.5], [-100, 9], [-200, 9.5]], i;
      for (i = 0; i < CASES.length; i++) {
        (function (S, T0) {
          var l = main.layers.addSolid([0.5, 0.5, 0.5], "s" + S, 100, 100, 1), pos = l.property("ADBE Transform Group").property("ADBE Position"), rot = l.property("ADBE Transform Group").property("ADBE Rotate Z"), ts = [1, 1.2345, 46 / 30, 67 / 30], k, n;
          l.stretch = S;
          l.startTime = T0;
          pos.setValuesAtTimes(ts, [[100, 100, 0], [140, 120, 0], [200, 180, 0], [320, 200, 0]]);
          rot.setValuesAtTimes(ts, [0, 30, 60, 90]);
          n = rot.numKeys;
          for (k = 1; k <= n; k++) {
            rot.setTemporalEaseAtKey(k, [new KeyframeEase(10, 40)], [new KeyframeEase(20, 60)]);
            pos.setTemporalEaseAtKey(k, [new KeyframeEase(30, 50)], [new KeyframeEase(40, 33)]);
          }
          l.property("ADBE Marker").setValueAtTime(46 / 30, new MarkerValue("layer grid"));
          l.property("ADBE Marker").setValueAtTime(1.2345, new MarkerValue("layer off grid"));
        })(CASES[i][0], CASES[i][1]);
      }
    })();
    var pre = main.layers.add(nested);
    pre.name = "remapped";
    pre.timeRemapEnabled = true;
    pre.property("ADBE Time Remapping").setValueAtTime(1, 2.2);
    pre.property("ADBE Time Remapping").setValueAtTime(1.2345, 0.77);
    pre.outPoint = 8;
    var pre2 = main.layers.add(nested);
    pre2.name = "plain_precomp";
    pre2.startTime = 46 / 30;

    stage("at_30");
    var RATES = [["to_60", 60], ["to_24", 24], ["to_2997", 29.97], ["back_to_30", 30]], r;
    for (r = 0; r < RATES.length; r++) {
      PROBE.add(RATES[r][0] + "_call", (function (fps) { return safe(function () { find("main").frameRate = fps; return "ok"; }); })(RATES[r][1]));
      stage(RATES[r][0]);
    }

    // The same with no save between: a 30 to 24 step on a fresh comp, read after reopen.
    (function () {
      var c = app.project.items.addComp("direct_24", 400, 300, 1, 10, 30), l = c.layers.addSolid([0.5, 0.5, 0.5], "d", 100, 100, 1);
      l.property("ADBE Transform Group").property("ADBE Rotate Z").setValuesAtTimes([1, 46 / 30, 1.2345], [0, 90, 45]);
      c.frameRate = 24;
    })();

    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    stage("reopened");
    PROBE.add("direct_24", snap(find("direct_24")));
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
