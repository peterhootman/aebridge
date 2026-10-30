// 10-config (exporter): self-location, the lib files and the export configuration.
//
// The exporter sits at the root of a handoff folder beside lib/ and aeb-export.config.jsx. The libs are
// loaded with $.evalFile after an existence check, and the config is read and evaluated inside a function,
// so a missing file is a message in the report palette instead of a missing-#include modal. The config
// (section 6.1) is `var AEB_EXPORT = { buildId, manifest, scope: 'full' | 'delta', full, channel }`; when it
// is absent a small dialog asks for the channel. One optional key beyond 6.1: groupAttrs (default false), which
// adds the Mask Atom attributes to the export (30-props) once ExportDoc carries them. This exporter writes full exports: a 'delta' request is
// exported in full and the report palette says so (the compare against the build's chunks of section 11.1
// is not implemented yet), which readExport accepts because a full export carries every property.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

AEB.X.bundleDir = function () {
  var starts = [AEB.X.selfFile], i, f;
  try {
    starts.push(String($.fileName));
  } catch (e) {
    // ignore
  }
  for (i = 0; i < starts.length; i++) {
    if (!starts[i]) {
      continue;
    }
    try {
      f = new File(starts[i]);
      if (f.parent && new File(f.parent.absoluteURI + '/lib/aeb-stringify.jsx').exists) {
        return f.parent;
      }
      if (f.parent && f.parent.parent && new File(f.parent.parent.absoluteURI + '/lib/aeb-stringify.jsx').exists) {
        return f.parent.parent;
      }
    } catch (e2) {
      // keep looking
    }
  }
  f = new File(AEB.X.selfFile || starts[starts.length - 1]);
  return f.parent;
};

// Always the bundle's own copies: AE's main engine keeps globals for the session, so an AEB.stringify or
// AEB.evidence left by an earlier run (another handoff folder, another runtime version) must not be reused. The
// lib files only (re)assign members of AEB, so loading them again is harmless.
AEB.X.loadLibs = function (dir) {
  var need = ['lib/aeb-stringify.jsx', 'lib/aeb-evidence.jsx'], i, f;
  for (i = 0; i < need.length; i++) {
    f = new File(dir.absoluteURI + '/' + need[i]);
    if (!f.exists) {
      throw new Error('LIB_MISSING: ' + need[i] + ' is missing next to aeb-export.jsx');
    }
    $.evalFile(f);
  }
};

// Evaluates `var NAME = {...};` text inside this function and returns NAME's value.
AEB.X.evalVar = function (aebText, aebVarName) {
  eval(aebText);
  return eval(aebVarName);
};

AEB.X.readText = function (f) {
  var text;
  f.encoding = 'UTF-8';
  if (!f.open('r')) {
    throw new Error('cannot open ' + f.fsName);
  }
  try {
    text = f.read();
  } finally {
    f.close();
  }
  return text;
};

// Whether aeb ae run launched this script (src/ae/launch.ts writes the file into the bundle before it starts osascript
// and removes it afterwards; 30-locate of the builder has the same check). Only its existence is read, which needs no
// write preference. Never throws.
AEB.X.UNATTENDED_SIDECAR = 'EVIDENCE/.unattended';

AEB.X.isUnattended = function () {
  try {
    return new File(AEB.X.bundleDir().absoluteURI + '/' + AEB.X.UNATTENDED_SIDECAR).exists;
  } catch (e) {
    return false;
  }
};

AEB.X.defaultConfig = function () {
  return { buildId: null, manifest: null, scope: 'full', full: true, channel: 'folders', fromDialog: true };
};

// The fallback dialog when aeb-export.config.jsx is absent: pick the channel or cancel.
AEB.X.configDialog = function () {
  var cfg = AEB.X.defaultConfig(), w, dd, res;
  try {
    w = new Window('dialog', 'aebridge export');
    w.orientation = 'column';
    w.alignChildren = ['fill', 'top'];
    w.add('statictext', undefined, 'aeb-export.config.jsx was not found next to this script.');
    w.add('statictext', undefined, 'Export channel:');
    dd = w.add('dropdownlist', undefined, ['folders (saved .aep, works without file access)', 'file (needs file access)', 'pages (copy text by hand)']);
    dd.selection = 0;
    w.add('button', undefined, 'Export', { name: 'ok' });
    w.add('button', undefined, 'Cancel', { name: 'cancel' });
    res = w.show();
    if (res !== 1) {
      return null;
    }
    cfg.channel = dd.selection && dd.selection.index === 1 ? 'file' : (dd.selection && dd.selection.index === 2 ? 'pages' : 'folders');
  } catch (e) {
    // no ScriptUI: export with the defaults
    AEB.X.closeModal(w);
  }
  return cfg;
};

// The config file beside the exporter wins; a global AEB_EXPORT is used only when a test harness marked it
// (harness: true), never one an earlier run left in AE's persistent engine; the dialog is the last resort.
AEB.X.readConfig = function (ctx, dir) {
  var f = new File(dir.absoluteURI + '/aeb-export.config.jsx'), text, m, cfg, g;
  if (!f.exists) {
    g = AEB.X.global('AEB_EXPORT');
    if (g && typeof g === 'object' && g.harness === true) {
      ctx.notes.push('aeb-export.config.jsx not found; using the AEB_EXPORT already defined');
      return g;
    }
    if (ctx.unattended) {
      ctx.notes.push('aeb-export.config.jsx not found; an unattended run shows no dialog, so the defaults apply');
      return AEB.X.defaultConfig();
    }
    ctx.notes.push('aeb-export.config.jsx not found; settings from the dialog');
    return AEB.X.configDialog();
  }
  text = AEB.X.readText(f);
  m = /\bvar\s+(AEB_EXPORT)\s*=/.exec(text);
  if (!m) {
    throw new Error('CONFIG_UNPARSABLE: aeb-export.config.jsx does not declare var AEB_EXPORT');
  }
  cfg = AEB.X.evalVar(text, 'AEB_EXPORT');
  if (!cfg || typeof cfg !== 'object') {
    throw new Error('CONFIG_UNPARSABLE: AEB_EXPORT is not an object');
  }
  return cfg;
};
