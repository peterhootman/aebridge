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
// readPlayed is the other half of this file: what AE plays between the keys. AE works that out for itself, so no number there can
// agree with the build's own assumptions the way a stored speed does (L-38, L-39): `aeb motion verify` holds it to the IR's handles.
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

// The points of a segment valueAtTime is read at. An ease whose bulge sits at one point cannot hide behind three, and a middle point
// alone reads 0.5 on every symmetric ease. Read before any expression, which is not the keys' curve (L-49).
AEB.X.PLAYED_AT = [0.25, 0.5, 0.75];
// A track past this many segments is read every so many, so `rows` stays under the 10,000-member rule on any track. It is 100 s of a
// frame-by-frame bake at 30 fps, and p39 read 22,071 values in 149 ms: this is about the array, never about the time.
AEB.X.PLAYED_ROWS = 3000;
AEB.X.PLAYED_TYPES = { OneD: 1, TwoD: 1, ThreeD: 1, TwoD_SPATIAL: 1, ThreeD_SPATIAL: 1, COLOR: 1, SHAPE: 1 };

// { at, every, rows: [[k, value at at[0], value at at[1], ...], ...] }, k 0-based, one row per segment not leaving a HOLD. It needs no
// write preference: the readings go out in the same text as the keys. null where there is nothing to read.
AEB.X.readPlayed = function (ctx, p, pvtName, layer) {
  var n = p.numKeys, at = AEB.X.PLAYED_AT, rows = [], every, k, j, a, b, row;
  if (n < 2 || !AEB.X.has(AEB.X.PLAYED_TYPES, pvtName)) {
    return null;
  }
  every = Math.ceil((n - 1) / AEB.X.PLAYED_ROWS);
  try {
    for (k = 1; k < n; k += every) {
      if (AEB.X.enumName('KeyframeInterpolationType', p.keyOutInterpolationType(k)) === 'HOLD') {
        continue;
      }
      a = p.keyTime(k);
      b = p.keyTime(k + 1);
      row = [k - 1];
      for (j = 0; j < at.length; j++) {
        row.push(AEB.X.value(ctx, p.valueAtTime(a + (b - a) * at[j], true), pvtName, layer));
      }
      rows.push(row);
    }
  } catch (e) {
    ctx.notes.push(p.matchName + ' played reading on ' + layer.name + ': ' + AEB.X.errText(e));
    return null;
  }
  return { at: at, every: every, rows: rows };
};
