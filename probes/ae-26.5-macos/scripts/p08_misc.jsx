#include "evidence.jsx"
(function () {
  PROBE.begin("p08_misc");
  try {
    var depth = 0, err = null;
    function rec(n) { depth = n; rec(n + 1); }
    try { rec(1); } catch (e) { err = e.toString(); }
    PROBE.add("recursion_plain", { depth: depth, error: err });
    depth = 0; err = null;
    function rec2(n, a, b, c) { depth = n; var x = [n, a, b, c], y = { k: n }; rec2(n + 1, x, y, String(n)); }
    try { rec2(1, 0, 0, 0); } catch (e) { err = e.toString(); }
    PROBE.add("recursion_withLocals", { depth: depth, error: err });
    PROBE.add("after_overflow_ok", (function () { var s = 0; for (var i = 0; i < 1000; i++) s += i; return s; })());
    var big = "var __S = \""; for (var i = 0; i < 70000; i++) big += "a"; big += "\";";
    try { eval(big); PROBE.add("eval_oneline_string_70k", __S.length); } catch (e) { PROBE.add("eval_oneline_string_70k", "ERR " + e.toString()); }
    big = "var __S2 = \""; for (var j = 0; j < 300000; j++) big += "b"; big += "\";";
    try { eval(big); PROBE.add("eval_oneline_string_300k", __S2.length); } catch (e) { PROBE.add("eval_oneline_string_300k", "ERR " + e.toString()); }
    var arr = "var __A = ["; for (var k = 0; k < 100000; k++) arr += k + ","; arr += "0];";
    try { eval(arr); PROBE.add("eval_oneline_array_100k", { len: __A.length, chars: arr.length }); } catch (e) { PROBE.add("eval_oneline_array_100k", "ERR " + e.toString()); }
    // trailing comma / getter syntax acceptance (runtime eval, so no dialog)
    PROBE.add("trailing_comma_object", (function () { try { return eval("({a:1" + "," + "})").a; } catch (e) { return "ERR " + e.toString(); } })());
    PROBE.add("trailing_comma_array", (function () { try { return eval("[1,2" + "," + "]").length; } catch (e) { return "ERR " + e.toString(); } })());
    PROBE.add("hiresTimer_type", typeof $.hiresTimer);
    PROBE.add("memCache", (function () { try { return $.memCache; } catch (e) { return "n/a"; } })());
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
