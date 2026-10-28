#include "evidence.jsx"
#include "../data/payload_5mb.jsx"
(function () {
  PROBE.begin("p08_inc_5mb");
  var r = { variant: "5mb" };
  try { r.count = (typeof __DATA !== "undefined" && __DATA) ? __DATA.count : "no __DATA"; } catch (e) { r.err = e.toString(); }
  PROBE.add("include", r);
  try { __DATA = null; } catch (e) {}
  PROBE.end();
})();
