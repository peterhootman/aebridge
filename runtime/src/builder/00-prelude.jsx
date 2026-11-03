// 00-prelude: the AEB namespace, the load guard and the small helpers every builder section uses.
//
// Hand-written ECMAScript 3 for After Effects ExtendScript (ARCHITECTURE.md sections 6.2 and 6.9). AE 26.5
// has no JSON object and none of the ES5 array or object helpers (measured, probe p01), so nothing in the
// runtime assumes them; lib/es3-shim.jsx exists but the runtime does not need it. Every section adds members to the
// one global AEB object; the entry script #includes lib/*.jsx and the manifest, then calls
// AEB.main(AEB_MANIFEST). Per-run state lives in the ctx object main() creates, never in AEB itself,
// because AE keeps globals alive between script runs in the same engine.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

if (typeof AEB !== 'object' || AEB === null) {
  AEB = {};
}

AEB.RUNTIME_VERSION = '0.1.0';

// The path of this file as ExtendScript reports it while the file loads (inside an #include it is the
// absolute path of the running script, measured p01). 30-locate tries it and its parent folders.
AEB.runtimeFile = (function () {
  try {
    return String($.fileName);
  } catch (e) {
    return '';
  }
}());

AEB.isArray = function (v) {
  return Object.prototype.toString.call(v) === '[object Array]';
};

AEB.has = function (o, k) {
  return o !== null && o !== undefined && Object.prototype.hasOwnProperty.call(o, k);
};

AEB.now = function () {
  return new Date().getTime();
};

// Milliseconds since the previous read of $.hiresTimer (reading it resets it).
AEB.hires = function () {
  try {
    return $.hiresTimer / 1000;
  } catch (e) {
    return 0;
  }
};

AEB.pad = function (n, width) {
  var s = String(n);
  while (s.length < width) {
    s = '0' + s;
  }
  return s;
};

// A two-level copy (an array of numbers, or an array of vertex pairs); the IR never nests deeper and the
// runtime never recurses.
AEB.copyArray = function (a) {
  var out = [], i;
  if (!AEB.isArray(a)) {
    return a;
  }
  for (i = 0; i < a.length; i++) {
    out.push(AEB.isArray(a[i]) ? a[i].slice(0) : a[i]);
  }
  return out;
};

// An Error carrying an aebridge code. The message starts with the code so a palette line names it.
AEB.error = function (code, message) {
  var e = new Error(code + ': ' + message);
  e.aebCode = code;
  return e;
};

AEB.errText = function (e) {
  try {
    return String(e && e.message !== undefined ? e.message : e);
  } catch (x) {
    return 'unprintable error';
  }
};

AEB.errLine = function (e) {
  try {
    return (e && typeof e.line === 'number') ? e.line : 0;
  } catch (x) {
    return 0;
  }
};

// Looks up an AE enum object by name through the global object with a typeof guard, so version-gated enums
// (BoxVerticalAlignment, BoxAutoFitPolicy, FontCapsOption, ...) are never referenced as bare identifiers
// (runtime/ts-exceptions.md). Returns null when the running AE does not define it.
AEB.enumObject = function (name) {
  var g, v = null;
  try {
    g = $.global;
    if (g && typeof g[name] !== 'undefined' && g[name] !== null) {
      return g[name];
    }
  } catch (e) {
    // fall through to the identifier lookup
  }
  // Host enums that are not reachable as properties of $.global are still identifiers; a name that does not
  // exist throws a ReferenceError here, which means "not on this version".
  if (/^[A-Za-z][A-Za-z0-9_]*$/.test(String(name))) {
    try {
      v = eval(String(name));
    } catch (e2) {
      v = null;
    }
  }
  return (v === undefined || v === null) ? null : v;
};

AEB.enumValue = function (enumName, member) {
  var o = AEB.enumObject(enumName);
  if (!o) {
    return undefined;
  }
  try {
    return o[member];
  } catch (e) {
    return undefined;
  }
};

// The identity token grammar of section 10.5: the first comment line that opens with a token, TOKEN_HEAD of src/ir/ids.ts: a line that opens like one and does not hold to it is a human's note (P3-36).
AEB.TOKEN_RE = /^aeb:(fig:I?\d+:\d+(;\d+:\d+)*|(cl|ae):[0-9A-HJKMNP-TV-Z]{26}|svg:[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|lt:(\d+:\d+|comp:\S+))/;

AEB.splitLines = function (s) {
  return String(s).split(/\r\n|\r|\n/);
};

// The identity token of an IR object with an id and an optional comment (layers: L.ae.comment; comps and
// folders: c.comment): the first comment line when it is a token, else 'aeb:' + id.
AEB.tokenOf = function (id, comment) {
  var first = comment ? AEB.splitLines(comment)[0] : '';
  if (AEB.TOKEN_RE.test(first)) {
    return first;
  }
  return 'aeb:' + id;
};

// The comment written into AE: the IR comment when it already starts with the token, else the token as the
// first line followed by the IR comment.
AEB.commentWithToken = function (token, comment) {
  var c = comment ? String(comment) : '';
  if (AEB.TOKEN_RE.test(AEB.splitLines(c)[0])) {
    return c;
  }
  return c.length ? token + '\r' + c : token;
};
