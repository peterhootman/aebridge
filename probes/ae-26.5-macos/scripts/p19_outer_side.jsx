#include "evidence.jsx"
// p19_outer_side: p16 j read speed 0 on the in side of a first key that was given 1 and 2, with the influences kept. Which
// families do that, does the last key's out side do the same, and does the speed come back if the key stops being an end
// key. Run with `aeb probe run p19_outer_side`, alone.
(function () {
  PROBE.begin("p19_outer_side");
  function E(s, i) { return new KeyframeEase(s, i); }
  function vals(n, s, i) { var a = [], k; for (k = 0; k < n; k++) a.push(E(s, i)); return a; }
  function list(l) { var o = [], i; for (i = 0; i < l.length; i++) o.push([String(l[i].speed), String(l[i].influence)]); return o; }
  function shapeOf(w) { var s = new Shape(); s.vertices = [[0, 0], [w, 0], [w, w], [0, w]]; s.closed = true; return s; }
  function ends(p, values, arity, extra) {
    var r = {}, n;
    p.setValuesAtTimes([0, 1, 2], values);
    p.setTemporalEaseAtKey(1, vals(arity, 7, 40), vals(arity, 8, 50));
    p.setTemporalEaseAtKey(3, vals(arity, 9, 60), vals(arity, 11, 70));
    r.first = { inE: list(p.keyInTemporalEase(1)), outE: list(p.keyOutTemporalEase(1)) };
    r.last = { inE: list(p.keyInTemporalEase(3)), outE: list(p.keyOutTemporalEase(3)) };
    p.setValuesAtTimes([3], [extra]);
    n = p.numKeys;
    r.after_new_last = { numKeys: n, key3_out: list(p.keyOutTemporalEase(3)), key3_outT: PROBE.interpName(p.keyOutInterpolationType(3)), key4_in: list(p.keyInTemporalEase(4)) };
    return r;
  }
  function run(name, fn) { PROBE.attempt(name, fn); }
  try {
    var comp = app.project.items.addComp("p19", 400, 300, 1, 4, 30);
    var sl = comp.layers.addShape(), T = sl.property("ADBE Transform Group");
    var c = sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group").property("ADBE Vectors Group");
    c.addProperty("ADBE Vector Shape - Rect");
    c.addProperty("ADBE Vector Shape - Group");
    c.addProperty("ADBE Vector Graphic - Fill");
    function item(i) { return sl.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(i); }
    run("oneD", function () { return ends(T.property("ADBE Rotate Z"), [0, 10, 30], 1, 60); });
    run("threeD", function () { return ends(T.property("ADBE Scale"), [[100, 100, 100], [90, 80, 100], [70, 60, 100]], 3, [50, 40, 100]); });
    run("twoD", function () { return ends(item(1).property("ADBE Vector Rect Size"), [[10, 10], [20, 30], [40, 60]], 2, [80, 90]); });
    run("spatial", function () { return ends(T.property("ADBE Position"), [[0, 0, 0], [50, 0, 0], [100, 0, 0]], 1, [150, 0, 0]); });
    run("shape", function () { return ends(item(2).property("ADBE Vector Shape"), [shapeOf(10), shapeOf(20), shapeOf(30)], 1, shapeOf(40)); });
    run("color", function () { return ends(item(3).property("ADBE Vector Fill Color"), [[1, 0, 0, 1], [0, 1, 0, 1], [0, 0, 1, 1]], 1, [1, 1, 0, 1]); });
    run("one_key", function () {
      var p = T.property("ADBE Opacity");
      p.setValueAtTime(1, 50);
      p.setTemporalEaseAtKey(1, [E(7, 40)], [E(8, 50)]);
      return { inE: list(p.keyInTemporalEase(1)), outE: list(p.keyOutTemporalEase(1)) };
    });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
