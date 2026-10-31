#include "evidence.jsx"
// p26_export_cost: where a large export spends its time, on synthetic data. The ease matrix export ran far past a linear estimate
// from the section 7 example, so each step of the export path is timed alone at rising sizes. It stops raising a step once one size
// takes more than BUDGET ms, so it cannot become a long run itself. Building the document and serializing it are timed apart, and
// heap_pressure asks whether allocating gets dearer with what is already alive, which no call count would show. Touches no comp.
// Run with `aeb probe run p26_export_cost`, alone. p27_walk_cost does the same on a built project.
(function () {
  PROBE.begin("p26_export_cost");
  var BUDGET = 12000;
  function key(i) { return { t: i / 30, v: [i * 1.5, i * 0.25, 0], ae: { interpIn: "BEZIER", interpOut: "BEZIER", easeIn: [{ speed: AEB.exact(i / 7), influence: AEB.exact(100 / 6) }], easeOut: [{ speed: AEB.exact(i / 11), influence: AEB.exact(33.33) }], temporalContinuous: false, temporalAutoBezier: false } }; }
  function doc(n) { var keys = [], i; for (i = 0; i < n; i++) keys.push(key(i)); return { name: "leaf", keys: keys }; }
  function rows(label, sizes, fn) {
    var o = [], i, t0, ms, r;
    for (i = 0; i < sizes.length; i++) {
      t0 = PROBE.now();
      r = fn(sizes[i]);
      ms = PROBE.now() - t0;
      o.push([sizes[i], ms, r]);
      if (ms > BUDGET) break;
    }
    return o;
  }
  try {
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-stringify.jsx"));
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-evidence.jsx"));
    PROBE.attempt("array_push", function () {
      return rows("push", [100000, 200000, 400000, 800000, 1600000], function (n) { var a = [], i; for (i = 0; i < n; i++) a.push("x"); return a.length; });
    });
    PROBE.attempt("array_join", function () {
      return rows("join", [100000, 200000, 400000, 800000], function (n) { var a = [], i; for (i = 0; i < n; i++) a[i] = "abc"; return a.join("").length; });
    });
    PROBE.attempt("doc_build", function () {
      return rows("build", [500, 1000, 2000, 4000, 8000, 16000], function (n) { return doc(n).keys.length; });
    });
    PROBE.attempt("stringify", function () {
      var o = [], sizes = [500, 1000, 2000, 4000, 8000, 16000], i, d, t0, t1, s;
      for (i = 0; i < sizes.length; i++) {
        t0 = PROBE.now();
        d = doc(sizes[i]);
        t1 = PROBE.now();
        s = AEB.stringify(d).length;
        o.push([sizes[i], t1 - t0, PROBE.now() - t1, s]);
        d = null;
        if (PROBE.now() - t0 > BUDGET) break;
      }
      return o;
    });
    PROBE.attempt("exact_text", function () {
      return rows("exact", [2000, 4000, 8000], function (n) { var i, s = 0; for (i = 1; i <= n; i++) s += AEB.exactText(i / 7).length; return s; });
    });
    PROBE.attempt("chunk_text", function () {
      var base = "0123456789abcdefghijklmnopqrstuvwxyz", i;
      for (i = 0; i < 16; i++) base = base + base;
      return rows("chunk", [125000, 250000, 500000, 1000000, 2000000], function (n) { var t = base.substring(0, n); return AEB.evidence.chunk(t, 200).length; });
    });
    PROBE.attempt("string_access", function () {
      var base = "0123456789abcdefghijklmnopqrstuvwxyz", o = [], sizes = [36, 36864, 2359296], i, j, s, t0, c = 0, m = 200000;
      for (i = 0; i < 16; i++) base = base + base;
      for (i = 0; i < sizes.length; i++) {
        s = base.substring(0, sizes[i]);
        t0 = PROBE.now();
        for (j = 0; j < m; j++) c += s.charCodeAt(j % s.length);
        o.push([sizes[i], m, PROBE.now() - t0]);
      }
      return o;
    });
    PROBE.attempt("string_append", function () {
      return rows("append", [100000, 200000, 400000, 800000], function (n) { var s = "", i; for (i = 0; i < n; i++) s += "ab"; return s.length; });
    });
    // Does a fixed amount of allocation get dearer with the objects already alive?
    PROBE.attempt("heap_pressure", function () {
      var keep = [], levels = [0, 50000, 100000, 200000, 400000, 800000], o = [], i, j, t0, grow, m = 20000, tmp, dropped, kept, gc;
      for (i = 0; i < levels.length; i++) {
        t0 = PROBE.now();
        while (keep.length < levels[i]) keep.push({ a: keep.length, b: [1, 2] });
        grow = PROBE.now() - t0;
        t0 = PROBE.now();
        for (j = 0; j < m; j++) tmp = { a: j, b: [1, 2] };
        dropped = PROBE.now() - t0;
        t0 = PROBE.now();
        for (j = 0; j < m; j++) tmp = String(j) + "x";
        kept = PROBE.now() - t0;
        t0 = PROBE.now();
        $.gc();
        gc = PROBE.now() - t0;
        o.push([levels[i], grow, dropped, kept, gc]);
        if (grow > BUDGET || dropped > BUDGET) break;
      }
      keep = null;
      return o;
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
