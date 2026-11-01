#include "evidence.jsx"
// p40_control_params: L-38 left two things unread, a 3D point on an effect and footage, and the played tier's list names an effect's Slider and Angle. This keys
// the five expression controls on a solid, a shape, a text and a precomp layer in a 500x300 comp: what a LINEAR side reads, and the curve a BEZIER speed draws,
// at every frame, beside a 3D Position with the same keys as the control. Run with `aeb probe run p40_control_params`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p40_control_params");
  try {
    var comp = app.project.items.addComp("controls", 500, 300, 1, 2, 30);
    var nested = app.project.items.addComp("nested", 240, 120, 1, 2, 30);
    var E = function (s, i) { return new KeyframeEase(s, i); };
    var CONTROLS = [
      { mn: "ADBE Point3D Control", a: [100, 100, 0], b: [150, 160, 40] },
      { mn: "ADBE Point Control", a: [100, 100], b: [150, 160] },
      { mn: "ADBE Slider Control", a: 10, b: 88 },
      { mn: "ADBE Angle Control", a: 10, b: 88 },
      { mn: "ADBE Color Control", a: [0.1, 0.2, 0.3, 1], b: [0.9, 0.4, 0.5, 1] }
    ];
    var LAYERS = {
      solid: function () { return comp.layers.addSolid([1, 0, 0], "s", 400, 300, 1, 2); },
      shape: function () { return comp.layers.addShape(); },
      text: function () { return comp.layers.addText("Point"); },
      precomp: function () { return comp.layers.add(nested); }
    };
    function param(layer, c) { return layer.property("ADBE Effect Parade").addProperty(c.mn).property(c.mn + "-0001"); }
    function rows(p) {
      var out = [], f;
      for (f = 0; f <= 30; f++) { out.push(p.valueAtTime(f / 30, false)); }
      return out;
    }
    function row(name, c, p, q) {
      var r = { type: p.propertyValueType, mn: p.matchName };
      p.setValuesAtTimes([0, 1], [c.a, c.b]);
      r.linearOut = p.keyOutTemporalEase(1)[0].speed;
      r.linearHalf = p.valueAtTime(0.5, false);
      q.setValuesAtTimes([0, 1], [c.a, c.b]);
      q.setTemporalEaseAtKey(1, [E(0, 33)], [E(156.2, 16)]);
      q.setTemporalEaseAtKey(2, [E(0, 70)], [E(0, 33)]);
      r.storedOut = q.keyOutTemporalEase(1)[0].speed;
      r.interp = q.keyOutInterpolationType(1);
      r.rows = rows(q);
      PROBE.add(name, r);
    }
    var i, name, c, l, ctl, pos;
    for (i = 0; i < CONTROLS.length; i++) {
      c = CONTROLS[i];
      for (name in LAYERS) {
        if (!LAYERS.hasOwnProperty(name)) { continue; }
        l = LAYERS[name]();
        try {
          row(c.mn + " on " + name, c, param(l, c), param(LAYERS[name](), c));
        } catch (e1) { PROBE.err(c.mn + " on " + name, e1); }
      }
    }
    ctl = comp.layers.addNull(2);
    ctl.threeDLayer = true;
    pos = ctl.property("ADBE Transform Group").property("ADBE Position");
    pos.setValuesAtTimes([0, 1], [[100, 100, 0], [150, 160, 40]]);
    pos.setTemporalEaseAtKey(1, [E(0, 33)], [E(156.2, 16)]);
    pos.setTemporalEaseAtKey(2, [E(0, 70)], [E(0, 33)]);
    PROBE.add("control_position_3d", { type: pos.propertyValueType, rows: rows(pos) });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
