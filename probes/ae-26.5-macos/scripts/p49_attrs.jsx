#include "evidence.jsx"
// p49_attrs: what can be read off each kind of layer and each attribute's default; CompItem defaults and which take a write; a mask's attributes; a marker's
// attributes; every member of a TextDocument and which take a write through setValue, per document and per character range. The read side compares the union of
// fields against defaults (P3-29), so these are the defaults. undefined is recorded as the string "undefined" and a throw as its ERR text, since the difference is
// the finding. Run with `aeb probe run p49_attrs`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p49_attrs");
  var ROUND = PROBE.outDir + "/p49_round.aep";
  function E(name) { try { return eval(name); } catch (e) { return undefined; } }
  var ATTRS = ["blendingMode", "threeDLayer", "threeDPerChar", "autoOrient", "quality", "samplingQuality", "frameBlending", "frameBlendingType", "preserveTransparency", "effectsActive", "motionBlur", "adjustmentLayer", "guideLayer", "environmentLayer", "audioActive", "audioEnabled", "timeRemapEnabled", "hasVideo", "hasAudio", "isTrackMatte", "hasTrackMatte", "collapseTransformation", "lightType", "cameraOption", "lightOption", "label", "shy", "solo", "locked", "stretch", "nullLayer", "isNameSet", "isNameFromSource", "canSetCollapseTransformation", "canSetTimeRemapEnabled", "trackMatteType", "enabled", "comment"];
  var EN = {
    blendingMode: [E("BlendingMode"), ["NORMAL", "DISSOLVE", "DANCING_DISSOLVE", "DARKEN", "MULTIPLY", "COLOR_BURN", "CLASSIC_COLOR_BURN", "LINEAR_BURN", "DARKER_COLOR", "ADD", "LIGHTEN", "SCREEN", "COLOR_DODGE", "CLASSIC_COLOR_DODGE", "LINEAR_DODGE", "LIGHTER_COLOR", "OVERLAY", "SOFT_LIGHT", "HARD_LIGHT", "LINEAR_LIGHT", "VIVID_LIGHT", "PIN_LIGHT", "HARD_MIX", "DIFFERENCE", "CLASSIC_DIFFERENCE", "EXCLUSION", "SUBTRACT", "DIVIDE", "HUE", "SATURATION", "COLOR", "LUMINOSITY", "STENCIL_ALPHA", "STENCIL_LUMA", "SILHOUETTE_ALPHA", "SILHOUETTE_LUMA", "ALPHA_ADD", "LUMINESCENT_PREMUL"]],
    quality: [E("LayerQuality"), ["BEST", "DRAFT", "WIREFRAME"]],
    samplingQuality: [E("LayerSamplingQuality"), ["BICUBIC", "BILINEAR"]],
    frameBlendingType: [E("FrameBlendingType"), ["FRAME_MIX", "NO_FRAME_BLEND", "PIXEL_MOTION"]],
    autoOrient: [E("AutoOrientType"), ["ALONG_PATH", "CAMERA_OR_POINT_OF_INTEREST", "CHARACTERS_TOWARD_CAMERA", "NO_AUTO_ORIENT"]],
    lightType: [E("LightType"), ["PARALLEL", "SPOT", "POINT", "AMBIENT", "ENVIRONMENT"]],
    trackMatteType: [E("TrackMatteType"), ["NO_TRACK_MATTE", "ALPHA", "ALPHA_INVERTED", "LUMA", "LUMA_INVERTED"]],
    maskMode: [E("MaskMode"), ["NONE", "ADD", "SUBTRACT", "INTERSECT", "LIGHTEN", "DARKEN", "DIFFERENCE"]],
    maskFeatherFalloff: [E("MaskFeatherFalloff"), ["FFO_LINEAR", "FFO_SMOOTH"]],
    maskMotionBlur: [E("MaskMotionBlur"), ["SAME_AS_LAYER", "ON", "OFF"]]
  };
  function nameOf(pair, v) {
    var i, en = pair[0], names = pair[1];
    if (!en) { return "enum missing"; }
    for (i = 0; i < names.length; i++) { try { if (en[names[i]] === v) { return names[i]; } } catch (x) {} }
    return "?" + v;
  }
  function show(v) {
    var t = typeof v, i, a;
    if (t === "undefined") { return "undefined"; }
    if (t === "function") { return "function"; }
    if (v === null) { return "null"; }
    if (v instanceof Array) { a = []; for (i = 0; i < v.length; i++) { a.push(show(v[i])); } return a; }
    if (t === "object") { try { return "object " + String(v); } catch (e) { return "object"; } }
    return v;
  }
  function rd(o, k) {
    var v, r;
    try { v = o[k]; } catch (e) { return { t: "throws", v: "ERR " + e.toString() }; }
    r = { t: typeof v, v: show(v) };
    if (EN[k] && r.t !== "undefined") { r.n = nameOf(EN[k], v); }
    return r;
  }
  function safe(fn) { try { var v = fn(); return v === undefined ? "undefined" : v; } catch (e) { return "ERR " + e.toString(); } }
  function row(l) {
    var o = {}, i;
    for (i = 0; i < ATTRS.length; i++) { o[ATTRS[i]] = rd(l, ATTRS[i]); }
    return o;
  }
  function tops(l) {
    var a = [], i;
    for (i = 1; i <= l.numProperties; i++) { a.push(safe(function () { return l.property(i).matchName; })); }
    return a;
  }
  function kids(g, d) {
    var a = [], i, p;
    if (d > 6) { return "deep"; }
    for (i = 1; i <= g.numProperties; i++) {
      p = g.property(i);
      if (p.propertyType === PropertyType.PROPERTY) {
        a.push({ mn: p.matchName, name: p.name, value: safe(function () { return show(p.value); }), pvt: PROBE.pvtName(p.propertyValueType), enabled: safe(function () { return p.enabled; }), canSetEnabled: safe(function () { return p.canSetEnabled; }) });
      } else {
        a.push({ mn: p.matchName, name: p.name, kids: kids(p, d + 1) });
      }
    }
    return a;
  }
  function reflected(o) {
    var names = [], i, ps, ms, m = [];
    try { ps = o.reflect.properties; for (i = 0; i < ps.length; i++) { if (ps[i].name.indexOf("__") !== 0 && ps[i].name !== "reflect") { names.push(ps[i].name); } } } catch (e) { names.push("ERR " + e.toString()); }
    try { ms = o.reflect.methods; for (i = 0; i < ms.length; i++) { if (ms[i].name.indexOf("__") !== 0) { m.push(ms[i].name); } } } catch (e2) { m.push("ERR " + e2.toString()); }
    return { props: names, methods: m };
  }
  function dump(o, names) {
    var a = [], i, r;
    for (i = 0; i < names.length; i++) { r = rd(o, names[i]); a.push([names[i], r.t, r.v]); }
    return a;
  }
  function differs(a, b) {
    var out = [], i;
    for (i = 0; i < a.length && i < b.length; i++) { if (PROBE.toJSON(a[i]) !== PROBE.toJSON(b[i])) { out.push({ before: a[i], after: b[i] }); } }
    return out;
  }
  function findComp(name) {
    var i;
    for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === name && app.project.item(i) instanceof CompItem) { return app.project.item(i); } }
    return null;
  }

  try {
    // 1. One layer of each kind.
    var comp = app.project.items.addComp("kinds", 400, 300, 1, 4, 30), inner = app.project.items.addComp("kinds_inner", 100, 100, 1, 2, 30), L = {};
    L.camera = comp.layers.addCamera("cam", [200, 150]);
    L.spot = comp.layers.addLight("spot", [200, 150]);
    PROBE.add("light_default_type", rd(L.spot, "lightType"));
    L.spot.lightType = LightType.SPOT;
    L.parallel = comp.layers.addLight("parallel", [200, 150]);
    L.parallel.lightType = LightType.PARALLEL;
    L.ambient = comp.layers.addLight("ambient", [200, 150]);
    L.ambient.lightType = LightType.AMBIENT;
    L.point = comp.layers.addLight("point", [200, 150]);
    L.point.lightType = LightType.POINT;
    L.nul = comp.layers.addNull();
    L.solid = comp.layers.addSolid([0.5, 0.5, 0.5], "solid", 200, 100, 1);
    L.adjustment = comp.layers.addSolid([1, 1, 1], "adj", 400, 300, 1);
    L.adjustment.adjustmentLayer = true;
    L.shape = comp.layers.addShape();
    L.textPoint = comp.layers.addText("ptext");
    L.textBox = comp.layers.addBoxText([200, 100], "box");
    L.precomp = comp.layers.add(inner);
    var footage = PROBE.attempt("footage_import", function () { var io = new ImportOptions(new File(PROBE.dataDir + "/test.svg")); var it = app.project.importFile(io); return it.name; });
    (function () {
      var i;
      for (i = 1; i <= app.project.numItems; i++) { if (app.project.item(i).name === footage) { L.footage = comp.layers.add(app.project.item(i)); } }
    })();
    (function () {
      var k, o = {}, t = {}, r = {}, tr = {};
      for (k in L) {
        if (L.hasOwnProperty(k)) {
          o[k] = row(L[k]);
          t[k] = tops(L[k]);
          r[k] = reflected(L[k]).props;
          tr[k] = kids(L[k].property("ADBE Transform Group"), 0);
        }
      }
      PROBE.add("layers", o);
      PROBE.add("top_groups", t);
      PROBE.add("reflect_props", r);
      PROBE.add("transform", tr);
    })();
    PROBE.add("class_names", (function () { var k, o = {}; for (k in L) { if (L.hasOwnProperty(k)) { o[k] = L[k].toString() + " source " + safe(function () { return L[k].source ? (L[k].source.toString() + " " + (L[k].source.mainSource ? L[k].source.mainSource.toString() : "no mainSource")) : "none"; }); } } return o; })());
    PROBE.add("camera_options", safe(function () { return kids(L.camera.property("ADBE Camera Options Group"), 0); }));
    PROBE.add("spot_options", safe(function () { return kids(L.spot.property("ADBE Light Options Group"), 0); }));
    PROBE.add("parallel_options", safe(function () { return kids(L.parallel.property("ADBE Light Options Group"), 0); }));
    PROBE.add("ambient_options", safe(function () { return kids(L.ambient.property("ADBE Light Options Group"), 0); }));
    (function () {
      var names = ["camera", "spot", "parallel", "ambient", "point"], i, o = {}, l;
      for (i = 0; i < names.length; i++) {
        l = L[names[i]];
        o[names[i]] = safe(function () { l.blendingMode = BlendingMode.ADD; return rd(l, "blendingMode"); });
      }
      PROBE.add("blendingMode_write_on_camera_and_lights", o);
    })();

    // 2. CompItem.
    var CA = ["motionBlur", "frameBlending", "pixelAspect", "shutterAngle", "shutterPhase", "displayStartTime", "displayStartFrame", "dropFrame", "resolutionFactor", "preserveNestedFrameRate", "preserveNestedResolution", "renderer", "renderers", "motionBlurSamplesPerFrame", "motionBlurAdaptiveSampleLimit", "label", "comment", "hideShyLayers", "draft3d", "time"];
    var c0 = app.project.items.addComp("c_new", 400, 300, 1, 4, 30), c2997 = app.project.items.addComp("c_2997", 400, 300, 1, 4, 29.97);
    PROBE.add("comp_defaults", dump(c0, CA));
    PROBE.add("comp_defaults_2997", dump(c2997, CA));
    PROBE.add("comp_reflect", reflected(c0));
    (function () {
      var i, o = [], writes, rds = c0.renderers, other = null;
      for (i = 0; i < rds.length; i++) { if (rds[i] !== c0.renderer) { other = rds[i]; break; } }
      writes = [["motionBlur", true], ["frameBlending", true], ["pixelAspect", 1.5], ["shutterAngle", 90], ["shutterPhase", -45], ["displayStartTime", 10], ["displayStartFrame", 77], ["dropFrame", true], ["resolutionFactor", [2, 2]], ["preserveNestedFrameRate", true], ["preserveNestedResolution", true], ["renderer", other], ["renderers", []], ["motionBlurSamplesPerFrame", 32], ["motionBlurAdaptiveSampleLimit", 256], ["label", 5], ["comment", "written"], ["hideShyLayers", true], ["draft3d", true], ["time", 1.5]];
      for (i = 0; i < writes.length; i++) {
        (function (k, v) {
          var before = rd(c0, k), res = safe(function () { c0[k] = v; return "ok"; });
          o.push({ attr: k, wrote: show(v), before: before, write: res, after: rd(c0, k) });
        })(writes[i][0], writes[i][1]);
      }
      PROBE.add("comp_writes", o);
      o = [];
      writes = [["dropFrame", true], ["displayStartTime", 10], ["displayStartFrame", 77]];
      for (i = 0; i < writes.length; i++) {
        (function (k, v) {
          var before = rd(c2997, k), res = safe(function () { c2997[k] = v; return "ok"; });
          o.push({ attr: k, wrote: show(v), before: before, write: res, after: rd(c2997, k) });
        })(writes[i][0], writes[i][1]);
      }
      PROBE.add("comp_writes_2997", o);
    })();

    // 3. Masks.
    var MA = ["rotoBezier", "maskFeatherFalloff", "maskMotionBlur", "color", "locked", "inverted", "maskMode"];
    var mc = app.project.items.addComp("masks", 400, 300, 1, 4, 30), ms = mc.layers.addSolid([0.5, 0.5, 0.5], "m", 300, 200, 1);
    function rect(x, y, w, h) { var s = new Shape(); s.vertices = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]]; s.closed = true; return s; }
    ms.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    ms.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    ms.property("ADBE Mask Parade").addProperty("ADBE Mask Atom");
    var m1 = ms.property("ADBE Mask Parade").property(1), m2 = ms.property("ADBE Mask Parade").property(2), m3 = ms.property("ADBE Mask Parade").property(3);
    PROBE.add("mask_default_path", safe(function () { var s = m1.property("ADBE Mask Shape").value; return { v: s.vertices.length, verts: s.vertices, closed: s.closed }; }));
    m1.property("ADBE Mask Shape").setValue(rect(10, 10, 100, 80));
    PROBE.add("mask_defaults", { m1: dump(m1, MA), m2: dump(m2, MA), m3: dump(m3, MA), tree: kids(m1, 0), name: m1.name, reflect: reflected(m1).props });
    (function () {
      var writes = [["rotoBezier", true], ["maskFeatherFalloff", MaskFeatherFalloff.FFO_LINEAR], ["maskMotionBlur", MaskMotionBlur.ON], ["color", [1, 0, 0]], ["inverted", true], ["maskMode", MaskMode.SUBTRACT], ["locked", true]], o = [], i;
      for (i = 0; i < writes.length; i++) {
        (function (k, v) {
          var before = rd(m1, k), res = safe(function () { m1[k] = v; return "ok"; });
          o.push({ attr: k, wrote: show(v), before: before, write: res, after: rd(m1, k) });
        })(writes[i][0], writes[i][1]);
      }
      PROBE.add("mask_writes", o);
      PROBE.add("mask_path_after_roto", safe(function () { var s = m1.property("ADBE Mask Shape").value; return { verts: s.vertices, inT: s.inTangents, outT: s.outTangents, closed: s.closed }; }));
    })();

    // 4. Markers.
    var MK = ["chapter", "cuePointName", "eventCuePoint", "url", "frameTarget", "label", "protectedRegion", "duration", "comment"];
    function markerRead(v) {
      var o = {}, i, k;
      for (i = 0; i < MK.length; i++) { k = MK[i]; o[k] = rd(v, k); }
      o.getParameters = safe(function () { return v.getParameters(); });
      return o;
    }
    var fresh = new MarkerValue("c");
    PROBE.add("marker_defaults", markerRead(fresh));
    PROBE.add("marker_reflect", reflected(fresh));
    PROBE.add("marker_empty_ctor", safe(function () { return markerRead(new MarkerValue("")); }));
    PROBE.add("marker_long_ctor", safe(function () { var p = {}; p.a = "1"; return markerRead(new MarkerValue("c", "ch", "http://u", "ft", "cp", p)); }));
    var kc = app.project.items.addComp("markers", 400, 300, 1, 4, 30), ks = kc.layers.addSolid([0.5, 0.5, 0.5], "k", 300, 200, 1);
    function fullMarker() {
      var v = new MarkerValue("cc"), p = {};
      v.chapter = "ch"; v.cuePointName = "cp"; v.eventCuePoint = !fresh.eventCuePoint; v.url = "http://u"; v.frameTarget = "ft"; v.label = 3; v.protectedRegion = true; v.duration = 1.5;
      p.a = "1"; p.b = 2;
      v.setParameters(p);
      return v;
    }
    (function () {
      var v = fullMarker(), w = fullMarker(), lm = ks.property("ADBE Marker"), cm = kc.markerProperty;
      PROBE.add("marker_on_object", markerRead(v));
      PROBE.add("marker_write_layer", safe(function () { lm.setValueAtTime(0.5, v); return "ok"; }));
      PROBE.add("marker_write_comp", safe(function () { cm.setValueAtTime(0.5, w); return "ok"; }));
      PROBE.add("marker_read_layer", safe(function () { return markerRead(lm.keyValue(1)); }));
      PROBE.add("marker_read_comp", safe(function () { return markerRead(cm.keyValue(1)); }));
      PROBE.add("marker_plain_default_layer", safe(function () { lm.setValueAtTime(1, new MarkerValue("plain")); return markerRead(lm.keyValue(2)); }));
      PROBE.add("marker_plain_default_comp", safe(function () { cm.setValueAtTime(1, new MarkerValue("plain")); return markerRead(cm.keyValue(2)); }));
    })();

    // 5. TextDocument.
    var tc = app.project.items.addComp("text", 800, 600, 1, 4, 30);
    function docOf(l) { return l.property("ADBE Text Properties").property("ADBE Text Document"); }
    var tp = tc.layers.addText("Ab 12"), tb = tc.layers.addBoxText([300, 200], "Ab 12");
    var refl = reflected(docOf(tp).value), reflB = reflected(docOf(tb).value);
    PROBE.add("text_reflect_point", refl);
    PROBE.add("text_reflect_box", reflB);
    PROBE.add("text_values_point", dump(docOf(tp).value, refl.props));
    PROBE.add("text_values_box", dump(docOf(tb).value, reflB.props));
    var TW = [["fauxBold", true], ["fauxItalic", true], ["horizontalScale", 1.5], ["verticalScale", 1.5], ["superscript", true], ["subscript", true], ["firstLineIndent", 12], ["startIndent", 12], ["endIndent", 12], ["spaceBefore", 12], ["spaceAfter", 12], ["baselineShift", 12], ["tsume", 0.5], ["leading", 77], ["autoLeading", true], ["autoLeading", false], ["allCaps", true], ["smallCaps", true], ["ligature", true], ["kerning", 50], ["composerEngine", E("ComposerEngine.LATIN_CJK_ENGINE")], ["composerEngine", E("ComposerEngine.UNIVERSAL_TYPE_ENGINE")], ["digitSet", E("DigitSet.ARABIC_DIGITS")], ["digitSet", E("DigitSet.HINDI_DIGITS")], ["direction", E("ParagraphDirection.DIRECTION_RIGHT_TO_LEFT")], ["fontCapsOption", E("FontCapsOption.FONT_ALL_CAPS")], ["fontCapsOption", E("FontCapsOption.FONT_SMALL_CAPS")], ["fontBaselineOption", E("FontBaselineOption.FONT_SUPERSCRIPT")], ["kerningType", E("FontKerningType.OPTICAL")], ["tracking", 100], ["justification", ParagraphJustification.CENTER_JUSTIFY]];
    var TWB = [];
    PROBE.add("text_enums", (function () {
      var names = ["FontBaselineOption", "FontCapsOption", "AutoKernType", "DigitSet", "ParagraphDirection", "ComposerEngine", "LeadingType", "LineJoinType", "BaselineDirection", "LineOrientation", "BoxAutoFitPolicy", "BoxFirstBaselineAlignment", "BoxVerticalAlignment"], o = {}, i;
      for (i = 0; i < names.length; i++) {
        (function (n) {
          var en = E(n), ps, j, r = {};
          if (en === undefined) { o[n] = "undefined"; return; }
          try { ps = en.reflect.properties; for (j = 0; j < ps.length; j++) { if (ps[j].name.indexOf("__") !== 0 && ps[j].name !== "reflect") { r[ps[j].name] = show(en[ps[j].name]); } } } catch (e) { r = "ERR " + e.toString(); }
          o[n] = r;
        })(names[i]);
      }
      return o;
    })());
    (function () {
      var i, d = docOf(tp).value, b = docOf(tb).value;
      function other(attr, enName, doc, list) {
        var en = E(enName), ps, j, v;
        if (en === undefined) { list.push([attr, undefined]); return; }
        ps = en.reflect.properties;
        for (j = 0; j < ps.length; j++) {
          if (ps[j].name.indexOf("__") !== 0 && ps[j].name !== "reflect") {
            v = en[ps[j].name];
            if (typeof v === "number" && v !== doc[attr]) { list.push([attr, v]); }
          }
        }
      }
      other("fontBaselineOption", "FontBaselineOption", d, TW);
      other("autoKernType", "AutoKernType", d, TW);
      other("leadingType", "LeadingType", d, TW);
      other("lineJoinType", "LineJoinType", d, TW);
      other("baselineDirection", "BaselineDirection", d, TW);
      other("lineOrientation", "LineOrientation", d, TW);
      TW.push(["fontSize", 48]);
      TW.push(["fillColor", [0.2, 0.4, 0.6]]);
      TW.push(["applyStroke", true]);
      TW.push(["strokeColor", [1, 0, 0]]);
      TW.push(["strokeWidth", 3]);
      TW.push(["strokeOverFill", false]);
      TW.push(["applyFill", false]);
      TW.push(["autoHyphenate", false]);
      TW.push(["everyLineComposer", true]);
      TW.push(["hangingRoman", true]);
      TW.push(["noBreak", true]);
      TW.push(["font", "Inter-Regular"]);
      TW.push(["text", "Cd 34"]);
      TWB = [];
      other("boxAutoFitPolicy", "BoxAutoFitPolicy", b, TWB);
      other("boxFirstBaselineAlignment", "BoxFirstBaselineAlignment", b, TWB);
      other("boxVerticalAlignment", "BoxVerticalAlignment", b, TWB);
      TWB.push(["boxInsetSpacing", 5]);
      TWB.push(["boxFirstBaselineAlignmentMinimum", 5]);
      TWB.push(["boxOverflow", true]);
      TWB.push(["boxTextPos", [-100, -50]]);
      TWB.push(["boxTextSize", [200, 100]]);
    })();
    PROBE.add("text_write_values", (function () { var i, a = []; for (i = 0; i < TW.length; i++) { a.push([TW[i][0], show(TW[i][1])]); } return a; })());
    // A setValue of the document as read: does anything move, and does it go on moving.
    PROBE.attempt("noop_setvalue", function () {
      var o = {};
      function trips(l, n) {
        var p = docOf(l), a = dump(p.value, refl.props), out = [], i, b, v;
        for (i = 0; i < n; i++) { p.setValue(p.value); b = dump(p.value, refl.props); out.push(differs(a, b)); a = b; }
        v = l.property("ADBE Text Properties");
        return out;
      }
      var l1 = tc.layers.addText("noop1");
      o.plain = trips(l1, 5);
      var l2 = tc.layers.addText("noop2"), p2 = docOf(l2), d2 = p2.value;
      d2.fillColor = [0.2, 0.4, 0.6];
      p2.setValue(d2);
      o.color_written = rd(p2.value, "fillColor");
      o.color_trips = trips(l2, 3);
      var l3 = tc.layers.addText("noop3"), p3 = docOf(l3), d3 = p3.value;
      d3.applyStroke = true; d3.strokeColor = [0.2, 0.4, 0.6]; d3.strokeWidth = 3;
      p3.setValue(d3);
      o.stroke_written = rd(p3.value, "strokeColor");
      o.stroke_trips = trips(l3, 3);
      return o;
    });
    function textWrites(make, names, TW) {
      var o = [], i;
      for (i = 0; i < TW.length; i++) {
        (function (k, v) {
          var l = make(), p = docOf(l), d = p.value, before = dump(d, names), assign, set, after, r = { attr: k, wrote: show(v) };
          r.before = rd(d, k);
          assign = safe(function () { d[k] = v; return "ok"; });
          r.assign = assign;
          r.held = rd(d, k);
          set = safe(function () { p.setValue(d); return "ok"; });
          r.setValue = set;
          r.after = rd(p.value, k);
          after = dump(p.value, names);
          r.changed = differs(before, after);
          l.remove();
          o.push(r);
        })(TW[i][0], TW[i][1]);
      }
      return o;
    }
    PROBE.add("text_writes_point", textWrites(function () { return tc.layers.addText("Ab 12"); }, refl.props, TW));
    PROBE.add("text_writes_box", textWrites(function () { return tc.layers.addBoxText([300, 200], "Ab 12"); }, reflB.props, TW));
    PROBE.add("text_writes_box_only", textWrites(function () { return tc.layers.addBoxText([300, 200], "Ab 12"); }, reflB.props, TWB));

    // p46 wrote boxTextPos [0, 0] and read no change. Here [-100, -50] took. Which writes take.
    PROBE.attempt("box_pos_cases", function () {
      var vals = [[0, 0], [10, 10], [-100, -50], [-150, -100], [-150, 0], [0.5, 0.5]], o = [], i;
      for (i = 0; i < vals.length; i++) {
        (function (v) {
          var l = tc.layers.addBoxText([300, 200], "Ab 12"), p = docOf(l), d = p.value, r = { wrote: v, before: d.boxTextPos, locs_before: d.baselineLocs };
          d.boxTextPos = v;
          r.held = d.boxTextPos;
          r.set = safe(function () { p.setValue(d); return "ok"; });
          r.after = p.value.boxTextPos;
          r.locs_after = p.value.baselineLocs;
          r.size_after = p.value.boxTextSize;
          r.rect = safe(function () { var q = l.sourceRectAtTime(0, false); return [q.left, q.top, q.width, q.height]; });
          l.remove();
          o.push(r);
        })(vals[i]);
      }
      return o;
    });

    // 6. Two styles in one document, through characterRange.
    PROBE.attempt("run_reflect", function () {
      var l = tc.layers.addText("AAABBB"), d = docOf(l).value, r = d.characterRange(0, 3), f = reflected(r), o = { reflect: f };
      o.values = dump(r, f.props);
      l.name = "run_reflect";
      return o;
    });
    function runNames() {
      var l = tc.layers.addText("AAABBB"), f = reflected(docOf(l).value.characterRange(0, 3));
      l.remove();
      return f.props;
    }
    var RN = safe(runNames);
    PROBE.add("run_writes", (RN instanceof Array) ? (function () {
      var o = [], i;
      for (i = 0; i < TW.length; i++) {
        (function (k, v) {
          var l = tc.layers.addText("AAABBB"), p = docOf(l), d = p.value, r2, row = { attr: k, wrote: show(v) };
          row.doc_before = rd(d, k);
          row.range_call = safe(function () { r2 = d.characterRange(3, 6); return "ok"; });
          row.range_before = r2 ? rd(r2, k) : "no range";
          row.assign = safe(function () { r2[k] = v; return "ok"; });
          row.setValue = safe(function () { p.setValue(d); return "ok"; });
          row.first_run = safe(function () { return rd(p.value.characterRange(0, 3), k); });
          row.second_run = safe(function () { return rd(p.value.characterRange(3, 6), k); });
          row.whole_range = safe(function () { return rd(p.value.characterRange(0, 6), k); });
          row.doc_after = rd(p.value, k);
          l.remove();
          o.push(row);
        })(TW[i][0], TW[i][1]);
      }
      return o;
    })() : RN);
    var two = tc.layers.addText("AAABBB");
    two.name = "two_styles";
    PROBE.attempt("two_write", function () {
      var p = docOf(two), d = p.value, r2 = d.characterRange(3, 6), o = {};
      o.size = safe(function () { r2.fontSize = 60; return "ok"; });
      o.fill = safe(function () { r2.fillColor = [1, 0, 0]; return "ok"; });
      o.bold = safe(function () { r2.fauxBold = true; return "ok"; });
      o.italic = safe(function () { r2.fauxItalic = true; return "ok"; });
      o.tracking = safe(function () { r2.tracking = 100; return "ok"; });
      o.shift = safe(function () { r2.baselineShift = 10; return "ok"; });
      o.hscale = safe(function () { r2.horizontalScale = 1.5; return "ok"; });
      o.set = safe(function () { p.setValue(d); return "ok"; });
      return o;
    });
    function twoRead(l) {
      var p = docOf(l), d = p.value, o = {}, f = RN instanceof Array ? RN : refl.props;
      o.doc = safe(function () { return dump(d, refl.props); });
      o.first = safe(function () { return dump(d.characterRange(0, 3), f); });
      o.second = safe(function () { return dump(d.characterRange(3, 6), f); });
      o.whole = safe(function () { return dump(d.characterRange(0, 6), f); });
      return o;
    }
    PROBE.add("two_read", twoRead(two));

    // 7. Everything that took a write, after a real save, close and open.
    PROBE.add("save", safe(function () { app.project.save(new File(ROUND)); return "ok"; }));
    PROBE.add("close_open", safe(function () { app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); app.open(new File(ROUND)); return "ok"; }));
    PROBE.attempt("reopened_comp", function () { return dump(findComp("c_new"), CA); });
    PROBE.attempt("reopened_comp_2997", function () { return dump(findComp("c_2997"), CA); });
    PROBE.attempt("reopened_mask", function () { return dump(findComp("masks").layer(1).property("ADBE Mask Parade").property(1), MA); });
    PROBE.attempt("reopened_marker_layer", function () { return markerRead(findComp("markers").layer(1).property("ADBE Marker").keyValue(1)); });
    PROBE.attempt("reopened_marker_comp", function () { return markerRead(findComp("markers").markerProperty.keyValue(1)); });
    PROBE.attempt("reopened_two", function () { var i, c = findComp("text"); for (i = 1; i <= c.numLayers; i++) { if (c.layer(i).name === "two_styles") { return twoRead(c.layer(i)); } } return "not found"; });
    PROBE.attempt("reopened_kinds", function () { var i, c = findComp("kinds"), o = {}; for (i = 1; i <= c.numLayers; i++) { o[c.layer(i).name] = row(c.layer(i)); } return o; });
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
