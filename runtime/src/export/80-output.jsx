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
// The channel is chosen before serialization, because ExportDoc.channel names it.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.X.DEFAULT_PAGE_CHARS = 30720;

AEB.X.chooseChannel = function (ctx, cfg) {
  var want = cfg && cfg.channel ? String(cfg.channel) : 'auto', pref = ctx.pref ? ctx.pref.state : 'unknown';
  if (want === 'pages') {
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
    fallbackFile: new File(ctx.bundle.absoluteURI + '/export-working.aep')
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
    ctx.notes.push('pages channel unavailable: ' + AEB.X.errText(e));
    return 0;
  }
};

AEB.X.report = function (ctx, json) {
  var lines = [], w, et, btn, i;
  lines.push('aebridge export ' + AEB.X.VERSION + (ctx.fatal ? ' STOPPED: ' + ctx.fatal : ''));
  lines.push('comps ' + ctx.compCount + ', layers ' + ctx.layerCount + ', properties ' + ctx.propCount + ', keys ' + ctx.keyCount +
    ', new tokens ' + ctx.minted + ', channel ' + ctx.channel + ', ' + (AEB.X.now() - ctx.t0) + ' ms');
  for (i = 0; i < ctx.notes.length; i++) {
    lines.push(ctx.notes[i]);
  }
  if (json) {
    lines.push('#aeb-crc32 ' + AEB.crc32(json) + ' ' + json.length);
  }
  try {
    if (AEB.ui && AEB.ui.exportReport) {
      try {
        AEB.ui.exportReport.close();
      } catch (e0) {
        // stale
      }
    }
    w = new Window('palette', 'aebridge export report', undefined, { resizeable: true });
    w.orientation = 'column';
    w.alignChildren = ['fill', 'fill'];
    et = w.add('edittext', undefined, lines.join('\r'), { multiline: true, readonly: true, scrolling: true });
    et.preferredSize = [560, 260];
    btn = w.add('button', undefined, 'Close');
    btn.onClick = function () {
      w.close();
    };
    w.show();
    if (!AEB.ui) {
      AEB.ui = {};
    }
    AEB.ui.exportReport = w;
  } catch (e) {
    // no palette
  }
  return lines;
};
