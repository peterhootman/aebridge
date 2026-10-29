import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gateScript, gateText, resolveInclude, stripDirectives } from './gate.ts';

const SCRIPTS = path.resolve(import.meta.dirname, '..', '..', 'probes', 'ae-26.5-macos', 'scripts');

function tmp(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'aeb-gate-'));
}

test('directive lines are blanked, not removed, so acorn positions match the file', () => {
  const src = '#include "a.jsx"\n  #target aftereffects\nvar x = 1;\n#strict on\n';
  const out = stripDirectives(src);
  assert.equal(out.split('\n').length, src.split('\n').length);
  assert.equal(out, '\n\nvar x = 1;\n\n');
});

test('ES3 violations are parse problems with acorn line and column', () => {
  const cases: [string, RegExp][] = [
    ['var a = 1;\nconst b = 2;\n', /not ES3/],
    ['var f = (x) => x;\n', /not ES3/],
    ['var o = { get x() { return 1; } };\n', /not ES3/],
    ['var s = "unterminated;\n', /not ES3/],
  ];
  for (const [src, re] of cases) {
    const r = gateText('t.jsx', Buffer.from(src, 'latin1'));
    assert.equal(r.problems.length, 1, src);
    assert.equal(r.problems[0]?.rule, 'parse');
    assert.match(r.problems[0]?.message ?? '', re);
  }
  const r = gateText('t.jsx', Buffer.from('var a = 1;\nconst b = 2;\n'));
  assert.equal(r.problems[0]?.line, 2);
  assert.equal(r.problems[0]?.column, 6); // ES3 reads const as an identifier, so the error is at b
});

test('raw non-ASCII bytes, control bytes and the escaped line separators are refused', () => {
  const nonAscii = gateText('t.jsx', Buffer.from('var s = "caf\u00e9";\n', 'utf8'));
  assert.deepEqual(nonAscii.problems.map((p) => p.rule), ['non-ascii']);
  assert.equal(nonAscii.problems[0]?.line, 1);
  const ctrl = gateText('t.jsx', Buffer.concat([Buffer.from('var a = "'), Buffer.from([0x07]), Buffer.from('";\n')]));
  assert.deepEqual(ctrl.problems.map((p) => p.rule), ['non-ascii']);
  const sep = gateText('t.jsx', Buffer.from('var a = 1;\nvar s = "x\\u2028y";\n'));
  assert.deepEqual(sep.problems.map((p) => p.rule), ['line-separator']);
  assert.equal(sep.problems[0]?.line, 2);
  const sep2 = gateText('t.jsx', Buffer.from('var s = "\\U2029";\n'));
  assert.deepEqual(sep2.problems.map((p) => p.rule), ['line-separator']);
  // a raw U+2028 is a non-ASCII byte first
  const raw = gateText('t.jsx', Buffer.from('var s = "a\u2028b";\n', 'utf8'));
  assert.ok(raw.problems.some((p) => p.rule === 'non-ascii'));
});

test('reserved words: 6.9 never by default; the probe-lint es3 mode accepts P.default (AE 26.5 ran it, p04)', () => {
  const src = Buffer.from('var P = {};\nP.default = [1];\n');
  assert.equal(gateText('t.jsx', src).problems[0]?.rule, 'parse');
  assert.deepEqual(gateText('t.jsx', src, { reserved: 'es3' }).problems, []);
  const p04 = gateScript(path.join(SCRIPTS, 'p04_ease.jsx'));
  assert.equal(p04.ok, false);
  assert.match(p04.problems[0]?.message ?? '', /default/);
  assert.equal(gateScript(path.join(SCRIPTS, 'p04_ease.jsx'), { reserved: 'es3' }).ok, true);
});

test('the ES3 API guard only warns, and not inside lib/', () => {
  const r = gateText('/b/x.jsx', Buffer.from('var a = "JSON.stringify";\nvar k = Object.keys(o);\n'));
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings.map((w) => w.line), [1, 2]);
  assert.deepEqual(gateText('/b/lib/shim.jsx', Buffer.from('var k = Object.keys(o);\n')).warnings, []);
});

test('includes are followed relative to the including file and through #includepath; missing ones block', () => {
  const dir = tmp();
  mkdirSync(path.join(dir, 'lib'));
  mkdirSync(path.join(dir, 'more'));
  writeFileSync(path.join(dir, 'entry.jsx'), '#include "lib/a.jsx"\n//@include \'lib/b.jsx\'\n#includepath "more"\n#include "c.jsx"\nvar main = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'a.jsx'), '#include "a2.jsx"\nvar a = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'a2.jsx'), 'var a2 = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'b.jsx'), 'var b = 1;\n');
  writeFileSync(path.join(dir, 'more', 'c.jsx'), 'var c = 1;\n#include "../entry.jsx"\n');
  const ok = gateScript(path.join(dir, 'entry.jsx'));
  assert.equal(ok.ok, true, JSON.stringify(ok.problems));
  assert.deepEqual(
    ok.files.map((f) => path.relative(dir, f).split(path.sep).join('/')),
    ['entry.jsx', 'lib/a.jsx', 'lib/a2.jsx', 'lib/b.jsx', 'more/c.jsx'],
  );
  assert.deepEqual(ok.includes.map((i) => i.directive), ['#include', '//@include', '#include', '#include', '#include']);

  writeFileSync(path.join(dir, 'lib', 'b.jsx'), 'let b = 1;\n');
  writeFileSync(path.join(dir, 'entry2.jsx'), '#include "lib/b.jsx"\n#include "nowhere.jsx"\n');
  const bad = gateScript(path.join(dir, 'entry2.jsx'));
  assert.equal(bad.ok, false);
  assert.deepEqual(bad.problems.map((p) => [path.relative(dir, p.file).split(path.sep).join('/'), p.rule]), [
    ['entry2.jsx', 'include-missing'],
    ['lib/b.jsx', 'parse'],
  ]);
  assert.equal(resolveInclude(path.join(dir, 'entry.jsx'), path.join(dir, 'lib', 'a.jsx'), []), path.join(dir, 'lib', 'a.jsx'));
});

test('extra files (bundle chunks) are gated after the entry and an unreadable one is a problem', () => {
  const dir = tmp();
  writeFileSync(path.join(dir, 'e.jsx'), 'var e = 1;\n');
  writeFileSync(path.join(dir, 'd.data.00.jsx'), 'var AEB_DATA_00 = { "a": [1, 2] };\n');
  const r = gateScript(path.join(dir, 'e.jsx'), { extraFiles: [path.join(dir, 'd.data.00.jsx'), path.join(dir, 'missing.data.01.jsx')] });
  assert.deepEqual(r.files.map((f) => path.basename(f)), ['e.jsx', 'd.data.00.jsx', 'missing.data.01.jsx']);
  assert.deepEqual(r.problems.map((p) => p.rule), ['unreadable']);
});

test('every committed probe that ran on 26.5 passes the gate in the measured lint mode', () => {
  const names = readdirSync(SCRIPTS).filter((f) => f.endsWith('.jsx'));
  assert.ok(names.length >= 28);
  for (const name of names) {
    const r = gateScript(path.join(SCRIPTS, name), { reserved: 'es3' });
    if (/^p08_inc_(?!none)/.test(name)) {
      // the payload files are generated (5 to 50 MB) and not committed, so AE would fail on them too
      assert.deepEqual(r.problems.map((p) => p.rule), ['include-missing'], name);
      continue;
    }
    assert.equal(r.ok, true, `${name}: ${JSON.stringify(r.problems)}`);
    assert.ok(r.files.some((f) => f.endsWith('evidence.jsx')), name);
  }
});
