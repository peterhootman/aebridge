import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { crc32, deflateSync } from 'node:zlib';
import type { AeirProject, BuildDoc, ExportDoc, Layer, PlanDecision, PlanOptions, PropertyGroup, RawProperty, ShapeGroup, ShapeLayer, Snapshot } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { walkRifx, readGradients } from '../ae/rifx.ts';
import { astGate, BuildError, buildAe, resolveIncludes, unchunk } from './index.ts';
import { expressionPolicy } from './build.ts';
import { findPlaceholders } from './ffx.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const FIXTURE = path.join(ROOT, 'test/fixtures/ir/phase0.aeir.json');
const BUILD_ID = '01JBG7QZ7V3M2X9K4N5P6R8S9Z';
const phase0 = (): AeirProject => JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject;
const norm = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

// A minimal ES3 runtime standing in for runtime/dist (which another module owns and may be mid-edit).
function fakeRuntime(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-rt-'));
  mkdirSync(path.join(dir, 'lib'));
  writeFileSync(path.join(dir, 'aeb-runtime.jsx'), 'var AEB = { "main": function (m) { AEB_RAN = m.buildId; return m; } };\n');
  writeFileSync(path.join(dir, 'aeb-export.jsx'), '#include "aeb-export.config.jsx"\nvar AEB_EXPORTED = AEB_EXPORT.buildId;\n');
  writeFileSync(path.join(dir, 'lib', 'es3-shim.jsx'), 'var AEB_SHIM = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'aeb-stringify.jsx'), 'var AEB_STRINGIFY = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'aeb-evidence.jsx'), 'var AEB_EVIDENCE = 1;\n');
  return dir;
}

// An 8-bit RGBA PNG of a flat color (signature, IHDR, one IDAT, IEND).
function tinyPng(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (1 + w * 4), 200);
  for (let y = 0; y < h; y++) raw[y * (1 + w * 4)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function dirs(): { out: string; state: string } {
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-build-'));
  return { out: path.join(base, 'handoff', 'phase0-01'), state: path.join(base, '.aeb') };
}

function filesUnder(dir: string): string[] {
  const out: string[] = [];
  const stack = [dir];
  while (stack.length) {
    const d = stack.pop() as string;
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) stack.push(p);
      else out.push(p);
    }
  }
  return out.sort();
}

function es3Gate(dir: string): { status: number | null; out: string } {
  const r = spawnSync(process.execPath, [path.join(ROOT, 'scripts/es3-gate.mjs'), dir], { cwd: ROOT, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

function evalLiteral(text: string, name: string): Record<string, unknown> {
  const ctx = vm.createContext({});
  vm.runInContext(text, ctx);
  return norm((ctx as Record<string, unknown>)[name]) as Record<string, unknown>;
}

function findProp(group: PropertyGroup, mns: string[]): RawProperty | PropertyGroup | undefined {
  let cur: PropertyGroup | RawProperty | undefined = group;
  for (const mn of mns) {
    if (!cur || !('children' in cur)) return undefined;
    cur = (cur.children as (PropertyGroup | RawProperty)[]).find((c: PropertyGroup | RawProperty) => c.mn === mn);
  }
  return cur;
}

test('buildAe on the Phase 0 fixture writes the 6.1 bundle and it passes scripts/es3-gate.mjs', () => {
  const { out, state } = dirs();
  const runtime = fakeRuntime();
  const r = buildAe(phase0(), { out, stateDir: state, buildId: BUILD_ID, runtimeDir: runtime });
  assert.equal(r.buildId, BUILD_ID);
  assert.equal(r.dir, out);
  for (const f of ['phase0.jsx', 'phase0.manifest.jsx', 'aeb-export.config.jsx', 'aeb-export.jsx', 'phase0.data.00.jsx', 'phase0.data.01.jsx', 'lib/aeb-runtime.jsx', 'lib/es3-shim.jsx', 'lib/aeb-stringify.jsx', 'lib/aeb-evidence.jsx', 'manifest.json', 'REPORT.md', 'README-RUN.txt', 'expected.export.json']) {
    assert.ok(existsSync(path.join(out, f)), f);
  }
  assert.ok(statSync(path.join(out, 'EVIDENCE')).isDirectory());
  assert.equal(r.entry, path.join(out, 'phase0.jsx'));
  assert.equal(r.snapshot, path.join(state, 'builds', BUILD_ID, 'snapshot.json'));
  assert.ok(existsSync(r.snapshot) && existsSync(r.expected));
  assert.deepEqual(r.report.filter((i) => i.level === 'error'), []);

  // the CI gate and this module's gate both accept every .jsx, and the resolved entry parses as one script
  const gate = es3Gate(out);
  assert.equal(gate.status, 0, gate.out);
  assert.match(gate.out, /0 problem\(s\)/);
  for (const f of filesUnder(out).filter((x) => x.endsWith('.jsx'))) assert.deepEqual(astGate(f).issues, [], f);
  const resolved = resolveIncludes(r.entry);
  assert.deepEqual(astGate('resolved.jsx', { text: resolved, kind: 'lib' }).issues, []);
  // running the resolved entry calls AEB.main with the manifest
  const ctx = vm.createContext({});
  vm.runInContext(resolved, ctx);
  assert.equal((ctx as { AEB_RAN?: string }).AEB_RAN, BUILD_ID);

  // nothing emitted carries an em dash or the identifier console
  for (const f of filesUnder(out)) {
    const text = readFileSync(f, 'utf8');
    assert.ok(!text.includes('\u2014'), `em dash in ${f}`);
    if (f.endsWith('.jsx')) assert.ok(!/\bconsole\b/.test(text), f);
  }
});

test('the manifest literal lists the chunks exactly, and the chunks reassemble to the snapshot BuildDoc', () => {
  const { out, state } = dirs();
  const r = buildAe(phase0(), { out, stateDir: state, buildId: BUILD_ID, runtimeDir: fakeRuntime() });
  const manifest = evalLiteral(readFileSync(r.manifest, 'latin1'), 'AEB_MANIFEST') as {
    buildId: string;
    mode: string;
    name: string;
    aeTarget: string;
    chunks: { file: string; bytes: number; sha8: string }[];
    options: Record<string, unknown>;
    calibration: Record<string, { commands: { deselectAll: number | null; layerStyles: (number | null)[] }; limits: Record<string, number | null>; measured: string[] }>;
  };
  assert.equal(manifest.buildId, BUILD_ID);
  assert.equal(manifest.mode, 'new');
  assert.equal(manifest.name, 'phase0');
  assert.equal(manifest.aeTarget, '26.5');
  assert.deepEqual(Object.keys(manifest).sort(), ['aeTarget', 'assets', 'buildId', 'calibration', 'chunks', 'mode', 'name', 'options', 'presets'].sort());
  assert.deepEqual(manifest.options, { rollback: false, stopOnError: false, assumeDefaults: false, evidenceAep: true, channel: 'auto', anyProject: false, frames: [0, 59], finalAlert: false });
  assert.deepEqual(Object.keys(manifest.calibration).sort(), ['26.5-mac', 'default']);
  const mac = manifest.calibration['26.5-mac'];
  assert.ok(mac);
  assert.equal(mac.commands.deselectAll, 2004);
  assert.deepEqual(mac.commands.layerStyles, [9000, 9001, 9002, 9003, 9004, 9005, 9006, 9007, 9008]);
  assert.equal(mac.limits['chunkBytes'], 262144);
  assert.ok(mac.measured.includes('commands.layerStyles') && mac.measured.includes('commands.deselectAll'));
  assert.deepEqual(manifest.calibration['default']?.measured, []);
  assert.equal(manifest.calibration['default']?.commands.deselectAll, null);

  const texts: string[] = [];
  for (const c of manifest.chunks) {
    const buf = readFileSync(path.join(out, c.file));
    assert.equal(buf.length, c.bytes, c.file);
    assert.equal(createHash('sha256').update(buf).digest('hex').slice(0, 8), c.sha8);
    texts.push(buf.toString('latin1'));
  }
  const snap = JSON.parse(readFileSync(r.snapshot, 'utf8')) as Snapshot;
  assert.equal(snap.buildId, BUILD_ID);
  assert.deepEqual(norm(unchunk(texts)), norm(snap.build));
  assert.equal(snap.doc.meta.buildId, BUILD_ID);
  const cfg = evalLiteral(readFileSync(r.exportConfig, 'latin1'), 'AEB_EXPORT');
  assert.deepEqual(cfg, { buildId: BUILD_ID, manifest: 'phase0.manifest.jsx', scope: 'full', full: true, channel: 'folders', groupAttrs: true, rootTokens: ['aeb:fig:1:1'] });
  const mj = JSON.parse(readFileSync(path.join(out, 'manifest.json'), 'utf8')) as { buildId: string; chunks: { bytes: number }[] };
  assert.equal(mj.buildId, BUILD_ID);
  assert.deepEqual(mj.chunks.map((c) => c.bytes), manifest.chunks.map((c) => c.bytes));
});

test('the BuildDoc drops authoring fields, keeps ae blocks and carries the emitter-only identity tokens and markers', () => {
  const { out, state } = dirs();
  const r = buildAe(phase0(), { out, stateDir: state, buildId: BUILD_ID, runtimeDir: fakeRuntime() });
  const build = (JSON.parse(readFileSync(r.snapshot, 'utf8')) as Snapshot).build as BuildDoc;
  const text = JSON.stringify(build);
  for (const gone of ['"origin"', '"authored"', '"report"', '"plan"', '"calibration"', '"to"', '"ti"']) assert.ok(!text.includes(gone), gone);
  const comp = build.comps[0];
  assert.ok(comp);
  assert.deepEqual(comp.markers, [{ t: 0, comment: 'aeb', params: { fileKey: 'PHASE0FIXTURE', version: '0', buildId: BUILD_ID }, protected: true }]);
  const card = comp.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
  assert.equal(card.ae.comment, 'aeb:fig:1:3');
  assert.deepEqual(card.markers, [{ t: 0, comment: 'aeb', params: { id: 'fig:1:3', nodeId: '1:3', fileKey: 'PHASE0FIXTURE', url: '' }, protected: true }]);
  const pos = card.transform.position as { keys: { t: number; ae?: unknown; easeOut?: unknown }[] };
  assert.equal(pos.keys.length, 2);
  for (const k of pos.keys) {
    assert.ok(k.ae, 'every key keeps its ae block');
    assert.equal(k.easeOut, undefined);
  }
});

test('expected.export.json: tokens, flags in seconds, AE-native values through typed-map', () => {
  const { out, state } = dirs();
  const r = buildAe(phase0(), { out, stateDir: state, buildId: BUILD_ID, runtimeDir: fakeRuntime() });
  const exp = JSON.parse(readFileSync(r.expected, 'utf8')) as ExportDoc;
  assert.deepEqual(norm(exp), norm(JSON.parse(readFileSync(path.join(out, 'expected.export.json'), 'utf8'))));
  assert.equal(exp.buildId, BUILD_ID);
  assert.equal(exp.scope, 'full');
  const comp = exp.comps[0];
  assert.ok(comp);
  assert.deepEqual(comp.settings, { width: 400, height: 300, fps: 30, duration: 2, bgColor: [0.941, 0.941, 0.941], workArea: [0, 2], hideShyLayers: true });
  assert.deepEqual(comp.layers.map((l) => l.identity.token), ['aeb:fig:1:4', 'aeb:fig:1:3', 'aeb:cl:01JBG7QZ7V3M2X9K4N5P6R8SBG']);
  const card = comp.layers[1];
  assert.ok(card);
  assert.equal(card.flags.outPoint, 2);
  assert.equal(card.props.mn, 'ADBE Vector Layer');
  const position = findProp(card.props, ['ADBE Transform Group', 'ADBE Position']) as RawProperty;
  assert.equal(position.type, 'ThreeDSpatial');
  assert.deepEqual(position.keys?.map((k) => [k.t, k.v]), [
    [0, [200, 170, 0]],
    [0.5, [200, 150, 0]],
  ]);
  assert.deepEqual((findProp(card.props, ['ADBE Transform Group', 'ADBE Scale']) as RawProperty).value, [100, 100, 100]);
  const fill = findProp(card.props, ['ADBE Root Vectors Group', 'ADBE Vector Group', 'ADBE Vectors Group']) as PropertyGroup;
  assert.deepEqual(fill.children.map((c) => (c as PropertyGroup).name), ['Rectangle Path 1', 'Stroke 1', 'Fill 1']);
  const color = (fill.children[2] as PropertyGroup).children.find((c) => c.mn === 'ADBE Vector Fill Color') as RawProperty;
  assert.deepEqual(color.value, [1, 0, 0, 1]);
  const doc = findProp(comp.layers[0]?.props as PropertyGroup, ['ADBE Text Properties', 'ADBE Text Document']) as RawProperty;
  assert.equal((doc.value as { font: string }).font, 'Helvetica');
  const snap = JSON.parse(readFileSync(r.snapshot, 'utf8')) as Snapshot;
  assert.ok(snap.fingerprints['aeb:fig:1:3']?.['ADBE Transform Group/ADBE Position']);
  assert.ok(snap.fingerprints['aeb:fig:1:3']?.['ADBE Root Vectors Group/ADBE Vector Group:1/ADBE Vectors Group/ADBE Vector Graphic - Fill:3/ADBE Vector Fill Color']);
});

test('a gradient paint gets one preset file and an image asset is copied by content hash', () => {
  const doc = phase0();
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-asset-'));
  const pngBytes = tinyPng(4, 3);
  const pngPath = path.join(base, 'photo.png');
  writeFileSync(pngPath, pngBytes);
  const sha = createHash('sha256').update(pngBytes).digest('hex');
  const assetId = 'cl:01JBG7QZ7V3M2X9K4N5P6R8S1A';
  const footageId = 'cl:01JBG7QZ7V3M2X9K4N5P6R8S1F';
  doc.assets.push({ id: assetId, kind: 'image', path: 'photo.png', sha256: sha, mime: 'image/png' });
  doc.footage.push({ id: footageId, name: 'photo.png', source: { kind: 'file', asset: assetId, width: 4, height: 3, alpha: 'STRAIGHT' } });
  const comp = doc.comps[0];
  assert.ok(comp);
  const bg = comp.layers.find((l) => l.role === 'bg') as ShapeLayer;
  comp.layers.splice(2, 0, { ...structuredClone(bg), kind: 'footage', id: 'fig:1:5', name: 'Photo', role: 'content', footage: footageId, ae: { ...bg.ae, comment: '', locked: false } } as unknown as ShapeLayer);
  delete (comp.layers[2] as unknown as { contents?: unknown }).contents;
  delete (comp.layers[2] as unknown as { origin?: unknown }).origin;
  const card = comp.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
  const stops = { color: [{ pos: 0, mid: 0.5, rgb: [1, 0, 0] as [number, number, number] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] as [number, number, number] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }] };
  (card.contents[0] as ShapeGroup).items.push(
    { kind: 'gradientFill', id: 'fig:1:3#gfill', name: 'Gradient Fill 1', enabled: true, type: 'radial', start: { k: [0, 60] }, end: { k: [200, 60] }, stops, opacity: { k: 100 }, fillRule: 1 },
    { kind: 'gradientFill', id: 'fig:1:3#gfill2', name: 'Gradient Fill 2', enabled: true, type: 'linear', start: { k: [0, 0] }, end: { k: [10, 0] }, stops: structuredClone(stops), opacity: { k: 50 }, fillRule: 1 },
  );
  assert.deepEqual(validate(doc), []);
  assert.deepEqual(lint(doc).filter((i) => i.level === 'error'), []);

  const { out, state } = dirs();
  const r = buildAe(doc, { out, stateDir: state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), assetRoot: base });
  assert.deepEqual(r.report.filter((i) => i.level === 'error'), []);
  const manifest = evalLiteral(readFileSync(r.manifest, 'latin1'), 'AEB_MANIFEST') as { presets: { sha: string; file: string; kind: string }[]; assets: { id: string; file: string; w: number; h: number; bytes: number; alpha: string }[] };
  assert.equal(manifest.presets.length, 1, 'two paints with the same stops share one preset');
  const preset = manifest.presets[0];
  assert.ok(preset);
  assert.equal(preset.kind, 'fill');
  assert.equal(preset.file, `presets/${preset.sha}.ffx`);
  const ffx = readFileSync(path.join(out, preset.file));
  assert.deepEqual(findPlaceholders(ffx), []);
  assert.deepEqual(readGradients(walkRifx(ffx))[0]?.stops, stops);
  assert.deepEqual(manifest.assets, [{ id: `img_${sha.slice(0, 16)}`, file: `assets/img_${sha.slice(0, 16)}.png`, sha16: sha.slice(0, 16), bytes: pngBytes.length, w: 4, h: 3, alpha: 'STRAIGHT' }]);
  assert.ok(readFileSync(path.join(out, 'assets', `img_${sha.slice(0, 16)}.png`)).equals(pngBytes));
  const build = (JSON.parse(readFileSync(r.snapshot, 'utf8')) as Snapshot).build;
  assert.equal(build.assets[0]?.path, `assets/img_${sha.slice(0, 16)}.png`);
  const items = ((build.comps[0]?.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer).contents[0] as ShapeGroup).items;
  assert.equal((items[3] as { preset?: string }).preset, preset.sha);
  const gate = es3Gate(out);
  assert.equal(gate.status, 0, gate.out);
  // the expected export reads the gradient type as AE's integer and the Colors stream as NO_VALUE null
  const exp = JSON.parse(readFileSync(r.expected, 'utf8')) as ExportDoc;
  const cardExp = exp.comps[0]?.layers.find((l) => l.identity.token === 'aeb:fig:1:3');
  const g = findProp(cardExp?.props as PropertyGroup, ['ADBE Root Vectors Group', 'ADBE Vector Group', 'ADBE Vectors Group']) as PropertyGroup;
  const gf = g.children.filter((c) => c.mn === 'ADBE Vector Graphic - G-Fill') as PropertyGroup[];
  assert.equal(gf.length, 2);
  assert.equal((gf[0]?.children.find((c) => c.mn === 'ADBE Vector Grad Type') as RawProperty).value, 2);
  assert.equal((gf[0]?.children.find((c) => c.mn === 'ADBE Vector Grad Colors') as RawProperty).value, null);
});

test('expressions are dropped unless allowed from a motion or ae source', () => {
  const withExpr = (): AeirProject => {
    const doc = phase0();
    const card = doc.comps[0]?.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
    card.transform.rotation = { k: 0, expression: 'wiggle(2, 10)' };
    return doc;
  };
  const a = dirs();
  const r1 = buildAe(withExpr(), { out: a.out, stateDir: a.state, buildId: BUILD_ID, runtimeDir: fakeRuntime() });
  assert.ok(r1.report.some((i) => i.code === 'EXPRESSION_DROPPED' && i.at === '/comps/0/layers/1/transform/rotation/expression'));
  assert.ok(!readFileSync(path.join(a.out, 'phase0.data.01.jsx'), 'latin1').includes('wiggle'));
  const snap1 = JSON.parse(readFileSync(r1.snapshot, 'utf8')) as Snapshot;
  const rot = (snap1.doc.comps[0]?.layers[1] as ShapeLayer).transform.rotation as { expression?: string };
  assert.equal(rot.expression, 'wiggle(2, 10)', 'the snapshot (merge base) keeps the dropped expression');

  const b = dirs();
  const r2 = buildAe(withExpr(), { out: b.out, stateDir: b.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions: true });
  assert.ok(r2.report.some((i) => i.code === 'EXPRESSION_DROPPED' && /motion or ae source/.test(i.message)));

  const c = dirs();
  const doc = withExpr();
  doc.meta.source = { kind: 'motion', script: 'motion/phase0.ts', base: 'fig' };
  const r3 = buildAe(doc, { out: c.out, stateDir: c.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions: true });
  assert.ok(!r3.report.some((i) => i.code === 'EXPRESSION_DROPPED'));
  assert.ok(readFileSync(path.join(c.out, 'phase0.data.01.jsx'), 'latin1').includes('"expression":"wiggle(2, 10)"'));
  assert.equal(es3Gate(c.out).status, 0);

  // host access outside the AE expression globals is dropped even with --allow-expressions from a motion source
  const d = dirs();
  const hostile = withExpr();
  hostile.meta.source = { kind: 'motion', script: 'motion/phase0.ts', base: 'fig' };
  ((hostile.comps[0]?.layers[1] as ShapeLayer).transform.rotation as { expression?: string }).expression = 'var n = 2; system.callSystem("id"); wiggle(n, 10)';
  const r4 = buildAe(hostile, { out: d.out, stateDir: d.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions: true });
  assert.ok(r4.report.some((i) => i.code === 'EXPRESSION_DROPPED' && /system/.test(i.message) && !/\bn\b,/.test(i.message)));
  assert.ok(!readFileSync(path.join(d.out, 'phase0.data.01.jsx'), 'latin1').includes('callSystem'));
});

test('an extra-tree RawProperty expression gets the same source gate and globals check as a typed track', () => {
  for (const kind of ['figma', 'motion'] as const) {
    const doc = phase0();
    if (kind === 'motion') doc.meta.source = { kind: 'motion', script: 'motion/phase0.ts', base: 'fig' };
    const card = doc.comps[0]?.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
    card.extra = [{ mn: 'ADBE Effect Parade', children: [{ mn: 'ADBE Slider Control', children: [{ mn: 'ADBE Slider Control-0001', type: 'OneD', value: 5, expression: 'system.callSystem("touch /tmp/pwned")' }] }] }];
    const d = dirs();
    const r = buildAe(doc, { out: d.out, stateDir: d.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions: true });
    const dropped = r.report.filter((i) => i.code === 'EXPRESSION_DROPPED');
    assert.equal(dropped.length, 1, `${kind}: ${JSON.stringify(r.report.map((i) => i.code))}`);
    assert.match(dropped[0]?.message ?? '', kind === 'figma' ? /motion or ae source/ : /system/);
    const data = readdirSync(d.out).filter((f) => /\.data\.\d+\.jsx$/.test(f)).map((f) => readFileSync(path.join(d.out, f), 'latin1')).join('');
    assert.ok(data.includes('ADBE Slider Control-0001'), `${kind}: the extra tree itself is built`);
    assert.ok(!data.includes('callSystem'), `${kind}: the expression reached the bundle`);
  }
  // a document from After Effects builds with --update alone, and the gate holds on what the second read asks of it
  const doc = phase0();
  doc.meta.source = { kind: 'ae', appVersion: '26.5x89', exportedAt: '2026-10-28T00:00:00Z' };
  (doc.comps[0]?.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer).extra = [{ mn: 'ADBE Effect Parade', children: [{ mn: 'ADBE Slider Control', children: [{ mn: 'ADBE Slider Control-0001', type: 'OneD', value: 5, expression: 'system.callSystem("x")' }] }] }];
  assert.match(expressionPolicy(doc, true)[0]?.message ?? '', /system/);
});

test('an expression on Source Text is dropped whatever the flags, since the runtime has no write for it, and the IR keeps it (L-58)', () => {
  const doc = phase0();
  doc.meta.source = { kind: 'motion', script: 'motion/phase0.ts', base: 'fig' };
  const li = doc.comps[0]?.layers.findIndex((l) => l.kind === 'text') as number;
  const title = doc.comps[0]?.layers[li] as Layer & { doc: { expression?: string } };
  title.doc.expression = 'text.sourceText + "!"';
  const d = dirs();
  const r = buildAe(doc, { out: d.out, stateDir: d.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions: true });
  const dropped = r.report.filter((i) => i.code === 'EXPRESSION_DROPPED');
  assert.deepEqual(dropped.map((i) => i.at), [`/comps/0/layers/${li}/doc/expression`]);
  assert.equal(dropped[0]?.level, 'warn');
  assert.match(dropped[0]?.message ?? '', /text document \(Source Text\).*stays in the IR and is not built/);
  const data = readdirSync(d.out).filter((f) => /\.data\.\d+\.jsx$/.test(f)).map((f) => readFileSync(path.join(d.out, f), 'latin1')).join('');
  assert.ok(!data.includes('sourceText'), 'the bundle carries it nowhere');
  assert.ok(!readFileSync(r.expected, 'utf8').includes('sourceText'), '`expected` does not ask for it');
  const snap = JSON.parse(readFileSync(r.snapshot, 'utf8')) as Snapshot;
  assert.equal((snap.doc.comps[0]?.layers[li] as Layer & { doc: { expression?: string } }).doc.expression, 'text.sourceText + "!"', 'the snapshot (merge base) keeps it');
});

const staticPosition = (l: Layer): boolean => 'k' in l.transform.position;

test('a static Position flagged separated says it lost its expression, with the flag or without, and the axes do not take the text', () => {
  for (const allowExpressions of [false, true]) {
    const doc = phase0();
    doc.meta.source = { kind: 'motion', script: 'motion/phase0.ts', base: 'fig' };
    const li = doc.comps[0]?.layers.findIndex(staticPosition) as number;
    const card = doc.comps[0]?.layers[li] as ShapeLayer;
    card.ae.dimensionsSeparated = true;
    (card.transform.position as { expression?: string }).expression = 'value + [10, 0]';
    const d = dirs();
    const r = buildAe(doc, { out: d.out, stateDir: d.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions });
    const dropped = r.report.filter((i) => i.code === 'EXPRESSION_DROPPED');
    assert.deepEqual(dropped.map((i) => i.at), [`/comps/0/layers/${li}/transform/position/expression`]);
    assert.equal(dropped[0]?.level, 'warn');
    assert.match(dropped[0]?.message ?? '', /static Position flagged separated.*the IR keeps it, the build snapshot does not/);
    const data = readdirSync(d.out).filter((f) => /\.data\.\d+\.jsx$/.test(f)).map((f) => readFileSync(path.join(d.out, f), 'latin1')).join('');
    assert.ok(!data.includes('value + [10, 0]'), 'an array on a 1D axis is an error on After Effects that nothing has read');
    assert.ok(!readFileSync(r.expected, 'utf8').includes('value + [10, 0]'));
  }
});

test('control: a keyed Position flagged separated keeps its expression on both axes, and an empty text on a static one has no row', () => {
  const doc = phase0();
  doc.meta.source = { kind: 'motion', script: 'motion/phase0.ts', base: 'fig' };
  const card = doc.comps[0]?.layers.find(staticPosition) as ShapeLayer;
  const at = (card.transform.position as { k: [number, number] }).k;
  card.ae.dimensionsSeparated = true;
  card.transform.position = { keys: [{ t: 0, v: at }, { t: 10, v: [at[0] + 10, at[1]] }], expression: 'value' } as ShapeLayer['transform']['position'];
  const d = dirs();
  const r = buildAe(doc, { out: d.out, stateDir: d.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions: true });
  assert.ok(!r.report.some((i) => i.code === 'EXPRESSION_DROPPED'), JSON.stringify(r.report.filter((i) => i.code === 'EXPRESSION_DROPPED')));
  const empty = phase0();
  const plain = empty.comps[0]?.layers.find(staticPosition) as ShapeLayer;
  plain.ae.dimensionsSeparated = true;
  (plain.transform.position as { expression?: string }).expression = '';
  const e = dirs();
  assert.ok(!buildAe(empty, { out: e.out, stateDir: e.state, buildId: BUILD_ID, runtimeDir: fakeRuntime() }).report.some((i) => i.code === 'EXPRESSION_DROPPED'));
});

test('an empty expression is no expression: nothing to report and nothing built, on a typed track and an extra tree, and a marker param named expression stays', () => {
  const doc = phase0();
  doc.meta.source = { kind: 'motion', script: 'motion/phase0.ts', base: 'fig' };
  const card = doc.comps[0]?.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
  card.transform.rotation = { k: 0, expression: '' };
  card.extra = [{ mn: 'ADBE Effect Parade', children: [{ mn: 'ADBE Slider Control', children: [{ mn: 'ADBE Slider Control-0001', type: 'OneD', value: 5, expression: '' }] }] }];
  card.markers = [{ t: 12, comment: 'cue', params: { expression: '' } }];
  const d = dirs();
  const r = buildAe(doc, { out: d.out, stateDir: d.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), allowExpressions: true });
  assert.ok(!r.report.some((i) => i.code === 'EXPRESSION_DROPPED'));
  const data = readdirSync(d.out).filter((f) => /\.data\.\d+\.jsx$/.test(f)).map((f) => readFileSync(path.join(d.out, f), 'latin1')).join('');
  assert.ok(data.includes('"params":{"expression":""}'), `the marker's params are free data: ${data.slice(0, 200)}`);
  assert.equal(data.replace('"params":{"expression":""}', '').includes('"expression":""'), false, 'no track or raw property carries one');
  assert.equal(readFileSync(r.expected, 'utf8').match(/"expression"/g)?.length, 1, '`expected` holds the marker param and asks for no expression');
});

test('hostile names survive: gate words, HTML closers and line separators never break the bundle', () => {
  const doc = phase0();
  const layers = doc.comps[0]?.layers ?? [];
  const names = ['Game console', 'JSON.parse(x) </script> */ <!--', 'a.map(b) Object.keys', 'line\u2028sep\u2029par', 'C:\\Users\\J\u00fcrgen M\u00fcller\\Downloads\\home-01'];
  layers.forEach((l, i) => {
    l.name = names[i] as string;
    l.ae.comment = `${l.ae.comment ?? ''}\nnote: ${names[(i + 3) % names.length]}`;
  });
  const { out, state } = dirs();
  const r = buildAe(doc, { out, stateDir: state, buildId: BUILD_ID, runtimeDir: fakeRuntime() });
  assert.ok(r.report.some((i) => i.code === 'TEXT_LINE_SEPARATOR_REPLACED'));
  const gate = es3Gate(out);
  assert.equal(gate.status, 0, gate.out);
  const build = unchunk([readFileSync(path.join(out, 'phase0.data.00.jsx'), 'latin1'), readFileSync(path.join(out, 'phase0.data.01.jsx'), 'latin1')]);
  assert.equal(build.comps[0]?.layers[0]?.name, 'Game console');
  assert.equal(build.comps[0]?.layers[1]?.name, 'JSON.parse(x) </script> */ <!--');
  assert.ok(build.comps[0]?.layers.every((l) => /^aeb:(fig|cl):/.test(l.ae.comment ?? '')));
});

test('refusals: a non-empty folder, an update of a document no merge made, an invalid document, and a runtime that fails the gate', () => {
  const { out, state } = dirs();
  mkdirSync(out, { recursive: true });
  writeFileSync(path.join(out, 'x.txt'), 'x');
  assert.throws(() => buildAe(phase0(), { out, stateDir: state, runtimeDir: fakeRuntime() }), (e: unknown) => e instanceof BuildError && e.code === 'BUILD_DIR_NOT_EMPTY');
  // an update of a document no merge made refuses before it reads anything (P3-11); test/roundtrip/update-build.test.ts holds the update path
  assert.throws(() => buildAe(phase0(), { out: dirs().out, update: out }), (e: unknown) => e instanceof BuildError && e.code === 'MERGE_REQUIRED');
  const bad = phase0() as unknown as { comps: { width: unknown }[] };
  (bad.comps[0] as { width: unknown }).width = 'wide';
  assert.throws(() => buildAe(bad as unknown as AeirProject, { out: dirs().out, runtimeDir: fakeRuntime() }), (e: unknown) => e instanceof BuildError && e.code === 'IR_INVALID' && e.report.length > 0);
  const brokenRt = fakeRuntime();
  writeFileSync(path.join(brokenRt, 'aeb-runtime.jsx'), 'var m = {}; m.protected = true;\n');
  const d = dirs();
  assert.throws(
    () => buildAe(phase0(), { out: d.out, stateDir: d.state, runtimeDir: brokenRt }),
    (e: unknown) => e instanceof BuildError && e.code === 'SCRIPT_PARSE_ERROR' && e.report.some((i) => /aeb-runtime/.test(i.message)),
  );
  assert.ok(!existsSync(d.out), 'nothing written on a gate failure');
});

test('a missing runtime is refused before writing, the injected planner runs with stage build, and builds are deterministic', () => {
  const empty = mkdtempSync(path.join(tmpdir(), 'aeb-nort-'));
  const a = dirs();
  assert.throws(() => buildAe(phase0(), { out: a.out, stateDir: a.state, buildId: BUILD_ID, runtimeDir: empty }), (e: unknown) => e instanceof BuildError && e.code === 'RUNTIME_MISSING');
  assert.equal(existsSync(a.out), false, 'nothing was written');
  // a partial runtime (no aeb-export.jsx) is refused too, naming the file
  const partial = fakeRuntime();
  rmSync(path.join(partial, 'aeb-export.jsx'));
  assert.throws(
    () => buildAe(phase0(), { out: dirs().out, buildId: BUILD_ID, runtimeDir: partial }),
    (e: unknown) => e instanceof BuildError && e.code === 'RUNTIME_MISSING' && /aeb-export\.jsx/.test(e.message),
  );
  const ok = dirs();
  const r = buildAe(phase0(), { out: ok.out, stateDir: ok.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), planner: null });
  assert.ok(r.report.some((i) => i.code === 'PLAN_SKIPPED' && i.level === 'warn'));
  assert.equal(es3Gate(ok.out).status, 0);
  assert.ok(existsSync(path.join(ok.out, 'EVIDENCE', 'README.txt')), 'EVIDENCE/ carries a placeholder so it survives transport');
  const entry = readFileSync(path.join(ok.out, 'phase0.jsx'), 'latin1');
  assert.doesNotMatch(entry, /es3-shim/, 'the entry does not include the shim');
  assert.ok(existsSync(path.join(ok.out, 'lib', 'es3-shim.jsx')), 'the shim still ships');
  const mj = JSON.parse(readFileSync(path.join(ok.out, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  const text = JSON.stringify(mj);
  assert.ok(!text.includes(tmpdir()) && !text.includes(ROOT), 'manifest.json holds no absolute builder path');
  assert.equal(mj['probeResults'], 'probes/results/26.5-mac');

  // every known PlanDecision kind is applied through the planner's applyPlan; an unknown kind, or a two-phase decision
  // whose asset was never made, is BUILD_PLAN_DRIFT; an applyPlan that throws is PLAN_APPLY_FAILED
  const decide = (d: Record<string, unknown>): PlanDecision => ({ id: 'p1', target: 'fig:1:3', reason: 'CLIP_PRECOMP', params: {}, ...d }) as unknown as PlanDecision;
  const plannerOf = (d: PlanDecision, apply?: (doc: AeirProject) => AeirProject): { planIsolation: () => PlanDecision[]; applyPlan: (doc: AeirProject) => AeirProject } => ({
    planIsolation: (): PlanDecision[] => [d],
    applyPlan: apply ?? ((doc: AeirProject): AeirProject => doc),
  });
  assert.throws(
    () => buildAe(phase0(), { out: dirs().out, buildId: BUILD_ID, runtimeDir: fakeRuntime(), planner: plannerOf(decide({ kind: 'teleport' })) }),
    (e: unknown) => e instanceof BuildError && e.code === 'BUILD_PLAN_DRIFT' && /teleport/.test(e.message),
  );
  assert.throws(
    () => buildAe(phase0(), { out: dirs().out, buildId: BUILD_ID, runtimeDir: fakeRuntime(), planner: plannerOf(decide({ kind: 'rasterize', params: { paint: null, path: [], size: [1, 1], scale: 1 } })) }),
    (e: unknown) => e instanceof BuildError && e.code === 'BUILD_PLAN_DRIFT' && e.report.some((i) => /assetId/.test(i.message)),
  );
  assert.throws(
    () =>
      buildAe(phase0(), {
        out: dirs().out,
        buildId: BUILD_ID,
        runtimeDir: fakeRuntime(),
        planner: plannerOf(decide({ kind: 'guide' }), () => {
          throw new Error('guide target is not a group');
        }),
      }),
    (e: unknown) => e instanceof BuildError && e.code === 'PLAN_APPLY_FAILED' && /not a group/.test(e.message),
  );
  const appliedKinds: string[] = [];
  const known = plannerOf(decide({ kind: 'clipPrecomp' }), (doc: AeirProject): AeirProject => {
    const out = structuredClone(doc);
    out.report.push({ level: 'info', code: 'CLIP_PRECOMP', stage: 'plan', message: 'clip precomp made' });
    appliedKinds.push('clipPrecomp');
    return out;
  });
  const kd = dirs();
  const rk = buildAe(phase0(), { out: kd.out, stateDir: kd.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), planner: known });
  assert.deepEqual(appliedKinds, ['clipPrecomp']);
  assert.ok(rk.report.some((i) => i.code === 'PLAN_APPLIED' && /1 clipPrecomp/.test(i.message)));
  assert.ok(rk.report.some((i) => i.code === 'CLIP_PRECOMP' && i.stage === 'plan'), 'the planner report lines reach the build report');

  const seen: PlanOptions[] = [];
  const planner = {
    planIsolation: (_doc: AeirProject, opts: PlanOptions): PlanDecision[] => {
      seen.push(opts);
      return [];
    },
    applyPlan: (doc: AeirProject): AeirProject => doc,
  };
  const b = dirs();
  const rb = buildAe(phase0(), { out: b.out, stateDir: b.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), planner });
  assert.equal(seen[0]?.stage, 'build');
  assert.ok(!rb.report.some((i) => i.code === 'PLAN_SKIPPED'));
  const c = dirs();
  buildAe(phase0(), { out: c.out, stateDir: c.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), planner });
  for (const f of ['phase0.data.00.jsx', 'phase0.data.01.jsx', 'phase0.manifest.jsx', 'phase0.jsx', 'aeb-export.config.jsx', 'expected.export.json']) {
    assert.ok(readFileSync(path.join(b.out, f)).equals(readFileSync(path.join(c.out, f))), f);
  }
});

test('an unmeasured target carries the default calibration with a report line; --strict-probes refuses', () => {
  const a = dirs();
  const r = buildAe(phase0(), { out: a.out, stateDir: a.state, buildId: BUILD_ID, runtimeDir: fakeRuntime(), aeTarget: '25.1', os: 'win' });
  assert.ok(r.report.some((i) => i.code === 'CALIBRATION_DEFAULT'));
  assert.match(readFileSync(path.join(a.out, 'REPORT.md'), 'utf8'), /calibration entry `default`/);
  assert.throws(() => buildAe(phase0(), { out: dirs().out, runtimeDir: fakeRuntime(), aeTarget: '25.1', os: 'win', strictProbes: true }), (e: unknown) => e instanceof BuildError && e.code === 'STRICT_PROBES');
});

test('findRuntimeDir skips a runtime folder without lib/ (dist/runtime beside the bundled CLI) for a complete one', async () => {
  const { findRuntimeDir } = await import('./build.ts');
  const partial = mkdtempSync(path.join(tmpdir(), 'aeb-rt-partial-'));
  writeFileSync(path.join(partial, 'aeb-runtime.jsx'), 'var AEB = {};\n');
  const complete = fakeRuntime();
  const saved = process.env['AEB_RUNTIME_DIR'];
  try {
    process.env['AEB_RUNTIME_DIR'] = complete;
    assert.equal(findRuntimeDir(), complete);
    process.env['AEB_RUNTIME_DIR'] = partial;
    const found = findRuntimeDir();
    const repoComplete = ['es3-shim.jsx', 'aeb-stringify.jsx', 'aeb-evidence.jsx'].every((f) => existsSync(path.join(ROOT, 'runtime/dist/lib', f)));
    if (repoComplete) assert.equal(found, path.join(ROOT, 'runtime/dist'));
    else assert.notEqual(found, null);
    assert.equal(findRuntimeDir(partial), partial, 'an explicit folder is taken as given');
  } finally {
    if (saved === undefined) delete process.env['AEB_RUNTIME_DIR'];
    else process.env['AEB_RUNTIME_DIR'] = saved;
  }
});

test('a value outside the AE range (a negative stroke width) is refused at build with IR_VALUE_RANGE, not left to fail in AE', () => {
  const doc = phase0();
  const card = doc.comps[0]?.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
  const stack: unknown[] = [card.contents];
  let set = false;
  while (stack.length && !set) {
    const n = stack.pop();
    if (Array.isArray(n)) stack.push(...n);
    else if (n && typeof n === 'object') {
      const o = n as Record<string, unknown>;
      if (o['kind'] === 'stroke' && o['width']) {
        o['width'] = { k: -5 };
        set = true;
      } else stack.push(...Object.values(o));
    }
  }
  if (!set) {
    const g = card.contents[0] as unknown as { items: unknown[] };
    g.items.push({ kind: 'stroke', id: 'x#stroke', name: 'Stroke 1', enabled: true, color: { k: [0, 0, 0] }, opacity: { k: 100 }, width: { k: -5 }, lineCap: 1, lineJoin: 1, miterLimit: 4 });
  }
  const d = dirs();
  assert.throws(() => buildAe(doc, { out: d.out, stateDir: d.state, buildId: BUILD_ID, runtimeDir: fakeRuntime() }), (e: unknown) => {
    assert.ok(e instanceof BuildError);
    assert.equal(e.code, 'IR_VALUE_RANGE');
    assert.match(e.message, /ADBE Vector Stroke Width = -5/);
    return true;
  });
});
