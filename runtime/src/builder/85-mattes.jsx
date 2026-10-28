// 85-mattes: track mattes, the Phase 0 stub of section 10.10.
//
// setTrackMatte(matte, type) per consumer on 23.0+ (a matte may serve any number of consumers anywhere below
// it, measured p10). AE switches the matte's video off by itself (measured p10); the runtime leaves
// `enabled` alone. Below 23.0 only the legacy form exists: trackMatteType on the consumer, which uses the
// layer directly above, so any other arrangement gets a needs-human marker. The matte-precomp and helper
// constructions of the planner arrive as ordinary layers and need nothing here.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.MATTE_TYPES = { ALPHA: 'ALPHA', ALPHA_INVERTED: 'ALPHA_INVERTED', LUMA: 'LUMA', LUMA_INVERTED: 'LUMA_INVERTED' };

AEB.applyMattes = function (ctx, comp, cIR) {
  var layers = cIR.layers, map = ctx.layerMap[cIR.id], fps = Number(cIR.fps) || 30, i, L, consumer, source, type;
  for (i = 0; i < layers.length; i++) {
    L = layers[i];
    if (!L || !L.matte) {
      continue;
    }
    consumer = map[L.id];
    source = map[L.matte.source];
    if (!consumer || !source) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'track matte source ' + L.matte.source + ' was not built');
      continue;
    }
    type = AEB.has(AEB.MATTE_TYPES, L.matte.type) ? AEB.enumValue('TrackMatteType', AEB.MATTE_TYPES[L.matte.type]) : undefined;
    if (type === undefined) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'unknown track matte type ' + L.matte.type);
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
