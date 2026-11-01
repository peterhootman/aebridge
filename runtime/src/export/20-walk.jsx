// 20-walk (exporter): which comps, their settings and markers, and every layer's identity and flags.
//
// Roots: the active comp; when none is active, every comp whose 'aeb' comp marker carries the config's
// buildId (or any 'aeb' marker when the config names none). From the roots a queue visits every comp a
// precomp layer references, once each. Identity (section 11.2): a layer's token is its first comment line
// when it matches ^aeb:(fig|cl|ae|svg|lt):; a layer without one gets aeb:ae:<ulid> written as its new first comment
// line, so the next export and the update build see the same token. Parent and matte references are written
// as tokens, so every layer of a comp is tokenized before any layer is read. Times are seconds (AE-native).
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

AEB.X.roots = function (ctx, cfg) {
  var roots = [], active = null, i, item, params;
  try {
    active = app.project.activeItem;
  } catch (e) {
    active = null;
  }
  if (active && AEB.X.isComp(active)) {
    return [active];
  }
  for (i = 1; i <= app.project.numItems; i++) {
    item = app.project.item(i);
    if (!AEB.X.isComp(item)) {
      continue;
    }
    params = AEB.X.aebMarker(item);
    if (params && (!cfg.buildId || params.buildId === cfg.buildId)) {
      roots.push(item);
    }
  }
  if (!roots.length) {
    throw new Error('NO_COMP: select the comp to export (or open it in the viewer) and run the exporter again');
  }
  return roots;
};

AEB.X.splitComment = function (c) {
  var lines = String(c || '').split(/\r\n|\r|\n/), first = lines[0], rest = lines.slice(1);
  return { first: first, rest: rest.join('\r') };
};

// The token of one layer, writing aeb:ae:<ulid> into its comment when it has none.
AEB.X.tokenize = function (ctx, layer) {
  var c = '', parts, token, wasLocked = false;
  try {
    c = String(layer.comment || '');
  } catch (e) {
    c = '';
  }
  parts = AEB.X.splitComment(c);
  if (AEB.X.TOKEN_RE.test(parts.first)) {
    return { token: parts.first, comment: parts.rest };
  }
  token = 'aeb:ae:' + AEB.X.ulid();
  try {
    wasLocked = layer.locked === true;
    if (wasLocked) {
      layer.locked = false;
    }
    layer.comment = c.length ? token + '\r' + c : token;
    if (wasLocked) {
      layer.locked = true;
    }
    ctx.minted++;
  } catch (e2) {
    ctx.notes.push('could not write a token into ' + layer.name + ': ' + AEB.X.errText(e2));
  }
  return { token: token, comment: c };
};

AEB.X.compId = function (comp) {
  var parts = AEB.X.splitComment(comp.comment);
  if (AEB.X.TOKEN_RE.test(parts.first)) {
    return parts.first.substring(4);
  }
  return 'ae:' + comp.id;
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

AEB.X.layerSource = function (layer) {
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
        src.comp = AEB.X.compId(s);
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
    m = layer.trackMatteType;
    if (m !== undefined && AEB.X.enumName('TrackMatteType', m) !== 'NO_TRACK_MATTE') {
      src = null;
      if (ctx.caps.trackMatteLayer && layer['trackMatteLayer']) {
        src = layer['trackMatteLayer'];
      } else if (layer.index > 1) {
        src = layer.containingComp.layer(layer.index - 1);
      }
      f.matte = { source: src ? (tokens[src.index] || null) : null, type: AEB.X.enumName('TrackMatteType', m) };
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

// Walks the roots and the precomps they reference. Returns ExportDoc.comps.
AEB.X.walkComps = function (ctx, roots) {
  var queue = roots.slice(0), seen = {}, out = [], comp, i, layer, tokens, ids, rec, exp, src, t0, t1, ms, timing = ctx.timing;
  while (queue.length) {
    comp = queue.shift();
    if (AEB.X.has(seen, String(comp.id))) {
      continue;
    }
    seen[String(comp.id)] = true;
    rec = { id: AEB.X.compId(comp), name: String(comp.name), settings: AEB.X.settings(comp), markers: AEB.X.readMarkers(comp.markerProperty), layers: [] };
    tokens = [];
    ids = [];
    for (i = 1; i <= comp.numLayers; i++) {
      ids[i] = AEB.X.tokenize(ctx, comp.layer(i));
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
        source: AEB.X.layerSource(layer)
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
      try {
        src = layer.source;
        if (src && AEB.X.isComp(src) && !AEB.X.has(seen, String(src.id))) {
          queue.push(src);
        }
      } catch (e) {
        // not an AV layer
      }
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
