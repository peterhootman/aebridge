// 50-shape: shape contents and masks, with one Shape routine for both kinds of path.
//
// Every property is addressed by matchName (the rows of src/ae/matchnames.json; the item kinds are the
// ITEM_GROUP table of src/ae/typed-map.ts). Contents are built iteratively with an explicit stack, in IR
// order, which is AE order (contents[0] is property index 1, drawn last). After every addProperty the item is
// re-fetched by its propertyIndex through a lazy locator, never through a reference held across a sibling
// insertion (measured p02).
// Paths: relative tangents, `closed`, vertices verbatim; ADBE Vector Shape Direction is written as the IR
// says and never used to reorder vertices (measured p12). Static paths may arrive as { ref } into defs.
// Dashes (measured p12): the Dashes group lists its seven children even when they are hidden, and setValue
// on a hidden one throws, so each Dash n, Gap n and the Offset is added with addProperty first and set
// through the returned object. Dash n and Gap n come from the flat list [dash1, gap1, dash2, gap2, ...] with
// an explicit (j - 1) % 2 (section 6.9: google's `j-1 % 2` mis-assigned every entry).
// Gradient paints (section 6.6, measured p02): Type, Start and End by setValue before the apply (measured to
// survive it, G2; keyed Start and End wait until after it), then Deselect All (47-select), n0 = comp.numLayers and
// g0 = Root Vectors numProperties, only the G-Fill or G-Stroke group selected,
// layer.applyPreset(presets/<sha>.ffx), Deselect All again, and both
// failure signatures checked: numLayers grew (nothing was selected, a new Shape Layer received the gradient) or
// numProperties grew (only the layer was selected, a new Group was appended). Everything else on the paint
// (blend, fill rule, Highlight Length and Angle, Opacity, width, caps, dashes) is set after the apply, since its
// survival was never measured. run.json.presets records n0, n1, g0, g1 and the time of every apply.
// A failure removes the stray layer or group, disables the paint (its Type, Start and End stay set, so applying
// the file by hand is all that is left), appends a solid Fill or Stroke of the first stop at the end of the
// paint's own group (after the group's IR items, so their indexes stay those of the IR), reports
// GRADIENT_PRESET_FAILED and adds the marker `needs-human: apply presets/<sha>.ffx ...` (section 6.4).
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.ROOT_VECTORS = 'ADBE Root Vectors Group';
AEB.VECTORS = 'ADBE Vectors Group';
AEB.GROUP_TRANSFORM = 'ADBE Vector Transform Group';
AEB.REPEATER_TRANSFORM = 'ADBE Vector Repeater Transform';
AEB.DASHES = 'ADBE Vector Stroke Dashes';

// 'ADBE Vector Blend Mode' integers by AE BlendingMode name (src/ir/enums.json `blendingMode`, the AEUX and
// Bodymovin table); names without a vector value are absent.
AEB.VECTOR_BLEND = {
  NORMAL: 1, DARKEN: 3, MULTIPLY: 4, COLOR_BURN: 5, LINEAR_BURN: 6, DARKER_COLOR: 7, LIGHTEN: 9, SCREEN: 10,
  COLOR_DODGE: 11, LINEAR_DODGE: 12, LIGHTER_COLOR: 13, OVERLAY: 15, SOFT_LIGHT: 16, HARD_LIGHT: 17,
  LINEAR_LIGHT: 18, VIVID_LIGHT: 19, PIN_LIGHT: 20, HARD_MIX: 21, DIFFERENCE: 23, EXCLUSION: 24, HUE: 26,
  SATURATION: 27, COLOR: 28, LUMINOSITY: 29
};

AEB.blendValue = function (name) {
  return AEB.has(AEB.VECTOR_BLEND, name) ? AEB.VECTOR_BLEND[name] : undefined;
};

// IR field to child matchName, per item kind. A third entry converts the IR value before the AE conversion.
AEB.SHAPE_ITEMS = {
  group: { mn: 'ADBE Vector Group', props: [] },
  path: {
    mn: 'ADBE Vector Shape - Group',
    props: [['direction', 'ADBE Vector Shape Direction'], ['path', 'ADBE Vector Shape']]
  },
  rect: {
    mn: 'ADBE Vector Shape - Rect',
    props: [['direction', 'ADBE Vector Shape Direction'], ['size', 'ADBE Vector Rect Size'],
      ['position', 'ADBE Vector Rect Position'], ['roundness', 'ADBE Vector Rect Roundness']]
  },
  ellipse: {
    mn: 'ADBE Vector Shape - Ellipse',
    props: [['direction', 'ADBE Vector Shape Direction'], ['size', 'ADBE Vector Ellipse Size'],
      ['position', 'ADBE Vector Ellipse Position']]
  },
  polystar: {
    mn: 'ADBE Vector Shape - Star',
    props: [['star', 'ADBE Vector Star Type', 'starType'], ['points', 'ADBE Vector Star Points'],
      ['position', 'ADBE Vector Star Position'], ['rotation', 'ADBE Vector Star Rotation'],
      ['innerRadius', 'ADBE Vector Star Inner Radius'], ['outerRadius', 'ADBE Vector Star Outer Radius'],
      ['innerRoundness', 'ADBE Vector Star Inner Roundess'], ['outerRoundness', 'ADBE Vector Star Outer Roundess']]
  },
  fill: {
    mn: 'ADBE Vector Graphic - Fill',
    props: [['blend', 'ADBE Vector Blend Mode', 'blend'], ['fillRule', 'ADBE Vector Fill Rule'],
      ['color', 'ADBE Vector Fill Color'], ['opacity', 'ADBE Vector Fill Opacity']]
  },
  // Miter Limit is written before Line Join: AE hides Miter Limit once the join is Round or Bevel, and setValue on a
  // hidden property throws (measured on AE 26.5, Phase 1 Feature Grid run). A new stroke starts at Miter.
  stroke: {
    mn: 'ADBE Vector Graphic - Stroke',
    props: [['blend', 'ADBE Vector Blend Mode', 'blend'], ['color', 'ADBE Vector Stroke Color'],
      ['opacity', 'ADBE Vector Stroke Opacity'], ['width', 'ADBE Vector Stroke Width'],
      ['cap', 'ADBE Vector Stroke Line Cap'], ['miterLimit', 'ADBE Vector Stroke Miter Limit'],
      ['join', 'ADBE Vector Stroke Line Join']],
    dashes: true
  },
  gradientFill: {
    mn: 'ADBE Vector Graphic - G-Fill',
    props: [['blend', 'ADBE Vector Blend Mode', 'blend'], ['fillRule', 'ADBE Vector Fill Rule'],
      ['type', 'ADBE Vector Grad Type', 'gradType'], ['start', 'ADBE Vector Grad Start Pt'],
      ['end', 'ADBE Vector Grad End Pt'], ['highlightLength', 'ADBE Vector Grad HiLite Length'],
      ['highlightAngle', 'ADBE Vector Grad HiLite Angle'], ['opacity', 'ADBE Vector Fill Opacity']],
    gradient: true
  },
  gradientStroke: {
    mn: 'ADBE Vector Graphic - G-Stroke',
    props: [['blend', 'ADBE Vector Blend Mode', 'blend'], ['type', 'ADBE Vector Grad Type', 'gradType'],
      ['start', 'ADBE Vector Grad Start Pt'], ['end', 'ADBE Vector Grad End Pt'],
      ['highlightLength', 'ADBE Vector Grad HiLite Length'], ['highlightAngle', 'ADBE Vector Grad HiLite Angle'],
      ['opacity', 'ADBE Vector Stroke Opacity'], ['width', 'ADBE Vector Stroke Width'],
      ['cap', 'ADBE Vector Stroke Line Cap'], ['miterLimit', 'ADBE Vector Stroke Miter Limit'],
      ['join', 'ADBE Vector Stroke Line Join']],
    gradient: true,
    dashes: true
  },
  merge: { mn: 'ADBE Vector Filter - Merge', props: [['mode', 'ADBE Vector Merge Type']] },
  trim: {
    mn: 'ADBE Vector Filter - Trim',
    props: [['start', 'ADBE Vector Trim Start'], ['end', 'ADBE Vector Trim End'],
      ['offset', 'ADBE Vector Trim Offset'], ['multiple', 'ADBE Vector Trim Type']]
  },
  roundCorners: { mn: 'ADBE Vector Filter - RC', props: [['radius', 'ADBE Vector RoundCorner Radius']] },
  offset: {
    mn: 'ADBE Vector Filter - Offset',
    props: [['amount', 'ADBE Vector Offset Amount'], ['miterLimit', 'ADBE Vector Offset Miter Limit'],
      ['join', 'ADBE Vector Offset Line Join']]
  },
  repeater: {
    mn: 'ADBE Vector Filter - Repeater',
    props: [['copies', 'ADBE Vector Repeater Copies'], ['offset', 'ADBE Vector Repeater Offset'],
      ['composite', 'ADBE Vector Repeater Order']]
  }
};

AEB.GROUP_TRANSFORM_PROPS = [['anchor', 'ADBE Vector Anchor'], ['position', 'ADBE Vector Position'],
  ['scale', 'ADBE Vector Scale'], ['rotation', 'ADBE Vector Rotation'], ['skew', 'ADBE Vector Skew'],
  ['skewAxis', 'ADBE Vector Skew Axis'], ['opacity', 'ADBE Vector Group Opacity']];

AEB.REPEATER_TRANSFORM_PROPS = [['anchor', 'ADBE Vector Repeater Anchor'], ['position', 'ADBE Vector Repeater Position'],
  ['scale', 'ADBE Vector Repeater Scale'], ['rotation', 'ADBE Vector Repeater Rotation'],
  ['startOpacity', 'ADBE Vector Repeater Opacity 1'], ['endOpacity', 'ADBE Vector Repeater Opacity 2']];

// Value converters named in the tables above; they run on static values and on every key value.
AEB.SHAPE_CONVERT = {
  starType: function (v) {
    return v === true ? 1 : (v === false ? 2 : v);
  },
  gradType: function (v) {
    return v === 'radial' ? 2 : (v === 'linear' ? 1 : v);
  },
  blend: function (v) {
    var n = AEB.blendValue(v);
    return n === undefined ? v : n;
  }
};

// An AE Shape from an IR BezierPath, or from { ref } into the payload's defs (section 6.3).
AEB.makeShape = function (ctx, v) {
  var p = v, s, i, verts = [], ins = [], outs = [];
  if (p && typeof p.ref === 'string') {
    p = ctx.defs[p.ref];
    if (!p) {
      throw AEB.error('PATH_REF_MISSING', 'defs has no path ' + v.ref);
    }
  }
  if (!p || !AEB.isArray(p.v)) {
    throw AEB.error('PATH_INVALID', 'a path value without vertices');
  }
  for (i = 0; i < p.v.length; i++) {
    verts.push([p.v[i][0], p.v[i][1]]);
    ins.push(p.i && p.i[i] ? [p.i[i][0], p.i[i][1]] : [0, 0]);
    outs.push(p.o && p.o[i] ? [p.o[i][0], p.o[i][1]] : [0, 0]);
  }
  s = new Shape();
  s.vertices = verts;
  s.inTangents = ins;
  s.outTangents = outs;
  s.closed = p.closed === true;
  return s;
};

// only: when given, a function(field, value) that says whether a field is written in this pass (the gradient paints
// write static Type, Start and End before the preset and the rest after it).
AEB.writeItemProps = function (ctx, layer, ipath, item, props, info, mpath, only) {
  var i, field, mn, conv, val;
  for (i = 0; i < props.length; i++) {
    field = props[i][0];
    mn = props[i][1];
    conv = props[i][2] ? AEB.SHAPE_CONVERT[props[i][2]] : null;
    if (!AEB.has(item, field)) {
      continue;
    }
    val = item[field];
    if (val === undefined || val === null || (only && !only(field, val))) {
      continue;
    }
    if (field === 'blend' && (val === 'NORMAL' || AEB.blendValue(val) === undefined)) {
      if (val !== 'NORMAL') {
        AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', info.layer, 'shape blend mode ' + val + ' has no ADBE Vector Blend Mode value; left at Normal');
      }
      continue;
    }
    ctx.step = 'shape ' + item.id + ' ' + mn;
    AEB.writeAnimated(ctx, AEB.locator(layer, ipath.concat([mn])), val,
      AEB.propInfo(info, mpath.concat([mn]), conv ? { convert: conv } : null));
  }
};

AEB.writeDashes = function (ctx, layer, ipath, item, info, mpath) {
  var flat = [], i, j, n, isGap, mn, added, dpath = ipath.concat([AEB.DASHES]);
  for (i = 0; i < item.dashes.length; i++) {
    flat.push(item.dashes[i].dash);
    if (item.dashes[i].gap !== undefined && item.dashes[i].gap !== null) {
      flat.push(item.dashes[i].gap);
    }
  }
  for (j = 1; j <= flat.length; j++) {
    isGap = ((j - 1) % 2) === 1;
    n = Math.floor((j - 1) / 2) + 1;
    if (n > 3) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', info.layer, 'stroke ' + item.id + ' has more than three dash pairs; AE stops at Dash 3');
      break;
    }
    mn = (isGap ? 'ADBE Vector Stroke Gap ' : 'ADBE Vector Stroke Dash ') + n;
    ctx.step = 'shape ' + item.id + ' ' + mn;
    added = AEB.resolve(layer, dpath).addProperty(mn);
    AEB.writeAnimated(ctx, AEB.heldGetter(added), flat[j - 1], AEB.propInfo(info, mpath.concat([AEB.DASHES, mn])));
  }
  ctx.step = 'shape ' + item.id + ' ADBE Vector Stroke Offset';
  added = AEB.resolve(layer, dpath).addProperty('ADBE Vector Stroke Offset');
  AEB.writeAnimated(ctx, AEB.heldGetter(added), item.dashOffset !== undefined ? item.dashOffset : { k: 0 },
    AEB.propInfo(info, mpath.concat([AEB.DASHES, 'ADBE Vector Stroke Offset'])));
};

// A getter for the object addProperty just returned (the dash rule of p12 sets values through it). It is
// used before any further sibling insertion, so the reference is still valid.
AEB.heldGetter = function (prop) {
  return function () {
    return prop;
  };
};

// Type, Start and End are written before the preset (static values measured to survive it, p02 G2); every other
// field after it, and so are keyed Start and End, since no probe has applied a preset over keys.
AEB.GRAD_PRE = { type: true, start: true, end: true };

AEB.gradPre = function (field, val) {
  return AEB.has(AEB.GRAD_PRE, field) && !AEB.isKeyed(val);
};

AEB.gradPost = function (field, val) {
  return !AEB.gradPre(field, val);
};

// The bundle-relative .ffx path of a preset sha: the BuildDoc's presets list, else the manifest's, else the
// asset list (an IR that names the preset by asset id), else null.
AEB.presetPath = function (ctx, ref) {
  var lists = [ctx.data && ctx.data.presets ? ctx.data.presets : [], ctx.manifest.presets || []], i, j, a;
  if (!ref) {
    return null;
  }
  for (j = 0; j < lists.length; j++) {
    for (i = 0; i < lists[j].length; i++) {
      if (lists[j][i] && lists[j][i].sha === ref && lists[j][i].file) {
        return String(lists[j][i].file);
      }
    }
  }
  a = ctx.assetById[ref];
  return a && a.path ? String(a.path) : null;
};

// The Layer.ids a comp holds, as the keys of an object.
AEB.layerIdSet = function (comp) {
  var out = {}, i;
  for (i = 1; i <= comp.numLayers; i++) {
    out[String(AEB.layerIdOf(comp.layer(i)))] = true;
  }
  return out;
};

// Removes the layers an apply made (the stray Shape Layer of the nothing-selected signature): those whose Layer.id `before`, the ids
// the comp held before the apply, does not hold, at most n of them. A layer that stood before the apply is never touched, so an update
// leaves the animator's layers alone: the rule this replaces walked from the bottom and removed the first layer the run had not made,
// which in an update is the animator's (P3-14, fake case E). Returns the number removed.
AEB.removeStrayLayers = function (ctx, comp, before, n) {
  var i, l, removed = 0;
  for (i = comp.numLayers; i >= 1 && removed < n; i--) {
    l = comp.layer(i);
    if (!AEB.has(before, String(AEB.layerIdOf(l)))) {
      l.remove();
      removed++;
    }
  }
  return removed;
};

// Steps 2 to 5 of the preset protocol for one gradient paint whose Type, Start and End are set. Returns null on
// success, else the reason (the caller runs the fallback).
AEB.applyGradientPreset = function (ctx, layer, ipath, item, info) {
  var comp = info.comp, rel = AEB.presetPath(ctx, item.preset), f, root, n0, g0, n1, g1, t0, why = null, applyErr = null, i, before;
  ctx.run.summary.presets++;
  if (!rel) {
    return 'the BuildDoc names no preset file for this paint';
  }
  try {
    f = AEB.childFile(ctx.bundle, rel);
  } catch (e0) {
    return AEB.errText(e0);
  }
  if (!f.exists) {
    return rel + ' is missing from the handoff folder';
  }
  t0 = AEB.now();
  if (!AEB.deselectAll(ctx, comp, info.token)) {
    return 'the selection of ' + comp.name + ' could not be cleared before the apply';
  }
  root = function () {
    return AEB.resolve(layer, [AEB.ROOT_VECTORS]).numProperties;
  };
  n0 = comp.numLayers;
  before = AEB.layerIdSet(comp);
  g0 = root();
  ctx.step = 'shape ' + item.id + ' preset';
  AEB.resolve(layer, ipath).selected = true;
  try {
    layer.applyPreset(f);
  } catch (e1) {
    applyErr = AEB.errText(e1);
  }
  AEB.deselectAll(ctx, comp, info.token);
  n1 = comp.numLayers;
  g1 = root();
  ctx.run.presets.push({ token: info.token, item: String(item.id), n0: n0, n1: n1, g0: g0, g1: g1, ms: AEB.now() - t0 });
  if (n1 > n0) {
    AEB.removeStrayLayers(ctx, comp, before, n1 - n0);
    why = 'nothing was selected at the apply: a new shape layer received the gradient (numLayers ' + n0 + ' -> ' + n1 + '; removed)';
  } else if (g1 > g0) {
    for (i = g1; i > g0; i--) {
      AEB.resolve(layer, [AEB.ROOT_VECTORS, i]).remove();
    }
    why = 'only the layer was selected at the apply: a new group was appended to its contents (numProperties ' + g0 + ' -> ' + g1 + '; removed)';
  } else if (applyErr !== null) {
    why = 'applyPreset threw: ' + applyErr;
  }
  return why;
};

// The fallback of section 6.4 for one paint, run when its group is complete: the paint is disabled and a solid
// paint of the first stop is appended to the same group.
AEB.gradientFallback = function (ctx, layer, groupPath, fb, info) {
  var item = fb.item, stroke = item.kind === 'gradientStroke', st = item.stops || {}, c0 = null, a0 = 1, i, added, idx, base, op, mpath;
  var paintMn = stroke ? 'ADBE Vector Graphic - Stroke' : 'ADBE Vector Graphic - Fill';
  var colorMn = stroke ? 'ADBE Vector Stroke Color' : 'ADBE Vector Fill Color', opacityMn = stroke ? 'ADBE Vector Stroke Opacity' : 'ADBE Vector Fill Opacity';
  ctx.step = 'shape ' + item.id + ' fallback';
  AEB.resolve(layer, fb.ipath).enabled = false;
  for (i = 0; st.color && i < st.color.length; i++) {
    if (c0 === null || st.color[i].pos < c0.pos) {
      c0 = st.color[i];
    }
  }
  for (i = 0, op = null; st.alpha && i < st.alpha.length; i++) {
    if (op === null || st.alpha[i].pos < op.pos) {
      op = st.alpha[i];
    }
  }
  if (op !== null && typeof op.a === 'number') {
    a0 = op.a;
  }
  added = AEB.resolve(layer, groupPath).addProperty(paintMn);
  idx = added.propertyIndex;
  added.name = String(item.name) + ' (first stop)';
  base = groupPath.concat([idx]);
  mpath = fb.mpath.slice(0, fb.mpath.length - 1).concat([paintMn + ':' + idx]);
  AEB.writeAnimated(ctx, AEB.locator(layer, base.concat([colorMn])), { k: c0 && c0.rgb ? c0.rgb : [0.5, 0.5, 0.5] },
    AEB.propInfo(info, mpath.concat([colorMn])));
  op = AEB.staticOf(item.opacity);
  AEB.writeAnimated(ctx, AEB.locator(layer, base.concat([opacityMn])), typeof op === 'number' ? { k: op * a0 } : item.opacity,
    AEB.propInfo(info, mpath.concat([opacityMn])));
  if (stroke) {
    AEB.writeItemProps(ctx, layer, base, item, [['width', 'ADBE Vector Stroke Width'], ['cap', 'ADBE Vector Stroke Line Cap'],
      ['miterLimit', 'ADBE Vector Stroke Miter Limit'], ['join', 'ADBE Vector Stroke Line Join']], info, mpath);
  } else if (item.fillRule !== undefined) {
    AEB.writeItemProps(ctx, layer, base, item, [['fillRule', 'ADBE Vector Fill Rule']], info, mpath);
  }
};

// Records a failed preset: summary, warning, marker, and the fallback queued on the group frame.
AEB.gradientFailed = function (ctx, item, info, why, frame, ipath, mpath) {
  var rel = AEB.presetPath(ctx, item.preset) || ('presets/' + (item.preset || 'unknown') + '.ffx');
  ctx.run.summary.presetFailures++;
  AEB.warn(ctx, 'preset', 'GRADIENT_PRESET_FAILED', info.layer, 'gradient ' + item.id + ' (' + item.name + '): ' + why +
    '; the paint is disabled and a solid paint of its first stop stands in; apply ' + rel + ' by hand');
  AEB.noteMarker(ctx, info.comp, info.fps, 'needs-human: apply ' + rel + ' to ' + info.layer.name + ' / ' + item.name +
    ', enable it and delete ' + item.name + ' (first stop)');
  frame.fallbacks.push({ item: item, ipath: ipath, mpath: mpath });
};

// A group frame is complete: run its queued gradient fallbacks (after the IR items, so their indexes hold).
AEB.closeFrame = function (ctx, layer, fr, info) {
  var i;
  for (i = 0; i < fr.fallbacks.length; i++) {
    try {
      AEB.gradientFallback(ctx, layer, fr.path, fr.fallbacks[i], info);
    } catch (e) {
      AEB.warn(ctx, 'preset', 'GRADIENT_PRESET_FAILED', info.layer, 'the stand-in paint for ' + fr.fallbacks[i].item.id + ' failed: ' + AEB.errText(e));
    }
  }
  fr.fallbacks = [];
};

AEB.buildContents = function (ctx, layer, L, info) {
  var stack = [{ path: [AEB.ROOT_VECTORS], mpath: [AEB.ROOT_VECTORS], items: L.contents || [], i: 0, fallbacks: [] }];
  var fr, item, spec, added, idx, ipath, mpath, xf, why;
  while (stack.length) {
    fr = stack[stack.length - 1];
    if (fr.i >= fr.items.length) {
      AEB.closeFrame(ctx, layer, fr, info);
      stack.pop();
      continue;
    }
    if (stack.length > ctx.limits.maxDepth) {
      throw AEB.error('DEPTH_LIMIT', 'shape groups nested deeper than runtime.maxDepth ' + ctx.limits.maxDepth);
    }
    item = fr.items[fr.i];
    fr.i++;
    spec = AEB.has(AEB.SHAPE_ITEMS, item.kind) ? AEB.SHAPE_ITEMS[item.kind] : null;
    if (!spec) {
      AEB.warn(ctx, 'layer', 'BUILD_FAILED_AT', L, 'unknown shape item kind ' + item.kind + ' (' + item.id + ')');
      continue;
    }
    ctx.step = 'shape ' + item.id + ' add';
    added = AEB.resolve(layer, fr.path).addProperty(spec.mn);
    idx = added.propertyIndex;
    added.name = String(item.name);
    ipath = fr.path.concat([idx]);
    mpath = fr.mpath.concat([spec.mn + ':' + idx]);
    if (spec.gradient) {
      AEB.writeItemProps(ctx, layer, ipath, item, spec.props, info, mpath, AEB.gradPre);
      why = AEB.applyGradientPreset(ctx, layer, ipath, item, info);
      if (why !== null) {
        AEB.gradientFailed(ctx, item, info, why, fr, ipath, mpath);
      }
      AEB.writeItemProps(ctx, layer, ipath, item, spec.props, info, mpath, AEB.gradPost);
    } else {
      AEB.writeItemProps(ctx, layer, ipath, item, spec.props, info, mpath);
    }
    if (spec.dashes && item.dashes && item.dashes.length) {
      AEB.writeDashes(ctx, layer, ipath, item, info, mpath);
    }
    if (item.kind === 'group' || item.kind === 'repeater') {
      xf = item.transform || {};
      AEB.writeItemProps(ctx, layer, ipath.concat([item.kind === 'group' ? AEB.GROUP_TRANSFORM : AEB.REPEATER_TRANSFORM]), xf,
        item.kind === 'group' ? AEB.GROUP_TRANSFORM_PROPS : AEB.REPEATER_TRANSFORM_PROPS, info,
        mpath.concat([item.kind === 'group' ? AEB.GROUP_TRANSFORM : AEB.REPEATER_TRANSFORM]));
    }
    if (item.kind === 'group' && item.blend && item.blend !== 'NORMAL') {
      AEB.writeItemProps(ctx, layer, ipath, item, [['blend', 'ADBE Vector Blend Mode', 'blend']], info, mpath);
    }
    if (item.enabled === false) {
      AEB.resolve(layer, ipath).enabled = false;
    }
    if (item.kind === 'group') {
      stack.push({ path: ipath.concat([AEB.VECTORS]), mpath: mpath.concat([AEB.VECTORS]), items: item.items || [], i: 0, fallbacks: [] });
    }
  }
};

// Masks: a shape layer's masks live in the shape's own space (measured p12), the same space as the IR path.
AEB.buildMasks = function (ctx, layer, L, info) {
  var i, m, atom, idx, path, mpath, mode;
  for (i = 0; i < L.masks.length; i++) {
    m = L.masks[i];
    ctx.step = 'mask ' + m.id;
    atom = AEB.resolve(layer, ['ADBE Mask Parade']).addProperty('ADBE Mask Atom');
    idx = atom.propertyIndex;
    atom.name = String(m.name);
    mode = AEB.enumValue('MaskMode', m.mode || 'ADD');
    if (mode !== undefined) {
      atom.maskMode = mode;
    }
    atom.inverted = m.inverted === true;
    path = ['ADBE Mask Parade', idx];
    mpath = ['ADBE Mask Parade', 'ADBE Mask Atom:' + idx];
    AEB.writeAnimated(ctx, AEB.locator(layer, path.concat(['ADBE Mask Shape'])), m.path, AEB.propInfo(info, mpath.concat(['ADBE Mask Shape'])));
    if (m.opacity !== undefined) {
      AEB.writeAnimated(ctx, AEB.locator(layer, path.concat(['ADBE Mask Opacity'])), m.opacity, AEB.propInfo(info, mpath.concat(['ADBE Mask Opacity'])));
    }
    if (m.feather !== undefined) {
      AEB.writeAnimated(ctx, AEB.locator(layer, path.concat(['ADBE Mask Feather'])), m.feather, AEB.propInfo(info, mpath.concat(['ADBE Mask Feather'])));
    }
    if (m.expansion !== undefined) {
      AEB.writeAnimated(ctx, AEB.locator(layer, path.concat(['ADBE Mask Offset'])), m.expansion, AEB.propInfo(info, mpath.concat(['ADBE Mask Offset'])));
    }
    if (m.locked === true) {
      AEB.resolve(layer, path).locked = true;
    }
  }
};
