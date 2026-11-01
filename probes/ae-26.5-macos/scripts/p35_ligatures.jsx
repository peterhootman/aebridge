#include "evidence.jsx"
// p35_ligatures: does After Effects form ligatures and contextual alternates by default. `fi` in Roboto and Times, and `->` in Inter, next to each of their
// characters alone, next to the ligature as its own code point (U+FB01) and the arrow (U+2192), widths through sourceRectAtTime. A frame goes
// out from a second script, since saveFrameToPng finishes after a script returns (REPORT.md section 18). Run with
// `aeb probe run p35_ligatures`, alone: it closes the open project unsaved.
(function () {
  PROBE.begin("p35_ligatures");
  try {
    var comp = app.project.items.addComp("lig", 900, 1500, 1, 1, 30);
    var bg = comp.layers.addSolid([1, 1, 1], "white", 900, 1500, 1);
    function row(i, text, font, x, on) {
      var t = comp.layers.addText(text);
      var src = t.property("ADBE Text Properties").property("ADBE Text Document");
      var d = src.value;
      d.font = font;
      d.fontSize = 120;
      d.applyFill = true;
      d.fillColor = [0, 0, 0];
      d.applyStroke = false;
      d.justification = ParagraphJustification.LEFT_JUSTIFY;
      if (on) d.ligature = true;
      src.setValue(d);
      t.property("ADBE Transform Group").property("ADBE Position").setValue([x, 120 + i * 118]);
      var read = src.value, r = t.sourceRectAtTime(0, false);
      var o = { text: text, font: read.font, width: r.width, left: r.left, top: r.top, height: r.height, baseline: read.baselineLocs };
      try { o.ligature = read.ligature; } catch (e) { o.ligature = "ERR " + e.toString(); }
      try { o.substitute = read.fontObject.isSubstitute; o.family = read.fontObject.familyName; o.location = read.fontLocation; } catch (e3) { o.substitute = "ERR " + e3.toString(); }
      try { o.digitSet = read.digitSet; } catch (e2) { o.digitSet = "ERR"; }
      return o;
    }
    var LIG = String.fromCharCode(0xFB01), ARROW = String.fromCharCode(0x2192);
    var cases = [["fi", "Roboto-Regular"], ["f", "Roboto-Regular"], ["i", "Roboto-Regular"], [LIG, "Roboto-Regular"],
      ["fi", "Times-Roman"], ["f", "Times-Roman"], ["i", "Times-Roman"], [LIG, "Times-Roman"],
      ["->", "Inter-Regular"], ["-", "Inter-Regular"], [">", "Inter-Regular"], [ARROW, "Inter-Regular"]];
    var i, out = [];
    for (i = 0; i < cases.length; i++) out.push(row(i, cases[i][0], cases[i][1], 40));
    // The same three strings with the document's own switch on, in a second column.
    var on = [];
    try {
      on.push(row(0, "fi", "Roboto-Regular", 450, true));
      on.push(row(4, "fi", "Times-Roman", 450, true));
      on.push(row(8, "->", "Inter-Regular", 450, true));
    } catch (e4) { PROBE.err("ligature_on", e4); }
    PROBE.add("ligature_on", on);
    PROBE.add("rows", out);
  } catch (e) { PROBE.err("main", e); }
  PROBE.end();
})();
