// 90-effects: effects by matchName and layer styles through the measured menu commands (sections 6.2, 6.6, 10.15).
//
// Effects are added by matchName from the table (src/ae/matchnames.json rows; parameter matchNames measured by
// probe p06): Drop Shadow (opacity on the raw 0..255 scale: the IR's 0..1 times dropShadowOpacityScale, 255
// measured), Gaussian Blur (ADBE Gaussian Blur 2), Fill (opacity 0..1), Tint, Motion Tile (ADBE Tile; its
// parameter indexes are P9 items) and Set Matte (ADBE Set Matte3: channel and invert here, the source layer index
// once the comp's stack is final, 85-mattes). Raw effects (exporter read-back, --allow-raw) are added by their own
// matchName and each parameter is written on its own; a parameter AE refuses is a warning, not a layer failure.
// canSetValue is never consulted (it is undefined on 26.5, measured p06).
// Layer styles (6.6, measured p07): only when the calibration entry in use lists the layer-style command ids as
// measured. Deselect All, select exactly this layer, executeCommand(9000 + n), then the readback: the style group
// (dropShadow/enabled, ...) reads enabled === true. A failed readback opens the comp in the viewer and retries
// once (47-select); a second failure, or an unmeasured target, skips the style with LAYER_STYLE_SKIPPED and a
// needs-human marker (the marker is left out with options.assumeDefaults). The values then go to the style's
// children by matchName: color, opacity (the IR's 0..1 times styleShadowOpacityScale, percent, measured by P10 on
// 26.5-mac), useGlobalAngle off so the local angle holds, localLightingAngle, distance, chokeMatte, blur. The style
// blend name has no measured integer (P10) and is left at AE's default. Deselect All closes the protocol.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.EFFECTS = {
  dropShadow: {
    mn: 'ADBE Drop Shadow',
    params: [['color', 'ADBE Drop Shadow-0001'], ['opacity', 'ADBE Drop Shadow-0002', 'shadowOpacity'],
      ['direction', 'ADBE Drop Shadow-0003'], ['distance', 'ADBE Drop Shadow-0004'],
      ['softness', 'ADBE Drop Shadow-0005'], ['shadowOnly', 'ADBE Drop Shadow-0006']]
  },
  gaussianBlur: {
    mn: 'ADBE Gaussian Blur 2',
    params: [['blurriness', 'ADBE Gaussian Blur 2-0001'], ['dimensions', 'ADBE Gaussian Blur 2-0002'],
      ['repeatEdge', 'ADBE Gaussian Blur 2-0003']]
  },
  fill: {
    mn: 'ADBE Fill',
    params: [['color', 'ADBE Fill-0002'], ['opacity', 'ADBE Fill-0005', 'fillOpacity']]
  },
  tint: {
    mn: 'ADBE Tint',
    params: [['black', 'ADBE Tint-0001'], ['white', 'ADBE Tint-0002'], ['amount', 'ADBE Tint-0003']]
  },
  motionTile: {
    mn: 'ADBE Tile',
    params: [['tileCenter', 'ADBE Tile-0001'], ['tileWidth', 'ADBE Tile-0002'], ['tileHeight', 'ADBE Tile-0003'],
      ['outputWidth', 'ADBE Tile-0004'], ['outputHeight', 'ADBE Tile-0005']]
  },
  setMatte: {
    mn: 'ADBE Set Matte3',
    params: [['channel', 'ADBE Set Matte3-0002'], ['invert', 'ADBE Set Matte3-0003']],
    source: 'ADBE Set Matte3-0001'
  }
};

// IR field to style child matchName (matchnames.json rows dropShadow/* and innerShadow/*); a third entry names the
// calibration scale. Fields left out (blend) have no AE value the runtime can write.
AEB.STYLE_PARAMS = {
  dropShadow: [['color', 'dropShadow/color'], ['opacity', 'dropShadow/opacity', 'styleOpacity'],
    ['angle', 'dropShadow/localLightingAngle'], ['distance', 'dropShadow/distance'],
    ['spread', 'dropShadow/chokeMatte'], ['size', 'dropShadow/blur']],
  innerShadow: [['color', 'innerShadow/color'], ['opacity', 'innerShadow/opacity', 'styleOpacity'],
    ['angle', 'innerShadow/localLightingAngle'], ['distance', 'innerShadow/distance'],
    ['choke', 'innerShadow/chokeMatte'], ['size', 'innerShadow/blur']]
};

AEB.LAYER_STYLES = 'ADBE Layer Styles';

// The scale from the IR's 0..1 opacity to the property's own range: the calibration entry when it carries one,
// else the measured 26.5 values (Drop Shadow 255, Fill 1) and the style default (100).
AEB.effectScale = function (ctx, which) {
  var cal = ctx.cal || {};
  if (which === 'shadowOpacity') {
    return typeof cal.dropShadowOpacityScale === 'number' ? cal.dropShadowOpacityScale : 255;
  }
  if (which === 'fillOpacity') {
    return typeof cal.fillOpacityScale === 'number' ? cal.fillOpacityScale : 1;
  }
  if (which === 'styleOpacity') {
    return typeof cal.styleShadowOpacityScale === 'number' ? cal.styleShadowOpacityScale : 100;
  }
  return 1;
};

// A raw effect: the effect by its own matchName, then each parameter on its own. Returns false when AE refused
// the effect itself.
AEB.buildRawEffect = function (ctx, comp, layer, L, fx, info) {
  var added, idx, base, j, p;
  ctx.step = 'effect ' + fx.matchName;
  try {
    added = AEB.resolve(layer, ['ADBE Effect Parade']).addProperty(String(fx.matchName));
  } catch (e) {
    AEB.warn(ctx, 'layer', 'EFFECT_SKIPPED', L, 'raw effect ' + fx.matchName + ' could not be added: ' + AEB.errText(e));
    AEB.noteMarker(ctx, comp, info.fps, 'needs-human: add the ' + fx.matchName + ' effect to ' + L.name);
    return false;
  }
  idx = added.propertyIndex;
  if (fx.name) {
    added.name = String(fx.name);
  }
  base = ['ADBE Effect Parade', idx];
  for (j = 0; fx.params && j < fx.params.length; j++) {
    p = fx.params[j];
    ctx.step = 'effect ' + fx.matchName + ' ' + p.matchName;
    try {
      AEB.writeAnimated(ctx, AEB.locator(layer, base.concat([String(p.matchName)])), p.value,
        AEB.propInfo(info, ['ADBE Effect Parade', fx.matchName + ':' + idx, p.matchName], { optional: true }));
    } catch (e2) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'raw effect ' + fx.matchName + ' parameter ' + p.matchName + ': ' + AEB.errText(e2));
    }
  }
  return true;
};

AEB.buildEffects = function (ctx, comp, cIR, layer, L, info) {
  var fps = info.fps, i, j, fx, spec, added, idx, base, scale, extra;
  for (i = 0; L.effects && i < L.effects.length; i++) {
    fx = L.effects[i];
    if (fx.kind === 'raw') {
      AEB.buildRawEffect(ctx, comp, layer, L, fx, info);
      continue;
    }
    spec = AEB.has(AEB.EFFECTS, fx.kind) ? AEB.EFFECTS[fx.kind] : null;
    if (!spec) {
      AEB.warn(ctx, 'layer', 'EFFECT_SKIPPED', L, 'effect kind ' + fx.kind + ' is not built by this runtime');
      AEB.noteMarker(ctx, comp, fps, 'needs-human: add the ' + fx.kind + ' effect to ' + L.name);
      continue;
    }
    ctx.step = 'effect ' + spec.mn;
    added = AEB.resolve(layer, ['ADBE Effect Parade']).addProperty(spec.mn);
    idx = added.propertyIndex;
    if (fx.name) {
      added.name = String(fx.name);
    }
    base = ['ADBE Effect Parade', idx];
    for (j = 0; j < spec.params.length; j++) {
      if (!AEB.has(fx, spec.params[j][0]) || fx[spec.params[j][0]] === undefined) {
        continue;
      }
      scale = spec.params[j][2] ? AEB.effectScale(ctx, spec.params[j][2]) : null;
      extra = scale !== null ? { scale: scale } : null;
      ctx.step = 'effect ' + spec.params[j][1];
      AEB.writeAnimated(ctx, AEB.locator(layer, base.concat([spec.params[j][1]])), fx[spec.params[j][0]],
        AEB.propInfo(info, ['ADBE Effect Parade', spec.mn + ':' + idx, spec.params[j][1]], extra));
    }
    if (spec.source && fx.source) {
      if (!ctx.pendingSetMatte[cIR.id]) {
        ctx.pendingSetMatte[cIR.id] = [];
      }
      ctx.pendingSetMatte[cIR.id].push({ layer: layer, L: L, path: base, source: fx.source });
    }
  }
  for (i = 0; L.styles && i < L.styles.length; i++) {
    ctx.step = 'style ' + L.styles[i].kind;
    try {
      AEB.applyStyle(ctx, comp, layer, L, L.styles[i], info);
    } catch (e) {
      AEB.warn(ctx, 'layer', 'LAYER_STYLE_SKIPPED', L, 'layer style ' + L.styles[i].kind + ': ' + AEB.errText(e));
      AEB.noteMarker(ctx, comp, fps, 'needs-human: add the ' + L.styles[i].kind + ' layer style to ' + L.name);
    }
  }
};

// The style name of an IR LayerStyle: the kind, or for a raw style the prefix of its group matchName.
AEB.styleName = function (style) {
  var g;
  if (style.kind !== 'raw') {
    return style.kind;
  }
  g = String(style.group || '');
  return g.indexOf('/') > 0 ? g.substring(0, g.indexOf('/')) : g;
};

AEB.styleSkipped = function (ctx, comp, L, info, name, why) {
  var opts = ctx.manifest.options || {};
  AEB.warn(ctx, 'layer', 'LAYER_STYLE_SKIPPED', L, 'layer style ' + name + ' skipped: ' + why);
  if (opts.assumeDefaults !== true) {
    AEB.noteMarker(ctx, comp, info.fps, 'needs-human: add the ' + name + ' layer style to ' + L.name);
  }
};

// One layer style through the menu command and its readback, then its values.
AEB.applyStyle = function (ctx, comp, layer, L, style, info) {
  var name = AEB.styleName(style), id = AEB.styleCommand(ctx, name), group = name + '/enabled', check, rec, params, j, v, scale, base;
  if (id === null) {
    AEB.styleSkipped(ctx, comp, L, info, name, ctx.conservative ?
      'the calibration entry ' + ctx.calKey + ' has no measured layer-style commands (conservative mode)' :
      'no measured command id for ' + name);
    return false;
  }
  check = function () {
    return AEB.resolve(layer, [AEB.LAYER_STYLES, group]).enabled === true;
  };
  if (!check()) {
    rec = AEB.runCommand(ctx, comp, id, info.token, function () {
      AEB.selectOnly(ctx, comp, layer, info.token);
    }, check);
    if (!rec.verified) {
      AEB.deselectAll(ctx, comp, info.token);
      AEB.styleSkipped(ctx, comp, L, info, name, 'executeCommand(' + id + ') did not switch ' + group + ' on, even with the comp in the viewer');
      return false;
    }
  }
  base = [AEB.LAYER_STYLES, group];
  if (style.kind === 'raw') {
    for (j = 0; style.params && j < style.params.length; j++) {
      AEB.writeStyleValue(ctx, layer, base, String(style.params[j].matchName), style.params[j].value, null, info, L);
    }
  } else {
    params = AEB.has(AEB.STYLE_PARAMS, name) ? AEB.STYLE_PARAMS[name] : [];
    AEB.writeStyleValue(ctx, layer, base, name + '/useGlobalAngle', 0, null, info, L);
    for (j = 0; j < params.length; j++) {
      v = style[params[j][0]];
      if (v === undefined || v === null) {
        continue;
      }
      scale = params[j][2] ? AEB.effectScale(ctx, params[j][2]) : null;
      AEB.writeStyleValue(ctx, layer, base, params[j][1], v, scale, info, L);
    }
  }
  AEB.deselectAll(ctx, comp, info.token);
  return true;
};

// A style value: optional (a refused value is a warning, the style stays on).
AEB.writeStyleValue = function (ctx, layer, base, mn, value, scale, info, L) {
  var extra = { optional: true };
  if (typeof scale === 'number') {
    extra.scale = scale;
  }
  ctx.step = 'style ' + mn;
  try {
    AEB.writeAnimated(ctx, AEB.locator(layer, base.concat([mn])), { k: value }, AEB.propInfo(info, base.concat([mn]), extra));
  } catch (e) {
    AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'layer style ' + mn + ': ' + AEB.errText(e));
  }
};
