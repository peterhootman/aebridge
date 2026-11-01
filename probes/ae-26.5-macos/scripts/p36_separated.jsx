#include "evidence.jsx"
// p36_separated: a separated Position with one dimension static. Can the flat track be left out? X keyed and Y static beside X keyed and Y a flat
// two-key track, read at every frame, and what a static dimension keeps when dimensions are separated, and joined again. Run with
// `aeb probe run p36_separated`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p36_separated");
  try {
    var comp = app.project.items.addComp("sep", 400, 400, 1, 2, 30);
    var E = function (s, i) { return new KeyframeEase(s, i); };
    function make(name, flat) {
      var l = comp.layers.addNull(1);
      l.name = name;
      var pos = l.property("ADBE Transform Group").property("ADBE Position");
      pos.setValue([100, 150, 0]);
      pos.dimensionsSeparated = true;
      var x = l.property("ADBE Transform Group").property("ADBE Position_0");
      var y = l.property("ADBE Transform Group").property("ADBE Position_1");
      x.setValuesAtTimes([0, 1], [100, 300]);
      x.setTemporalEaseAtKey(1, [E(0, 33)], [E(0, 75)]);
      x.setTemporalEaseAtKey(2, [E(0, 75)], [E(0, 33)]);
      if (flat) {
        y.setValuesAtTimes([0, 1], [150, 150]);
        y.setTemporalEaseAtKey(1, [E(0, 33)], [E(0, 75)]);
        y.setTemporalEaseAtKey(2, [E(0, 75)], [E(0, 33)]);
      }
      return l;
    }
    var a = make("no flat track", false), b = make("flat track", true);
    var trA = a.property("ADBE Transform Group"), trB = b.property("ADBE Transform Group");
    var f, worstX = 0, worstY = 0, rows = [];
    for (f = 0; f <= 45; f++) {
      var t = f / 30;
      var pa = trA.property("ADBE Position").valueAtTime(t, false), pb = trB.property("ADBE Position").valueAtTime(t, false);
      worstX = Math.max(worstX, Math.abs(pa[0] - pb[0]));
      worstY = Math.max(worstY, Math.abs(pa[1] - pb[1]));
      if (f % 15 === 0) rows.push([f, pa[0], pa[1], pb[0], pb[1]]);
    }
    PROBE.add("worst", [worstX, worstY]);
    PROBE.add("rows", rows);
    PROBE.add("y_static", { numKeys: trA.property("ADBE Position_1").numKeys, value: trA.property("ADBE Position_1").value, varies: trA.property("ADBE Position_1").isTimeVarying });
    PROBE.add("joined_keys", { x: trA.property("ADBE Position_0").numKeys, joinedBefore: trA.property("ADBE Position").numKeys, separated: trA.property("ADBE Position").dimensionsSeparated });
    var pos = trA.property("ADBE Position");
    pos.dimensionsSeparated = false;
    PROBE.add("rejoined", { numKeys: pos.numKeys, value0: pos.valueAtTime(0, false), value1: pos.valueAtTime(1, false) });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
