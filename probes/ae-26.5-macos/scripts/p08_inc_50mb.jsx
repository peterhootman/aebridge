#include "evidence.jsx"
#include "../data/payload_50mb.jsx"
(function () {
  PROBE.begin("p08_inc_50mb");
  var r = { variant: "50mb" };
  try { r.count = (typeof __DATA !== "undefined" && __DATA) ? __DATA.count : "no __DATA"; } catch (e) { r.err = e.toString(); }
  PROBE.add("include", r);
  try { __DATA = null; } catch (e) {}
  PROBE.end();
})();
