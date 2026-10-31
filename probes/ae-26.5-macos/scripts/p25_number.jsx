#include "evidence.jsx"
// p25_number: which ExtendScript operations change a number that is already a number. p24 found Number(31.999999999999996) is 32.
// Each row prints the double through AEB.exactText. Touches no comp. Run with `aeb probe run p25_number`, alone.
(function () {
  PROBE.begin("p25_number");
  function X(v) { return AEB.exactText(v); }
  function ulp(v) { var e = Math.floor(Math.log(Math.abs(v)) / Math.LN2); while (Math.pow(2, e + 1) <= Math.abs(v)) e++; while (Math.pow(2, e) > Math.abs(v)) e--; return Math.pow(2, e - 52); }
  try {
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-stringify.jsx"));
    PROBE.attempt("ops", function () {
      var v = 32 - Math.pow(2, -48), o = {};
      o.identity = X(v); o.Number = X(Number(v)); o.plus = X(+v); o.times1 = X(v * 1); o.plus0 = X(v + 0); o.or0 = X(v || 0); o.abs = X(Math.abs(v));
      o.max = X(Math.max(v, 0)); o.min = X(Math.min(v, 100)); o.parseFloat = X(parseFloat(v)); o.ternary = X(v > 100 ? 100 : v); o.neg = X(-(-v)); o.stored = X([v][0]);
      o.objectNumber = X(new Number(v).valueOf()); o.valueOf = X(v.valueOf());
      return o;
    });
    PROBE.attempt("near_integers", function () {
      var ints = [1, 2, 3, 7, 10, 11, 16, 22, 32, 33, 45, 64, 100, 255, 300, 1000, 1023, 4096, 65536, 100000, 1000000, 1e9, 1e12, 0.5, 0.25, 1.5, 8.25], rows = [], i, k, n, u, a, b;
      for (i = 0; i < ints.length; i++) {
        n = ints[i];
        u = ulp(n);
        for (k = 1; k <= 64; k = k * 2) {
          a = n + k * u; b = n - k * u;
          rows.push([X(n), k, X(a), X(Number(a)), X(b), X(Number(b))]);
        }
      }
      return { rows: rows };
    });
    PROBE.attempt("sample", function () {
      var moved = [], i, v, n = 20000, c = 0, w;
      for (i = 1; i <= n; i++) {
        v = i * i * 0.0137 + i / 7;
        w = Number(v);
        if (w !== v) { c++; if (moved.length < 40) moved.push([X(v), X(w), String(v)]); }
      }
      return { n: n, changed: c, moved: moved };
    });
    PROBE.attempt("decimals", function () {
      var s = [0.1 + 0.2, 1.1 + 2.2, 33.33 + 3e-14, 16.666666666666668, 0.1 + 0.7, 4.35 * 100, 1.15 * 100, 0.07 * 100, 2.675 * 100, 8.333333333333334, 1 / 3, 2 / 3, 100 / 6, 1e21 + 1, 1e15 + 0.5, 1e14 + 0.5, 1e-7 + 1e-23, 123456789012345.6], rows = [], i;
      for (i = 0; i < s.length; i++) rows.push([X(s[i]), X(Number(s[i])), String(s[i])]);
      return { rows: rows };
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
