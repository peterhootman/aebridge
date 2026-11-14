// 97-update: the update mode of section 11.4, as P3-11 to P3-15, P3-26 to P3-28 and P3-75 amend it (docs/dev-notes/phase3-update-plan.md,
// piece 5).
//
// An update bundle builds no project: its chunks hold the merged build's header and the plan's ops, in order (src/build/update.ts,
// src/build/chunk.ts chunkOps), and the run works on the project open in After Effects, the one export A was taken from. In order:
//   1. Refuse before the first write (P3-13): an open project with unsaved changes, or never saved (UPDATE_PROJECT_DIRTY, which asks for a
//      save and no edit, since a project can read dirty the moment it opens, p44); no comp holding the base build, or an op's comp holding
//      another (BUILD_ID_MISMATCH); an op with nothing to address (UPDATE_TARGET_MISSING); a value, key, expression or layer field that no
//      longer reads what export A read where an op writes (UPDATE_STALE, since what a human did after the export would be overwritten); a
//      layer locked where export A read it unlocked (UPDATE_LAYER_LOCKED: that lock is the human's, P3-26). Every op is checked and every
//      refusal is listed, up to UPDATE_REFUSALS_LISTED.
//   2. Save a copy, EVIDENCE/before-<nn>.aep, then save back to the working file, since a save moves app.project.file (p44, P3-27).
//   3. One undo group named for the update, its first write a sentinel folder: a group with no write in it is no undo step, and an Undo
//      after one takes back the animator's own last step (p59, P3-75).
//   4. Every op in the plan's order: new layers first, top of each comp down, then what links them (parents, mattes, Set Matte sources,
//      locks, 45-layer's last pass), then the ops of each layer that stands, comp markers, and setBuildId last.
//   5. On success the sentinel goes, and run.json's folder channel with its save back runs inside the same group, so the animator's one
//      Undo takes the whole update back (p59: after the group and in none, the channel stood before it as ten Undo steps).
//   6. On a failure the group ends, one Undo (executeCommand(16)) takes it back, and the sentinel is looked for by its name among the
//      items, since a reference held to it throws once it is gone. Only where it still stands does the run close the project without
//      saving and open the working file again, which raised no modal on a project with missing footage and fonts (p58). Then run.json
//      goes through the channel in a group of its own. A failure disables nothing (P3-13), and the Undo is sent in the run that failed or
//      not at all, since the history goes with a close (p59).
// Ops address the Layer.id export A read (P3-28), found by one walk of the project before the first write; no reference held before an
// Undo is used after it. A lock is no guard against a script (p46): values, keys, label, enabled and markers write through one, and
// timing, parent and moves throw, so the run unlocks around those where the importer locked the layer (OpTarget.locked).
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.UNDO_COMMAND = 16;
AEB.UPDATE_REFUSALS_LISTED = 200;
// A token by the id grammar of src/ir/ids.ts, at the start of a line or after white space, as the exporter reads one (its AEB.X.TOKEN_RE):
// what follows it on the line is the human's note (P3-28).
AEB.TOKEN_IN_RE = /(^|\s)(aeb:(fig:I?\d+:\d+(;\d+:\d+)*|(cl|ae):[0-9A-HJKMNP-TV-Z]{26}|svg:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|lt:(\d+:\d+|comp:\S+)))/;
// The text members that move where the text sits: after a setText of one of them a box layer's anchor is solved again, as a build solves it.
AEB.TEXT_LAYOUT = { text: 1, font: 1, size: 1, tracking: 1, leading: 1, baselineShift: 1, justification: 1, caps: 1, spaceAfter: 1, spaceBefore: 1, box: 1, runs: 1 };
// An export's caps names (its AEB.X.CAPS_NAMES backwards).
AEB.CAPS_ENUMS = { NORMAL: 'FONT_NORMAL_CAPS', ALL: 'FONT_ALL_CAPS', SMALL: 'FONT_SMALL_CAPS', ALL_SMALL: 'FONT_ALL_SMALL_CAPS' };
// The members of a character range an export sends by After Effects' own name with the enum each names (its AEB.X.ATTRS.run).
AEB.RUN_ENUMS = { digitSet: 'DigitSet', fontCapsOption: 'FontCapsOption', fontBaselineOption: 'FontBaselineOption', autoKernType: 'AutoKernType',
  lineJoinType: 'LineJoinType', baselineDirection: 'BaselineDirection' };
// The four run members an export sends by the IR's name (its AEB.X.RUN_FIELDS): [the IR's name, After Effects' name].
AEB.RUN_FIELDS = [['font', 'font'], ['size', 'fontSize'], ['fill', 'fillColor'], ['tracking', 'tracking']];

AEB.updateState = function (ctx) {
  if (!ctx.upd) {
    ctx.upd = {
      base: String(ctx.manifest && ctx.manifest.base ? ctx.manifest.base : ''),
      ops: 0,
      done: 0,
      status: 'checking',
      refusals: 0,
      first: null,
      idx: null,
      working: null,
      before: '',
      sentinel: '',
      sentinelItem: null,
      sentinelMade: false,
      groupOpen: false,
      noChannel: false,
      failed: null,
      undone: '',
      added: {},
      addTokens: {},
      addComps: [],
      badComps: {},
      linked: false,
      current: null
    };
  }
  return ctx.upd;
};

// ---- the run

AEB.runUpdate = function (ctx) {
  var u = AEB.updateState(ctx), lists = ctx.data.opLists || [], i;
  for (i = 0; i < lists.length; i++) {
    u.ops += lists[i].length;
  }
  if (!u.base) {
    throw AEB.error('MANIFEST_INVALID', 'this update manifest names no base build');
  }
  ctx.step = 'update checks';
  AEB.logStatus(ctx, 'Checking ' + u.ops + ' update op(s)', 0, 0);
  AEB.updatePreflight(ctx);
  if (u.refusals > 0) {
    u.status = 'refused';
    return;
  }
  if (!AEB.updateSaveBefore(ctx)) {
    u.status = 'refused';
    return;
  }
  ctx.step = 'update group';
  u.status = 'running';
  app.beginUndoGroup('aebridge update ' + ctx.manifest.buildId);
  u.groupOpen = true;
  try {
    ctx.step = 'update sentinel';
    u.sentinel = 'AEB update ' + ctx.manifest.buildId + ' ' + AEB.now();
    u.sentinelItem = app.project.items.addFolder(u.sentinel);
    u.sentinelMade = true;
    AEB.updateOps(ctx);
    ctx.step = 'update sentinel removed';
    u.sentinelItem.remove();
    u.sentinelItem = null;
    u.status = 'done';
  } catch (e) {
    AEB.updateFailed(ctx, e);
  }
};

// Every op, in the plan's order. The links of the new layers go in once the last of them stands.
AEB.updateOps = function (ctx) {
  var u = ctx.upd, lists = ctx.data.opLists || [], i, j, op, n = 0;
  for (i = 0; i < lists.length; i++) {
    for (j = 0; j < lists[i].length; j++) {
      op = lists[i][j];
      n++;
      if (!u.linked && op.op !== 'addLayer') {
        AEB.updLinkAdded(ctx);
      }
      u.current = { n: n, op: String(op.op), at: op.at ? String(op.at) : '', layer: op.target ? { name: op.target.name, token: op.target.token } : null };
      ctx.step = 'update op ' + n + ' ' + op.op;
      AEB.updOp(ctx, op);
      u.done = n;
      if (n % 10 === 0) {
        AEB.logStatus(ctx, 'Update: ' + n + ' of ' + u.ops + ' ops', n, u.ops);
      }
    }
  }
  if (!u.linked) {
    AEB.updLinkAdded(ctx);
  }
  u.current = null;
};

AEB.updOp = function (ctx, op) {
  var k = op.op;
  if (k === 'setStatic') {
    AEB.opSetStatic(ctx, op);
  } else if (k === 'setKeys') {
    AEB.opSetKeys(ctx, op);
  } else if (k === 'clearKeys') {
    AEB.opClearKeys(ctx, op);
  } else if (k === 'setText') {
    AEB.opSetText(ctx, op);
  } else if (k === 'setTiming') {
    AEB.opSetTiming(ctx, op);
  } else if (k === 'setParent') {
    AEB.opSetParent(ctx, op);
  } else if (k === 'relabel') {
    AEB.updEntry(ctx, op).layer.label = op.value;
  } else if (k === 'disableLayer') {
    AEB.updEntry(ctx, op).layer.enabled = false;
  } else if (k === 'marker') {
    AEB.opMarker(ctx, op);
  } else if (k === 'compMarker') {
    AEB.opCompMarker(ctx, op);
  } else if (k === 'addLayer') {
    AEB.opAddLayer(ctx, op);
  } else if (k === 'setBuildId') {
    AEB.opSetBuildId(ctx, op);
  } else {
    throw AEB.error('UPDATE_UNSUPPORTED', 'an op this runtime does not know: ' + k);
  }
};

// A failed op: recorded, then the update is taken back whole.
AEB.updateFailed = function (ctx, e) {
  var u = ctx.upd, c = u.current, where = c ? 'op ' + c.n + ' (' + c.op + (c.at ? ' ' + c.at : '') + ')' : ctx.step;
  u.status = 'failed';
  u.failed = { op: c ? c.n : 0, kind: c ? c.op : '', at: c ? c.at : '', step: String(ctx.step), error: AEB.errText(e), line: AEB.errLine(e) };
  ctx.fatal = { step: String(ctx.step), error: AEB.errText(e), line: AEB.errLine(e) };
  AEB.warn(ctx, 'layer', 'UPDATE_FAILED', c ? c.layer : null, where + ' failed: ' + AEB.errText(e) +
    '; the update is taken back whole, and the project stands as it was saved before it');
  AEB.updateTakeBack(ctx);
};

// Step 6: the group ends, one Undo, and the sentinel by its name; the close and reopen only where it still stands (P3-75).
AEB.updateTakeBack = function (ctx) {
  var u = ctx.upd;
  ctx.step = 'update undo';
  u.idx = null;
  u.added = {};
  u.addComps = [];
  u.sentinelItem = null;
  ctx.layerMap = {};
  ctx.comps = {};
  ctx.footageItems = {};
  ctx.run.layers = {};
  ctx.run.summary.built = 0;
  ctx.run.summary.textLayers = 0;
  if (u.groupOpen) {
    try {
      app.endUndoGroup();
    } catch (e0) {
      AEB.log(ctx, 'endUndoGroup threw: ' + AEB.errText(e0));
    }
    u.groupOpen = false;
  }
  if (!u.sentinelMade) {
    // nothing was written, so nothing is undone: an Undo here would take back the animator's own last step
    u.undone = 'nothing';
    return;
  }
  try {
    app.executeCommand(AEB.UNDO_COMMAND);
  } catch (e1) {
    AEB.log(ctx, 'Undo (executeCommand ' + AEB.UNDO_COMMAND + ') threw: ' + AEB.errText(e1));
  }
  if (!AEB.updSentinelStands(ctx)) {
    u.undone = 'undo';
    AEB.log(ctx, 'one Undo took the update back');
    return;
  }
  ctx.step = 'update reopen';
  AEB.warn(ctx, 'evidence', 'UPDATE_UNDO_MISSED', null, 'the Undo left the update\'s sentinel folder standing, so the run closed the project without saving and opened ' +
    u.working.fsName + ' again, as it was saved just before the update (p58)');
  try {
    app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
  } catch (e2) {
    AEB.log(ctx, 'close threw: ' + AEB.errText(e2));
  }
  try {
    app.open(u.working);
  } catch (e3) {
    AEB.log(ctx, 'open threw: ' + AEB.errText(e3));
  }
  if (!AEB.projectFileOf(app.project) || AEB.updSentinelStands(ctx)) {
    u.undone = 'none';
    u.noChannel = true;
    AEB.warn(ctx, 'evidence', 'UPDATE_ROLLBACK_FAILED', null, 'neither one Undo nor closing and opening the project took the update back, so the open project may hold part of it and nothing more was saved' +
      (u.before ? ': ' + u.before + ' is the project as it stood before the update' : ''));
    return;
  }
  u.undone = 'reopen';
};

AEB.updSentinelStands = function (ctx) {
  var u = ctx.upd, p = app.project, i;
  if (!p || !u.sentinel) {
    return false;
  }
  for (i = 1; i <= p.numItems; i++) {
    try {
      if (String(p.item(i).name) === u.sentinel) {
        return true;
      }
    } catch (e) {
      // an item that cannot be read is not the sentinel
    }
  }
  return false;
};

// Step 2. The copy is the animator's to keep; a copy that cannot be saved is said and the run goes on, since one Undo and the working file
// are what take a failure back. The save back can not fail quietly: the project would stay on the copy.
AEB.updateSaveBefore = function (ctx) {
  var u = ctx.upd, dir = AEB.channelDir(ctx), nn, copy;
  ctx.step = 'update save before';
  if (dir && AEB.evidence && typeof AEB.evidence.nextNumber === 'function') {
    try {
      nn = AEB.evidence.nextNumber(dir, 'before');
      copy = new File(dir.absoluteURI + '/before-' + nn + '.aep');
      app.project.save(copy);
      u.before = (ctx.run.evidenceDir === '.' ? '' : 'EVIDENCE/') + 'before-' + nn + '.aep';
    } catch (e) {
      AEB.warn(ctx, 'evidence', 'EVIDENCE_CHANNEL', null, 'the copy of the project before the update was not saved: ' + AEB.errText(e) +
        '; the update goes on, since one Undo and the project saved just before it take a failure back');
    }
  }
  try {
    app.project.save(u.working);
  } catch (e2) {
    u.noChannel = true;
    AEB.updRefuse(ctx, 'UPDATE_SAVE_FAILED', null, 0, 'the project could not be saved back to ' + u.working.fsName + ' before the update: ' + AEB.errText(e2) +
      '. Nothing was changed; in After Effects choose File > Save As and save it to that file again');
    return false;
  }
  return true;
};

// ---- the refusals of step 1

AEB.updRefuse = function (ctx, code, op, n, detail) {
  var u = ctx.upd, t = op && op.target ? op.target : null, text, rec;
  text = (n ? 'op ' + n + ' (' + op.op + (op.at ? ' ' + op.at : '') + '): ' : '') + detail;
  u.refusals++;
  if (u.first === null) {
    u.first = code + ': ' + text;
    ctx.fatal = { step: String(ctx.step), error: u.first, line: 0 };
  }
  if (u.refusals > AEB.UPDATE_REFUSALS_LISTED) {
    return;
  }
  rec = AEB.warn(ctx, 'layer', code, t ? { name: t.name, token: t.token } : null, text);
  if (op && op.at) {
    rec.at = String(op.at);
  }
};

AEB.updatePreflight = function (ctx) {
  var u = ctx.upd, proj = app.project, file = AEB.projectFileOf(proj), dirty = AEB.projectDirty(proj), lists = ctx.data.opLists || [], idx, i, j, n = 0;
  if (!file) {
    u.noChannel = true;
    AEB.updRefuse(ctx, 'UPDATE_PROJECT_DIRTY', null, 0, 'the open project was never saved, so it is not the project export A was taken from: open the project of build ' +
      u.base + ' and run this again. Nothing was changed');
    return;
  }
  ctx.run.projectPath = String(file.fsName);
  if (dirty !== false) {
    u.noChannel = true;
    AEB.updRefuse(ctx, 'UPDATE_PROJECT_DIRTY', null, 0, 'the open project ' + (dirty === null ? 'cannot say whether it holds' : 'holds') +
      ' unsaved changes: save it in After Effects and run this again. A save is all it needs, and no edit. Nothing was changed');
    return;
  }
  u.working = file;
  idx = AEB.updIndex(ctx);
  u.idx = idx;
  AEB.updCheckBuild(ctx, idx);
  for (i = 0; i < lists.length; i++) {
    for (j = 0; j < lists[i].length; j++) {
      n++;
      try {
        AEB.updCheckOp(ctx, idx, lists[i][j], n);
      } catch (e) {
        AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', lists[i][j], n, 'could not be checked: ' + AEB.errText(e));
      }
    }
  }
};

// One walk of the project: every layer by its Layer.id with its comp, every comp by its CompItem.id with the build its aeb marker names, and
// every item by the first line of its comment, where a build writes an item's token (10.5).
AEB.updIndex = function (ctx) {
  var proj = app.project, idx = { layers: {}, comps: {}, builds: {}, byLine: {}, compList: [] }, i, j, it, line, mark;
  for (i = 1; i <= proj.numItems; i++) {
    it = proj.item(i);
    line = AEB.splitLines(AEB.updComment(it))[0];
    if (line) {
      idx.byLine[line] = AEB.has(idx.byLine, line) ? null : it;
    }
    if (!AEB.isComp(it)) {
      continue;
    }
    idx.comps[String(it.id)] = it;
    idx.compList.push(it);
    mark = AEB.aebMarker(it);
    idx.builds[String(it.id)] = mark ? mark.buildId : null;
    for (j = 1; j <= it.numLayers; j++) {
      idx.layers[String(AEB.layerIdOf(it.layer(j)))] = { layer: it.layer(j), comp: it };
    }
  }
  return idx;
};

AEB.isComp = function (it) {
  try {
    return it instanceof CompItem;
  } catch (e) {
    return false;
  }
};

AEB.updComment = function (o) {
  try {
    return String(o.comment || '');
  } catch (e) {
    return '';
  }
};

// The token of a comment as the exporter reads it, or ''.
AEB.updTokenOf = function (comment) {
  var lines = AEB.splitLines(comment), i, m;
  for (i = 0; i < lines.length; i++) {
    m = AEB.TOKEN_IN_RE.exec(lines[i]);
    if (m) {
      return m[2];
    }
  }
  return '';
};

// The comp's `aeb` marker: its key and the build its buildId parameter names ('' where it names none), or null.
AEB.aebMarker = function (comp) {
  var prop, k, mv, params;
  try {
    prop = comp.markerProperty;
  } catch (e) {
    return null;
  }
  for (k = 1; k <= prop.numKeys; k++) {
    mv = prop.keyValue(k);
    if (String(mv.comment) === 'aeb') {
      params = null;
      try {
        params = mv.getParameters();
      } catch (e2) {
        params = null;
      }
      return { key: k, buildId: params && params.buildId !== undefined && params.buildId !== null ? String(params.buildId) : '' };
    }
  }
  return null;
};

AEB.updCheckBuild = function (ctx, idx) {
  var u = ctx.upd, i, b, mine = 0, seen = {}, names = [], again = false;
  for (i = 0; i < idx.compList.length; i++) {
    b = idx.builds[String(idx.compList[i].id)];
    if (b === null || b === undefined) {
      continue;
    }
    if (b === u.base) {
      mine++;
    } else if (!AEB.has(seen, b)) {
      seen[b] = true;
      again = again || b === String(ctx.manifest.buildId);
      if (names.length < 5) {
        names.push(b === '' ? '(none)' : b);
      }
    }
  }
  if (mine === 0) {
    AEB.updRefuse(ctx, 'BUILD_ID_MISMATCH', null, 0, 'no comp of the open project holds build ' + u.base + ' in its aeb marker' +
      (names.length ? ' (they hold ' + names.join(', ') + ')' : '') + (again ? ': this update has run on this project already' :
      ': open the project export A was taken from, save it, and run this again. Nothing was changed'));
  }
};

// An op's comp, where its aeb marker names a build: that build must be the base one. Said once a comp.
AEB.updCompOk = function (ctx, idx, comp, op, n) {
  var u = ctx.upd, b = idx.builds[String(comp.id)];
  if (b === null || b === undefined || b === u.base) {
    return true;
  }
  if (!AEB.has(u.badComps, String(comp.id))) {
    u.badComps[String(comp.id)] = true;
    AEB.updRefuse(ctx, 'BUILD_ID_MISMATCH', op, n, 'comp "' + comp.name + '" holds build ' + (b === '' ? '(none)' : b) + ' in its aeb marker, and this update applies to build ' + u.base);
  }
  return false;
};

AEB.updCheckOp = function (ctx, idx, op, n) {
  var k = op.op, e, p, why = '';
  if (k === 'setBuildId') {
    return;
  }
  if (k === 'addLayer') {
    AEB.updCheckAdd(ctx, idx, op, n);
    return;
  }
  if (k === 'compMarker') {
    e = AEB.updComp(idx, op.comp);
    if (!e) {
      AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, 'comp "' + op.comp.name + '" (' + op.comp.token + ') is no longer in the project');
    } else {
      AEB.updCompOk(ctx, idx, e, op, n);
    }
    return;
  }
  e = AEB.updTargetOf(ctx, idx, op, n);
  if (!e || !AEB.updCompOk(ctx, idx, e.comp, op, n)) {
    return;
  }
  if (e.layer.locked === true && op.target.locked !== true) {
    AEB.updRefuse(ctx, 'UPDATE_LAYER_LOCKED', op, n, '"' + op.target.name + '" is locked, and export A read it unlocked: that lock is a human\'s, and it means no (P3-26). Unlock it, or ' +
      'export the project again, ingest it and merge again');
    return;
  }
  if (k === 'setStatic' || k === 'setKeys' || k === 'clearKeys' || k === 'setText') {
    p = AEB.updProp(e.layer, op.path);
    if (!p) {
      AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, '"' + op.target.name + '" holds no property at ' + AEB.matchPath(op.path || []) + ' now');
      return;
    }
    why = AEB.updStaleProp(ctx, op, p, e);
  } else if (k === 'setParent') {
    if (op.value && !AEB.updRefIn(ctx, idx, op.value, e.comp)) {
      AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, 'the new parent of "' + op.target.name + '" is not in comp "' + e.comp.name + '"');
      return;
    }
    why = AEB.updStaleField(ctx, op, e);
  } else if (k === 'setTiming' || k === 'relabel' || k === 'disableLayer') {
    why = AEB.updStaleField(ctx, op, e);
  } else if (k !== 'marker') {
    AEB.updRefuse(ctx, 'UPDATE_UNSUPPORTED', op, n, 'an op this runtime does not know');
    return;
  }
  if (why) {
    AEB.updRefuse(ctx, 'UPDATE_STALE', op, n, '"' + op.target.name + '": ' + why + ', so the project changed after export A and this op would write over that change. ' +
      'Export the project again, ingest it and merge again');
  }
};

AEB.updTargetOf = function (ctx, idx, op, n) {
  var tg = op.target || {}, e = idx.layers[String(tg.layer)];
  if (!e) {
    AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, '"' + tg.name + '" (Layer.id ' + tg.layer + ', ' + tg.token + ') is no longer in the project');
    return null;
  }
  if (typeof tg.comp === 'number' && e.comp.id !== tg.comp) {
    AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, '"' + tg.name + '" stands in comp "' + e.comp.name + '" now, not in the comp export A read it in');
    return null;
  }
  return e;
};

// A comp an op names: by the CompItem.id export A sent, else by the token a build wrote on the first line of its comment.
AEB.updComp = function (idx, oc) {
  var it;
  if (!oc) {
    return null;
  }
  if (typeof oc.item === 'number' && AEB.has(idx.comps, String(oc.item))) {
    return idx.comps[String(oc.item)];
  }
  it = AEB.has(idx.byLine, oc.token) ? idx.byLine[oc.token] : null;
  return it && AEB.isComp(it) ? it : null;
};

// Whether an OpRef names a layer of `comp`: one export A read, or one an addLayer before it adds there.
AEB.updRefIn = function (ctx, idx, ref, comp) {
  var e;
  if (!ref) {
    return true;
  }
  if (typeof ref.layer === 'number') {
    e = idx.layers[String(ref.layer)];
    return !!e && e.comp.id === comp.id;
  }
  if (typeof ref.added === 'string') {
    return AEB.has(ctx.upd.addTokens, ref.added) && ctx.upd.addTokens[ref.added] === comp.id;
  }
  return false;
};

AEB.updCheckAdd = function (ctx, idx, op, n) {
  var comp = AEB.updComp(idx, op.comp), L = op.value || {}, k, e, f, src;
  if (!comp) {
    AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, 'the comp a new layer goes into, "' + (op.comp ? op.comp.name : '?') + '" (' + (op.comp ? op.comp.token : '?') + '), is no longer in the project');
    return;
  }
  if (!AEB.updCompOk(ctx, idx, comp, op, n)) {
    return;
  }
  if (op.after && !AEB.updRefIn(ctx, idx, op.after, comp)) {
    AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, 'the layer "' + L.name + '" goes directly below is no longer in comp "' + comp.name + '"');
    return;
  }
  for (k in op.refs) {
    if (AEB.has(op.refs, k)) {
      e = idx.layers[String(op.refs[k])];
      if (!e || e.comp.id !== comp.id) {
        AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, 'the layer "' + L.name + '" names as ' + k + ' (Layer.id ' + op.refs[k] + ') is no longer in comp "' + comp.name + '"');
        return;
      }
    }
  }
  if (L.kind === 'precomp') {
    src = AEB.has(idx.byLine, 'aeb:' + L.comp) ? idx.byLine['aeb:' + L.comp] : null;
    if (!src || !AEB.isComp(src)) {
      AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, 'the comp "' + L.name + '" nests, ' + L.comp + ', is not in the project once (no comp, or two, hold its token)');
      return;
    }
  }
  if (L.kind === 'footage' || L.kind === 'solid' || L.kind === 'adjustment') {
    f = ctx.footageById[L.footage];
    if (!f) {
      AEB.updRefuse(ctx, 'UPDATE_TARGET_MISSING', op, n, 'the payload holds no footage ' + L.footage + ' for "' + L.name + '"');
      return;
    }
  }
  ctx.upd.addTokens[AEB.tokenOf(L.id, L.ae ? L.ae.comment : '')] = comp.id;
};

// ---- what export A read, against what stands (UPDATE_STALE)

AEB.updSameNum = function (a, b) {
  a = Number(a);
  b = Number(b);
  return a === b || Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b));
};

// Numbers, strings and booleans, and arrays of them two deep (a vertex list), with no recursion (the runtime never recurses).
AEB.updSame = function (a, b) {
  var i, j, x, y;
  if (typeof a === 'number' || typeof b === 'number') {
    return typeof a === 'number' && typeof b === 'number' && AEB.updSameNum(a, b);
  }
  if (!AEB.isArray(a) || !AEB.isArray(b)) {
    return a === b || ((a === null || a === undefined) && (b === null || b === undefined));
  }
  if (a.length !== b.length) {
    return false;
  }
  for (i = 0; i < a.length; i++) {
    x = a[i];
    y = b[i];
    if (AEB.isArray(x) || AEB.isArray(y)) {
      if (!AEB.isArray(x) || !AEB.isArray(y) || x.length !== y.length) {
        return false;
      }
      for (j = 0; j < x.length; j++) {
        if (!AEB.updSameNum(x[j], y[j])) {
          return false;
        }
      }
    } else if (typeof x === 'number' || typeof y === 'number') {
      if (typeof x !== 'number' || typeof y !== 'number' || !AEB.updSameNum(x, y)) {
        return false;
      }
    } else if (x !== y) {
      return false;
    }
  }
  return true;
};

AEB.updShow = function (v) {
  var s;
  try {
    s = AEB.isArray(v) ? '[' + v.join(', ') + ']' : String(v);
  } catch (e) {
    s = '?';
  }
  return s.length > 80 ? s.substring(0, 80) + '...' : s;
};

// A layer reference as the exporter writes one: null, layer:<Layer.id>, or the token of the layer.
AEB.updRefIs = function (layer, want) {
  var s, m;
  if (want === null || want === undefined || want === '') {
    return !layer;
  }
  if (!layer) {
    return false;
  }
  s = String(want);
  m = /^layer:(\d+)$/.exec(s);
  if (m) {
    return AEB.layerIdOf(layer) === parseInt(m[1], 10);
  }
  return AEB.updTokenOf(AEB.updComment(layer)) === s;
};

// What stands against what export A sent, in its form: a Shape against { closed, v, i, o }, a layer index against a reference, a mask
// index against the mask's name, and a number or an array of numbers as it is.
AEB.updSameLive = function (ctx, e, pvt, live, want) {
  var mask;
  if (pvt === 'SHAPE') {
    if (!want || typeof want !== 'object') {
      return false;
    }
    return (live.closed === true) === (want.closed === true) && AEB.updSame(live.vertices, want.v) && AEB.updSame(live.inTangents, want.i) &&
      AEB.updSame(live.outTangents, want.o);
  }
  if (pvt === 'LAYER_INDEX') {
    if (typeof want === 'number') {
      return Number(live) === want;
    }
    return AEB.updRefIs(live ? e.comp.layer(live) : null, want);
  }
  if (pvt === 'MASK_INDEX') {
    if (typeof want === 'number' || !live) {
      return Number(live || 0) === Number(want || 0);
    }
    try {
      mask = e.layer.property('ADBE Mask Parade').property(live);
      return !!mask && String(mask.name) === String(want);
    } catch (e2) {
      return false;
    }
  }
  return AEB.updSame(live, want);
};

AEB.updExpressionOf = function (p) {
  try {
    if (p.expression && p.expressionEnabled === true) {
      return String(p.expression);
    }
  } catch (e) {
    // a property that carries no expression
  }
  return '';
};

AEB.updStaleProp = function (ctx, op, p, e) {
  var w = op.was, pvt, live, want;
  if (w === undefined || w === null) {
    return '';
  }
  live = AEB.updExpressionOf(p);
  want = typeof w.expression === 'string' ? w.expression : '';
  if (live !== want) {
    return want === '' ? 'an expression stands on ' + AEB.matchPath(op.path) + ' that export A did not read' : (live === '' ?
      'the expression export A read on ' + AEB.matchPath(op.path) + ' is gone or off' : 'the expression on ' + AEB.matchPath(op.path) + ' changed');
  }
  pvt = AEB.pvtName(p.propertyValueType);
  if (AEB.isArray(w.keys)) {
    return AEB.updStaleKeys(ctx, p, pvt, w.keys, e, op.path);
  }
  if (!AEB.has(w, 'value')) {
    return '';
  }
  if (p.numKeys > 0) {
    return 'export A read a value at ' + AEB.matchPath(op.path) + ' and it holds ' + p.numKeys + ' key(s) now';
  }
  if (pvt === 'TEXT_DOCUMENT') {
    return AEB.updStaleText(ctx, p.value, w.value, op.op === 'setText' ? op.members : null);
  }
  if (pvt === 'NO_VALUE' || pvt === 'CUSTOM_VALUE') {
    return '';
  }
  if (!AEB.updSameLive(ctx, e, pvt, p.value, w.value)) {
    return AEB.matchPath(op.path) + ' reads ' + AEB.updShow(p.value) + ', and export A read ' + AEB.updShow(w.value);
  }
  return '';
};

AEB.updStaleKeys = function (ctx, p, pvt, keys, e, path) {
  var n = keys.length, k, key, kt, why, where = AEB.matchPath(path || []);
  if (p.numKeys !== n) {
    return 'export A read ' + n + ' key(s) on ' + where + ' and it holds ' + p.numKeys + ' now';
  }
  for (k = 1; k <= n; k++) {
    key = keys[k - 1];
    kt = p.keyTime(k);
    if (Math.abs(kt - Number(key.t)) > 1e-6) {
      return 'key ' + k + ' of ' + where + ' stands at ' + kt + ' s, and export A read ' + key.t + ' s';
    }
    if (pvt === 'TEXT_DOCUMENT') {
      if (key.v && typeof key.v.text === 'string' && String(p.keyValue(k).text) !== key.v.text) {
        return 'the text of key ' + k + ' of ' + where + ' changed';
      }
      continue;
    }
    if (pvt !== 'NO_VALUE' && pvt !== 'CUSTOM_VALUE' && !AEB.updSameLive(ctx, e, pvt, p.keyValue(k), key.v)) {
      return 'key ' + k + ' of ' + where + ' reads ' + AEB.updShow(p.keyValue(k)) + ', and export A read ' + AEB.updShow(key.v);
    }
    why = key.ae ? AEB.updStaleEase(p, k, key.ae) : '';
    if (why) {
      return 'key ' + k + ' of ' + where + ': ' + why;
    }
  }
  return '';
};

AEB.updStaleEase = function (p, k, ae) {
  var sides = [['in', ae.interpIn, ae.easeIn], ['out', ae.interpOut, ae.easeOut]], i, got, want, j, list;
  for (i = 0; i < 2; i++) {
    if (typeof sides[i][1] === 'string') {
      got = sides[i][0] === 'in' ? p.keyInInterpolationType(k) : p.keyOutInterpolationType(k);
      if (got !== AEB.interp(sides[i][1])) {
        return 'its ' + sides[i][0] + ' side is no longer ' + sides[i][1];
      }
    }
    list = sides[i][2];
    if (!AEB.isArray(list) || !list.length) {
      continue;
    }
    got = sides[i][0] === 'in' ? p.keyInTemporalEase(k) : p.keyOutTemporalEase(k);
    if (got.length !== list.length) {
      return 'its ' + sides[i][0] + ' ease changed';
    }
    for (j = 0; j < list.length; j++) {
      want = list[j];
      if (!AEB.updSameNum(got[j].speed, AEB.dataNumber(want.speed)) || !AEB.updSameNum(got[j].influence, AEB.dataNumber(want.influence))) {
        return 'its ' + sides[i][0] + ' ease reads ' + got[j].speed + ' at ' + got[j].influence + '%, and export A read ' + AEB.dataNumber(want.speed) + ' at ' +
          AEB.dataNumber(want.influence) + '%';
      }
    }
  }
  return '';
};

// A static text document: the members the op writes, against export A's (the text too, where it writes runs, since a run is a span of
// it). A member the document cannot report is no evidence either way.
AEB.updStaleText = function (ctx, td, want, members) {
  var names = [], k, i;
  if (!want || typeof want !== 'object') {
    return '';
  }
  if (members) {
    for (k in members) {
      if (AEB.has(members, k)) {
        names.push(k);
      }
    }
    if (AEB.has(members, 'runs') && !AEB.has(members, 'text')) {
      names.push('text');
    }
  } else {
    names.push('text');
  }
  for (i = 0; i < names.length; i++) {
    if (!AEB.updTextHolds(ctx, td, names[i], want[names[i]], AEB.has(want, names[i]))) {
      return 'the text\'s ' + names[i] + ' changed';
    }
  }
  return '';
};

// Whether a live TextDocument holds `want` for one member as an export writes it (50-text of the exporter): fill and stroke absent where
// none is applied, box absent on point text, justification -1 for a mix.
AEB.updTextHolds = function (ctx, td, m, want, sent) {
  var v, i, r, cr;
  try {
    if (m === 'fill') {
      return (want === null || want === undefined) ? td.applyFill === false : (td.applyFill !== false && AEB.updSame(td.fillColor, want));
    }
    if (m === 'stroke') {
      if (want === null || want === undefined) {
        return td.applyStroke !== true;
      }
      return td.applyStroke === true && AEB.updSame(td.strokeColor, want.color) && AEB.updSameNum(td.strokeWidth, want.width) &&
        (td.strokeOverFill === true) === (want.overFill === true);
    }
    if (m === 'box') {
      if (want === null || want === undefined) {
        return td.boxText !== true;
      }
      return td.boxText === true && (!want.size || AEB.updSame(td.boxTextSize, want.size));
    }
    if (!sent || want === null || want === undefined) {
      return true;
    }
    if (m === 'text') {
      return String(td.text) === String(want);
    }
    if (m === 'font') {
      return String(td.font) === String(want);
    }
    if (m === 'size') {
      return AEB.updSameNum(td.fontSize, want);
    }
    if (m === 'tracking' || m === 'leading' || m === 'baselineShift') {
      return AEB.updSameNum(td[m], want);
    }
    if (m === 'spaceAfter' || m === 'spaceBefore') {
      return !ctx.caps.fontObject || AEB.updSameNum(td[m], want);
    }
    if (m === 'justification') {
      v = want >= 0 ? AEB.enumValue('ParagraphJustification', AEB.JUSTIFICATION[want]) : undefined;
      return v === undefined || td.justification === v;
    }
    if (m === 'caps') {
      v = ctx.caps.fontObject ? AEB.enumValue('FontCapsOption', AEB.CAPS_ENUMS[want]) : undefined;
      return v === undefined || td['fontCapsOption'] === v;
    }
    if (m === 'runs') {
      if (!ctx.caps.characterRange || typeof td['characterRange'] !== 'function' || !AEB.isArray(want)) {
        return true;
      }
      for (i = 0; i < want.length; i++) {
        r = want[i];
        cr = td['characterRange'](r.start, r.end);
        if ((AEB.has(r, 'font') && String(cr.font) !== String(r.font)) || (AEB.has(r, 'size') && !AEB.updSameNum(cr.fontSize, r.size)) ||
            (AEB.has(r, 'fill') && !AEB.updSame(cr.fillColor, r.fill)) || (AEB.has(r, 'tracking') && !AEB.updSameNum(cr.tracking, r.tracking))) {
          return false;
        }
      }
      return true;
    }
  } catch (e) {
    return true;
  }
  return true;
};

// A layer field as export A's flags held it.
AEB.updStaleField = function (ctx, op, e) {
  var w = op.was, L = e.layer, k, names = ['startTime', 'stretch', 'inPoint', 'outPoint'], i;
  if (w === undefined || w === null) {
    return '';
  }
  if (op.op === 'setTiming') {
    for (i = 0; i < names.length; i++) {
      k = names[i];
      if (w.value && AEB.has(w.value, k) && typeof w.value[k] === 'number' && !AEB.updSameNum(L[k], w.value[k])) {
        return 'its ' + k + ' reads ' + L[k] + ', and export A read ' + w.value[k];
      }
    }
    return '';
  }
  if (op.op === 'relabel') {
    return L.label === w.value ? '' : 'its label reads ' + L.label + ', and export A read ' + w.value;
  }
  if (op.op === 'disableLayer') {
    return (L.enabled === true) === (w.value === true) ? '' : 'its switch reads ' + (L.enabled === true ? 'on' : 'off') + ', and export A read it ' + (w.value === true ? 'on' : 'off');
  }
  if (op.op === 'setParent') {
    return AEB.updRefIs(L.parent, w.value) ? '' : 'its parent changed';
  }
  return '';
};

// ---- the ops

// What an op addresses, from the walk before the first write.
AEB.updEntry = function (ctx, op) {
  var e = ctx.upd.idx ? ctx.upd.idx.layers[String(op.target.layer)] : null;
  if (!e) {
    throw AEB.error('UPDATE_TARGET_MISSING', '"' + op.target.name + '" (Layer.id ' + op.target.layer + ') is not in the project');
  }
  return e;
};

// A live match path to its property: matchNames, and <matchName>:<n> for the n-th property of its group as After Effects counts them (P3-9).
AEB.updProp = function (layer, path) {
  var p = layer, i, seg, m;
  if (!path || !path.length) {
    return null;
  }
  for (i = 0; i < path.length; i++) {
    seg = String(path[i]);
    m = /^(.*):(\d+)$/.exec(seg);
    try {
      p = m ? p.property(parseInt(m[2], 10)) : p.property(seg);
    } catch (e) {
      return null;
    }
    if (!p || (m && String(p.matchName) !== m[1])) {
      return null;
    }
  }
  return p;
};

// A lazy locator: walked again on every call, since a held property reference dies when a sibling is added (p02).
AEB.updGetter = function (layer, path) {
  return function () {
    var p = AEB.updProp(layer, path);
    if (!p) {
      throw AEB.error('UPDATE_TARGET_MISSING', 'no property at ' + AEB.matchPath(path));
    }
    return p;
  };
};

AEB.updIsRemap = function (path) {
  return !!path && path.length > 0 && String(path[path.length - 1]) === 'ADBE Time Remapping';
};

AEB.updInfo = function (ctx, op, e, extra) {
  var o = { fps: Number(e.comp.frameRate) || 30, rec: null, token: op.target.token, layer: { name: op.target.name, token: op.target.token }, comp: e.comp,
    cIR: null, path: op.path || [], shift: 0, rate: 1 }, k;
  if (extra) {
    for (k in extra) {
      if (AEB.has(extra, k)) {
        o[k] = extra[k];
      }
    }
  }
  return o;
};

// A value as an export holds it to what the property takes: a layer reference to its index in the comp, a mask's name to its index,
// anything else through toAe (a path's { closed, v, i, o } to a Shape, a color to four channels).
AEB.updToAe = function (ctx, e, pvt, mn, v) {
  var s, m, i, L, masks;
  if (pvt === 'LAYER_INDEX') {
    if (v === null || v === undefined || v === '' || v === 0) {
      return 0;
    }
    if (typeof v === 'number') {
      return v;
    }
    s = String(v);
    m = /^layer:(\d+)$/.exec(s);
    for (i = 1; i <= e.comp.numLayers; i++) {
      L = e.comp.layer(i);
      if (m ? AEB.layerIdOf(L) === parseInt(m[1], 10) : AEB.updTokenOf(AEB.updComment(L)) === s) {
        return i;
      }
    }
    throw AEB.error('UPDATE_TARGET_MISSING', 'no layer of comp "' + e.comp.name + '" is ' + s);
  }
  if (pvt === 'MASK_INDEX') {
    if (typeof v === 'number' || !v) {
      return v || 0;
    }
    masks = e.layer.property('ADBE Mask Parade');
    for (i = 1; masks && i <= masks.numProperties; i++) {
      if (String(masks.property(i).name) === String(v)) {
        return i;
      }
    }
    throw AEB.error('UPDATE_TARGET_MISSING', 'no mask of "' + e.layer.name + '" is named ' + v);
  }
  if (v === null || v === undefined) {
    throw AEB.error('UPDATE_UNSUPPORTED', 'no value to write at ' + mn);
  }
  return AEB.toAe(ctx, pvt, mn, v);
};

AEB.opSetStatic = function (ctx, op) {
  var e = AEB.updEntry(ctx, op), get = AEB.updGetter(e.layer, op.path), p = get(), pvt = AEB.pvtName(p.propertyValueType), v;
  if (pvt === 'TEXT_DOCUMENT') {
    get().setValue(AEB.updTextDoc(ctx, get().value, op.value, null));
    return;
  }
  v = AEB.updToAe(ctx, e, pvt, String(p.matchName), op.value);
  if (AEB.updIsRemap(op.path) && p.numKeys > 0) {
    // one key holds the value everywhere: a remap never clears to nothing (L-7, P3-12)
    AEB.keepOneKey(get());
    get().setValueAtKey(1, v);
    return;
  }
  get().setValue(v);
};

AEB.opSetKeys = function (ctx, op) {
  var e = AEB.updEntry(ctx, op), get = AEB.updGetter(e.layer, op.path), p = get(), pvt = AEB.pvtName(p.propertyValueType), info = AEB.updInfo(ctx, op, e, null);
  if (AEB.updIsRemap(op.path)) {
    info.keepOne = true;
  }
  if (pvt === 'TEXT_DOCUMENT') {
    info.convert = function (v) {
      return AEB.updTextDoc(ctx, get().value, v, null);
    };
  } else if (pvt === 'LAYER_INDEX' || pvt === 'MASK_INDEX') {
    info.convert = function (v) {
      return AEB.updToAe(ctx, e, pvt, String(p.matchName), v);
    };
  }
  AEB.writeNative(ctx, get, op.keys, info);
};

// Every key goes, from the last, then the value: a clear leaves the value of the key removed last (p42, P3-27).
AEB.opClearKeys = function (ctx, op) {
  var e = AEB.updEntry(ctx, op), get = AEB.updGetter(e.layer, op.path), p = get(), pvt = AEB.pvtName(p.propertyValueType), v;
  if (AEB.updIsRemap(op.path)) {
    v = AEB.updToAe(ctx, e, pvt, String(p.matchName), op.value);
    AEB.keepOneKey(get());
    get().setValueAtKey(1, v);
    return;
  }
  if (pvt === 'TEXT_DOCUMENT') {
    AEB.clearKeys(get());
    get().setValue(AEB.updTextDoc(ctx, get().value, op.value, null));
    return;
  }
  v = AEB.updToAe(ctx, e, pvt, String(p.matchName), op.value);
  AEB.clearKeys(get());
  get().setValue(v);
};

// The members of an export's text document onto a TextDocument (no setValue here). The runs go on in a second pass (AEB.updTextRuns),
// or here where `runsHere` says so (a keyed document, written whole).
AEB.updTextDoc = function (ctx, td, m, place, runsHere) {
  var v;
  if (!m || typeof m !== 'object') {
    throw AEB.error('UPDATE_UNSUPPORTED', 'no text document to write');
  }
  if (AEB.has(m, 'text')) {
    td.text = String(m.text);
  }
  if (AEB.has(m, 'font') && m.font) {
    td.font = String(m.font);
  }
  if (AEB.has(m, 'size') && typeof m.size === 'number') {
    td.fontSize = m.size;
  }
  if (AEB.has(m, 'fill')) {
    if (m.fill) {
      td.applyFill = true;
      td.fillColor = AEB.rgb3(m.fill);
    } else {
      td.applyFill = false;
    }
  }
  if (AEB.has(m, 'stroke')) {
    if (m.stroke) {
      td.applyStroke = true;
      if (m.stroke.color) {
        td.strokeColor = AEB.rgb3(m.stroke.color);
      }
      if (typeof m.stroke.width === 'number') {
        td.strokeWidth = m.stroke.width;
      }
      td.strokeOverFill = m.stroke.overFill === true;
    } else {
      td.applyStroke = false;
    }
  }
  if (AEB.has(m, 'tracking')) {
    td.tracking = typeof m.tracking === 'number' ? m.tracking : 0;
  }
  if (AEB.has(m, 'leading')) {
    // written together (p49): a number with autoLeading false, none with autoLeading true
    if (typeof m.leading === 'number') {
      td.autoLeading = false;
      td.leading = m.leading;
    } else {
      td.autoLeading = true;
    }
  }
  if (AEB.has(m, 'baselineShift')) {
    td.baselineShift = typeof m.baselineShift === 'number' ? m.baselineShift : 0;
  }
  if (AEB.has(m, 'justification') && typeof m.justification === 'number' && m.justification >= 0) {
    v = AEB.enumValue('ParagraphJustification', AEB.JUSTIFICATION[m.justification]);
    if (v !== undefined) {
      td.justification = v;
    }
  }
  if (AEB.has(m, 'caps') && ctx.caps.fontObject) {
    v = AEB.enumValue('FontCapsOption', AEB.has(AEB.CAPS_ENUMS, String(m.caps)) ? AEB.CAPS_ENUMS[String(m.caps)] : 'FONT_NORMAL_CAPS');
    if (v !== undefined) {
      td['fontCapsOption'] = v;
    }
  }
  if (AEB.has(m, 'spaceAfter') && ctx.caps.fontObject) {
    td['spaceAfter'] = typeof m.spaceAfter === 'number' ? m.spaceAfter : 0;
  }
  if (AEB.has(m, 'spaceBefore') && ctx.caps.fontObject) {
    td['spaceBefore'] = typeof m.spaceBefore === 'number' ? m.spaceBefore : 0;
  }
  if (AEB.has(m, 'box')) {
    AEB.updTextBox(ctx, td, m.box, place);
  }
  if (runsHere === true && AEB.isArray(m.runs) && m.runs.length && ctx.caps.characterRange && typeof td['characterRange'] === 'function') {
    AEB.updRunsOnDoc(ctx, td, m.runs);
  }
  return td;
};

// A box's size and alignment on a document that is box text already: a layer's kind is its own, and no setValue turns point text into
// box text or back.
AEB.updTextBox = function (ctx, td, box, place) {
  if (!box) {
    throw AEB.error('UPDATE_UNSUPPORTED', 'next holds this text as point text and After Effects as box text, and no script turns one into the other');
  }
  if (td.boxText !== true) {
    throw AEB.error('UPDATE_UNSUPPORTED', 'next holds this text as box text and After Effects as point text, and no script turns one into the other');
  }
  if (box.size) {
    td.boxTextSize = [Math.max(1, box.size[0]), Math.max(1, box.size[1])];
  }
  if (ctx.caps.boxVerticalAlignment && AEB.textBoxMembersAllowed(ctx)) {
    AEB.textBoxAttributes(ctx, td, { box: box }, { place: place || null });
  }
};

// The second pass of 60-text step 4 on an export's runs: a span and the members it names.
AEB.updRunsOnDoc = function (ctx, td, runs) {
  var i, j, r, cr, k, v;
  for (i = 0; i < runs.length; i++) {
    r = runs[i];
    cr = td['characterRange'](r.start, r.end);
    for (j = 0; j < AEB.RUN_FIELDS.length; j++) {
      k = AEB.RUN_FIELDS[j][0];
      if (!AEB.has(r, k) || r[k] === null || r[k] === undefined) {
        continue;
      }
      if (k === 'fill') {
        cr.applyFill = true;
        cr.fillColor = AEB.rgb3(r.fill);
      } else {
        cr[AEB.RUN_FIELDS[j][1]] = r[k];
      }
    }
    for (k in r) {
      if (!AEB.has(r, k) || k === 'start' || k === 'end' || k === 'font' || k === 'size' || k === 'fill' || k === 'tracking') {
        continue;
      }
      v = AEB.has(AEB.RUN_ENUMS, k) ? AEB.enumValue(AEB.RUN_ENUMS[k], String(r[k])) : r[k];
      if (v !== undefined) {
        try {
          cr[k] = v;
        } catch (e) {
          AEB.warn(ctx, 'text', 'BUILD_FAILED_AT', null, 'text run ' + r.start + ' to ' + r.end + ' ' + k + ': ' + AEB.errText(e));
        }
      }
    }
  }
};

AEB.updTextRuns = function (ctx, get, runs) {
  var i, td;
  if (!ctx.caps.characterRange) {
    AEB.warn(ctx, 'text', 'TEXT_RUNS_SKIPPED', null, 'styled runs need characterRange (AE 24.3+); the text keeps the document style');
    return;
  }
  for (i = 0; i < runs.length; i++) {
    td = get().value;
    if (typeof td['characterRange'] !== 'function') {
      return;
    }
    AEB.updRunsOnDoc(ctx, td, [runs[i]]);
    get().setValue(td);
  }
};

// The live document in the form of a build's: its box, justification and pin, which AEB.textAnchor reads.
AEB.updDocOf = function (ctx, td) {
  var d = { text: String(td.text), runs: [], justification: 0, box: null }, i, v;
  for (i = 0; i < AEB.JUSTIFICATION.length; i++) {
    v = AEB.enumValue('ParagraphJustification', AEB.JUSTIFICATION[i]);
    if (v !== undefined && td.justification === v) {
      d.justification = i;
    }
  }
  if (td.boxText === true) {
    d.box = { size: AEB.copyArray(td.boxTextSize), vAlign: 'TOP' };
    if (ctx.caps.boxVerticalAlignment) {
      try {
        v = td['boxVerticalAlignment'];
        if (v === AEB.enumValue('BoxVerticalAlignment', 'CENTER')) {
          d.box.vAlign = 'CENTER';
        } else if (v === AEB.enumValue('BoxVerticalAlignment', 'BOTTOM')) {
          d.box.vAlign = 'BOTTOM';
        }
        v = td['boxFirstBaselineAlignmentMinimum'];
        if (typeof v === 'number' && v !== 0) {
          d.box.firstBaselineFromTop = v;
        }
      } catch (e) {
        // an older version
      }
    }
  }
  return d;
};

AEB.opSetText = function (ctx, op) {
  var e = AEB.updEntry(ctx, op), get = AEB.updGetter(e.layer, op.path), m = op.members || {}, before = null, td, k, layout = false, size;
  td = get().value;
  if (td.boxText === true) {
    before = { size: AEB.copyArray(td.boxTextSize), pos: AEB.copyArray(td.boxTextPos) };
  }
  get().setValue(AEB.updTextDoc(ctx, td, m, op.place || null, false));
  if (AEB.isArray(m.runs) && m.runs.length) {
    AEB.updTextRuns(ctx, get, m.runs);
  }
  size = m.box && m.box.size ? m.box.size : null;
  if (before && size && !AEB.updSame(before.size, size)) {
    AEB.updBoxCentre(ctx, op, get, before, size);
  }
  for (k in m) {
    if (AEB.has(m, k) && AEB.has(AEB.TEXT_LAYOUT, k)) {
      layout = true;
    }
  }
  if (op.place && layout) {
    AEB.updTextPlace(ctx, op, e, get);
  }
};

// A box resized keeps its top left (p46). A build centres the box on the layer's origin, so a box that stood where a build put it is
// centred again at its new size, which every value but [0, 0] takes (p49); one a human moved stays where the resize leaves it.
AEB.updBoxCentre = function (ctx, op, get, before, size) {
  var td;
  if (!before.pos || !AEB.updSame(before.pos, [-before.size[0] / 2, -before.size[1] / 2])) {
    AEB.log(ctx, op.target.name + ': the text box stands where a human put it, so its resize keeps the top left');
    return;
  }
  td = get().value;
  td.boxTextPos = [-Math.max(1, size[0]) / 2, -Math.max(1, size[1]) / 2];
  get().setValue(td);
};

// The anchor of a box text layer, solved as a build solves it (10.13): the first baseline at the justification point, from the placement
// the plan carries, then moved onto the composed first baseline where nothing pins it (60-text's readback solve). Point text keeps its
// origin on the first baseline, and a keyed anchor is the human's.
AEB.updTextPlace = function (ctx, op, e, get) {
  var td = get().value, d, L, anchor, a, info;
  if (td.boxText !== true) {
    return;
  }
  a = AEB.updProp(e.layer, [AEB.LAYER_TRANSFORM, 'ADBE Anchor Point']);
  L = { name: op.target.name, token: op.target.token, place: op.place, transform: {}, doc: null };
  if (!a || a.numKeys > 0) {
    AEB.warn(ctx, 'text', 'TEXT_ANCHOR_LOCKED', L, 'the anchor is keyed; the placement solve is skipped and the anchor stays as it is');
    return;
  }
  d = AEB.updDocOf(ctx, td);
  L.doc = d;
  anchor = AEB.textAnchor(ctx, L, d);
  if (!anchor) {
    return;
  }
  a.setValue([anchor[0], anchor[1], 0]);
  info = { rec: {}, layer: L, fps: Number(e.comp.frameRate) || 30, path: [], token: op.target.token };
  AEB.textReadback(ctx, e.layer, L, info, anchor);
};

// What a lock refuses (p46): unlocked around the write where the importer locked the layer, a refusal where a human did.
AEB.updUnlock = function (ctx, op, L) {
  if (L.locked !== true) {
    return false;
  }
  if (op.target.locked !== true) {
    throw AEB.error('UPDATE_LAYER_LOCKED', '"' + op.target.name + '" was locked by a human after export A');
  }
  L.locked = false;
  return true;
};

AEB.updInOut = function (L, ip, op) {
  if (ip !== null && op !== null && ip >= L.outPoint) {
    L.outPoint = op;
    L.inPoint = ip;
    return;
  }
  if (ip !== null) {
    L.inPoint = ip;
  }
  if (op !== null) {
    L.outPoint = op;
  }
};

// Stretch first, then the start, then the in and out points, as a build sets them (45-layer). A stretch scales the in and out points about
// the start, where a build then sets them from the IR, so a point next did not change goes back where it stood. A start moves them with
// it, and keys and markers with them, which the plan counts on (update.ts: a slide is the start alone).
AEB.opSetTiming = function (ctx, op) {
  var L = AEB.updEntry(ctx, op).layer, v = op.value || {}, relock, ip, outp;
  relock = AEB.updUnlock(ctx, op, L);
  try {
    if (typeof v.stretch === 'number' && v.stretch !== L.stretch) {
      ip = L.inPoint;
      outp = L.outPoint;
      L.stretch = v.stretch;
      AEB.updInOut(L, typeof v.inPoint === 'number' ? null : ip, typeof v.outPoint === 'number' ? null : outp);
    }
    if (typeof v.startTime === 'number') {
      L.startTime = v.startTime;
    }
    AEB.updInOut(L, typeof v.inPoint === 'number' ? v.inPoint : null, typeof v.outPoint === 'number' ? v.outPoint : null);
  } finally {
    if (relock) {
      L.locked = true;
    }
  }
};

// An OpRef to a layer: one export A read, by its Layer.id, or one this run added, by its token.
AEB.updRefLayer = function (ctx, ref) {
  var e;
  if (!ref) {
    return null;
  }
  if (typeof ref.layer === 'number') {
    e = ctx.upd.idx.layers[String(ref.layer)];
    if (!e) {
      throw AEB.error('UPDATE_TARGET_MISSING', 'no layer has Layer.id ' + ref.layer);
    }
    return e.layer;
  }
  if (AEB.has(ctx.upd.added, String(ref.added))) {
    return ctx.upd.added[String(ref.added)];
  }
  throw AEB.error('UPDATE_TARGET_MISSING', 'this run added no layer ' + ref.added);
};

// setParentWithJump keeps the values, and null takes the parent away (p46); the setter would rewrite them (P3-27).
AEB.opSetParent = function (ctx, op) {
  var L = AEB.updEntry(ctx, op).layer, parent = AEB.updRefLayer(ctx, op.value), relock = AEB.updUnlock(ctx, op, L);
  try {
    L.setParentWithJump(parent);
  } finally {
    if (relock) {
      L.locked = true;
    }
  }
};

// One marker as an export holds it, at its time in comp seconds (a layer's marker property speaks comp time too, p43). After Effects keeps one
// marker a time and a write at a time that holds one replaces it (p44), so one that would land on another's goes to the next free frame.
AEB.updWriteMarker = function (ctx, prop, mk, fps, who) {
  var mv = new MarkerValue(String(mk.comment || '')), params = {}, n = 0, k, t = Number(mk.t), from = t, guard = 0;
  if (typeof mk.duration === 'number' && mk.duration > 0) {
    mv.duration = mk.duration;
  }
  if (typeof mk.label === 'number') {
    try {
      mv.label = mk.label;
    } catch (e) {
      // labels arrived in AE 16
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
  if (typeof mk.chapter === 'string' && mk.chapter) {
    mv.chapter = mk.chapter;
  }
  if (typeof mk.cuePointName === 'string' && mk.cuePointName) {
    mv.cuePointName = mk.cuePointName;
  }
  if (typeof mk.url === 'string' && mk.url) {
    mv.url = mk.url;
  }
  if (typeof mk.frameTarget === 'string' && mk.frameTarget) {
    mv.frameTarget = mk.frameTarget;
  }
  if (mk.eventCuePoint === false) {
    mv.eventCuePoint = false;
  }
  while (!AEB.markerTimeFree(prop, t) && guard < 10000) {
    t += 1 / fps;
    guard++;
  }
  if (t !== from) {
    AEB.warn(ctx, 'layer', 'MARKER_MOVED', who, 'a marker stands at ' + from + ' s already, so "' + mk.comment + '" goes on the next free frame, ' + t + ' s');
  }
  prop.setValueAtTime(t, mv);
};

AEB.opMarker = function (ctx, op) {
  var e = AEB.updEntry(ctx, op);
  AEB.updWriteMarker(ctx, e.layer.property('ADBE Marker'), op.value, Number(e.comp.frameRate) || 30, { name: op.target.name, token: op.target.token });
};

AEB.opCompMarker = function (ctx, op) {
  var comp = AEB.updComp(ctx.upd.idx, op.comp);
  if (!comp) {
    throw AEB.error('UPDATE_TARGET_MISSING', 'comp ' + op.comp.token + ' is not in the project');
  }
  AEB.updWriteMarker(ctx, comp.markerProperty, op.value, Number(comp.frameRate) || 30, null);
};

// The new build into every comp's aeb marker that holds the base one (P3-13): the marker read, its one parameter changed, and that value
// written back, since a new MarkerValue clears protectedRegion (p44, P3-27).
AEB.opSetBuildId = function (ctx, op) {
  var u = ctx.upd, list = u.idx.compList, i, comp, mark, prop, mv, got, params, k, n = 0, token;
  for (i = 0; i < list.length; i++) {
    comp = list[i];
    mark = AEB.aebMarker(comp);
    if (!mark || mark.buildId !== u.base) {
      continue;
    }
    prop = comp.markerProperty;
    mv = prop.keyValue(mark.key);
    got = mv.getParameters() || {};
    params = {};
    for (k in got) {
      if (AEB.has(got, k)) {
        params[k] = got[k];
      }
    }
    params.buildId = String(op.value);
    mv.setParameters(params);
    prop.setValueAtKey(mark.key, mv);
    token = AEB.updTokenOf(AEB.updComment(comp));
    if (token) {
      ctx.run.comps[token] = comp.id;
    }
    n++;
  }
  if (!n) {
    throw AEB.error('BUILD_ID_MISMATCH', 'no comp holds build ' + u.base + ' to write build ' + op.value + ' into');
  }
};

// ---- new layers (P3-14: AEB.buildLayer, then a move; parents, mattes and the rest through the token map)

// The comp a new layer goes into, in the form 45-layer reads (its IR id, name, rate and length), one for every comp the run adds to.
AEB.updAddComp = function (ctx, comp, oc) {
  var u = ctx.upd, i, fps, c, id = String(oc.token).substring(0, 4) === 'aeb:' ? String(oc.token).substring(4) : String(oc.token);
  for (i = 0; i < u.addComps.length; i++) {
    if (u.addComps[i].comp.id === comp.id) {
      return u.addComps[i];
    }
  }
  fps = Number(comp.frameRate) || 30;
  c = { id: id, name: String(comp.name), fps: fps, durationFrames: Math.max(1, Math.round(Number(comp.duration) * fps)), layers: [] };
  ctx.layerMap[c.id] = {};
  ctx.comps[c.id] = comp;
  u.addComps.push({ comp: comp, cIR: c, refs: {} });
  return u.addComps[u.addComps.length - 1];
};

// What a new layer is made from: the comp it nests, and its footage, the item a build made for it where the project holds one, imported
// from the bundle where it does not (a placeholder of its size where that fails, as a build does).
AEB.updSources = function (ctx, L) {
  var idx = ctx.upd.idx, f, line, it;
  if (L.kind === 'precomp' && L.comp && !ctx.comps[L.comp]) {
    it = AEB.has(idx.byLine, 'aeb:' + L.comp) ? idx.byLine['aeb:' + L.comp] : null;
    if (it && AEB.isComp(it)) {
      ctx.comps[L.comp] = it;
    }
  }
  if ((L.kind !== 'footage' && L.kind !== 'solid' && L.kind !== 'adjustment') || !L.footage || ctx.footageItems[L.footage]) {
    return;
  }
  f = ctx.footageById[L.footage];
  if (!f) {
    return;
  }
  line = AEB.tokenOf(f.id, f.comment);
  it = AEB.has(idx.byLine, line) ? idx.byLine[line] : null;
  if (it && !AEB.isComp(it)) {
    ctx.footageItems[f.id] = it;
    return;
  }
  if (!f.source || f.source.kind === 'solid') {
    return;
  }
  ctx.footageWhy = '';
  it = f.source.kind === 'file' ? AEB.importFootageItem(ctx, f) : null;
  if (!it && f.source.kind === 'file') {
    ctx.footageMissing[f.id] = ctx.footageWhy;
    AEB.warn(ctx, 'evidence', 'ASSET_MISSING', null, 'footage ' + f.name + ': ' + ctx.footageWhy + '; a placeholder of the same size stands in');
  }
  if (!it) {
    it = AEB.placeholderItem(ctx, f);
  }
  AEB.setupFootageItem(ctx, it, f);
  ctx.footageItems[f.id] = it;
};

AEB.opAddLayer = function (ctx, op) {
  var u = ctx.upd, comp = AEB.updComp(u.idx, op.comp), L = op.value, a, k, token, rec, layer, after, t0 = AEB.now();
  if (!comp) {
    throw AEB.error('UPDATE_TARGET_MISSING', 'comp ' + op.comp.token + ' is not in the project');
  }
  for (k in op.defs) {
    if (AEB.has(op.defs, k)) {
      ctx.defs[k] = op.defs[k];
    }
  }
  a = AEB.updAddComp(ctx, comp, op.comp);
  a.cIR.layers.push(L);
  for (k in op.refs) {
    if (AEB.has(op.refs, k)) {
      a.refs[k] = op.refs[k];
    }
  }
  AEB.updSources(ctx, L);
  token = AEB.tokenOf(L.id, L.ae ? L.ae.comment : '');
  rec = { layerId: 0, ms: 0 };
  ctx.run.layers[token] = rec;
  ctx.run.summary.layers++;
  ctx.currentLayer = null;
  layer = AEB.buildLayer(ctx, comp, a.cIR, L, token, rec);
  if (!layer) {
    throw AEB.error('UPDATE_UNSUPPORTED', 'layer kind ' + L.kind + ' is not built by this runtime');
  }
  ctx.layerMap[a.cIR.id][L.id] = layer;
  u.added[token] = layer;
  // a new layer comes in on top: directly below what `after` names (11.3), or on top where it names none
  after = AEB.updRefLayer(ctx, op.after);
  if (after) {
    layer.moveAfter(after);
  }
  ctx.run.summary.built++;
  if (L.kind === 'text') {
    ctx.run.summary.textLayers++;
  }
  rec.ms = AEB.now() - t0;
};

// 45-layer's last pass for the new layers of each comp: parents, track mattes, Set Matte sources and locks, the layers they name found by
// the Layer.id export A read or among the layers this run added.
AEB.updLinkAdded = function (ctx) {
  var u = ctx.upd, i, a, map, k, e;
  u.linked = true;
  for (i = 0; i < u.addComps.length; i++) {
    a = u.addComps[i];
    map = ctx.layerMap[a.cIR.id];
    for (k in a.refs) {
      if (AEB.has(a.refs, k) && !map[k]) {
        e = u.idx.layers[String(a.refs[k])];
        if (e) {
          map[k] = e.layer;
        }
      }
    }
    ctx.step = 'update links in ' + a.cIR.name;
    AEB.applyParents(ctx, a.comp, a.cIR);
    AEB.applyMattes(ctx, a.comp, a.cIR);
    AEB.applySetMattes(ctx, a.comp, a.cIR);
    AEB.applyLocks(ctx, a.comp, a.cIR);
  }
};

// ---- the end: run.json through the channel, inside the update's group on success and in a group of its own otherwise

AEB.updateRecord = function (u) {
  var r = { base: u.base, ops: u.ops, done: u.done, status: u.status, refusals: u.refusals };
  if (u.before) {
    r.before = u.before;
  }
  if (u.undone) {
    r.undone = u.undone;
  }
  if (u.failed) {
    r.failed = u.failed;
  }
  return r;
};

AEB.finalizeUpdate = function (ctx) {
  var u = AEB.updateState(ctx), plan, json = null, dir = null, res = null, own, i, f, file, hasLib;
  ctx.step = 'update finalize';
  if (u.groupOpen && u.status !== 'done') {
    // an error left the run with the group open: taken back as a failed op is
    AEB.updateFailed(ctx, AEB.error('UPDATE_FAILED', ctx.fatal ? ctx.fatal.error : 'the run stopped inside the update'));
  }
  if (u.status === 'checking' || u.status === 'running') {
    u.status = u.sentinelMade ? 'failed' : 'refused';
  }
  if (u.status !== 'done' && !u.working && !u.noChannel) {
    // stopped before the project was read: the channel goes only into a saved project with nothing unsaved
    file = AEB.projectFileOf(app.project);
    if (file && AEB.projectDirty(app.project) === false) {
      u.working = file;
    } else {
      u.noChannel = true;
    }
  }
  if (u.refusals > AEB.UPDATE_REFUSALS_LISTED) {
    ctx.evidenceNotes.push((u.refusals - AEB.UPDATE_REFUSALS_LISTED) + ' more refusals are not listed');
  }
  if (u.status !== 'done' && !ctx.fatal) {
    ctx.fatal = { step: String(ctx.step), error: u.first || (u.failed ? u.failed.error : 'the update did not run'), line: 0 };
  }
  ctx.run.update = AEB.updateRecord(u);
  AEB.fontSyncRestore(ctx);
  ctx.run.fontsProject = AEB.projectFonts(ctx);
  ctx.run.summary.ms = AEB.now() - ctx.t0;
  if (ctx.fatal) {
    ctx.run.fatal = ctx.fatal;
  }
  if (u.working) {
    ctx.run.projectPath = String(u.working.fsName);
  }
  plan = AEB.channelPlan(ctx);
  if (u.noChannel) {
    plan.folders = false;
  }
  ctx.run.channel = plan.folders ? 'folders' : (plan.file ? 'file' : 'none');
  if (typeof AEB.stringify === 'function') {
    ctx.step = 'stringify';
    try {
      json = AEB.stringify(ctx.run);
    } catch (e) {
      ctx.evidenceNotes.push('run.json could not be serialized: ' + AEB.errText(e));
    }
  }
  hasLib = !!(AEB.evidence && typeof AEB.evidence.saveChannel === 'function');
  if (json !== null && plan.file && ctx.evidenceDir && hasLib) {
    f = new File(ctx.evidenceDir.absoluteURI + '/run.json');
    if (AEB.evidence.writeText(f, json)) {
      ctx.evidenceSaved = true;
      ctx.evidenceNotes.push('run.json written to ' + f.fsName);
    }
  }
  ctx.step = 'save';
  dir = plan.folders ? AEB.channelDir(ctx) : null;
  if (json !== null && plan.folders && dir && hasLib && u.working) {
    own = !u.groupOpen;
    if (own) {
      app.beginUndoGroup('aebridge update report ' + ctx.run.buildId);
    }
    try {
      res = AEB.evidence.saveChannel({
        name: 'run',
        text: json,
        dir: dir,
        maxChars: ctx.limits.folderChunkChars,
        maxBytes: ctx.limits.evidenceMaxBytes,
        workingFile: u.working,
        fallbackFile: u.working
      });
    } finally {
      if (own) {
        app.endUndoGroup();
      }
    }
    ctx.evidenceSaved = ctx.evidenceSaved || res.files.length > 0;
    for (i = 0; i < res.files.length; i++) {
      ctx.evidenceNotes.push('evidence saved: ' + res.files[i]);
    }
    for (i = 0; i < res.errors.length; i++) {
      ctx.evidenceNotes.push('EVIDENCE_CHANNEL: ' + res.errors[i]);
    }
    if (res.saved) {
      ctx.evidenceNotes.push('project saved: ' + res.saved);
    }
  } else if (u.noChannel) {
    ctx.evidenceNotes.push('no run-NN.aep was saved: the open project holds unsaved changes, was never saved, or still holds part of the update, and a save would keep that');
  }
  if (u.groupOpen) {
    try {
      app.endUndoGroup();
    } catch (e2) {
      AEB.log(ctx, 'endUndoGroup threw: ' + AEB.errText(e2));
    }
    u.groupOpen = false;
  }
  if (ctx.suppressed) {
    try {
      app.endSuppressDialogs(false);
    } catch (e3) {
      // nothing to restore
    }
  }
  AEB.logReport(ctx, json);
};
