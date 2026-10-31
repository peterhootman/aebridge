#include "evidence.jsx"
// p24_chunk: every speed and influence of a real data chunk as the engine holds it after AEB.loadChunks' own read and eval. p21
// parsed the same digits in an array; this is the chunk, by the runtime's path. Reads handoff/motion-example-01. Touches no comp.
// Run with `aeb probe run p24_chunk`, alone.
(function () {
  PROBE.begin("p24_chunk");
  function evalChunk(aebChunkText, aebChunkVar) { eval(aebChunkText); return eval(aebChunkVar); }
  try {
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-stringify.jsx"));
    PROBE.attempt("chunk", function () {
      var f = new File(PROBE.dataDir + "/../../../handoff/motion-example-01/motion-example.data.01.jsx"), text, chunk, o = [], stack, x, k, i;
      f.encoding = "UTF-8"; f.open("r"); text = f.read(); f.close();
      chunk = evalChunk(text, "AEB_DATA_01");
      stack = [chunk];
      while (stack.length) {
        x = stack.pop();
        if (x === null || typeof x !== "object") continue;
        if (typeof x.speed === "number" && typeof x.influence === "number") { o.push(AEB.exactText(x.speed) + " " + AEB.exactText(x.influence)); continue; }
        if (x instanceof Array) { for (i = 0; i < x.length; i++) stack.push(x[i]); }
        else { for (k in x) { if (x.hasOwnProperty(k)) stack.push(x[k]); } }
      }
      return { pairs: o, bytes: text.length };
    });
    PROBE.attempt("variants", function () {
      var o = {}, s = "31.999999999999996", v;
      o.bare = AEB.exactText(eval(s));
      o.paren = AEB.exactText(eval("(" + s + ")"));
      o.objInArray = AEB.exactText(eval("([{\"influence\":" + s + "}])")[0].influence);
      o.varStatement = (function () { eval("var q = {\"a\":[{\"speed\":0,\"influence\":" + s + "}]};"); return AEB.exactText(q.a[0].influence); })();
      v = eval("({\"speed\":0,\"influence\":31.999999999999996})");
      o.objectPair = AEB.exactText(v.influence);
      v = new KeyframeEase(0, eval(s));
      o.easeHolds = AEB.exactText(v.influence);
      o.numberCall = AEB.exactText(Number(eval(s)));
      o.clampLike = AEB.exactText(Number(eval(s)) > 100 ? 100 : Number(eval(s)));
      return o;
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
