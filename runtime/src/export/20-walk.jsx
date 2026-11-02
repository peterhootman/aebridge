// 20-walk (exporter): which comps, their settings and markers, and every layer's identity and flags.
//
// Roots (P3-8): every comp whose 'aeb' comp marker carries the config's buildId, wherever the viewer is, so a precomp left open
// exports the whole build; the active comp only when none does; every comp with an 'aeb' marker when the config names no build and
// no comp is active. A queue reaches every comp a precomp layer references, once each, and ExportDoc.roots says where it started and rootsBy how
// it found them: after a walk by marker a built comp it did not reach is gone from the project, and after the active comp stood in that says
// nothing about its layers. Two passes (P3-23): the first collects every comp and layer and who keeps each token, since
// AE copies a comment with a layer or a comp and leaves the original its id, so a copy always holds the higher one. Within one token
// the lowest id keeps it and every other is minted aeb:ae:<ulid>, written back and exported with copyOf; a precompose gives moved layers
// new ids and no copies, so their tokens stand. Identity (section 11.2): a token is a first comment line matching
// ^aeb:(fig|cl|ae|svg|lt):; a layer or comp without one gets aeb:ae:<ulid> written as its new first comment line, so the next export and
// the update build see the same token. Parent and matte references are written as tokens, so every layer of a comp is tokenized
// before any layer is read. Times are seconds (AE-native).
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

// The comps whose 'aeb' marker holds the config's buildId, or any 'aeb' marker when the config names none.
AEB.X.markedComps = function (cfg) {
  var out = [], i, item, params;
  for (i = 1; i <= app.project.numItems; i++) {
    item = app.project.item(i);
    if (!AEB.X.isComp(item)) {
      continue;
    }
    params = AEB.X.aebMarker(item);
    if (params && (!cfg.buildId || params.buildId === cfg.buildId)) {
      out.push(item);
    }
  }
  return out;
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
    return [active];
  }
  roots = AEB.X.markedComps(cfg);
  if (!roots.length) {
    throw new Error('NO_COMP: select the comp to export (or open it in the viewer) and run the exporter again');
  }
  return roots;
};

AEB.X.splitComment = function (c) {
  var lines = String(c || '').split(/\r\n|\r|\n/), first = lines[0], rest = lines.slice(1);
  return { first: first, rest: rest.join('\r') };
};

AEB.X.commentOf = function (item) {
  try {
    return String(item.comment || '');
  } catch (e) {
    return '';
  }
};

// A token goes to the lowest id that holds it.
AEB.X.claim = function (claims, comment, id) {
  var first = AEB.X.splitComment(comment).first;
  if (AEB.X.TOKEN_RE.test(first) && (!AEB.X.has(claims, first) || id < claims[first])) {
    claims[first] = id;
  }
};

// The first pass: every comp the roots reach, each once, and who keeps each token. Comps and layers claim apart, as a comp's token is no layer's.
AEB.X.survey = function (ctx, roots) {
  var queue = roots.slice(0), seen = {}, comps = [], claims = { comps: {}, layers: {} }, comp, i, layer, src;
  while (queue.length) {
    comp = queue.shift();
    if (AEB.X.has(seen, String(comp.id))) {
      continue;
    }
    seen[String(comp.id)] = true;
    comps.push(comp);
    AEB.X.claim(claims.comps, AEB.X.commentOf(comp), comp.id);
    for (i = 1; i <= comp.numLayers; i++) {
      layer = comp.layer(i);
      AEB.X.claim(claims.layers, AEB.X.commentOf(layer), AEB.X.layerId(layer));
      try {
        src = layer.source;
        if (src && AEB.X.isComp(src)) {
          queue.push(src);
        }
      } catch (e) {
        // not an AV layer
      }
    }
  }
  return { comps: comps, claims: claims };
};

// A comment with a new token on top, the rest kept. A locked layer refuses a comment and nothing else stops it (p44).
AEB.X.mint = function (ctx, item, rest, what) {
  var token = 'aeb:ae:' + AEB.X.ulid(), wasLocked = false;
  try {
    wasLocked = what === 'layer' && item.locked === true;
    if (wasLocked) {
      item.locked = false;
    }
    item.comment = rest.length ? token + '\r' + rest : token;
    if (wasLocked) {
      item.locked = true;
    }
    ctx.minted++;
  } catch (e) {
    ctx.notes.push('could not write a token into ' + item.name + ': ' + AEB.X.errText(e));
  }
  return token;
};

// The token of one layer or comp: its own, or a new one where it has none or another holds its by the lower id.
AEB.X.tokenize = function (ctx, item, claims, id, what) {
  var c = AEB.X.commentOf(item), parts = AEB.X.splitComment(c), held = AEB.X.TOKEN_RE.test(parts.first), rec;
  if (held && claims[parts.first] === id) {
    return { token: parts.first, comment: parts.rest };
  }
  rec = { token: AEB.X.mint(ctx, item, held ? parts.rest : c, what), comment: held ? parts.rest : c };
  if (held) {
    rec.copyOf = parts.first;
  }
  return rec;
};

// Comps go first, since a layer's source names its comp by this id.
AEB.X.compIdentities = function (ctx, comps, claims) {
  var i, rec, id = {};
  for (i = 0; i < comps.length; i++) {
    rec = AEB.X.tokenize(ctx, comps[i], claims, comps[i].id, 'comp');
    id[String(comps[i].id)] = { id: rec.token.substring(4), comment: rec.comment, copyOf: rec.copyOf ? rec.copyOf.substring(4) : null };
  }
  ctx.compIds = id;
};

AEB.X.compId = function (ctx, comp) {
  return ctx.compIds[String(comp.id)].id;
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
  try { f.blend = AEB.X.enumName('BlendingMode', layer.blendingMode); } catch (e7) { f.blend = 'NORMAL'; }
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
  return f;
};

AEB.X.settings = function (comp) {
  var s = { width: comp.width, height: comp.height, fps: comp.frameRate, duration: comp.duration, bgColor: [0, 0, 0], workArea: [0, comp.duration], hideShyLayers: false };
  try { s.bgColor = AEB.X.copy(comp.bgColor); } catch (e1) { s.bgColor = [0, 0, 0]; }
  try { s.workArea = [comp.workAreaStart, comp.workAreaStart + comp.workAreaDuration]; } catch (e2) { s.workArea = [0, comp.duration]; }
  try { s.hideShyLayers = comp.hideShyLayers === true; } catch (e3) { s.hideShyLayers = false; }
  return s;
};

// One comp's record, with no layers yet.
AEB.X.compRecord = function (ctx, comp) {
  var ident = ctx.compIds[String(comp.id)], rec = { id: ident.id, name: String(comp.name), comment: ident.comment, label: 0, settings: AEB.X.settings(comp), markers: AEB.X.readMarkers(comp.markerProperty), layers: [] };
  try {
    rec.label = comp.label;
  } catch (e) {
    rec.label = 0;
  }
  if (ident.copyOf) {
    rec.copyOf = ident.copyOf;
  }
  return rec;
};

// The second pass: every comp the survey found. Returns ExportDoc.comps.
AEB.X.walkComps = function (ctx, comps, claims) {
  var out = [], c, comp, i, layer, tokens, ids, rec, exp, t0, t1, ms, timing = ctx.timing;
  for (c = 0; c < comps.length; c++) {
    comp = comps[c];
    rec = AEB.X.compRecord(ctx, comp);
    tokens = [];
    ids = [];
    for (i = 1; i <= comp.numLayers; i++) {
      layer = comp.layer(i);
      ids[i] = AEB.X.tokenize(ctx, layer, claims, AEB.X.layerId(layer), 'layer');
      tokens[i] = ids[i].token;
    }
    ctx.currentTokens = tokens;
    for (i = 1; i <= comp.numLayers; i++) {
      t0 = AEB.X.clock();
      layer = comp.layer(i);
      ctx.step = 'layer ' + comp.name + ' / ' + layer.name;
      AEB.X.progress(ctx, 'Reading layer ' + i + ' of ' + comp.numLayers + ' in ' + comp.name);
      exp = {
        identity: { token: ids[i].token, layerId: AEB.X.layerId(layer), name: String(layer.name), comment: ids[i].comment },
        flags: AEB.X.flags(ctx, layer, tokens),
        props: AEB.X.readProps(ctx, layer),
        source: AEB.X.layerSource(ctx, layer)
      };
      if (ids[i].copyOf) {
        exp.identity.copyOf = ids[i].copyOf;
      }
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
