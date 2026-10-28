// 20-log: the run log, the progress palette, the report palette and the structured warning records.
//
// The progress palette is created first in main(), before anything that can throw, and is updated every 10
// layers. At the end the report palette shows run.json's summary lines, every warning and failure, the
// run.json text and a checksum line, in a selectable read-only EditText (section 6.2). No modal alert is
// shown unless AEB_MANIFEST.options.finalAlert is true: a modal alert would block `aeb ae run`, whose
// osascript call cannot dismiss it (probes/ae-26.5-macos/REPORT.md, launcher requirements).
//
// Non-fatal findings use scottlaren's record shape: { type, code, layerName, token, detail } pushed to
// run.json.warnings through AEB.warn. Every code is a docs/report-codes.md code.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.ui = AEB.ui || {};

AEB.log = function (ctx, line) {
  ctx.logBuf.push(String(line));
};

AEB.logCreate = function (ctx) {
  var w, title = 'aebridge build';
  ctx.ui = null;
  try {
    if (ctx.manifest && ctx.manifest.name) {
      title = 'aebridge build: ' + ctx.manifest.name;
    }
    if (AEB.ui.progress) {
      try {
        AEB.ui.progress.close();
      } catch (e0) {
        // a stale palette from an earlier run
      }
    }
    w = new Window('palette', title);
    w.orientation = 'column';
    w.alignChildren = ['fill', 'top'];
    ctx.ui = { win: w };
    ctx.ui.status = w.add('statictext', undefined, 'Starting');
    ctx.ui.status.characters = 60;
    ctx.ui.bar = w.add('progressbar', undefined, 0, 100);
    ctx.ui.bar.preferredSize = [360, 12];
    w.show();
    AEB.ui.progress = w;
  } catch (e) {
    ctx.ui = null;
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

// The report palette: summary lines, the log, the JSON and its checksum line. Returns the text shown.
AEB.logReport = function (ctx, json) {
  var lines = AEB.summaryLines(ctx), text, w, et, btn, i;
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
  if (ctx.ui && ctx.ui.win) {
    try {
      ctx.ui.win.close();
    } catch (e0) {
      // already closed
    }
  }
  try {
    if (AEB.ui.report) {
      try {
        AEB.ui.report.close();
      } catch (e1) {
        // a stale palette from an earlier run
      }
    }
    w = new Window('palette', 'aebridge report: ' + (ctx.manifest && ctx.manifest.name ? ctx.manifest.name : ''), undefined, { resizeable: true });
    w.orientation = 'column';
    w.alignChildren = ['fill', 'fill'];
    et = w.add('edittext', undefined, text, { multiline: true, readonly: true, scrolling: true });
    et.preferredSize = [640, 420];
    btn = w.add('button', undefined, 'Close');
    btn.onClick = function () {
      w.close();
    };
    w.show();
    AEB.ui.report = w;
  } catch (e) {
    // no palette: the text still reaches run.json and the folder channel
  }
  if (ctx.manifest && ctx.manifest.options && ctx.manifest.options.finalAlert === true) {
    try {
      alert(lines.slice(0, 6).join('\r'));
    } catch (e2) {
      // nothing else to do
    }
  }
  return text;
};
