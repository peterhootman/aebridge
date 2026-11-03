// 99-main (exporter): assemble the ExportDoc and send it through the chosen channel.
//
// Runs as soon as the file is loaded (File > Scripts > Run Script File passes no arguments, section 6.1),
// unless $.global.AEB_EXPORT_DEFER is true, which lets a harness load the file and call AEB.X.main itself.
// AEB.X.main returns { doc, text, channel, notes } and never throws; problems end up in the report palette.
// The exporter is always full (P3-20: the channel is the cost, not the serialization, and readExport reads a full export).
// ExportDoc.timing says where the time went: when the script started (epoch ms, the wall clock), and on AEB.X.clock reading the layers,
// serializing them (each as it is read, then the assembly) and the slowest layer. The serialization cannot time itself from inside the text, so timing is added to the
// finished text as its last member. What follows it, the channel, is the mtime of the last saved file less startedAt, the walk and the
// serialization, and the report palette says it.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.X.LIMITS = { folderChunkChars: 200, evidenceMaxBytes: 524288, pageChars: 30720, maxDepth: 400 };

AEB.X.newContext = function () {
  var limits = {}, k;
  for (k in AEB.X.LIMITS) {
    if (AEB.X.has(AEB.X.LIMITS, k)) {
      limits[k] = AEB.X.LIMITS[k];
    }
  }
  return {
    t0: AEB.X.now(), clock0: AEB.X.clock(), notes: [], compCount: 0, layerCount: 0, propCount: 0, keyCount: 0, fatal: null, compIds: {}, filtered: {},
    timing: { startedAt: 0, walkMs: 0, stringifyMs: 0, slowLayer: null }, progressAt: 0, progressLine: null,
    step: 'start', channel: 'none', limits: limits, maxDepth: limits.maxDepth, caps: null, pref: null, exportSaved: false,
    bundle: null, evidenceDir: null, currentTokens: null, groupAttrs: false, unattended: AEB.X.isUnattended()
  };
};

AEB.X.serialize = function (ctx, doc) {
  var t0 = AEB.X.clock(), text = AEB.stringify(doc);
  ctx.timing.stringifyMs += AEB.X.clock() - t0;
  return text.substring(0, text.length - 1) + ',"timing":' + AEB.stringify(ctx.timing) + '}';
};

AEB.X.main = function () {
  var ctx = AEB.X.newContext(), cfg = null, doc = null, text = null, roots, walk, k, ok, buildId = null, params, suppressed = false;
  ctx.timing.startedAt = ctx.t0;
  AEB.X.resetWindows(ctx);
  try {
    app.beginSuppressDialogs();
    suppressed = true;
  } catch (e00) {
    suppressed = false;
  }
  try {
    ctx.caps = AEB.X.caps();
    ctx.step = 'locate';
    ctx.bundle = AEB.X.bundleDir();
    AEB.X.loadLibs(ctx.bundle);
    ctx.step = 'config';
    cfg = AEB.X.readConfig(ctx, ctx.bundle);
    if (!cfg) {
      ctx.notes.push('export cancelled');
      if (suppressed) {
        app.endSuppressDialogs(false);
      }
      AEB.X.report(ctx, null);
      return { doc: null, text: null, channel: 'none', notes: ctx.notes };
    }
    if (cfg.limits) {
      for (k in cfg.limits) {
        if (AEB.X.has(cfg.limits, k) && typeof cfg.limits[k] === 'number') {
          ctx.limits[k] = cfg.limits[k];
        }
      }
      ctx.maxDepth = ctx.limits.maxDepth;
    }
    ctx.groupAttrs = cfg.groupAttrs !== false;
    ctx.evidenceDir = new Folder(ctx.bundle.absoluteURI + '/EVIDENCE');
    if (!ctx.evidenceDir.exists) {
      try {
        ctx.evidenceDir.create();
      } catch (e0) {
        // reported below
      }
    }
    ctx.pref = AEB.evidence.prefState(ctx.evidenceDir.exists ? ctx.evidenceDir : null);
    ctx.step = 'roots';
    roots = AEB.X.roots(ctx, cfg);
    params = AEB.X.aebMarker(roots[0]);
    if (ctx.rootsBy === 'marker' && cfg.buildId) {
      buildId = String(cfg.buildId);
    } else if (params && params.buildId) {
      buildId = String(params.buildId);
    }
    ctx.step = 'identity';
    walk = AEB.X.reach(roots);
    AEB.X.compIdentities(ctx, walk);
    ctx.step = 'walk';
    ctx.channel = AEB.X.chooseChannel(ctx, cfg);
    doc = {
      aebExport: 1,
      app: { version: '', os: '', engine: '' },
      buildId: buildId,
      scope: 'full',
      channel: ctx.channel,
      roots: [],
      rootsBy: ctx.rootsBy,
      comps: [],
      projectComps: AEB.X.projectComps(),
      filtered: ctx.filtered
    };
    for (k = 0; k < roots.length; k++) {
      doc.roots.push(AEB.X.compId(ctx, roots[k]));
    }
    try { doc.app.version = String(app.version); } catch (e1) { doc.app.version = ''; }
    try { doc.app.os = String($.os); } catch (e2) { doc.app.os = ''; }
    doc.app.engine = 'ExtendScript';
    doc.comps = AEB.X.walkComps(ctx, walk);
    ctx.compCount = doc.comps.length;
    ctx.step = 'stringify';
    AEB.X.progress(ctx, 'Writing out ' + ctx.layerCount + ' layers, ' + ctx.keyCount + ' keys');
    text = AEB.X.serialize(ctx, doc);
    ctx.step = 'output';
    if (ctx.channel === 'pages') {
      AEB.X.showPages(ctx, text);
    } else {
      ok = false;
      if (ctx.channel === 'file') {
        ok = ctx.evidenceDir.exists && AEB.X.writeFile(ctx, text);
        if (!ok) {
          ctx.notes.push('the export file could not be written; using the folder channel');
          ctx.channel = 'folders';
          doc.channel = 'folders';
          text = AEB.X.serialize(ctx, doc);
        }
      }
      if (!ok) {
        if (!ctx.evidenceDir.exists) {
          throw new Error('EVIDENCE_CHANNEL: EVIDENCE/ is missing next to aeb-export.jsx and could not be created');
        }
        ok = AEB.X.writeFolders(ctx, text);
      }
      ctx.exportSaved = ok;
    }
  } catch (e) {
    ctx.fatal = 'at ' + ctx.step + ': ' + AEB.X.errText(e);
  }
  AEB.X.progressClose(ctx);
  if (suppressed) {
    try {
      app.endSuppressDialogs(false);
    } catch (e01) {
      // nothing to restore
    }
  }
  AEB.X.report(ctx, text);
  AEB.X.leaveStopReason(ctx);
  return { doc: doc, text: text, channel: ctx.channel, notes: ctx.notes };
};

// The script's result is a one-line status (osascript prints it); the full result stays in AEB.X.lastResult.
AEB.X.autorun = function () {
  var r = AEB.X.main();
  AEB.X.lastResult = r;
  return 'aebridge export ' + AEB.X.VERSION + ': channel ' + r.channel + ', ' + (r.text ? r.text.length : 0) + ' characters' +
    (r.notes.length ? '; ' + r.notes[r.notes.length - 1] : '');
};

if (AEB.X.global('AEB_EXPORT_DEFER') !== true) {
  AEB.X.autorun();
}
