// 80-output (exporter): the three channels of section 11.1 and the report palette.
//
//   file     EVIDENCE/export-<nn>.json through AEB.evidence.writeText (UTF-8, Unix line feeds, set before
//            open('w')); needs the write preference, so it falls back to folders when the preference is off
//            or the write fails.
//   folders  the folder channel of section 6.8 (lib/aeb-evidence.jsx), saved as EVIDENCE/export-<nn>.aep
//            (split parts export-<nn>.<k>.aep), then the project is saved back to its own file; a project that
//            never had a file is saved as export-working.aep in the handoff folder, and the palette says so.
//   pages    a modal ScriptUI dialog showing one page at a time: a single line of minified ASCII JSON of at
//            most pageChars characters, then a line `#aeb-page <n>/<N> <crc32>` (the crc32 covers the JSON
//            line only). After et.text = page the dialog asserts et.text.length === page.length; on a
//            mismatch the page size is halved and the text re-paged, and the final size is reported.
// The channel is chosen before serialization, because ExportDoc.channel names it. An unattended run (aeb ae run) has
// no one to page through a modal dialog, so it takes the folder channel instead of pages, and it shows no report
// palette: the same window rules as the builder's 20-log, which holds the reasons.
// A long export shows a small progress palette, from PROGRESS_AFTER_MS on: After Effects takes no input while a script runs, and
// the ease matrix's export is about a minute. A short one never opens it, so it does not flash. Unattended it does not exist either.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.X.DEFAULT_PAGE_CHARS = 30720;
AEB.X.PROGRESS_AFTER_MS = 2000;
AEB.X.PROGRESS_EVERY_MS = 250;
// At 5 us a character (p28) the report's checksum line costs 11 s on the ease matrix; a text this size stays under 1.5 s.
AEB.X.REPORT_CRC_MAX = 262144;

// Lets go of the window in one AEB.ui slot; false when the slot was empty. Never throws.
AEB.X.dropWindow = function (slot) {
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

AEB.X.collectWindows = function () {
  try {
    $.gc();
  } catch (e) {
    // the next collection the engine runs by itself does the same
  }
};

// A modal dialog that failed before its show() returned; one that showed is gone already.
AEB.X.closeModal = function (w) {
  try {
    if (w) {
      w.close();
    }
  } catch (e) {
    // never shown
  }
};

// The start of a run: the exporter's last report goes; an unattended run must end with no window at all, so the
// builder's slots go too.
AEB.X.resetWindows = function (ctx) {
  var slots = ctx.unattended ? ['exportProgress', 'exportReport', 'progress', 'report'] : ['exportProgress', 'exportReport'], i;
  for (i = 0; i < slots.length; i++) {
    AEB.X.dropWindow(slots[i]);
  }
  AEB.X.collectWindows();
};

// One line of progress; a no-op until the export has run PROGRESS_AFTER_MS, and at most every PROGRESS_EVERY_MS after that. The
// palette is a convenience: anything that goes wrong with it stops it and never fails the export.
AEB.X.progress = function (ctx, text) {
  var now, w;
  if (ctx.unattended || ctx.progressAt < 0) {
    return;
  }
  now = AEB.X.now();
  if (now - ctx.t0 < AEB.X.PROGRESS_AFTER_MS || now - ctx.progressAt < AEB.X.PROGRESS_EVERY_MS) {
    return;
  }
  ctx.progressAt = now;
  try {
    if (!ctx.progressLine) {
      w = new Window('palette', 'aebridge export');
      AEB.ui.exportProgress = w;
      ctx.progressLine = w.add('statictext', undefined, String(text));
      ctx.progressLine.characters = 60;
      w.show();
    }
    ctx.progressLine.text = String(text);
    w = AEB.ui.exportProgress;
    if (w && typeof w.update === 'function') {
      w.update();
    }
  } catch (e) {
    ctx.progressAt = -1;
    ctx.progressLine = null;
    AEB.X.dropWindow('exportProgress');
  }
};

AEB.X.progressClose = function (ctx) {
  ctx.progressAt = -1;
  ctx.progressLine = null;
  if (AEB.X.dropWindow('exportProgress')) {
    AEB.X.collectWindows();
  }
};

AEB.X.chooseChannel = function (ctx, cfg) {
  var want = cfg && cfg.channel ? String(cfg.channel) : 'auto', pref = ctx.pref ? ctx.pref.state : 'unknown';
  if (want === 'pages') {
    if (ctx.unattended) {
      ctx.notes.push('the pages channel needs a human at a dialog; an unattended run uses the folder channel');
      return 'folders';
    }
    return 'pages';
  }
  if (want === 'file') {
    if (pref === 'on') {
      return 'file';
    }
    ctx.notes.push('the file channel needs the scripting write preference; using the folder channel');
    return 'folders';
  }
  if (want === 'folders') {
    return 'folders';
  }
  return pref === 'on' ? 'file' : 'folders';
};

AEB.X.writeFile = function (ctx, text) {
  var nn = AEB.evidence.nextNumber(ctx.evidenceDir, 'export'), f = new File(ctx.evidenceDir.absoluteURI + '/export-' + nn + '.json');
  if (AEB.evidence.writeText(f, text)) {
    ctx.notes.push('export written to ' + f.fsName);
    return true;
  }
  return false;
};

AEB.X.writeFolders = function (ctx, text) {
  var res = AEB.evidence.saveChannel({
    name: 'export',
    text: text,
    dir: ctx.evidenceDir,
    maxChars: ctx.limits.folderChunkChars,
    maxBytes: ctx.limits.evidenceMaxBytes,
    workingFile: null,
    fallbackFile: new File(ctx.bundle.absoluteURI + '/export-working.aep'),
    onPart: function (k, n) {
      AEB.X.progress(ctx, 'Saving part ' + k + ' of ' + n);
    }
  }), i;
  for (i = 0; i < res.files.length; i++) {
    ctx.notes.push('export saved: ' + res.files[i]);
  }
  if (res.parts > 1) {
    ctx.notes.push('EVIDENCE_SPLIT: the export was split into ' + res.parts + ' parts');
  }
  for (i = 0; i < res.errors.length; i++) {
    ctx.notes.push('EVIDENCE_CHANNEL: ' + res.errors[i]);
  }
  if (res.saved) {
    ctx.notes.push('project saved back to ' + res.saved);
  }
  return res.files.length > 0;
};

// An unattended run that saved no export has no report palette either, so the reason goes out in a file's name (the launcher answers
// RUN_NO_EVIDENCE either way). Without lib/aeb-evidence.jsx there is nothing to leave it with.
AEB.X.leaveStopReason = function (ctx) {
  var notes = ctx.notes;
  if (!ctx.unattended || ctx.exportSaved || !AEB.evidence || typeof AEB.evidence.leaveReason !== 'function') {
    return;
  }
  AEB.evidence.leaveReason(ctx.evidenceDir && ctx.evidenceDir.exists ? ctx.evidenceDir : ctx.bundle,
    ctx.fatal || (notes.length ? notes[notes.length - 1] : 'the export was not saved'));
};

AEB.X.paginate = function (text, size) {
  var pages = [], i;
  for (i = 0; i < text.length; i += size) {
    pages.push(text.substring(i, i + size));
  }
  if (!pages.length) {
    pages.push('');
  }
  return pages;
};

AEB.X.pageText = function (pages, n) {
  return pages[n] + '\r#aeb-page ' + (n + 1) + '/' + pages.length + ' ' + AEB.crc32(pages[n]);
};

// The pages dialog. Returns the final page size, or 0 when ScriptUI is unavailable.
AEB.X.showPages = function (ctx, text) {
  var size = ctx.limits.pageChars || AEB.X.DEFAULT_PAGE_CHARS, pages, w, et, info, prev, next, n = 0, ok = false, guard = 0, i;
  try {
    w = new Window('dialog', 'aebridge export pages');
    w.orientation = 'column';
    w.alignChildren = ['fill', 'fill'];
    info = w.add('statictext', undefined, 'Copy each page (both lines) into the file aeb ae ingest reads.');
    info.characters = 70;
    et = w.add('edittext', undefined, '', { multiline: true, scrolling: true });
    et.preferredSize = [640, 360];
    while (!ok && guard < 20) {
      guard++;
      pages = AEB.X.paginate(text, size);
      ok = true;
      for (i = 0; i < pages.length; i++) {
        et.text = pages[i];
        if (et.text.length !== pages[i].length) {
          ok = false;
          size = Math.max(256, Math.floor(size / 2));
          break;
        }
      }
    }
    ctx.notes.push('pages channel: ' + pages.length + ' page(s) of at most ' + size + ' characters');
    et.text = AEB.X.pageText(pages, 0);
    prev = w.add('button', undefined, 'Previous page');
    next = w.add('button', undefined, 'Next page');
    w.add('button', undefined, 'Done', { name: 'ok' });
    prev.onClick = function () {
      if (n > 0) {
        n--;
        et.text = AEB.X.pageText(pages, n);
      }
    };
    next.onClick = function () {
      if (n < pages.length - 1) {
        n++;
        et.text = AEB.X.pageText(pages, n);
      }
    };
    w.show();
    return size;
  } catch (e) {
    AEB.X.closeModal(w);
    ctx.notes.push('pages channel unavailable: ' + AEB.X.errText(e));
    return 0;
  }
};

// The report palette, in its slot so it outlives the script until a human closes it or the next run replaces it. A
// separate function so the Close button's closure does not keep ctx alive; onClose covers the title bar's close button.
AEB.X.reportWindow = function (text) {
  var w, et, btn;
  AEB.X.dropWindow('exportReport');
  try {
    w = new Window('palette', 'aebridge export report', undefined, { resizeable: true });
    AEB.ui.exportReport = w;
    w.orientation = 'column';
    w.alignChildren = ['fill', 'fill'];
    et = w.add('edittext', undefined, text, { multiline: true, readonly: true, scrolling: true });
    et.preferredSize = [560, 260];
    btn = w.add('button', undefined, 'Close');
    btn.onClick = function () {
      AEB.X.dropWindow('exportReport');
    };
    w.onClose = function () {
      if (AEB.ui.exportReport === w) {
        AEB.ui.exportReport = null;
      }
      return true;
    };
    w.show();
  } catch (e) {
    // no palette
    AEB.X.dropWindow('exportReport');
  }
};

AEB.X.report = function (ctx, json) {
  var lines = [], i;
  lines.push('aebridge export ' + AEB.X.VERSION + (ctx.fatal ? ' STOPPED: ' + ctx.fatal : ''));
  lines.push('comps ' + ctx.compCount + ', layers ' + ctx.layerCount + ', properties ' + ctx.propCount + ', keys ' + ctx.keyCount +
    ', new tokens ' + ctx.minted + ', channel ' + ctx.channel + ', ' + Math.round(AEB.X.clock() - ctx.clock0) + ' ms (read ' + Math.round(ctx.timing.walkMs) +
    ', serialize ' + Math.round(ctx.timing.stringifyMs) + ')');
  for (i = 0; i < ctx.notes.length; i++) {
    lines.push(ctx.notes[i]);
  }
  if (json && !ctx.unattended && json.length <= AEB.X.REPORT_CRC_MAX) {
    lines.push('#aeb-crc32 ' + AEB.crc32(json) + ' ' + json.length);
  }
  if (!ctx.unattended) {
    AEB.X.reportWindow(lines.join('\r'));
  }
  return lines;
};
