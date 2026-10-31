// 20-log: the run log, the progress palette, the report palette and the structured warning records.
//
// The progress palette is created first in main(), before anything that can throw, and is updated every 10
// layers. At the end the report palette shows run.json's summary lines, every warning and failure, the
// run.json text and a checksum line, in a selectable read-only EditText (section 6.2). No modal alert is
// shown unless AEB_MANIFEST.options.finalAlert is true: a modal alert would block `aeb ae run`, whose
// osascript call cannot dismiss it (probes/ae-26.5-macos/REPORT.md, launcher requirements).
//
// The transparent windows AE 26.5 holds until it quits are its own, not these palettes: after unattended runs that opened
// no palette it held 49 native `Save Project` and 18 native `Executing Script <file>...` windows, one per save and one per
// script (2026-10-31, probes/ae-26.5-macos/REPORT.md section 17), and the channel's one save per part adds to the pile. No
// script reaches those. AE's engine keeps globals between runs and whether close() alone releases a palette was never
// measured, so a palette stays on a short lead: every window sits in one AEB.ui slot, AEB.dropWindow is the one way out of
// it (slot cleared, callback cleared, close), no window keeps a closure over ctx, and $.gc() runs at the start of a run and
// after the progress palette goes. An unattended run (EVIDENCE/.unattended, written by aeb ae run; 30-locate) creates no
// window at all: nobody is there to read one, and the report text still reaches run.json and the folder channel.
//
// Non-fatal findings use scottlaren's record shape: { type, code, layerName, token, detail } pushed to
// run.json.warnings through AEB.warn. Every code is a docs/report-codes.md code.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.ui = AEB.ui || {};

AEB.log = function (ctx, line) {
  ctx.logBuf.push(String(line));
};

// Lets go of the window in one AEB.ui slot; false when the slot was empty. Never throws: a window a script can no
// longer reach is exactly what this is for.
AEB.dropWindow = function (slot) {
  var w = AEB.ui[slot];
  AEB.ui[slot] = null;
  if (!w) {
    return false;
  }
  try {
    w.onClose = null;
  } catch (e0) {
    // a dead window
  }
  try {
    w.close();
  } catch (e1) {
    // already closed
  }
  return true;
};

AEB.collectWindows = function () {
  try {
    $.gc();
  } catch (e) {
    // the next collection the engine runs by itself does the same
  }
};

// The start of a run: nothing an earlier run left stays up. That run's own slots always go; an unattended run also
// clears the exporter's, because it must end with no window at all.
AEB.logReset = function (ctx) {
  var slots = ctx.unattended ? ['progress', 'report', 'exportProgress', 'exportReport'] : ['progress', 'report'], i;
  for (i = 0; i < slots.length; i++) {
    AEB.dropWindow(slots[i]);
  }
  AEB.collectWindows();
};

AEB.logCreate = function (ctx) {
  var w, title = 'aebridge build';
  ctx.ui = null;
  AEB.logReset(ctx);
  if (ctx.unattended) {
    return;
  }
  try {
    if (ctx.manifest && ctx.manifest.name) {
      title = 'aebridge build: ' + ctx.manifest.name;
    }
    w = new Window('palette', title);
    AEB.ui.progress = w;
    w.orientation = 'column';
    w.alignChildren = ['fill', 'top'];
    ctx.ui = { win: w };
    ctx.ui.status = w.add('statictext', undefined, 'Starting');
    ctx.ui.status.characters = 60;
    ctx.ui.bar = w.add('progressbar', undefined, 0, 100);
    ctx.ui.bar.preferredSize = [360, 12];
    w.show();
  } catch (e) {
    ctx.ui = null;
    AEB.dropWindow('progress');
  }
};

// The end of a run: the progress palette goes, whatever happened. Safe to call twice.
AEB.logClose = function (ctx) {
  ctx.ui = null;
  if (AEB.dropWindow('progress')) {
    AEB.collectWindows();
  }
};

AEB.logStatus = function (ctx, text, done, total) {
  if (!ctx.ui) {
    return;
  }
  try {
    ctx.ui.status.text = String(text);
    if (total > 0) {
      ctx.ui.bar.maxvalue = total;
      ctx.ui.bar.value = Math.min(done, total);
    }
    if (typeof ctx.ui.win.update === 'function') {
      ctx.ui.win.update();
    }
  } catch (e) {
    // the palette is a convenience; a failure to draw it never fails the build
  }
};

// Layer progress: the palette is redrawn every 10 layers and on the last one.
AEB.logProgress = function (ctx) {
  var n = ctx.layersDone, total = ctx.layersTotal;
  if (n % 10 === 0 || n === total) {
    AEB.logStatus(ctx, 'Built ' + n + ' of ' + total + ' layers', n, total);
  }
};

// One warning record. layer is an IR layer (or null); detail is plain text.
AEB.warn = function (ctx, type, code, layer, detail) {
  var rec = { type: type, code: code, detail: String(detail) };
  if (layer) {
    if (layer.name !== undefined) {
      rec.layerName = String(layer.name);
    }
    if (layer.token !== undefined) {
      rec.token = layer.token;
    } else if (layer.id !== undefined) {
      rec.token = AEB.tokenOf(layer.id, layer.ae ? layer.ae.comment : '');
    }
  }
  ctx.run.warnings.push(rec);
  AEB.log(ctx, code + (rec.layerName ? ' [' + rec.layerName + ']' : '') + ': ' + rec.detail);
  return rec;
};

AEB.summaryLines = function (ctx) {
  var s = ctx.run.summary, lines = [];
  lines.push('aebridge ' + AEB.RUNTIME_VERSION + ' build ' + ctx.run.buildId + (ctx.fatal ? ' STOPPED' : ''));
  lines.push('layers ' + s.layers + ', built ' + s.built + ', failed ' + s.failed + ', skipped ' + s.skipped +
    ', text ' + s.textLayers + ', substituted fonts ' + s.substitutedFonts);
  lines.push('presets ' + s.presets + ', preset failures ' + s.presetFailures + ', ' + Math.round(s.ms) + ' ms');
  lines.push('After Effects ' + ctx.run.app.version + ' (' + ctx.run.app.os + '), calibration ' + ctx.run.calibration +
    ', write preference ' + (ctx.run.pref ? ctx.run.pref.state : 'unknown'));
  if (ctx.fatal) {
    lines.push('STOPPED at ' + ctx.fatal.step + ': ' + ctx.fatal.error);
  }
  return lines;
};

// The report palette, in its slot so it outlives the script until a human closes it or the next run replaces it. A
// separate function because a closure keeps its whole activation: the Close button must not keep ctx (and the run's
// data) alive. onClose covers the title bar's close button, which skips onClick.
AEB.reportWindow = function (title, text) {
  var w, et, btn;
  AEB.dropWindow('report');
  try {
    w = new Window('palette', title, undefined, { resizeable: true });
    AEB.ui.report = w;
    w.orientation = 'column';
    w.alignChildren = ['fill', 'fill'];
    et = w.add('edittext', undefined, text, { multiline: true, readonly: true, scrolling: true });
    et.preferredSize = [640, 420];
    btn = w.add('button', undefined, 'Close');
    btn.onClick = function () {
      AEB.dropWindow('report');
    };
    w.onClose = function () {
      if (AEB.ui.report === w) {
        AEB.ui.report = null;
      }
      return true;
    };
    w.show();
  } catch (e) {
    // no palette: the text still reaches run.json and the folder channel
    AEB.dropWindow('report');
  }
};

// Summary lines, the log, the JSON and its checksum line. Returns the text; a human gets it in the report palette,
// an unattended run gets neither the palette nor the final alert, which would hold the launch until someone answers.
AEB.logReport = function (ctx, json) {
  var lines, text, i;
  AEB.logClose(ctx);
  lines = AEB.summaryLines(ctx);
  for (i = 0; i < ctx.evidenceNotes.length; i++) {
    lines.push(ctx.evidenceNotes[i]);
  }
  lines.push('');
  for (i = 0; i < ctx.logBuf.length; i++) {
    lines.push(ctx.logBuf[i]);
  }
  if (json) {
    lines.push('');
    lines.push('run.json:');
    lines.push(json);
    lines.push('#aeb-crc32 ' + (typeof AEB.crc32 === 'function' ? AEB.crc32(json) : 'unavailable') + ' ' + json.length);
  }
  text = lines.join('\r');
  if (ctx.unattended) {
    return text;
  }
  AEB.reportWindow('aebridge report: ' + (ctx.manifest && ctx.manifest.name ? ctx.manifest.name : ''), text);
  if (ctx.manifest && ctx.manifest.options && ctx.manifest.options.finalAlert === true) {
    try {
      alert(lines.slice(0, 6).join('\r'));
    } catch (e2) {
      // nothing else to do
    }
  }
  return text;
};
