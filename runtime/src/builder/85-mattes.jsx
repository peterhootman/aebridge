// 85-mattes: track mattes (section 10.10) and the Set Matte sources (10.15).
//
// setTrackMatte(matte, type) per consumer on 23.0+ (a matte may serve any number of consumers anywhere below
// it, measured p10). AE switches the matte's video off by itself (measured p10); the runtime leaves
// `enabled` alone. Below 23.0 only the legacy form exists: trackMatteType on the consumer, which uses the
// layer directly above, so any other arrangement gets a needs-human marker. The matte-precomp and helper
// constructions of the planner arrive as ordinary layers and need nothing here. An image cropped by a matte
// (10.14, crop.by 'matte') uses L.matte, or crop.matteLayer as an ALPHA matte when the planner left L.matte out.
// Set Matte (ADBE Set Matte3, measured p06) takes its source as a layer index, so 90-effects queues the source
// and this section writes the index once every layer of the comp exists and the stack is final.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.MATTE_TYPES = { ALPHA: 'ALPHA', ALPHA_INVERTED: 'ALPHA_INVERTED', LUMA: 'LUMA', LUMA_INVERTED: 'LUMA_INVERTED' };

// The track matte of an IR layer: L.matte, else the crop matte of a footage layer.
AEB.matteOf = function (L) {
  if (L.matte) {
    return L.matte;
  }
  if (L.kind === 'footage' && L.crop && L.crop.by === 'matte' && L.crop.matteLayer) {
    return { source: L.crop.matteLayer, type: 'ALPHA' };
  }
  return null;
};

AEB.applyMattes = function (ctx, comp, cIR) {
  var layers = cIR.layers, map = ctx.layerMap[cIR.id], fps = Number(cIR.fps) || 30, i, L, consumer, source, type, m;
  for (i = 0; i < layers.length; i++) {
    L = layers[i];
    m = L ? AEB.matteOf(L) : null;
    if (!m) {
      continue;
    }
    consumer = map[L.id];
    source = map[m.source];
    if (!consumer || !source) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'track matte source ' + m.source + ' was not built');
      continue;
    }
    type = AEB.has(AEB.MATTE_TYPES, m.type) ? AEB.enumValue('TrackMatteType', AEB.MATTE_TYPES[m.type]) : undefined;
    if (type === undefined) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'unknown track matte type ' + m.type);
      continue;
    }
    try {
      if (ctx.caps.setTrackMatte && typeof consumer['setTrackMatte'] === 'function') {
        consumer['setTrackMatte'](source, type);
      } else if (source.index === consumer.index - 1) {
        consumer.trackMatteType = type;
      } else {
        AEB.warn(ctx, 'layer', 'MATTE_PRECOMP', L, 'this After Effects has no setTrackMatte and the matte is not directly above');
        AEB.noteMarker(ctx, comp, fps, 'needs-human: set the track matte of ' + L.name + ' to ' + source.name);
      }
    } catch (e) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'track matte: ' + AEB.errText(e));
    }
  }
};

// The Set Matte sources queued by 90-effects for this comp: { layer, L, path, source } with path the effect's
// property-index path. Each is written on its own; a missing source is reported and the effect keeps AE's default.
AEB.applySetMattes = function (ctx, comp, cIR) {
  var list = ctx.pendingSetMatte[cIR.id] || [], map = ctx.layerMap[cIR.id], fps = Number(cIR.fps) || 30, i, q, src;
  for (i = 0; i < list.length; i++) {
    q = list[i];
    src = map[q.source];
    if (!src) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', q.L, 'Set Matte source ' + q.source + ' was not built; the effect keeps its default layer');
      AEB.noteMarker(ctx, comp, fps, 'needs-human: set the Set Matte layer of ' + q.L.name);
      continue;
    }
    try {
      AEB.resolve(q.layer, q.path.concat(['ADBE Set Matte3-0001'])).setValue(src.index);
    } catch (e) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', q.L, 'Set Matte source: ' + AEB.errText(e));
    }
  }
  ctx.pendingSetMatte[cIR.id] = [];
};
