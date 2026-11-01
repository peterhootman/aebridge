#include "evidence.jsx"
// p39_played_cost: what the played tier would pay on the ease matrix before anything is built on it. Opens handoff/ease-matrix-40, walks every keyed
// property of every layer, and for each non-HOLD segment calls valueAtTime(t, false) at a quarter, a half and three quarters, against the same walk
// that only reads keyValue. It also reads whether valueAtTime is continuous inside a frame, which the fraction points rely on, on one eased scalar.
// Run with `aeb probe run p39_played_cost`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p39_played_cost");
  try {
    var f = new File("/Users/peterhootman/Apps_Claude/aebridge/handoff/ease-matrix-40/ease-matrix.aep");
    PROBE.add("project", f.fsName);
    app.open(f);
    var byType = {}, list = [], layers = 0, i, j;
    var walk = function (g) {
      var n, c;
      for (n = 1; n <= g.numProperties; n++) {
        c = g.property(n);
        if (c.propertyType === PropertyType.PROPERTY) {
          if (c.numKeys > 1 && c.propertyValueType !== PropertyValueType.TEXT_DOCUMENT && c.propertyValueType !== PropertyValueType.NO_VALUE && c.propertyValueType !== PropertyValueType.CUSTOM_VALUE) { list.push(c); }
        } else if (c.numProperties > 0) { walk(c); }
      }
    };
    $.hiresTimer;
    for (i = 1; i <= app.project.numItems; i++) {
      var it = app.project.item(i);
      if (!(it instanceof CompItem)) { continue; }
      for (j = 1; j <= it.numLayers; j++) { layers++; walk(it.layer(j)); }
    }
    PROBE.add("walk_ms", $.hiresTimer / 1000);
    PROBE.add("layers", layers);
    PROBE.add("tracks", list.length);
    var p, k, n, name, r, a, b, m, v, segs = 0, sampled = 0;
    for (i = 0; i < list.length; i++) {
      p = list[i];
      name = String(p.propertyValueType);
      r = byType[name];
      if (!r) { r = { tracks: 0, keys: 0, segs: 0, calls: 0, keyMs: 0, playMs: 0, longest: 0 }; byType[name] = r; }
      r.tracks++;
      n = p.numKeys;
      r.keys += n;
      if (n > r.longest) { r.longest = n; }
      $.hiresTimer;
      for (k = 1; k <= n; k++) { v = p.keyValue(k); }
      r.keyMs += $.hiresTimer / 1000;
      for (k = 1; k < n; k++) {
        if (p.keyOutInterpolationType(k) === KeyframeInterpolationType.HOLD) { continue; }
        a = p.keyTime(k); b = p.keyTime(k + 1);
        $.hiresTimer;
        v = p.valueAtTime(a + (b - a) * 0.25, false);
        v = p.valueAtTime(a + (b - a) * 0.5, false);
        v = p.valueAtTime(a + (b - a) * 0.75, false);
        r.playMs += $.hiresTimer / 1000;
        r.segs++; r.calls += 3; segs++; sampled += 3;
      }
    }
    PROBE.add("segments", segs);
    PROBE.add("calls", sampled);
    PROBE.add("byType", byType);
    // inside a frame: 21 readings over one frame of the first eased OneD track with two keys, and the same at a 1 ms step around the middle
    var q = null;
    for (i = 0; i < list.length && !q; i++) {
      if (list[i].numKeys === 2 && list[i].propertyValueType === PropertyValueType.OneD && list[i].keyOutInterpolationType(1) === KeyframeInterpolationType.BEZIER) { q = list[i]; }
    }
    if (q) {
      var rows = [];
      for (n = 0; n <= 20; n++) { rows.push(q.valueAtTime(q.keyTime(1) + 0.4 + n / 600, false)); }
      PROBE.add("subframe", { mn: q.matchName, layer: q.propertyGroup(q.propertyDepth).name, rows: rows });
    }
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
