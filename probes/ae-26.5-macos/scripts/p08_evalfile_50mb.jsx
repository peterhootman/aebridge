#include "evidence.jsx"
(function () {
  PROBE.begin("p08_evalfile_50mb");
  var f = new File(PROBE.dataDir + "/payload_50mb.jsx"), r = { variant: "50mb", size: f.length };
  try {
    __DATA = null; var t0 = new Date().getTime(); $.evalFile(f); r.evalFile_ms = new Date().getTime() - t0;
    r.count = __DATA ? __DATA.count : null;
  } catch (e) { r.err = e.toString() + " line " + e.line; }
  __DATA = null;
  PROBE.add("evalFile", r);
  PROBE.end();
})();
