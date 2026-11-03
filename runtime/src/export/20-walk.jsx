// 20-walk (exporter): which comps, their settings and markers, and every layer's identity and flags.
//
// Roots (P3-8, P3-31, P3-35): every comp whose 'aeb' comp marker carries the config's buildId, wherever the viewer is, so a precomp left open exports the
// whole build, and a comp with no 'aeb' marker whose comment holds one of the config's root tokens, so a cleared marker does not read as a deleted comp. A
// marker names its build, so one naming another is no root whatever the comment says; the tokens are the same across builds of one document. The active
// comp stands in only when no comp is a root, with a note that names the build the project does hold, and its marker's id goes out, which Node refuses
// (BUILD_ID_MISMATCH); with no active comp the export stops with NO_COMP, in the same words; every comp with an 'aeb' marker when the config names no build
// and no comp is active. A queue reaches every comp a precomp layer references, once each, and ExportDoc.roots says where it started and rootsBy how it
// found them: after a walk across the project a built comp it did not reach is gone or not walked, which ExportDoc.projectComps tells apart, and after the
// active comp stood in that says nothing about its layers.
// Identity (P3-28): the exporter decides nothing and writes nothing to a layer or a comp. A token is the first text in a comment that holds to the id
// grammar, wherever a human's note left it (11.2), and what stands around it is the note. Every holder of a token goes out with its Layer.id, every comp
// with its CompItem.id, and a layer or comp with no token as it stands, with token or id ''. Node decides who is who (src/roundtrip/identity.ts). So a
// reference (parent, matte, a LayerIndex param) names a token only where that token names one layer of the comp, and otherwise reads layer:<Layer.id>, and
// a comp reference reads comp:<CompItem.id> on the same terms. Times are seconds (AE-native).
// Layer markers are the 'ADBE Marker' leaf of the props tree (type Custom, the marker list as its value, times
// in seconds), the form src/build/expected.ts writes. Beyond the ExportLayer contract each layer carries
// `source` (kind, and the comp id for precomps), which readExport needs to tell layer kinds apart.
// Each layer is serialized as soon as it is read and only its text is kept, so the document never exists as objects all at once:
// keeping an object costs about a thousand times what dropping one does (p26, p31).
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

// instanceof CompItem first; typeName is localized, so the English name is only a fallback.
AEB.X.isComp = function (item) {
  if (!item) {
    return false;
  }
  try {
    if (typeof CompItem !== 'undefined' && item instanceof CompItem) {
      return true;
    }
  } catch (e) {
    // fall through
  }
  try {
    return item.typeName === 'Composition';
  } catch (e2) {
    return false;
  }
};

AEB.X.readMarkers = function (prop) {
  var out = [], k, mv, rec, params, key;
  if (!prop) {
    return out;
  }
  for (k = 1; k <= prop.numKeys; k++) {
    mv = prop.keyValue(k);
    rec = { t: prop.keyTime(k), comment: String(mv.comment) };
    try {
      if (mv.duration) {
        rec.duration = mv.duration;
      }
    } catch (e) {
      // no duration
    }
    try {
      if (mv.label) {
        rec.label = mv.label;
      }
    } catch (e2) {
      // pre-16 markers have no label
    }
    try {
      params = mv.getParameters();
      if (params) {
        for (key in params) {
          if (AEB.X.has(params, key)) {
            if (!rec.params) {
              rec.params = {};
            }
            rec.params[key] = String(params[key]);
          }
        }
      }
    } catch (e3) {
      // no parameters
    }
    try {
      if (mv.protectedRegion === true) {
        rec['protected'] = true;
      }
    } catch (e4) {
      // pre-16.1
    }
    AEB.X.differing(mv, AEB.X.ATTRS.marker, rec);
    out.push(rec);
  }
  return out;
};

// The 'aeb' comp marker's parameters, or null.
AEB.X.aebMarker = function (comp) {
  var list, i;
  try {
    list = AEB.X.readMarkers(comp.markerProperty);
  } catch (e) {
    return null;
  }
  for (i = 0; i < list.length; i++) {
    if (list[i].comment === 'aeb') {
      return list[i].params || {};
    }
  }
  return null;
};

// A comp of this build: its marker holds the config's id, or any id when the config names none, or it has no marker and its comment holds a root token of
// the config (P3-35): a marker says which build a comp is, and a comment says it only where no marker does.
AEB.X.isBuilt = function (item, cfg) {
  var params = AEB.X.aebMarker(item), tokens = cfg.rootTokens || [], held, i;
  if (params) {
    return !cfg.buildId || params.buildId === cfg.buildId;
  }
  held = AEB.X.splitComment(AEB.X.commentOf(item)).token;
  for (i = 0; i < tokens.length; i++) {
    if (tokens[i] === held) {
      return true;
    }
  }
  return false;
};

AEB.X.markedComps = function (cfg) {
  var out = [], i, item;
  for (i = 1; i <= app.project.numItems; i++) {
    item = app.project.item(i);
    if (AEB.X.isComp(item) && AEB.X.isBuilt(item, cfg)) {
      out.push(item);
    }
  }
  return out;
};

// The build ids the project's comps hold, for the sentence that says this is another build's project.
AEB.X.heldBuilds = function () {
  var seen = {}, out = [], i, item, params;
  for (i = 1; i <= app.project.numItems; i++) {
    item = app.project.item(i);
    params = AEB.X.isComp(item) ? AEB.X.aebMarker(item) : null;
    if (params && params.buildId && !AEB.X.has(seen, params.buildId)) {
      seen[params.buildId] = true;
      out.push(params.buildId);
    }
  }
  return out;
};

// Every comp in the project, walked or not: what tells a comp the walk did not reach from one that is gone (P3-34).
AEB.X.projectComps = function () {
  var out = [], i, item;
  for (i = 1; i <= app.project.numItems; i++) {
    item = app.project.item(i);
    if (AEB.X.isComp(item)) {
      out.push({ itemId: item.id, name: String(item.name) });
    }
  }
  return out;
};

// What the project holds, in a sentence, for an exporter that found no comp of its own build.
AEB.X.holdsText = function () {
  var held = AEB.X.heldBuilds();
  return 'this project holds ' + (held.length ? 'build ' + held.join(', ') : 'no build');
};

AEB.X.roots = function (ctx, cfg) {
  var roots = cfg.buildId ? AEB.X.markedComps(cfg) : [], active = null;
  ctx.rootsBy = 'marker';
  if (roots.length) {
    return roots;
  }
  try {
    active = app.project.activeItem;
  } catch (e) {
    active = null;
  }
  if (active && AEB.X.isComp(active)) {
    ctx.rootsBy = 'active';
    if (cfg.buildId) {
      ctx.notes.push('no comp holds build ' + cfg.buildId + ', so the active comp ' + active.name + ' stands in, and ' + AEB.X.holdsText() + ': open the project of build ' + cfg.buildId + ' for an export aeb ae ingest can read');
    }
    return [active];
  }
  roots = AEB.X.markedComps(cfg);
  if (!roots.length) {
    throw new Error(cfg.buildId ? 'NO_COMP: no comp holds build ' + cfg.buildId + ' and ' + AEB.X.holdsText() + ': open the project of build ' + cfg.buildId + ' and run its exporter again' : 'NO_COMP: select the comp to export (or open it in the viewer) and run the exporter again');
  }
  return roots;
};

// The token of a comment, or '', and the human's lines around it: what stood beside the token on its line stays as a line of the note.
AEB.X.splitComment = function (c) {
  var lines = String(c || '').split(/\r\n|\r|\n/), token = '', i, m, rest;
  for (i = 0; i < lines.length && !token; i++) {
    m = AEB.X.TOKEN_RE.exec(lines[i]);
    if (m) {
      token = m[2];
      rest = (lines[i].substring(0, m.index) + m[1] + lines[i].substring(m.index + m[0].length)).replace(/^\s+|\s+$/g, '');
      if (rest) {
        lines[i] = rest;
      } else {
        lines.splice(i, 1);
      }
    }
  }
  return { token: token, comment: lines.join('\r') };
};

AEB.X.commentOf = function (item) {
  try {
    return String(item.comment || '');
  } catch (e) {
    return '';
  }
};

// Every comp the roots reach, each once.
AEB.X.reach = function (roots) {
  var queue = roots.slice(0), seen = {}, comps = [], comp, i, src;
  while (queue.length) {
    comp = queue.shift();
    if (AEB.X.has(seen, String(comp.id))) {
      continue;
    }
    seen[String(comp.id)] = true;
    comps.push(comp);
    for (i = 1; i <= comp.numLayers; i++) {
      try {
        src = comp.layer(i).source;
        if (src && AEB.X.isComp(src)) {
          queue.push(src);
        }
      } catch (e) {
        // not an AV layer
      }
    }
  }
  return comps;
};

// Comps go first, since a layer's source names its comp.
AEB.X.compIdentities = function (ctx, comps) {
  var held = {}, out = {}, i, rec, key;
  for (i = 0; i < comps.length; i++) {
    rec = AEB.X.splitComment(AEB.X.commentOf(comps[i]));
    key = rec.token.substring(4);
    held[key] = AEB.X.has(held, key) ? held[key] + 1 : 1;
    out[String(comps[i].id)] = { id: key, comment: rec.comment };
  }
  for (i = 0; i < comps.length; i++) {
    rec = out[String(comps[i].id)];
    rec.ref = rec.id && held[rec.id] === 1 ? rec.id : 'comp:' + comps[i].id;
  }
  ctx.compIds = out;
};

AEB.X.compId = function (ctx, comp) {
  var rec = ctx.compIds[String(comp.id)];
  return rec ? rec.ref : 'comp:' + comp.id;
};

// A solid source: instanceof SolidSource where the class is reachable, else a source with a color (only solids
// have one), so file and placeholder sources are not asked for a member they lack.
AEB.X.isSolid = function (ms) {
  var cls = AEB.X.global('SolidSource');
  if (cls) {
    try {
      return ms instanceof cls;
    } catch (e) {
      // fall through to the member test
    }
  }
  try {
    return typeof ms.color !== 'undefined';
  } catch (e2) {
    return false;
  }
};

AEB.X.layerSource = function (ctx, layer) {
  var src = { kind: 'other' }, s = null;
  try {
    if (layer.matchName === 'ADBE Vector Layer') {
      src.kind = 'shape';
    } else if (layer.matchName === 'ADBE Text Layer') {
      src.kind = 'text';
    } else if (layer.matchName === 'ADBE Camera Layer') {
      src.kind = 'camera';
    } else if (layer.matchName === 'ADBE Light Layer') {
      src.kind = 'light';
    } else {
      if (layer.nullLayer === true) {
        src.kind = 'null';
        return src;
      }
      s = layer.source;
      if (s && AEB.X.isComp(s)) {
        src.kind = 'precomp';
        src.comp = AEB.X.compId(ctx, s);
      } else if (s && s.mainSource && AEB.X.isSolid(s.mainSource)) {
        src.kind = layer.adjustmentLayer === true ? 'adjustment' : 'solid';
        src.color = AEB.X.copy(s.mainSource.color);
        src.width = s.width;
        src.height = s.height;
      } else if (s) {
        src.kind = 'footage';
        src.name = String(s.name);
        src.width = s.width;
        src.height = s.height;
      }
    }
  } catch (e) {
    src.error = AEB.X.errText(e);
  }
  return src;
};

AEB.X.flags = function (ctx, layer, tokens) {
  var f = {
    enabled: true, shy: false, guide: false, locked: false, solo: false, label: 0, blend: 'NORMAL', parent: null,
    matte: null, inPoint: 0, outPoint: 0, startTime: 0, stretch: 100, collapse: false, motionBlur: false,
    dimensionsSeparated: false
  }, m, src;
  try { f.enabled = layer.enabled === true; } catch (e1) { f.enabled = true; }
  try { f.shy = layer.shy === true; } catch (e2) { f.shy = false; }
  try { f.guide = layer.guideLayer === true; } catch (e3) { f.guide = false; }
  try { f.locked = layer.locked === true; } catch (e4) { f.locked = false; }
  try { f.solo = layer.solo === true; } catch (e5) { f.solo = false; }
  try { f.label = layer.label; } catch (e6) { f.label = 0; }
  try { f.blend = AEB.X.enumName('BlendingMode', layer.blendingMode) || 'NORMAL'; } catch (e7) { f.blend = 'NORMAL'; }
  try { f.parent = layer.parent ? (tokens[layer.parent.index] || null) : null; } catch (e8) { f.parent = null; }
  try { f.inPoint = layer.inPoint; f.outPoint = layer.outPoint; f.startTime = layer.startTime; } catch (e9) { f.inPoint = 0; }
  try { f.stretch = layer.stretch; } catch (e10) { f.stretch = 100; }
  try { f.collapse = layer.collapseTransformation === true; } catch (e11) { f.collapse = false; }
  try { f.motionBlur = layer.motionBlur === true; } catch (e12) { f.motionBlur = false; }
  try {
    f.dimensionsSeparated = layer.property('ADBE Transform Group').property('ADBE Position').dimensionsSeparated === true;
  } catch (e13) {
    f.dimensionsSeparated = false;
  }
  try {
    // hasTrackMatte and not the type: a matte source moved away leaves its consumer at ALPHA with no source (p41), and the layer above is nothing to it
    if (layer.hasTrackMatte === true) {
      m = layer.trackMatteType;
      src = null;
      if (ctx.caps.trackMatteLayer && layer['trackMatteLayer']) {
        src = layer['trackMatteLayer'];
      } else if (layer.index > 1) {
        src = layer.containingComp.layer(layer.index - 1);
      }
      if (src && tokens[src.index]) {
        f.matte = { source: tokens[src.index], type: AEB.X.enumName('TrackMatteType', m) };
      }
    }
  } catch (e14) {
    f.matte = null;
  }
  return AEB.X.differing(layer, AEB.X.ATTRS.layer, f);
};

AEB.X.settings = function (comp) {
  var s = { width: comp.width, height: comp.height, fps: comp.frameRate, duration: comp.duration, bgColor: [0, 0, 0], workArea: [0, comp.duration], hideShyLayers: false };
  try { s.bgColor = AEB.X.copy(comp.bgColor); } catch (e1) { s.bgColor = [0, 0, 0]; }
  try { s.workArea = [comp.workAreaStart, comp.workAreaStart + comp.workAreaDuration]; } catch (e2) { s.workArea = [0, comp.duration]; }
  try { s.hideShyLayers = comp.hideShyLayers === true; } catch (e3) { s.hideShyLayers = false; }
  return AEB.X.differing(comp, AEB.X.ATTRS.comp, s);
};

// One comp's record, with no layers yet.
AEB.X.compRecord = function (ctx, comp) {
  var ident = ctx.compIds[String(comp.id)], rec = { id: ident.id, itemId: comp.id, name: String(comp.name), comment: ident.comment, label: 0, settings: AEB.X.settings(comp), markers: AEB.X.readMarkers(comp.markerProperty), layers: [] };
  try {
    rec.label = comp.label;
  } catch (e) {
    rec.label = 0;
  }
  return rec;
};

// Every layer's token and note, and what a reference to it reads: its token where that names one layer of the comp, its Layer.id otherwise.
AEB.X.layerIdentities = function (comp) {
  var held = {}, ids = [], refs = [], i, rec;
  for (i = 1; i <= comp.numLayers; i++) {
    rec = AEB.X.splitComment(AEB.X.commentOf(comp.layer(i)));
    ids[i] = rec;
    held[rec.token] = AEB.X.has(held, rec.token) ? held[rec.token] + 1 : 1;
  }
  for (i = 1; i <= comp.numLayers; i++) {
    refs[i] = ids[i].token && held[ids[i].token] === 1 ? ids[i].token : 'layer:' + AEB.X.layerId(comp.layer(i));
  }
  return { ids: ids, refs: refs };
};

// Every comp the walk reached. Returns ExportDoc.comps.
AEB.X.walkComps = function (ctx, comps) {
  var out = [], c, comp, i, layer, who, rec, exp, t0, t1, ms, timing = ctx.timing;
  for (c = 0; c < comps.length; c++) {
    comp = comps[c];
    rec = AEB.X.compRecord(ctx, comp);
    who = AEB.X.layerIdentities(comp);
    ctx.currentTokens = who.refs;
    for (i = 1; i <= comp.numLayers; i++) {
      t0 = AEB.X.clock();
      layer = comp.layer(i);
      ctx.step = 'layer ' + comp.name + ' / ' + layer.name;
      AEB.X.progress(ctx, 'Reading layer ' + i + ' of ' + comp.numLayers + ' in ' + comp.name);
      exp = {
        identity: { token: who.ids[i].token, layerId: AEB.X.layerId(layer), name: String(layer.name), comment: who.ids[i].comment },
        flags: AEB.X.flags(ctx, layer, who.refs),
        props: AEB.X.readProps(ctx, layer),
        source: AEB.X.layerSource(ctx, layer)
      };
      t1 = AEB.X.clock();
      ms = t1 - t0;
      if (!timing.slowLayer || ms > timing.slowLayer.ms) {
        timing.slowLayer = { name: exp.identity.name, ms: ms };
      }
      rec.layers.push(AEB.rawJson(AEB.stringify(exp)));
      exp = null;
      timing.stringifyMs += AEB.X.clock() - t1;
      timing.walkMs += t1 - t0;
      ctx.layerCount++;
    }
    out.push(rec);
  }
  return out;
};

AEB.X.layerId = function (layer) {
  try {
    if (typeof layer.id === 'number') {
      return layer.id;
    }
  } catch (e) {
    // Layer.id arrived in AE 22
  }
  return layer.index;
};
