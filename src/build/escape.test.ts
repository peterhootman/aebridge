import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { parse } from 'acorn';
import { emittedValue, ESCAPED_SEPARATOR, exactPair, exactValue, GATE_GUARDS, jsNumber, jsString, literalLines, varStatement } from './escape.ts';
import { astGate } from './ast-gate.ts';

// Deterministic PRNG so a failure reproduces.
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const HOSTILE = [
  '"', "'", '\\', '\\u2028', '\\x41', '\u2028', '\u2029', '\u0000', '\u0007', '\b', '\f', '\n', '\r', '\t', '\v', '\u007f', '\u0085', '\u00a0',
  '\ufeff', '\ufffd', '\ud800', '\udfff', '\ud83d\ude00', '</script>', '</', '<!--', '-->', '*/', '/*', '//', '${x}', '`', 'console', 'console.log(1)',
  'JSON.parse(', 'JSON .stringify', 'Object.keys(o)', 'Object . keys', 'a.map(f)', 'x . forEach (', '.filter(', '.reduce(', '.some(', '.every(',
  'eval(', 'function(){}', '");alert(1);("', "');x('", 'u2028', '\u00e9', '\u00fc', '\u4e2d\u6587', '\u0645\u0631\u062d\u0628\u0627', ' ', '  ',
  'C:\\Users\\J\u00fcrgen M\u00fcller\\Downloads\\home-01', '\u25a0 BG', 'default', 'in', 'class', '#include "x.jsx"', '\r\n',
];

function randomString(rand: () => number): string {
  const len = Math.floor(rand() * 40);
  const parts: string[] = [];
  for (let i = 0; i < len; i++) {
    const r = rand();
    if (r < 0.35) parts.push(HOSTILE[Math.floor(rand() * HOSTILE.length)] as string);
    else if (r < 0.65) parts.push(String.fromCharCode(0x20 + Math.floor(rand() * 0x5f)));
    else if (r < 0.75) parts.push(String.fromCharCode(Math.floor(rand() * 0x20)));
    else if (r < 0.9) parts.push(String.fromCharCode(0x80 + Math.floor(rand() * 0xff80)));
    else {
      const cp = 0x10000 + Math.floor(rand() * 0xfffff);
      parts.push(String.fromCodePoint(cp));
    }
  }
  return parts.join('');
}

function assertSafeLiteral(lit: string): void {
  for (let i = 0; i < lit.length; i++) {
    const c = lit.charCodeAt(i);
    assert.ok(c >= 0x20 && c <= 0x7e, `non-ASCII or control U+${c.toString(16)} in ${lit}`);
  }
  assert.ok(!ESCAPED_SEPARATOR.test(lit), `escaped separator in ${lit}`);
  for (const re of GATE_GUARDS) assert.ok(!re.test(lit), `gate guard ${re} matches ${lit}`);
  assert.ok(!lit.includes('</') && !lit.includes('*/') && !lit.includes('<!--'), `HTML or comment closer in ${lit}`);
}

test('jsString: 10,000 hostile strings parse as ES3 and evaluate to the input (U+2028/2029 as U+FFFD)', () => {
  const rand = mulberry32(0xaeb1);
  const all: string[] = [...HOSTILE];
  while (all.length < 10000) all.push(randomString(rand));
  for (const s of all) {
    const lit = jsString(s);
    assertSafeLiteral(lit);
    parse(`var x = ${lit};`, { ecmaVersion: 3, allowReserved: 'never', sourceType: 'script' });
    const back = vm.runInNewContext(`(${lit})`) as string;
    assert.equal(back, emittedValue(s), `round trip of ${JSON.stringify(s)}`);
  }
  // the same strings as data chunks of 2,000 strings each: gate-clean, and every array evaluates back
  for (let from = 0; from < all.length; from += 2000) {
    const batch = all.slice(from, from + 2000);
    const text = varStatement('AEB_DATA_00', { strings: batch }, { lineChars: 2000 });
    const gate = astGate('x.data.00.jsx', { text });
    assert.deepEqual(gate.issues, []);
    const ctx = vm.createContext({});
    vm.runInContext(text, ctx);
    assert.deepEqual(Array.from((ctx as { AEB_DATA_00: { strings: string[] } }).AEB_DATA_00.strings), batch.map(emittedValue));
  }
});

test('jsString: the line separators are replaced, never escaped', () => {
  assert.equal(jsString('a\u2028b\u2029c'), '"a\\uFFFDb\\uFFFDc"');
  assert.equal(vm.runInNewContext(jsString('\u2028')), '\uFFFD');
  // a literal backslash before u2028 is escaped as \u005C so the gate's regex cannot read it as the separator escape
  assert.equal(jsString('\\u2028'), '"\\u005Cu2028"');
});

test('jsString: specials are \\uXXXX escapes and gate words are neutralized without changing the value', () => {
  assert.equal(jsString('"'), '"\\u0022"');
  assert.equal(jsString('</script>'), '"\\u003C/script>"');
  assert.equal(jsString('<!--'), '"\\u003C!--"');
  assert.equal(jsString('a*/b'), '"a\\u002A/b"');
  assert.equal(jsString('<b>'), '"<b>"');
  assert.equal(jsString('Game console'), '"Game \\u0063onsole"');
  assert.equal(jsString('consoles'), '"consoles"');
  assert.equal(jsString('JSON.x'), '"JSON\\u002Ex"');
  assert.equal(jsString('Object.keys'), '"Object\\u002Ekeys"');
  assert.equal(jsString('x.map(y)'), '"x\\u002Emap(y)"');
  for (const s of ['Game console', 'JSON.x', 'x . forEach ( y', 'Object . keys']) assert.equal(vm.runInNewContext(jsString(s)), s);
  assert.throws(() => jsString(1 as unknown as string), TypeError);
});

test('jsNumber: finite only, -0 as 0, exponents are ES3 literals', () => {
  assert.equal(jsNumber(-0), '0');
  assert.equal(jsNumber(1e21), '1e+21');
  assert.equal(jsNumber(1e-7), '1e-7');
  assert.equal(jsNumber(-2.5), '-2.5');
  for (const bad of [NaN, Infinity, -Infinity]) assert.throws(() => jsNumber(bad), TypeError);
  for (const n of [1e21, 1e-7, -2.5, 123456789.125]) assert.equal(vm.runInNewContext(`(${jsNumber(n)})`), n);
});

test('exactPair: m under 2^53, and halving it k times gives back any double with a fraction', () => {
  const rand = mulberry32(11);
  const samples = [31.999999999999996, -93.00786311723193, 1 / 3, 100 / 6, 1e-300 / 7, 5e-324, 2 ** -60 + 2 ** -112];
  for (let i = 0; i < 20000; i++) samples.push((rand() - 0.5) * 10 ** Math.floor(rand() * 30 - 20));
  for (const n of samples.filter((x) => !Number.isInteger(x))) {
    const [m, k] = exactPair(n);
    assert.ok(Number.isSafeInteger(m), String(m));
    assert.equal(exactValue([m, k]), n);
  }
});

test('an ease speed or influence the parser could misread goes out as a pair of integers; every other number stays a literal (p21)', () => {
  const out = (value: unknown): string => literalLines(value).join('\n');
  // the two forms that failed live
  assert.equal(out({ easeIn: [{ speed: 0, influence: 31.999999999999996 }] }), '{"easeIn":[{"speed":0,"influence":[9007199254740991,48]}]}');
  assert.equal(out({ easeOut: [{ speed: -93.00786311723193, influence: 50 }] }), '{"easeOut":[{"speed":[-6544846526207685,46],"influence":50}]}');
  // what the parser reads safely stays a literal: short numbers, whole numbers, 15 digits
  for (const n of [0.1, 33.33, 16.667, 12345.678, 0.00653334017988949, 100, -300]) assert.equal(out({ easeIn: [{ speed: n }] }), `{"easeIn":[{"speed":${n}}]}`);
  // over 17 fraction digits with 15 significant ones: the parser cuts at 17, so a short number is not enough
  assert.match(out({ easeIn: [{ speed: 0.00000123456789012345 }] }), /"speed":\[\d+,\d+\]/);
  // an exponent form was never measured
  assert.match(out({ easeIn: [{ speed: 1e-7 }] }), /"speed":\[\d+,\d+\]/);
  // the same digits anywhere else are data the runtime reads as a number: a value, a field of that name outside an ease
  assert.equal(out({ v: 31.999999999999996, speed: 31.999999999999996, easeIn: [{ other: 31.999999999999996 }] }), '{"v":31.999999999999996,"speed":31.999999999999996,"easeIn":[{"other":31.999999999999996}]}');
  // a chunk stays pure data: the gate needs no arithmetic for it
  const text = varStatement('AEB_DATA_00', { easeIn: [{ speed: 1 / 3, influence: 100 / 6 }] });
  assert.ok(astGate('t.data.00.jsx', { text }).ok, text);
  assert.doesNotMatch(text, /\d\/\d/);
});

test('literalLines: long strings split across lines with + and every line stays within the limit', () => {
  const rand = mulberry32(7);
  for (const width of [40, 120, 2000]) {
    for (let n = 0; n < 50; n++) {
      const s = Array.from({ length: 200 + Math.floor(rand() * 6000) }, () => (rand() < 0.5 ? '\u00e9' : rand() < 0.5 ? 'x' : '\u2028')).join('');
      const lines = literalLines({ text: s, n: [1, -2, 3.5] }, { lineChars: width });
      for (const l of lines) assert.ok(l.length <= width, `line of ${l.length} > ${width}`);
      const text = varStatement('AEB_DATA_00', { text: s }, { lineChars: width });
      assert.ok(astGate('t.data.00.jsx', { text, lineChars: width }).ok);
      const ctx = vm.createContext({});
      vm.runInContext(text, ctx);
      assert.equal((ctx as { AEB_DATA_00: { text: string } }).AEB_DATA_00.text, emittedValue(s));
    }
  }
});

test('literalLines: refuses non-data values and handles deep nesting without recursion', () => {
  assert.throws(() => literalLines({ a: NaN }), /non-finite/);
  assert.throws(() => literalLines({ a: () => 1 }), /cannot serialize a function/);
  assert.throws(() => literalLines({ a: new Date(0) }), /Date/);
  const cyc: Record<string, unknown> = {};
  cyc['self'] = cyc;
  assert.throws(() => literalLines(cyc), /cycle/);
  const shared = [1, 2];
  assert.doesNotThrow(() => literalLines({ a: shared, b: shared }));
  // the writer is iterative: 5,000 nested groups serialize (V8's own parser stops near 2,000, so the read-back below
  // uses 500 levels)
  const nest = (n: number): Record<string, unknown> => {
    let deep: Record<string, unknown> = { kind: 'leaf' };
    for (let i = 0; i < n; i++) deep = { items: [deep] };
    return deep;
  };
  const lines5k = literalLines(nest(5000), { lineChars: 2000 });
  assert.ok(lines5k.every((l) => l.length <= 2000));
  assert.equal((lines5k.join('').match(/\[/g) ?? []).length, 5000);
  const back = vm.runInNewContext(`(${literalLines(nest(500), { lineChars: 2000 }).join('\n')})`) as Record<string, unknown>;
  let depth = 0;
  let cur: unknown = back;
  while (cur && typeof cur === 'object' && Array.isArray((cur as { items?: unknown }).items)) {
    cur = ((cur as { items: unknown[] }).items)[0];
    depth++;
  }
  assert.equal(depth, 500);
  assert.equal(varStatement('AEB_X', { 'a b': 1, default: true, in: null }), 'var AEB_X = {"a b":1,"default":true,"in":null};\n');
  assert.throws(() => varStatement('x; alert(1)', {}), /refusing identifier/);
  // keys are never split across lines: a key longer than a line is refused instead of emitted as broken source
  assert.throws(() => literalLines({ ['k'.repeat(50)]: 1 }, { lineChars: 40 }), RangeError);
  const keyed = literalLines({ ['k'.repeat(30)]: 'v'.repeat(100) }, { lineChars: 40 });
  assert.deepEqual(JSON.parse(JSON.stringify(vm.runInNewContext(`(${keyed.join('\n')})`))), { ['k'.repeat(30)]: 'v'.repeat(100) });
});
