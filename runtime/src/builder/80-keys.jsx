// 80-keys: static values, keyframes in the measured call order, and the IR-to-AE value conversion.
//
// Section 6.5 (measured, probe p04), per property:
//   1. clear first when keys may exist (update mode): removeKey from the highest index. Time remapping cannot be cleared:
//      removing its last key switches remapping off and hides the property (measured p16 e), so AEB.parkKey leaves one key
//      past the new ones until they are in (info.keepOne);
//   2. separated dimensions are switched on by the caller (45-layer) before any key;
//   3. all keys at once with setValuesAtTimes(t / fps, values) (on a layer whose IR startTime or stretch is not the
//      default, (t - startTime) x 100 / stretch / fps, written before 45-layer shifts the layer); Position gets a third element 0 (ADBE
//      Position is ThreeD_SPATIAL on 2D layers), Scale three elements, COLOR four, SHAPE a Shape,
//      TEXT_DOCUMENT a TextDocument;
//   4. HOLD keys without a BEZIER side: setInterpolationTypeAtKey(k, in, out); TEXT_DOCUMENT keys are HOLD
//      already and accept nothing else, so steps 4 to 7 are skipped for them;
//   5. keys with a BEZIER side: setTemporalEaseAtKey(k, easeIn, easeOut) with the literal ae numbers (the
//      call switches LINEAR and HOLD sides to BEZIER by itself), then setInterpolationTypeAtKey(k, in, out)
//      only when the other side is HOLD (the call has no one-sided form, so the BEZIER side is named again, and it keeps
//      its ease on OneD, ThreeD, spatial and COLOR, measured p16 c; the HOLD side reads speed 0 while it is HOLD); ease array
//      lengths follow the live propertyValueType (1 for OneD, the spatial types, COLOR and SHAPE; 2 for TwoD; 3 for
//      ThreeD, TwoD and TwoD_SPATIAL measured p16 j), padding with the first ease or trimming, with EASE_ARITY_ADJUSTED; the
//      continuous and auto-Bezier flags the block names. setTemporalContinuousAtKey(k, true) overwrites the out speed with
//      the in speed and a second ease brings it back with the flag still true (measured p16 g, p17), which is why the ease
//      goes on twice. Auto-Bezier goes last, since AE derives the ease from then on and reads the key continuous;
//   6. LINEAR is never re-asserted: a LINEAR re-assert after an ease discards the ease (measured), so keys
//      that are LINEAR on both sides stay exactly as setValuesAtTimes made them, and a key that is LINEAR on
//      one side and BEZIER on the other stays BEZIER on both, with the linear side's ease (compileAe writes
//      the average speed at influence 16.667, which is what AE reports for a LINEAR side);
//   7. spatial keys: setSpatialTangentsAtKey with arrays of the property's dimension (3 on Position), then
//      the continuous and auto-Bezier flags the block names, then setRovingAtKey on keys 2..n-1 only;
//   8. readback: every non-roving key's time (frame-exact through 20,000 frames, measured; 1e-4 s for
//      sub-frame keys), and on every key this run touched both interpolation types and, on each BEZIER side,
//      every ease entry; a roving key must read keyRoving true, and its AE-assigned time goes to
//      run.json.layers[token].rovingTimes[matchPath]. A count, time, type or influence mismatch fails the layer. A
//      speed mismatch is EASE_SPEED_READBACK, a warning: step 8 of the spec judges influence, AE clamps a negative COLOR,
//      SHAPE or spatial speed to 0 (measured p16 d, p17 j; TwoD and ThreeD keep it), which only a hand-written ae block can
//      still ask for, and `aeb motion verify` compares every speed at the bit tier anyway. Not compared: the eases of a
//      roving key and of an auto-Bezier key. The side facing a roving key is compared: roving on leaves the neighbours'
//      eases alone, and the 19.637 p04 read came from turning roving off again, which the bridge never does (p16 h).
// Dense baked tracks: all keys go in with one setValuesAtTimes (20,001 keys in about 500 ms, measured p04), and a key
// that is LINEAR on both sides gets no per-key ease call and only its time read back.
// Native mode (info.asRead, AEB.writeNative, the update's setKeys, P3-12): the keys are an export's, times in comp seconds and values
// and speeds as After Effects reads them, written on a live layer that may be shifted and stretched, where setValuesAtTimes speaks
// comp time (p43), so no time is mapped and nothing is scaled. The steps are the same, and the same order. On a layer of negative
// stretch key 1 is the comp's last and keyTime descends with the index (p43), so the keys AE holds are matched to the ones written
// by the order of their times (AEB.keyOrder), and every step after setValuesAtTimes addresses a key by the index AE gives it.
// Speeds are value units per second (COLOR 255 x RGBA norm, SHAPE 1 per segment), influence in [0.1, 100]
// (0, 0.01 and 101 throw, measured); the runtime clamps a stray influence instead of failing the layer.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.PVT_NAMES = ['NO_VALUE', 'ThreeD_SPATIAL', 'ThreeD', 'TwoD_SPATIAL', 'TwoD', 'OneD', 'COLOR', 'CUSTOM_VALUE',
  'MARKER', 'LAYER_INDEX', 'MASK_INDEX', 'SHAPE', 'TEXT_DOCUMENT'];

AEB.pvtName = function (pvt) {
  var e = AEB.enumObject('PropertyValueType'), i;
  if (!e) {
    return '';
  }
  for (i = 0; i < AEB.PVT_NAMES.length; i++) {
    if (e[AEB.PVT_NAMES[i]] === pvt) {
      return AEB.PVT_NAMES[i];
    }
  }
  return '';
};

AEB.easeArity = function (pvtName) {
  if (pvtName === 'TwoD') {
    return 2;
  }
  if (pvtName === 'ThreeD') {
    return 3;
  }
  return 1;
};

AEB.spatialDims = function (pvtName) {
  if (pvtName === 'ThreeD_SPATIAL') {
    return 3;
  }
  if (pvtName === 'TwoD_SPATIAL') {
    return 2;
  }
  return 0;
};

AEB.interp = function (name) {
  var v = AEB.enumValue('KeyframeInterpolationType', name);
  if (v === undefined) {
    throw AEB.error('INTERPOLATION_UNKNOWN', 'no KeyframeInterpolationType.' + name);
  }
  return v;
};

AEB.padArray = function (v, n, fill) {
  var out = [], i;
  if (!AEB.isArray(v)) {
    for (i = 0; i < n; i++) {
      out.push(v);
    }
    return out;
  }
  for (i = 0; i < n; i++) {
    out.push(i < v.length ? v[i] : fill);
  }
  return out;
};

// IR value to the value AE wants for a property of the given live type.
AEB.toAe = function (ctx, pvtName, mn, v) {
  if (v === null || v === undefined) {
    return v;
  }
  if (pvtName === 'SHAPE') {
    return AEB.makeShape(ctx, v);
  }
  if (pvtName === 'COLOR') {
    return AEB.padArray(v, 4, 1);
  }
  if (pvtName === 'ThreeD_SPATIAL' || pvtName === 'ThreeD') {
    return AEB.padArray(v, 3, String(mn).indexOf('Scale') >= 0 ? 100 : 0);
  }
  if (pvtName === 'TwoD_SPATIAL' || pvtName === 'TwoD') {
    return AEB.padArray(v, 2, 0);
  }
  if (pvtName === 'OneD') {
    if (typeof v === 'boolean') {
      return v ? 1 : 0;
    }
    if (AEB.isArray(v)) {
      return v[0];
    }
  }
  return v;
};

AEB.isKeyed = function (anim) {
  return anim !== null && typeof anim === 'object' && AEB.isArray(anim.keys);
};

// A raw value is anything that is not an Animated wrapper: plain numbers (cap, join, miterLimit), paths,
// { ref } path references.
AEB.staticOf = function (anim) {
  if (anim !== null && typeof anim === 'object' && !AEB.isArray(anim) && AEB.has(anim, 'k')) {
    return anim.k;
  }
  return anim;
};

// info.convert (the item tables of 50-shape, the text documents of 60-text) runs first; info.scale
// multiplies OneD values and, in easeList, the ease speeds with them (time remapping: frames to seconds;
// effect opacity: the IR's 0..1 to the effect's range), so the build must not pre-scale either.
AEB.convertValue = function (ctx, info, pvtName, mn, v) {
  var x = info.convert ? info.convert(v) : v;
  if (typeof info.scale === 'number' && typeof x === 'number') {
    x = x * info.scale;
  }
  if (pvtName === 'TEXT_DOCUMENT') {
    return x;
  }
  return AEB.toAe(ctx, pvtName, mn, x);
};

// safeSetValue of section 6.4: the failure names the step and the matchName; an optional property logs a
// warning and the layer continues.
AEB.safeSet = function (ctx, prop, value, info) {
  try {
    prop.setValue(value);
  } catch (e) {
    if (info && info.optional) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', info.layer, AEB.matchPath(info.path || []) + ': ' + AEB.errText(e));
      return false;
    }
    throw AEB.error('SET_VALUE', AEB.matchPath(info && info.path ? info.path : [prop.matchName]) + ': ' + AEB.errText(e));
  }
  return true;
};

AEB.writeAnimated = function (ctx, getProp, anim, info) {
  var p, pvtName, mn, v;
  if (anim === undefined || anim === null) {
    return;
  }
  p = getProp();
  pvtName = AEB.pvtName(p.propertyValueType);
  mn = String(p.matchName);
  if (AEB.isKeyed(anim)) {
    if (anim.keys.length) {
      AEB.writeKeys(ctx, getProp, anim.keys, info, pvtName, mn);
    }
  } else {
    v = AEB.staticOf(anim);
    if (v !== undefined) {
      if (info.keepOne) {
        // one key is that value everywhere; a keyed property refuses setValue (measured p17 c_remap)
        AEB.keepOneKey(getProp());
        getProp().setValueAtKey(1, AEB.convertValue(ctx, info, pvtName, mn, v));
      } else {
        AEB.safeSet(ctx, getProp(), AEB.convertValue(ctx, info, pvtName, mn, v), info);
      }
    }
  }
  if (anim && typeof anim === 'object' && typeof anim.expression === 'string' && anim.expression.length) {
    try {
      getProp().expression = anim.expression;
    } catch (e) {
      AEB.warn(ctx, 'layer', 'EXPRESSION_DROPPED', info.layer, AEB.matchPath(info.path || []) + ': ' + AEB.errText(e));
    }
  }
};

AEB.clearKeys = function (p) {
  while (p.numKeys > 0) {
    p.removeKey(p.numKeys);
  }
};

AEB.keepOneKey = function (p) {
  while (p.numKeys > 1) {
    p.removeKey(p.numKeys);
  }
};

// Leaves p with a single key that no new key can land on, so the old keys and their eases are gone and the property stays
// switched on. Measured p17 c_remap: a key past the layer's end is accepted, removing the first of two leaves the other,
// and the new keys go in beside it. writeKeys removes it again once they are in, by its time (AEB.keyIndexAt). Returns that time.
AEB.parkKey = function (p, times) {
  var free, i;
  AEB.keepOneKey(p);
  free = p.keyTime(1) + 1;
  for (i = 0; i < times.length; i++) {
    if (times[i] >= free) {
      free = times[i] + 1;
    }
  }
  p.setValueAtTime(free, p.keyValue(1));
  p.removeKey(1);
  return free;
};

// The index of the key nearest time t (the parked key is the last on a layer that runs forwards and the first on one that runs
// backwards, p43).
AEB.keyIndexAt = function (p, t) {
  var n = p.numKeys, k, best = n, d, bd = -1;
  for (k = 1; k <= n; k++) {
    d = Math.abs(p.keyTime(k) - t);
    if (bd < 0 || d < bd) {
      best = k;
      bd = d;
    }
  }
  return best;
};

// Which of the keys written AE holds at each index, from 0: the same index on a fresh layer, and in native mode the keys in the order
// of their times, backwards where the times written and the times AE reads run opposite ways (negative stretch, p43). The readback
// holds every key to the time this gives it, so keys handed over in no order fail there.
AEB.keyOrder = function (p, times, info) {
  var n = times.length, ord = [], rev = false, i;
  if (info.asRead === true && n > 1) {
    rev = (times[0] < times[n - 1]) !== (p.keyTime(1) < p.keyTime(n));
  }
  for (i = 0; i < n; i++) {
    ord.push(rev ? n - 1 - i : i);
  }
  return ord;
};

// A speed or an influence out of a chunk. Number(x) and parseFloat(x) are not the identity on a number in ExtendScript: a double whose
// 15-digit form is whole snaps to that whole number, so Number(31.999999999999996) is 32 (p25, 396 of 396 rows; every other operation
// leaves it alone). Those two fields are compared as doubles (ruling L-1), so a number stays as it came. The build writes a value the
// literal parser could misread as the pair [m, k], meaning m / 2^k (src/build/escape.ts, ruling L-9): each halving is exact.
AEB.dataNumber = function (x) {
  var v, k;
  if (typeof x === 'number') {
    return x;
  }
  if (AEB.isArray(x)) {
    v = x[0];
    for (k = x[1]; k > 0; k--) {
      v /= 2;
    }
    return v;
  }
  return Number(x);
};

AEB.clampInfluence = function (x) {
  x = AEB.dataNumber(x);
  if (!(x >= 0.1)) {
    return 0.1;
  }
  return x > 100 ? 100 : x;
};

// The KeyframeEase list for one side, at the live arity. Records the adjustment once per property.
AEB.easeList = function (ctx, list, arity, info, state) {
  var src = (list && list.length) ? list : [{ speed: 0, influence: 16.667 }], out = [], i, e, inf, given;
  if (src.length !== arity && !state.arityLogged) {
    state.arityLogged = true;
    ctx.run.easeArityAdjusted.push({ token: info.token, matchPath: AEB.matchPath(info.path || []), from: src.length, to: arity });
    AEB.warn(ctx, 'layer', 'EASE_ARITY_ADJUSTED', info.layer, AEB.matchPath(info.path || []) + ': ' + src.length + ' ease(s) for arity ' + arity);
  }
  for (i = 0; i < arity; i++) {
    e = src[i < src.length ? i : 0];
    given = AEB.dataNumber(e.influence);
    inf = AEB.clampInfluence(given);
    if (inf !== given && !state.influenceLogged) {
      state.influenceLogged = true;
      AEB.warn(ctx, 'layer', 'IR_INFLUENCE_RANGE', info.layer, AEB.matchPath(info.path || []) + ': influence ' + given + ' clamped to ' + inf);
    }
    out.push(new KeyframeEase((AEB.dataNumber(e.speed) || 0) * (typeof info.scale === 'number' ? info.scale : 1), inf));
  }
  return out;
};

// The time a key is written at, in seconds: composition frame t mapped to the layer time it occupies once the layer
// is shifted by startTime and stretched (45-layer header); t / fps when the layer has neither.
AEB.keySeconds = function (t, info) {
  var shift = typeof info.shift === 'number' ? info.shift : 0, rate = typeof info.rate === 'number' ? info.rate : 1;
  return ((t - shift) * rate) / info.fps;
};

// Spatial tangents and flags are read before they are written, because a call that changes nothing still costs: on 2,000 keys of Position
// setSpatialAutoBezierAtKey takes 0.65 ms a key, the tangents 0.12, the continuous flag 0.07, and a read 0.012 (p34). What a new key
// reads may follow an AE preference, so the writes stay wherever a key asks for something else.
AEB.sameVector = function (a, b) {
  var i;
  for (i = 0; i < b.length; i++) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
};

// times: seconds as written (keySeconds, or the export's own in native mode). ord: AEB.keyOrder, the key written at each index AE holds.
AEB.writeKeys = function (ctx, getProp, keys, info, pvtName, mn) {
  var n = keys.length, p, i, k, ae, times = [], values = [], hasBez, hasHold, tanIn, tanOut, parked = null, ord;
  var arity = AEB.easeArity(pvtName), dims = AEB.spatialDims(pvtName), state = {}, setIn = [], setOut = [];
  p = getProp();
  for (i = 0; i < n; i++) {
    times.push(info.asRead === true ? Number(keys[i].t) : AEB.keySeconds(keys[i].t, info));
    values.push(AEB.convertValue(ctx, info, pvtName, mn, keys[i].v));
  }
  if (info.keepOne) {
    parked = AEB.parkKey(p, times);
  } else if (ctx.mode === 'update') {
    AEB.clearKeys(p);
  }
  p.setValuesAtTimes(times, values);
  if (info.keepOne) {
    p.removeKey(AEB.keyIndexAt(p, parked));
  }
  AEB.readbackCount(p, n, info);
  ord = AEB.keyOrder(p, times, info);
  if (pvtName === 'TEXT_DOCUMENT') {
    AEB.readbackKeys(ctx, getProp, keys, info, null, null, times, ord);
    return;
  }
  p = getProp();
  for (i = 0; i < n; i++) {
    ae = keys[ord[i]].ae;
    if (!ae) {
      continue;
    }
    hasBez = ae.interpIn === 'BEZIER' || ae.interpOut === 'BEZIER';
    hasHold = ae.interpIn === 'HOLD' || ae.interpOut === 'HOLD';
    if (hasHold && !hasBez) {
      p.setInterpolationTypeAtKey(i + 1, AEB.interp(ae.interpIn), AEB.interp(ae.interpOut));
    }
  }
  for (i = 0; i < n; i++) {
    ae = keys[ord[i]].ae;
    if (!ae || !(ae.interpIn === 'BEZIER' || ae.interpOut === 'BEZIER')) {
      continue;
    }
    k = i + 1;
    setIn[i] = AEB.easeList(ctx, ae.easeIn, arity, info, state);
    setOut[i] = AEB.easeList(ctx, ae.easeOut, arity, info, state);
    p.setTemporalEaseAtKey(k, setIn[i], setOut[i]);
    if (ae.temporalContinuous === true) {
      // A new key reads false (p04), so true must be written. The flag alone copies the in speed over the out speed (p16 g), so
      // the ease goes on again after it, with the flag still true.
      p.setTemporalContinuousAtKey(k, true);
      p.setTemporalEaseAtKey(k, setIn[i], setOut[i]);
    } else if (ae.temporalContinuous === false) {
      p.setTemporalContinuousAtKey(k, false);
    }
    if (ae.interpIn === 'HOLD' || ae.interpOut === 'HOLD') {
      p.setInterpolationTypeAtKey(k, AEB.interp(ae.interpIn), AEB.interp(ae.interpOut));
    }
    if (ae.temporalAutoBezier === true) {
      p.setTemporalAutoBezierAtKey(k, true);
    }
  }
  if (dims) {
    for (i = 0; i < n; i++) {
      ae = keys[ord[i]].ae;
      if (!ae) {
        continue;
      }
      k = i + 1;
      if (ae.tanIn || ae.tanOut) {
        tanIn = AEB.padArray(ae.tanIn || [0, 0, 0], dims, 0);
        tanOut = AEB.padArray(ae.tanOut || [0, 0, 0], dims, 0);
        if (!AEB.sameVector(p.keyInSpatialTangent(k), tanIn) || !AEB.sameVector(p.keyOutSpatialTangent(k), tanOut)) {
          p.setSpatialTangentsAtKey(k, tanIn, tanOut);
        }
      }
      if (ae.spatialContinuous === false && p.keySpatialContinuous(k) !== false) {
        p.setSpatialContinuousAtKey(k, false);
      }
      if (typeof ae.spatialAutoBezier === 'boolean' && p.keySpatialAutoBezier(k) !== ae.spatialAutoBezier) {
        p.setSpatialAutoBezierAtKey(k, ae.spatialAutoBezier);
      }
    }
    for (i = 1; i < n - 1; i++) {
      ae = keys[ord[i]].ae;
      if (ae && ae.roving === true) {
        p.setRovingAtKey(i + 1, true);
      }
    }
  }
  AEB.readbackKeys(ctx, getProp, keys, info, setIn, setOut, times, ord);
};

// The native write of P3-12: an export's keys, in comp seconds, as After Effects reads them, on a live layer (the update's setKeys).
// The steps and their order are writeKeys'; nothing maps a time or scales a value. An expression on the track stays as it is: an
// update never writes or removes one (11.3).
// info: the caller's (97-update), with keepOne on Time Remap and convert on a text document.
AEB.writeNative = function (ctx, getProp, keys, info) {
  var p = getProp();
  info.asRead = true;
  info.scale = undefined;
  AEB.writeKeys(ctx, getProp, keys, info, AEB.pvtName(p.propertyValueType), String(p.matchName));
};

// Step 8. The count is also read right after setValuesAtTimes: every key index after it depends on the count, and two
// keys on one time collapse into one.
AEB.readbackCount = function (p, n, info) {
  if (p.numKeys !== n) {
    throw AEB.error('KEY_READBACK', AEB.matchPath(info.path || []) + ': ' + p.numKeys + ' keys after setValuesAtTimes, expected ' + n);
  }
};

// key: the key written at AE index i (from 0) of n.
AEB.isRoving = function (key, i, n, spatial) {
  var ae = key ? key.ae : null;
  return spatial && !!ae && ae.roving === true && i > 0 && i < n - 1;
};

// The types a key reads once written: LINEAR beside BEZIER stays BEZIER on both sides (step 6).
AEB.interpRead = function (ae, side) {
  var mine = side === 'in' ? ae.interpIn : ae.interpOut, other = side === 'in' ? ae.interpOut : ae.interpIn;
  return mine === 'LINEAR' && other === 'BEZIER' ? 'BEZIER' : mine;
};

// A HOLD in side moves nothing, the key before it already holds, so how AE reports it (p16 c) cannot fail a layer; the
// exit check still compares it.
AEB.readbackInterp = function (p, k, ae, path) {
  if (p.keyOutInterpolationType(k) !== AEB.interp(AEB.interpRead(ae, 'out')) ||
      (ae.interpIn !== 'HOLD' && p.keyInInterpolationType(k) !== AEB.interp(AEB.interpRead(ae, 'in')))) {
    throw AEB.error('KEY_READBACK', path + ': key ' + k + ' does not read ' + ae.interpIn + ' in, ' + ae.interpOut + ' out');
  }
};

// One side of a key against what was set, every entry. state keeps the speed warning to one per property.
AEB.readbackEase = function (ctx, got, set, side, k, info, state) {
  var path = AEB.matchPath(info.path || []), j;
  for (j = 0; j < set.length; j++) {
    if (Math.abs(got[j].influence - set[j].influence) > 1e-3) {
      throw AEB.error('KEY_READBACK', path + ': key ' + k + ' ' + side + ' influence reads ' + got[j].influence + ', set ' + set[j].influence);
    }
    if (Math.abs(got[j].speed - set[j].speed) > 1e-3 * Math.max(1, Math.abs(set[j].speed)) && !state.speedLogged) {
      state.speedLogged = true;
      AEB.warn(ctx, 'layer', 'EASE_SPEED_READBACK', info.layer, path + ': key ' + k + ' ' + side + ' speed reads ' + got[j].speed + ', set ' + set[j].speed);
    }
  }
};

// setIn and setOut, times and ord are by AE index (writeKeys); a time is held to what was written, frame-exact where the build wrote
// a whole frame on a layer not shifted, and to 1e-4 s otherwise, native writes included.
AEB.readbackKeys = function (ctx, getProp, keys, info, setIn, setOut, times, ord) {
  var p = getProp(), fps = info.fps, n = keys.length, i, k, ae, kt, t, want, path = AEB.matchPath(info.path || []), rov, state = {};
  var spatial = AEB.spatialDims(AEB.pvtName(p.propertyValueType)) > 0;
  AEB.readbackCount(p, n, info);
  for (i = 0; i < n; i++) {
    k = i + 1;
    ae = keys[ord[i]].ae;
    if (AEB.isRoving(keys[ord[i]], i, n, spatial)) {
      if (p.keyRoving(k) !== true) {
        throw AEB.error('KEY_READBACK', path + ': key ' + k + ' is not roving after setRovingAtKey');
      }
      if (info.rec) {
        rov = info.rec.rovingTimes || (info.rec.rovingTimes = {});
        if (!rov[path]) {
          rov[path] = [];
        }
        // read before 45-layer shifts the layer: recorded in composition seconds, as the exporter will read it
        rov[path].push((info.shift || 0) / fps + p.keyTime(k) / (typeof info.rate === 'number' && info.rate ? info.rate : 1));
      }
      continue;
    }
    kt = p.keyTime(k);
    t = keys[ord[i]].t;
    want = times[ord[i]];
    if (info.asRead !== true && t === Math.round(t) && !info.shift && (info.rate === undefined || info.rate === 1)) {
      if (Math.round(kt * fps) !== t) {
        throw AEB.error('KEY_READBACK', path + ': key ' + k + ' reads frame ' + (kt * fps) + ', expected ' + t);
      }
    } else if (Math.abs(kt - want) > 1e-4) {
      throw AEB.error('KEY_READBACK', path + ': key ' + k + ' reads ' + kt + ' s, expected ' + want);
    }
    if (!setOut || !ae || (ae.interpIn === 'LINEAR' && ae.interpOut === 'LINEAR')) {
      continue;
    }
    AEB.readbackInterp(p, k, ae, path);
    if (!setOut[i]) {
      continue;
    }
    if (ae.temporalAutoBezier === true) {
      if (p.keyTemporalAutoBezier(k) !== true) {
        throw AEB.error('KEY_READBACK', path + ': key ' + k + ' is not auto-Bezier after setTemporalAutoBezierAtKey');
      }
      continue;
    }
    if (AEB.interpRead(ae, 'in') === 'BEZIER') {
      AEB.readbackEase(ctx, p.keyInTemporalEase(k), setIn[i], 'in', k, info, state);
    }
    if (AEB.interpRead(ae, 'out') === 'BEZIER') {
      AEB.readbackEase(ctx, p.keyOutTemporalEase(k), setOut[i], 'out', k, info, state);
    }
  }
};
