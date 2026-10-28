// 90-effects: effects and layer styles, the Phase 0 stub of section 6.2.
//
// Effects are added by matchName from the table (src/ae/matchnames.json rows; the parameter matchNames are
// the measured ones of probe p06) for the kinds whose parameters are plain values: Drop Shadow (opacity on
// the raw 0..255 scale: the IR's 0..1 times 255, measured p06), Gaussian Blur (ADBE Gaussian Blur 2), Fill
// and Tint. canSetValue is never consulted (it is undefined on 26.5, measured p06). Set Matte needs a layer
// reference that may not exist yet, Motion Tile and raw effects need the full effect section, and layer
// styles need the executeCommand(9000..9008) protocol of section 6.6; all of them get a needs-human marker
// and a warning (LAYER_STYLE_SKIPPED for styles) instead of a guess.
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
  }
};

// The scale from the IR's 0..1 opacity to the effect's own range: the calibration entry when it carries one,
// else the measured 26.5 values (Drop Shadow 255, Fill 1).
AEB.effectScale = function (ctx, which) {
  var cal = ctx.cal || {};
  if (which === 'shadowOpacity') {
    return typeof cal.dropShadowOpacityScale === 'number' ? cal.dropShadowOpacityScale : 255;
  }
  if (which === 'fillOpacity') {
    return typeof cal.fillOpacityScale === 'number' ? cal.fillOpacityScale : 1;
  }
  return 1;
};

AEB.buildEffects = function (ctx, comp, cIR, layer, L, info) {
  var fps = info.fps, i, j, fx, spec, added, idx, base, scale, extra;
  for (i = 0; L.effects && i < L.effects.length; i++) {
    fx = L.effects[i];
    spec = AEB.has(AEB.EFFECTS, fx.kind) ? AEB.EFFECTS[fx.kind] : null;
    if (!spec) {
      AEB.warn(ctx, 'layer', 'EFFECT_SKIPPED', L, 'effect kind ' + fx.kind + ' is not built by this runtime yet');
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
  }
  for (i = 0; L.styles && i < L.styles.length; i++) {
    AEB.warn(ctx, 'layer', 'LAYER_STYLE_SKIPPED', L, 'layer style ' + L.styles[i].kind + ': the executeCommand protocol of section 6.6 is not run by this runtime yet');
    AEB.noteMarker(ctx, comp, fps, 'needs-human: add the ' + L.styles[i].kind + ' layer style to ' + L.name);
  }
};
