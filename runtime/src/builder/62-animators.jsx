// 62-animators: text animators with range selectors (ruling P2-25; matchNames measured p06, src/ae/matchnames.json).
//
// 45-layer calls this once, after the text placement, so keyed tracking cannot disturb the baseline readback.
// Order, per IR animator, the one p06 ran: addProperty the animator on ADBE Text Animators, then its selectors on ADBE
// Text Selectors, then its properties on ADBE Text Animator Properties, in p06's order. The animator and each selector
// are re-fetched by propertyIndex through a lazy locator after their addProperty (6.2). ADBE Text Animator Properties is a
// named group that lists all 103 properties from the start, in AE's own order: addProperty only un-hides the one it names,
// in any order, twice without complaint, and a held reference survives it (measured p16 f, p17 e_props). Until then
// setValue on one throws the hidden-property error. Tracking Type is not addable, it arrives with Tracking Amount (p06).
// A selector writes its Advanced values first and Units before the triple: only the triple Units names is written, ADBE
// Text Percent Start, End, Offset for units 1 and ADBE Text Index Start, End, Offset for units 2, the other one throwing the
// hidden-property error (measured p16 f). A static value equal to the default p06 measured is left alone, so the
// full-range selector of P2-25 touches nothing it need not.
// Values are AE's: tracking px added between characters, at any font size (measured p17 d_tracking), opacity the target at
// full selection, position an offset (P2-25). Keys go through AEB.writeAnimated, the call order of 6.5 with the arities of
// the live propertyValueType, and they behave like any key of that type (measured p16 f, p17 j: a negative speed stands on
// Tracking and Scale 3D, and is clamped to 0 on Position 3D and Fill Color).
// A failure is TEXT_ANIMATOR_FAILED plus layers[token].failed: it is rethrown, so the layer's containment in 45-layer
// records it and the rest of the build goes on.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.ANIMATORS = 'ADBE Text Animators';
AEB.ANIMATOR = 'ADBE Text Animator';
AEB.SELECTORS = 'ADBE Text Selectors';
AEB.SELECTOR = 'ADBE Text Selector';
AEB.RANGE_ADVANCED = 'ADBE Text Range Advanced';
AEB.ANIMATOR_PROPERTIES = 'ADBE Text Animator Properties';

// IR field to matchName, in the order p06 added them.
AEB.ANIMATOR_PROPS = [['position', 'ADBE Text Position 3D'], ['scale', 'ADBE Text Scale 3D'], ['rotation', 'ADBE Text Rotation'],
  ['opacity', 'ADBE Text Opacity'], ['fillColor', 'ADBE Text Fill Color'], ['strokeWidth', 'ADBE Text Stroke Width'],
  ['tracking', 'ADBE Text Tracking Amount'], ['lineSpacing', 'ADBE Text Line Spacing']];

// Field, matchName and the default p06 read. Units first: it decides which triple exists for the writes after it.
AEB.SELECTOR_ADVANCED = [['units', 'ADBE Text Range Units', 1], ['basedOn', 'ADBE Text Range Type2', 1],
  ['mode', 'ADBE Text Selector Mode', 1], ['shape', 'ADBE Text Range Shape', 1]];

AEB.SELECTOR_PERCENT = [['start', 'ADBE Text Percent Start', 0], ['end', 'ADBE Text Percent End', 100],
  ['offset', 'ADBE Text Percent Offset', 0]];

AEB.SELECTOR_INDEX = [['start', 'ADBE Text Index Start', 0], ['end', 'ADBE Text Index End', 0],
  ['offset', 'ADBE Text Index Offset', 0]];

AEB.isDefaultValue = function (anim, def) {
  return AEB.staticOf(anim) === def && !(anim && typeof anim === 'object' && typeof anim.expression === 'string' && anim.expression.length);
};

// Writes rows [field, matchName, default] of one IR object to the children of path.
AEB.writeSelectorRows = function (ctx, layer, sel, rows, path, mpath, info) {
  var i, v, mn;
  for (i = 0; i < rows.length; i++) {
    v = sel[rows[i][0]];
    mn = rows[i][1];
    if (v === undefined || v === null || AEB.isDefaultValue(v, rows[i][2])) {
      continue;
    }
    ctx.step = 'text animator ' + mn;
    AEB.writeAnimated(ctx, AEB.locator(layer, path.concat([mn])), v, AEB.propInfo(info, mpath.concat([mn])));
  }
};

AEB.writeSelector = function (ctx, layer, sel, base, mbase, info) {
  var path = base.concat([AEB.SELECTORS]), added, idx, sp, mp;
  ctx.step = 'text animator selector';
  added = AEB.resolve(layer, path).addProperty(AEB.SELECTOR);
  idx = added.propertyIndex;
  sp = path.concat([idx]);
  mp = mbase.concat([AEB.SELECTORS, AEB.SELECTOR + ':' + idx]);
  AEB.writeSelectorRows(ctx, layer, sel, AEB.SELECTOR_ADVANCED, sp.concat([AEB.RANGE_ADVANCED]), mp.concat([AEB.RANGE_ADVANCED]), info);
  AEB.writeSelectorRows(ctx, layer, sel, sel.units === 2 ? AEB.SELECTOR_INDEX : AEB.SELECTOR_PERCENT, sp, mp, info);
};

AEB.writeAnimator = function (ctx, layer, an, info) {
  var added, idx, base, mbase, i, field, mn, path = [AEB.TEXT_PROPS, AEB.ANIMATORS];
  ctx.step = 'text animator ' + an.name;
  added = AEB.resolve(layer, path).addProperty(AEB.ANIMATOR);
  idx = added.propertyIndex;
  added.name = String(an.name);
  base = path.concat([idx]);
  mbase = path.concat([AEB.ANIMATOR + ':' + idx]);
  for (i = 0; an.selectors && i < an.selectors.length; i++) {
    AEB.writeSelector(ctx, layer, an.selectors[i], base, mbase, info);
  }
  for (i = 0; i < AEB.ANIMATOR_PROPS.length; i++) {
    field = AEB.ANIMATOR_PROPS[i][0];
    mn = AEB.ANIMATOR_PROPS[i][1];
    if (!an.props || !AEB.has(an.props, field) || an.props[field] === undefined || an.props[field] === null) {
      continue;
    }
    ctx.step = 'text animator ' + mn;
    AEB.resolve(layer, base.concat([AEB.ANIMATOR_PROPERTIES])).addProperty(mn);
    AEB.writeAnimated(ctx, AEB.locator(layer, base.concat([AEB.ANIMATOR_PROPERTIES, mn])), an.props[field],
      AEB.propInfo(info, mbase.concat([AEB.ANIMATOR_PROPERTIES, mn])));
  }
};

AEB.writeAnimators = function (ctx, layer, L, info) {
  var i;
  try {
    for (i = 0; i < L.animators.length; i++) {
      AEB.writeAnimator(ctx, layer, L.animators[i], info);
    }
  } catch (e) {
    AEB.warn(ctx, 'text', 'TEXT_ANIMATOR_FAILED', L, ctx.step + ': ' + AEB.errText(e));
    throw e;
  }
};
