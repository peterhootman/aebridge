// 60-text: text layers, the font cascade and the first-baseline placement (sections 6.2 and 10.13).
//
// Factory: addBoxText([w, h], text) for box text (the two-argument form, measured p03) and addText(text) for
// point text. Application order (measured p03 for the first setValue and the placement; the run pass is
// verified in scottlaren's source and not yet measured on 26.5):
//   1. textDoc.text first;
//   2. on 24.0+ every style member of AEB.TEXT_DEFAULTS (59-text-defaults.jsx) at AE's default, then the document
//      attributes, which win where the two meet, with autoLeading = false written next to the explicit leading
//      (setting leading turns autoLeading off, measured; the runtime writes both). A new text layer takes the
//      Character and Paragraph panels for every member a script leaves alone (p49), so a build leaves none;
//      setText on a layer that stands never comes here (97-update.jsx), since it writes only what changed;
//   3. exactly one complete setValue(textDoc);
//   4. on 24.3+, each run in a second pass: re-read the document, characterRange(start, end) on the copy,
//      assign the run's attributes, setValue again; never a second setValue(string).
// Placement: one rule for every text layer, the anchor is the first baseline at the justification point and
// position is the Figma target of that point. Point text keeps anchor [0, 0] (its origin is the first
// baseline, measured). Box text is centred on the anchor (boxTextPos = [-w/2, -h/2], measured), so the
// anchor is [jx, -h/2 + firstBaselineFromTop] with jx = -w/2, 0 or +w/2 by justification. On 24.6+ with TOP
// alignment boxFirstBaselineAlignmentMinimum pins the first baseline at predicted.firstBaselineFromTop (an
// absolute offset from the box top, measured p03) and baselineLocs is only a check; otherwise the anchor's y
// is seeded from AE's own hang (predicted.aeFirstBaselineFromTop) and corrected from baselineLocs[1].
// composedLineCount and baselineLocs go to run.json. The box size is taken from TextDocument.box.size as the
// AE box (the importer includes the fixed-box safety extension of 10.13 there).
// Version-gated members (fontCapsOption and getFontsByPostScriptName 24.0, characterRange 24.3, the box
// alignment members and freezeSyncSubstitutedFonts 24.6) are reached through caps checks plus typeof or
// bracket access only (runtime/ts-exceptions.md).
// Conservative mode (no measured calibration entry, 6.7): the box alignment members (vertical alignment, the
// first-baseline pin, auto-fit) are measured on 26.5-mac only, so they are not written; every box is placed by
// the readback solve instead (TEXT_BASELINE_READBACK), which needs nothing but baselineLocs. options.assumeDefaults
// writes them anyway.
// Fonts: a missing face (Inter on this Mac, for one) is never silent. The PostScript name is still set, so AE
// keeps it and resolves it once the face is installed, and the layer reports FONT_SUBSTITUTED with the
// candidates tried; the fonts of styled runs are checked the same way. summary.substitutedFonts counts layers.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.TEXT_PROPS = 'ADBE Text Properties';
AEB.TEXT_DOC = 'ADBE Text Document';
AEB.JUSTIFICATION = ['LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT',
  'FULL_JUSTIFY_LASTLINE_RIGHT', 'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL'];
AEB.CAPS = { NORMAL: 'FONT_NORMAL_CAPS', ALL: 'FONT_ALL_CAPS', SMALL: 'FONT_SMALL_CAPS' };
// The IR's box.autoFit to BoxAutoFitPolicy, each tried in turn: HEIGHT is Figma's auto height, HEIGHT_CURSOR on 24.6 and later, and the two other policies
// are a human's, kept by their own names through the round trip (the exporter's AEB.X.AUTOFIT_NAMES is this table backwards).
AEB.AUTOFIT = { NONE: ['NONE'], HEIGHT: ['HEIGHT', 'HEIGHT_CURSOR'], HEIGHT_PRECISE_BOUNDS: ['HEIGHT_PRECISE_BOUNDS'], HEIGHT_BASELINE: ['HEIGHT_BASELINE'] };

AEB.textFirstDoc = function (L) {
  var d = L.doc;
  if (d && AEB.isArray(d.keys)) {
    return d.keys[0].v;
  }
  if (d && AEB.has(d, 'k')) {
    return d.k;
  }
  return d;
};

AEB.textDocProp = function (layer) {
  return layer.property(AEB.TEXT_PROPS).property(AEB.TEXT_DOC);
};

// Freezes Adobe Fonts sync before the first text layer on 24.6+ (restored in 95-finalize).
AEB.fontSyncFreeze = function (ctx) {
  if (ctx.fontSyncDone) {
    return;
  }
  ctx.fontSyncDone = true;
  if (!ctx.caps.freezeSync) {
    return;
  }
  try {
    if (app.fonts && typeof app.fonts['freezeSyncSubstitutedFonts'] === 'boolean') {
      ctx.fontSyncPrev = app.fonts['freezeSyncSubstitutedFonts'];
      app.fonts['freezeSyncSubstitutedFonts'] = true;
      ctx.run.fontSync = { frozen: true, restored: false };
      AEB.warn(ctx, 'font', 'FONT_SYNC_FROZEN', null, 'Adobe Fonts sync frozen for the build (was ' + ctx.fontSyncPrev + ')');
    }
  } catch (e) {
    AEB.warn(ctx, 'font', 'FONT_SYNC_FROZEN', null, 'could not freeze font sync: ' + AEB.errText(e));
  }
};

AEB.textCreate = function (ctx, comp, L) {
  var d = AEB.textFirstDoc(L);
  AEB.fontSyncFreeze(ctx);
  if (d.box && d.box.size) {
    return comp.layers.addBoxText([Math.max(1, d.box.size[0]), Math.max(1, d.box.size[1])], String(d.text));
  }
  return comp.layers.addText(String(d.text));
};

// The ordered PostScript candidates of a FontRef: FontRef.resolved.candidates (PostScript name, family-style
// key, normalized key, SF Pro alias) when the importer resolved the font, else the PostScript name and a
// family-style guess.
AEB.fontCandidates = function (ref) {
  var out = [], seen = {}, i, add = function (s) {
    if (s && !AEB.has(seen, String(s))) {
      seen[String(s)] = true;
      out.push(String(s));
    }
  };
  if (!ref) {
    return out;
  }
  if (ref.resolved) {
    for (i = 0; ref.resolved.candidates && i < ref.resolved.candidates.length; i++) {
      add(ref.resolved.candidates[i]);
    }
    add(ref.resolved.psName);
  }
  add(ref.postScriptName);
  if (ref.family) {
    add(String(ref.family).replace(/\s+/g, '') + '-' + String(ref.style || 'Regular').replace(/\s+/g, ''));
  }
  return out;
};

// The font cascade of section 6.2: getFontsByPostScriptName over the candidates on 24.0+, the first hit that
// is not a substitute is 'found', a hit that is a substitute is 'substitute', no hit is 'missing'; below
// 24.0 the status is 'unknown'. Returns the run.json font record (isSubstitute is filled after setValue).
AEB.fontPick = function (ctx, fontId) {
  var key = 'f:' + String(fontId), c, rec;
  if (!ctx.fontPicks) {
    ctx.fontPicks = {};
  }
  if (!AEB.has(ctx.fontPicks, key)) {
    ctx.fontPicks[key] = AEB.fontLookup(ctx, fontId);
  }
  c = ctx.fontPicks[key];
  // a fresh record per layer: isSubstitute and the status are completed from that layer's own readback
  rec = { name: c.name, status: c.status, isSubstitute: c.isSubstitute, candidates: c.candidates.slice(0) };
  if (c.chosen !== undefined) {
    rec.chosen = c.chosen;
  }
  return rec;
};

AEB.fontLookup = function (ctx, fontId) {
  var ref = ctx.fontById[fontId], cands = AEB.fontCandidates(ref), rec, i, list, sub = null;
  rec = { name: cands.length ? cands[0] : '', status: 'unknown', isSubstitute: false, candidates: cands };
  if (!cands.length) {
    rec.status = 'missing';
    return rec;
  }
  if (!ctx.caps.fontObject || !app.fonts || typeof app.fonts.getFontsByPostScriptName !== 'function') {
    return rec;
  }
  rec.status = 'missing';
  for (i = 0; i < cands.length; i++) {
    try {
      list = app.fonts.getFontsByPostScriptName(cands[i]);
    } catch (e) {
      list = null;
    }
    if (!list || !list.length) {
      continue;
    }
    if (list[0].isSubstitute === true) {
      if (sub === null) {
        sub = cands[i];
      }
      continue;
    }
    rec.status = 'found';
    rec.name = cands[i];
    rec.chosen = cands[i];
    return rec;
  }
  if (sub !== null) {
    rec.status = 'substitute';
    rec.name = sub;
    rec.chosen = sub;
  }
  return rec;
};

AEB.capsValue = function (caps) {
  var name = AEB.has(AEB.CAPS, caps) ? AEB.CAPS[caps] : null;
  return name ? AEB.enumValue('FontCapsOption', name) : undefined;
};

// Every row of AEB.TEXT_DEFAULTS onto an AE TextDocument, each at its default, a member this version lacks left alone. On 24.0 and later, where these
// members take a write (p49 measured 26.5); below it the document keeps what the panels hold. Each write is its own try, so one member that refuses
// costs that member alone.
AEB.textDefaults = function (ctx, td, L) {
  var rows = AEB.TEXT_DEFAULTS, i, row, v;
  if (!ctx.caps.fontObject) {
    return;
  }
  for (i = 0; i < rows.length; i++) {
    row = rows[i];
    v = row.length > 2 ? AEB.enumValue(row[2], row[1]) : row[1];
    if (v === undefined) {
      continue;
    }
    try {
      if (typeof td[row[0]] !== 'undefined') {
        td[row[0]] = v;
      }
    } catch (e) {
      AEB.warn(ctx, 'text', 'BUILD_FAILED_AT', L || null, row[0] + ': ' + AEB.errText(e));
    }
  }
};

// Writes the document-level attributes of an IR TextDocument onto an AE TextDocument (no setValue here): the style defaults first, then the IR's own.
AEB.textAttributes = function (ctx, td, d, fontRec, L) {
  var j, v, box = d.box;
  td.text = String(d.text);
  AEB.textDefaults(ctx, td, L);
  if (fontRec && fontRec.name) {
    td.font = fontRec.name;
  }
  td.fontSize = d.size;
  if (d.fill) {
    td.applyFill = true;
    td.fillColor = AEB.rgb3(d.fill);
  } else {
    td.applyFill = false;
  }
  if (d.stroke) {
    td.applyStroke = true;
    td.strokeColor = AEB.rgb3(d.stroke.color);
    td.strokeWidth = d.stroke.width;
    td.strokeOverFill = d.stroke.overFill === true;
  } else {
    td.applyStroke = false;
  }
  td.tracking = typeof d.tracking === 'number' ? d.tracking : 0;
  td.autoLeading = false;
  td.leading = d.leading;
  if (typeof d.baselineShift === 'number') {
    td.baselineShift = d.baselineShift;
  }
  j = AEB.JUSTIFICATION[d.justification || 0];
  v = AEB.enumValue('ParagraphJustification', j);
  if (v !== undefined) {
    td.justification = v;
  }
  if (d.caps && ctx.caps.fontObject) {
    v = AEB.capsValue(d.caps);
    if (v !== undefined) {
      try {
        td['fontCapsOption'] = v;
      } catch (e) {
        AEB.warn(ctx, 'text', 'BUILD_FAILED_AT', null, 'fontCapsOption: ' + AEB.errText(e));
      }
    }
  }
  if (typeof d.spaceAfter === 'number') {
    try {
      td['spaceAfter'] = d.spaceAfter;
    } catch (e2) {
      AEB.warn(ctx, 'text', 'BUILD_FAILED_AT', null, 'spaceAfter: ' + AEB.errText(e2));
    }
  }
  if (typeof d.spaceBefore === 'number') {
    try {
      td['spaceBefore'] = d.spaceBefore;
    } catch (e3) {
      AEB.warn(ctx, 'text', 'BUILD_FAILED_AT', null, 'spaceBefore: ' + AEB.errText(e3));
    }
  }
  if (box && ctx.caps.boxVerticalAlignment && AEB.textBoxMembersAllowed(ctx)) {
    AEB.textBoxAttributes(ctx, td, d, L);
  }
};

// The box alignment members are written on a measured target, or anywhere with options.assumeDefaults (6.7).
AEB.textBoxMembersAllowed = function (ctx) {
  return !ctx.conservative || (ctx.manifest.options && ctx.manifest.options.assumeDefaults === true);
};

// Box alignment on 24.6+, through typeof guards and bracket access (hsnshhn's rule).
AEB.textBoxAttributes = function (ctx, td, d, L) {
  var box = d.box, v, names, i, fbt;
  if (typeof td['boxVerticalAlignment'] !== 'undefined') {
    v = AEB.enumValue('BoxVerticalAlignment', box.vAlign || 'TOP');
    if (v !== undefined) {
      td['boxVerticalAlignment'] = v;
    }
  }
  fbt = AEB.textPinValue(ctx, d, L);
  if (fbt !== null && typeof td['boxFirstBaselineAlignmentMinimum'] !== 'undefined') {
    td['boxFirstBaselineAlignmentMinimum'] = fbt;
  }
  if (box.autoFit && typeof td['boxAutoFitPolicy'] !== 'undefined') {
    names = AEB.has(AEB.AUTOFIT, box.autoFit) ? AEB.AUTOFIT[box.autoFit] : [box.autoFit];
    for (i = 0; i < names.length; i++) {
      v = AEB.enumValue('BoxAutoFitPolicy', names[i]);
      if (v !== undefined) {
        try {
          td['boxAutoFitPolicy'] = v;
        } catch (e) {
          AEB.warn(ctx, 'text', 'BUILD_FAILED_AT', null, 'boxAutoFitPolicy: ' + AEB.errText(e));
        }
        break;
      }
    }
  }
};

// The pinned first-baseline offset from the box top, or null when the pin does not apply (below 24.6, or a
// CENTER or BOTTOM box, where only TOP is measured).
AEB.textPinValue = function (ctx, d, L) {
  var box = d.box, v = null;
  if (!box || !ctx.caps.boxFirstBaselineAlignmentMinimum || !AEB.textBoxMembersAllowed(ctx)) {
    return null;
  }
  if (box.vAlign && box.vAlign !== 'TOP') {
    return null;
  }
  if (typeof box.firstBaselineFromTop === 'number') {
    v = box.firstBaselineFromTop;
  } else if (L && L.place && L.place.predicted && typeof L.place.predicted.firstBaselineFromTop === 'number') {
    v = L.place.predicted.firstBaselineFromTop;
  }
  return v;
};

// Applies the run pass of step 4 to an AE TextDocument that already holds the text. Returns the number of
// runs applied.
AEB.textRunsOnDoc = function (ctx, td, d) {
  var runs = d.runs || [], i, r, cr, n = 0, ref, cands, v;
  for (i = 0; i < runs.length; i++) {
    r = runs[i];
    if (r.font === undefined && r.size === undefined && !r.fill && r.tracking === undefined && !r.caps) {
      continue;
    }
    cr = td['characterRange'](r.start, r.end);
    if (r.font !== undefined) {
      ref = ctx.fontById[r.font];
      cands = AEB.fontCandidates(ref);
      if (cands.length) {
        cr.font = AEB.fontPick(ctx, r.font).name || cands[0];
      }
    }
    if (typeof r.size === 'number') {
      cr.fontSize = r.size;
    }
    if (r.fill) {
      cr.applyFill = true;
      cr.fillColor = AEB.rgb3(r.fill);
    }
    if (typeof r.tracking === 'number') {
      cr.tracking = r.tracking;
    }
    if (r.caps) {
      v = AEB.capsValue(r.caps);
      if (v !== undefined) {
        cr.fontCapsOption = v;
      }
    }
    n++;
  }
  return n;
};

// FONT_SUBSTITUTED for every run font (other than the document's) that the cascade does not find, once per font
// and layer. Returns true when one was reported.
AEB.textRunFontsMissing = function (ctx, L, d) {
  var runs = d.runs || [], seen = {}, i, id, rec, any = false;
  for (i = 0; i < runs.length; i++) {
    id = runs[i].font;
    if (id === undefined || id === null || id === d.font || AEB.has(seen, String(id))) {
      continue;
    }
    seen[String(id)] = true;
    rec = AEB.fontPick(ctx, id);
    if (rec.status === 'missing' || rec.status === 'substitute') {
      any = true;
      AEB.warn(ctx, 'font', 'FONT_SUBSTITUTED', L, 'run font ' + (rec.candidates.join(', ') || id) + ' (characters ' + runs[i].start +
        ' to ' + runs[i].end + ') is ' + rec.status + '; the PostScript name is kept');
    }
  }
  return any;
};

AEB.textHasRuns = function (d) {
  var runs = d.runs || [], i;
  for (i = 0; i < runs.length; i++) {
    if (runs[i].font !== undefined || runs[i].size !== undefined || runs[i].fill || runs[i].tracking !== undefined || runs[i].caps) {
      return true;
    }
  }
  return false;
};

// Steps 1 to 4 for the static (or first) document, then the keyed documents. Returns the anchor the
// transform writer must use (box text with a placement), or null.
AEB.textApply = function (ctx, comp, cIR, L, layer, info) {
  var d = AEB.textFirstDoc(L), getDoc = function () {
    return AEB.textDocProp(layer);
  };
  var td, fontRec, i, sub;
  ctx.step = 'text document';
  fontRec = AEB.fontPick(ctx, d.font);
  td = getDoc().value;
  AEB.textAttributes(ctx, td, d, fontRec, L);
  getDoc().setValue(td);
  if (AEB.textHasRuns(d)) {
    ctx.step = 'text runs';
    if (ctx.caps.characterRange) {
      td = getDoc().value;
      if (typeof td['characterRange'] === 'function') {
        for (i = 0; i < d.runs.length; i++) {
          td = getDoc().value;
          if (AEB.textRunsOnDoc(ctx, td, { runs: [d.runs[i]] })) {
            getDoc().setValue(td);
          }
        }
      }
    } else {
      AEB.warn(ctx, 'text', 'TEXT_RUNS_SKIPPED', L, 'styled runs need characterRange (AE 24.3+); the text keeps the document style');
    }
  }
  ctx.step = 'text font readback';
  try {
    td = getDoc().value;
    if (ctx.caps.fontObject && td.fontObject) {
      fontRec.isSubstitute = td.fontObject.isSubstitute === true;
      if (fontRec.isSubstitute && fontRec.status === 'found') {
        fontRec.status = 'substitute';
      }
      // the file AE drew the face from (measured p03): an R3 prediction holds for that file only
      if (typeof td.fontObject.location === 'string' && td.fontObject.location !== '') {
        fontRec.location = td.fontObject.location;
      }
    }
  } catch (e) {
    AEB.log(ctx, 'font readback failed on ' + L.name + ': ' + AEB.errText(e));
  }
  info.rec.font = fontRec;
  sub = false;
  if (fontRec.status !== 'found' && fontRec.status !== 'unknown') {
    sub = true;
    AEB.warn(ctx, 'font', 'FONT_SUBSTITUTED', L, 'font ' + (fontRec.candidates.join(', ') || d.font) + ' is ' + fontRec.status +
      '; the PostScript name is kept, so the text resolves once the face is installed');
  } else if (fontRec.isSubstitute) {
    sub = true;
    AEB.warn(ctx, 'font', 'FONT_SUBSTITUTED', L, 'font ' + fontRec.name + ' reads back as a substitute');
  }
  if (AEB.textRunFontsMissing(ctx, L, d)) {
    sub = true;
  }
  if (sub) {
    ctx.run.summary.substitutedFonts++;
  }
  if (L.doc && AEB.isArray(L.doc.keys)) {
    ctx.step = 'text keys';
    AEB.writeAnimated(ctx, getDoc, L.doc, AEB.propInfo(info, [AEB.TEXT_PROPS, AEB.TEXT_DOC], {
      convert: function (v) {
        var doc = getDoc().value;
        AEB.textAttributes(ctx, doc, v, AEB.fontPick(ctx, v.font), L);
        if (ctx.caps.characterRange && typeof doc['characterRange'] === 'function' && AEB.textHasRuns(v)) {
          AEB.textRunsOnDoc(ctx, doc, v);
        }
        return doc;
      }
    }));
  }
  return AEB.textAnchor(ctx, L, d);
};

// The box-text anchor of section 10.13, or null for point text and for layers without a placement.
AEB.textAnchor = function (ctx, L, d) {
  var w, h, j, jx, pin, seed;
  if (!d.box || !d.box.size || !L.place || !L.place.predicted) {
    return null;
  }
  if (L.transform && L.transform.anchor && AEB.isArray(L.transform.anchor.keys)) {
    AEB.warn(ctx, 'text', 'TEXT_ANCHOR_LOCKED', L, 'the anchor is keyed; the placement solve is skipped and the keys are written as they are');
    return null;
  }
  w = d.box.size[0];
  h = d.box.size[1];
  j = d.justification || 0;
  jx = (j === 1 || j === 4) ? w / 2 : ((j === 2 || j === 5) ? 0 : -w / 2);
  pin = AEB.textPinValue(ctx, d, L);
  seed = pin !== null ? pin : L.place.predicted.aeFirstBaselineFromTop;
  if (typeof seed !== 'number') {
    seed = L.place.predicted.firstBaselineFromTop;
  }
  return [jx, -h / 2 + seed];
};

// One span's resolved style as AE reports it: the PostScript font, size, fill (null when no fill is applied) and
// tracking. Every read is guarded; a member AE does not report is left out.
AEB.textSpanStyle = function (src, start, end) {
  var out = { s: start, e: end };
  try {
    out.font = String(src.font);
  } catch (e1) {
    out.font = null;
  }
  try {
    out.size = src.fontSize;
  } catch (e2) {
    out.size = null;
  }
  try {
    out.fill = src.applyFill === false ? null : AEB.copyArray(src.fillColor);
  } catch (e3) {
    out.fill = null;
  }
  try {
    out.tracking = src.tracking;
  } catch (e4) {
    out.tracking = null;
  }
  return out;
};

// The style AE resolved for the document's own characters (the first range no run covers) and for each run's range,
// read through characterRange on 24.3+ (the document itself when the text has no runs). Evidence ingest compares it
// with the IR (TEXT_STYLE_MISMATCH): a found font in the wrong style, a run whose font or fill was not applied, a size.
AEB.textStyleReadback = function (ctx, td, d) {
  var runs = d.runs || [], len = String(d.text).length, covered = [], i, j, a, b, out = [], ranged;
  ranged = ctx.caps.characterRange && typeof td['characterRange'] === 'function';
  if (!runs.length || !ranged) {
    if (runs.length && !ranged) {
      return null;
    }
    out.push(AEB.textSpanStyle(td, 0, len));
    return out;
  }
  for (i = 0; i < len; i++) {
    covered.push(false);
  }
  for (i = 0; i < runs.length; i++) {
    for (j = runs[i].start; j < runs[i].end && j < len; j++) {
      covered[j] = true;
    }
  }
  a = -1;
  for (i = 0; i < len; i++) {
    if (!covered[i]) {
      a = i;
      break;
    }
  }
  if (a >= 0) {
    b = a;
    while (b < len && !covered[b]) {
      b++;
    }
    out.push(AEB.textSpanStyle(td['characterRange'](a, b), a, b));
  }
  for (i = 0; i < runs.length; i++) {
    if (runs[i].end > runs[i].start) {
      out.push(AEB.textSpanStyle(td['characterRange'](runs[i].start, Math.min(runs[i].end, len)), runs[i].start, Math.min(runs[i].end, len)));
    }
  }
  return out;
};

// The string as length:adler over its UTF-16 code units: run.json stays small and a one-letter change shows. Every line
// break counts as CR and a closing one not at all, since AE reads \n back as \r. Mirrored by textSum in src/ae/evidence.ts.
AEB.textSum = function (text) {
  var a = 1, b = 0, i, c, n = text.length;
  if (n > 0 && (text.charCodeAt(n - 1) === 13 || text.charCodeAt(n - 1) === 10)) {
    n--;
  }
  for (i = 0; i < n; i++) {
    c = text.charCodeAt(i);
    if (c === 10 || c === 3) {
      c = 13;
    }
    a = (a + c) % 65521;
    b = (b + a) % 65521;
  }
  return n + ':' + (b * 65536 + a);
};

// Reads composedLineCount, baselineLocs and the resolved style into run.json and, for box text that is not pinned,
// moves the anchor's y onto the composed first baseline (x stays at the justification point, position is untouched).
AEB.textReadback = function (ctx, layer, L, info, anchor) {
  var td, locs, d = AEB.textFirstDoc(L), pinned, y, rec = info.rec;
  try {
    td = AEB.textDocProp(layer).value;
    rec.textSum = AEB.textSum(String(td.text));
    rec.composedLineCount = td.composedLineCount;
    locs = td.baselineLocs;
    rec.baselineLocs = AEB.copyArray(locs);
  } catch (e) {
    AEB.warn(ctx, 'text', 'TEXT_BASELINE_READBACK', L, 'baselineLocs unreadable: ' + AEB.errText(e));
    return;
  }
  try {
    rec.style = AEB.textStyleReadback(ctx, td, d);
  } catch (e5) {
    AEB.log(ctx, 'style readback failed on ' + L.name + ': ' + AEB.errText(e5));
  }
  // Section 10.13: AE's own composer decides the line breaks. A count other than the importer's prediction means the
  // text reflowed in AE (a wider face, a missing font); evidence ingest turns this into an error.
  if (L.place && L.place.predicted && typeof L.place.predicted.lineCount === 'number' && typeof rec.composedLineCount === 'number' &&
      rec.composedLineCount !== L.place.predicted.lineCount) {
    AEB.warn(ctx, 'text', 'TEXT_REFLOW_RISK', L, 'AE composed ' + rec.composedLineCount + ' line(s), the import predicted ' +
      L.place.predicted.lineCount);
  }
  if (!anchor || !locs || locs.length < 2) {
    return;
  }
  pinned = AEB.textPinValue(ctx, d, L) !== null;
  y = locs[1];
  if (pinned) {
    if (Math.abs(y - anchor[1]) > 0.5) {
      AEB.warn(ctx, 'text', 'TEXT_BASELINE_READBACK', L, 'pinned first baseline reads ' + y + ', anchor y is ' + anchor[1]);
    }
    return;
  }
  AEB.resolve(layer, [AEB.LAYER_TRANSFORM, 'ADBE Anchor Point']).setValue([anchor[0], y, 0]);
  AEB.warn(ctx, 'text', 'TEXT_BASELINE_READBACK', L, 'readback solve: anchor y ' + anchor[1] + ' -> ' + y + ' from baselineLocs');
};
