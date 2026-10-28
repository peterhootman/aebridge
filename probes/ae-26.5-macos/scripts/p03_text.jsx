#include "evidence.jsx"
(function () {
  PROBE.begin("p03_text");
  function safe(fn, dflt) { try { return fn(); } catch (e) { return (dflt === undefined) ? ("ERR " + e.toString()) : dflt; } }
  function enumName(obj, names, v) { for (var i = 0; i < names.length; i++) { try { if (obj[names[i]] === v) return names[i]; } catch (e) {} } return "?" + v; }
  var BFA = ["ASCENT","CAP_HEIGHT","EM_BOX","LEADING","LEGACY_METRIC","MINIMUM_VALUE_ASIAN","MINIMUM_VALUE_ROMAN","TYPO_ASCENT","X_HEIGHT"];
  function codes(s) { var a = []; for (var j = 0; j < s.length; j++) a.push(s.charCodeAt(j)); return a; }
  function r2(v) { return Math.round(v * 100) / 100; }
  function arr2(a) { var o = []; for (var i = 0; i < a.length; i++) o.push(r2(a[i])); return o; }
  function tdp(layer) { return layer.property("ADBE Text Properties").property("ADBE Text Document"); }
  function rect(layer) { var r = layer.sourceRectAtTime(0, false); return { top: r2(r.top), left: r2(r.left), width: r2(r.width), height: r2(r.height) }; }
  function snap(layer, isBox) {
    var doc = tdp(layer).value, tr = layer.property("ADBE Transform Group");
    var s = {
      anchor: arr2(tr.property("ADBE Anchor Point").value), position: arr2(tr.property("ADBE Position").value),
      sourceRect: rect(layer), baselineLocs: safe(function () { return arr2(doc.baselineLocs.slice(0, 8)); }),
      leading: doc.leading, autoLeading: doc.autoLeading, fontSize: doc.fontSize, font: doc.font,
      composedLineCount: safe(function () { return doc.composedLineCount; }), textCodes: codes(doc.text).join(","),
      boxText: doc.boxText
    };
    if (isBox) {
      s.boxTextPos = safe(function () { return arr2(doc.boxTextPos); });
      s.boxTextSize = safe(function () { return arr2(doc.boxTextSize); });
      s.boxTopToFirstBaseline = safe(function () { return r2(doc.baselineLocs[1] - doc.boxTextPos[1]); });
      s.boxFirstBaselineAlignment = safe(function () { return enumName(BoxFirstBaselineAlignment, BFA, doc.boxFirstBaselineAlignment); });
      s.boxFirstBaselineAlignmentMinimum = safe(function () { return doc.boxFirstBaselineAlignmentMinimum; });
      s.boxInsetSpacing = safe(function () { return doc.boxInsetSpacing; });
      s.boxVerticalAlignment = safe(function () { return String(doc.boxVerticalAlignment); });
      s.boxAutoFitPolicy = safe(function () { return String(doc.boxAutoFitPolicy); });
    }
    return s;
  }
  function setFont(layer, font, size, text) {
    var p = tdp(layer), d = p.value; d.resetCharStyle(); d.resetParagraphStyle(); d.font = font; d.fontSize = size; d.fillColor = [0, 0, 0]; if (text !== undefined) d.text = text;
    p.setValue(d); return p.value;
  }
  try {
    var comp = app.project.items.addComp("p03", 900, 700, 1, 1, 30);
    comp.layers.addSolid([1, 1, 1], "bg", 900, 700, 1);
    // --- font inventory
    var all = app.fonts.allFonts, nFonts = 0, have = {};
    for (var i = 0; i < all.length; i++) for (var j = 0; j < all[i].length; j++) { nFonts++; have[all[i][j].postScriptName] = all[i][j]; }
    PROBE.add("fonts_families", all.length); PROBE.add("fonts_total", nFonts);
    function pick(list) { for (var k = 0; k < list.length; k++) if (have[list[k]]) return list[k]; return null; }
    var F1 = pick(["Helvetica", "ArialMT", "HelveticaNeue"]), F2 = pick(["Georgia", "TimesNewRomanPSMT", "Times-Roman", "Baskerville"]), F3 = pick(["Zapfino", "SnellRoundhand", "BrushScriptMT", "SavoyeLetPlain", "Chalkduster", "Noteworthy-Light", "MarkerFelt-Thin"]);
    var FONTS = []; if (F1) FONTS.push(F1); if (F2) FONTS.push(F2); if (F3) FONTS.push(F3);
    PROBE.add("fonts_chosen", FONTS);
    for (var f = 0; f < FONTS.length; f++) { var fo = have[FONTS[f]]; PROBE.add("fontObject_" + FONTS[f], { family: fo.familyName, style: fo.styleName, tech: String(fo.technology), type: String(fo.type), isSubstitute: fo.isSubstitute, location: safe(function () { return fo.location; }), hasAxes: fo.hasDesignAxes }); }
    var SIZES = [24, 64];
    var keep = {};
    for (f = 0; f < FONTS.length; f++) {
      for (var si = 0; si < SIZES.length; si++) {
        var font = FONTS[f], size = SIZES[si], key = font + "_" + size, R = {};
        var pt = comp.layers.addText("Hxg\nline two");
        setFont(pt, font, size);
        R.point = snap(pt, false);
        // anchor change effect on sourceRect/baselineLocs
        pt.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([40, -30]);
        var dA = tdp(pt).value;
        R.point_afterAnchor40m30 = { sourceRect: rect(pt), baseline0: arr2(dA.baselineLocs.slice(0, 2)) };
        pt.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([0, 0]);
        // box text, 2-arg form
        var bx = null, twoArg;
        try { bx = comp.layers.addBoxText([300, 150], "Hxg\nline two"); twoArg = "accepted text=" + codes(tdp(bx).value.text).join(","); } catch (e) { twoArg = "ERR " + e.toString(); }
        if (!bx) { bx = comp.layers.addBoxText([300, 150]); }
        setFont(bx, font, size, "Hxg\nline two");
        R.addBoxText_2arg = twoArg;
        R.box = snap(bx, true);
        // explicit leading
        var dL = tdp(bx).value; dL.leading = size * 1.5; tdp(bx).setValue(dL); var dL2 = tdp(bx).value;
        R.box_afterLeading = { leadingSet: size * 1.5, leadingRead: dL2.leading, autoLeading: dL2.autoLeading, pitch: r2(dL2.baselineLocs[5] - dL2.baselineLocs[1]), boxTopToFirstBaseline: r2(dL2.baselineLocs[1] - dL2.boxTextPos[1]) };
        var dL3 = tdp(bx).value; dL3.autoLeading = true; tdp(bx).setValue(dL3); var dL4 = tdp(bx).value;
        R.box_autoLeadingRestored = { leadingRead: dL4.leading, autoLeading: dL4.autoLeading, pitch: r2(dL4.baselineLocs[5] - dL4.baselineLocs[1]) };
        // boxFirstBaselineAlignmentMinimum: 40, then 10 (below ascent), then 0
        var mins = [40, 10, 0], mr = {};
        for (var m = 0; m < mins.length; m++) { try { var dm = tdp(bx).value; dm.boxFirstBaselineAlignmentMinimum = mins[m]; tdp(bx).setValue(dm); var dm2 = tdp(bx).value; mr["min_" + mins[m]] = { offset: r2(dm2.baselineLocs[1] - dm2.boxTextPos[1]), readBack: dm2.boxFirstBaselineAlignmentMinimum, alignment: enumName(BoxFirstBaselineAlignment, BFA, dm2.boxFirstBaselineAlignment) }; } catch (e) { mr["min_" + mins[m]] = "ERR " + e.toString(); } }
        R.box_firstBaselineMinimum = mr;
        if (si === 1) {
          var ar = {};
          for (var b = 0; b < BFA.length; b++) { try { var db = tdp(bx).value; db.boxFirstBaselineAlignment = BoxFirstBaselineAlignment[BFA[b]]; tdp(bx).setValue(db); var db2 = tdp(bx).value; ar[BFA[b]] = r2(db2.baselineLocs[1] - db2.boxTextPos[1]); } catch (e) { ar[BFA[b]] = "ERR " + e.toString(); } }
          try { var dr = tdp(bx).value; dr.boxFirstBaselineAlignment = BoxFirstBaselineAlignment.ASCENT; tdp(bx).setValue(dr); } catch (e) {}
          R.box_firstBaselineAlignment_offsets = ar;
        }
        PROBE.add("m_" + key, R);
        keep[key] = { pt: pt, bx: bx };
        pt.enabled = false; bx.enabled = false;
      }
    }
    // --- newline semantics
    var nl = comp.layers.addText(""); setFont(nl, FONTS[0], 40);
    var T = { n: "a\nb", r: "a\rb", rn: "a\r\nb", u0003: "a" + String.fromCharCode(3) + "b", u2028: "a" + String.fromCharCode(0x2028) + "b" }, NR = {};
    for (var tk in T) { var d = tdp(nl).value; d.text = T[tk]; tdp(nl).setValue(d); var dv = tdp(nl).value; NR[tk] = { readBack: codes(dv.text).join(","), lines: safe(function () { return dv.composedLineCount; }), baselines: dv.baselineLocs.length / 4, rectH: r2(nl.sourceRectAtTime(0, false).height) }; }
    PROBE.add("newline", NR);
    nl.enabled = false;
    // --- addText with \n directly
    var nl2 = comp.layers.addText("x\ny"); PROBE.add("addText_newline_readBack", codes(tdp(nl2).value.text).join(",")); nl2.enabled = false;
    // --- bogus font
    var bg = comp.layers.addText("bogus"); var dbg = tdp(bg).value; dbg.font = "NoSuchFont-BogusPS"; tdp(bg).setValue(dbg); var dbg2 = tdp(bg).value;
    PROBE.add("bogusFont", { fontRead: dbg2.font, isSubstitute: safe(function () { return dbg2.fontObject.isSubstitute; }), psName: safe(function () { return dbg2.fontObject.postScriptName; }), family: safe(function () { return dbg2.fontObject.familyName; }), byPS_count: safe(function () { return app.fonts.getFontsByPostScriptName("NoSuchFont-BogusPS").length; }), substFamily: safe(function () { return dbg2.fontObject.familyName; }) });
    bg.enabled = false;
    // --- default placement
    var p1 = comp.layers.addText("x"), p2 = comp.layers.addBoxText([300, 100]);
    PROBE.add("defaultPlacement", { comp: [comp.width, comp.height], addText: { pos: arr2(p1.property("ADBE Transform Group").property("ADBE Position").value), anchor: arr2(p1.property("ADBE Transform Group").property("ADBE Anchor Point").value) }, addBoxText: { pos: arr2(p2.property("ADBE Transform Group").property("ADBE Position").value), anchor: arr2(p2.property("ADBE Transform Group").property("ADBE Anchor Point").value), boxTextPos: arr2(tdp(p2).value.boxTextPos), boxTextSize: arr2(tdp(p2).value.boxTextSize), text: tdp(p2).value.text } });
    p1.enabled = false; p2.enabled = false;
    // --- visual: font1 @64 point text at [80,200] and box text at [450,80], with guide shapes
    function guide(name, x, y, w, h, color) {
      var sl = comp.layers.addShape(); sl.name = name;
      var g = sl.property("ADBE Root Vectors Group").addProperty("ADBE Vector Group");
      var rc = g.property("ADBE Vectors Group").addProperty("ADBE Vector Shape - Rect");
      rc.property("ADBE Vector Rect Size").setValue([w, h]); rc.property("ADBE Vector Rect Position").setValue([x + w / 2, y + h / 2]);
      var st = g.property("ADBE Vectors Group").addProperty("ADBE Vector Graphic - Stroke");
      st.property("ADBE Vector Stroke Color").setValue(color); st.property("ADBE Vector Stroke Width").setValue(1);
      sl.property("ADBE Transform Group").property("ADBE Position").setValue([0, 0]);
      sl.property("ADBE Transform Group").property("ADBE Anchor Point").setValue([0, 0]);
      return sl;
    }
    var vp = keep[FONTS[0] + "_64"].pt, vb = keep[FONTS[0] + "_64"].bx;
    vp.enabled = true; vb.enabled = true;
    vp.property("ADBE Transform Group").property("ADBE Position").setValue([80, 200]);
    vb.property("ADBE Transform Group").property("ADBE Position").setValue([450, 80]);
    var dp = tdp(vp).value, rp = vp.sourceRectAtTime(0, false);
    guide("g_point_rect", 80 + rp.left, 200 + rp.top, rp.width, rp.height, [1, 0, 0, 1]);
    guide("g_point_baseline", 80 + dp.baselineLocs[0] - 20, 200 + dp.baselineLocs[1], dp.baselineLocs[2] - dp.baselineLocs[0] + 40, 0.01, [0, 0, 1, 1]);
    var dbx = tdp(vb).value, rb = vb.sourceRectAtTime(0, false);
    guide("g_box_rect", 450 + dbx.boxTextPos[0], 80 + dbx.boxTextPos[1], dbx.boxTextSize[0], dbx.boxTextSize[1], [0, 0.6, 0, 1]);
    guide("g_box_srcrect", 450 + rb.left, 80 + rb.top, rb.width, rb.height, [1, 0, 0, 1]);
    guide("g_box_baseline", 450 + dbx.baselineLocs[0] - 20, 80 + dbx.baselineLocs[1], dbx.baselineLocs[2] - dbx.baselineLocs[0] + 40, 0.01, [0, 0, 1, 1]);
    PROBE.add("visual", { pointPos: [80, 200], pointBaseline0: arr2(dp.baselineLocs.slice(0, 4)), pointRect: rect(vp), boxPos: [450, 80], boxTextPos: arr2(dbx.boxTextPos), boxTextSize: arr2(dbx.boxTextSize), boxBaseline0: arr2(dbx.baselineLocs.slice(0, 4)), boxRect: rect(vb) });
    PROBE.savePng(comp, 0, "p03_text.png");
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
