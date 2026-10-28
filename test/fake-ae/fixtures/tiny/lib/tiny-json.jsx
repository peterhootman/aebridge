// tiny-json.jsx: ASCII-only JSON stringify for the fake AE's hand-written test bundle (ECMAScript 3).
// Every code point outside 0x20..0x7E is written as \uXXXX, so the text survives item names and code pages.
// A test fixture, not the runtime's aeb-stringify.jsx; it recurses only as deep as the data (capped at 64).
var TJSON = {};
TJSON.hex4 = function (c) {
  var h = c.toString(16);
  while (h.length < 4) {
    h = '0' + h;
  }
  return h;
};
TJSON.quote = function (s) {
  var out = [];
  var i, c, ch;
  out.push('"');
  for (i = 0; i < s.length; i++) {
    c = s.charCodeAt(i);
    ch = s.charAt(i);
    if (ch === '"') {
      out.push('\\"');
    } else if (ch === '\\') {
      out.push('\\\\');
    } else if (c < 0x20 || c > 0x7e) {
      out.push('\\u' + TJSON.hex4(c));
    } else {
      out.push(ch);
    }
  }
  out.push('"');
  return out.join('');
};
TJSON.stringify = function (v, depth) {
  var d = depth || 0;
  var t = typeof v;
  var parts, i, k;
  if (d > 64) {
    return 'null';
  }
  if (v === null || v === undefined || t === 'function') {
    return 'null';
  }
  if (t === 'number') {
    return isFinite(v) ? String(v) : 'null';
  }
  if (t === 'boolean') {
    return v ? 'true' : 'false';
  }
  if (t === 'string') {
    return TJSON.quote(v);
  }
  if (v instanceof Array) {
    parts = [];
    for (i = 0; i < v.length; i++) {
      parts.push(TJSON.stringify(v[i], d + 1));
    }
    return '[' + parts.join(',') + ']';
  }
  parts = [];
  for (k in v) {
    if (v.hasOwnProperty(k) && typeof v[k] !== 'function' && v[k] !== undefined) {
      parts.push(TJSON.quote(k) + ':' + TJSON.stringify(v[k], d + 1));
    }
  }
  return '{' + parts.join(',') + '}';
};
