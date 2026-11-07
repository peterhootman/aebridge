// 30-props (exporter): the property tree of one layer, by matchName, with an explicit stack.
//
// What is exported (section 11.1): the 2D transform (Anchor Point, Position or the separated Position_0 and
// Position_1, Scale, Rotation, Opacity), shape contents in full (groups, paths, parametric shapes, paints
// with gradient Type, Start, End, Highlight and Opacity, operators, dashes), masks, effects (without their
// compositing-options groups), the layer styles a layer holds, on or off, the text document and text animators, and Time
// Remapping when it is enabled, and the layer markers as the 'ADBE Marker' leaf (type Custom, value = the
// marker list in seconds). 3D-only transform members, Material, Geometry and Audio options, a shape group's Materials, the text path
// and more-options groups, an effect's compositing options and masks and a style never applied are left out: the IR does not model
// them, and ExportDoc.filtered counts them by filter, with `modified` for those that read changed, so a human's work there does not
// vanish with no row (P3-24). The root group carries the layer's `enabled` switch, like src/build/expected.ts.
// Values are AE-native (RawProperty, section 3.2): arrays as AE reports them, SHAPE as { closed, v, i, o },
// TEXT_DOCUMENT as an object of TextDocument attributes (50-text), LAYER_INDEX as the referenced layer's
// token, MASK_INDEX as the mask's name. ADBE Vector Grad Colors is NO_VALUE (measured p02): it is exported
// with its keys' times only, and its stops are recovered from the saved .aep in Node.
// Mask Atom attributes (maskMode, inverted, locked, and rotoBezier, maskFeatherFalloff and maskMotionBlur where they differ from AE's default) are not properties:
// they go out as `attrs` on the Mask Atom group, or a human change to them would be lost with no row (P3-17, P3-39). A mask's color cycles, so it has no default to
// be held to and stays out. A config with groupAttrs: false leaves them out.
// ADBE Text Animator Properties lists all 103 properties from the moment the animator exists, a named group whose count
// never moves (measured p16 f), and addProperty only un-hides the one it names. canSetExpression is the one attribute that
// tells them apart: true on an added property, false on the rest and on Tracking Type (p17 e_props; enabled, active, elided,
// isModified and canAddProperty all read the same). So only those go out, or every animator would add 103 leaves.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.X.TOP = {
  'ADBE Transform Group': 'transform',
  'ADBE Root Vectors Group': 'all',
  'ADBE Mask Parade': 'all',
  'ADBE Effect Parade': 'effects',
  'ADBE Layer Styles': 'styles',
  'ADBE Text Properties': 'text',
  'ADBE Time Remapping': 'timeRemap'
};

AEB.X.TRANSFORM_KEEP = {
  'ADBE Anchor Point': 1,
  'ADBE Position': 1,
  'ADBE Position_0': 1,
  'ADBE Position_1': 1,
  'ADBE Scale': 1,
  'ADBE Rotate Z': 1,
  'ADBE Opacity': 1
};

AEB.X.TEXT_KEEP = { 'ADBE Text Document': 1, 'ADBE Text Animators': 1 };
AEB.X.EFFECT_SKIP = { 'ADBE Effect Built In Params': 1, 'ADBE Effect Mask Parade': 1 };

AEB.X.TYPE_NAMES = {
  NO_VALUE: 'NoValue', ThreeD_SPATIAL: 'ThreeDSpatial', ThreeD: 'ThreeD', TwoD_SPATIAL: 'TwoDSpatial', TwoD: 'TwoD',
  OneD: 'OneD', COLOR: 'Color', CUSTOM_VALUE: 'Custom', MARKER: 'Custom', LAYER_INDEX: 'LayerIndex',
  MASK_INDEX: 'MaskIndex', SHAPE: 'Shape', TEXT_DOCUMENT: 'TextDocument'
};

AEB.X.MATERIALS = 'ADBE Vector Materials Group';

// A layer style that stands on the layer, on or off: all eleven groups stand on every layer from the start, enabled false, and canSetEnabled is what tells one a human
// switched off from one that was never applied (p48), so a style off goes out with enabled false and is no style gone.
AEB.X.applied = function (p) {
  return p.enabled === true || p.canSetEnabled === true;
};

AEB.X.isLeaf = function (p) {
  try {
    return p.propertyType === PropertyType.PROPERTY;
  } catch (e) {
    return false;
  }
};

// The filter that leaves a child out, given the top-level group it lives under and its depth below it: null when it is exported, '' when
// no human put it there and nothing is counted (a Position beside its separated axes, an animator's 103 listed properties).
AEB.X.leftOut = function (fr, p, separated) {
  var mn = String(p.matchName), kept;
  if (fr.mode === 'transform') {
    if (mn === 'ADBE Position') {
      return separated ? '' : null;
    }
    if (mn === 'ADBE Position_0' || mn === 'ADBE Position_1') {
      return separated ? null : '';
    }
    return AEB.X.has(AEB.X.TRANSFORM_KEEP, mn) ? null : 'transform';
  }
  if (mn === AEB.X.MATERIALS) {
    return 'materials';
  }
  if (fr.mode === 'text' && fr.depth === 1) {
    return AEB.X.has(AEB.X.TEXT_KEEP, mn) ? null : 'text';
  }
  if (fr.mode === 'text' && String(fr.src.matchName) === 'ADBE Text Animator Properties') {
    try {
      return p.canSetExpression === true ? null : '';
    } catch (e0) {
      return '';
    }
  }
  if (fr.mode === 'effects' && fr.depth === 2 && AEB.X.has(AEB.X.EFFECT_SKIP, mn)) {
    return mn === 'ADBE Effect Mask Parade' ? 'effectMasks' : 'compositing';
  }
  if (fr.mode === 'styles' && fr.depth === 1) {
    try {
      kept = AEB.X.applied(p) && !AEB.X.isLeaf(p) && mn !== 'ADBE Blend Options Group';
    } catch (e) {
      kept = false;
    }
    return kept ? null : 'styles';
  }
  return null;
};

// One property a filter left out, as a count.
AEB.X.noteFiltered = function (ctx, why, p) {
  ctx.filtered[why] = (AEB.X.has(ctx.filtered, why) ? ctx.filtered[why] : 0) + 1;
  try {
    if (p.isModified === true) {
      ctx.filtered.modified = (AEB.X.has(ctx.filtered, 'modified') ? ctx.filtered.modified : 0) + 1;
    }
  } catch (e) {
    // a group with no such attribute
  }
};

AEB.X.group = function (ctx, p) {
  var g = { mn: String(p.matchName), name: String(p.name), children: [] };
  try {
    g.enabled = p.enabled === true;
  } catch (e) {
    // groups without a switch
  }
  if (ctx.groupAttrs === true && g.mn === 'ADBE Mask Atom') {
    g.attrs = {};
    try {
      g.attrs.maskMode = AEB.X.enumName('MaskMode', p.maskMode);
    } catch (e1) {
      // unreadable
    }
    try {
      g.attrs.inverted = p.inverted === true;
    } catch (e2) {
      // unreadable
    }
    try {
      g.attrs.locked = p.locked === true;
    } catch (e3) {
      // unreadable
    }
    AEB.X.differing(p, AEB.X.ATTRS.mask, g.attrs);
  }
  return g;
};

AEB.X.readProps = function (ctx, layer) {
  var root = { mn: String(layer.matchName), name: String(layer.name), enabled: true, children: [] };
  var stack = [], i, n, p, mode, g, fr, separated = false, max = ctx.maxDepth, markers, why;
  try {
    root.enabled = layer.enabled === true;
  } catch (e0) {
    root.enabled = true;
  }
  try {
    markers = AEB.X.readMarkers(layer.property('ADBE Marker'));
    if (markers.length) {
      root.children.push({ mn: 'ADBE Marker', type: 'Custom', value: markers });
    }
  } catch (e1) {
    // a layer without markers
  }
  try {
    separated = layer.property('ADBE Transform Group').property('ADBE Position').dimensionsSeparated === true;
  } catch (e) {
    separated = false;
  }
  n = layer.numProperties;
  for (i = 1; i <= n; i++) {
    p = layer.property(i);
    mode = AEB.X.has(AEB.X.TOP, String(p.matchName)) ? AEB.X.TOP[String(p.matchName)] : null;
    if (!mode) {
      if (String(p.matchName) !== 'ADBE Marker') {
        AEB.X.noteFiltered(ctx, 'layer', p);
      }
      continue;
    }
    if (mode === 'timeRemap') {
      try {
        if (layer.timeRemapEnabled === true) {
          root.children.push(AEB.X.readProp(ctx, p, layer));
        }
      } catch (e2) {
        // not an AV layer
      }
      continue;
    }
    if (AEB.X.isLeaf(p)) {
      root.children.push(AEB.X.readProp(ctx, p, layer));
      continue;
    }
    if (mode === 'styles') {
      try {
        if (!AEB.X.applied(p)) {
          continue;
        }
      } catch (e3) {
        continue;
      }
    }
    g = AEB.X.group(ctx, p);
    root.children.push(g);
    stack.push({ src: p, out: g, i: 1, mode: mode, depth: 1 });
  }
  while (stack.length) {
    fr = stack[stack.length - 1];
    if (fr.i > fr.src.numProperties) {
      stack.pop();
      continue;
    }
    p = fr.src.property(fr.i);
    fr.i++;
    if (!p) {
      continue;
    }
    why = AEB.X.leftOut(fr, p, separated);
    if (why !== null) {
      if (why !== '') {
        AEB.X.noteFiltered(ctx, why, p);
      }
      continue;
    }
    if (AEB.X.isLeaf(p)) {
      fr.out.children.push(AEB.X.readProp(ctx, p, layer));
    } else {
      if (stack.length >= max) {
        ctx.notes.push('property tree of ' + layer.name + ' deeper than ' + max + '; truncated at ' + p.matchName);
        continue;
      }
      g = AEB.X.group(ctx, p);
      fr.out.children.push(g);
      stack.push({ src: p, out: g, i: 1, mode: fr.mode, depth: fr.depth + 1 });
    }
  }
  return root;
};

AEB.X.pvt = function (p) {
  try {
    return AEB.X.enumName('PropertyValueType', p.propertyValueType);
  } catch (e) {
    return 'CUSTOM_VALUE';
  }
};

AEB.X.shapeOut = function (s) {
  return { closed: s.closed === true, v: AEB.X.copy(s.vertices), i: AEB.X.copy(s.inTangents), o: AEB.X.copy(s.outTangents) };
};

// One value in AE-native form for the property's value type.
AEB.X.value = function (ctx, v, pvtName, layer) {
  var target;
  if (pvtName === 'SHAPE') {
    return AEB.X.shapeOut(v);
  }
  if (pvtName === 'TEXT_DOCUMENT') {
    return AEB.X.textOut(ctx, v);
  }
  if (pvtName === 'LAYER_INDEX') {
    if (!v) {
      return null;
    }
    return ctx.currentTokens && ctx.currentTokens[v] ? ctx.currentTokens[v] : v;
  }
  if (pvtName === 'MASK_INDEX') {
    if (!v) {
      return null;
    }
    try {
      target = layer.property('ADBE Mask Parade').property(v);
      return target ? String(target.name) : v;
    } catch (e) {
      return v;
    }
  }
  return AEB.X.copy(v);
};

AEB.X.readProp = function (ctx, p, layer) {
  var pvtName = AEB.X.pvt(p), out = { mn: String(p.matchName), type: AEB.X.has(AEB.X.TYPE_NAMES, pvtName) ? AEB.X.TYPE_NAMES[pvtName] : 'Custom' };
  var nk = 0, k, played, expression = null, v;
  try {
    nk = p.numKeys;
  } catch (e) {
    nk = 0;
  }
  if (pvtName === 'NO_VALUE' || pvtName === 'CUSTOM_VALUE' || pvtName === 'MARKER') {
    if (nk > 0) {
      out.keys = [];
      for (k = 1; k <= nk; k++) {
        out.keys.push({ t: p.keyTime(k), v: null });
      }
    } else if (pvtName === 'NO_VALUE') {
      // no readable value (Grad Colors, measured p02): written as null, the form 11.1 names (`stops: null`)
      out.value = null;
    }
    return out;
  }
  try {
    if (p.expression) {
      if (p.expressionEnabled === true) {
        expression = String(p.expression);
      } else {
        out.expressionOff = String(p.expression);
      }
    }
  } catch (e3) {
    // properties that cannot carry an expression
  }
  if (nk > 0) {
    out.keys = AEB.X.readKeys(ctx, p, pvtName, layer);
    played = AEB.X.readPlayed(ctx, p, pvtName, layer);
    if (played) {
      out.played = played;
    }
  } else {
    try {
      // `value` is the value after the expression, and a leaf holds what is under it, as a key and a reading do (L-49, L-61)
      out.value = AEB.X.value(ctx, expression === null ? p.value : p.valueAtTime(0, true), pvtName, layer);
    } catch (e2) {
      ctx.notes.push(out.mn + ' on ' + layer.name + ': ' + AEB.X.errText(e2));
    }
  }
  if (expression !== null) {
    out.expression = expression;
    v = AEB.X.expressionError(p);
    if (v !== '') {
      out.expressionError = v;
    }
  }
  ctx.propCount++;
  return out;
};

// What AE says of an enabled expression once it has run: '' where it runs, AE's text where it fails (p55: an expression naming a layer a comp delete took
// reads expressionEnabled true and 'Expression disabled. Error at line 1 ...'). It is evaluated first, at the comp's time 0, under the export's
// beginSuppressDialogs (99-main.jsx), so the text is this run's and no error dialog stops the export; a read that throws says nothing.
AEB.X.expressionError = function (p) {
  var s = '';
  try {
    p.valueAtTime(0, false);
  } catch (e) {
    // the error is read below
  }
  try {
    s = p.expressionError;
  } catch (e2) {
    return '';
  }
  return typeof s === 'string' ? s : (s === null || s === undefined ? '' : String(s));
};
