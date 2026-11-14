// 30-locate: find the bundle folder, guard every path, load the payload chunks.
//
// Self-location uses File($.fileName).parent (an absolute path inside included scripts, measured p01); the
// runtime lives in lib/, so the folder holding the manifest's first chunk is searched among this file's
// folder, the folder of the script ExtendScript reports now, and their parents. Every join uses the URI form
// new File(folder.absoluteURI + '/' + encoded relative path), never fsName concatenation, and the
// containment check compares absoluteURI strings: a relative path from the manifest may not leave the bundle.
// File.openDialog is the fallback when a chunk is missing (section 6.2), except in an unattended run: nobody could
// answer it, so the run stops with the error instead.
//
// Chunks (section 6.3) are `var AEB_DATA_NN = {...};` object literals, at most runtime.chunkBytes each. Each
// is size-checked against AEB_MANIFEST before eval, evaluated with $.hiresTimer around it (the times go to
// run.json.chunks), and merged: chunk 00 carries meta, folders, footage, fonts, assets, presets, defs and
// ops; chunks 01 and up carry comps, appended in chunk order; a continuation { id, layerFrom, layers } is
// spliced into the comp with that id.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.CHUNK_VAR_RE = /\bvar\s+(AEB_DATA_\d{2,})\s*=/;
AEB.CHUNK00_KEYS = ['meta', 'folders', 'footage', 'fonts', 'assets', 'presets', 'defs', 'ops'];

AEB.currentFileName = function () {
  try {
    return String($.fileName);
  } catch (e) {
    return '';
  }
};

// A relative path is safe when it is non-empty, not absolute, not home-relative, carries no drive or scheme
// colon and has no '..' segment.
AEB.safeRel = function (rel) {
  var parts, i, c;
  rel = String(rel);
  if (!rel.length) {
    return false;
  }
  c = rel.charAt(0);
  if (c === '/' || c === '\\' || c === '~' || rel.indexOf(':') >= 0) {
    return false;
  }
  parts = rel.split(/[\/\\]/);
  for (i = 0; i < parts.length; i++) {
    if (parts[i] === '..') {
      return false;
    }
  }
  return true;
};

AEB.encodeRel = function (rel) {
  var parts = String(rel).split(/[\/\\]/), out = [], i;
  for (i = 0; i < parts.length; i++) {
    out.push(encodeURIComponent(parts[i]));
  }
  return out.join('/');
};

// The File for a bundle-relative path, or a throw when the path is unsafe or resolves outside the folder.
AEB.childFile = function (folder, rel) {
  var f, base;
  if (!AEB.safeRel(rel)) {
    throw AEB.error('PATH_UNSAFE', 'manifest path ' + rel + ' is absolute or climbs out of the bundle');
  }
  base = String(folder.absoluteURI) + '/';
  f = new File(base + AEB.encodeRel(rel));
  if (String(f.absoluteURI).substring(0, base.length) !== base) {
    throw AEB.error('PATH_UNSAFE', 'manifest path ' + rel + ' resolves outside ' + folder.fsName);
  }
  return f;
};

AEB.childFolder = function (folder, rel) {
  var base = String(folder.absoluteURI) + '/', f;
  if (!AEB.safeRel(rel)) {
    throw AEB.error('PATH_UNSAFE', 'folder ' + rel + ' is absolute or climbs out of the bundle');
  }
  f = new Folder(base + AEB.encodeRel(rel));
  if (String(f.absoluteURI).substring(0, base.length) !== base) {
    throw AEB.error('PATH_UNSAFE', 'folder ' + rel + ' resolves outside ' + folder.fsName);
  }
  return f;
};

// The folders the bundle can be: where this file and the running script are, and their parents.
AEB.bundleCandidates = function () {
  var starts = [AEB.runtimeFile, AEB.currentFileName()], cands = [], i, f, d;
  for (i = 0; i < starts.length; i++) {
    if (!starts[i]) {
      continue;
    }
    try {
      f = new File(starts[i]);
      d = f.parent;
      if (d) {
        cands.push(d);
        if (d.parent) {
          cands.push(d.parent);
        }
      }
    } catch (e) {
      // an unusable path; try the next
    }
  }
  return cands;
};

// Whether aeb ae run launched this script: src/ae/launch.ts writes this file into the bundle before it starts
// osascript and removes it afterwards. Read once, before the first window, so a launcher that gives up on a long run
// changes nothing; the runtime only asks whether the file exists, which needs no write preference. Never throws.
AEB.UNATTENDED_SIDECAR = 'EVIDENCE/.unattended';

AEB.isUnattended = function () {
  var cands = AEB.bundleCandidates(), i;
  for (i = 0; i < cands.length; i++) {
    try {
      if (new File(cands[i].absoluteURI + '/' + AEB.UNATTENDED_SIDECAR).exists) {
        return true;
      }
    } catch (e) {
      // keep looking
    }
  }
  return false;
};

AEB.locateBundle = function (ctx) {
  var m = ctx.manifest, probe, cands = AEB.bundleCandidates(), i, picked;
  probe = (m.chunks && m.chunks.length && m.chunks[0].file) ? m.chunks[0].file : (m.name + '.manifest.jsx');
  for (i = 0; i < cands.length; i++) {
    try {
      if (AEB.safeRel(probe) && AEB.childFile(cands[i], probe).exists) {
        return cands[i];
      }
    } catch (e2) {
      // keep looking
    }
  }
  picked = ctx.unattended ? null : File.openDialog('aebridge: locate ' + probe + ' (the build folder)');
  if (picked) {
    AEB.warn(ctx, 'evidence', 'BUNDLE_LOCATED_BY_HAND', null, 'bundle folder chosen by hand: ' + picked.parent.fsName);
    return picked.parent;
  }
  throw AEB.error('BUNDLE_NOT_FOUND', 'cannot find ' + probe + ' next to the runtime');
};

// Loads lib/aeb-stringify.jsx and lib/aeb-evidence.jsx when the entry script did not #include them.
AEB.ensureLib = function (ctx) {
  var need = [], i, f;
  if (typeof AEB.stringify !== 'function') {
    need.push('lib/aeb-stringify.jsx');
  }
  if (!AEB.evidence || typeof AEB.evidence.saveChannel !== 'function') {
    need.push('lib/aeb-evidence.jsx');
  }
  for (i = 0; i < need.length; i++) {
    f = AEB.childFile(ctx.bundle, need[i]);
    if (!f.exists) {
      throw AEB.error('LIB_MISSING', need[i] + ' is missing from the bundle');
    }
    $.evalFile(f);
  }
};

AEB.readText = function (f) {
  var text;
  f.encoding = 'UTF-8';
  if (!f.open('r')) {
    throw AEB.error('CHUNK_UNREADABLE', 'cannot open ' + f.fsName);
  }
  try {
    text = f.read();
  } finally {
    f.close();
  }
  return text;
};

// Direct eval inside a function: the chunk's var lands in this function's scope, so nothing leaks into the
// engine's globals between runs. The variable name was matched by AEB.CHUNK_VAR_RE before the call.
AEB.evalChunk = function (aebChunkText, aebChunkVar) {
  eval(aebChunkText);
  return eval(aebChunkVar);
};

// defs may spill over several chunks (`{ defs: {...} }` chunks before the first comp chunk), so defs are
// merged key by key; the other chunk-00 keys are taken as they come. An update's ops spill over chunks too, in order
// (src/build/chunk.ts chunkOps, P3-12): each chunk's list is kept as it came in data.opLists, so no one array grows with the
// update (CLAUDE.md, the 10,000 member rule).
AEB.mergeChunk = function (ctx, data, chunk) {
  var i, j, k, c, target;
  for (i = 0; i < AEB.CHUNK00_KEYS.length; i++) {
    k = AEB.CHUNK00_KEYS[i];
    if (!AEB.has(chunk, k)) {
      continue;
    }
    if (k === 'ops') {
      if (AEB.isArray(chunk.ops) && chunk.ops.length) {
        data.opLists.push(chunk.ops);
      }
    } else if (k === 'defs') {
      if (!data.defs) {
        data.defs = {};
      }
      for (j in chunk.defs) {
        if (AEB.has(chunk.defs, j)) {
          data.defs[j] = chunk.defs[j];
        }
      }
    } else {
      data[k] = chunk[k];
    }
  }
  if (!chunk.comps) {
    return;
  }
  for (i = 0; i < chunk.comps.length; i++) {
    c = chunk.comps[i];
    if (typeof c.layerFrom === 'number') {
      target = null;
      for (j = 0; j < data.comps.length; j++) {
        if (data.comps[j].id === c.id) {
          target = data.comps[j];
        }
      }
      if (!target) {
        throw AEB.error('CHUNK_ORDER', 'continuation of comp ' + c.id + ' arrived before the comp');
      }
      for (j = 0; j < c.layers.length; j++) {
        target.layers[c.layerFrom + j] = c.layers[j];
      }
    } else {
      data.comps.push(c);
    }
  }
};

AEB.loadChunks = function (ctx) {
  var m = ctx.manifest, data = { comps: [], opLists: [] }, i, c, f, picked, text, match, chunk, ms;
  for (i = 0; i < m.chunks.length; i++) {
    c = m.chunks[i];
    ctx.step = 'chunk ' + c.file;
    f = AEB.childFile(ctx.bundle, c.file);
    if (!f.exists) {
      picked = ctx.unattended ? null : File.openDialog('aebridge: locate ' + c.file);
      if (!picked) {
        throw AEB.error('CHUNK_MISSING', c.file + ' is not in ' + ctx.bundle.fsName);
      }
      AEB.warn(ctx, 'evidence', 'BUNDLE_LOCATED_BY_HAND', null, c.file + ' located by hand: ' + picked.fsName);
      f = picked;
    }
    if (typeof c.bytes === 'number' && f.length !== c.bytes) {
      throw AEB.error('CHUNK_SIZE_MISMATCH', c.file + ' is ' + f.length + ' bytes, the manifest says ' + c.bytes);
    }
    text = AEB.readText(f);
    match = AEB.CHUNK_VAR_RE.exec(text);
    if (!match) {
      throw AEB.error('CHUNK_UNPARSABLE', c.file + ' does not declare var AEB_DATA_NN');
    }
    AEB.hires();
    chunk = AEB.evalChunk(text, match[1]);
    ms = AEB.hires();
    text = null;
    if (!chunk || typeof chunk !== 'object') {
      throw AEB.error('CHUNK_UNPARSABLE', c.file + ' evaluated to no object');
    }
    ctx.run.chunks.push({ file: c.file, ms: Math.round(ms * 1000) / 1000, sha8: c.sha8 || '' });
    AEB.mergeChunk(ctx, data, chunk);
  }
  ctx.data = data;
  ctx.defs = data.defs || {};
  ctx.fontById = {};
  for (i = 0; data.fonts && i < data.fonts.length; i++) {
    ctx.fontById[data.fonts[i].id] = data.fonts[i];
  }
  ctx.footageById = {};
  for (i = 0; data.footage && i < data.footage.length; i++) {
    ctx.footageById[data.footage[i].id] = data.footage[i];
  }
  ctx.assetById = {};
  for (i = 0; data.assets && i < data.assets.length; i++) {
    ctx.assetById[data.assets[i].id] = data.assets[i];
  }
};

// Every asset and preset the manifest names must exist inside the bundle.
AEB.checkAssets = function (ctx) {
  var lists = [ctx.manifest.assets || [], ctx.manifest.presets || []], i, j, a, f;
  for (j = 0; j < lists.length; j++) {
    for (i = 0; i < lists[j].length; i++) {
      a = lists[j][i];
      try {
        f = AEB.childFile(ctx.bundle, a.file);
        if (!f.exists) {
          AEB.warn(ctx, 'evidence', 'ASSET_MISSING', null, 'missing bundle file ' + a.file);
        }
      } catch (e) {
        AEB.warn(ctx, 'evidence', 'ASSET_MISSING', null, AEB.errText(e));
      }
    }
  }
};

// The EVIDENCE folder of the bundle. Creating it may be refused with the write preference off (not
// measured), so the build writes it into the bundle and this only tries.
AEB.evidenceFolder = function (ctx) {
  var d = AEB.childFolder(ctx.bundle, 'EVIDENCE');
  if (!d.exists) {
    try {
      d.create();
    } catch (e) {
      // reported below
    }
  }
  if (!d.exists) {
    AEB.warn(ctx, 'evidence', 'EVIDENCE_CHANNEL', null, 'EVIDENCE/ is missing and could not be created; frames and run-NN.aep cannot be written');
  }
  return d;
};
