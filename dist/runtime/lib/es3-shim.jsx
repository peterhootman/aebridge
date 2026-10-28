// es3-shim.jsx: a trimmed ES5 polyfill subset for After Effects ExtendScript (ECMAScript 3).
//
// AE 26.5 has no Array.prototype.indexOf, map, forEach or filter, no Object.keys and no String.prototype.trim
// (measured, probe p01: typeof Array.prototype.map and Object.keys are "undefined"). The aebridge runtime and
// exporter do not depend on this file: they use plain loops. It is shipped in lib/ for hand-written helpers
// and for any emitted code that wants the methods, and every definition is guarded so an engine that already
// has the method keeps its own.
//
// Derived from extendscript-es5-shim (https://github.com/ExtendScript/extendscript-es5-shim), whose
// polyfills follow the MDN reference implementations. Changes: the subset above only; the callback check
// uses `typeof callback !== 'function'` instead of the ExtendScript-only `callback.__class__`, so the file
// also runs under the Node test harness; comments shortened.
//
// MIT License
//
// Copyright (c) Fabian Moron Zirfas and the extendscript-es5-shim contributors
//
// Permission is hereby granted, free of charge, to any person obtaining a copy of this software and
// associated documentation files (the "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included in all copies or substantial
// portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT
// LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO
// EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER
// IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE
// USE OR OTHER DEALINGS IN THE SOFTWARE.
//
// Caution: ES3 cannot define non-enumerable properties, so these methods are enumerable on every array.
// Never iterate an array with for-in anywhere in aebridge (the runtime and exporter never do).
// The es-x rules below forbid using these ES5 methods; this file defines them, so they are off here only.
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */
/* eslint-disable es-x/no-array-prototype-indexof, es-x/no-array-prototype-foreach, es-x/no-array-prototype-map, es-x/no-array-prototype-filter, es-x/no-object-keys, es-x/no-string-prototype-trim */

if (!Array.prototype.indexOf) {
  Array.prototype.indexOf = function (searchElement, fromIndex) {
    var o, len, n, k;
    if (this === undefined || this === null) {
      throw new TypeError('Array.prototype.indexOf called on null or undefined');
    }
    o = Object(this);
    len = o.length >>> 0;
    if (len === 0) {
      return -1;
    }
    n = +fromIndex || 0;
    if (Math.abs(n) === Infinity) {
      n = 0;
    }
    if (n >= len) {
      return -1;
    }
    k = Math.max(n >= 0 ? n : len - Math.abs(n), 0);
    while (k < len) {
      if (k in o && o[k] === searchElement) {
        return k;
      }
      k++;
    }
    return -1;
  };
}

if (!Array.prototype.forEach) {
  Array.prototype.forEach = function (callback, thisArg) {
    var o, len, t, k;
    if (this === undefined || this === null) {
      throw new TypeError('Array.prototype.forEach called on null or undefined');
    }
    o = Object(this);
    len = o.length >>> 0;
    if (typeof callback !== 'function') {
      throw new TypeError(callback + ' is not a function');
    }
    t = arguments.length > 1 ? thisArg : undefined;
    for (k = 0; k < len; k++) {
      if (k in o) {
        callback.call(t, o[k], k, o);
      }
    }
  };
}

if (!Array.prototype.map) {
  Array.prototype.map = function (callback, thisArg) {
    var o, len, t, a, k;
    if (this === undefined || this === null) {
      throw new TypeError('Array.prototype.map called on null or undefined');
    }
    o = Object(this);
    len = o.length >>> 0;
    if (typeof callback !== 'function') {
      throw new TypeError(callback + ' is not a function');
    }
    t = arguments.length > 1 ? thisArg : undefined;
    a = new Array(len);
    for (k = 0; k < len; k++) {
      if (k in o) {
        a[k] = callback.call(t, o[k], k, o);
      }
    }
    return a;
  };
}

if (!Array.prototype.filter) {
  Array.prototype.filter = function (callback, thisArg) {
    var o, len, t, res, i, val;
    if (this === undefined || this === null) {
      throw new TypeError('Array.prototype.filter called on null or undefined');
    }
    o = Object(this);
    len = o.length >>> 0;
    if (typeof callback !== 'function') {
      throw new TypeError(callback + ' is not a function');
    }
    res = [];
    t = arguments.length > 1 ? thisArg : undefined;
    for (i = 0; i < len; i++) {
      if (i in o) {
        val = o[i];
        if (callback.call(t, val, i, o)) {
          res.push(val);
        }
      }
    }
    return res;
  };
}

if (!Object.keys) {
  Object.keys = function (object) {
    var has = Object.prototype.hasOwnProperty, result = [], prop;
    if (Object(object) !== object) {
      throw new TypeError('Object.keys can only be called on Objects.');
    }
    for (prop in object) {
      if (has.call(object, prop)) {
        result.push(prop);
      }
    }
    return result;
  };
}

if (!String.prototype.trim) {
  // The no-break space and the byte order mark are written as escapes so the file stays ASCII.
  String.prototype.trim = function () {
    return this.replace(/^[\s\ufeff\u00a0]+|[\s\ufeff\u00a0]+$/g, '');
  };
}
