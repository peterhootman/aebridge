#include "evidence.jsx"
// p26_export_cost: where a large export spends its time. The ease matrix export ran far past a linear estimate from the section 7
// example, so each step of the export path is timed alone on a synthetic document at rising sizes. It stops raising a step once one
// size takes more than 15 s, so it cannot become a long run itself. Touches no comp. Run with `aeb probe run p26_export_cost`, alone.
(function () {
  PROBE.begin("p26_export_cost");
  var BUDGET = 15000;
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
    PROBE.attempt("stringify", function () {
      return rows("stringify", [250, 500, 1000, 2000, 4000], function (n) { return AEB.stringify(doc(n)).length; });
    });
    PROBE.attempt("exact_text", function () {
      return rows("exact", [2000, 4000, 8000], function (n) { var i, s = 0; for (i = 1; i <= n; i++) s += AEB.exactText(i / 7).length; return s; });
    });
    PROBE.attempt("chunk_text", function () {
      var base = "0123456789abcdefghijklmnopqrstuvwxyz", s = "", i;
      for (i = 0; i < 16; i++) base = base + base;
      return rows("chunk", [125000, 250000, 500000, 1000000, 2000000], function (n) { var t = base.substring(0, n); return AEB.evidence.chunk(t, 200).length; });
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
