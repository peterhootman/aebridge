// The fake's model of ExtendScript's number reading against what AE 26.5 printed (p21, p24, p25). A model that drifts from the
// measurement fails here, not on a live export.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { REPO } from './test-helpers.ts';
import { esLiteral, esSnap, parseLikeExtendScript } from './es-number.ts';
import { snippet } from './test-helpers.ts';

const PROBES = path.join(REPO, 'probes', 'ae-26.5-macos');
const result = (name: string): Record<string, unknown> => JSON.parse(readFileSync(path.join(PROBES, 'results', `${name}.json`), 'utf8')) as Record<string, unknown>;
const script = readFileSync(path.join(PROBES, 'scripts', 'p21_literal.jsx'), 'latin1');
const listIn = (name: string): string[] => {
  const m = new RegExp(`var ${name} = "([^"]+)"`).exec(script);
  assert.ok(m, `p21_literal.jsx holds ${name}`);
  return (m[1] as string).replace(/^\[|\]$/g, '').split(',');
};

test('esLiteral reproduces all 2,277 literals of p21, the 251 misread ones included', () => {
  const texts = (result('p21_literal')['literal_eval'] as { texts: string[] }).texts;
  const source = listIn('literals');
  assert.equal(source.length, 2277);
  assert.equal(texts.length, source.length);
  let misread = 0;
  source.forEach((s, i) => {
    assert.equal(esLiteral(s), Number(texts[i]), `literal ${s}`);
    if (Number(texts[i]) !== Number(s)) misread++;
  });
  assert.equal(misread, 251);
});

test('esLiteral reproduces Number(string) on the 600 of p21', () => {
  const texts = (result('p21_literal')['number_call'] as { texts: string[] }).texts;
  listIn('picked').forEach((s, i) => assert.equal(esLiteral(s), Number(texts[i]), `Number("${s}")`));
});

test('the exact forms of p21 read the double they name, 600 of 600 in both bases', () => {
  const data = result('p21_literal');
  const exact = listIn('picked').map(Number);
  for (const key of ['expr_decimal', 'expr_hex']) {
    (data[key] as { texts: string[] }).texts.forEach((t, i) => assert.equal(Number(t), exact[i], `${key} ${i}`));
  }
});

test('esSnap reproduces all 396 rows of p25', () => {
  const data = result('p25_number');
  const rows: [string, string][] = [];
  for (const r of (data['near_integers'] as { rows: string[][] }).rows) rows.push([r[2] as string, r[3] as string], [r[4] as string, r[5] as string]);
  for (const r of (data['decimals'] as { rows: string[][] }).rows) rows.push([r[0] as string, r[1] as string]);
  assert.equal(rows.length, 396);
  for (const [from, to] of rows) assert.equal(esSnap(Number(from)), Number(to), `Number(${from})`);
  assert.equal((data['sample'] as { changed: number }).changed, 0);
});

test('the fake reads like ExtendScript: Number on a number, the operations that leave it alone, and a literal in a chunk', () => {
  const { value, fake } = snippet(`var v = 32 - Math.pow(2, -48);
    ({ called: Number(v), floated: parseFloat(v), plus: +v, times: v * 1, or: v || 0, boxed: new Number(v).valueOf(), kept: Number(16.666666666666668), text: Number('0.9187268497717227'), none: Number() })`);
  assert.deepEqual(value, { called: 32, floated: 32, plus: 32 - 2 ** -48, times: 32 - 2 ** -48, or: 32 - 2 ** -48, boxed: 32 - 2 ** -48, kept: 16.666666666666668, text: 0.9187268497717228, none: 0 });
  assert.ok(fake.log.traps['number-call-snaps']);
});

test('parseLikeExtendScript touches numbers only, and a string holding digits stays', () => {
  const read = parseLikeExtendScript('var A = {"s":"-0.9800010269833237","speed":-0.9800010269833237,"short":0.25,"exp":1.2345678901234567e-7};');
  assert.equal(read.moved, 1);
  assert.match(read.text, /"s":"-0\.9800010269833237"/);
  assert.match(read.text, /"speed":-0\.9800010269833236/);
  assert.match(read.text, /"exp":1\.2345678901234567e-7/);
});
