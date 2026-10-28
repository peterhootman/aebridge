// evidence.jsx : shared evidence channel for the AE probe suite (ES3 only).
// Results are accumulated in PROBE.rec and flushed as folder items named
//   PROBE:<probeName>:<index 000>:<chunk>   (chunk <= 200 ASCII chars of the JSON)
// then the project is saved to <outDir>/<probeName>.aep. Node's extract.mjs reassembles the JSON.
var PROBE = {
  name: "unnamed",
  outDir: "/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/aeprobe/results",
  dataDir: "/private/tmp/claude-501/-Users-peterhootman-Apps-Claude/bb083605-d31a-4837-97f6-ba48c5dc828a/scratchpad/aeprobe/data",
  rec: {},
  order: [],
  chunkSize: 200,
  t0: 0
};
PROBE.add = function (key, value) {
  if (!this.rec.hasOwnProperty(key)) this.order.push(key);
  this.rec[key] = value;
};
PROBE.err = function (label, e) {
  var s;
  try { s = e.toString() + " line " + e.line; } catch (x) { s = String(e); }
  this.add("ERROR_" + label, s);
  return s;
};
PROBE.attempt = function (label, fn) {
  // runs fn(), records its return value under label, or the error
  try { var v = fn(); this.add(label, (v === undefined) ? "ok" : v); return v; }
  catch (e) { this.err(label, e); return undefined; }
};
PROBE.now = function () { return new Date().getTime(); };
PROBE.quote = function (s) {
  s = String(s);
  var out = '"';
  for (var i = 0; i < s.length; i++) {
    var c = s.charCodeAt(i), ch = s.charAt(i);
    if (ch === '"') out += '\\"';
    else if (ch === '\\') out += '\\\\';
    else if (c < 32 || c > 126) {
      var h = c.toString(16);
      while (h.length < 4) h = "0" + h;
      out += "\\u" + h;
    } else out += ch;
  }
  return out + '"';
};
PROBE.toJSON = function (v, depth) {
  depth = depth || 0;
  if (depth > 12) return '"<depth>"';
  var t = typeof v;
  if (v === null || v === undefined) return "null";
  if (t === "number") return (isFinite(v)) ? String(v) : "null";
  if (t === "boolean") return v ? "true" : "false";
  if (t === "string") return this.quote(v);
  if (t === "function") return "null";
  if (v instanceof Array) {
    var parts = [];
    for (var i = 0; i < v.length; i++) parts.push(this.toJSON(v[i], depth + 1));
    return "[" + parts.join(",") + "]";
  }
  if (t === "object") {
    var ps = [], n = 0;
    for (var k in v) {
      var val;
      try { val = v[k]; } catch (e) { val = "<err>"; }
      if (typeof val === "function") continue;
      ps.push(this.quote(k) + ":" + this.toJSON(val, depth + 1));
      n++;
    }
    if (n === 0) {
      // host object with no enumerable props: fall back to toString
      var s; try { s = String(v); } catch (e2) { s = "<object>"; }
      if (s !== "[object Object]") return this.quote(s);
    }
    return "{" + ps.join(",") + "}";
  }
  return this.quote(String(v));
};
PROBE.json = function () {
  var ps = [];
  for (var i = 0; i < this.order.length; i++) {
    var k = this.order[i];
    ps.push(this.quote(k) + ":" + this.toJSON(this.rec[k]));
  }
  return "{" + ps.join(",") + "}";
};
PROBE.pad3 = function (n) { var s = String(n); while (s.length < 3) s = "0" + s; return s; };
PROBE.flush = function () {
  var json = this.json();
  json = json.replace(/[\r\n]/g, " ");
  var chunks = [];
  // AE trims leading/trailing whitespace from item names: never split next to a space
  var i = 0;
  while (i < json.length) {
    var end = Math.min(i + this.chunkSize, json.length);
    while (end < json.length && end > i + 1 && (json.charAt(end - 1) === " " || json.charAt(end) === " ")) end--;
    chunks.push(json.substring(i, end));
    i = end;
  }
  var made = 0;
  for (var c = 0; c < chunks.length; c++) {
    var f = app.project.items.addFolder("PROBE:" + this.name + ":" + this.pad3(c) + ":" + chunks[c]);
    made++;
  }
  var f2 = app.project.items.addFolder("PROBE:" + this.name + ":END:" + chunks.length);
  var saved = "no";
  try { app.project.save(new File(this.outDir + "/" + this.name + ".aep")); saved = "ok"; } catch (e) { saved = "err " + e.toString(); }
  return saved;
};
PROBE.begin = function (name) {
  this.name = name;
  this.t0 = this.now();
  try { app.beginSuppressDialogs(); } catch (e) {}
  try { if (app.project) app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES); } catch (e) { this.err("closeProject", e); }
  try { app.newProject(); } catch (e) { this.err("newProject", e); }
  this.add("probe", name);
  this.add("app_version", app.version);
};
PROBE.pngs = [];
PROBE.end = function () {
  this.add("elapsed_ms", this.now() - this.t0);
  var pc = {};
  for (var i = 0; i < this.pngs.length; i++) { var f = new File(this.outDir + "/" + this.pngs[i]); pc[this.pngs[i]] = f.exists ? f.length : "missing"; }
  this.add("png_files_at_end", pc);
  var r = this.flush();
  try { app.endSuppressDialogs(false); } catch (e) {}
  return r;
};
PROBE.savePng = function (comp, timeSec, fileName) {
  try {
    app.project.bitsPerChannel = 8;
    comp.openInViewer();
    comp.saveFrameToPng(timeSec, new File(this.outDir + "/" + fileName));
    this.pngs.push(fileName);
  } catch (e) { this.err("png_" + fileName, e); }
};
// value type names
PROBE.pvtName = function (pvt) {
  var names = ["NO_VALUE","ThreeD_SPATIAL","ThreeD","TwoD_SPATIAL","TwoD","OneD","COLOR","CUSTOM_VALUE","MARKER","LAYER_INDEX","MASK_INDEX","SHAPE","TEXT_DOCUMENT"];
  for (var i = 0; i < names.length; i++) { try { if (PropertyValueType[names[i]] === pvt) return names[i]; } catch (e) {} }
  return "?" + pvt;
};
PROBE.interpName = function (it) {
  var names = ["LINEAR","BEZIER","HOLD"];
  for (var i = 0; i < names.length; i++) { try { if (KeyframeInterpolationType[names[i]] === it) return names[i]; } catch (e) {} }
  return "?" + it;
};
PROBE.ease = function (arr) {
  var out = [];
  for (var i = 0; i < arr.length; i++) out.push({ speed: arr[i].speed, influence: arr[i].influence });
  return out;
};
PROBE.deselectAll = function (comp) {
  var n = 0;
  try { while (comp.selectedProperties.length > 0) { comp.selectedProperties[0].selected = false; n++; if (n > 5000) break; } } catch (e) {}
  for (var i = 1; i <= comp.numLayers; i++) { try { comp.layer(i).selected = false; } catch (e2) {} }
};
