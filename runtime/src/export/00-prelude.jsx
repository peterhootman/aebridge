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
// reliably enumerable). Returns the number as a string when nothing matches.
AEB.X.nameOf = function (enumName, names, value) {
  var e = AEB.X.global(enumName), i;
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
  BoxAutoFitPolicy: ['NONE', 'HEIGHT_CURSOR', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE']
};

AEB.X.enumName = function (enumName, value) {
  return AEB.X.nameOf(enumName, AEB.X.ENUMS[enumName] || [], value);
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

AEB.X.TOKEN_RE = /^aeb:(fig|cl|ae|svg|lt):/;

// A ULID (Crockford base32: 48-bit millisecond time, 80 random bits) for aeb:ae:<ulid> tokens.
AEB.X.ULID_CHARS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

AEB.X.ulid = function () {
  var t = AEB.X.now(), time = [], rand = [], i;
  for (i = 0; i < 10; i++) {
    time.unshift(AEB.X.ULID_CHARS.charAt(t % 32));
    t = Math.floor(t / 32);
  }
  for (i = 0; i < 16; i++) {
    rand.push(AEB.X.ULID_CHARS.charAt(Math.floor(Math.random() * 32)));
  }
  return time.join('') + rand.join('');
};
