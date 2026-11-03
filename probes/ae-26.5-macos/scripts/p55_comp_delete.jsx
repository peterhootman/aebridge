#include "evidence.jsx"
// p55_comp_delete: comp.remove() on a comp a precomp layer uses. What happens to the layer, its comment and id, the other comp's numLayers, and to what pointed at that
// layer: a child, a matte consumer, a Set Matte param, an expression by name. The same for a comp used by two comps, for a comp in the middle of a chain, for an undo of
// the delete, and for a solid's item. Each read again after a real save, close and open. Run with `aeb probe run p55_comp_delete`, alone: it closes the open project
// unsaved.
(function () {
  PROBE.begin("p55_comp_delete");
  var ROUND = PROBE.outDir + "/p55_round.aep", TF = "ADBE Transform Group";
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function aebMarker(prop, t, nodeId) {
    var mv = new MarkerValue("aeb");
    mv.setParameters({ nodeId: nodeId, fileKey: "CJPPf3LE3pSL703NxzaEV0" });
    mv.protectedRegion = true;
    prop.setValueAtTime(t, mv);
  }
  function identity(l, n) {
    l.comment = "aeb:fig:1:" + n + "\rnote";
    aebMarker(l.property("ADBE Marker"), 0, "1:" + n);
    l.property(TF).property("ADBE Position").setValuesAtTimes([0.5, 1.5], [[100 + n, 100, 0], [300, 140, 0]]);
  }
  function shape(c, name) {
    var l = c.layers.addShape(), g;
    l.name = name;
    g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    g.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
    g.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Fill");
    return l;
  }
  function row(l) {
    var o = { i: l.index, name: l.name, id: safe(function () { return l.id; }), comment: l.comment };
    o.source = safe(function () { return l.source ? l.source.name + " id " + l.source.id : "none"; });
    o.parent = safe(function () { return l.parent ? l.parent.name + " id " + l.parent.id : "none"; });
    o.hasMatte = safe(function () { return l.hasTrackMatte; });
    o.matte = safe(function () { return l.trackMatteLayer ? l.trackMatteLayer.name + " id " + l.trackMatteLayer.id : "none"; });
    o.matteType = safe(function () { return String(l.trackMatteType); });
    o.isMatte = safe(function () { return l.isTrackMatte; });
    o.enabled = l.enabled;
    o.pos = safe(function () { var p = l.property(TF).property("ADBE Position"); return { numKeys: p.numKeys, value: p.value, expr: p.expression, enabled: p.expressionEnabled, err: p.expressionError }; });
    o.setMatte = safe(function () { var e = l.property("ADBE Effect Parade"); if (e.numProperties === 0) { return "no effect"; } var q = e.property(1).property("ADBE Set Matte3-0001"); return { value: q.value, error: "none" }; });
    return o;
  }
  function comp(c) {
    var o = { name: c.name, id: c.id, numLayers: c.numLayers, comment: c.comment, usedIn: safe(function () { var a = [], i, u = c.usedIn; for (i = 0; i < u.length; i++) { a.push(u[i].name); } return a; }), layers: [] }, i;
    for (i = 1; i <= c.numLayers; i++) { o.layers.push(safe(function () { return row(c.layer(i)); })); }
    return o;
  }
  function find(name) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === name) { return app.project.item(i); } }
    return null;
  }
  function items() {
    var a = [], i, it;
    for (i = 1; i <= app.project.numItems; i++) { it = app.project.item(i); a.push(it.typeName + " " + it.name + " id " + it.id); }
    return a;
  }
  function all() {
    var o = {}, i, it;
    for (i = 1; i <= app.project.numItems; i++) { it = app.project.item(i); if (it instanceof CompItem) { o[it.name] = comp(it); } }
    return o;
  }

  try {
    // 1. Used by one comp, with something pointing at the layer each way.
    var inner = app.project.items.addComp("inner", 200, 200, 1, 2, 30), host = app.project.items.addComp("host", 400, 300, 1, 4, 30), lIn = shape(inner, "in");
    identity(lIn, 1);
    var bottom = shape(host, "bottom"), consumer = shape(host, "consumer"), pre = host.layers.add(inner), child = shape(host, "child"), expr = shape(host, "expr"), fx = shape(host, "setmatte");
    identity(pre, 2);
    identity(child, 3);
    child.parent = pre;
    consumer.setTrackMatte(pre, TrackMatteType.ALPHA);
    expr.property(TF).property("ADBE Position").expression = "thisComp.layer(\"inner\").transform.position";
    var sm = fx.property("ADBE Effect Parade").addProperty("ADBE Set Matte3");
    safe(function () { fx.property("ADBE Effect Parade").property(1).property("ADBE Set Matte3-0001").setValue(pre.index); return "ok"; });
    PROBE.add("one_before", all());
    PROBE.add("one_items_before", items());
    var heldPre = pre, heldChild = child;
    PROBE.add("one_call", safe(function () { var r = inner.remove(); return r === undefined ? "returned undefined" : String(r); }));
    PROBE.add("one_after", all());
    PROBE.add("one_items_after", items());
    PROBE.add("one_held_layer", safe(function () { return heldPre.name; }));
    PROBE.add("one_held_child_parent", safe(function () { return heldChild.parent ? heldChild.parent.name : "none"; }));
    PROBE.add("one_dirty", app.project.dirty);

    // 2. Used by two comps.
    var both = app.project.items.addComp("both", 200, 200, 1, 2, 30), h1 = app.project.items.addComp("h1", 400, 300, 1, 4, 30), h2 = app.project.items.addComp("h2", 400, 300, 1, 4, 30), l1, l2, l3, s1, s2;
    shape(both, "in_both");
    s1 = shape(h1, "keep1");
    l1 = h1.layers.add(both); identity(l1, 11);
    l2 = h1.layers.add(both); identity(l2, 12);
    s2 = shape(h2, "keep2");
    l3 = h2.layers.add(both); identity(l3, 13);
    PROBE.add("two_before", { h1: comp(h1), h2: comp(h2), both: comp(both) });
    PROBE.add("two_call", safe(function () { both.remove(); return "ok"; }));
    PROBE.add("two_after", { h1: comp(h1), h2: comp(h2) });
    PROBE.add("two_items_after", items());

    // 3. A comp in the middle of a chain: a in b in c, b goes.
    var a = app.project.items.addComp("chain_a", 100, 100, 1, 1, 30), b = app.project.items.addComp("chain_b", 100, 100, 1, 1, 30), c = app.project.items.addComp("chain_c", 100, 100, 1, 1, 30), la, lb;
    la = b.layers.add(a); identity(la, 21);
    lb = c.layers.add(b); identity(lb, 22);
    PROBE.add("chain_call", safe(function () { b.remove(); return "ok"; }));
    PROBE.add("chain_after", { a: comp(a), c: comp(c) });

    // 4. The delete undone: does the layer come back, with its id.
    var u1 = app.project.items.addComp("undo_inner", 100, 100, 1, 1, 30), u2 = app.project.items.addComp("undo_host", 100, 100, 1, 1, 30), ul = u2.layers.add(u1);
    identity(ul, 31);
    PROBE.add("undo_before", { host: comp(u2), inner_id: u1.id });
    app.beginUndoGroup("drop comp");
    u1.remove();
    app.endUndoGroup();
    PROBE.add("undo_removed", comp(u2));
    PROBE.add("undo_call", safe(function () { app.executeCommand(16); return "ok"; }));
    PROBE.add("undo_restored", { host: safe(function () { return comp(find("undo_host")); }), inner: safe(function () { return comp(find("undo_inner")); }) });

    // 5. A solid's item removed: the same thing one level down.
    var f = app.project.items.addComp("solid_host", 100, 100, 1, 1, 30), sl = f.layers.addSolid([1, 0, 0], "the_solid", 50, 50, 1), keep = shape(f, "keep");
    identity(sl, 41);
    PROBE.add("solid_before", comp(f));
    PROBE.add("solid_call", safe(function () { sl.source.remove(); return "ok"; }));
    PROBE.add("solid_after", comp(f));
    PROBE.add("solid_items_after", items());

    // 6. After a real save, close and open.
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.add("reopened", all());
    PROBE.add("reopened_items", items());
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
