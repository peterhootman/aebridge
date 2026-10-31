#include "evidence.jsx"
// p27_walk_cost: what the exporter's walk costs on a built project, the ease matrix of handoff/ease-matrix-01. p26 times the steps
// that need no comp; this times the object model. It opens the saved project, walks the big comp with the real exporter's functions
// for at most WALK_BUDGET ms, recording each layer's steps, then times single calls at both ends of the layer stack. Saves nothing
// back over the handoff; closes that project without saving and reports through its own. Run with `aeb probe run p27_walk_cost`, alone.
(function () {
  PROBE.begin("p27_walk_cost");
  var WALK_BUDGET = 60000;
  function time(fn, n) { var t0 = PROBE.now(), i; for (i = 0; i < n; i++) fn(); return (PROBE.now() - t0) / n; }
  try {
    $.global.AEB_EXPORT_DEFER = true;
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-stringify.jsx"));
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/lib/aeb-evidence.jsx"));
    $.evalFile(new File(PROBE.dataDir + "/../../../runtime/dist/aeb-export.jsx"));
    var f = new File(PROBE.dataDir + "/../../../handoff/ease-matrix-01/ease-matrix.aep");
    PROBE.add("exists", f.exists);
    var t0 = PROBE.now(), pr = app.open(f);
    PROBE.add("open_ms", PROBE.now() - t0);
    var comp = null, i, c;
    for (i = 1; i <= pr.numItems; i++) { c = pr.item(i); if (c instanceof CompItem && (!comp || c.numLayers > comp.numLayers)) comp = c; }
    PROBE.add("comp", [comp.name, comp.numLayers]);
    var ctx = AEB.X.newContext();
    ctx.caps = AEB.X.caps();
    var tokens = [], ids = [], n = comp.numLayers;
    t0 = PROBE.now();
    for (i = 1; i <= n; i++) { ids[i] = AEB.X.tokenize(ctx, comp.layer(i)); tokens[i] = ids[i].token; }
    PROBE.add("tokenize_ms", PROBE.now() - t0);
    ctx.currentTokens = tokens;
    var rows = [], keep = [], layer, t1, t2, t3, t4, t5, e, start = PROBE.now();
    for (i = 1; i <= n; i++) {
      t1 = PROBE.now();
      layer = comp.layer(i);
      t2 = PROBE.now();
      e = { identity: { token: ids[i].token, layerId: AEB.X.layerId(layer), name: String(layer.name), comment: ids[i].comment }, flags: AEB.X.flags(ctx, layer, tokens) };
      t3 = PROBE.now();
      var keys0 = ctx.keyCount, props0 = ctx.propCount;
      e.props = AEB.X.readProps(ctx, layer);
      t4 = PROBE.now();
      e.source = AEB.X.layerSource(layer);
      t5 = PROBE.now();
      keep.push(e);
      rows.push([i, String(layer.matchName).substring(5, 9), t2 - t1, t3 - t2, t4 - t3, t5 - t4, ctx.propCount - props0, ctx.keyCount - keys0]);
      if (t5 - start > WALK_BUDGET) break;
    }
    PROBE.add("walk_rows", rows);
    PROBE.add("walk_totals", { layers: rows.length, ms: PROBE.now() - start, props: ctx.propCount, keys: ctx.keyCount });
    keep = null;
    var which = [1, Math.floor(n / 2), n], micro = [], L, T, a, p, m;
    for (i = 0; i < which.length; i++) {
      m = which[i];
      L = comp.layer(m);
      T = L.property("ADBE Transform Group");
      a = T.property("ADBE Anchor Point");
      micro.push({ layer: m,
        comp_layer: time(function () { return comp.layer(m); }, 300),
        by_name: time(function () { return L.property("ADBE Transform Group"); }, 300),
        by_index: time(function () { return T.property(1); }, 300),
        num_props: time(function () { return T.numProperties; }, 300),
        match_name: time(function () { return a.matchName; }, 300),
        prop_type: time(function () { return a.propertyType; }, 300),
        value_type: time(function () { return a.propertyValueType; }, 300),
        value: time(function () { return a.value; }, 300),
        num_keys: time(function () { return a.numKeys; }, 300),
        can_expr: time(function () { return a.canSetExpression; }, 300),
        layer_name: time(function () { return L.name; }, 300),
        layer_comment: time(function () { return L.comment; }, 300)
      });
    }
    PROBE.add("micro", micro);
    pr.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.newProject();
    app.project.items.addFolder("p27");
  } catch (e2) { PROBE.err("main", e2); }
  try { $.global.AEB_EXPORT_DEFER = false; } catch (e3) { }
  PROBE.end();
})();
