// 00-prelude (exporter): the AEB.X namespace and its helpers.
//
// aeb-export.jsx is the round-trip walker of ARCHITECTURE.md section 11.1: run from the newest handoff
// folder (File > Scripts > Run Script File), it reads the selected comp and every precomp it references and
// writes an ExportDoc (section 3.2): a raw matchName tree in AE-native units (seconds, three position
// elements, four color channels, raw ease numbers) that readExport types back into the IR in Node.
// Hand-written ECMAScript 3; every walk is iterative (the engine overruns its stack at 479 frames, measured
// p08). The exporter keeps its helpers under AEB.X so it can share an engine with the builder runtime.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

if (typeof AEB !== 'object' || AEB === null) {
  AEB = {};
}

AEB.X = {};

// The window slots live on AEB, shared with the builder, because AE's engine keeps them between runs.
AEB.ui = AEB.ui || {};

AEB.X.VERSION = '0.1.0';

// The exporter's own path while it loads (it sits at the root of the handoff folder).
AEB.X.selfFile = (function () {
  try {
    return String($.fileName);
  } catch (e) {
    return '';
  }
}());

AEB.X.isArray = function (v) {
  return Object.prototype.toString.call(v) === '[object Array]';
};

AEB.X.has = function (o, k) {
  return o !== null && o !== undefined && Object.prototype.hasOwnProperty.call(o, k);
};

AEB.X.now = function () {
  return new Date().getTime();
};

// Milliseconds on a clock that does not step back, for differences only. The wall clock did: a real export summed new Date() differences
// to a read time of -554 ms (handoff/motion-example-20). $.hiresTimer counts microseconds since it was last read and reading it resets it,
// so every read lands in one running total and nothing else may read it. The builder's chunk times read it live on 26.5; that it never
// steps back is what the fake models, not a measurement.
AEB.X.elapsed = 0;

AEB.X.clock = function () {
  var us = 0;
  try {
    us = $.hiresTimer;
  } catch (e) {
    us = 0;
  }
  if (us > 0) {
    AEB.X.elapsed += us / 1000;
  }
  return AEB.X.elapsed;
};

AEB.X.errText = function (e) {
  try {
    return String(e && e.message !== undefined ? e.message : e);
  } catch (x) {
    return 'unprintable error';
  }
};

// Copies an AE array (any nesting the API returns: values, vertex lists) into plain arrays, iteratively.
AEB.X.copy = function (v) {
  var root, stack, fr, item, out;
  if (!AEB.X.isArray(v)) {
    return v;
  }
  root = [];
  stack = [{ src: v, dst: root, i: 0 }];
  while (stack.length) {
    fr = stack[stack.length - 1];
    if (fr.i >= fr.src.length) {
      stack.pop();
      continue;
    }
    item = fr.src[fr.i];
    fr.i++;
    if (AEB.X.isArray(item)) {
      out = [];
      fr.dst.push(out);
      stack.push({ src: item, dst: out, i: 0 });
    } else {
      fr.dst.push(item);
    }
  }
  return root;
};

AEB.X.global = function (name) {
  var v = null;
  try {
    if ($.global && typeof $.global[name] !== 'undefined') {
      return $.global[name];
    }
  } catch (e) {
    // fall through to the identifier lookup
  }
  if (/^[A-Za-z][A-Za-z0-9_]*$/.test(String(name))) {
    try {
      v = eval(String(name));
    } catch (e2) {
      v = null;
    }
  }
  return v === undefined ? null : v;
};

// The name of an enum value, by comparing against a known list of member names (AE enum objects are not
// reliably enumerable). Returns the number as a string when nothing matches, and undefined for undefined: a member
// a layer of this kind does not have reads so with no throw (blendingMode on a camera or a light, p49), and the
// string 'undefined' would pass for a value.
AEB.X.nameOf = function (enumName, names, value) {
  var e = AEB.X.global(enumName), i;
  if (value === undefined) {
    return undefined;
  }
  if (e) {
    for (i = 0; i < names.length; i++) {
      try {
        if (e[names[i]] === value) {
          return names[i];
        }
      } catch (x) {
        // a member this version lacks
      }
    }
  }
  return String(value);
};

AEB.X.ENUMS = {
  PropertyValueType: ['NO_VALUE', 'ThreeD_SPATIAL', 'ThreeD', 'TwoD_SPATIAL', 'TwoD', 'OneD', 'COLOR', 'CUSTOM_VALUE',
    'MARKER', 'LAYER_INDEX', 'MASK_INDEX', 'SHAPE', 'TEXT_DOCUMENT'],
  KeyframeInterpolationType: ['LINEAR', 'BEZIER', 'HOLD'],
  BlendingMode: ['ADD', 'ALPHA_ADD', 'CLASSIC_COLOR_BURN', 'CLASSIC_COLOR_DODGE', 'CLASSIC_DIFFERENCE', 'COLOR',
    'COLOR_BURN', 'COLOR_DODGE', 'DANCING_DISSOLVE', 'DARKEN', 'DARKER_COLOR', 'DIFFERENCE', 'DISSOLVE', 'DIVIDE',
    'EXCLUSION', 'HARD_LIGHT', 'HARD_MIX', 'HUE', 'LIGHTEN', 'LIGHTER_COLOR', 'LINEAR_BURN', 'LINEAR_DODGE',
    'LINEAR_LIGHT', 'LUMINESCENT_PREMUL', 'LUMINOSITY', 'MULTIPLY', 'NORMAL', 'OVERLAY', 'PIN_LIGHT', 'SATURATION',
    'SCREEN', 'SILHOUETE_ALPHA', 'SILHOUETTE_LUMA', 'SOFT_LIGHT', 'STENCIL_ALPHA', 'STENCIL_LUMA', 'SUBTRACT',
    'VIVID_LIGHT'],
  TrackMatteType: ['NO_TRACK_MATTE', 'ALPHA', 'ALPHA_INVERTED', 'LUMA', 'LUMA_INVERTED'],
  MaskMode: ['NONE', 'ADD', 'SUBTRACT', 'INTERSECT', 'LIGHTEN', 'DARKEN', 'DIFFERENCE'],
  ParagraphJustification: ['LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT',
    'FULL_JUSTIFY_LASTLINE_RIGHT', 'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL', 'MULTIPLE_JUSTIFICATIONS'],
  FontCapsOption: ['FONT_NORMAL_CAPS', 'FONT_SMALL_CAPS', 'FONT_ALL_CAPS', 'FONT_ALL_SMALL_CAPS'],
  BoxVerticalAlignment: ['TOP', 'CENTER', 'BOTTOM', 'JUSTIFY'],
  BoxAutoFitPolicy: ['NONE', 'HEIGHT_CURSOR', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE'],
  AutoOrientType: ['NO_AUTO_ORIENT', 'ALONG_PATH', 'CAMERA_OR_POINT_OF_INTEREST', 'CHARACTERS_TOWARD_CAMERA'],
  LayerQuality: ['BEST', 'DRAFT', 'WIREFRAME'],
  LayerSamplingQuality: ['BILINEAR', 'BICUBIC'],
  FrameBlendingType: ['NO_FRAME_BLEND', 'FRAME_MIX', 'PIXEL_MOTION'],
  MaskFeatherFalloff: ['FFO_SMOOTH', 'FFO_LINEAR'],
  MaskMotionBlur: ['SAME_AS_LAYER', 'ON', 'OFF'],
  FontBaselineOption: ['FONT_NORMAL_BASELINE', 'FONT_FAUXED_SUPERSCRIPT', 'FONT_FAUXED_SUBSCRIPT'],
  AutoKernType: ['METRIC_KERN', 'NO_AUTO_KERN', 'OPTICAL_KERN'],
  DigitSet: ['DEFAULT_DIGITS', 'ARABIC_DIGITS', 'ARABIC_DIGITS_RTL', 'HINDI_DIGITS', 'FARSI_DIGITS'],
  ParagraphDirection: ['DIRECTION_LEFT_TO_RIGHT', 'DIRECTION_RIGHT_TO_LEFT'],
  LeadingType: ['ROMAN_LEADING_TYPE', 'JAPANESE_LEADING_TYPE'],
  LineJoinType: ['LINE_JOIN_MITER', 'LINE_JOIN_ROUND', 'LINE_JOIN_BEVEL'],
  LineOrientation: ['HORIZONTAL', 'VERTICAL_RIGHT_TO_LEFT', 'VERTICAL_LEFT_TO_RIGHT'],
  BaselineDirection: ['BASELINE_WITH_STREAM', 'BASELINE_VERTICAL_ROTATED', 'BASELINE_VERTICAL_CROSS_STREAM']
};

AEB.X.enumName = function (enumName, value) {
  return AEB.X.nameOf(enumName, AEB.X.ENUMS[enumName] || [], value);
};

// What the exporter reads beyond the fields of its contract, one table a section: [member, what p49 read at AE's default (probes/ae-26.5-macos/REPORT.md
// section 22), the enum its value names]. A member goes out under its own name only where it differs from that, so an untouched export does not grow and a
// reader that knows none of this reads it as it did, and a member a kind of layer does not have reads undefined and stays out (P3-39). A default of null
// is none: leading and kerning read undefined on a range no number was written to, with no mix (p49). src/ae/export-defaults.ts is this table in Node, and
// test/fake-ae/exporter-attrs.test.ts holds the two equal.
AEB.X.ATTRS = {
  layer: [
    ['threeDLayer', false], ['threeDPerChar', false], ['autoOrient', 'NO_AUTO_ORIENT', 'AutoOrientType'], ['quality', 'BEST', 'LayerQuality'],
    ['samplingQuality', 'BILINEAR', 'LayerSamplingQuality'], ['frameBlendingType', 'NO_FRAME_BLEND', 'FrameBlendingType'],
    ['preserveTransparency', false], ['effectsActive', true], ['audioEnabled', true], ['timeRemapEnabled', false]
  ],
  comp: [
    ['motionBlur', false], ['frameBlending', false], ['pixelAspect', 1], ['shutterAngle', 180], ['shutterPhase', 0], ['displayStartTime', 0], ['dropFrame', false],
    ['resolutionFactor', [1, 1]], ['preserveNestedFrameRate', false], ['preserveNestedResolution', false], ['renderer', 'ADBE Advanced 3d'],
    ['motionBlurSamplesPerFrame', 16], ['motionBlurAdaptiveSampleLimit', 128]
  ],
  marker: [['chapter', ''], ['cuePointName', ''], ['eventCuePoint', true], ['url', ''], ['frameTarget', '']],
  mask: [['rotoBezier', false], ['maskFeatherFalloff', 'FFO_SMOOTH', 'MaskFeatherFalloff'], ['maskMotionBlur', 'SAME_AS_LAYER', 'MaskMotionBlur']],
  // a document's own members, which a text of one style holds and no run does; font, size, fill, stroke, tracking, leading, baseline shift and the spaces have fields of their own
  text: [
    ['fauxBold', false], ['fauxItalic', false], ['horizontalScale', 1], ['verticalScale', 1], ['superscript', false], ['subscript', false], ['allCaps', false], ['smallCaps', false],
    ['tsume', 0], ['ligature', false], ['kerning', 0], ['digitSet', 'DEFAULT_DIGITS', 'DigitSet'], ['fontBaselineOption', 'FONT_NORMAL_BASELINE', 'FontBaselineOption'],
    ['autoKernType', 'METRIC_KERN', 'AutoKernType'], ['lineJoinType', 'LINE_JOIN_MITER', 'LineJoinType'], ['baselineDirection', 'BASELINE_WITH_STREAM', 'BaselineDirection'],
    ['noBreak', false], ['lineOrientation', 'HORIZONTAL', 'LineOrientation'], ['firstLineIndent', 0], ['startIndent', 0], ['endIndent', 0],
    ['direction', 'DIRECTION_LEFT_TO_RIGHT', 'ParagraphDirection'], ['leadingType', 'ROMAN_LEADING_TYPE', 'LeadingType'], ['autoHyphenate', true], ['everyLineComposer', false], ['hangingRoman', false]
  ],
  // the 25 members of a character range less the four RUN_FIELDS of 50-text, which every run sends
  run: [
    ['fauxBold', false], ['fauxItalic', false], ['horizontalScale', 1], ['verticalScale', 1], ['baselineShift', 0], ['tsume', 0], ['leading', null], ['autoLeading', true],
    ['ligature', false], ['kerning', null], ['digitSet', 'DEFAULT_DIGITS', 'DigitSet'], ['fontCapsOption', 'FONT_NORMAL_CAPS', 'FontCapsOption'],
    ['fontBaselineOption', 'FONT_NORMAL_BASELINE', 'FontBaselineOption'], ['autoKernType', 'METRIC_KERN', 'AutoKernType'], ['applyFill', true], ['applyStroke', false], ['strokeWidth', 1],
    ['strokeOverFill', true], ['lineJoinType', 'LINE_JOIN_MITER', 'LineJoinType'], ['baselineDirection', 'BASELINE_WITH_STREAM', 'BaselineDirection'], ['noBreak', false]
  ]
};

// One member as the table reads it: an enum by name, an array copied, and undefined where it reads so or throws.
AEB.X.attr = function (o, row) {
  var v;
  try {
    v = o[row[0]];
    if (v === null || typeof v === 'function') {
      return undefined;
    }
    return row[2] ? AEB.X.enumName(row[2], v) : AEB.X.copy(v);
  } catch (e) {
    return undefined;
  }
};

AEB.X.sameAttr = function (a, b) {
  return AEB.X.isArray(a) && AEB.X.isArray(b) ? a.join(',') === b.join(',') : a === b;
};

// Every member of a section of the table that differs from its default, written onto `out`, and each in its own try (AEB.X.attr).
AEB.X.differing = function (o, rows, out) {
  var i, v;
  for (i = 0; i < rows.length; i++) {
    v = AEB.X.attr(o, rows[i]);
    if (v !== undefined && !AEB.X.sameAttr(v, rows[i][1])) {
      out[rows[i][0]] = v;
    }
  }
  return out;
};

// Version gates (the builder's 10-caps rules, repeated because the exporter is a separate file).
AEB.X.caps = function () {
  var caps = { version: '0.0', major: 0, minor: 0 }, m;
  try {
    caps.version = String(app.version);
  } catch (e) {
    caps.version = '0.0';
  }
  m = /^(\d+)\.(\d+)/.exec(caps.version);
  if (m) {
    caps.major = parseInt(m[1], 10);
    caps.minor = parseInt(m[2], 10);
  }
  caps.atLeast = function (major, minor) {
    return caps.major > major || (caps.major === major && caps.minor >= minor);
  };
  caps.fontObject = caps.atLeast(24, 0);
  caps.characterRange = caps.atLeast(24, 3);
  caps.box246 = caps.atLeast(24, 6);
  caps.trackMatteLayer = caps.atLeast(23, 0);
  return caps;
};

// An identity token by the id grammar of src/ir/ids.ts, at the start of a line or after white space: what follows it on the line is the human's note (P3-28).
AEB.X.TOKEN_RE = /(^|\s)(aeb:(fig:I?\d+:\d+(;\d+:\d+)*|(cl|ae):[0-9A-HJKMNP-TV-Z]{26}|svg:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|lt:(\d+:\d+|comp:\S+)))/;
