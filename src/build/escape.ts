// The only code that turns data into ExtendScript source (ARCHITECTURE.md sections 6.3, 6.9 and 15).
//
// jsString() emits a double-quoted ES3 string literal that is pure ASCII: '"', '\', every control character, DEL,
// every code unit above 0x7E, and the '<' of '</' and '<!--' and the '*' of '*/' are written as \uXXXX. U+2028 and
// U+2029 never reach a .jsx in any form: ExtendScript treats U+2028 as a line terminator even inside a string literal
// (measured, the one parse-error modal of the probe suite) and whether the escaped form parses was never measured, so
// both are replaced by U+FFFD first (the importer reports TEXT_LINE_SEPARATOR_REPLACED; build reports it again when a
// separator reaches emission). The backslash is written as \, never as '\\', so a literal backslash followed by
// 'u2028' in the data can never read as the escaped separator to the ES3 gate's regex.
//
// The CI gate (scripts/es3-gate.mjs and src/build/ast-gate.ts) rejects the text `JSON.`, `Object.keys`, `.map(` and the
// other ES5 array calls, and the identifier `console` anywhere outside lib/, string literals included. Data that happens
// to contain those spellings (a layer named "Game console") is neutralized by escaping one character of the match
// (. for the dot, c for the c); the string value is unchanged.
//
// The literal writer serializes a JSON-shaped value (objects, arrays, strings, finite numbers, booleans, null) into ES3
// source lines no longer than `lineChars`, every key quoted, no trailing commas, iteratively (no recursion, so a document
// nested thousands of groups deep serializes). A string literal longer than a line is split into pieces joined by '+'
// across lines (ES3 has no line continuation); the AST gate accepts exactly that string concatenation and nothing else.

export const GATE_GUARDS: readonly RegExp[] = [
  /\bJSON\s*\./,
  /\bObject\s*\.\s*keys\b/,
  /\.\s*(map|forEach|filter|reduce|some|every)\s*\(/,
  /\bconsole\b/,
];

// The escaped line separators the gate rejects (scripts/es3-gate.mjs uses the same expression).
export const ESCAPED_SEPARATOR = /\\u202[89]/i;

const HEX = '0123456789ABCDEF';
function u(c: number): string {
  return '\\u' + HEX[(c >> 12) & 15] + HEX[(c >> 8) & 15] + HEX[(c >> 4) & 15] + HEX[c & 15];
}

/** Count of U+2028 and U+2029 code units in a string (each one becomes U+FFFD on emission). */
export function lineSeparatorCount(s: string): number {
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c === 0x2028 || c === 0x2029) n++;
  }
  return n;
}

/** The string value a literal from jsString(s) evaluates to: s with U+2028 and U+2029 replaced by U+FFFD. */
export function emittedValue(s: string): string {
  return s.replace(/[\u2028\u2029]/g, '\uFFFD');
}

function escapeBody(s: string): string {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    let c = s.charCodeAt(i);
    if (c === 0x2028 || c === 0x2029) c = 0xfffd;
    if (c < 0x20 || c > 0x7e || c === 0x22 || c === 0x5c) {
      out.push(u(c));
    } else if (c === 0x3c) {
      // '<' of '</' and '<!--'
      const next = s.charCodeAt(i + 1);
      out.push(next === 0x2f || next === 0x21 ? u(c) : '<');
    } else if (c === 0x2a) {
      // '*' of '*/'
      out.push(s.charCodeAt(i + 1) === 0x2f ? u(c) : '*');
    } else {
      out.push(String.fromCharCode(c));
    }
  }
  return out.join('');
}

const NEUTRALIZE: readonly { re: RegExp; fix: (m: string) => string }[] = [
  { re: /\bJSON\s*\./g, fix: (m) => m.slice(0, -1) + '\\u002E' },
  { re: /\bObject\s*\.\s*keys\b/g, fix: (m) => m.replace('.', '\\u002E') },
  { re: /\.\s*(map|forEach|filter|reduce|some|every)\s*\(/g, fix: (m) => '\\u002E' + m.slice(1) },
  { re: /\bconsole\b/g, fix: () => '\\u0063onsole' },
];

function neutralize(body: string): string {
  let text = body;
  // Each replacement inserts a backslash escape that cannot start a new match; the loop is a guard, not a fixpoint search.
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    for (const { re, fix } of NEUTRALIZE) {
      re.lastIndex = 0;
      if (re.test(text)) {
        re.lastIndex = 0;
        text = text.replace(re, fix);
        changed = true;
      }
    }
    if (!changed) break;
  }
  return text;
}

/** The escaped body of a string literal, without the quotes. Pure ASCII, gate-safe. */
export function escapeString(s: string): string {
  if (typeof s !== 'string') throw new TypeError(`jsString: expected a string, got ${typeof s}`);
  return neutralize(escapeBody(s));
}

/** A double-quoted ES3 string literal for s (section 15). The literal evaluates to emittedValue(s). */
export function jsString(s: string): string {
  return '"' + escapeString(s) + '"';
}

/** A finite number as ES3 source ('-0' is written as 0). Throws on NaN and infinities. */
export function jsNumber(n: number): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new TypeError(`jsNumber: ${String(n)} is not a finite number`);
  if (n === 0) return '0';
  return String(n);
}

/**
 * [m, k], meaning m / 2^k: the exact form of a double, m an odd integer below 2^53, so the parser reads it whole and halving it k
 * times in ExtendScript gives back n exactly.
 */
export function exactPair(n: number): [number, number] {
  const bits = new DataView(new ArrayBuffer(8));
  bits.setFloat64(0, Math.abs(n));
  const hi = bits.getUint32(0);
  const biased = (hi >>> 20) & 0x7ff;
  let mantissa = (BigInt((hi & 0xfffff) + (biased ? 0x100000 : 0)) << 32n) | BigInt(bits.getUint32(4));
  let halvings = 1075 - (biased || 1);
  while (mantissa % 2n === 0n) {
    mantissa /= 2n;
    halvings--;
  }
  return [Number(mantissa) * Math.sign(n), halvings];
}

/** The number an [m, k] stands for, as AEB.dataNumber works it out. */
export function exactValue(pair: readonly [number, number]): number {
  let v = pair[0];
  for (let k = pair[1]; k > 0; k--) v /= 2;
  return v;
}

/** True when ExtendScript's literal parser cannot be trusted with this text: over 15 significant digits, over 17 fraction digits, or an exponent. */
function literalIsUnsafe(text: string): boolean {
  if (/e/i.test(text)) return true;
  if ((text.split('.')[1] ?? '').length > 17) return true;
  return text.replace(/^-/, '').replace('.', '').replace(/^0+/, '').length > 15;
}

/**
 * A key's speed or influence, the two numbers AE stores as doubles and the gate compares as doubles (ruling L-1). A chunk reaches
 * ExtendScript through a literal parser that is not correctly rounded: it reads the digits as one integer and divides once, cutting
 * at 17 fraction digits, and 251 of 2,277 real speeds and influences came back wrong, by up to 43 ulps (p21; 15 digits or fewer were
 * all right). So a literal that risks it goes out as the pair [m, k], which AEB.dataNumber turns back into the same double (ruling
 * L-9). A pair keeps a chunk pure data: nothing in it is computed until the runtime reads it. A whole number has nothing to lose.
 */
function isExactField(path: readonly string[]): boolean {
  const field = path[path.length - 1];
  const list = path[path.length - 3];
  return (field === 'speed' || field === 'influence') && (list === 'easeIn' || list === 'easeOut');
}

function exactToken(n: number): string | null {
  if (!Number.isFinite(n) || Number.isInteger(n)) return null;
  if (!literalIsUnsafe(String(n))) return null;
  const [m, k] = exactPair(n);
  return `[${m},${k}]`;
}

// ---------------------------------------------------------------- literal writer

/** Pre-serialized array elements (each a list of lines), spliced into an array literal as is. */
export class RawElements {
  readonly items: readonly string[][];
  constructor(items: readonly string[][]) {
    this.items = items;
  }
}

/** Pre-serialized object members (each a list of lines starting with its quoted key), spliced into an object literal. */
export class RawMembers {
  readonly members: readonly string[][];
  constructor(members: readonly string[][]) {
    this.members = members;
  }
}

export interface WriterOptions {
  lineChars?: number; // default 2000 (runtime.lineChars)
}

type Frame =
  | { t: 'obj'; ref: object; entries: [string, unknown][]; i: number }
  | { t: 'arr'; ref: object; items: readonly unknown[]; i: number }
  | { t: 'rawArr'; items: readonly string[][]; i: number }
  | { t: 'rawObj'; members: readonly string[][]; i: number };

class LineWriter {
  readonly lines: string[] = [];
  private cur = '';
  private readonly width: number;

  constructor(width: number) {
    if (!Number.isInteger(width) || width < 40) throw new RangeError(`lineChars must be an integer >= 40, got ${width}`);
    this.width = width;
  }

  token(t: string): void {
    if (this.cur.length + t.length <= this.width) {
      this.cur += t;
      return;
    }
    if (this.cur.length > 0) this.flush();
    if (t.length <= this.width) {
      this.cur = t;
      return;
    }
    throw new RangeError(`token of ${t.length} characters exceeds the line limit ${this.width}`);
  }

  // A string literal body, split into '+'-joined pieces when it does not fit on the current line.
  str(body: string): void {
    const whole = '"' + body + '"';
    if (this.cur.length + whole.length <= this.width) {
      this.cur += whole;
      return;
    }
    if (whole.length <= this.width) {
      this.flush();
      this.cur = whole;
      return;
    }
    // Split at escape boundaries: a unit is one character or one 6-character \uXXXX escape.
    if (this.cur.length > 0) this.flush();
    const max = this.width - 4; // '"' + piece + '"' + ' +'
    let piece = '';
    let i = 0;
    while (i < body.length) {
      const unit = body.charCodeAt(i) === 0x5c ? body.slice(i, i + 6) : body.charAt(i);
      if (piece.length + unit.length > max) {
        this.lines.push('"' + piece + '" +');
        piece = '';
      }
      piece += unit;
      i += unit.length;
    }
    this.cur = '"' + piece + '"';
  }

  raw(lines: readonly string[]): void {
    if (lines.length === 0) return;
    this.flush();
    for (let k = 0; k < lines.length - 1; k++) this.lines.push(lines[k] as string);
    this.cur = lines[lines.length - 1] as string;
  }

  flush(): void {
    if (this.cur.length > 0) this.lines.push(this.cur);
    this.cur = '';
  }

  finish(): string[] {
    this.flush();
    return this.lines;
  }
}

function entriesOf(o: Record<string, unknown>): [string, unknown][] {
  const out: [string, unknown][] = [];
  for (const k of Object.keys(o)) {
    const v = o[k];
    if (v === undefined) continue; // JSON semantics: absent
    out.push([k, v]);
  }
  return out;
}

function scalar(w: LineWriter, v: unknown, where: () => string): boolean {
  if (v === null) {
    w.token('null');
    return true;
  }
  switch (typeof v) {
    case 'string':
      w.str(escapeString(v));
      return true;
    case 'number':
      if (!Number.isFinite(v)) throw new TypeError(`literal: non-finite number ${String(v)} at ${where()}`);
      w.token(jsNumber(v));
      return true;
    case 'boolean':
      w.token(v ? 'true' : 'false');
      return true;
    case 'object':
      return false;
    default:
      throw new TypeError(`literal: cannot serialize a ${typeof v} at ${where()}`);
  }
}

/**
 * Serialize a JSON-shaped value as ES3 literal source lines, each at most lineChars long. `prefix` is written first on
 * the first line (a `var NAME = ` or a `"key":` member head). undefined members are skipped, like JSON.
 */
export function literalLines(value: unknown, opts: WriterOptions & { prefix?: string } = {}): string[] {
  const w = new LineWriter(opts.lineChars ?? 2000);
  if (opts.prefix) w.token(opts.prefix);
  const stack: Frame[] = [];
  const path: string[] = [];
  const where = (): string => '/' + path.join('/');
  const seen = new Set<object>();

  const open = (v: unknown): void => {
    const exact = typeof v === 'number' && isExactField(path) ? exactToken(v) : null;
    if (exact !== null) {
      w.token(exact);
      return;
    }
    if (scalar(w, v, where)) return;
    const o = v as object;
    if (seen.has(o)) throw new TypeError(`literal: cycle at ${where()}`);
    if (o instanceof RawElements) {
      w.token('[');
      stack.push({ t: 'rawArr', items: o.items, i: 0 });
      return;
    }
    if (o instanceof RawMembers) {
      w.token('{');
      stack.push({ t: 'rawObj', members: o.members, i: 0 });
      return;
    }
    seen.add(o);
    if (Array.isArray(o)) {
      w.token('[');
      stack.push({ t: 'arr', ref: o, items: o, i: 0 });
    } else {
      const proto = Object.getPrototypeOf(o);
      if (proto !== Object.prototype && proto !== null) throw new TypeError(`literal: cannot serialize a ${proto?.constructor?.name ?? 'non-plain'} object at ${where()}`);
      w.token('{');
      stack.push({ t: 'obj', ref: o, entries: entriesOf(o as Record<string, unknown>), i: 0 });
    }
  };

  open(value);
  while (stack.length) {
    const f = stack[stack.length - 1] as Frame;
    if (f.t === 'rawArr' || f.t === 'rawObj') {
      const list = f.t === 'rawArr' ? f.items : f.members;
      if (f.i < list.length) {
        if (f.i > 0) w.token(',');
        w.raw(list[f.i] as string[]);
        f.i++;
        continue;
      }
      stack.pop();
      w.token(f.t === 'rawArr' ? ']' : '}');
      continue;
    }
    if (f.t === 'arr') {
      if (f.i > 0 && f.i <= f.items.length) path.pop();
      if (f.i < f.items.length) {
        if (f.i > 0) w.token(',');
        path.push(String(f.i));
        const v = f.items[f.i];
        f.i++;
        if (v === undefined) throw new TypeError(`literal: undefined array element at ${where()}`);
        open(v);
        continue;
      }
      stack.pop();
      seen.delete(f.ref);
      w.token(']');
      continue;
    }
    // obj
    if (f.i > 0 && f.i <= f.entries.length) path.pop();
    if (f.i < f.entries.length) {
      const [k, v] = f.entries[f.i] as [string, unknown];
      if (f.i > 0) w.token(',');
      // a key is one token: a split key ("a" + "b": 1) would not parse, so an over-long key throws
      w.token('"' + escapeString(k) + '"');
      w.token(':');
      path.push(k);
      f.i++;
      open(v);
      continue;
    }
    stack.pop();
    seen.delete(f.ref);
    w.token('}');
  }
  // `seen` holds only the open ancestor chain, so a value shared by two branches (not a cycle) serializes twice
  return w.finish();
}

/** Lines of one object member: `"key":value`, for RawMembers. */
export function memberLines(key: string, value: unknown, opts: WriterOptions = {}): string[] {
  return literalLines(value, { ...opts, prefix: jsString(key) + ':' });
}

/** `var NAME = <literal>;` as text with a trailing newline. NAME is a fixed identifier, never derived from data. */
export function varStatement(name: string, value: unknown, opts: WriterOptions = {}): string {
  if (!/^AEB_[A-Z0-9_]+$/.test(name)) throw new Error(`varStatement: refusing identifier ${JSON.stringify(name)}`);
  const lines = literalLines(value, { ...opts, prefix: `var ${name} = ` });
  const width = opts.lineChars ?? 2000;
  const last = lines[lines.length - 1] as string;
  if (last.length + 1 <= width) lines[lines.length - 1] = last + ';';
  else lines.push(';');
  return lines.join('\n') + '\n';
}
