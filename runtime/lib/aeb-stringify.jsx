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
// A plain number is written with String(number), which on AE 26.5 keeps 15 significant digits at most, 14 decimals below
// 1 and 15 significant digits again below 1e-6 (measured p16 a, p17 a_forms). toFixed, toPrecision, toExponential and
// toSource stop at the same digits and pad with zeros, and toString(2) and (16) drop the fraction, so nothing native prints
// what a double holds. AEB.exact(v) marks a number that has to survive: AE keeps speeds and influences as doubles (p17
// b_stored), so the exporter writes those with AEB.exactText, 17 significant digits worked out from the bits. At about
// 0.1 ms a number on 26.5 (p20) it is for the fields that need it, not for every number in an export.
//
// Exposes AEB.stringify(value, depthCap), AEB.quote(string), AEB.isArray(value), AEB.crc32(asciiString), AEB.exact(number)
// and AEB.exactText(number).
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

AEB.EXACT_LIMB = 10000000;

AEB.exactMul = function (limbs, factor) {
  var carry = 0, i, x, base = AEB.EXACT_LIMB;
  for (i = 0; i < limbs.length; i++) {
    x = limbs[i] * factor + carry;
    carry = Math.floor(x / base);
    limbs[i] = x - carry * base;
  }
  while (carry > 0) {
    limbs.push(carry % base);
    carry = Math.floor(carry / base);
  }
};

AEB.exactZeros = function (n) {
  var s = '';
  while (n-- > 0) {
    s += '0';
  }
  return s;
};

// The decimal digits of a positive double, whole: m x 2^e with m a 53-bit integer, multiplied out in limbs of base 1e7.
// Returns { digits, point }: digits with the decimal point `point` places in. Every step is exact in doubles.
AEB.exactDigits = function (v) {
  var m = v, e = 0, limbs = [], k = 0, i, t, digits;
  while (m >= 9007199254740992) {
    m /= 2;
    e++;
  }
  while (m < 4503599627370496) {
    m *= 2;
    e--;
  }
  while (e < 0 && m % 2 === 0) {
    m /= 2;
    e++;
  }
  while (m > 0) {
    i = m % AEB.EXACT_LIMB;
    limbs.push(i);
    m = (m - i) / AEB.EXACT_LIMB;
  }
  if (e < 0) {
    k = -e;
    for (i = k; i >= 10; i -= 10) {
      AEB.exactMul(limbs, 9765625);
    }
    if (i > 0) {
      AEB.exactMul(limbs, Math.pow(5, i));
    }
  } else {
    for (i = e; i >= 20; i -= 20) {
      AEB.exactMul(limbs, 1048576);
    }
    if (i > 0) {
      AEB.exactMul(limbs, Math.pow(2, i));
    }
  }
  digits = String(limbs[limbs.length - 1]);
  for (i = limbs.length - 2; i >= 0; i--) {
    t = String(limbs[i]);
    digits += AEB.exactZeros(7 - t.length) + t;
  }
  return { digits: digits, point: digits.length - k };
};

// A number as JSON text that parses back to the same double in a correct parser (Node's): 17 significant digits, the same
// answer as toPrecision(17) in Node, checked over 200,014 doubles and on 26.5 over 64 (p17 exactSample). ExtendScript's own
// parseFloat is not such a parser, it misread 295 of 2,000 of these strings by an ulp, so nothing here tests a shorter
// form with it. An integer below 1e15 needs none of this.
AEB.exactText = function (v) {
  var neg, d, digits, point, i, up;
  if (!isFinite(v)) {
    return 'null';
  }
  if (v === 0) {
    return '0';
  }
  if (Math.floor(v) === v && Math.abs(v) < 1e15) {
    return String(v);
  }
  neg = v < 0;
  d = AEB.exactDigits(neg ? -v : v);
  digits = d.digits;
  point = d.point;
  if (digits.length > 17) {
    up = digits.charCodeAt(17) >= 53;
    digits = digits.substring(0, 17);
    for (i = 16; up && i >= 0; i--) {
      if (digits.charAt(i) === '9') {
        digits = digits.substring(0, i) + '0' + digits.substring(i + 1);
      } else {
        digits = digits.substring(0, i) + String(digits.charCodeAt(i) - 47) + digits.substring(i + 1);
        up = false;
      }
    }
    if (up) {
      digits = '1' + digits.substring(0, 16);
      point++;
    }
  }
  i = digits.length;
  while (i > 1 && digits.charAt(i - 1) === '0') {
    i--;
  }
  digits = digits.substring(0, i);
  if (point > 21 || point < -5) {
    digits = digits.charAt(0) + (digits.length > 1 ? '.' + digits.substring(1) : '') + 'e' + (point > 0 ? '+' : '-') + Math.abs(point - 1);
  } else if (point <= 0) {
    digits = '0.' + AEB.exactZeros(-point) + digits;
  } else if (digits.length <= point) {
    digits += AEB.exactZeros(point - digits.length);
  } else {
    digits = digits.substring(0, point) + '.' + digits.substring(point);
  }
  return (neg ? '-' : '') + digits;
};

AEB.ExactNumber = function (v) {
  this.v = v;
};

// Marks a number for AEB.exactText when it is serialized.
AEB.exact = function (v) {
  return new AEB.ExactNumber(v);
};

// Serializes a primitive. Returns the JSON text, null for a container (object or array) and undefined for a
// value JSON cannot carry (undefined, a function).
AEB.stringifyPrimitive = function (v) {
  var t = typeof v;
  if (v === null) {
    return 'null';
  }
  if (v instanceof AEB.ExactNumber) {
    return AEB.exactText(v.v);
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
