#include "evidence.jsx"
(function () {
  PROBE.begin("p11_svg");
  function safe(fn) { try { return fn(); } catch (e) { return "ERR " + e.toString(); } }
  var svgPath = PROBE.dataDir + "/test.svg";
  try {
    var f = new File(svgPath);
    PROBE.add("svg_exists", f.exists);
    var io = new ImportOptions(f);
    var can = {};
    var types = ["FOOTAGE", "COMP", "COMP_CROPPED_LAYERS", "PROJECT"];
    for (var i = 0; i < types.length; i++) can[types[i]] = safe(function () { return io.canImportAs(ImportAsType[types[i]]); });
    PROBE.add("canImportAs", can);
    PROBE.add("io_default", { importAs: safe(function () { return String(io.importAs); }), sequence: safe(function () { return io.sequence; }), forceAlphabetical: safe(function () { return io.forceAlphabetical; }) });
    var comp = app.project.items.addComp("p11", 200, 120, 1, 1, 30);
    comp.layers.addSolid([1, 1, 1], "bg", 200, 120, 1);
    var imported = null;
    for (var t = 0; t < types.length; t++) {
      if (can[types[t]] !== true) continue;
      var r = { type: types[t] };
      try {
        var io2 = new ImportOptions(new File(svgPath));
        io2.importAs = ImportAsType[types[t]];
        var before = app.project.numItems, beforeNames = {};
        for (var b = 1; b <= app.project.numItems; b++) beforeNames[app.project.item(b).name + "|" + app.project.item(b).typeName] = true;
        var item = app.project.importFile(io2);
        r.numItems_added = app.project.numItems - before;
        r.returned_item = item ? (item.name + " [" + item.typeName + "]") : null;
        r.newItems = [];
        for (var nn = 1; nn <= app.project.numItems; nn++) { var it2 = app.project.item(nn), key = it2.name + "|" + it2.typeName; if (!beforeNames[key]) { var d2 = { name: it2.name, typeName: it2.typeName }; if (it2.typeName === "Composition") { d2.layers = []; for (var q2 = 1; q2 <= it2.numLayers; q2++) d2.layers.push(it2.layer(q2).name + (it2.layer(q2) instanceof ShapeLayer ? " [Shape]" : " [AV]")); d2.size = [it2.width, it2.height]; } r.newItems.push(d2); } }
        if (!item) { PROBE.add("import_" + types[t], r); continue; }
        r.item = { name: item.name, typeName: item.typeName, w: item.width, h: item.height, hasVideo: safe(function () { return item.hasVideo; }), isStill: safe(function () { return item.mainSource ? item.mainSource.isStill : "n/a"; }), duration: item.duration, pixelAspect: item.pixelAspect, mainSourceType: safe(function () { return item.mainSource ? String(item.mainSource.constructor.name) : "n/a"; }), hasAlpha: safe(function () { return item.mainSource.alphaMode === undefined ? "n/a" : String(item.mainSource.alphaMode); }) };
        if (item.typeName === "Composition") {
          r.compLayers = [];
          for (var k = 1; k <= item.numLayers; k++) { var ll = item.layer(k); r.compLayers.push({ name: ll.name, isShape: (ll instanceof ShapeLayer), isAV: (ll instanceof AVLayer), source: safe(function () { return ll.source ? ll.source.name + "/" + ll.source.typeName : null; }) }); }
        }
        var all = []; for (var n = 1; n <= app.project.numItems; n++) all.push(app.project.item(n).name + " [" + app.project.item(n).typeName + "]");
        r.projectItems = all;
        if (!imported && item.typeName === "Footage") imported = item;
      } catch (e) { r.err = e.toString(); }
      PROBE.add("import_" + types[t], r);
    }
    if (imported) {
      var lay = comp.layers.add(imported);
      PROBE.add("footageLayer", { name: lay.name, isShape: (lay instanceof ShapeLayer), isAV: (lay instanceof AVLayer), w: lay.width, h: lay.height, canSetCollapse: lay.canSetCollapseTransformation, numProps: lay.numProperties });
      PROBE.savePng(comp, 0, "p11_footage.png");
      // Create Shapes from Vector Layer
      var id = safe(function () { return app.findMenuCommandId("Create Shapes from Vector Layer"); });
      comp.openInViewer(); PROBE.deselectAll(comp); lay.selected = true;
      var before2 = comp.numLayers;
      var ex = safe(function () { app.executeCommand(id); return "ok"; });
      var R2 = { commandId: id, exec: ex, numLayers_before: before2, numLayers_after: comp.numLayers, layers: [] };
      for (var m = 1; m <= comp.numLayers; m++) {
        var L = comp.layer(m), d = { name: L.name, isShape: (L instanceof ShapeLayer), enabled: L.enabled };
        if (L instanceof ShapeLayer) {
          var root = L.property("ADBE Root Vectors Group"); d.numGroups = root.numProperties; d.groups = [];
          for (var g = 1; g <= root.numProperties && g <= 12; g++) { var G = root.property(g); var kids = []; try { var cc = G.property("ADBE Vectors Group"); for (var q = 1; q <= cc.numProperties; q++) kids.push(cc.property(q).matchName.replace("ADBE Vector ", "")); } catch (e) { kids.push("?"); } d.groups.push(G.name + ": " + kids.join(",")); }
        }
        R2.layers.push(d);
      }
      PROBE.add("createShapesFromVectorLayer", R2);
      PROBE.savePng(comp, 0, "p11_shapes.png");
    }
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
