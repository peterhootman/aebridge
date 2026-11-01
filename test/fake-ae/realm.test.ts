// The script environment and loader: an ExtendScript-shaped realm (no JSON, no ES5 extras, no console),
// #include resolution, the ES3 parse that stands in for AE's modal, the soft findings, line mapping, the
// virtual clock, host object identity and enumeration, and the version gates driven by matchnames.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FakeAe, keyTimeScale, storedKeyTime } from './host.ts';
import { FakeAeError } from './types.ts';
import { REPO, snippet } from './test-helpers.ts';
import { realToVirtual } from './vfs.ts';

test('the realm has no JSON, no ES5 array or object extras, no console, no bind or trim', () => {
  const { value } = snippet(`[typeof JSON, typeof [].map, typeof [].forEach, typeof [].indexOf, typeof Object.keys, typeof Object.create,
    typeof Array.isArray, typeof Function.prototype.bind, typeof ''.trim, typeof Date.now, typeof Symbol, typeof Promise, typeof console,
    typeof [].push, typeof ''.indexOf, typeof eval, typeof $.writeln]`);
  assert.deepEqual(value, ['undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'undefined',
    'undefined', 'undefined', 'undefined', 'undefined', 'undefined', 'function', 'function', 'function', 'function']);
});

test('the engine facts of p01: app.version, buildNumber, $.version, $.os', () => {
  assert.deepEqual(snippet('[app.version, app.buildNumber, $.version, $.os, $.memCache]').value, ['26.5x89', 89, '4.5.6', 'Macintosh OS 26.5.1/64', 102400]);
  assert.deepEqual(snippet('[app.version, app.buildNumber, File.fs]', { appVersion: '24.0', os: 'win' }).value, ['24.0x46', 46, 'Windows']);
});

test('the virtual clock and the seeded Math.random make runs reproducible; $.hiresTimer resets on read', () => {
  const src = `var a = $.hiresTimer; $.sleep(10); var b = $.hiresTimer; var c = $.hiresTimer; [b > 10000 && b < 10500, c < 200, Math.random(), new Date().getTime()]`;
  const one = snippet(src).value as unknown[];
  const two = snippet(src).value as unknown[];
  assert.deepEqual(one, two);
  assert.deepEqual(one.slice(0, 2), [true, true]);
  assert.notDeepEqual(snippet(src, { seed: 7 }).value, one);
});

test('a script that never ends fails on the guard: SCRIPT_TIMEOUT, not a hung test', () => {
  assert.throws(() => snippet('while (true) {}', { timeoutMs: 50 }), (e: unknown) => (e as { code?: string }).code === 'SCRIPT_TIMEOUT');
});

test('#include resolves relative to the including file, then #includepath; $.fileName is the running script', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-inc-'));
  try {
    mkdirSync(path.join(dir, 'lib'));
    mkdirSync(path.join(dir, 'extra'));
    writeFileSync(path.join(dir, 'main.jsx'), '#include "lib/a.jsx"\n//@include "b.jsx"\n#includepath "extra"\n#include "c.jsx"\n#target aftereffects\n[A, B, C, $.fileName.slice(-8)]\n');
    writeFileSync(path.join(dir, 'lib', 'a.jsx'), "#include 'nested.jsx'\nvar A = 'a' + N;\n");
    writeFileSync(path.join(dir, 'lib', 'nested.jsx'), 'var N = 1;\n');
    writeFileSync(path.join(dir, 'b.jsx'), "var B = 'b';\n");
    writeFileSync(path.join(dir, 'extra', 'c.jsx'), "var C = 'c';\n");
    const fake = new FakeAe();
    const r = fake.run({ file: realToVirtual(path.join(dir, 'main.jsx')), label: 'inc' });
    assert.deepEqual(r.value, ['a1', 'b', 'c', 'main.jsx']);
    writeFileSync(path.join(dir, 'main.jsx'), '#include "missing.jsx"\n1\n');
    assert.throws(() => new FakeAe().run({ file: realToVirtual(path.join(dir, 'main.jsx')), label: 'inc' }), (e: unknown) => e instanceof FakeAeError && e.code === 'INCLUDE_MISSING');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a parse error is AE’s modal: nothing runs (const, arrows, trailing commas, a raw U+2028 in a string)', () => {
  for (const src of ['const x = 1;', 'var f = (a) => a;', 'var o = { a: 1, };', `var s = 'a b';`, 'let y = 2;']) {
    const fake = new FakeAe();
    assert.throws(() => fake.run({ file: '/s/x.jsx', text: `app.project.items.addFolder('ran');\n${src}`, label: 's' }), (e: unknown) => e instanceof FakeAeError && e.code === 'SCRIPT_PARSE_ERROR', src);
    assert.equal(fake.project.numItems, 0, `${src}: the script must not have started`);
    assert.equal(fake.log.dialogs[0]?.kind, 'parse-error');
  }
});

test('soft findings become violations: console (even behind typeof), an escaped U+2028, raw non-ASCII, a keyword property', () => {
  const v = (src: string) => snippet(src).fake.log.violations.map((x) => x.code);
  assert.deepEqual(v("var t = typeof console;"), ['CONSOLE_REFERENCE']);
  assert.deepEqual(v("var s = 'a\\u2028b';"), ['U2028_ESCAPED']);
  assert.deepEqual(v("var s = 'café';"), ['NON_ASCII']);
  // AE itself parses a keyword property name (the probe p04 ran P.default = ...); the repo's gate does not
  const kw = snippet('var P = {}; P.default = 1; P.default');
  assert.equal(kw.value, 1);
  assert.deepEqual(kw.fake.log.violations.map((x) => x.code), ['RESERVED_WORD_PROPERTY']);
  assert.deepEqual(v("var o = {}; o.console = 1; var p = { console: 2 };"), []);
});

test('a chunk read with File.read and evaluated is checked as ES3 too', () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-chunk-'));
  try {
    writeFileSync(path.join(dir, 'ok.data.00.jsx'), 'var AEB_DATA_00 = { "a": [1, 2] };');
    writeFileSync(path.join(dir, 'bad.data.01.jsx'), 'var AEB_DATA_01 = { a: 1, };');
    const base = JSON.stringify(realToVirtual(dir));
    const r = snippet(`function load(n) { var f = new File(${base} + '/' + n); f.open('r'); var s = f.read(); f.close(); eval(s); return typeof AEB_DATA_00 !== 'undefined' ? AEB_DATA_00.a.length : 'local'; }
      [load('ok.data.00.jsx'), typeof AEB_DATA_00, load('bad.data.01.jsx')]`);
    // direct eval inside a function declares the var in that function (ExtendScript and V8 agree)
    assert.deepEqual(r.value, [2, 'undefined', 'local']);
    assert.deepEqual(r.fake.log.violations.map((x) => x.code), ['CHUNK_NOT_ES3']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('errors carry e.line mapped to the original file; an uncaught error is recorded like AE’s modal', () => {
  const r = snippet(`var a = 1;
    var b = 2;
    try { app.project.item(5); } catch (e) { var caught = [e.line, e.toString()]; }
    caught`);
  assert.deepEqual(r.value, [3, 'Error: After Effects error: Unable to call “item” because of parameter 1. Value 5 out of range 1 to 0.']);
  const u = snippet('var x = 1;\nnull.y;\n');
  assert.match(u.error ?? '', /^TypeError/);
  assert.equal(u.fake.log.uncaught[0]?.line, 2);
  assert.equal(u.fake.log.dialogs.at(-1)?.kind, 'error');
});

test('host objects: instanceof by AE class, stable layer identity, fresh property handles, for-in on value objects', () => {
  const { value } = snippet(`
    var comp = app.project.items.addComp('C', 100, 100, 1, 1, 30);
    var sl = comp.layers.addShape(); var tl = comp.layers.addText('t'); var so = comp.layers.addSolid([1, 1, 1], 's', 10, 10, 1);
    var keys = []; var s = new Shape(); for (var k in s) keys.push(k);
    var op1 = sl.property('ADBE Transform Group').property('ADBE Opacity'); var op2 = sl.transform.opacity;
    [comp instanceof CompItem, comp instanceof AVItem, comp instanceof Item, sl instanceof ShapeLayer, sl instanceof AVLayer, sl instanceof Layer,
     tl instanceof TextLayer, so instanceof AVLayer, so instanceof ShapeLayer, op1 instanceof Property, sl.transform instanceof PropertyGroup,
     comp.layer(3) === sl, op1 === op2, op1.matchName === op2.matchName, keys.join(','), String(sl), comp.layers[1].name, app.project.items[1].name,
     so.source instanceof FootageItem, so.source.mainSource instanceof SolidSource, typeof Layer, (function () { try { new Layer(); return 'made'; } catch (e) { return e.name; } })()]`);
  assert.deepEqual(value, [true, true, true, true, true, true, true, true, false, true, true, true, false, true,
    'vertices,inTangents,outTangents,closed,featherSegLocs,featherRelSegLocs,featherRadii,featherInterps,featherTensions,featherTypes,featherRelCornerAngles',
    '[object ShapeLayer]', 's', 'C', true, true, 'function', 'TypeError']);
});

test('unknown members read undefined and are listed as unmodeled; known-absent ones are not', () => {
  const r = snippet(`var comp = app.project.items.addComp('C', 100, 100, 1, 1, 30);
    [typeof comp.noSuchThing, typeof app.fonts.freezeSyncSubstitutedFonts, typeof comp.layers.addShape().property('ADBE Transform Group').property('ADBE Opacity').canSetValue]`, { appVersion: '24.0' });
  assert.deepEqual(r.value, ['undefined', 'undefined', 'undefined']);
  assert.deepEqual(r.fake.log.unmodeled, ['CompItem.noSuchThing']);
});

test('the property tree follows matchnames.json and its minimum versions', () => {
  const src = `var comp = app.project.items.addComp('C', 400, 300, 1, 1, 30);
    var sl = comp.layers.addShape();
    var c = sl.property('ADBE Root Vectors Group').addProperty('ADBE Vector Group').property('ADBE Vectors Group');
    c.addProperty('ADBE Vector Graphic - G-Fill');
    var st = c.addProperty('ADBE Vector Graphic - Stroke');
    var gf = c.property(1); // the G-Fill handle went stale when the Stroke was added
    var names = []; for (var i = 1; i <= gf.numProperties; i++) names.push(gf.property(i).matchName);
    var top = []; for (i = 1; i <= sl.numProperties; i++) top.push(sl.property(i).matchName);
    [names.length, names[names.length - 1], st.property('ADBE Vector Stroke Taper') !== null, top.length, sl.property('ADBE Transform Group').propertyIndex,
     typeof BoxFirstBaselineAlignment, gf.name, c.addProperty('ADBE Vector Graphic - G-Fill').name]`;
  assert.deepEqual(snippet(src).value, [12, 'ADBE Vector Fill Opacity', true, 11, 5, 'object', 'Gradient Fill 1', 'Gradient Fill 2']);
  // Grad Scale and Grad Rotation are 26.5 rows; Box text enums arrived with 24.6
  assert.deepEqual(snippet(src, { appVersion: '25.1' }).value, [10, 'ADBE Vector Fill Opacity', true, 11, 5, 'object', 'Gradient Fill 1', 'Gradient Fill 2']);
  assert.deepEqual(snippet(src, { appVersion: '24.0' }).value, [10, 'ADBE Vector Fill Opacity', true, 11, 5, 'undefined', 'Gradient Fill 1', 'Gradient Fill 2']);
});

test('comp.frameRate reads back as a float32; a key time goes to float32, then to a tick of 1/23976 at 29.97 (p33)', () => {
  const src = `var c = app.project.items.addComp('C', 100, 100, 1, 700, 29.97);
    var op = c.layers.addShape().property('ADBE Transform Group').property('ADBE Opacity');
    op.setValuesAtTimes([0, 20000 / 29.97], [0, 100]);
    [c.frameRate, c.frameDuration, op.keyTime(2), Math.round(op.keyTime(2) * 29.97)]`;
  const read = snippet(src).value as number[];
  assert.deepEqual(read, [Math.fround(29.97), 1 / 29.97, Math.round(Math.fround(20000 / 29.97) * 23976) / 23976, 20000]);
  assert.equal((snippet(src, { keyTimeModel: 'exact' }).value as number[])[2], 20000 / 29.97);
});

test('storedKeyTime holds the histograms of p33: the tick follows the rate, and a frame below 512 s stays where it was', () => {
  assert.deepEqual([24, 25, 30, 60, 29.97, 59.94, 23.976].map(keyTimeScale), [24576, 25600, 30720, 30720, 23976, 23976, 23976]);
  // p33 read these back from AE: a frame near 1 s at 29.97, and frames past 512 s at 30, a tick either way
  assert.equal(storedKeyTime(30 / 29.97, 29.97), 24000 / 23976);
  assert.ok(Math.abs(storedKeyTime(15363 / 30, 30) - 512.099967447917) < 1e-11);
  assert.ok(Math.abs(storedKeyTime(15364 / 30, 30) - 512.133365885417) < 1e-11);
  assert.ok(Math.abs(storedKeyTime(15001 / 24, 24) - 625.041707356771) < 1e-11);
  // off a frame a time snaps to the tick, below 512 s too
  assert.ok(Math.abs(storedKeyTime(0.0123456789, 30) - 0.01233723958333) < 1e-13);
  for (const fps of [24, 30, 29.97]) for (const f of [1, 7, 900, 15000 - 1]) assert.ok(Math.abs(storedKeyTime(f / fps, fps) - f / fps) < 1e-12, `frame ${f} at ${fps}`);
});

test('project.save then close and app.open restores comments and marker parameters (p12 e)', () => {
  const fake = new FakeAe();
  const out = realToVirtual(path.join(os.tmpdir(), 'fake-ae-reopen'));
  fake._vfs.mkdir(out);
  const r = fake.run({
    file: '/s/x.jsx',
    label: 's',
    text: `var c = app.project.items.addComp('C', 100, 100, 1, 2, 30); c.comment = 'caf\\u00e9 <xml> & "q"';
      var l = c.layers.addShape(); l.comment = 'line one\\rline two';
      var mv = new MarkerValue('m'); mv.duration = 0.5; mv.label = 3; mv.setParameters({ figmaId: '12:34', n: 42 });
      l.property('ADBE Marker').setValueAtTime(1, mv);
      var f = new File(${JSON.stringify(out)} + '/m.aep');
      app.project.save(f); app.project.close(CloseOptions.DO_NOT_SAVE_CHANGES);
      var stale = isValid(l);
      app.open(f);
      var c2 = app.project.item(1); var l2 = c2.layer(1); var m2 = l2.property('ADBE Marker').keyValue(1);
      [stale, c2.comment, l2.comment, m2.comment, m2.duration, m2.label, m2.getParameters().figmaId, m2.getParameters().n, l2.property('ADBE Marker').keyTime(1), app.project.file.name]`,
  });
  assert.deepEqual(r.value, [false, 'café <xml> & "q"', 'line one\rline two', 'm', 0.5, 3, '12:34', '42', 1, 'm.aep']);
});

test('the hand-written bundle passes the repo ES3 gate (scripts/es3-gate.mjs) like any emitted file', () => {
  const r = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'es3-gate.mjs'), path.join('test', 'fake-ae', 'fixtures')], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  assert.match(r.stdout, /0 problem\(s\)/);
});
