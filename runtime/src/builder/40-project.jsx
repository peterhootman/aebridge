// 40-project: the project, its color settings, folders, comps and comp markers.
//
// Mode 'new' ('update' is refused until the update ops of section 11.4 land):
//   - options.anyProject: build into the open project as it is; a folder whose name and parent match one the
//     project already holds is reused (re-importing a frame reuses its folder, 10.1), and nothing reused is ever
//     removed by --rollback.
//   - otherwise an empty open project is used as it is; an open project that is saved and clean is closed
//     (nothing is lost) and a new one is created; an open project with unsaved changes, or one whose state
//     AE cannot report (Project.dirty is undocumented, 17.5+), stops the run before anything is touched.
//   - the working project is saved as <bundle>/<name>.aep; when that file already exists (the bundle ran before and
//     the animator may keep working in it) the next free <name>-<k>.aep is used instead (PROJECT_EXISTS), so a
//     second run never overwrites the animator's saved project. The choice is in run.json.projectPath.
// New projects: workingSpace is never assigned (its default reads "None" on 26.5, measured p12);
// linearizeWorkingSpace = false, linearBlending = false and bitsPerChannel = 8 are written explicitly. The
// four prior values go to run.json.color in every mode.
// Comps are created closed: activeItem stays null after items.addComp (measured p01) and building with the
// comp closed is 2.6x faster (measured p09); 95-finalize opens the main comp once at the end.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.projectDirty = function (proj) {
  try {
    if (typeof proj.dirty === 'boolean') {
      return proj.dirty;
    }
  } catch (e) {
    // unknown
  }
  return null;
};

AEB.readColor = function () {
  var c = { workingSpaceBefore: '', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 }, p = app.project;
  try {
    c.workingSpaceBefore = String(p.workingSpace);
  } catch (e) {
    c.workingSpaceBefore = 'unreadable';
  }
  try {
    c.linearizeBefore = !!p.linearizeWorkingSpace;
  } catch (e2) {
    c.linearizeBefore = false;
  }
  try {
    c.linearBlendingBefore = !!p.linearBlending;
  } catch (e3) {
    c.linearBlendingBefore = false;
  }
  try {
    c.bpcBefore = Number(p.bitsPerChannel);
  } catch (e4) {
    c.bpcBefore = 0;
  }
  return c;
};

// <bundle>/<name>.aep, or the next free <name>-<k>.aep (k from 2) when it exists.
AEB.freeProjectFile = function (ctx, name) {
  var f = AEB.childFile(ctx.bundle, name + '.aep'), k;
  if (!f.exists) {
    return f;
  }
  for (k = 2; k <= 99; k++) {
    f = AEB.childFile(ctx.bundle, name + '-' + k + '.aep');
    if (!f.exists) {
      AEB.warn(ctx, 'evidence', 'PROJECT_EXISTS', null, name + '.aep already exists in the handoff folder (an earlier run); this run saves ' +
        name + '-' + k + '.aep and leaves it untouched');
      return f;
    }
  }
  throw AEB.error('PROJECT_EXISTS', name + '.aep and ' + name + '-2.aep to ' + name + '-99.aep all exist; build a new handoff folder');
};

AEB.setupProject = function (ctx) {
  var m = ctx.manifest, opts = m.options || {}, proj = app.project, fresh = false, dirty, target = null;
  if (m.mode === 'update') {
    throw AEB.error('UPDATE_MODE_UNSUPPORTED', 'this runtime builds new projects only; update builds (section 11.4) are not implemented yet');
  }
  // decided before anything is touched, so a refusal leaves the open project as it was
  if (opts.anyProject !== true || !AEB.projectFileOf(proj)) {
    target = AEB.freeProjectFile(ctx, String(m.name));
  }
  if (!proj) {
    app.newProject();
    fresh = true;
  } else if (opts.anyProject === true) {
    fresh = false;
  } else if (proj.numItems === 0) {
    fresh = true;
  } else {
    dirty = AEB.projectDirty(proj);
    if (dirty !== false) {
      throw AEB.error('PROJECT_NOT_SAVED', 'the open project ' + (dirty === null ? 'may have' : 'has') +
        ' unsaved changes; save or close it and run the script again (nothing was changed)');
    }
    proj.close(CloseOptions.DO_NOT_SAVE_CHANGES);
    app.newProject();
    fresh = true;
  }
  if (!app.project) {
    throw AEB.error('PROJECT_NOT_CREATED', 'After Effects did not create a new project');
  }
  ctx.run.color = AEB.readColor();
  ctx.freshProject = fresh;
  if (fresh) {
    try {
      app.project.linearizeWorkingSpace = false;
    } catch (e) {
      AEB.warn(ctx, 'evidence', 'BUILD_FAILED_AT', null, 'linearizeWorkingSpace: ' + AEB.errText(e));
    }
    try {
      app.project.linearBlending = false;
    } catch (e2) {
      AEB.warn(ctx, 'evidence', 'BUILD_FAILED_AT', null, 'linearBlending: ' + AEB.errText(e2));
    }
    try {
      app.project.bitsPerChannel = 8;
    } catch (e3) {
      AEB.warn(ctx, 'evidence', 'BUILD_FAILED_AT', null, 'bitsPerChannel: ' + AEB.errText(e3));
    }
  }
  // Where the working project is saved at the end (section 6.8): the open project's own file when building
  // into it, else <bundle>/<name>.aep.
  ctx.projectFile = fresh ? null : AEB.projectFileOf(app.project);
  if (!ctx.projectFile) {
    ctx.projectFile = target || AEB.freeProjectFile(ctx, String(m.name));
  }
  ctx.run.projectPath = String(ctx.projectFile.fsName);
};

AEB.projectFileOf = function (proj) {
  try {
    return proj && proj.file ? proj.file : null;
  } catch (e) {
    return null;
  }
};

// A folder named `name` directly inside `parent` (null: the project root), or null. Used only when building into
// the open project (options.anyProject), where re-importing a frame reuses its folder (10.1).
AEB.findFolder = function (name, parent) {
  var p = app.project, i, it, pf, want = parent ? parent.id : p.rootFolder.id;
  for (i = 1; i <= p.numItems; i++) {
    it = p.item(i);
    try {
      if (String(it.typeName) !== 'Folder' && !(typeof FolderItem !== 'undefined' && it instanceof FolderItem)) {
        continue;
      }
      pf = it.parentFolder;
      if (String(it.name) === String(name) && (pf ? pf.id : p.rootFolder.id) === want) {
        return it;
      }
    } catch (e) {
      // an item that cannot be read is not the folder
    }
  }
  return null;
};

AEB.buildFolders = function (ctx) {
  var list = ctx.data.folders || [], reuse = !!(ctx.manifest.options && ctx.manifest.options.anyProject === true), i, f, item;
  ctx.folders = {};
  for (i = 0; i < list.length; i++) {
    f = list[i];
    ctx.step = 'folder ' + f.id;
    item = (reuse && (!f.parent || ctx.folders[f.parent])) ? AEB.findFolder(f.name, f.parent ? ctx.folders[f.parent] : null) : null;
    if (item) {
      AEB.log(ctx, 'reusing the folder ' + f.name + ' of the open project');
      ctx.folders[f.id] = item;
      continue;
    }
    item = app.project.items.addFolder(String(f.name));
    ctx.created.push(item);
    ctx.folders[f.id] = item;
    if (typeof f.label === 'number') {
      item.label = f.label;
    }
    if (f.comment) {
      item.comment = String(f.comment);
    }
  }
  for (i = 0; i < list.length; i++) {
    f = list[i];
    if (f.parent && ctx.folders[f.parent]) {
      ctx.folders[f.id].parentFolder = ctx.folders[f.parent];
    }
  }
};

AEB.clamp01 = function (x) {
  x = Number(x);
  if (!(x > 0)) {
    return 0;
  }
  return x > 1 ? 1 : x;
};

AEB.rgb3 = function (c) {
  return [AEB.clamp01(c[0]), AEB.clamp01(c[1]), AEB.clamp01(c[2])];
};

AEB.buildComps = function (ctx) {
  var list = ctx.data.comps, i, c, item, fps, dur, w, h;
  ctx.comps = {};
  ctx.compIR = {};
  if (!list || !list.length) {
    throw AEB.error('NO_COMPS', 'the payload holds no comps');
  }
  for (i = 0; i < list.length; i++) {
    c = list[i];
    ctx.step = 'comp ' + c.id;
    fps = Number(c.fps) || 30;
    dur = Math.max(Number(c.durationFrames) || 1, 1) / fps;
    w = Math.max(4, Math.round(Number(c.width)));
    h = Math.max(4, Math.round(Number(c.height)));
    item = app.project.items.addComp(String(c.name), w, h, 1, dur, fps);
    ctx.created.push(item);
    ctx.comps[c.id] = item;
    ctx.compIR[c.id] = c;
    if (c.bgColor) {
      item.bgColor = AEB.rgb3(c.bgColor);
    }
    if (c.folder && ctx.folders[c.folder]) {
      item.parentFolder = ctx.folders[c.folder];
    }
    item.comment = AEB.commentWithToken(AEB.tokenOf(c.id, c.comment), c.comment);
    ctx.run.comps[AEB.tokenOf(c.id, c.comment)] = item.id;
    if (typeof c.label === 'number') {
      item.label = c.label;
    }
    if (c.workArea && c.workArea.length === 2 && c.workArea[1] > c.workArea[0]) {
      try {
        // duration first: the default start is 0, so start + duration stays inside the comp at every step
        item.workAreaDuration = (c.workArea[1] - c.workArea[0]) / fps;
        item.workAreaStart = c.workArea[0] / fps;
      } catch (e) {
        AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', null, 'comp ' + c.name + ' work area: ' + AEB.errText(e));
      }
    }
    AEB.writeMarkers(ctx, item.markerProperty, c.markers || [], fps, true);
  }
};

// Markers (section 10.17 and 10.5): comment, duration (frames in the IR), label, parameters and the
// protected-region flag survive save and reopen (measured p12). The comp marker named 'aeb' gets the build
// id the manifest carries, since only the build knows it.
AEB.markerValue = function (ctx, mk, fps, isComp) {
  var mv = new MarkerValue(String(mk.comment || '')), params = {}, k, n = 0;
  if (mk.duration) {
    mv.duration = mk.duration / fps;
  }
  if (typeof mk.label === 'number') {
    try {
      mv.label = mk.label;
    } catch (e) {
      // marker labels arrived in AE 16; older versions keep the default
    }
  }
  if (mk.params) {
    for (k in mk.params) {
      if (AEB.has(mk.params, k)) {
        params[k] = String(mk.params[k]);
        n++;
      }
    }
  }
  if (isComp && mk.comment === 'aeb' && !AEB.has(params, 'buildId') && ctx.manifest.buildId) {
    params.buildId = String(ctx.manifest.buildId);
    n++;
  }
  if (n) {
    mv.setParameters(params);
  }
  if (mk['protected'] === true) {
    try {
      mv.protectedRegion = true;
    } catch (e2) {
      // protected regions arrived in AE 16.1
    }
  }
  return mv;
};

// setValueAtTime replaces a marker already at that time, so a marker that must not overwrite another (the
// 'AEB FAILED AT' and 'needs-human' notes) moves one frame later until the time is free.
AEB.markerTimeFree = function (prop, t) {
  var i;
  for (i = 1; i <= prop.numKeys; i++) {
    if (Math.abs(prop.keyTime(i) - t) < 1e-6) {
      return false;
    }
  }
  return true;
};

// timeInfo (layer markers only) carries the layer's shift and rate: layer markers are written while the layer
// still has startTime 0, at the layer time that lands on composition frame t after the shift (45-layer).
AEB.writeMarkers = function (ctx, prop, markers, fps, isComp, timeInfo) {
  var i, mk, t;
  for (i = 0; i < markers.length; i++) {
    mk = markers[i];
    try {
      t = timeInfo ? AEB.keySeconds(mk.t, timeInfo) : mk.t / fps;
      prop.setValueAtTime(t, AEB.markerValue(ctx, mk, fps, isComp));
    } catch (e) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', null, 'marker "' + mk.comment + '": ' + AEB.errText(e));
    }
  }
};

// A note marker on a comp ('AEB FAILED AT ...', 'needs-human: ...'), placed on the first free frame from 1.
AEB.noteMarker = function (ctx, comp, fps, text) {
  var prop, t, guard = 0;
  try {
    prop = comp.markerProperty;
    t = 1 / fps;
    while (!AEB.markerTimeFree(prop, t) && guard < 10000) {
      t += 1 / fps;
      guard++;
    }
    prop.setValueAtTime(t, new MarkerValue(String(text)));
  } catch (e) {
    AEB.log(ctx, 'could not add the marker "' + text + '": ' + AEB.errText(e));
  }
};
