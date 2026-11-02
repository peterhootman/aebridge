// Phase 1 build tests (ARCHITECTURE.md section 13, Phase 1 paragraph): every feature workflow 1 produces reaches the
// bundle, the bundle passes scripts/es3-gate.mjs and the AST gate, the escaper and chunk limits still hold, presets and
// assets land under their content-hash names, the plan is applied at build time, conservative mode is predicted, and
// expected.export.json carries what the fake AE must read back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import vm from 'node:vm';
import type { AeirProject, BuildDoc, Comp, ExportDoc, ExportLayer, FootageLayer, Layer, PlanDecision, PropertyGroup, RawProperty, ShapeLayer, Snapshot, TextDocument, TextLayer } from '../ir/types.ts';
import { lint, validate } from '../ir/index.ts';
import { readGradients, walkRifx } from '../ae/rifx.ts';
import { astGate, BuildError, buildAe, chunk, compBuildOrder, resolveIncludes, toBuildDoc, unchunk } from './index.ts';
import { cropMask, placeMarkers } from './build-doc.ts';
import { findPlaceholders, presetSha } from './ffx.ts';
import { calibrationCheck, compReport, fontReport, imageSize, planAtBuild } from './features.ts';
import { aeRuns, nativeTextDoc, scaleAeBlock, textAnchor } from './leaves.ts';
import { compMarkersWithNotes, predictedNotes } from './expected.ts';
import { allItems, allLayers, cl, jpegBytes, phase1Fixture, pngBytes, TRI } from './fixture-phase1.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const BUILD_ID = '01JBPH1A000000000000000BLD';
const noPlan = { planIsolation: (): PlanDecision[] => [], applyPlan: (d: AeirProject): AeirProject => d };
const norm = (x: unknown): unknown => JSON.parse(JSON.stringify(x));

function fakeRuntime(): string {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-rt1-'));
  mkdirSync(path.join(dir, 'lib'));
  writeFileSync(path.join(dir, 'aeb-runtime.jsx'), 'var AEB = { "main": function (m) { AEB_RAN = m.buildId; return m; } };\n');
  writeFileSync(path.join(dir, 'aeb-export.jsx'), '#include "aeb-export.config.jsx"\nvar AEB_EXPORTED = AEB_EXPORT.buildId;\n');
  writeFileSync(path.join(dir, 'lib', 'es3-shim.jsx'), 'var AEB_SHIM = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'aeb-stringify.jsx'), 'var AEB_STRINGIFY = 1;\n');
  writeFileSync(path.join(dir, 'lib', 'aeb-evidence.jsx'), 'var AEB_EVIDENCE = 1;\n');
  return dir;
}

interface Built {
  out: string;
  r: ReturnType<typeof buildAe>;
  build: BuildDoc;
  snap: Snapshot;
  expected: ExportDoc;
  doc: AeirProject;
}

function build(opts: Partial<Parameters<typeof buildAe>[1]> = {}, edit?: (doc: AeirProject) => void): Built {
  const { doc, files } = phase1Fixture();
  if (edit) edit(doc);
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-p1-'));
  const assetRoot = path.join(base, 'src');
  for (const [rel, bytes] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(assetRoot, rel)), { recursive: true });
    writeFileSync(path.join(assetRoot, rel), bytes);
  }
  const out = path.join(base, 'handoff', 'card-01');
  const r = buildAe(doc, { out, stateDir: path.join(base, '.aeb'), buildId: BUILD_ID, runtimeDir: fakeRuntime(), assetRoot, planner: noPlan, ...opts });
  const snap = JSON.parse(readFileSync(r.snapshot, 'utf8')) as Snapshot;
  const expected = JSON.parse(readFileSync(r.expected, 'utf8')) as ExportDoc;
  return { out, r, build: snap.build, snap, expected, doc };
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

function chunkTexts(out: string): string[] {
  const m = evalLiteral(readFileSync(path.join(out, 'card.manifest.jsx'), 'latin1'), 'AEB_MANIFEST') as { chunks: { file: string }[] };
  return m.chunks.map((c) => readFileSync(path.join(out, c.file), 'latin1'));
}

function prop(group: PropertyGroup, mns: string[]): RawProperty | PropertyGroup | undefined {
  let cur: PropertyGroup | RawProperty | undefined = group;
  for (const mn of mns) {
    if (!cur || !('children' in cur)) return undefined;
    cur = cur.children.find((c) => c.mn === mn);
  }
  return cur;
}

const layerOf = (b: BuildDoc, id: string): Layer => {
  for (const c of b.comps) for (const l of c.layers) if (l.id === id) return l;
  throw new Error(`no layer ${id}`);
};
const expLayer = (e: ExportDoc, token: string): ExportLayer => {
  for (const c of e.comps) for (const l of c.layers) if (l.identity.token === token) return l;
  throw new Error(`no exported layer ${token}`);
};

test('the Phase 1 fixture is a valid IR covering every layer kind, shape item kind, effect kind and style kind', () => {
  const { doc } = phase1Fixture();
  assert.deepEqual(validate(doc), []);
  assert.deepEqual(lint(doc).filter((i) => i.level === 'error' && i.code !== 'KEY_NO_EASE'), [], 'only the uncompiled time remap keys lack eases');
  const kinds = new Set(allLayers(doc).map((x) => x.layer.kind));
  for (const k of ['shape', 'text', 'footage', 'solid', 'null', 'precomp', 'adjustment']) assert.ok(kinds.has(k as Layer['kind']), k);
  const items = new Set(allLayers(doc).flatMap((x) => (x.layer.kind === 'shape' ? allItems(x.layer.contents).map((i) => i.kind) : [])));
  for (const k of ['group', 'path', 'rect', 'ellipse', 'polystar', 'fill', 'gradientFill', 'stroke', 'gradientStroke', 'merge', 'trim', 'roundCorners', 'offset', 'repeater']) assert.ok(items.has(k as never), k);
  const effects = new Set(allLayers(doc).flatMap((x) => x.layer.effects.map((e) => e.kind)));
  for (const k of ['dropShadow', 'gaussianBlur', 'fill', 'tint', 'setMatte', 'motionTile', 'raw']) assert.ok(effects.has(k as never), k);
  const styles = new Set(allLayers(doc).flatMap((x) => x.layer.styles.map((s) => s.kind)));
  for (const k of ['dropShadow', 'innerShadow', 'raw']) assert.ok(styles.has(k as never), k);
});

test('buildAe on the Phase 1 fixture: the bundle passes scripts/es3-gate.mjs and the AST gate on every file and the resolved entry', () => {
  const { out, r } = build();
  assert.deepEqual(r.report.filter((i) => i.level === 'error'), []);
  const gate = es3Gate(out);
  assert.equal(gate.status, 0, gate.out);
  assert.match(gate.out, /0 problem\(s\)/);
  const jsx = filesUnder(out).filter((f) => f.endsWith('.jsx'));
  assert.ok(jsx.length >= 8);
  for (const f of jsx) assert.deepEqual(astGate(f).issues, [], f);
  const resolved = resolveIncludes(r.entry);
  assert.deepEqual(astGate('resolved.jsx', { text: resolved, kind: 'lib' }).issues, []);
  const ctx = vm.createContext({});
  vm.runInContext(resolved, ctx);
  assert.equal((ctx as { AEB_RAN?: string }).AEB_RAN, BUILD_ID);
  for (const f of filesUnder(out)) {
    if (/\.(png|jpg|ffx)$/.test(f)) continue;
    const text = readFileSync(f, 'utf8');
    assert.ok(!text.includes('\u2014'), `em dash in ${f}`);
    if (f.endsWith('.jsx')) assert.ok(!/\bconsole\b/.test(text), f);
  }
  // the chunks reassemble to the snapshot BuildDoc
  const snap = JSON.parse(readFileSync(r.snapshot, 'utf8')) as Snapshot;
  assert.deepEqual(norm(unchunk(chunkTexts(out))), norm(snap.build));
});

test('gradient presets: one .ffx per distinct stop list and paint kind, no placeholder text, stops and kind read back', () => {
  const { out, build: b, r } = build();
  const manifest = evalLiteral(readFileSync(r.manifest, 'latin1'), 'AEB_MANIFEST') as { presets: { sha: string; file: string; kind: 'fill' | 'stroke' }[] };
  assert.equal(manifest.presets.length, 3, 'STOPS2 fill (two paints), STOPS7 fill, STOPS7 stroke');
  assert.deepEqual(manifest.presets.map((p) => p.kind).sort(), ['fill', 'fill', 'stroke']);
  assert.deepEqual(norm(b.presets), norm(manifest.presets));
  const paints = b.comps.flatMap((c) => c.layers.flatMap((l) => (l.kind === 'shape' ? allItems(l.contents) : []))).filter((i) => i.kind === 'gradientFill' || i.kind === 'gradientStroke');
  assert.equal(paints.length, 4);
  for (const p of paints) {
    const kind = p.kind === 'gradientFill' ? 'fill' : 'stroke';
    assert.equal(p.preset, presetSha(p.stops, kind));
    const entry = manifest.presets.find((m) => m.sha === p.preset);
    assert.ok(entry);
    assert.equal(entry.file, `presets/${p.preset}.ffx`);
    const bytes = readFileSync(path.join(out, entry.file));
    assert.deepEqual(findPlaceholders(bytes), []);
    // the file carries each number as %.8f (the AEUX convention), so the read-back stops match to 1e-8
    const back = readGradients(walkRifx(bytes))[0]?.stops;
    assert.ok(back);
    assert.equal(back.color.length, p.stops.color.length);
    back.color.forEach((c, i) => {
      const want = p.stops.color[i] as (typeof p.stops.color)[number];
      for (const [x, y] of [[c.pos, want.pos], [c.mid, want.mid], ...c.rgb.map((v, j) => [v, want.rgb[j] as number])] as [number, number][]) assert.ok(Math.abs(x - y) < 1e-8);
    });
    assert.deepEqual(back.alpha.map((a) => a.a), p.stops.alpha.map((a) => a.a));
    assert.ok(bytes.toString('latin1').includes(kind === 'fill' ? 'ADBE Vector Graphic - G-Fill' : 'ADBE Vector Graphic - G-Stroke'));
  }
  assert.ok(r.report.every((i) => i.code !== 'PRESET_PLACEHOLDER'));
});

test('assets: copied once per content hash as assets/img_<sha16>.<ext>, sized from the file, exportScale kept; font assets stay home', () => {
  const { out, build: b, r, doc } = build();
  const manifest = evalLiteral(readFileSync(r.manifest, 'latin1'), 'AEB_MANIFEST') as { assets: { id: string; file: string; sha16: string; bytes: number; w: number; h: number; alpha: string }[] };
  const photo = pngBytes(400, 300, 180);
  const thumb = jpegBytes(64, 48);
  const sp = createHash('sha256').update(photo).digest('hex');
  const st = createHash('sha256').update(thumb).digest('hex');
  assert.equal(manifest.assets.length, 3, 'the photo and its copy share one file');
  assert.deepEqual(manifest.assets.map((a) => a.file).sort(), [`assets/img_${sp.slice(0, 16)}.png`, `assets/img_${st.slice(0, 16)}.jpg`, manifest.assets.find((a) => a.w === 800)?.file].sort());
  assert.ok(readFileSync(path.join(out, `assets/img_${st.slice(0, 16)}.jpg`)).equals(thumb));
  assert.deepEqual(manifest.assets.find((a) => a.file.endsWith('.jpg')), { id: `img_${st.slice(0, 16)}`, file: `assets/img_${st.slice(0, 16)}.jpg`, sha16: st.slice(0, 16), bytes: thumb.length, w: 64, h: 48, alpha: 'IGNORE' });
  assert.deepEqual(readdirSync(path.join(out, 'assets')).length, 3);
  // the BuildDoc keeps every image asset (two point at one file), drops the font asset and keeps exportScale
  assert.deepEqual(b.assets.map((a) => a.id), [cl(10), cl(11), cl(12), cl(13)]);
  assert.equal(b.assets[0]?.path, b.assets[3]?.path);
  assert.equal(b.assets[0]?.exportScale, 2);
  assert.ok(!JSON.stringify(b).includes('/Users/someone'), 'no builder path in the payload');
  assert.ok(doc.assets.some((a) => a.kind === 'font'));
  assert.ok(!r.report.some((i) => i.code === 'ASSET_MISSING' || i.code === 'ASSET_SIZE_MISMATCH'));
  assert.match(readFileSync(path.join(out, 'REPORT.md'), 'utf8'), /\| assets\/img_[0-9a-f]{16}\.png \| \d+ \| 400x300 \| STRAIGHT \| 2 \|/);
});

test('imageSize reads PNG, JPEG, GIF and WebP headers; a mismatch with the IR size is reported, a missing file too', () => {
  assert.deepEqual(imageSize(pngBytes(7, 5)), { w: 7, h: 5 });
  assert.deepEqual(imageSize(jpegBytes(640, 480)), { w: 640, h: 480 });
  const gif = Buffer.alloc(13);
  gif.write('GIF89a', 0, 'latin1');
  gif.writeUInt16LE(33, 6);
  gif.writeUInt16LE(17, 8);
  assert.deepEqual(imageSize(gif), { w: 33, h: 17 });
  const webp = Buffer.alloc(30);
  webp.write('RIFF', 0, 'latin1');
  webp.write('WEBPVP8X', 8, 'latin1');
  webp.writeUIntLE(99, 24, 3);
  webp.writeUIntLE(49, 27, 3);
  assert.deepEqual(imageSize(webp), { w: 100, h: 50 });
  assert.equal(imageSize(Buffer.from('not an image')), null);
  const { r } = build({}, (doc) => {
    const a = doc.assets.find((x) => x.id === cl(11));
    if (a) a.w = 65;
    const gone = doc.assets.find((x) => x.id === cl(12));
    if (gone) gone.path = 'img/missing.png';
  });
  assert.ok(r.report.some((i) => i.code === 'ASSET_SIZE_MISMATCH' && i.at === cl(11)));
  assert.ok(r.report.some((i) => i.code === 'ASSET_MISSING' && i.at === cl(12)));
  // the runtime's placeholder note for the missing reference plate is predicted on the main comp
  const exp = JSON.parse(readFileSync(r.expected, 'utf8')) as ExportDoc;
  assert.ok(exp.comps[0]?.markers.some((m) => /^needs-human: replace the placeholder under \u2327 Card frame with reference\.png \(assets\/img_[0-9a-f]{16}\.png is missing from the handoff folder\)$/.test(m.comment)));
});

test('the BuildDoc: comps in dependency order, crop masks, shared defs, portable fonts, tokens, markers and every feature kept', () => {
  const { build: b, r } = build();
  assert.deepEqual(b.comps.map((c) => c.id), ['fig:1:1', 'fig:1:15', 'fig:1:10', 'fig:1:61', cl(50)]);
  // static paths become refs; two identical triangles share one def; keyed paths stay inline and rounded
  const kitchen = layerOf(b, 'fig:1:41') as ShapeLayer;
  const items = allItems(kitchen.contents);
  const p1 = items.find((i) => i.id === 'fig:1:41#path');
  const p2 = items.find((i) => i.id === 'fig:1:41#tri-dup');
  assert.ok(p1 && p1.kind === 'path' && p2 && p2.kind === 'path');
  const ref1 = (p1.path as unknown as { k: { ref: string } }).k.ref;
  assert.equal(ref1, (p2.path as unknown as { k: { ref: string } }).k.ref);
  assert.deepEqual(b.defs[ref1], TRI);
  const morph = items.find((i) => i.id === 'fig:1:41#morph');
  assert.ok(morph && morph.kind === 'path' && 'keys' in morph.path && morph.path.keys.every((k) => k.ae && k.v.v.length === 3));
  const squircle = items.find((i) => i.id === 'fig:1:41#squircle');
  assert.ok(squircle && squircle.kind === 'path' && squircle.squircle, 'the squircle block travels');
  // a mask-cropped footage layer carries its crop as a real mask in footage pixel space
  const thumb = layerOf(b, 'fig:1:52') as FootageLayer;
  const crop = thumb.masks.find((m) => m.derivedFrom === 'crop');
  assert.ok(crop);
  assert.equal(crop.mode, 'ADD');
  assert.deepEqual(b.defs[(crop.path as unknown as { k: { ref: string } }).k.ref]?.v, [[4, 4], [44, 4], [44, 44], [4, 44]]);
  assert.equal(thumb.crop?.by, 'mask');
  // the matte-cropped image keeps its matte and crop
  const photo = layerOf(b, 'fig:1:50') as FootageLayer;
  assert.deepEqual(photo.matte, { source: 'fig:1:51', type: 'ALPHA' });
  assert.equal(photo.crop?.matteLayer, 'fig:1:51');
  // fonts travel without the builder's file path
  assert.equal(b.fonts.find((f) => f.id === 'font:helvetica')?.resolved?.file, 'Helvetica.ttc');
  // tokens, human comment lines, markers (the colliding frame-0 marker moved), labels
  const title = layerOf(b, 'fig:1:20') as TextLayer;
  assert.equal(title.ae.comment, 'aeb:fig:1:20\ncopy: final\nreviewed by Pat');
  assert.deepEqual(title.markers.map((m) => [m.t, m.comment]), [[0, 'aeb'], [12, 'title in']]);
  assert.deepEqual(title.markers[1]?.params, { cue: 'intro', expression: 'not code' }, 'marker params survive the expression strip');
  const blur = layerOf(b, 'fig:1:71');
  assert.deepEqual(blur.markers.map((m) => [m.t, m.comment]), [[0, 'aeb'], [1, 'needs-human: background blur approximates Figma']]);
  assert.ok(r.report.some((i) => i.code === 'MARKER_MOVED' && i.at === 'fig:1:71'));
  assert.equal(b.comps[0]?.markers[0]?.comment, 'aeb');
  assert.equal(b.comps[0]?.label, 15);
  // text runs and placement, keyed hold documents, separated position, time remap, effects and styles all travel
  const doc = (title.doc as { k: TextDocument }).k;
  assert.equal(doc.runs.length, 2);
  assert.equal(title.place?.predicted.firstBaselineFromTop, 13.4);
  const caption = layerOf(b, 'fig:1:21') as TextLayer;
  assert.ok('keys' in caption.doc && caption.doc.keys.every((k) => k.ae?.interpOut === 'HOLD' || k.hold === true));
  const slider = layerOf(b, 'fig:1:34');
  assert.ok('separated' in slider.transform.position && slider.transform.position.separated);
  const clip = layerOf(b, 'fig:1:10');
  assert.ok(clip.kind === 'precomp' && clip.timeRemap && 'keys' in clip.timeRemap && clip.timeRemap.keys.every((k) => k.ae));
  const fx = layerOf(b, 'fig:1:43');
  assert.equal(fx.effects.length, 7);
  assert.equal(fx.styles.length, 3);
  const text = JSON.stringify(b);
  for (const gone of ['"origin"', '"authored"', '"easeIn":{"x"', '"plan"', '"calibration"']) assert.ok(!text.includes(gone), gone);
});

test('expected.export.json: sources, matte sources read back disabled, crop masks, effects, styles, text runs and the box anchor', () => {
  const { expected: e } = build();
  assert.deepEqual(e.comps.map((c) => c.id), ['fig:1:1', 'fig:1:15', 'fig:1:10', 'fig:1:61', 'cl:01JBPH1A000000000000000050'], 'the orphan comp carries the marker, so it is a root (P3-8)');
  assert.deepEqual(e.roots, e.comps.map((c) => c.id));
  const main = e.comps[0];
  assert.ok(main);
  assert.deepEqual(main.markers.map((m) => [m.t, m.comment]), [[0, 'aeb'], [10 / 30, 'intro'], [45 / 30, 'outro']]);
  assert.equal(main.markers[1]?.duration, 20 / 30);
  // AE switches a track matte's video off by itself (p10)
  assert.equal(expLayer(e, 'aeb:fig:1:30').flags.enabled, false);
  assert.equal(expLayer(e, 'aeb:fig:1:30').props.enabled, false);
  assert.equal(expLayer(e, 'aeb:fig:1:51').flags.enabled, false);
  assert.deepEqual(expLayer(e, 'aeb:fig:1:31').flags.matte, { source: 'aeb:fig:1:30', type: 'ALPHA' });
  assert.deepEqual(expLayer(e, 'aeb:fig:1:32').flags.matte, { source: 'aeb:fig:1:30', type: 'LUMA' });
  assert.equal(expLayer(e, 'aeb:fig:1:33').flags.enabled, false, 'the hidden node stays off');
  // sources
  assert.deepEqual(expLayer(e, 'aeb:fig:1:10').source, { kind: 'precomp', comp: 'fig:1:10' });
  assert.deepEqual(expLayer(e, 'aeb:fig:1:70').source, { kind: 'solid', color: [0.2, 0.4, 0.6], width: 400, height: 300 });
  assert.deepEqual(expLayer(e, 'aeb:fig:1:71').source, { kind: 'adjustment', color: [0.2, 0.4, 0.6], width: 400, height: 300 });
  assert.deepEqual(expLayer(e, 'aeb:fig:1:52').source, { kind: 'footage', name: 'thumb.jpg', width: 64, height: 48 });
  assert.deepEqual(expLayer(e, `aeb:${cl(40)}`).source, { kind: 'null' });
  // the human's comment lines come back joined by \r (the exporter's splitComment)
  assert.equal(expLayer(e, 'aeb:fig:1:20').identity.comment, 'copy: final\rreviewed by Pat');
  // the crop mask, the compound masks and the keyed mask
  const thumbMask = prop(expLayer(e, 'aeb:fig:1:52').props, ['ADBE Mask Parade', 'ADBE Mask Atom']) as PropertyGroup;
  assert.equal(thumbMask.name, 'crop');
  const masks = prop(expLayer(e, 'aeb:fig:1:42').props, ['ADBE Mask Parade']) as PropertyGroup;
  assert.deepEqual(masks.children.map((m) => (m as PropertyGroup).name), ['Mask 1', 'Mask 2', 'Wipe']);
  const wipe = masks.children[2] as PropertyGroup;
  assert.equal((wipe.children.find((c) => c.mn === 'ADBE Mask Shape') as RawProperty).keys?.length, 2);
  assert.deepEqual((wipe.children.find((c) => c.mn === 'ADBE Mask Feather') as RawProperty).value, [2, 3]);
  // effects: AE units (drop shadow opacity x 255), Set Matte source as a token, the raw effect by its own matchName
  const parade = prop(expLayer(e, 'aeb:fig:1:43').props, ['ADBE Effect Parade']) as PropertyGroup;
  assert.deepEqual(parade.children.map((c) => c.mn), ['ADBE Drop Shadow', 'ADBE Gaussian Blur 2', 'ADBE Fill', 'ADBE Tint', 'ADBE Set Matte3', 'ADBE Tile', 'ADBE 4ColorGradient']);
  const shadowOpacity = prop(parade, ['ADBE Drop Shadow', 'ADBE Drop Shadow-0002']) as RawProperty;
  assert.deepEqual(shadowOpacity.keys?.map((k) => k.v), [0, 0.25 * 255]);
  assert.equal((prop(parade, ['ADBE Set Matte3', 'ADBE Set Matte3-0001']) as RawProperty).value, 'aeb:fig:1:30');
  assert.deepEqual((prop(parade, ['ADBE 4ColorGradient', 'ADBE 4ColorGradient-0002']) as RawProperty).value, [1, 0, 0, 1]);
  // styles on the measured 26.5-mac target: all three, opacity on the default percent scale
  const styles = prop(expLayer(e, 'aeb:fig:1:43').props, ['ADBE Layer Styles']) as PropertyGroup;
  assert.deepEqual(styles.children.map((c) => c.mn), ['dropShadow/enabled', 'innerShadow/enabled', 'outerGlow/enabled']);
  assert.equal((prop(styles, ['dropShadow/enabled', 'dropShadow/opacity']) as RawProperty).value, 30);
  // the time remap: seconds, and the ease speeds rescaled with the values
  const tr = prop(expLayer(e, 'aeb:fig:1:10').props, ['ADBE Time Remapping']) as RawProperty;
  assert.deepEqual(tr.keys?.map((k) => [k.t, k.v]), [[0, 0], [59 / 30, 1]]);
  const speed = (tr.keys?.[0]?.ae as { easeOut: { speed: number }[] }).easeOut[0]?.speed as number;
  assert.ok(Math.abs(speed - 30 / 59) < 1e-9, String(speed));
  // text: the box anchor the runtime computes, the PostScript names, AE's run partition
  const title = expLayer(e, 'aeb:fig:1:20');
  assert.deepEqual((prop(title.props, ['ADBE Transform Group', 'ADBE Anchor Point']) as RawProperty).value, [0, -21.6, 0]);
  const tdoc = (prop(title.props, ['ADBE Text Properties', 'ADBE Text Document']) as RawProperty).value as Record<string, unknown>;
  assert.equal(tdoc['font'], undefined, 'a run overrides the first character, so the document font is not asserted');
  assert.deepEqual(tdoc['box'], { size: [300, 70], vAlign: 'TOP', firstBaselineFromTop: 13.4, autoFit: 'HEIGHT' });
  assert.deepEqual((tdoc['runs'] as { start: number; end: number; font: string; size: number }[]).map((x) => [x.start, x.end, x.font, x.size]), [
    [0, 5, 'Inter-Bold', 24],
    [5, 6, 'Inter-Regular', 24],
    [6, 11, 'Inter-Regular', 26],
    [11, 23, 'Inter-Regular', 24],
  ]);
  const caption = (prop(expLayer(e, 'aeb:fig:1:21').props, ['ADBE Text Properties', 'ADBE Text Document']) as RawProperty).keys;
  assert.deepEqual(caption?.map((k) => [(k.v as { font: string }).font, (k.v as { runs: unknown[] }).runs.length]), [['Helvetica', 0], ['Helvetica', 0]]);
  // labels and CT flags travel as flags
  assert.equal(expLayer(e, 'aeb:fig:1:12').flags.collapse, false);
  assert.equal(expLayer(e, 'aeb:fig:1:12').flags.label, 15);
  assert.equal(expLayer(e, `aeb:${cl(41)}`).flags.guide, true);
  assert.equal(expLayer(e, `aeb:${cl(43)}`).flags.locked, true);
});

test('REPORT.md lists every comp with the precomp layers using it, CT and the plan reasons; the build report predicts fonts and orphans', () => {
  const { out, r } = build();
  const md = readFileSync(path.join(out, 'REPORT.md'), 'utf8');
  assert.match(md, /## Comps/);
  assert.match(md, /\| Clip frame \| 200x120 @ 30 fps, 60 frames \| 3 \| Clip frame in Card frame \| off \| clipPrecomp \(CLIP_PRECOMP\), ctOff \(CT_FORCED_OFF\) \|/);
  assert.match(md, /\| Button \| .* \| Button \(2\) in Card frame \| off \|/);
  assert.match(md, /\| Unused comp \| .* \| nothing \(not exported back\) \|/);
  assert.ok(!md.includes(tmpdir()), 'REPORT.md names the snapshot without the builder path when it is under the working directory, else by its last parts');
  assert.ok(r.report.some((i) => i.code === 'FONT_SUBSTITUTED' && i.level === 'warn' && /Inter-Regular/.test(i.message)));
  assert.ok(r.report.some((i) => i.code === 'FONT_SUBSTITUTED' && i.level === 'info' && /Inter-Bold/.test(i.message)));
  assert.ok(!r.report.some((i) => i.code === 'FONT_SUBSTITUTED' && /Helvetica/.test(i.message)));
  assert.ok(r.report.some((i) => i.code === 'COMP_UNREACHABLE' && /Unused comp/.test(i.message)));
  // styles.shadowOpacityScale is measured on 26.5-mac since P10 (p13): no prediction line for it
  assert.ok(!r.report.some((i) => i.code === 'CALIBRATION_DEFAULT' && /styles\.shadowOpacityScale/.test(i.message)));
  assert.ok(r.report.some((i) => i.code === 'CALIBRATION_DEFAULT' && /effects\.blurMultiplier/.test(i.message)));
});

test('conservative mode (an unmeasured target): skipped styles are needs-human, absent from the expected export and noted on the comp', () => {
  const { r, expected: e, out } = build({ aeTarget: '25.1', os: 'win' });
  const skipped = r.report.filter((i) => i.code === 'LAYER_STYLE_SKIPPED');
  assert.equal(skipped.length, 3);
  assert.ok(skipped.every((i) => i.level === 'needs-human'));
  assert.ok(r.report.some((i) => i.code === 'TEXT_BASELINE_READBACK' && i.level === 'needs-human'));
  assert.equal(prop(expLayer(e, 'aeb:fig:1:43').props, ['ADBE Layer Styles']), undefined);
  // the runtime's notes, on the first free frames from 1, in build order (bottom to top, styles in order)
  assert.deepEqual(e.comps[0]?.markers.map((m) => [Math.round(m.t * 30), m.comment]), [
    [0, 'aeb'],
    [1, 'needs-human: add the dropShadow layer style to Effects card'],
    [2, 'needs-human: add the innerShadow layer style to Effects card'],
    [3, 'needs-human: add the outerGlow layer style to Effects card'],
    [10, 'intro'],
    [45, 'outro'],
  ]);
  // the box members are not written, so the anchor and the pin are left to the readback; runs exist from 24.3
  const title = expLayer(e, 'aeb:fig:1:20');
  assert.equal(prop(title.props, ['ADBE Transform Group', 'ADBE Anchor Point']), undefined);
  const tdoc = (prop(title.props, ['ADBE Text Properties', 'ADBE Text Document']) as RawProperty).value as { box: Record<string, unknown>; runs: unknown[] };
  assert.deepEqual(tdoc.box, { size: [300, 70], vAlign: 'TOP' });
  assert.equal(tdoc.runs.length, 4);
  assert.match(readFileSync(path.join(out, 'REPORT.md'), 'utf8'), /## Needs a human \(predicted for AE 25\.1\)/);
  // --assume-defaults: no notes, the box members are written
  const a = build({ aeTarget: '25.1', os: 'win', assumeDefaults: true });
  assert.deepEqual(a.expected.comps[0]?.markers.map((m) => m.comment), ['aeb', 'intro', 'outro']);
  assert.deepEqual((prop(expLayer(a.expected, 'aeb:fig:1:20').props, ['ADBE Transform Group', 'ADBE Anchor Point']) as RawProperty).value, [0, -21.6, 0]);
  // --strict-probes refuses before anything is written
  assert.throws(() => build({ aeTarget: '25.1', os: 'win', strictProbes: true }), (e2: unknown) => e2 instanceof BuildError && e2.code === 'STRICT_PROBES');
  // below 24.3 there are no runs, below 24.6 no box members
  const old = build({ aeTarget: '24.0' });
  const od = (prop(expLayer(old.expected, 'aeb:fig:1:20').props, ['ADBE Text Properties', 'ADBE Text Document']) as RawProperty).value as { runs: unknown[]; box: Record<string, unknown>; caps?: string };
  assert.deepEqual(od.runs, []);
  assert.deepEqual(od.box, { size: [300, 70], vAlign: 'TOP' });
  assert.equal(od.caps, 'NORMAL');
});

test('chunk limits hold on the full fixture: every chunk within the budget or reported, every line within lineChars, comps split by layer ranges', () => {
  const chunkBytes = 4096;
  const lineChars = 300;
  const { out, r, snap } = build({ chunkBytes, lineChars });
  const texts = chunkTexts(out);
  assert.ok(texts.length > 6, String(texts.length));
  const oversize = new Set(r.report.filter((i) => i.code === 'CHUNK_OVERSIZE').map((i) => i.at));
  const manifest = evalLiteral(readFileSync(r.manifest, 'latin1'), 'AEB_MANIFEST') as { chunks: { file: string; bytes: number }[] };
  manifest.chunks.forEach((c, n) => {
    const t = texts[n] as string;
    assert.equal(Buffer.byteLength(t, 'latin1'), c.bytes);
    if (t.length > chunkBytes) assert.ok(oversize.has(c.file), `${c.file} is ${t.length} bytes without CHUNK_OVERSIZE`);
    for (const line of t.split('\n')) assert.ok(line.length <= lineChars, `${c.file}: a line of ${line.length}`);
    assert.match(t, /^var AEB_DATA_\d{2} = \{/);
  });
  assert.ok(texts.some((t) => /"layerFrom":/.test(t)), 'the main comp is split by layer ranges');
  assert.deepEqual(norm(unchunk(texts)), norm(snap.build));
  assert.equal(es3Gate(out).status, 0);
  // chunk() alone is deterministic and agrees with the files
  const again = chunk(snap.build, { name: 'card', chunkBytes, lineChars });
  assert.deepEqual(again.map((c) => c.text), texts);
});

test('hostile strings in every new field survive the escaper and the gates', () => {
  const hostile = ['"); alert(1); //', '</script> */ <!--', 'J\u00fcrgen \u2192 \ud83d\ude00', 'line\u2028sep\u2029par', '..\\..\\x', 'JSON.parse(x) Object.keys(y).map(z) console'];
  const { out, build: b, r } = build({}, (doc) => {
    const main = doc.comps[0] as Comp;
    main.name = hostile[0] as string;
    main.markers.push({ t: 50, comment: hostile[1] as string, params: { [hostile[2] as string]: hostile[3] as string } });
    (doc.folders[0] as { name: string }).name = hostile[4] as string;
    (doc.footage[0] as { name: string }).name = hostile[5] as string;
    const title = main.layers.find((l) => l.id === 'fig:1:20') as TextLayer;
    (title.doc as { k: TextDocument }).k.text = `${hostile[2]}\r${hostile[0]}`;
    (title.doc as { k: TextDocument }).k.runs = [{ start: 0, end: 2, font: 'font:inter-bold' }];
    const fx = main.layers.find((l) => l.id === 'fig:1:43') as Layer;
    (fx.effects[0] as { name?: string }).name = hostile[1] as string;
    (fx.masks as unknown[]).length = 0;
    main.layers.forEach((l, i) => {
      l.ae.comment = `note ${hostile[i % hostile.length]}`;
    });
  });
  assert.ok(r.report.some((i) => i.code === 'TEXT_LINE_SEPARATOR_REPLACED'));
  const gate = es3Gate(out);
  assert.equal(gate.status, 0, gate.out);
  for (const f of filesUnder(out).filter((x) => x.endsWith('.jsx'))) {
    const bytes = readFileSync(f);
    assert.ok(bytes.every((x) => x < 0x80), `${f} is ASCII`);
    assert.deepEqual(astGate(f).issues, [], f);
  }
  const back = unchunk(chunkTexts(out));
  assert.equal(back.comps[0]?.name, hostile[0]);
  assert.equal(back.folders[0]?.name, hostile[4]);
  assert.equal(back.footage[0]?.name, hostile[5]);
  // jsString writes U+2028 and U+2029 as U+FFFD (6.9); everything else comes back exactly
  const sep = (x: unknown): unknown => JSON.parse(JSON.stringify(x).replace(/\u2028|\u2029/g, '\ufffd'));
  assert.deepEqual(norm(back), sep(b));
  const title = back.comps[0]?.layers.find((l) => l.id === 'fig:1:20') as TextLayer;
  assert.equal((title.doc as { k: TextDocument }).k.text, `${hostile[2]}\r${hostile[0]}`);
});

test('plan decisions at build time: every known kind goes through applyPlan; drift and missing two-phase assets refuse', () => {
  const { doc } = phase1Fixture();
  const seen: string[] = [];
  const planner = {
    planIsolation: (): PlanDecision[] => [
      { id: 'a', target: 'fig:1:10', reason: 'CT_FORCED_OFF', kind: 'ctOff', params: { reason: 'clip' } },
      { id: 'b', target: 'fig:1:33', reason: 'EMPTY_NODE_SKIPPED', kind: 'skip', params: { reason: 'noPaint' } },
      { id: 'c', target: 'fig:1:41', reason: 'GROUP_OPACITY_INLINE', kind: 'groupOpacity', params: { value: 0.5 } },
    ] as PlanDecision[],
    applyPlan: (d: AeirProject, decisions: PlanDecision[]): AeirProject => {
      const out = structuredClone(d);
      for (const x of decisions) {
        seen.push(x.kind);
        out.plan.push(x);
        out.report.push({ level: 'info', code: x.reason, stage: 'plan', message: `${x.kind} applied`, at: x.target });
      }
      return out;
    },
  };
  const res = planAtBuild(doc, planner, { force: false });
  assert.deepEqual(seen, ['ctOff', 'skip', 'groupOpacity']);
  assert.equal(res.applied.length, 3);
  assert.deepEqual(res.report.map((i) => i.code), ['CT_FORCED_OFF', 'EMPTY_NODE_SKIPPED', 'GROUP_OPACITY_INLINE', 'PLAN_APPLIED']);
  // frameFootage with its asset is applied; without it the build refuses
  const withAsset = { ...planner, planIsolation: (): PlanDecision[] => [{ id: 'f', target: 'fig:1:40', reason: 'IMAGE_RASTERIZED', kind: 'frameFootage', params: { asset: cl(10), crop: { mode: 'FILL', placement: [1, 0, 0, 1, 0, 0], by: 'matte' } } } as PlanDecision] };
  assert.equal(planAtBuild(doc, withAsset, { force: false }).applied.length, 1);
  const without = { ...planner, planIsolation: (): PlanDecision[] => [{ id: 'g', target: 'fig:1:40', reason: 'IMAGE_RASTERIZED', kind: 'frameFootage', params: { crop: { mode: 'FILL', placement: [1, 0, 0, 1, 0, 0], by: 'matte' } } } as PlanDecision] };
  assert.throws(() => planAtBuild(doc, without, { force: false }), (e: unknown) => e instanceof BuildError && e.code === 'BUILD_PLAN_DRIFT');
  assert.deepEqual(planAtBuild(doc, noPlan, { force: false }), { doc, report: [], applied: [] });
  const throwing = { ...noPlan, planIsolation: (): PlanDecision[] => { throw new Error('boom'); } };
  assert.throws(() => planAtBuild(doc, throwing, { force: false }), (e: unknown) => e instanceof BuildError && e.code === 'PLAN_APPLY_FAILED');
});

test('the real planner (src/plan) at stage build accepts the fixture and the bundle still gates', async () => {
  const planPath = path.join(ROOT, 'src/plan/index.ts');
  if (!existsSync(planPath)) return;
  const plan = (await import(pathToFileURL(planPath).href)) as { planIsolation?: unknown; applyPlan?: unknown };
  if (typeof plan.planIsolation !== 'function' || typeof plan.applyPlan !== 'function') return;
  const { out, r } = build({ planner: { planIsolation: plan.planIsolation as never, applyPlan: plan.applyPlan as never } });
  assert.deepEqual(r.report.filter((i) => i.level === 'error'), []);
  assert.equal(es3Gate(out).status, 0);
});

test('pure helpers: comp order with a cycle, marker placement, crop masks, run partitions, version gates, ease rescaling, reports', () => {
  const comp = (id: string, uses: string[]): Comp => ({ id, name: id, width: 10, height: 10, fps: 30, durationFrames: 10, bgColor: [0, 0, 0], hideShyLayers: true, markers: [], layers: uses.map((u, i) => ({ id: `fig:9:${i}`, kind: 'precomp', comp: u }) as unknown as Layer) });
  assert.deepEqual(compBuildOrder([comp('m', ['a', 'b']), comp('b', ['c']), comp('a', ['c', 'm']), comp('c', []), comp('z', ['a'])]).map((c) => c.id), ['m', 'c', 'a', 'b', 'z']);
  assert.deepEqual(compBuildOrder([]), []);
  const placed = placeMarkers({ t: 0, comment: 'aeb' }, [{ t: 0, comment: 'x' }, { t: 1, comment: 'y' }, { t: 1, comment: 'z' }, { t: 2.5, comment: 'w' }]);
  assert.deepEqual(placed.list.map((m) => [m.t, m.comment]), [[0, 'aeb'], [1, 'x'], [2, 'y'], [3, 'z'], [2.5, 'w']]);
  assert.equal(placed.moved.length, 3);
  const { doc } = phase1Fixture();
  const thumb = doc.comps[0]?.layers.find((l) => l.id === 'fig:1:52') as Layer;
  assert.equal(cropMask(thumb)?.derivedFrom, 'crop');
  assert.equal(cropMask(doc.comps[0]?.layers.find((l) => l.id === 'fig:1:50') as Layer), null, 'a matte crop needs no mask');
  const fonts = new Map(doc.fonts.map((f) => [f.id, f]));
  const d: TextDocument = { text: 'abcdef\r', font: 'font:helvetica', size: 10, tracking: 0, leading: 12, justification: 0, runs: [{ start: 2, end: 4, size: 10 }] };
  assert.deepEqual(aeRuns(d, fonts), [], 'a run equal to the document style leaves one range');
  d.runs = [{ start: 2, end: 9, size: 11 }];
  assert.deepEqual(aeRuns(d, fonts), [{ start: 0, end: 2, font: 'Helvetica', size: 10, tracking: 0 }, { start: 2, end: 6, font: 'Helvetica', size: 11, tracking: 0 }], 'clipped before the final \\r');
  const nd = nativeTextDoc({ ...d, box: { size: [100, 40], vAlign: 'CENTER', autoFit: 'NONE' }, caps: 'ALL' }, { fonts, version: 26.5, boxMembers: true });
  assert.deepEqual(nd['box'], { size: [100, 40], vAlign: 'CENTER', autoFit: 'NONE' }, 'no pin under CENTER');
  assert.equal(textAnchor({ ...d, box: { size: [100, 40], vAlign: 'CENTER' } }, { target: { baseline: [0, 0] }, predicted: { firstBaselineFromTop: 9, lineCount: 1, aeFirstBaselineFromTop: 8, lineHeightPx: 12, contentHeight: 12, boxSafetyPx: 0 }, hardWrapped: false }, { version: 26.5, boxMembers: true }), null);
  assert.deepEqual(textAnchor({ ...d, justification: 1, box: { size: [100, 40], vAlign: 'TOP' } }, { target: { baseline: [0, 0] }, predicted: { firstBaselineFromTop: 9, lineCount: 1, aeFirstBaselineFromTop: 8, lineHeightPx: 12, contentHeight: 12, boxSafetyPx: 0 }, hardWrapped: false }, { version: 26.5, boxMembers: true }), [50, -11]);
  const ae = { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 30, influence: 33 }], easeOut: [{ speed: -60, influence: 50 }] } as const;
  assert.deepEqual(scaleAeBlock({ ...ae, easeIn: [...ae.easeIn], easeOut: [...ae.easeOut] }, 1 / 30), { ...ae, easeIn: [{ speed: 1, influence: 33 }], easeOut: [{ speed: -2, influence: 50 }] });
  const main = doc.comps[0] as Comp;
  assert.deepEqual(predictedNotes(main, () => true, false), []);
  assert.deepEqual(predictedNotes(main, () => false, true), []);
  assert.equal(predictedNotes(main, () => false, false).length, 3);
  const bd = toBuildDoc(doc, { buildId: BUILD_ID });
  const bmain = bd.comps[0] as Comp;
  assert.deepEqual(predictedNotes(bmain, () => true, true, { build: bd, assets: new Set([cl(11)]) }), [`needs-human: replace the placeholder under thumb with thumb.jpg (${bd.assets[1]?.path} is missing from the handoff folder)`]);
  assert.deepEqual(compMarkersWithNotes({ ...main, markers: [{ t: 0, comment: 'aeb' }, { t: 1, comment: 'one' }] }, ['n1', 'n2']).map((m) => [m.t, m.comment]), [[0, 'aeb'], [1, 'one'], [2, 'n1'], [3, 'n2']]);
  const cal = calibrationCheck(doc, '26.5', 'mac', false);
  assert.deepEqual(cal.skips, []);
  assert.equal(calibrationCheck(doc, '24.6', 'win', false).skips.length, 4, 'three styles and the box text');
  assert.equal(calibrationCheck(doc, '24.6', 'win', true).skips.length, 3, 'assumeDefaults writes the box members but has no style command');
  assert.deepEqual(fontReport(doc).map((i) => [i.level, (i.data as { font: string }).font]), [['warn', 'font:inter'], ['info', 'font:inter-bold']]);
  assert.deepEqual(compReport(doc).map((i) => i.at), ['/comps/3']);
});

test('toBuildDoc is pure and deterministic on the Phase 1 fixture', () => {
  const { doc } = phase1Fixture();
  const before = JSON.stringify(doc);
  const a = toBuildDoc(doc, { buildId: BUILD_ID });
  const b = toBuildDoc(doc, { buildId: BUILD_ID });
  assert.equal(JSON.stringify(doc), before, 'the input is not modified');
  assert.deepEqual(a, b);
});
