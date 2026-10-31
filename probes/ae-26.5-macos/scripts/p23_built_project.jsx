#include "evidence.jsx"
// p23_built_project: reads the Card opacity keys of a built project. The first live export read 32 for an in side the bundle
// writes as 31.999999999999996. Opens handoff/motion-example-01/motion-example.aep, reads, and closes it without saving; the
// result still comes back through the probe's own project. Run with `aeb probe run p23_built_project`, alone.
(function () {
  PROBE.begin("p23_built_project");
  function X(v) { return AEB.exactText(v); }
  try {
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-stringify.jsx"));
    var f = new File(PROBE.dataDir + "/../../../handoff/motion-example-01/motion-example.aep");
    PROBE.add("exists", f.exists);
    var out = {}, i, j, c, L, p, k;
    var pr = app.open(f);
    for (i = 1; i <= pr.numItems; i++) {
      c = pr.item(i);
      if (!(c instanceof CompItem)) continue;
      for (j = 1; j <= c.numLayers; j++) {
        L = c.layer(j);
        if (L.name.indexOf("Card") < 0) continue;
        p = L.property("ADBE Transform Group").property("ADBE Opacity");
        out[c.name + "/" + L.name] = { numKeys: p.numKeys, keys: [] };
        for (k = 1; k <= p.numKeys; k++) {
          out[c.name + "/" + L.name].keys.push({ t: X(p.keyTime(k)), v: X(p.keyValue(k)), inSpeed: X(p.keyInTemporalEase(k)[0].speed), inInf: X(p.keyInTemporalEase(k)[0].influence), outSpeed: X(p.keyOutTemporalEase(k)[0].speed), outInf: X(p.keyOutTemporalEase(k)[0].influence), inType: PROBE.interpName(p.keyInInterpolationType(k)), outType: PROBE.interpName(p.keyOutInterpolationType(k)) });
        }
      }
    }
    pr.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    PROBE.add("card", out);
    app.newProject();
    app.project.items.addFolder("p23");
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
