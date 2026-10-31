#include "evidence.jsx"
// p18_channel: the folder channel the way the matrix export really drives it, which p16 i did not: lib/aeb-evidence.jsx adds
// each folder, moves it under a parent, saves one .aep per part and removes the parent. 8,559 folders is three parts of 2,622
// and one of 693 (runtime.evidenceMaxBytes 524288 at 200 characters a folder). Run with `aeb probe run p18_channel`, alone.
// Also the COLOR value reading p17 b_values lost to a slip in that probe.
(function () {
  PROBE.begin("p18_channel");
  function E(s, i) { return new KeyframeEase(s, i); }
  function part(name, n, pad) {
    var r = { folders: n }, t0, i, f, parent, items = app.project.items;
    t0 = PROBE.now();
    parent = items.addFolder("AEB evidence");
    for (i = 0; i < n; i++) {
      f = items.addFolder("AEB:export:" + i + ":" + pad);
      f.parentFolder = parent;
      if (i === 599) r.ms_600 = PROBE.now() - t0;
      if (i === 1999) r.ms_2000 = PROBE.now() - t0;
    }
    r.ms_folders = PROBE.now() - t0;
    t0 = PROBE.now();
    app.project.save(new File(PROBE.outDir + "/" + name + ".aep"));
    r.ms_save = PROBE.now() - t0;
    r.bytes = new File(PROBE.outDir + "/" + name + ".aep").length;
    t0 = PROBE.now();
    parent.remove();
    r.ms_remove = PROBE.now() - t0;
    r.numItems_after = app.project.numItems;
    return r;
  }
  try {
    var comp = app.project.items.addComp("p18", 400, 300, 1, 2, 30);
    PROBE.attempt("color_value", function () {
      var sl = comp.layers.addShape(), g = sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      var fill = g.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill").property("ADBE Vector Fill Color");
      var third = 1 / 3, c;
      fill.setValue([third, 0.2, 0.7, 1]);
      c = fill.value;
      return { equal: [c[0] === third, c[1] === 0.2, c[2] === 0.7], float32_bits: [Math.abs(c[0] - 0.3333333432674408) < 1e-15, Math.abs(c[1] - 0.20000000298023224) < 1e-15], read15: [String(c[0]), String(c[1]), String(c[2])] };
    });
    PROBE.attempt("ramp", function () {
      var pad = "", sizes = [600, 2622, 2622, 2622, 693], out = [], k, t0 = PROBE.now();
      while (pad.length < 200) pad += "0123456789abcdef";
      pad = pad.substring(0, 200);
      for (k = 0; k < sizes.length; k++) out.push(part("p18_part" + k, sizes[k], pad));
      return { parts: out, ms_all: PROBE.now() - t0 };
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
