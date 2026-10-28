#include "evidence.jsx"
(function () {
  PROBE.begin("p08_eval_5mb_oneline");
  var f = new File(PROBE.dataDir + "/payload_5mb_oneline.jsx"), r = { variant: "5mb_oneline", size: f.length };
  try {
    var t0 = new Date().getTime(); f.encoding = "UTF-8"; f.open("r"); var src = f.read(); f.close();
    r.read_ms = new Date().getTime() - t0; r.srcLen = src.length;
    __DATA = null; var t1 = new Date().getTime(); eval(src); r.eval_ms = new Date().getTime() - t1;
    r.count = __DATA ? __DATA.count : null; r.vertsLen = __DATA ? __DATA.vertices.length : null;
  } catch (e) { r.err = e.toString() + " line " + e.line; }
  __DATA = null; src = null;
  PROBE.add("evalRead", r);
  PROBE.end();
})();
