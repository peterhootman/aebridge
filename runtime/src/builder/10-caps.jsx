// 10-caps: what the running After Effects can do, and which calibration entry the build uses.
//
// Version gates are decided by major.minor of app.version ('26.5x89' on the probe machine, measured p01),
// compared as integers so a future 24.10 is never read as 24.1. Feature floors (section 6.2): setTrackMatte
// 23.0, fontObject and getFontsByPostScriptName 24.0, characterRange 24.3, usedFonts 24.5,
// boxVerticalAlignment, boxFirstBaselineAlignmentMinimum, boxAutoFitPolicy and freezeSyncSubstitutedFonts
// 24.6, hasGlyphsFor 25.1. Every use site still guards with typeof, because a floor is a promise, not a fact.
//
// The calibration entry is AEB_MANIFEST.calibration['<major.minor>-<os>'] (os 'mac' or 'win'); when the
// running target has none, 'default' is used, the run is in conservative mode (section 6.7) and run.json
// carries CALIBRATION_DEFAULT with the live version.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.parseVersion = function (s) {
  var m = /^(\d+)\.(\d+)/.exec(String(s)), f;
  if (m) {
    return { major: parseInt(m[1], 10), minor: parseInt(m[2], 10) };
  }
  f = parseFloat(s);
  return { major: isNaN(f) ? 0 : Math.floor(f), minor: 0 };
};

AEB.osKey = function (os) {
  var s = String(os).toLowerCase();
  if (s.indexOf('mac') >= 0) {
    return 'mac';
  }
  if (s.indexOf('win') >= 0) {
    return 'win';
  }
  return 'other';
};

AEB.computeCaps = function () {
  var caps = {}, v;
  try {
    caps.version = String(app.version);
  } catch (e) {
    caps.version = '0.0';
  }
  try {
    caps.buildNumber = Number(app.buildNumber) || 0;
  } catch (e2) {
    caps.buildNumber = 0;
  }
  try {
    caps.esVersion = String($.version);
  } catch (e3) {
    caps.esVersion = '';
  }
  try {
    caps.osName = String($.os);
  } catch (e4) {
    caps.osName = '';
  }
  v = AEB.parseVersion(caps.version);
  caps.major = v.major;
  caps.minor = v.minor;
  caps.mm = v.major + '.' + v.minor;
  caps.os = AEB.osKey(caps.osName);
  caps.atLeast = function (major, minor) {
    return caps.major > major || (caps.major === major && caps.minor >= minor);
  };
  caps.setTrackMatte = caps.atLeast(23, 0);
  caps.fontObject = caps.atLeast(24, 0);
  caps.characterRange = caps.atLeast(24, 3);
  caps.usedFonts = caps.atLeast(24, 5);
  caps.boxVerticalAlignment = caps.atLeast(24, 6);
  caps.boxFirstBaselineAlignmentMinimum = caps.atLeast(24, 6);
  caps.boxAutoFitPolicy = caps.atLeast(24, 6);
  caps.freezeSync = caps.atLeast(24, 6);
  caps.hasGlyphsFor = caps.atLeast(25, 1);
  return caps;
};

// Defaults for runtime.* when the manifest entry lacks a limit (the same numbers calibration.json carries as
// defaults; 26.5-mac measured or bounded them, probe p08).
AEB.DEFAULT_LIMITS = {
  chunkBytes: 262144,
  lineChars: 2000,
  folderChunkChars: 200,
  evidenceMaxBytes: 524288,
  pageChars: 30720,
  maxDepth: 400
};

AEB.initCaps = function (ctx) {
  var table, key, entry, limits, k;
  ctx.caps = AEB.computeCaps();
  ctx.run.app = {
    version: ctx.caps.version,
    buildNumber: ctx.caps.buildNumber,
    esVersion: ctx.caps.esVersion,
    os: ctx.caps.osName
  };
  table = ctx.manifest.calibration || {};
  key = ctx.caps.mm + '-' + ctx.caps.os;
  entry = AEB.has(table, key) ? table[key] : null;
  if (entry) {
    ctx.calKey = key;
    ctx.cal = entry;
    ctx.conservative = false;
  } else {
    ctx.calKey = 'default';
    ctx.cal = AEB.has(table, 'default') ? table['default'] : {};
    ctx.conservative = true;
    AEB.warn(ctx, 'evidence', 'CALIBRATION_DEFAULT', null,
      'no calibration entry for ' + key + ' (live version ' + ctx.caps.version + ', ' + ctx.caps.osName +
      '); running in conservative mode with the default entry');
  }
  ctx.run.calibration = ctx.calKey;
  limits = {};
  for (k in AEB.DEFAULT_LIMITS) {
    if (AEB.has(AEB.DEFAULT_LIMITS, k)) {
      limits[k] = AEB.DEFAULT_LIMITS[k];
    }
  }
  if (ctx.cal && ctx.cal.limits) {
    for (k in ctx.cal.limits) {
      if (AEB.has(ctx.cal.limits, k) && typeof ctx.cal.limits[k] === 'number') {
        limits[k] = ctx.cal.limits[k];
      }
    }
  }
  ctx.limits = limits;
};

// True when the calibration entry in use lists name (or a parent key of it) as measured.
AEB.calMeasured = function (ctx, name) {
  var list = (ctx.cal && AEB.isArray(ctx.cal.measured)) ? ctx.cal.measured : [], i, m;
  for (i = 0; i < list.length; i++) {
    m = String(list[i]);
    if (m === name || name.indexOf(m + '.') === 0) {
      return true;
    }
  }
  return false;
};
