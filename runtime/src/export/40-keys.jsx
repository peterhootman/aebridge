// 40-keys (exporter): keyframes with their ae blocks (section 11.1).
//
// Each key: t = keyTime (seconds, kept fractional), v = keyValue in AE-native form, and the ae block of
// section 3.2: interpIn and interpOut by name, the raw temporal eases (speed, influence), temporal
// continuous and auto-Bezier flags, and for TwoD_SPATIAL and ThreeD_SPATIAL properties the spatial tangents
// as AE reports them (3 elements on Position, measured p04), the spatial flags and roving. Every call is
// guarded on its own: TEXT_DOCUMENT keys reject ease reads, and a property that refuses one field still
// exports the others. Node converts the ae blocks to handles with the forward formulas.
// Speeds and influences go out exact (AEB.exact, lib/aeb-stringify.jsx): AE keeps them as doubles and String(number) stops
// at 15 digits, so the exit's bit tier could otherwise only ever compare 15 of them (p17 b_stored, ruling L-1). Values and
// spatial tangents do not need it: AE keeps those as float32 (p17 b_values), which 15 digits carry whole.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.X.eases = function (list) {
  var out = [], i;
  for (i = 0; list && i < list.length; i++) {
    out.push({ speed: AEB.exact(list[i].speed), influence: AEB.exact(list[i].influence) });
  }
  return out;
};

AEB.X.readKeys = function (ctx, p, pvtName, layer) {
  var out = [], n = p.numKeys, k, key, ae, spatial = pvtName === 'TwoD_SPATIAL' || pvtName === 'ThreeD_SPATIAL';
  for (k = 1; k <= n; k++) {
    key = { t: p.keyTime(k), v: null };
    try {
      key.v = AEB.X.value(ctx, p.keyValue(k), pvtName, layer);
    } catch (e0) {
      ctx.notes.push(p.matchName + ' key ' + k + ' on ' + layer.name + ': ' + AEB.X.errText(e0));
    }
    ae = {};
    try {
      ae.interpIn = AEB.X.enumName('KeyframeInterpolationType', p.keyInInterpolationType(k));
      ae.interpOut = AEB.X.enumName('KeyframeInterpolationType', p.keyOutInterpolationType(k));
    } catch (e1) {
      ae.interpIn = 'HOLD';
      ae.interpOut = 'HOLD';
    }
    if (pvtName !== 'TEXT_DOCUMENT') {
      try {
        ae.easeIn = AEB.X.eases(p.keyInTemporalEase(k));
        ae.easeOut = AEB.X.eases(p.keyOutTemporalEase(k));
      } catch (e2) {
        ae.easeIn = [];
        ae.easeOut = [];
      }
      try {
        ae.temporalContinuous = p.keyTemporalContinuous(k) === true;
        ae.temporalAutoBezier = p.keyTemporalAutoBezier(k) === true;
      } catch (e3) {
        // flags unavailable
      }
    } else {
      ae.easeIn = [];
      ae.easeOut = [];
    }
    if (spatial) {
      try {
        ae.tanIn = AEB.X.copy(p.keyInSpatialTangent(k));
        ae.tanOut = AEB.X.copy(p.keyOutSpatialTangent(k));
      } catch (e4) {
        // no tangents
      }
      try {
        ae.spatialContinuous = p.keySpatialContinuous(k) === true;
        ae.spatialAutoBezier = p.keySpatialAutoBezier(k) === true;
      } catch (e5) {
        // flags unavailable
      }
      try {
        ae.roving = p.keyRoving(k) === true;
      } catch (e6) {
        // roving unavailable
      }
    }
    key.ae = ae;
    out.push(key);
    ctx.keyCount++;
  }
  return out;
};
