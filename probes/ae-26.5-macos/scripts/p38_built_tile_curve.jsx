#include "evidence.jsx"
// p38_built_tile_curve: does a built bundle draw the curve its IR asks for on an effect's Point param? p37 measured what a speed means by hand; this reads
// Tile Center at every frame of handoff/lc-tile-curve-01 (or -02), a real script through the real build, on a shape, a text, a solid and a precomp layer.
// The JSON goes back to work/lc/p38.ts, which compares it with the IR's cubic. Run with `aeb probe run p38_built_tile_curve`, alone: it closes the open
// project unsaved.
(function () {
  PROBE.begin("p38_built_tile_curve");
  try {
    var f = new File("/Users/peterhootman/Apps_Claude/aebridge/handoff/lc-tile-curve-02/lc-tile-curve.aep");
    if (!f.exists) { f = new File("/Users/peterhootman/Apps_Claude/aebridge/handoff/lc-tile-curve-01/lc-tile-curve.aep"); }
    PROBE.add("project", f.fsName);
    app.open(f);
    var i, j, it, l, fx, p, n, rows;
    for (i = 1; i <= app.project.numItems; i++) {
      it = app.project.item(i);
      if (!(it instanceof CompItem)) { continue; }
      for (j = 1; j <= it.numLayers; j++) {
        l = it.layer(j);
        fx = l.property("ADBE Effect Parade");
        if (!fx || fx.numProperties === 0 || !fx.property("ADBE Tile")) { continue; }
        p = fx.property("ADBE Tile").property("ADBE Tile-0001");
        rows = [];
        for (n = 0; n <= 30; n++) { rows.push(p.valueAtTime(n / 30, false)); }
        PROBE.add("layer_" + l.name, { comp: it.name, height: it.height, keys: p.numKeys, out: p.keyOutTemporalEase(1)[0].speed, influence: p.keyOutTemporalEase(1)[0].influence, inSpeed: p.keyInTemporalEase(2)[0].speed, inInfluence: p.keyInTemporalEase(2)[0].influence, interp: p.keyOutInterpolationType(1), rows: rows });
      }
    }
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
