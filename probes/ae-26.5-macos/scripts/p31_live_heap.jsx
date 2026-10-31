#include "evidence.jsx"
// p31_live_heap: does the walk and the serialization pay for objects that are merely alive? The exporter keeps the whole document in
// objects until it serializes, and serialize per layer rose 2.7 times from 100 to 366 layers, on a machine under load. So a fixed small
// job is timed with more and more objects alive, spread over lists of 500, so no single list is long. Then the same keys in one list of
// 4,000 and in 80 lists of 50. Touches no comp. Run with `aeb probe run p31_live_heap`, alone.
(function () {
  PROBE.begin("p31_live_heap");
  var BUDGET = 20000;
  function key(i) { return { t: i / 30, v: [i * 1.5, i * 0.25, 0], ae: { interpIn: "BEZIER", interpOut: "BEZIER", easeIn: [{ speed: AEB.exact(i / 7), influence: AEB.exact(100 / 6) }], easeOut: [{ speed: AEB.exact(i / 11), influence: AEB.exact(33.33) }], temporalContinuous: false, temporalAutoBezier: false } }; }
  function keys(n) { var a = [], i; for (i = 0; i < n; i++) a.push(key(i)); return a; }
  function fixed() {
    var d = { keys: keys(100) }, t0 = PROBE.now(), s = AEB.stringify(d).length, o = { a: 1, b: 2 }, i, c = 0, t1;
    t1 = PROBE.now();
    for (i = 0; i < 50000; i++) c += o.a;
    return [t1 - t0, PROBE.now() - t1, s];
  }
  try {
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/lib/aeb-stringify.jsx"));
    PROBE.attempt("alive", function () {
      var levels = [0, 25000, 50000, 100000, 200000], lists = [], cur = null, made = 0, out = [], i, t0, grow, r;
      for (i = 0; i < levels.length; i++) {
        t0 = PROBE.now();
        while (made < levels[i]) {
          if (!cur || cur.length >= 500) { cur = []; lists.push(cur); }
          cur.push({ a: made, b: [1, 2], c: "x" });
          made++;
        }
        grow = PROBE.now() - t0;
        $.gc();
        r = fixed();
        out.push([levels[i], grow, r[0], r[1], r[2]]);
        if (grow > BUDGET) break;
      }
      lists = null;
      return out;
    });
    $.gc();
    PROBE.attempt("one_list", function () { var d = { keys: keys(4000) }, t0 = PROBE.now(), n = AEB.stringify(d).length; return [PROBE.now() - t0, n]; });
    $.gc();
    PROBE.attempt("many_lists", function () {
      var d = { lists: [] }, i;
      for (i = 0; i < 80; i++) d.lists.push(keys(50));
      var t0 = PROBE.now(), n = AEB.stringify(d).length;
      return [PROBE.now() - t0, n];
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
