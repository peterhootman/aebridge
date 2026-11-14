// 99-main: manifest check, the dispatcher, timing, and the run.json skeleton.
//
// AEB.main(AEB_MANIFEST) is what the entry script calls after #including lib/*.jsx and the manifest. It
// never throws: a fatal error is recorded (run.json.fatal plus a BUILD_FAILED_AT warning) and the run still
// finalizes, so the evidence channel reports what happened. Dialogs are suppressed during the build
// (app.beginSuppressDialogs covers runtime dialogs only; parse errors are caught in Node before launch).
// It returns a one-line status string as the script's result, for a harness or an ExtendScript debugger (an
// AppleScript DoScriptFile does not pass it through: it answers 0 after a script that ran, measured 2026-10-28);
// the run.json object stays available as AEB.lastRun for a harness.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.newRun = function (manifest) {
  return {
    app: { version: '', buildNumber: 0, esVersion: '', os: '' },
    pref: { state: 'unknown' },
    buildId: String(manifest && manifest.buildId ? manifest.buildId : ''),
    calibration: 'default',
    chunks: [],
    comps: {},
    layers: {},
    warnings: [],
    summary: { layers: 0, built: 0, failed: 0, skipped: 0, textLayers: 0, substitutedFonts: 0, presets: 0, presetFailures: 0, ms: 0 },
    presets: [],
    easeArityAdjusted: [],
    commands: [],
    color: { workingSpaceBefore: '', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 0 },
    channel: 'folders',
    projectPath: '',
    frames: []
  };
};

AEB.newContext = function (manifest) {
  return {
    manifest: manifest || {},
    run: AEB.newRun(manifest),
    t0: AEB.now(),
    step: 'start',
    unattended: AEB.isUnattended(),
    logBuf: [],
    evidenceNotes: [],
    created: [],
    comps: {},
    compIR: {},
    folders: {},
    layerMap: {},
    fontById: {},
    footageById: {},
    assetById: {},
    defs: {},
    limits: AEB.DEFAULT_LIMITS,
    caps: null,
    cal: {},
    calKey: 'default',
    mode: 'new',
    layersDone: 0,
    layersTotal: 0,
    stopped: false,
    fatal: null,
    suppressed: false,
    evidenceSaved: false,
    bpcRestore: null,
    projectFile: null,
    freshProject: false,
    footageItems: {},
    footageMissing: {},
    footageWhy: '',
    pendingSetMatte: {},
    viewerComp: null,
    fontPicks: {},
    warnedOnce: {}
  };
};

AEB.checkManifest = function (ctx) {
  var m = ctx.manifest;
  if (!m || typeof m !== 'object') {
    throw AEB.error('MANIFEST_INVALID', 'AEB_MANIFEST is missing');
  }
  if (!m.buildId || !m.name) {
    throw AEB.error('MANIFEST_INVALID', 'AEB_MANIFEST needs buildId and name');
  }
  if (!AEB.isArray(m.chunks) || !m.chunks.length) {
    throw AEB.error('MANIFEST_INVALID', 'AEB_MANIFEST lists no data chunks');
  }
  ctx.mode = m.mode === 'update' ? 'update' : 'new';
};

AEB.countLayers = function (ctx) {
  var n = 0, i;
  for (i = 0; i < ctx.data.comps.length; i++) {
    n += (ctx.data.comps[i].layers || []).length;
  }
  return n;
};

AEB.main = function (manifest) {
  var ctx = AEB.newContext(manifest), i, pref;
  AEB.logCreate(ctx);
  try {
    ctx.step = 'manifest';
    AEB.checkManifest(ctx);
    ctx.step = 'caps';
    AEB.initCaps(ctx);
    ctx.step = 'locate';
    ctx.bundle = AEB.locateBundle(ctx);
    AEB.ensureLib(ctx);
    ctx.step = 'evidence folder';
    ctx.evidenceDir = AEB.evidenceFolder(ctx);
    ctx.step = 'write preference';
    pref = AEB.evidence.prefState(ctx.evidenceDir);
    ctx.run.pref = pref;
    if (pref.empirical) {
      AEB.warn(ctx, 'evidence', 'PREF_UNKNOWN', null, 'the scripting write preference could not be read; a probe file says ' + pref.state);
    }
    ctx.step = 'chunks';
    AEB.logStatus(ctx, 'Loading ' + ctx.manifest.chunks.length + ' data chunk(s)', 0, 0);
    AEB.loadChunks(ctx);
    AEB.checkAssets(ctx);
    ctx.layersTotal = AEB.countLayers(ctx);
    app.beginSuppressDialogs();
    ctx.suppressed = true;
    if (ctx.mode === 'update') {
      // the open project, as 97-update finds it: no project is made and no comp is built
      AEB.runUpdate(ctx);
    } else {
      ctx.step = 'project';
      AEB.setupProject(ctx);
      ctx.step = 'folders';
      AEB.buildFolders(ctx);
      ctx.step = 'footage';
      AEB.buildFootage(ctx);
      ctx.step = 'comps';
      AEB.buildComps(ctx);
      for (i = 0; i < ctx.data.comps.length && !ctx.stopped; i++) {
        AEB.buildCompLayers(ctx, ctx.data.comps[i]);
      }
      if (ctx.stopped) {
        AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', null, 'stopped after the first failure (options.stopOnError)');
      }
    }
  } catch (e) {
    ctx.fatal = { step: String(ctx.step), error: AEB.errText(e), line: AEB.errLine(e) };
    AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', null, 'fatal at ' + ctx.step + ': ' + AEB.errText(e));
  }
  try {
    if (ctx.mode === 'update') {
      AEB.finalizeUpdate(ctx);
    } else {
      AEB.finalize(ctx);
    }
  } catch (e2) {
    ctx.evidenceNotes.push('finalize failed at ' + ctx.step + ': ' + AEB.errText(e2));
    try {
      if (ctx.suppressed) {
        app.endSuppressDialogs(false);
      }
    } catch (e3) {
      // nothing to restore
    }
    try {
      AEB.logReport(ctx, null);
    } catch (e4) {
      // the status line still reports the run
    }
  }
  AEB.leaveStopReason(ctx);
  AEB.logClose(ctx);
  AEB.lastRun = ctx.run;
  return AEB.statusLine(ctx);
};

AEB.statusLine = function (ctx) {
  var s = ctx.run.summary, u = ctx.run.update;
  if (u) {
    return 'aebridge ' + AEB.RUNTIME_VERSION + ' update ' + ctx.run.buildId + ' of build ' + u.base + (ctx.fatal ? ' STOPPED at ' + ctx.fatal.step + ': ' + ctx.fatal.error : ' done') +
      '; ' + u.status + ', ops ' + u.done + ' of ' + u.ops + (u.undone ? ', taken back by ' + u.undone : '') + '; channel ' + ctx.run.channel + '; project ' + ctx.run.projectPath;
  }
  return 'aebridge ' + AEB.RUNTIME_VERSION + ' build ' + ctx.run.buildId + (ctx.fatal ? ' STOPPED at ' + ctx.fatal.step + ': ' + ctx.fatal.error : ' done') +
    '; layers ' + s.layers + ', built ' + s.built + ', failed ' + s.failed + ', skipped ' + s.skipped + '; channel ' + ctx.run.channel +
    '; project ' + ctx.run.projectPath;
};
