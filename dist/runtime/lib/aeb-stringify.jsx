// aeb-stringify.jsx: ASCII-only JSON serialization for After Effects ExtendScript (ECMAScript 3).
//
// ExtendScript on AE 26.5 has no JSON object (measured, probe p01) and this file deliberately does not use
// json2. Output rules (ARCHITECTURE.md sections 6.1, 6.8 and 11.1):
//   - pure ASCII: every code point below 0x20 or above 0x7E is written as a \uXXXX escape (\n, \r, \t, \b and
//     \f keep their short forms), so Windows code pages, BOMs and the folder channel cannot corrupt the text;
//   - no whitespace outside strings, so the evidence channel never has to split next to a space that matters;
//   - NaN and the infinities become null, -0 becomes 0, undefined and function members are skipped inside
//     objects and become null inside arrays (the JSON.stringify rules);
//   - iterative with an explicit stack: the ExtendScript engine overruns its call stack at 479 frames
//     (measured, probe p08), and the export trees are deep, so nothing here recurses.
// Node parses the result with JSON.parse; U+2028 and U+2029 inside strings come out escaped, which is legal
// JSON and never reaches ExtendScript source.
//
// Exposes AEB.stringify(value, depthCap), AEB.quote(string), AEB.isArray(value) and AEB.crc32(asciiString).
/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */

if (typeof AEB !== 'object' || AEB === null) {
  AEB = {};
}

AEB.isArray = function (v) {
  return Object.prototype.toString.call(v) === '[object Array]';
};

AEB.HEX_DIGITS = '0123456789abcdef';

AEB.hex4 = function (c) {
  var h = AEB.HEX_DIGITS;
  return h.charAt((c >> 12) & 15) + h.charAt((c >> 8) & 15) + h.charAt((c >> 4) & 15) + h.charAt(c & 15);
};

// Quotes one string as a JSON string literal, ASCII only.
AEB.quote = function (s) {
  var out = ['"'], i, c, n, start = 0;
  s = String(s);
  n = s.length;
  for (i = 0; i < n; i++) {
    c = s.charCodeAt(i);
    if (c >= 0x20 && c <= 0x7e && c !== 0x22 && c !== 0x5c) {
      continue;
    }
    if (i > start) {
      out.push(s.substring(start, i));
    }
    if (c === 0x22) {
      out.push('\\"');
    } else if (c === 0x5c) {
      out.push('\\\\');
    } else if (c === 0x0a) {
      out.push('\\n');
    } else if (c === 0x0d) {
      out.push('\\r');
    } else if (c === 0x09) {
      out.push('\\t');
    } else if (c === 0x08) {
      out.push('\\b');
    } else if (c === 0x0c) {
      out.push('\\f');
    } else {
      out.push('\\u' + AEB.hex4(c));
    }
    start = i + 1;
  }
  if (start < n) {
    out.push(s.substring(start, n));
  }
  out.push('"');
  return out.join('');
};

// Serializes a primitive. Returns the JSON text, null for a container (object or array) and undefined for a
// value JSON cannot carry (undefined, a function).
AEB.stringifyPrimitive = function (v) {
  var t = typeof v;
  if (v === null) {
    return 'null';
  }
  if (t === 'undefined' || t === 'function') {
    return undefined;
  }
  if (t === 'boolean') {
    return v ? 'true' : 'false';
  }
  if (t === 'number') {
    if (!isFinite(v)) {
      return 'null';
    }
    if (v === 0) {
      return '0';
    }
    return String(v);
  }
  if (t === 'string') {
    return AEB.quote(v);
  }
  if (t === 'object') {
    if (v instanceof String) {
      return AEB.quote(String(v));
    }
    if (v instanceof Number) {
      return isFinite(Number(v)) ? (Number(v) === 0 ? '0' : String(Number(v))) : 'null';
    }
    if (v instanceof Boolean) {
      return v.valueOf() ? 'true' : 'false';
    }
    return null;
  }
  return AEB.quote(String(v));
};

// Own enumerable keys in for-in order (insertion order in ExtendScript).
AEB.ownKeys = function (o) {
  var keys = [], k, has = Object.prototype.hasOwnProperty;
  for (k in o) {
    if (has.call(o, k)) {
      keys.push(k);
    }
  }
  return keys;
};

// Serializes any JSON-shaped value without recursion. depthCap bounds the nesting (a cycle guard, not a
// stack guard: the walk is iterative); it defaults to 10000 and throws AEB_STRINGIFY_DEPTH when exceeded.
AEB.stringify = function (root, depthCap) {
  var out = [], stack = [], cap = depthCap > 0 ? depthCap : 10000;
  var pending = root, hasPending = true, frame, val, key, s, got;
  for (;;) {
    if (hasPending) {
      hasPending = false;
      s = AEB.stringifyPrimitive(pending);
      if (s === null) {
        if (stack.length >= cap) {
          throw new Error('AEB_STRINGIFY_DEPTH: nesting deeper than ' + cap);
        }
        if (AEB.isArray(pending)) {
          out.push('[');
          stack.push({ arr: true, v: pending, i: 0, n: 0, keys: null });
        } else {
          out.push('{');
          stack.push({ arr: false, v: pending, i: 0, n: 0, keys: AEB.ownKeys(pending) });
        }
      } else {
        out.push(s === undefined ? 'null' : s);
      }
    }
    if (stack.length === 0) {
      break;
    }
    frame = stack[stack.length - 1];
    if (frame.arr) {
      if (frame.i < frame.v.length) {
        if (frame.i > 0) {
          out.push(',');
        }
        pending = frame.v[frame.i];
        frame.i++;
        hasPending = true;
      } else {
        out.push(']');
        stack.pop();
      }
    } else {
      while (frame.i < frame.keys.length) {
        key = frame.keys[frame.i];
        frame.i++;
        got = true;
        try {
          val = frame.v[key];
        } catch (e) {
          got = false;
        }
        if (!got || val === undefined || typeof val === 'function') {
          continue;
        }
        if (frame.n > 0) {
          out.push(',');
        }
        out.push(AEB.quote(key));
        out.push(':');
        frame.n++;
        pending = val;
        hasPending = true;
        break;
      }
      if (!hasPending) {
        out.push('}');
        stack.pop();
      }
    }
  }
  return out.join('');
};

// CRC-32 (IEEE 802.3, the zlib polynomial) over the low byte of each character code, as hex. Used for the
// checksum line of the report palette and the `#aeb-page <n>/<N> <crc32>` trailers of the pages channel;
// the inputs are ASCII, so the low byte is the whole character.
AEB.crcTable = null;

AEB.crc32 = function (s) {
  var t = AEB.crcTable, i, j, c, crc, hex;
  if (!t) {
    t = [];
    for (i = 0; i < 256; i++) {
      c = i;
      for (j = 0; j < 8; j++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      t.push(c >>> 0);
    }
    AEB.crcTable = t;
  }
  s = String(s);
  crc = 0xffffffff;
  for (i = 0; i < s.length; i++) {
    crc = t[(crc ^ s.charCodeAt(i)) & 0xff] ^ (crc >>> 8);
  }
  crc = (crc ^ 0xffffffff) >>> 0;
  hex = crc.toString(16);
  while (hex.length < 8) {
    hex = '0' + hex;
  }
  return hex;
};
