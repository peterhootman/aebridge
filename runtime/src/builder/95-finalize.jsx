// 95-finalize: comp flags, the viewer, evidence frames, run.json through the channels, the project save.
//
// Order (section 6.2): hideShyLayers set as a property on every comp (the menu command returns a negative id
// and does nothing, measured p07), the main comp opened in the viewer once, evidence frames, font-sync
// restore, run.json, the folder channel (EVIDENCE/run-<nn>.aep) and the working project saved as
// <bundle>/<name>.aep (run.json.projectPath).
// Frames: comp.saveFrameToPng(time, EVIDENCE/frame-<n>.png) at bitsPerChannel 8 (8 and 16 bpc are
// pixel-exact, 32 bpc writes a far-too-dark PNG, measured p12). The call is asynchronous (the file appears a
// few hundred ms later, measured p01), so the runtime never polls for it; it records frames[].written as
// "the call returned", and `aeb evidence ingest` waits for the files. The project's own bpc is restored at
// the very end, after the saves, to keep it away from the pending writes. When a call throws, one
// render-queue item with a PNG sequence covering the listed frames is added and left unrendered
// (EVIDENCE_FRAMES_MANUAL). The frame list is AEB_MANIFEST.options.frames when the build gives one, else the
// first and the last frame of the main comp.
// With the write preference on, EVIDENCE/run.json is also written as a file (UTF-8, Unix line feeds).
// An unattended run that saved none of this has no palette either, so AEB.leaveStopReason leaves the reason in a file's name.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.frameList = function (ctx, cIR) {
  var opts = ctx.manifest.options || {}, list = [], seen = {}, i, n, last = Math.max(0, (Number(cIR.durationFrames) || 1) - 1);
  var src = AEB.isArray(opts.frames) && opts.frames.length ? opts.frames : [0, last];
  for (i = 0; i < src.length; i++) {
    n = Math.round(Number(src[i]));
    if (!(n >= 0) || n > last || AEB.has(seen, String(n))) {
      continue;
    }
    seen[String(n)] = true;
    list.push(n);
  }
  return list;
};

AEB.saveFrames = function (ctx) {
  var cIR = ctx.data.comps[0], comp = ctx.comps[cIR.id], fps = Number(cIR.fps) || 30, list, i, n, f, rec, failed = [];
  if (!comp || !ctx.evidenceDir || !ctx.evidenceDir.exists) {
    return;
  }
  list = AEB.frameList(ctx, cIR);
  try {
    ctx.bpcRestore = app.project.bitsPerChannel;
    if (ctx.bpcRestore !== 8) {
      app.project.bitsPerChannel = 8;
    }
  } catch (e) {
    ctx.bpcRestore = null;
  }
  for (i = 0; i < list.length; i++) {
    n = list[i];
    rec = { n: n, file: 'EVIDENCE/frame-' + n + '.png', written: false };
    f = new File(ctx.evidenceDir.absoluteURI + '/frame-' + n + '.png');
    try {
      comp.saveFrameToPng(n / fps, f);
      rec.written = true;
    } catch (e2) {
      failed.push(n);
      AEB.warn(ctx, 'evidence', 'EVIDENCE_FRAMES_MANUAL', null, 'saveFrameToPng(' + n + ') threw: ' + AEB.errText(e2));
    }
    ctx.run.frames.push(rec);
  }
  if (failed.length) {
    AEB.renderQueueFallback(ctx, comp, fps, list);
  }
};

// One unrendered render-queue item whose span and skip cover exactly the listed frames (evenly spaced lists
// only; otherwise the whole span), PNG sequence into EVIDENCE/frame-[#].png.
AEB.renderQueueFallback = function (ctx, comp, fps, list) {
  var rq, om, first = list[0], last = list[list.length - 1], step = list.length > 1 ? list[1] - list[0] : 1, even = true, i;
  for (i = 2; i < list.length; i++) {
    if (list[i] - list[i - 1] !== step) {
      even = false;
    }
  }
  try {
    rq = app.project.renderQueue.items.add(comp);
    rq.timeSpanStart = first / fps;
    rq.timeSpanDuration = (last - first + 1) / fps;
    if (even && step > 1) {
      rq.skipFrames = step - 1;
    }
    om = rq.outputModule(1);
    try {
      om.applyTemplate('PNG Sequence');
    } catch (e) {
      AEB.log(ctx, 'the PNG Sequence output template is not available; set the format by hand');
    }
    om.file = new File(ctx.evidenceDir.absoluteURI + '/frame-[#].png');
    AEB.warn(ctx, 'evidence', 'EVIDENCE_FRAMES_MANUAL', null, 'a render-queue item for frames ' + list.join(', ') + ' was added; render it, or use Composition > Save Frame As');
  } catch (e2) {
    AEB.warn(ctx, 'evidence', 'EVIDENCE_FRAMES_MANUAL', null, 'render-queue fallback failed: ' + AEB.errText(e2) + '; save the frames by hand (README-RUN.txt)');
  }
};

AEB.fontSyncRestore = function (ctx) {
  if (!ctx.run.fontSync || !ctx.run.fontSync.frozen) {
    return;
  }
  try {
    app.fonts['freezeSyncSubstitutedFonts'] = ctx.fontSyncPrev === true;
    ctx.run.fontSync.restored = true;
  } catch (e) {
    AEB.warn(ctx, 'font', 'FONT_SYNC_FROZEN', null, 'could not restore font sync: ' + AEB.errText(e));
  }
};

// Project-level font lists for evidence ingest (an extension of RunJson: fontsProject).
AEB.projectFonts = function (ctx) {
  var out = { missingOrSubstituted: [], used: [] }, list, i;
  try {
    list = app.fonts.missingOrSubstitutedFonts;
    for (i = 0; list && i < list.length; i++) {
      out.missingOrSubstituted.push(String(list[i].postScriptName));
    }
  } catch (e) {
    // 24.0+ only
  }
  if (ctx.caps && ctx.caps.usedFonts) {
    try {
      list = app.project['usedFonts'];
      for (i = 0; list && i < list.length; i++) {
        out.used.push(String(list[i].font ? list[i].font.postScriptName : list[i]));
      }
    } catch (e2) {
      // 24.5+ only
    }
  }
  return out;
};

// Puts the project's bitsPerChannel back after the evidence frames (once; the frames were requested at 8).
AEB.restoreBpc = function (ctx) {
  var v = ctx.bpcRestore;
  ctx.bpcRestore = null;
  if (v === null || v === undefined || v === 8) {
    return;
  }
  try {
    app.project.bitsPerChannel = v;
  } catch (e) {
    AEB.log(ctx, 'bitsPerChannel restore failed: ' + AEB.errText(e));
  }
};

AEB.rollback = function (ctx) {
  var i, n = 0;
  app.beginUndoGroup('aebridge rollback');
  try {
    for (i = ctx.created.length - 1; i >= 0; i--) {
      try {
        ctx.created[i].remove();
        n++;
      } catch (e) {
        // already removed with its comp or folder
      }
    }
  } finally {
    app.endUndoGroup();
  }
  ctx.created = [];
  AEB.warn(ctx, 'evidence', 'ROLLBACK_BY_DELETE', null, 'removed ' + n + ' created items and layers after a failed build');
};

// The channel choice: 'folders' unless options.channel is 'file' and the write preference allows files, or
// options.evidenceAep is false. In 'auto' mode the file is written in addition when the preference is on.
AEB.channelPlan = function (ctx) {
  var opts = ctx.manifest.options || {}, pref = ctx.run.pref ? ctx.run.pref.state : 'unknown', plan;
  plan = { file: false, folders: true };
  if (pref === 'on' && opts.channel !== 'folders') {
    plan.file = true;
  }
  if (opts.channel === 'file' && pref === 'on') {
    plan.folders = false;
  }
  if (opts.evidenceAep === false) {
    plan.folders = false;
  }
  return plan;
};

// The folder where run-<nn>.aep goes: EVIDENCE/, or the bundle root when EVIDENCE/ is missing and could not be
// created (project.save works with the write preference off, Folder.create is unmeasured); run.json.evidenceDir
// records the fallback so evidence ingest looks there.
AEB.channelDir = function (ctx) {
  if (ctx.evidenceDir && ctx.evidenceDir.exists) {
    return ctx.evidenceDir;
  }
  if (ctx.bundle && ctx.bundle.exists) {
    ctx.run.evidenceDir = '.';
    AEB.warn(ctx, 'evidence', 'EVIDENCE_CHANNEL', null, 'EVIDENCE/ is missing; run-NN.aep is saved at the handoff folder root instead');
    return ctx.bundle;
  }
  return null;
};

// A run that stopped before it touched the project (a fatal in the manifest check, chunk loading or the project
// setup) still reports through the folder channel: when the open project is empty, or saved and clean, it is
// closed, a scratch project carries the channel into run-<nn>.aep, and the original project is reopened. An open
// project with unsaved changes is never closed: the palette says so, and an unattended run has AEB.leaveStopReason.
AEB.saveScratchChannel = function (ctx, json, dir) {
  var proj = app.project, orig = AEB.projectFileOf(proj), dirty, res = null;
  if (proj && proj.numItems > 0) {
    dirty = AEB.projectDirty(proj);
    if (dirty !== false || !orig) {
      ctx.evidenceNotes.push('the run stopped before building and the open project has unsaved changes, so no run-NN.aep was written; this palette is the report');
      return null;
    }
  }
  try {
    if (proj) {
      proj.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    }
    app.newProject();
    res = AEB.evidence.saveChannel({
      name: 'run',
      text: json,
      dir: dir,
      maxChars: ctx.limits.folderChunkChars,
      maxBytes: ctx.limits.evidenceMaxBytes,
      noWorkingSave: true
    });
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
  } catch (e) {
    ctx.evidenceNotes.push('scratch evidence project failed: ' + AEB.errText(e));
  }
  try {
    if (orig && orig.exists) {
      app.open(orig);
    } else if (!app.project) {
      app.newProject();
    }
  } catch (e2) {
    ctx.evidenceNotes.push('could not reopen ' + (orig ? orig.fsName : 'the project') + ': ' + AEB.errText(e2));
  }
  return res;
};

// An unattended run with no evidence and no palette (the launcher answers RUN_NO_EVIDENCE either way, this says why). A build
// asked for no evidence (--no-evidence-aep) is not a stopped one.
AEB.leaveStopReason = function (ctx) {
  var notes = ctx.evidenceNotes, why;
  if (!ctx.unattended || ctx.evidenceSaved || (ctx.run.channel === 'none' && !ctx.fatal) || !AEB.evidence || typeof AEB.evidence.leaveReason !== 'function') {
    return;
  }
  why = ctx.fatal ? ctx.fatal.error : (notes.length ? notes[notes.length - 1] : 'the run saved no evidence');
  AEB.evidence.leaveReason(ctx.evidenceDir && ctx.evidenceDir.exists ? ctx.evidenceDir : ctx.bundle, why);
};

AEB.finalize = function (ctx) {
  var i, c, comp, cIR, plan, json, f, res, touched, hasLib, dir, opts = ctx.manifest.options || {};
  ctx.step = 'finalize';
  if (ctx.data && ctx.data.comps) {
    for (i = 0; i < ctx.data.comps.length; i++) {
      c = ctx.data.comps[i];
      comp = ctx.comps ? ctx.comps[c.id] : null;
      if (comp) {
        try {
          comp.hideShyLayers = c.hideShyLayers !== false;
        } catch (e) {
          AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', null, 'hideShyLayers on ' + c.name + ': ' + AEB.errText(e));
        }
      }
    }
  }
  if (ctx.fatal && opts.rollback === true && ctx.created.length) {
    AEB.rollback(ctx);
  } else if (opts.rollback === true && ctx.run.summary.failed > 0) {
    AEB.rollback(ctx);
  }
  cIR = ctx.data && ctx.data.comps ? ctx.data.comps[0] : null;
  comp = cIR && ctx.comps ? ctx.comps[cIR.id] : null;
  if (comp && ctx.created.length) {
    ctx.step = 'viewer';
    try {
      comp.openInViewer();
    } catch (e2) {
      AEB.log(ctx, 'openInViewer failed: ' + AEB.errText(e2));
    }
    ctx.step = 'frames';
    AEB.saveFrames(ctx);
  }
  AEB.fontSyncRestore(ctx);
  ctx.run.fontsProject = AEB.projectFonts(ctx);
  ctx.run.summary.ms = AEB.now() - ctx.t0;
  if (ctx.fatal) {
    ctx.run.fatal = ctx.fatal;
  }
  plan = AEB.channelPlan(ctx);
  ctx.run.channel = plan.folders ? 'folders' : (plan.file ? 'file' : 'none');
  if (!plan.file && !plan.folders) {
    AEB.warn(ctx, 'evidence', 'EVIDENCE_CHANNEL', null, 'built with --no-evidence-aep and the write preference is not on: run.json is in this report palette only, no machine-readable copy is saved');
  }
  dir = plan.folders ? AEB.channelDir(ctx) : null;
  json = null;
  if (typeof AEB.stringify === 'function') {
    ctx.step = 'stringify';
    try {
      json = AEB.stringify(ctx.run);
    } catch (e3) {
      ctx.evidenceNotes.push('run.json could not be serialized: ' + AEB.errText(e3));
    }
  } else {
    ctx.evidenceNotes.push('lib/aeb-stringify.jsx is not loaded; run.json cannot be written');
  }
  touched = !!ctx.projectFile && (ctx.created.length > 0 || ctx.freshProject === true);
  hasLib = !!(AEB.evidence && typeof AEB.evidence.saveChannel === 'function');
  if (json !== null && plan.folders && !touched && hasLib && dir) {
    ctx.step = 'scratch evidence';
    res = AEB.saveScratchChannel(ctx, json, dir);
    if (res) {
      ctx.evidenceSaved = ctx.evidenceSaved || res.files.length > 0;
      for (i = 0; i < res.files.length; i++) {
        ctx.evidenceNotes.push('evidence saved from a scratch project: ' + res.files[i]);
      }
      for (i = 0; i < res.errors.length; i++) {
        ctx.evidenceNotes.push('EVIDENCE_CHANNEL: ' + res.errors[i]);
      }
    }
    res = null;
    plan.folders = false;
  }
  if (json !== null && plan.file && ctx.evidenceDir && hasLib) {
    f = new File(ctx.evidenceDir.absoluteURI + '/run.json');
    if (AEB.evidence.writeText(f, json)) {
      ctx.evidenceSaved = true;
      ctx.evidenceNotes.push('run.json written to ' + f.fsName);
    } else if (!plan.folders) {
      plan.folders = true;
      ctx.run.channel = 'folders';
      ctx.evidenceNotes.push('EVIDENCE/run.json could not be written; using the folder channel');
      json = AEB.stringify(ctx.run);
    }
  }
  ctx.step = 'save';
  if (json !== null && plan.folders && touched && hasLib && dir) {
    res = AEB.evidence.saveChannel({
      name: 'run',
      text: json,
      dir: dir,
      maxChars: ctx.limits.folderChunkChars,
      maxBytes: ctx.limits.evidenceMaxBytes,
      workingFile: ctx.projectFile,
      fallbackFile: ctx.projectFile,
      beforeWorkingSave: function () {
        AEB.restoreBpc(ctx);
      }
    });
    ctx.evidenceSaved = ctx.evidenceSaved || res.files.length > 0;
    for (i = 0; i < res.files.length; i++) {
      ctx.evidenceNotes.push('evidence saved: ' + res.files[i]);
    }
    if (res.parts > 1) {
      ctx.evidenceNotes.push('EVIDENCE_SPLIT: run.json was split into ' + res.parts + ' parts');
    }
    for (i = 0; i < res.errors.length; i++) {
      ctx.evidenceNotes.push('EVIDENCE_CHANNEL: ' + res.errors[i]);
    }
    if (res.saved) {
      ctx.evidenceNotes.push('project saved: ' + res.saved);
    }
  } else if (touched) {
    AEB.restoreBpc(ctx);
    try {
      app.project.save(ctx.projectFile);
      ctx.evidenceNotes.push('project saved: ' + ctx.projectFile.fsName);
    } catch (e4) {
      ctx.evidenceNotes.push('project save failed: ' + AEB.errText(e4));
    }
  } else {
    ctx.evidenceNotes.push('the open project was not changed, so it was not saved');
  }
  AEB.restoreBpc(ctx);
  if (ctx.suppressed) {
    try {
      app.endSuppressDialogs(false);
    } catch (e6) {
      // nothing to restore
    }
  }
  AEB.logReport(ctx, json);
};
