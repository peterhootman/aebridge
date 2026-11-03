#include "evidence.jsx"
// p51_paths: path edges, on a shape path and on a mask path. setValue of a Shape with 1, 0 and 2 vertices, closed and open, on a path that held four and on one never
// written; keys with 12 and 13 vertices through setValueAtTime and setValuesAtTimes, the counts read back and what valueAtTime reads between; a key of another count
// copied in through setValueAtTime, which is what a paste does as far as a script can. Each read again after a real save, close and open. Run with
// `aeb probe run p51_paths`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p51_paths");
  var ROUND = PROBE.outDir + "/p51_round.aep";
  var comp = app.project.items.addComp("paths", 400, 300, 1, 4, 30);
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function mk(n, closed, r, tan) {
    var s = new Shape(), v = [], a = [], b = [], i, t;
    r = r || 40;
    for (i = 0; i < n; i++) { t = 6.283185307179586 * i / n; v.push([200 + r * Math.cos(t), 150 + r * Math.sin(t)]); a.push(tan ? [-tan, 1] : [0, 0]); b.push(tan ? [tan, -1] : [0, 0]); }
    s.vertices = v; s.inTangents = a; s.outTangents = b; s.closed = closed;
    return s;
  }
  function rp(v) {
    if (!v || !v.vertices) { return "no vertices " + String(v); }
    return { n: v.vertices.length, closed: v.closed, vertices: v.vertices, inT: v.inTangents, outT: v.outTangents };
  }
  function brief(v) {
    if (!v || !v.vertices) { return "no vertices " + String(v); }
    return { n: v.vertices.length, closed: v.closed, first: v.vertices.length ? v.vertices[0] : null, last: v.vertices.length ? v.vertices[v.vertices.length - 1] : null };
  }
  function shapePath(name) {
    var l = comp.layers.addShape(), g, p;
    l.name = name;
    g = l.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
    p = g.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Group");
    g.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
    return l;
  }
  function pathOfShape(l) { return l.property("ADBE Root Vectors Group").property(1).property("ADBE Vectors Group").property(1).property("ADBE Vector Shape"); }
  function maskPath(name) {
    var l = comp.layers.addSolid([0.5, 0.5, 0.5], name, 400, 300, 1);
    l.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    return l;
  }
  function pathOfMask(l) { return l.property("ADBE Mask Parade").property(1).property("ADBE Mask Shape"); }
  function byName(name) {
    var i, c = null;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === "paths") { c = app.project.item(i); } }
    for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name === name) { return c.layer(i); } }
    return null;
  }
  function pathByName(name) { var l = byName(name); return name.charAt(0) === "s" ? pathOfShape(l) : pathOfMask(l); }
  function keyed(p) {
    var o = { numKeys: p.numKeys, keys: [], at: [] }, k, ts = [0, 0.25, 0.5, 0.75, 1, 1.5, 2], i;
    for (k = 1; k <= p.numKeys; k++) { o.keys.push({ t: p.keyTime(k), v: brief(p.keyValue(k)), inT: PROBE.interpName(p.keyInInterpolationType(k)), outT: PROBE.interpName(p.keyOutInterpolationType(k)) }); }
    for (i = 0; i < ts.length; i++) { o.at.push({ t: ts[i], v: safe(function () { return brief(p.valueAtTime(ts[i], false)); }) }); }
    return o;
  }

  try {
    // 1. Static writes.
    var COUNTS = [1, 0, 2, 3], KINDS = [["s", shapePath, pathOfShape], ["m", maskPath, pathOfMask]], NAMES = [], i, j, c;
    for (i = 0; i < KINDS.length; i++) {
      (function (k) {
        var l = k[1](k[0] + "_fresh"), p = k[2](l);
        PROBE.add(k[0] + "_never_written", safe(function () { return rp(p.value); }));
      })(KINDS[i]);
      for (j = 0; j < COUNTS.length; j++) {
        for (c = 0; c < 2; c++) {
          (function (k, n, closed) {
            var name = k[0] + "_n" + n + (closed ? "_closed" : "_open"), l, p, o = {};
            l = k[1](name);
            p = k[2](l);
            o.seed = safe(function () { p.setValue(mk(4, true)); return "ok"; });
            o.before = safe(function () { return brief(p.value); });
            o.call = safe(function () { p.setValue(mk(n, closed)); return "ok"; });
            o.read = safe(function () { return rp(p.value); });
            NAMES.push(name);
            PROBE.add(name, o);
            // The same write as the first thing the path ever holds.
            name = k[0] + "f_n" + n + (closed ? "_closed" : "_open");
            l = k[1](name);
            p = k[2](l);
            o = {};
            o.call = safe(function () { p.setValue(mk(n, closed)); return "ok"; });
            o.read = safe(function () { return rp(p.value); });
            NAMES.push(name);
            PROBE.add(name, o);
          })(KINDS[i], COUNTS[j], c === 0);
        }
      }
    }

    // 2. Keys with 12 and 13 vertices.
    var KEYED = [];
    for (i = 0; i < KINDS.length; i++) {
      (function (k) {
        var name, l, p, o;
        function run(suffix, fn) {
          name = k[0] + "_key_" + suffix;
          l = k[1](name);
          p = k[2](l);
          o = {};
          o.call = safe(function () { return fn(p) || "ok"; });
          o.read = safe(function () { return keyed(p); });
          KEYED.push(name);
          PROBE.add(name, o);
        }
        run("12_13", function (p) { p.setValueAtTime(0, mk(12, true)); p.setValueAtTime(1, mk(13, true)); });
        run("13_12", function (p) { p.setValueAtTime(0, mk(13, true)); p.setValueAtTime(1, mk(12, true)); });
        run("12_13_one_call", function (p) { p.setValuesAtTimes([0, 1], [mk(12, true), mk(13, true)]); });
        run("12_13_tangents", function (p) { p.setValueAtTime(0, mk(12, true, 40, 5)); p.setValueAtTime(1, mk(13, true, 80, 9)); });
        run("12_13_open", function (p) { p.setValueAtTime(0, mk(12, false)); p.setValueAtTime(1, mk(13, false)); });
        run("closed_open", function (p) { p.setValueAtTime(0, mk(12, true)); p.setValueAtTime(1, mk(12, false)); });
        run("12_13_12", function (p) { p.setValueAtTime(0, mk(12, true)); p.setValueAtTime(1, mk(13, true)); p.setValueAtTime(2, mk(12, true)); });
        run("12_0", function (p) { p.setValueAtTime(0, mk(12, true)); p.setValueAtTime(1, mk(0, true)); });
        run("1_2", function (p) { p.setValueAtTime(0, mk(1, true)); p.setValueAtTime(1, mk(2, false)); });
      })(KINDS[i]);
    }
    (function () {
      var p = pathOfShape(byName("s_key_12_13")), v = p.valueAtTime(0.5, false);
      PROBE.add("s_12_13_at_half", rp(v));
      p = pathOfMask(byName("m_key_12_13"));
      v = p.valueAtTime(0.5, false);
      PROBE.add("m_12_13_at_half", rp(v));
    })();

    // 2b. A Shape with no vertices cannot be made by assigning []: vertices refuses an empty array. A new Shape() holds none, and so does the value of a path never written.
    PROBE.add("new_shape", safe(function () { return rp(new Shape()); }));
    var EMPTY = [];
    for (i = 0; i < KINDS.length; i++) {
      (function (k) {
        var o, l, p, name;
        name = k[0] + "_empty_new";
        l = k[1](name); p = k[2](l); o = {};
        o.seed = safe(function () { p.setValue(mk(4, true)); return "ok"; });
        o.call = safe(function () { p.setValue(new Shape()); return "ok"; });
        o.read = safe(function () { return rp(p.value); });
        EMPTY.push(name);
        PROBE.add(name, o);
        name = k[0] + "_empty_from_shape_fresh";
        l = k[1](name); p = k[2](l); o = {};
        o.seed = safe(function () { p.setValue(mk(4, true)); return "ok"; });
        o.call = safe(function () { p.setValue(pathOfShape(byName("s_fresh")).value); return "ok"; });
        o.read = safe(function () { return rp(p.value); });
        EMPTY.push(name);
        PROBE.add(name, o);
        name = k[0] + "_empty_key";
        l = k[1](name); p = k[2](l); o = {};
        o.first = safe(function () { p.setValueAtTime(0, mk(12, true)); return "ok"; });
        o.call = safe(function () { p.setValueAtTime(1, new Shape()); return "ok"; });
        o.read = safe(function () { return keyed(p); });
        KEYED.push(name);
        PROBE.add(name, o);
        function pair(a, ca, b, cb) {
          var nm = k[0] + "_pair_" + a + (ca ? "c" : "o") + "_" + b + (cb ? "c" : "o"), ll = k[1](nm), pp = k[2](ll), r = {};
          r.call = safe(function () { pp.setValueAtTime(0, mk(a, ca)); pp.setValueAtTime(1, mk(b, cb)); return "ok"; });
          r.read = safe(function () { return keyed(pp); });
          r.key1 = safe(function () { return rp(pp.keyValue(1)); });
          r.key2 = safe(function () { return rp(pp.keyValue(2)); });
          r.half = safe(function () { return rp(pp.valueAtTime(0.5, false)); });
          KEYED.push(nm);
          PROBE.add(nm, r);
        }
        pair(1, true, 2, false); pair(1, true, 2, true); pair(1, false, 2, false); pair(2, true, 1, true); pair(1, true, 3, true); pair(2, true, 3, true); pair(1, true, 1, true); pair(3, true, 4, true); pair(1, true, 13, true);
      })(KINDS[i]);
    }

    // 3. A key of another count copied in through setValueAtTime.
    (function () {
      var a, b, ma, mb, o;
      a = shapePath("s_paste_a"); pathOfShape(a).setValueAtTime(0, mk(8, true)); pathOfShape(a).setValueAtTime(1, mk(8, true, 80));
      b = shapePath("s_paste_b"); pathOfShape(b).setValueAtTime(0, mk(5, true, 20)); pathOfShape(b).setValueAtTime(1, mk(5, true, 60));
      ma = maskPath("m_paste_a"); pathOfMask(ma).setValueAtTime(0, mk(8, true)); pathOfMask(ma).setValueAtTime(1, mk(8, true, 80));
      mb = maskPath("m_paste_b"); pathOfMask(mb).setValueAtTime(0, mk(5, true, 20)); pathOfMask(mb).setValueAtTime(1, mk(5, true, 60));
      o = {};
      o.before = keyed(pathOfShape(a));
      o.new_time = safe(function () { pathOfShape(a).setValueAtTime(0.5, pathOfShape(b).keyValue(1)); return "ok"; });
      o.after_new_time = safe(function () { return keyed(pathOfShape(a)); });
      o.at_key = safe(function () { pathOfShape(a).setValueAtTime(1, pathOfShape(b).keyValue(2)); return "ok"; });
      o.after_at_key = safe(function () { return keyed(pathOfShape(a)); });
      PROBE.add("paste_shape", o);
      o = {};
      o.before = keyed(pathOfMask(ma));
      o.new_time = safe(function () { pathOfMask(ma).setValueAtTime(0.5, pathOfMask(mb).keyValue(1)); return "ok"; });
      o.after_new_time = safe(function () { return keyed(pathOfMask(ma)); });
      o.at_key = safe(function () { pathOfMask(ma).setValueAtTime(1, pathOfMask(mb).keyValue(2)); return "ok"; });
      o.after_at_key = safe(function () { return keyed(pathOfMask(ma)); });
      PROBE.add("paste_mask", o);
      var x = shapePath("s_paste_cross"), y = maskPath("m_paste_cross");
      pathOfShape(x).setValueAtTime(0, mk(8, true)); pathOfShape(x).setValueAtTime(1, mk(8, true, 80));
      pathOfMask(y).setValueAtTime(0, mk(5, true)); pathOfMask(y).setValueAtTime(1, mk(5, true, 80));
      o = {};
      o.mask_into_shape = safe(function () { pathOfShape(x).setValueAtTime(0.5, pathOfMask(y).keyValue(1)); return "ok"; });
      o.shape_into_mask = safe(function () { pathOfMask(y).setValueAtTime(0.5, pathOfShape(x).keyValue(1)); return "ok"; });
      o.shape = safe(function () { return keyed(pathOfShape(x)); });
      o.mask = safe(function () { return keyed(pathOfMask(y)); });
      PROBE.add("paste_cross", o);
    })();

    // 4. After a real save, close and open.
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.attempt("reopened_static", function () {
      var o = {}, i;
      var L = NAMES.concat(EMPTY);
      for (i = 0; i < L.length; i++) { o[L[i]] = safe(function () { return rp(pathByName(L[i]).value); }); }
      return o;
    });
    PROBE.attempt("reopened_keyed", function () {
      var o = {}, i, L = KEYED.concat(["s_paste_a", "m_paste_a", "s_paste_cross", "m_paste_cross"]);
      for (i = 0; i < L.length; i++) { o[L[i]] = safe(function () { return keyed(pathByName(L[i])); }); }
      return o;
    });
    PROBE.attempt("reopened_12_13_at_half", function () { return { s: rp(pathByName("s_key_12_13").valueAtTime(0.5, false)), m: rp(pathByName("m_key_12_13").valueAtTime(0.5, false)) }; });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
