// 45-layer: one layer from the BuildDoc, with its flags, timing, transform, masks, effects and markers.
//
// layers[0] is AE layer 1 (top) in the IR; every add* call puts the new layer on top, so 99-main builds a
// comp's layers from the last to the first. Shape and text contents come from 50 and 60, footage, solid and
// adjustment sources from 70-footage (items imported or created once, then added by reference), precomp layers
// from the comps 40-project created up front (a precomp may be added before its own layers exist). A layer kind
// the runtime does not know is skipped with LAYER_SKIPPED and a needs-human marker.
// After every layer of a comp exists: parents (setParentWithJump), track mattes, Set Matte sources (a layer
// index, so it waits until the stack is final), then locks.
// Identity (section 10.5): the first comment line is the token aeb:fig:... / aeb:cl:... / aeb:ae:...,
// taken from the IR comment or made from the layer id; run.json.layers is keyed by it.
// Timing (section 3.1): whether setValuesAtTimes takes layer or composition time on a layer with a non-zero
// startTime is unmeasured (probe P12), so every key and layer marker is written while the layer still has
// startTime 0 and stretch 100, at the layer time that lands on composition frame t once the layer is shifted:
// (t - startTime) x 100 / stretch frames. setTiming then sets stretch, startTime, inPoint and outPoint, in that
// order, after the keys exist; keys move with the layer, which is unambiguous either way.
// Locked layers cannot be changed, so `locked` is applied in a last pass per comp, after parenting and
// mattes. Parenting uses setParentWithJump, which keeps the transform values: IR positions are already in
// the parent's space (section 3.1).
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.LAYER_TRANSFORM = 'ADBE Transform Group';

// A lazy locator (section 6.2): returns a function that walks from the layer to the property every time it
// is called, so no reference outlives a sibling insertion (held references throw "Object is invalid" after
// addProperty adds a sibling, measured p02). Steps are matchNames or 1-based property indexes.
AEB.resolve = function (layer, path) {
  var p = layer, i;
  for (i = 0; i < path.length; i++) {
    p = p.property(path[i]);
    if (!p) {
      throw AEB.error('PROPERTY_MISSING', 'no property ' + path.slice(0, i + 1).join(' > '));
    }
  }
  return p;
};

AEB.locator = function (layer, path) {
  var fixed = path.slice(0);
  return function () {
    return AEB.resolve(layer, fixed);
  };
};

AEB.matchPath = function (path) {
  return path.join('/');
};

AEB.layerIdOf = function (layer) {
  try {
    if (typeof layer.id === 'number') {
      return layer.id;
    }
  } catch (e) {
    // Layer.id arrived in AE 22
  }
  try {
    return layer.index;
  } catch (e2) {
    return 0;
  }
};

AEB.compDuration = function (cIR) {
  return Math.max(Number(cIR.durationFrames) || 1, 1) / (Number(cIR.fps) || 30);
};

// Creates the AE layer for L on top of the comp. Returns null for a layer kind this runtime skips.
AEB.createLayer = function (ctx, comp, cIR, L) {
  var layer = null, dur = AEB.compDuration(cIR);
  if (L.kind === 'shape') {
    layer = comp.layers.addShape();
  } else if (L.kind === 'text') {
    layer = AEB.textCreate(ctx, comp, L);
  } else if (L.kind === 'null') {
    layer = comp.layers.addNull(dur);
  } else if (L.kind === 'solid' || L.kind === 'adjustment') {
    layer = AEB.solidLayer(ctx, comp, cIR, L);
  } else if (L.kind === 'footage') {
    layer = AEB.footageLayer(ctx, comp, cIR, L);
  } else if (L.kind === 'precomp') {
    if (!ctx.comps[L.comp]) {
      throw AEB.error('PRECOMP_MISSING', 'layer ' + L.id + ' references comp ' + L.comp + ', which the payload does not hold');
    }
    layer = comp.layers.add(ctx.comps[L.comp]);
  } else {
    return null;
  }
  layer.name = String(L.name);
  return layer;
};

// Runs after every key and layer marker exists (see the header): stretch first while startTime is still 0, then
// startTime, then the in and out points.
AEB.setTiming = function (ctx, layer, L, fps) {
  var ip = L.inPoint / fps, op = L.outPoint / fps;
  if (typeof L.stretch === 'number' && L.stretch !== 100) {
    layer.stretch = L.stretch;
  }
  if (typeof L.startTime === 'number' && L.startTime !== 0) {
    layer.startTime = L.startTime / fps;
  }
  if (typeof L.inPoint !== 'number' || typeof L.outPoint !== 'number' || !(op > ip)) {
    return;
  }
  if (ip >= layer.outPoint) {
    layer.outPoint = op;
    layer.inPoint = ip;
  } else {
    layer.inPoint = ip;
    layer.outPoint = op;
  }
};

AEB.setFlags = function (ctx, layer, L) {
  var a = L.ae || {}, mode;
  if (typeof a.label === 'number') {
    layer.label = a.label;
  }
  layer.shy = a.shy === true;
  if (a.guide === true) {
    layer.guideLayer = true;
  }
  if (a.solo === true) {
    layer.solo = true;
  }
  if (typeof a.motionBlur === 'boolean') {
    layer.motionBlur = a.motionBlur;
  }
  if (a.collapse === true) {
    try {
      layer.collapseTransformation = true;
    } catch (e) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'collapseTransformation: ' + AEB.errText(e));
    }
  }
  if (L.blend && L.blend !== 'NORMAL') {
    mode = AEB.enumValue('BlendingMode', L.blend);
    if (mode === undefined) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'unknown blending mode ' + L.blend + '; left at NORMAL');
    } else {
      layer.blendingMode = mode;
    }
  }
};

// Layer transform and opacity (section 6.5 for keys). The text routine may override a static anchor (box
// text, section 10.13).
AEB.writeTransform = function (ctx, layer, L, info, anchorOverride) {
  var t = L.transform || {}, base = [AEB.LAYER_TRANSFORM], pos = t.position, separated = !!pos && pos.separated === true;
  if (separated) {
    // before any key of the transform (6.5 step 2): un-separating later would lose eases (measured p04)
    ctx.step = 'transform separate';
    AEB.resolve(layer, base.concat(['ADBE Position'])).dimensionsSeparated = true;
    ctx.step = 'transform';
  }
  AEB.writeAnimated(ctx, AEB.locator(layer, base.concat(['ADBE Anchor Point'])),
    anchorOverride ? { k: anchorOverride } : t.anchor, AEB.propInfo(info, base.concat(['ADBE Anchor Point'])));
  if (separated) {
    AEB.writeAnimated(ctx, AEB.locator(layer, base.concat(['ADBE Position_0'])), pos.x, AEB.propInfo(info, base.concat(['ADBE Position_0'])));
    AEB.writeAnimated(ctx, AEB.locator(layer, base.concat(['ADBE Position_1'])), pos.y, AEB.propInfo(info, base.concat(['ADBE Position_1'])));
  } else {
    AEB.writeAnimated(ctx, AEB.locator(layer, base.concat(['ADBE Position'])), pos, AEB.propInfo(info, base.concat(['ADBE Position'])));
  }
  AEB.writeAnimated(ctx, AEB.locator(layer, base.concat(['ADBE Scale'])), t.scale, AEB.propInfo(info, base.concat(['ADBE Scale'])));
  AEB.writeAnimated(ctx, AEB.locator(layer, base.concat(['ADBE Rotate Z'])), t.rotation, AEB.propInfo(info, base.concat(['ADBE Rotate Z'])));
  AEB.writeAnimated(ctx, AEB.locator(layer, base.concat(['ADBE Opacity'])), L.opacity, AEB.propInfo(info, base.concat(['ADBE Opacity'])));
};

// The per-layer info every property write carries: frame rate, the run.json record, the token and the
// match path of the property (for EASE_ARITY_ADJUSTED and rovingTimes).
// shift and rate map an IR key time (composition frames) to the layer time it is written at while the layer has
// startTime 0 and stretch 100 (see the header).
AEB.layerInfo = function (ctx, comp, cIR, L, token, rec) {
  var shift = typeof L.startTime === 'number' ? L.startTime : 0;
  var rate = (typeof L.stretch === 'number' && L.stretch !== 100 && L.stretch !== 0) ? 100 / L.stretch : 1;
  return { fps: Number(cIR.fps) || 30, rec: rec, token: token, layer: L, comp: comp, cIR: cIR, path: [], shift: shift, rate: rate };
};

AEB.propInfo = function (info, path, extra) {
  var o = { fps: info.fps, rec: info.rec, token: info.token, layer: info.layer, comp: info.comp, cIR: info.cIR, path: path, shift: info.shift, rate: info.rate }, k;
  if (extra) {
    for (k in extra) {
      if (AEB.has(extra, k)) {
        o[k] = extra[k];
      }
    }
  }
  return o;
};

// Builds one layer: create, identity, flags, content by kind, transform, the text placement and then its animators
// (keyed tracking must not disturb the baseline readback, P2-25), masks, effects, markers, timing.
AEB.buildLayer = function (ctx, comp, cIR, L, token, rec) {
  var fps = Number(cIR.fps) || 30, layer, info, anchor = null;
  ctx.step = 'create';
  layer = AEB.createLayer(ctx, comp, cIR, L);
  if (!layer) {
    return null;
  }
  ctx.created.push(layer);
  ctx.currentLayer = layer;
  rec.layerId = AEB.layerIdOf(layer);
  info = AEB.layerInfo(ctx, comp, cIR, L, token, rec);
  ctx.step = 'comment';
  layer.comment = AEB.commentWithToken(token, L.ae ? L.ae.comment : '');
  ctx.step = 'flags';
  AEB.setFlags(ctx, layer, L);
  if (L.kind === 'shape') {
    ctx.step = 'contents';
    AEB.buildContents(ctx, layer, L, info);
  } else if (L.kind === 'text') {
    ctx.step = 'text';
    anchor = AEB.textApply(ctx, comp, cIR, L, layer, info);
  } else if (L.kind === 'precomp' && L.timeRemap) {
    ctx.step = 'timeRemap';
    AEB.writeTimeRemap(ctx, layer, L, info);
  }
  ctx.step = 'transform';
  AEB.writeTransform(ctx, layer, L, info, anchor);
  if (L.kind === 'text') {
    ctx.step = 'text placement';
    AEB.textReadback(ctx, layer, L, info, anchor);
    if (L.animators && L.animators.length) {
      ctx.step = 'text animators';
      AEB.writeAnimators(ctx, layer, L, info);
    }
  }
  if (L.masks && L.masks.length) {
    ctx.step = 'masks';
    AEB.buildMasks(ctx, layer, L, info);
  }
  if (L.kind === 'footage' && L.crop) {
    ctx.step = 'crop';
    AEB.footageCrop(ctx, layer, L, info);
  }
  if ((L.effects && L.effects.length) || (L.styles && L.styles.length)) {
    ctx.step = 'effects';
    AEB.buildEffects(ctx, comp, cIR, layer, L, info);
  }
  if (L.extra && L.extra.length) {
    ctx.step = 'extra';
    AEB.buildExtra(ctx, layer, L, info);
  }
  if (L.markers && L.markers.length) {
    ctx.step = 'markers';
    AEB.writeMarkers(ctx, layer.property('ADBE Marker'), L.markers, fps, false, info);
  }
  ctx.step = 'timing';
  AEB.setTiming(ctx, layer, L, fps);
  ctx.step = 'enabled';
  if (L.ae && L.ae.enabled === false) {
    layer.enabled = false;
  }
  return layer;
};

// Precomp time remapping: AE creates two keys when it is enabled, at the layer's start and at the start plus the source's
// duration (measured p17 c_remap, not the in and out points), and they cannot simply be cleared, since removing the last key
// switches remapping off and the property then refuses every write (measured p16 e). keepOne replaces them through
// AEB.parkKey (80-keys). The IR holds frames; AE wants seconds.
AEB.writeTimeRemap = function (ctx, layer, L, info) {
  var fps = info.fps;
  layer.timeRemapEnabled = true;
  AEB.writeAnimated(ctx, AEB.locator(layer, ['ADBE Time Remapping']), L.timeRemap, AEB.propInfo(info, ['ADBE Time Remapping'], {
    keepOne: true,
    scale: 1 / fps
  }));
};

AEB.applyParents = function (ctx, comp, cIR) {
  var layers = cIR.layers, map = ctx.layerMap[cIR.id], i, L, child, parent;
  for (i = 0; i < layers.length; i++) {
    L = layers[i];
    if (!L || !L.parent) {
      continue;
    }
    child = map[L.id];
    parent = map[L.parent];
    if (!child || !parent) {
      continue;
    }
    try {
      if (typeof child.setParentWithJump === 'function') {
        child.setParentWithJump(parent);
      } else {
        child.parent = parent;
        AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'setParentWithJump is unavailable; layer.parent was used, which moves the transform values');
      }
    } catch (e) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'parent: ' + AEB.errText(e));
    }
  }
};

AEB.applyLocks = function (ctx, comp, cIR) {
  var layers = cIR.layers, map = ctx.layerMap[cIR.id], i, L;
  for (i = 0; i < layers.length; i++) {
    L = layers[i];
    if (L && L.ae && L.ae.locked === true && map[L.id]) {
      try {
        map[L.id].locked = true;
      } catch (e) {
        AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'locked: ' + AEB.errText(e));
      }
    }
  }
};

// All layers of one comp inside one undo group (free, measured p09), each in its own try/catch (section 6.4).
AEB.buildCompLayers = function (ctx, cIR) {
  var comp = ctx.comps[cIR.id], fps = Number(cIR.fps) || 30, layers = cIR.layers || [], i, L, token, rec, t0, layer;
  ctx.layerMap[cIR.id] = {};
  app.beginUndoGroup('aebridge ' + cIR.name);
  try {
    for (i = layers.length - 1; i >= 0; i--) {
      L = layers[i];
      if (!L) {
        continue;
      }
      token = AEB.tokenOf(L.id, L.ae ? L.ae.comment : '');
      rec = { layerId: 0, ms: 0 };
      ctx.run.layers[token] = rec;
      ctx.run.summary.layers++;
      t0 = AEB.now();
      layer = null;
      ctx.currentLayer = null;
      try {
        layer = AEB.buildLayer(ctx, comp, cIR, L, token, rec);
        if (layer) {
          ctx.layerMap[cIR.id][L.id] = layer;
          ctx.run.summary.built++;
          if (L.kind === 'text') {
            ctx.run.summary.textLayers++;
          }
        } else {
          ctx.run.summary.skipped++;
          AEB.warn(ctx, 'layer', 'LAYER_SKIPPED', L, 'layer kind ' + L.kind + ' is not built by this runtime yet');
          AEB.noteMarker(ctx, comp, fps, 'needs-human: ' + L.kind + ' layer ' + L.name + ' (' + token + ') was not built');
        }
      } catch (e) {
        ctx.run.summary.failed++;
        rec.failed = { step: String(ctx.step), error: AEB.errText(e), line: AEB.errLine(e) };
        AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, ctx.step + ': ' + AEB.errText(e));
        AEB.noteMarker(ctx, comp, fps, 'AEB FAILED AT ' + L.id + '/' + ctx.step);
        layer = ctx.currentLayer;
        if (layer) {
          ctx.layerMap[cIR.id][L.id] = layer;
          try {
            layer.enabled = false;
          } catch (e2) {
            // the half-built layer stays as it is
          }
        }
        if (ctx.manifest.options && ctx.manifest.options.stopOnError === true) {
          ctx.stopped = true;
        }
      }
      rec.ms = AEB.now() - t0;
      ctx.layersDone++;
      AEB.logProgress(ctx);
      if (ctx.stopped) {
        break;
      }
    }
    ctx.step = 'parents';
    AEB.applyParents(ctx, comp, cIR);
    ctx.step = 'mattes';
    AEB.applyMattes(ctx, comp, cIR);
    ctx.step = 'set matte sources';
    AEB.applySetMattes(ctx, comp, cIR);
    ctx.step = 'locks';
    AEB.applyLocks(ctx, comp, cIR);
  } finally {
    app.endUndoGroup();
  }
};
