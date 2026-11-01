#include "evidence.jsx"
// p37_point_speed: what a speed means on an effect's Point param. The ease matrix read AE's LINEAR speed on Motion Tile's Tile Center 400 times below the
// px/s chord on a 400x400 layer, while a BEZIER speed there came back as written. Which size divides it, and does a BEZIER speed in px/s draw the curve it
// draws on a layer's Position? A Position with the same keys and eases is the control. Run with `aeb probe run p37_point_speed`, alone: it closes the
// open project unsaved.
(function () {
  PROBE.begin("p37_point_speed");
  try {
    var comp = app.project.items.addComp("speed", 500, 300, 1, 2, 30);
    var E = function (s, i) { return new KeyframeEase(s, i); };
    var A = [100, 100], B = [150, 160], CHORD = Math.sqrt(50 * 50 + 60 * 60);
    function tile(layer, mn) {
      var fx = layer.property("ADBE Effect Parade").addProperty(mn || "ADBE Tile");
      return fx.property(mn === "ADBE Ramp" ? "ADBE Ramp-0001" : "ADBE Tile-0001");
    }
    function solid(w, h) { return comp.layers.addSolid([1, 0, 0], "s" + w + "x" + h, w, h, 1, 2); }
    function linear(name, p) {
      var r = {};
      p.setValuesAtTimes([0, 1], [A, B]);
      r.type = p.propertyValueType;
      r.outInterp = p.keyOutInterpolationType(1);
      r.speedOut = p.keyOutTemporalEase(1)[0].speed;
      r.speedIn = p.keyInTemporalEase(2)[0].speed;
      r.chordOverSpeed = CHORD / r.speedOut;
      r.valueHalf = p.valueAtTime(0.5, false);
      PROBE.add("linear_" + name, r);
      return r;
    }
    linear("solid_400x400", tile(solid(400, 400)));
    linear("solid_400x300", tile(solid(400, 300)));
    linear("solid_300x400", tile(solid(300, 400)));
    linear("solid_800x200", tile(solid(800, 200)));
    linear("solid_100x100", tile(solid(100, 100)));
    var sh = comp.layers.addShape();
    sh.name = "shape in 500x300";
    linear("shape_comp_500x300", tile(sh));
    linear("ramp_solid_400x300", tile(solid(400, 300), "ADBE Ramp"));
    // what divides it: a shape layer has no source, so try the other layers that have none, and a comp that separates height from the smaller side
    var txt = comp.layers.addText("Point");
    linear("text_comp_500x300", tile(txt));
    var nested = app.project.items.addComp("nested", 240, 120, 1, 2, 30);
    linear("precomp_240x120", tile(comp.layers.add(nested)));
    var tall = app.project.items.addComp("tall", 300, 500, 1, 2, 30), wide = app.project.items.addComp("wide", 640, 360, 1, 2, 30);
    var sh2 = tall.layers.addShape(), sh3 = wide.layers.addShape();
    linear("shape_comp_300x500", tile(sh2));
    linear("shape_comp_640x360", tile(sh3));
    var sh4 = comp.layers.addShape();
    sh4.property("ADBE Transform Group").property("ADBE Scale").setValue([50, 50, 100]);
    linear("shape_scale50_comp_500x300", tile(sh4));
    // a layer's scale: is the divisor the source's size or what it draws at?
    var scaled = solid(400, 400);
    scaled.property("ADBE Transform Group").property("ADBE Scale").setValue([50, 50, 100]);
    linear("solid_400x400_scale50", tile(scaled));

    // the same keys and eases on a Position and on the point. The curve is what counts: sampled at every frame
    function eased(p, s1, i1, s2, i2) {
      p.setValuesAtTimes([0, 1], [A, B]);
      p.setTemporalEaseAtKey(1, [E(0, 33)], [E(s1, i1)]);
      p.setTemporalEaseAtKey(2, [E(s2, i2)], [E(0, 33)]);
      return { outSpeed: p.keyOutTemporalEase(1)[0].speed, inSpeed: p.keyInTemporalEase(2)[0].speed, outInterp: p.keyOutInterpolationType(1) };
    }
    function pair(name, s1, i1, s2, i2, divide, onShape) {
      var ctl = comp.layers.addNull(2), pos = ctl.property("ADBE Transform Group").property("ADBE Position");
      var pt = tile(onShape ? comp.layers.addShape() : solid(400, 300)), f, t, a, b, worst = 0, rows = [];
      var got = { position: eased(pos, s1, i1, s2, i2) };
      got.point = eased(pt, s1 / divide, i1, s2 / divide, i2);
      for (f = 0; f <= 30; f++) {
        t = f / 30;
        a = pos.valueAtTime(t, false);
        b = pt.valueAtTime(t, false);
        worst = Math.max(worst, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));
        if (f % 6 === 0) rows.push([f, a[0], a[1], b[0], b[1]]);
      }
      got.worst = worst;
      got.rows = rows;
      PROBE.add(name, got);
    }
    // a segment that starts fast and stops: only a speed that is read as px/s can give the control's curve
    pair("curve_px_speed", CHORD * 2, 50, 0, 50, 1);
    pair("curve_div400", CHORD * 2, 50, 0, 50, 400);
    pair("curve_div300", CHORD * 2, 50, 0, 50, 300);
    pair("curve_div500", CHORD * 2, 50, 0, 50, 500);
    pair("curve_ease_both", 0, 65, 0, 65, 1);
    // a BEZIER side at the straight speed, the shape of 6.5 step 6, and the same at a third of it
    pair("straight_px", CHORD, 33.333, CHORD, 33.333, 1);
    pair("straight_div400", CHORD, 33.333, CHORD, 33.333, 400);
    // the same on a shape layer, which is what the matrix's cells are
    pair("shape_curve_px_speed", CHORD * 2, 50, 0, 50, 1, true);
    pair("shape_curve_div300", CHORD * 2, 50, 0, 50, 300, true);
    pair("shape_curve_ease_both", 0, 65, 0, 65, 1, true);
    pair("shape_straight_px", CHORD, 33.333, CHORD, 33.333, 1, true);
    pair("shape_straight_div300", CHORD, 33.333, CHORD, 33.333, 300, true);
    // the trip a written speed takes: Spinner (40x40) read x / 40 * 40. Counted in here, on doubles, on sizes that part width from height. The comparison is
    // in ExtendScript because no formatter prints all the digits (L-1)
    function trip(name, p, w, h) {
      var i, x, got, r = { n: 0, same: 0, byHeight: 0, byWidth: 0, firstOther: null };
      p.setValuesAtTimes([0, 1], [A, B]);
      for (i = 1; i <= 400; i++) {
        x = (i * 37.123456789) / 7 + i / 3;
        p.setTemporalEaseAtKey(1, [E(0, 33)], [E(x, 16)]);
        got = p.keyOutTemporalEase(1)[0].speed;
        r.n++;
        if (got === x) { r.same++; }
        if (got === (x / h) * h) { r.byHeight++; }
        if (got === (x / w) * w) { r.byWidth++; }
        if (got !== x && got !== (x / h) * h && r.firstOther === null) { r.firstOther = [x, got]; }
      }
      PROBE.add("trip_" + name, r);
    }
    trip("solid_37x113", tile(solid(37, 113)), 37, 113);
    trip("solid_113x37", tile(solid(113, 37)), 113, 37);
    trip("solid_300x7", tile(solid(300, 7)), 300, 7);
    var nest2 = app.project.items.addComp("nest2", 41, 59, 1, 2, 30);
    trip("precomp_41x59", tile(comp.layers.add(nest2)), 41, 59);
    trip("shape_in_500x300", tile(comp.layers.addShape()), 500, 300);
    var txt2 = comp.layers.addText("Point");
    trip("text_in_500x300", tile(txt2), 500, 300);
    // a Position beside them: no trip of any size
    trip("position", comp.layers.addNull(2).property("ADBE Transform Group").property("ADBE Position"), 500, 300);
    // three keys, so a LINEAR side meets an eased one
    var ctl3 = comp.layers.addNull(2), pos3 = ctl3.property("ADBE Transform Group").property("ADBE Position"), pt3 = tile(comp.layers.addShape());
    function three(p) {
      p.setValuesAtTimes([0, 1, 2], [A, B, [200, 100]]);
      p.setTemporalEaseAtKey(2, [E(CHORD, 33.333)], [E(0, 50)]);
      return p;
    }
    three(pos3); three(pt3);
    var worst3 = 0, g, q, h;
    for (g = 0; g <= 60; g++) {
      q = pos3.valueAtTime(g / 30, false); h = pt3.valueAtTime(g / 30, false);
      worst3 = Math.max(worst3, Math.abs(q[0] - h[0]), Math.abs(q[1] - h[1]));
    }
    PROBE.add("three_keys", { worst: worst3, posMidIn: pos3.keyInTemporalEase(2)[0].speed, ptMidIn: pt3.keyInTemporalEase(2)[0].speed, ptFirstOut: pt3.keyOutTemporalEase(1)[0].speed, posFirstOut: pos3.keyOutTemporalEase(1)[0].speed, ptLastIn: pt3.keyInTemporalEase(3)[0].speed, posLastIn: pos3.keyInTemporalEase(3)[0].speed });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
