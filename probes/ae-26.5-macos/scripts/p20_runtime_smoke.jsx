#include "evidence.jsx"
// p20_runtime_smoke: what p16 to p19 changed in the runtime, run on AE before any bundle does: the shipped lib/aeb-stringify.jsx
// evaluated in the engine, the exact call sequence of AEB.parkKey and AEB.writeKeys on time remap, and canSetExpression on a keyed
// animator property, which is what the exporter filters on. Run after node scripts/build-runtime.mjs, with
// `aeb probe run p20_runtime_smoke`, alone.
(function () {
  PROBE.begin("p20_runtime_smoke");
  function keys(tr) {
    var o = [], k;
    for (k = 1; k <= tr.numKeys; k++) o.push([String(tr.keyTime(k)), String(tr.keyValue(k)), PROBE.interpName(tr.keyInInterpolationType(k)), PROBE.interpName(tr.keyOutInterpolationType(k))]);
    return o;
  }
  // AEB.parkKey and the two lines of AEB.writeKeys around it, in the order they run
  function park(p, times) {
    var free, i;
    while (p.numKeys > 1) p.removeKey(p.numKeys);
    free = p.keyTime(1) + 1;
    for (i = 0; i < times.length; i++) if (times[i] >= free) free = times[i] + 1;
    p.setValueAtTime(free, p.keyValue(1));
    p.removeKey(1);
  }
  function remap(comp, name, times, values) {
    var l = comp.layers.add(app.project.items.addComp("p20 " + name, 100, 100, 1, 3, 30)), tr, r = {};
    l.timeRemapEnabled = true;
    tr = l.property("ADBE Time Remapping");
    park(tr, times);
    r.parked = keys(tr);
    tr.setValuesAtTimes(times, values);
    tr.removeKey(tr.numKeys);
    r.written = keys(tr);
    r.enabled = l.timeRemapEnabled;
    r.numKeys = tr.numKeys;
    r.first_ease = PROBE.ease(tr.keyOutTemporalEase(1));
    return r;
  }
  try {
    var comp = app.project.items.addComp("p20", 400, 300, 1, 2, 30);
    PROBE.attempt("exact_writer", function () {
      $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-stringify.jsx"));
      var sample = [], i, v = 8.333333333333334, t0;
      for (i = 1; i <= 16; i++) sample.push(AEB.exactText(i * i * 0.0137 + i / 7));
      t0 = PROBE.now();
      for (i = 1; i <= 1000; i++) AEB.exactText(i * i * 0.0137 + i / 7);
      return {
        third: AEB.exactText(1 / 3),
        speed: AEB.stringify({ speed: AEB.exact(v), influence: AEB.exact(100 / 6), v: v, a: [AEB.exact(0), AEB.exact(12.5), AEB.exact(-3.25)] }),
        sample: sample,
        ms_per_1000: PROBE.now() - t0
      };
    });
    PROBE.attempt("remap_key_at_zero", function () { return remap(comp, "a", [0, 0.5, 1], [0, 0.5, 1.5]); });
    PROBE.attempt("remap_no_key_at_zero", function () { return remap(comp, "b", [0.5, 1], [0, 2]); });
    PROBE.attempt("remap_at_comp_end", function () { return remap(comp, "c", [0, comp.duration], [0, 1]); });
    PROBE.attempt("remap_past_the_old_keys", function () { return remap(comp, "d", [1, 5], [0, 3]); });
    PROBE.attempt("remap_static", function () {
      var l = comp.layers.add(app.project.items.addComp("p20 e", 100, 100, 1, 3, 30)), tr;
      l.timeRemapEnabled = true;
      tr = l.property("ADBE Time Remapping");
      while (tr.numKeys > 1) tr.removeKey(tr.numKeys);
      tr.setValueAtKey(1, 1.5);
      return { keys: keys(tr), enabled: l.timeRemapEnabled, valueAt2: tr.valueAtTime(2, false) };
    });
    PROBE.attempt("animator_filter", function () {
      var tl = comp.layers.addText("Keyed"), an = tl.property("ADBE Text Properties").property("ADBE Text Animators").addProperty("ADBE Text Animator"), props, i, kept = [], tr;
      an.property("ADBE Text Selectors").addProperty("ADBE Text Selector");
      props = tl.property("ADBE Text Properties").property("ADBE Text Animators").property(1).property("ADBE Text Animator Properties");
      props.addProperty("ADBE Text Tracking Amount");
      props.addProperty("ADBE Text Fill Color");
      props = tl.property("ADBE Text Properties").property("ADBE Text Animators").property(1).property("ADBE Text Animator Properties");
      tr = props.property("ADBE Text Tracking Amount");
      tr.setValuesAtTimes([0, 1], [200, 0]);
      for (i = 1; i <= props.numProperties; i++) if (props.property(i).canSetExpression === true) kept.push(props.property(i).matchName);
      return { kept: kept, numKeys: tr.numKeys };
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
