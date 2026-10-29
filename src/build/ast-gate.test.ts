import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { astGate, gateKind, includeTargets, resolveIncludes } from './ast-gate.ts';
import { varStatement } from './escape.ts';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const chunkGate = (text: string, file = 'x.data.00.jsx') => astGate(file, { text });
const rules = (text: string, file = 'x.data.00.jsx'): string[] => chunkGate(text, file).issues.map((i) => i.rule);

test('a written chunk passes the literal-only gate', () => {
  const text = varStatement('AEB_DATA_00', { a: [1, -2.5, 'x', true, null, { 'b c': [] }], long: 'y'.repeat(5000) }, { lineChars: 100 });
  const g = chunkGate(text);
  assert.deepEqual(g.issues, []);
  assert.equal(g.kind, 'chunk');
  assert.ok(g.ok);
});

test('the gate rejects any code node in a chunk', () => {
  const code = [
    'var AEB_DATA_00 = {"a": f()};',
    'var AEB_DATA_00 = {"a": (function () { return 1; })()};',
    'var AEB_DATA_00 = {"a": x};',
    'var AEB_DATA_00 = {"a": this};',
    'var AEB_DATA_00 = {"a": new Date()};',
    'var AEB_DATA_00 = {"a": /re/};',
    'var AEB_DATA_00 = {"a": "s" + x};',
    'var AEB_DATA_00 = {"a": 1 + 2};',
    'var AEB_DATA_00 = {"a": -"1"};',
    'var AEB_DATA_00 = {"a": !0};',
    'var AEB_DATA_00 = {"a": [1][0]};',
    'var AEB_DATA_00 = {"a": void 0};',
    'var AEB_DATA_00 = {"a": (1, 2)};',
    'var AEB_DATA_00 = {"a": 1 ? 2 : 3};',
  ];
  for (const text of code) {
    const g = chunkGate(text);
    assert.equal(g.ok, false, text);
    assert.ok(g.issues.some((i) => i.rule === 'not-literal'), `${text}: ${JSON.stringify(g.issues)}`);
  }
});

test('the gate rejects declaration shape, unquoted keys, holes and trailing commas', () => {
  assert.ok(rules('var AEB_DATA_00 = {a: 1};').includes('not-literal'));
  assert.ok(rules('var AEB_DATA_00 = {"a": [1,,2]};').includes('not-literal'));
  assert.ok(rules('var AEB_DATA_00 = {"a": [1, 2,]};').includes('trailing-comma'));
  assert.ok(rules('var AEB_DATA_00 = {"a": 1,};').includes('parse'));
  assert.ok(rules('var AEB_DATA_01 = {"a": 1};').includes('declaration'), 'name must match the file number');
  assert.ok(rules('var AEB_DATA_00 = {"a": 1}; var y = 2;').includes('declaration'));
  assert.ok(rules('AEB_DATA_00 = {"a": 1};').includes('declaration'));
  assert.ok(rules('var AEB_DATA_00 = [1];').includes('not-literal'));
  assert.ok(rules('var AEB_DATA_00 = {"a": 1}, b = 2;').includes('declaration'));
  assert.ok(rules('var AEB_MANIFEST = {"a": 1};', 'p.manifest.jsx').length === 0);
  assert.ok(rules('var AEB_DATA_00 = {"a": 1};', 'p.manifest.jsx').includes('declaration'));
  assert.ok(rules('var AEB_EXPORT = {"a": 1};', 'aeb-export.config.jsx').length === 0);
  assert.ok(rules('#include "x.jsx"\nvar AEB_DATA_00 = {"a": 1};').includes('include'));
});

test('the gate enforces ASCII, the separator rule, line length and size', () => {
  assert.ok(rules('var AEB_DATA_00 = {"a": "é"};').includes('non-ascii'));
  assert.ok(rules('var AEB_DATA_00 = {"a": "\\u2028"};').includes('line-separator'));
  assert.ok(rules('var AEB_DATA_00 = {"a": "\\U2029"};').includes('line-separator'));
  assert.ok(rules(`var AEB_DATA_00 = {"a": "${'x'.repeat(2100)}"};`).includes('line-length'));
  assert.ok(astGate('x.data.00.jsx', { text: 'var AEB_DATA_00 = {"a": "xxxx"};', maxBytes: 10 }).issues.some((i) => i.rule === 'file-size'));
  assert.ok(astGate('x.data.00.jsx', { text: 'var AEB_DATA_00 = {"a": 1};', lineChars: 10 }).issues.some((i) => i.rule === 'line-length'));
});

test('scripts: ES3 only, no ES5 array calls, JSON or console outside lib/, directives stripped and recorded', () => {
  const ok = astGate('entry.jsx', { text: '#include "lib/a.jsx"\n#target aftereffects\nvar x = 1;\nAEB.main(x);\n' });
  assert.deepEqual(ok.issues, []);
  assert.deepEqual(ok.includes, ['#include "lib/a.jsx"', '#target aftereffects']);
  const bad = (text: string, file = 'entry.jsx'): string[] => astGate(file, { text }).issues.map((i) => i.rule);
  assert.ok(bad('var f = (a) => a;').includes('parse'));
  assert.ok(bad('const a = 1;').includes('parse'));
  assert.ok(bad('let a = 1;').includes('parse'));
  assert.ok(bad('var o = { get x() { return 1; } };').includes('parse'));
  assert.ok(bad('var o = {}; o.default = 1;').includes('parse'), 'reserved words as property names are not ES3');
  assert.ok(bad('var o = {}; o.protected = 1;').includes('parse'));
  assert.ok(bad('var s = JSON.stringify(1);').includes('es5-guard'));
  assert.ok(bad('var k = Object.keys({});').includes('es5-guard'));
  assert.ok(bad('var a = [].map(function (x) { return x; });').includes('es5-guard'));
  assert.ok(bad('if (typeof console !== "undefined") {}').includes('es5-guard'));
  assert.deepEqual(bad('var a = [].map(function (x) { return x; });', 'bundle/lib/es3-shim.jsx'), []);
  assert.equal(gateKind('bundle/lib/es3-shim.jsx'), 'lib');
  assert.equal(gateKind('home.data.12.jsx'), 'chunk');
  assert.equal(gateKind('home.manifest.jsx'), 'literal');
  assert.equal(gateKind('aeb-export.config.jsx'), 'literal');
  assert.equal(gateKind('home.jsx'), 'script');
});

test('resolveIncludes inlines every #include once, relative to the including file', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-gate-'));
  mkdirSync(path.join(dir, 'lib'));
  writeFileSync(path.join(dir, 'lib', 'a.jsx'), '#include "b.jsx"\nvar A = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'b.jsx'), 'var B = 2;\n');
  writeFileSync(path.join(dir, 'm.manifest.jsx'), 'var AEB_MANIFEST = {"x": 1};\n');
  writeFileSync(path.join(dir, 'm.jsx'), '#include "lib/a.jsx"\n#include "lib/b.jsx"\n#include "m.manifest.jsx"\nAEB_MAIN = A + B;\n');
  assert.deepEqual(includeTargets('#include "lib/a.jsx"\n  #include \'x.jsx\'\n#include y.jsx\n'), ['lib/a.jsx', 'x.jsx', 'y.jsx']);
  const text = resolveIncludes(path.join(dir, 'm.jsx'));
  assert.equal((text.match(/var B = 2;/g) ?? []).length, 1);
  assert.ok(text.indexOf('var B = 2;') < text.indexOf('var A = 1;'));
  assert.ok(text.includes('var AEB_MANIFEST'));
  assert.deepEqual(astGate('resolved.jsx', { text, kind: 'lib' }).issues, []);
});

test('lib-ness is decided relative to the gated root: a bundle under a folder named lib is not exempt', () => {
  assert.equal(gateKind('/home/me/lib/aebridge/handoff/x-01/x.jsx', '/home/me/lib/aebridge/handoff/x-01'), 'script');
  assert.equal(gateKind('/home/me/lib/aebridge/handoff/x-01/lib/aeb-runtime.jsx', '/home/me/lib/aebridge/handoff/x-01'), 'lib');
  assert.equal(gateKind('lib/aeb-runtime.jsx'), 'lib');
  assert.equal(gateKind('/usr/local/lib/x.jsx'), 'script', 'an absolute path without a root never counts its ancestors');
  // the CI gate script follows the same rule
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-libgate-'));
  mkdirSync(path.join(dir, 'lib', 'proj'), { recursive: true });
  writeFileSync(path.join(dir, 'lib', 'proj', 'x.jsx'), 'var a = 1;\nconsole.log(a);\n');
  const r = spawnSync(process.execPath, [path.join(REPO_ROOT, 'scripts', 'es3-gate.mjs'), path.join(dir, 'lib', 'proj', 'x.jsx')], { encoding: 'utf8' });
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /console/);
});
