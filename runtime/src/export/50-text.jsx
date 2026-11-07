// 50-text (exporter): TextDocument values (section 11.1).
//
// The value carries the IR's TextDocument field names with AE's values, the native form src/build/leaves.ts
// (expectedExport) writes for the same property, so the fake AE can compare the two by matchName path:
//   text ('\r' paragraph breaks), font (the PostScript name AE holds), size, fill (only when applyFill),
//   stroke { color, width, overFill } (only when applyStroke), tracking, leading, baselineShift,
//   justification (the index of section 3.2, -1 for MULTIPLE_JUSTIFICATIONS), caps (24.0+), spaceAfter and
//   spaceBefore (24.0+), box { size, vAlign, firstBaselineFromTop, autoFit } for box text (vAlign, the pin and autoFit on
//   24.6+, autoFit by the IR's name of each policy: HEIGHT is HEIGHT_CURSOR, what a build writes for Figma's auto height), and runs
//   ([] when the text has one style). Where the runs cannot be read (AE below 24.3, a characterRange that throws, or a scan past
//   RUN_SCAN_LIMIT) the document holds no runs at all and `ae.runsUnread` says why: [] would say one style, which a reader
//   takes for a human's edit of every run a build wrote, and the reason would stay in AE (ctx.notes reach no export).
// Everything AE reports beyond the IR goes into `ae`: autoLeading, composedLineCount, baselineLocs, boxTextPos,
// pointText, the enum names (justification, fontCapsOption, boxVerticalAlignment, boxAutoFitPolicy), the
// fontObject facts (postScriptName, familyName, styleName, isSubstitute) and, where one differs from AE's default, the
// members of AEB.X.ATTRS.text. Every read is guarded: box-only members throw on point text and some attributes throw when unset.
// Runs: a CharacterRange reads a mixed attribute as undefined, so ranges are split in halves (explicit stack,
// left half first) until each range is uniform or one character long, then neighbours with equal styles are
// merged. A range may not span the final carriage return, so the scan stops before it. All 25 members of a range go through this (P3-39): the four of
// RUN_FIELDS on every run, and those of AEB.X.ATTRS.run where they differ from AE's default. Leading and kerning read undefined where no number was
// written (p49), so undefined alone is no mix, and a written number is found through autoLeading and autoKernType, which it moves. On a range where every
// character holds a written number (autoLeading false, autoKernType NO_AUTO_KERN, which a build leaves on every character it writes), undefined is a mix of
// two numbers, and the range splits (AEB.X.WRITTEN_BY). strokeColor reads undefined on every range and is not read.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.X.RUN_FIELDS = [['font', 'font'], ['fontSize', 'size'], ['fillColor', 'fill'], ['tracking', 'tracking']];
// The pops of the halving scan: 2,000 characters alternating in style take 3,999, so a list of runs stays near 2,000 members, far under the 10,000 member rule.
AEB.X.RUN_SCAN_LIMIT = 4000;
// The member a written number moves, and what it reads where every character of a range holds one (p49).
AEB.X.WRITTEN_BY = { leading: ['autoLeading', false], kerning: ['autoKernType', 'NO_AUTO_KERN'] };
// The IR's name of each BoxAutoFitPolicy: HEIGHT is HEIGHT_CURSOR, which a build writes for Figma's auto height (builder 60-text.jsx AEB.AUTOFIT).
AEB.X.AUTOFIT_NAMES = { NONE: 'NONE', HEIGHT_CURSOR: 'HEIGHT', HEIGHT_PRECISE_BOUNDS: 'HEIGHT_PRECISE_BOUNDS', HEIGHT_BASELINE: 'HEIGHT_BASELINE' };
AEB.X.CAPS_NAMES = { FONT_NORMAL_CAPS: 'NORMAL', FONT_ALL_CAPS: 'ALL', FONT_SMALL_CAPS: 'SMALL', FONT_ALL_SMALL_CAPS: 'ALL_SMALL' };
AEB.X.JUSTIFICATION = ['LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT',
  'FULL_JUSTIFY_LASTLINE_RIGHT', 'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL'];

// Reads one member; returns undefined when it throws or holds nothing.
AEB.X.member = function (o, name) {
  var v;
  try {
    v = o[name];
  } catch (e) {
    return undefined;
  }
  if (v === null || typeof v === 'function') {
    return undefined;
  }
  return AEB.X.copy(v);
};

AEB.X.textOut = function (ctx, td) {
  var o = {}, ae = {}, v, i, fo, box, justName, capsName;
  o.text = String(AEB.X.member(td, 'text') || '');
  v = AEB.X.member(td, 'font');
  if (v !== undefined) {
    o.font = String(v);
  }
  v = AEB.X.member(td, 'fontSize');
  if (v !== undefined) {
    o.size = v;
  }
  if (AEB.X.member(td, 'applyFill') !== false) {
    v = AEB.X.member(td, 'fillColor');
    if (v !== undefined) {
      o.fill = v;
    }
  }
  if (AEB.X.member(td, 'applyStroke') === true) {
    o.stroke = { color: AEB.X.member(td, 'strokeColor'), width: AEB.X.member(td, 'strokeWidth'), overFill: AEB.X.member(td, 'strokeOverFill') === true };
  }
  o.tracking = AEB.X.member(td, 'tracking');
  o.leading = AEB.X.member(td, 'leading');
  v = AEB.X.member(td, 'baselineShift');
  if (v !== undefined) {
    o.baselineShift = v;
  }
  try {
    justName = AEB.X.enumName('ParagraphJustification', td.justification);
    ae.justification = justName;
    o.justification = -1;
    for (i = 0; i < AEB.X.JUSTIFICATION.length; i++) {
      if (AEB.X.JUSTIFICATION[i] === justName) {
        o.justification = i;
      }
    }
  } catch (e) {
    // unreadable
  }
  AEB.X.differing(td, AEB.X.ATTRS.text, ae);
  ae.autoLeading = AEB.X.member(td, 'autoLeading');
  ae.pointText = AEB.X.member(td, 'pointText');
  ae.composedLineCount = AEB.X.member(td, 'composedLineCount');
  ae.baselineLocs = AEB.X.member(td, 'baselineLocs');
  if (ctx.caps.fontObject) {
    v = AEB.X.member(td, 'spaceAfter');
    if (v !== undefined) {
      o.spaceAfter = v;
    }
    v = AEB.X.member(td, 'spaceBefore');
    if (v !== undefined) {
      o.spaceBefore = v;
    }
    try {
      if (typeof td['fontCapsOption'] !== 'undefined') {
        capsName = AEB.X.enumName('FontCapsOption', td['fontCapsOption']);
        ae.fontCapsOption = capsName;
        if (AEB.X.has(AEB.X.CAPS_NAMES, capsName)) {
          o.caps = AEB.X.CAPS_NAMES[capsName];
        }
      }
    } catch (e2) {
      // unreadable
    }
    try {
      fo = td['fontObject'];
      if (fo) {
        ae.fontObject = {
          postScriptName: String(fo.postScriptName),
          familyName: String(fo.familyName),
          styleName: String(fo.styleName),
          isSubstitute: fo.isSubstitute === true
        };
      }
    } catch (e3) {
      // unreadable
    }
  }
  if (AEB.X.member(td, 'boxText') === true) {
    box = { size: AEB.X.member(td, 'boxTextSize'), vAlign: 'TOP' };
    ae.boxTextPos = AEB.X.member(td, 'boxTextPos');
    if (ctx.caps.box246) {
      try {
        if (typeof td['boxVerticalAlignment'] !== 'undefined') {
          ae.boxVerticalAlignment = AEB.X.enumName('BoxVerticalAlignment', td['boxVerticalAlignment']);
          box.vAlign = ae.boxVerticalAlignment;
        }
        v = AEB.X.member(td, 'boxFirstBaselineAlignmentMinimum');
        if (typeof v === 'number' && v !== 0) {
          box.firstBaselineFromTop = v;
        }
        if (typeof td['boxAutoFitPolicy'] !== 'undefined') {
          ae.boxAutoFitPolicy = AEB.X.enumName('BoxAutoFitPolicy', td['boxAutoFitPolicy']);
          // a policy this table does not know goes out by AE's name, which the IR cannot hold and a reader rows
          box.autoFit = AEB.X.has(AEB.X.AUTOFIT_NAMES, ae.boxAutoFitPolicy) ? AEB.X.AUTOFIT_NAMES[ae.boxAutoFitPolicy] : ae.boxAutoFitPolicy;
        }
      } catch (e4) {
        // an older build
      }
    }
    o.box = box;
  }
  v = null;
  if (!ctx.caps.characterRange) {
    ae.runsUnread = 'no characterRange below After Effects 24.3';
  } else {
    try {
      if (typeof td['characterRange'] === 'function') {
        v = AEB.X.textRuns(ctx, td);
        if (v === null) {
          ae.runsUnread = 'scan limit: more than ' + AEB.X.RUN_SCAN_LIMIT + ' ranges read, so its runs are not exported';
        }
      } else {
        ae.runsUnread = 'no characterRange on this document';
      }
    } catch (e5) {
      ae.runsUnread = 'unreadable: ' + AEB.X.errText(e5);
    }
  }
  if (v !== null) {
    o.runs = v;
  } else {
    ctx.notes.push('text runs of one document not exported: ' + ae.runsUnread);
  }
  o.ae = ae;
  return o;
};

// The rows of the table this version has, which is what the document reads: a member it lacks reads undefined on every range, which says nothing of a mix.
AEB.X.runRows = function (td) {
  var rows = AEB.X.ATTRS.run, out = [], i;
  for (i = 0; i < rows.length; i++) {
    if (rows[i][1] === null || AEB.X.attr(td, rows[i]) !== undefined) {
      out.push(rows[i]);
    }
  }
  return out;
};

// The style of a character range, and whether any attribute reads as mixed (undefined): all the run's fields, what differs from AE's default among those of the table.
AEB.X.rangeStyle = function (cr, rows) {
  var st = { mixed: false, values: {} }, unwritten = {}, i, v, k, by;
  for (i = 0; i < AEB.X.RUN_FIELDS.length; i++) {
    v = AEB.X.member(cr, AEB.X.RUN_FIELDS[i][0]);
    if (v === undefined) {
      st.mixed = true;
    } else {
      st.values[AEB.X.RUN_FIELDS[i][1]] = v;
    }
  }
  for (i = 0; i < rows.length; i++) {
    v = AEB.X.attr(cr, rows[i]);
    if (v === undefined) {
      st.mixed = st.mixed || rows[i][1] !== null;
      unwritten[rows[i][0]] = true;
    } else if (!AEB.X.sameAttr(v, rows[i][1])) {
      st.values[rows[i][0]] = v;
    }
  }
  for (k in AEB.X.WRITTEN_BY) {
    if (AEB.X.has(AEB.X.WRITTEN_BY, k) && AEB.X.has(unwritten, k)) {
      by = AEB.X.WRITTEN_BY[k];
      if (AEB.X.has(st.values, by[0]) && st.values[by[0]] === by[1]) {
        st.mixed = true;
      }
    }
  }
  return st;
};

// Two styles are one where every field either holds is the same.
AEB.X.sameStyle = function (a, b) {
  var k;
  for (k in a) {
    if (AEB.X.has(a, k) && !AEB.X.sameAttr(a[k], b[k])) {
      return false;
    }
  }
  for (k in b) {
    if (AEB.X.has(b, k) && !AEB.X.has(a, k)) {
      return false;
    }
  }
  return true;
};

// Returns the runs ([] when the whole text has one style), or null where the scan ran past its budget.
AEB.X.textRuns = function (ctx, td) {
  var text = String(td.text), end = text.length, stack, runs = [], merged = [], rows = AEB.X.runRows(td), r, st, mid, guard = 0, i, k, last, out = [];
  if (end && text.charAt(end - 1) === '\r') {
    end--;
  }
  if (end <= 0) {
    return out;
  }
  stack = [[0, end]];
  while (stack.length && guard < AEB.X.RUN_SCAN_LIMIT) {
    guard++;
    r = stack.pop();
    st = AEB.X.rangeStyle(td['characterRange'](r[0], r[1]), rows);
    if (st.mixed && r[1] - r[0] > 1) {
      mid = Math.floor((r[0] + r[1]) / 2);
      stack.push([mid, r[1]]);
      stack.push([r[0], mid]);
    } else {
      runs.push({ start: r[0], end: r[1], style: st.values });
    }
  }
  if (stack.length) {
    return null;
  }
  for (i = 0; i < runs.length; i++) {
    last = merged.length ? merged[merged.length - 1] : null;
    if (last && last.end === runs[i].start && AEB.X.sameStyle(last.style, runs[i].style)) {
      last.end = runs[i].end;
    } else {
      merged.push({ start: runs[i].start, end: runs[i].end, style: runs[i].style });
    }
  }
  if (merged.length < 2) {
    return out;
  }
  for (i = 0; i < merged.length; i++) {
    r = { start: merged[i].start, end: merged[i].end };
    for (k in merged[i].style) {
      if (AEB.X.has(merged[i].style, k)) {
        r[k] = merged[i].style[k];
      }
    }
    out.push(r);
  }
  return out;
};
