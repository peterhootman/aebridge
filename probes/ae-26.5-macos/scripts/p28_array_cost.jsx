#include "evidence.jsx"
// p28_array_cost: what p26 could not separate. p26 stopped at its first size on every array step, so this asks at small sizes what
// grows with what: push, indexed writes, .length and join, apart. Then it compares AEB.stringify before and after it stopped keeping
// every token in one array (the old one from handoff/ease-matrix-01/lib, at sizes it can finish), and runs the new one on the real
// walk of the built matrix at rising sizes. Each step stops at BUDGET ms and each is preceded by $.gc(), since one step's garbage
// could otherwise be billed to the next. Closes the handoff project without saving. Run with `aeb probe run p28_array_cost`, alone.
(function () {
  PROBE.begin("p28_array_cost");
  var BUDGET = 10000;
  function fill(n) { var a = [], i; for (i = 0; i < n; i++) a[i] = "abc"; return a; }
  function rows(sizes, fn) {
    var o = [], i, t0, ms, r;
    for (i = 0; i < sizes.length; i++) {
      $.gc();
      t0 = PROBE.now();
      r = fn(sizes[i]);
      ms = PROBE.now() - t0;
      o.push([sizes[i], ms, r]);
      if (ms > BUDGET) break;
    }
    return o;
  }
  function key(i) { return { t: i / 30, v: [i * 1.5, i * 0.25, 0], ae: { interpIn: "BEZIER", interpOut: "BEZIER", easeIn: [{ speed: AEB.exact(i / 7), influence: AEB.exact(100 / 6) }], easeOut: [{ speed: AEB.exact(i / 11), influence: AEB.exact(33.33) }], temporalContinuous: false, temporalAutoBezier: false } }; }
  function doc(n) { var keys = [], i; for (i = 0; i < n; i++) keys.push(key(i)); return { name: "leaf", keys: keys }; }
  try {
    $.global.AEB_EXPORT_DEFER = true;
    $.evalFile(new File(PROBE.dataDir + "/../../../handoff/ease-matrix-01/lib/aeb-stringify.jsx"));
    var oldStringify = AEB.stringify;
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/lib/aeb-stringify.jsx"));
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-evidence.jsx"));
    PROBE.attempt("push", function () { return rows([5000, 10000, 20000, 40000], function (n) { var a = [], i; for (i = 0; i < n; i++) a.push("x"); return a.length; }); });
    PROBE.attempt("index_write", function () { return rows([5000, 10000, 20000, 40000], function (n) { return fill(n).length; }); });
    PROBE.attempt("preallocated", function () { return rows([5000, 10000, 20000, 40000], function (n) { var a = new Array(n), i; for (i = 0; i < n; i++) a[i] = "abc"; return a.length; }); });
    PROBE.attempt("object_as_list", function () { return rows([5000, 10000, 20000, 40000], function (n) { var a = {}, i; for (i = 0; i < n; i++) a["k" + i] = "abc"; return i; }); });
    PROBE.attempt("length_read", function () { var a = fill(20000), i, t0 = PROBE.now(), s = 0; for (i = 0; i < 2000; i++) s += a.length; return [20000, 2000, PROBE.now() - t0]; });
    PROBE.attempt("index_read", function () { var a = fill(20000), i, t0 = PROBE.now(), s = 0; for (i = 0; i < 20000; i++) s += a[i].length; return [20000, 20000, PROBE.now() - t0]; });
    PROBE.attempt("join_small", function () { var o = [], sizes = [5000, 10000, 20000, 40000], i, a, t0, ms; for (i = 0; i < sizes.length; i++) { $.gc(); a = fill(sizes[i]); t0 = PROBE.now(); a.join(""); ms = PROBE.now() - t0; o.push([sizes[i], ms]); a = null; if (ms > BUDGET) break; } return o; });
    PROBE.attempt("join_blocks", function () {
      var base = "0123456789abcdef", o = [], i, a, t0, j;
      for (i = 0; i < 8; i++) base = base + base;
      for (i = 0; i < 2; i++) {
        a = [];
        for (j = 0; j < (i ? 5000 : 500); j++) a.push(i ? base.substring(0, 400) : base.substring(0, 4096));
        t0 = PROBE.now();
        j = a.join("").length;
        o.push([a.length, j, PROBE.now() - t0]);
      }
      return o;
    });
    PROBE.attempt("short_append", function () { return rows([100000, 200000, 400000], function (n) { var s = "", i, parts = []; for (i = 0; i < n; i++) { s += "ab"; if (s.length >= 4096) { parts.push(s); s = ""; } } return parts.length; }); });
    PROBE.attempt("quote", function () { var t0 = PROBE.now(), i; for (i = 0; i < 20000; i++) AEB.quote("temporalContinuous"); return [20000, PROBE.now() - t0]; });
    PROBE.attempt("call", function () { function f(x) { return x; } var t0 = PROBE.now(), i, s = 0; for (i = 0; i < 100000; i++) s = f(i); return [100000, PROBE.now() - t0]; });
    PROBE.attempt("exact_object", function () { var t0 = PROBE.now(), i, s; for (i = 0; i < 20000; i++) s = AEB.exact(i); return [20000, PROBE.now() - t0]; });
    PROBE.attempt("crc32", function () { var base = "0123456789abcdef", i, t0; for (i = 0; i < 15; i++) base = base + base; t0 = PROBE.now(); AEB.crc32(base.substring(0, 250000)); return [250000, PROBE.now() - t0]; });
    PROBE.attempt("stringify_old", function () { return rows([250, 500, 1000], function (n) { var d = doc(n), t0 = PROBE.now(), s = oldStringify(d).length; return [PROBE.now() - t0, s]; }); });
    PROBE.attempt("stringify_new", function () { return rows([250, 500, 1000, 2000, 4000, 8000], function (n) { var d = doc(n), t0 = PROBE.now(), s = AEB.stringify(d).length; return [PROBE.now() - t0, s]; }); });
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/aeb-export.jsx"));
    var f = new File(PROBE.dataDir + "/../../../handoff/ease-matrix-01/ease-matrix.aep");
    var pr = app.open(f), comp = null, i, c;
    for (i = 1; i <= pr.numItems; i++) { c = pr.item(i); if (c instanceof CompItem && (!comp || c.numLayers > comp.numLayers)) comp = c; }
    var ctx = AEB.X.newContext();
    ctx.caps = AEB.X.caps();
    var tokens = [], ids = [], n = comp.numLayers, keep = [], layer, e, t0;
    for (i = 1; i <= n; i++) { ids[i] = AEB.X.tokenize(ctx, comp.layer(i)); tokens[i] = ids[i].token; }
    ctx.currentTokens = tokens;
    t0 = PROBE.now();
    for (i = 1; i <= n; i++) {
      layer = comp.layer(i);
      keep.push({ identity: { token: ids[i].token, layerId: AEB.X.layerId(layer), name: String(layer.name), comment: ids[i].comment }, flags: AEB.X.flags(ctx, layer, tokens), props: AEB.X.readProps(ctx, layer), source: AEB.X.layerSource(layer) });
    }
    PROBE.add("walk_ms", PROBE.now() - t0);
    PROBE.attempt("stringify_real", function () {
      return rows([40, 100, 200, 366], function (m) { var t1 = PROBE.now(), s = AEB.stringify(keep.slice(0, m)), ms = PROBE.now() - t1; return [ms, s.length, AEB.crc32(s.substring(0, 100000))]; });
    });
    keep = null;
    pr.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.newProject();
    app.project.items.addFolder("p28");
  } catch (e2) { PROBE.err("main", e2); }
  try { $.global.AEB_EXPORT_DEFER = false; } catch (e3) { }
  PROBE.end();
})();
