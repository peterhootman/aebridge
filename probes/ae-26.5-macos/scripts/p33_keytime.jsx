#include "evidence.jsx"
// p33_keytime: what a key's time is. p04 read 666.66669921875 for frame 20000 at 30 fps and p17 read doubles near 1 s, so neither float32
// nor a plain double fits. This writes keys at frame/fps on each rate, on a low and a high run of frames, reads keyTime, and asks which
// tick each time sits on, for the time scales the p04 numbers point at. Run with `aeb probe run p33_keytime`, alone: it closes the open
// project unsaved.
(function () {
  PROBE.begin("p33_keytime");
  try {
    var rates = [29.97, 23.976, 59.94, 30, 24, 60, 25];
    var runs = [[0, 4000, 1], [15000, 4000, 1], [0, 2500, 8]];
    var r, run, i, n, f;
    for (r = 0; r < rates.length; r++) {
      var fps = rates[r], out = {};
      var comp = app.project.items.addComp("t_" + fps, 100, 100, 1, 20010 / fps, fps);
      out.frameRate = comp.frameRate;
      out.frameDuration = comp.frameDuration;
      var layer = comp.layers.addSolid([1, 1, 1], "s", 100, 100, 1);
      var scales = [fps * 1024, fps * 1000, 2997000, 30000, 24000, 48000, 60000, 23976, 29970, 720000, 705600000];
      for (run = 0; run < runs.length; run++) {
        var rs = runs[run], times = [], vals = [], t0 = PROBE.now();
        var p = layer.property("ADBE Transform Group").property(run === 0 ? "ADBE Opacity" : (run === 1 ? "ADBE Rotate Z" : "ADBE Position_0"));
        if (run === 2) { layer.property("ADBE Transform Group").property("ADBE Position").dimensionsSeparated = true; p = layer.property("ADBE Transform Group").property("ADBE Position_0"); }
        n = rs[1];
        for (i = 0; i < n; i++) { f = rs[0] + i * rs[2]; times.push(f / fps); vals.push(i % 90); }
        p.setValuesAtTimes(times, vals);
        var offs = {}, firstOff = [], onGrid = [], s, worst = 0, sample = [];
        for (s = 0; s < scales.length; s++) onGrid.push(0);
        for (i = 1; i <= p.numKeys; i++) {
          var kt = p.keyTime(i);
          f = rs[0] + (i - 1) * rs[2];
          var dev = kt - f / fps;
          if (Math.abs(dev) > Math.abs(worst)) worst = dev;
          for (s = 0; s < scales.length; s++) { var q = kt * scales[s]; if (Math.abs(q - Math.round(q)) < 1e-5) onGrid[s]++; }
          var q0 = kt * fps * 1024, d0 = Math.round((kt - f / fps) * fps * 1024 * 1000) / 1000;
          offs[String(d0)] = (offs[String(d0)] || 0) + 1;
          if (d0 !== 0 && firstOff.length < 12) firstOff.push([f, String(kt), d0]);
          if (i === 2 || i === 31 || i === 1001 || i === p.numKeys) sample.push([f, String(kt), String(f / fps)]);
        }
        out["run" + run] = { n: p.numKeys, ms: PROBE.now() - t0, worst: worst, onGrid: onGrid, scales: scales, ticksOff1024: offs, firstOff: firstOff, sample: sample };
      }
      PROBE.add("fps_" + fps, out);
    }
    // Past 512 s the tick shows. The same read on each doubling of the time, to 8192 s, and off a frame below 512 s.
    var deep = [29.97, 30, 24, 60, 59.94], d, o, edges = [256, 512, 1024, 2048, 4096, 8192];
    for (d = 0; d < deep.length; d++) {
      fps = deep[d];
      var c3 = app.project.items.addComp("deep_" + fps, 100, 100, 1, 10000, fps);
      var l3 = c3.layers.addSolid([1, 1, 1], "s", 100, 100, 1);
      var slot = ["ADBE Opacity", "ADBE Rotate Z", "ADBE Position_0", "ADBE Position_1", "ADBE Scale", "ADBE Anchor Point"];
      l3.property("ADBE Transform Group").property("ADBE Position").dimensionsSeparated = true;
      var res = {};
      for (o = 0; o < edges.length; o++) {
        var q2 = l3.property("ADBE Transform Group").property(slot[o]), start = Math.ceil(edges[o] * fps) + 1, ts = [], vs = [];
        for (i = 0; i < 1000; i++) {
          ts.push((start + i * 7) / fps);
          vs.push(o < 4 ? i % 90 : [i % 90, i % 90, 0]);
        }
        q2.setValuesAtTimes(ts, vs);
        var w2 = 0, hist = {}, nn = q2.numKeys;
        for (i = 1; i <= nn; i++) {
          var dv = q2.keyTime(i) - ts[i - 1];
          if (Math.abs(dv) > Math.abs(w2)) w2 = dv;
          var bin = String(Math.round(dv * 1e7) / 1e7);
          hist[bin] = (hist[bin] || 0) + 1;
        }
        res["from_" + edges[o]] = { n: nn, worst: w2, hist: hist };
      }
      PROBE.add("deep_" + fps, res);
    }
    var c4 = app.project.items.addComp("off", 100, 100, 1, 100, 30);
    var o4 = c4.layers.addSolid([1, 1, 1], "s", 100, 100, 1).property("ADBE Transform Group").property("ADBE Opacity");
    var given = [0.0123456789, 0.1234567891, 1.23456789012345, 12.3456789012345, 76.54321098765];
    o4.setValuesAtTimes(given, [0, 1, 2, 3, 4]);
    var read = [];
    for (i = 1; i <= 5; i++) read.push([String(given[i - 1]), String(o4.keyTime(i)), o4.keyTime(i) - given[i - 1]]);
    PROBE.add("off_frame", read);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
