// importLottie (lottie-web semantics) and the round trip of test/fixtures/lottie/minimal.json through importLottie and
// project: the projected file must say the same thing as the source and render the same pixels on CanvasKit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lint, validate } from '../ir/index.ts';
import type { AeirProject, Keyframe, Layer, PrecompLayer, ShapeGroup, TextLayer, Vec2 } from '../ir/types.ts';
import { charFor, GLYPH_MARKER_COMP, importLottie, importLottieWithFiles, LottieError, openRenderFont, project } from './index.ts';
import type { LottieAnimation } from './types.ts';
import { ckFrame, helveticaBytes, MINIMAL } from './test-util.ts';

const TEXT = readFileSync(MINIMAL, 'utf8');
const OPTS = { file: 'test/fixtures/lottie/minimal.json', id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S2C', created: '2026-10-28T00:00:00.000Z' };

function layer(doc: AeirProject, comp: number, i: number): Layer {
  const l = doc.comps[comp]?.layers[i];
  assert.ok(l, `layer ${comp}/${i}`);
  return l;
}

test('minimal.json imports to a valid, lint-clean IR with the expected structure', () => {
  const { doc, files } = importLottieWithFiles(TEXT, OPTS);
  assert.deepEqual(validate(doc), []);
  assert.deepEqual(lint(doc).filter((r) => r.level === 'error'), []);
  assert.equal(doc.meta.source.kind, 'lottie');
  assert.equal(doc.comps.length, 2, 'root and the precomp');
  const [root, pre] = doc.comps;
  assert.ok(root && pre);
  assert.deepEqual([root.width, root.height, root.fps, root.durationFrames], [400, 300, 30, 60]);
  assert.deepEqual(root.workArea, [0, 60]);
  assert.deepEqual(root.markers, [{ t: 0, comment: 'intro', duration: 30 }]);
  assert.deepEqual(root.layers.map((l) => [l.id, l.kind, l.name]), [
    ['lt:0:1', 'text', 'Title'], ['lt:0:2', 'footage', 'Image'], ['lt:0:3', 'precomp', 'Precomp Layer'], ['lt:0:4', 'shape', 'Rect'],
  ]);
  assert.deepEqual([pre.width, pre.height], [200, 200], 'precomp size from the precomp layer');
  assert.equal(pre.layers[0]?.id, 'lt:2:1', 'precomp layers: comp index = assets index + 1');

  // Text: the CSS stack's first family, the PostScript name kept, paragraph break as \r, centre justified.
  const text = layer(doc, 0, 0) as TextLayer;
  assert.ok('k' in text.doc);
  assert.equal(text.doc.k.text, 'Hello\rLottie');
  assert.equal(text.doc.k.justification, 2);
  assert.equal(text.doc.k.size, 36);
  assert.deepEqual(doc.fonts, [{ id: 'font:Helvetica-Regular', family: 'Helvetica', style: 'Regular', weight: 400, italic: false, postScriptName: 'Helvetica-Regular' }]);

  // Image: the data URL is decoded, hashed and named by content.
  const img = layer(doc, 0, 1);
  assert.equal(img.kind, 'footage');
  const asset = doc.assets[0];
  assert.ok(asset);
  assert.match(asset.id, /^img_[0-9a-f]{16}$/);
  assert.equal(asset.path, `${asset.id}.png`);
  assert.equal(asset.mime, 'image/png');
  assert.deepEqual([...(files[asset.path] ?? new Uint8Array()).subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);

  // Position keys: handles on the IR keys (key 0 out, key 1 in), spatial tangents split the same way, ae blocks compiled.
  const pc = layer(doc, 0, 2) as PrecompLayer;
  assert.equal(pc.comp, pre.id);
  const pos = pc.transform.position;
  assert.ok('keys' in pos);
  const [k0, k1] = pos.keys as [Keyframe<Vec2>, Keyframe<Vec2>];
  assert.deepEqual([k0.t, k0.v, k1.t, k1.v], [0, [100, 150], 59, [300, 150]]);
  assert.deepEqual(k0.easeOut, { x: 0.333, y: 0 });
  assert.deepEqual(k1.easeIn, { x: 0.667, y: 1 });
  assert.deepEqual(k0.to, [33.333, 0]);
  assert.deepEqual(k1.ti, [-33.333, 0]);
  assert.ok(k0.ae && k1.ae, 'compileAe wrote the AE ease blocks');
  assert.equal(k0.ae.easeOut[0]?.speed, 0, 'an ease-out from rest');
  assert.ok(Math.abs((k0.ae.easeOut[0]?.influence as number) - 33.3) < 1e-9);
  assert.ok(Math.abs((k1.ae.easeIn[0]?.influence as number) - 33.3) < 1e-9);

  // Rotation keys arrive as one-element arrays in Lottie and become scalar IR handles.
  const rect = layer(doc, 0, 3);
  assert.ok('keys' in rect.transform.rotation);
  assert.deepEqual(rect.transform.rotation.keys[0]?.easeOut, { x: 0.333, y: 0 });
  assert.ok(rect.kind === 'shape');
  const g = rect.contents[0] as ShapeGroup;
  assert.deepEqual(g.items.map((it) => it.kind), ['rect', 'stroke', 'fill']);
  assert.deepEqual(doc.report, []);
});

test('importLottie refuses input that is not a Lottie animation', () => {
  assert.throws(() => importLottie('{not json'), (e: unknown) => e instanceof LottieError && e.code === 'LOTTIE_INVALID');
  assert.throws(() => importLottie({ w: 10, h: 10, fr: 30 }), (e: unknown) => e instanceof LottieError && /op/.test(e.message));
  assert.throws(() => importLottie([]), LottieError);
});

const sp = (k: unknown): { a: 0; k: unknown } => ({ a: 0, k });
const T = (p: number[] = [0, 0, 0]): Record<string, unknown> => ({ o: sp(100), r: sp(0), p: sp(p), a: sp([0, 0, 0]), s: sp([100, 100, 100]) });
const base = (ind: number, extra: Record<string, unknown> = {}): Record<string, unknown> => ({ ddd: 0, ind, ty: 4, nm: `L${ind}`, sr: 1, ks: T(), ip: 0, op: 30, st: 0, bm: 0, shapes: [], ...extra });
const anim = (layers: unknown[], extra: Record<string, unknown> = {}): Record<string, unknown> => ({ v: '5.12.2', fr: 30, ip: 0, op: 30, w: 100, h: 100, layers, assets: [], ...extra });

test('mattes: tt with tp, tt from the layer above, a matte below its consumer dropped, an unused td disabled', () => {
  const doc = importLottie(anim([
    base(1, { td: 1 }),
    base(2, { tt: 1 }),           // matte from the layer above (ind 1)
    base(3, { td: 1 }),
    base(4),
    base(5, { tt: 3, tp: 3 }),    // LUMA from ind 3, two above
    base(6, { tt: 1, tp: 7 }),    // matte below: dropped
    base(7, { td: 1 }),           // no consumer: disabled
  ]));
  const [l1, l2, l3, , l5, l6, l7] = doc.comps[0]?.layers ?? [];
  assert.deepEqual(l2?.matte, { source: l1?.id, type: 'ALPHA' });
  assert.deepEqual(l5?.matte, { source: l3?.id, type: 'LUMA' });
  assert.equal(l6?.matte, undefined);
  assert.equal(l1?.role, 'matte');
  assert.equal(l7?.ae.enabled, false);
  assert.ok(doc.report.some((r) => r.code === 'LOTTIE_IMPORT_UNSUPPORTED' && (r.data as { feature: string }).feature === 'matteOrder'));
  assert.ok(doc.report.some((r) => r.code === 'LOTTIE_IMPORT_REPAIRED' && r.at === l7?.id));
  assert.deepEqual(lint(doc).filter((r) => r.level === 'error'), []);
  assert.deepEqual(validate(doc), []);
});

test('gradients: flat stops with alpha pairs; animated stops keep the first key and report', () => {
  const gf = (k: unknown): Record<string, unknown> => ({ ty: 'gf', t: 2, s: sp([0, 0]), e: sp([50, 0]), h: sp(20), a: sp(10), o: sp(100), r: 2, g: { p: 2, k } });
  const doc = importLottie(anim([
    base(1, { shapes: [{ ty: 'gr', it: [{ ty: 'rc', p: sp([0, 0]), s: sp([10, 10]), r: sp(0) }, gf(sp([0, 1, 0, 0, 1, 0, 0, 1, 0, 1, 1, 0.25])), { ty: 'tr', p: sp([0, 0]), a: sp([0, 0]), s: sp([100, 100]), r: sp(0), o: sp(100) }] }] }),
    base(2, { shapes: [gf({ a: 1, k: [{ t: 0, s: [0, 0, 0, 0, 1, 1, 1, 1], o: { x: 0.5, y: 0.5 }, i: { x: 0.5, y: 0.5 } }, { t: 10, s: [0, 1, 0, 0, 1, 0, 0, 1] }] })] }),
  ]));
  const l1 = doc.comps[0]?.layers[0];
  assert.ok(l1?.kind === 'shape');
  const fillItem = (l1.contents[0] as ShapeGroup).items[1];
  assert.ok(fillItem?.kind === 'gradientFill');
  assert.equal(fillItem.type, 'radial');
  assert.equal(fillItem.fillRule, 2);
  assert.deepEqual(fillItem.stops.color, [{ pos: 0, mid: 0.5, rgb: [1, 0, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }]);
  assert.deepEqual(fillItem.stops.alpha, [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 0.25 }]);
  assert.deepEqual(fillItem.highlightLength, { k: 20 });
  assert.ok(doc.report.some((r) => r.code === 'GRADIENT_ANIM_REJECTED'));
  assert.deepEqual(validate(doc), []);
});

test('box text: the IR box is centred on the origin and the anchor is pinned on the first-baseline pivot (10.13)', () => {
  const doc = importLottie(anim([{
    ddd: 0, ind: 1, ty: 5, nm: 'Box', sr: 1, ip: 0, op: 30, st: 0, bm: 0, ks: T([10, 20, 0]),
    t: { d: { k: [{ s: { s: 20, f: 'F', t: 'Box text', j: 2, tr: 0, lh: 24, ls: 0, fc: [0, 0, 0], sz: [80, 50], ps: [5, 7] }, t: 0 }] }, p: {}, m: { g: 1, a: sp([0, 0]) }, a: [] },
  }], { fonts: { list: [{ fName: 'F', fFamily: 'Fam', fStyle: 'Bold', ascent: 75 }] } }));
  const l = doc.comps[0]?.layers[0] as TextLayer;
  // lottie-web: first baseline at ps[1] + 75 * 20 / 100 = 22 in layer space; box centre (45, 32). IR text space is the
  // Lottie space minus the box centre, so the pivot (centre justification) is [0, -25 + 15] and the position moves by
  // pivot + centre - anchor = (45, 22) to keep the text in place.
  assert.deepEqual(l.transform.anchor, { k: [0, -10] });
  assert.deepEqual(l.transform.position, { k: [55, 42] });
  assert.ok('k' in l.doc);
  assert.deepEqual(l.doc.k.box, { size: [80, 50], vAlign: 'TOP', firstBaselineFromTop: 15 });
  assert.equal(doc.fonts[0]?.weight, 700, 'weight from the style name');
  assert.deepEqual(validate(doc), []);
  const { lottie } = project(doc, { glyphs: false });
  const s = (lottie.layers[0]?.t?.d.k[0]?.s ?? {}) as { sz?: number[]; ps?: number[] };
  assert.deepEqual(s.sz, [80, 50]);
  assert.deepEqual(s.ps, [-40, -25], 'the box top-left at [-w/2, -h/2], baseline at -25 + 15 = the anchor y');
});

test('text geometry survives import and projection: rotated, scaled box and point text draw the same pixels', { skip: helveticaBytes() ? false : 'system Helvetica not installed' }, async () => {
  const bytes = helveticaBytes() as Uint8Array;
  const ref = { id: 'font:Helvetica', family: 'Helvetica', style: 'Regular', weight: 400, italic: false, postScriptName: 'Helvetica' };
  const face = openRenderFont({ id: ref.id, family: 'Helvetica', style: 'Regular', bytes }, ref);
  const text = ['Box text that wraps', 'Point'];
  const chars = [...new Set(text.join(''))].map((c) => charFor(face, c, { fFamily: 'Helvetica', fStyle: 'Regular' })).filter((c) => c !== null);
  const marker = { ch: '\u0000', size: 100, style: '__aeb', fFamily: '__aeb', w: 0, t: 1, data: { ip: 0, op: 1, st: 0, sr: 1, refId: GLYPH_MARKER_COMP, ks: {} } };
  const ks = (p: number[], a: number[], r: number, s: number[]): Record<string, unknown> => ({ o: sp(100), r: sp(r), p: sp([...p, 0]), a: sp([...a, 0]), s: sp([...s, 100]) });
  const tl = (ind: number, k: Record<string, unknown>, doc: Record<string, unknown>): Record<string, unknown> => ({
    ddd: 0, ind, ty: 5, nm: `T${ind}`, sr: 1, ip: 0, op: 30, st: 0, bm: 0, ks: k,
    t: { d: { k: [{ s: { s: 24, f: 'Helvetica', t: '', j: 0, tr: 0, lh: 28, ls: 0, fc: [0, 0, 0], ...doc }, t: 0 }] }, p: {}, m: { g: 1, a: sp([0, 0]) }, a: [] },
  });
  const src = {
    v: '5.12.2', fr: 30, ip: 0, op: 30, w: 400, h: 300,
    assets: [{ id: GLYPH_MARKER_COMP, layers: [] }],
    fonts: { list: [{ fName: 'Helvetica', fFamily: 'Helvetica', fStyle: 'Regular', fWeight: '400', ascent: 77.002, origin: 0 }] },
    chars: [...chars, marker],
    layers: [
      tl(1, ks([150, 120], [30, 10], 15, [120, 90]), { t: text[0], j: 2, sz: [140, 80], ps: [5, 7] }),
      tl(2, ks([300, 250], [20, -5], -10, [100, 100]), { t: text[1], j: 1 }),
    ],
  };
  const doc = importLottie(src);
  const [box, point] = doc.comps[0]?.layers ?? [];
  assert.deepEqual(point?.transform.anchor, { k: [0, 0] }, 'point text pivots on its origin');
  assert.ok(box && 'k' in box.transform.anchor);
  const { lottie, report } = project(doc, { fonts: [{ id: ref.id, family: 'Helvetica', style: 'Regular', bytes }] });
  assert.deepEqual(report, []);
  const a = await ckFrame(src, {}, 0);
  const b = await ckFrame(lottie, {}, 0);
  assert.ok(a.ink().n > 500, 'the source draws its text');
  let diff = 0;
  for (let y = 0; y < a.height; y++) for (let x = 0; x < a.width; x++) if (a.px(x, y).some((v, i) => Math.abs(v - (b.px(x, y)[i] as number)) > 24)) diff++;
  assert.ok(diff <= 6, `${diff} pixels differ`);
});

test('effects, styles, masks, hidden items, unknown items and layer types', () => {
  const ef = (ty: number, values: unknown[], mn?: string): Record<string, unknown> => ({ ty, nm: `e${ty}`, ...(mn ? { mn } : {}), en: 1, ef: values.map((v, i) => ({ ty: 0, nm: `p${i}`, mn: `${mn ?? 'x'}-000${i + 1}`, ix: i + 1, v: sp(v) })) });
  const doc = importLottie(anim([
    base(1, {
      ef: [ef(25, [[1, 0, 0, 1], 127.5, 90, 4, 8, 1]), ef(29, [12, 2, 1]), ef(99, [3], 'ADBE Glo2'), ef(98, [1])],
      sy: [{ ty: 1, c: sp([0, 0, 0, 1]), o: sp(50), a: sp(120), s: sp(4), d: sp(3), ch: sp(10) }, { ty: 7 }],
      masksProperties: [{ mode: 's', inv: true, pt: sp({ c: true, v: [[0, 0], [10, 0], [10, 10]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] }), o: sp(80), x: sp(2), nm: 'M' }],
      shapes: [{ ty: 'el', hd: true, p: sp([0, 0]), s: sp([5, 5]) }, { ty: 'zz', nm: 'Zig' }],
    }),
    { ...base(2), ty: 13 },
    { ...base(3), ty: 1, sc: '#ff8000', sw: 40, sh: 30 },
  ]));
  const [l1, l2, l3] = doc.comps[0]?.layers ?? [];
  assert.ok(l1);
  assert.deepEqual(l1.effects.map((e) => e.kind), ['dropShadow', 'gaussianBlur', 'raw']);
  const ds = l1.effects[0];
  assert.ok(ds?.kind === 'dropShadow');
  assert.deepEqual(ds.opacity, { k: 0.5 });
  assert.equal(ds.shadowOnly, true);
  const gb = l1.effects[1];
  assert.ok(gb?.kind === 'gaussianBlur');
  assert.deepEqual([gb.dimensions, gb.repeatEdge], [2, true]);
  assert.equal(l1.effects[2]?.kind === 'raw' && l1.effects[2].matchName, 'ADBE Glo2');
  assert.deepEqual(l1.styles, [{ kind: 'dropShadow', color: [0, 0, 0], opacity: 0.5, angle: 120, distance: 3, size: 4, spread: 10 }]);
  assert.deepEqual([l1.masks[0]?.mode, l1.masks[0]?.inverted, l1.masks[0]?.opacity, l1.masks[0]?.expansion], ['SUBTRACT', true, { k: 80 }, { k: 2 }]);
  assert.ok(l1.kind === 'shape');
  assert.deepEqual(l1.contents.map((c) => [c.kind, c.enabled]), [['ellipse', false]]);
  assert.equal(l2?.kind, 'null', 'a camera becomes a null');
  assert.equal(l3?.kind, 'solid');
  const solid = doc.footage.find((f) => l3?.kind === 'solid' && f.id === l3.footage);
  assert.deepEqual(solid?.source, { kind: 'solid', color: [1, 128 / 255, 0], width: 40, height: 30 });
  const features = doc.report.filter((r) => r.code === 'LOTTIE_IMPORT_UNSUPPORTED').map((r) => (r.data as { feature: string }).feature).sort();
  assert.deepEqual(features, ['effect:98', 'layer:camera', 'shape:zz', 'style:7']);
  assert.deepEqual(validate(doc), []);
});

test('expressions are kept and reported; legacy e keys and slots are read', () => {
  const doc = importLottie(anim([base(1, {
    ks: {
      ...T(),
      o: { a: 1, k: [{ t: 0, s: [0], e: [100], o: { x: [0.4], y: [0] }, i: { x: [0.6], y: [1] } }, { t: 10 }], x: 'value' },
      r: { sid: 'spin', a: 0, k: 0 },
    },
  })], { slots: { spin: { p: { a: 0, k: 45 } } } }));
  const l = doc.comps[0]?.layers[0];
  assert.ok(l && 'keys' in l.opacity);
  assert.deepEqual(l.opacity.keys.map((k) => [k.t, k.v]), [[0, 0], [10, 100]]);
  assert.equal(l.opacity.expression, 'value');
  assert.deepEqual(l.transform.rotation, { k: 45 });
  assert.ok(doc.report.some((r) => r.code === 'EXPRESSION_KEPT'));
  assert.deepEqual(validate(doc), []);
});

// ---------------------------------------------------------------------------------------------- round trip, minimal

type J = Record<string, unknown>;
const isObj = (x: unknown): x is J => typeof x === 'object' && x !== null && !Array.isArray(x);

// A canonical form for comparing two Lottie files: numbers to 3 decimals, one-element arrays unwrapped (Bodymovin wraps
// scalars, the projection may not), asset ids replaced by what they point at, naming and bookkeeping keys dropped.
const IGNORE = new Set(['nm', 'mn', 'ln', 'ix', 'cix', 'np', 'hd', 'ddd', 'ao', 'meta', 'hasMask', 'v']);
function canon(x: unknown, assets: Map<string, unknown>): unknown {
  if (typeof x === 'number') return Math.round(x * 1000) / 1000;
  if (Array.isArray(x)) {
    if (x.length === 1 && (typeof x[0] === 'number' || isObj(x[0]))) return canon(x[0], assets);
    return x.map((y) => canon(y, assets));
  }
  if (!isObj(x)) return x;
  const out: J = {};
  for (const k of Object.keys(x).sort()) {
    if (IGNORE.has(k)) continue;
    if (k === 'hd' && x[k] === false) continue;
    if (k === 'refId' && typeof x[k] === 'string') {
      out['ref'] = canon(assets.get(x[k] as string), assets);
      continue;
    }
    out[k] = canon(x[k], assets);
  }
  return out;
}
function comparable(l: LottieAnimation): unknown {
  const assets = new Map<string, unknown>();
  for (const a of l.assets) {
    if ('layers' in a) assets.set(a.id, { layers: a.layers });
    else assets.set(a.id, { w: a.w, h: a.h });
  }
  return { fr: l.fr, ip: l.ip, op: l.op, w: l.w, h: l.h, layers: canon(l.layers, assets), markers: canon(l.markers ?? [], assets) };
}

test('round trip: minimal.json through importLottie then project says the same thing', () => {
  const src = JSON.parse(TEXT) as LottieAnimation;
  const { lottie, report } = project(importLottie(TEXT, OPTS), { glyphs: false });
  assert.deepEqual(report, []);
  assert.deepEqual(comparable(lottie), comparable(src));
  // Fonts keep the name the text documents use.
  assert.equal(lottie.fonts?.list[0]?.fName, 'Helvetica-Regular');
  assert.equal(lottie.layers[0]?.t?.d.k[0]?.s.f, 'Helvetica-Regular');
});

test('round trip is a fixed point: projecting the re-imported projection changes nothing', () => {
  const once = project(importLottie(TEXT, OPTS), { glyphs: false }).lottie;
  const twice = project(importLottie(JSON.stringify(once), OPTS), { glyphs: false }).lottie;
  assert.deepEqual(comparable(twice), comparable(once));
});

test('round trip renders the same pixels on CanvasKit at frames 0, 30 and 59', async () => {
  const src = JSON.parse(TEXT) as LottieAnimation;
  const { doc, files } = importLottieWithFiles(TEXT, OPTS);
  const res = project(doc, { glyphs: false });
  // The projection names images; the renderer fills the asset map from the files the importer decoded.
  const assets: Record<string, Uint8Array> = {};
  for (const [p, assetPath] of Object.entries(res.files)) assets[p] = files[assetPath] as Uint8Array;
  assert.equal(Object.keys(assets).length, 1);
  for (const frame of [0, 30, 59]) {
    const a = await ckFrame(src, {}, frame);
    const b = await ckFrame(res.lottie, assets, frame);
    let diff = 0;
    for (let y = 0; y < a.height; y++) {
      for (let x = 0; x < a.width; x++) {
        const p = a.px(x, y), q = b.px(x, y);
        if (p.some((v, i) => Math.abs(v - (q[i] as number)) > 2)) diff++;
      }
    }
    assert.equal(diff, 0, `frame ${frame}: ${diff} pixels differ`);
    assert.ok(a.ink().n > 1000, `frame ${frame} draws something`);
  }
});

test('an overshooting curved position path is reported when AE needs separated dimensions; a colourless solid is a null', () => {
  const curved = { a: 1, k: [{ t: 0, s: [0, 0, 0], o: { x: 0.3, y: -0.2 }, i: { x: 0.7, y: 1.2 }, to: [20, -40, 0], ti: [-20, 40, 0] }, { t: 20, s: [100, 0, 0] }] };
  const straight = { a: 1, k: [{ t: 0, s: [0, 0, 0], o: { x: 0.3, y: -0.2 }, i: { x: 0.7, y: 1.2 }, to: [0, 0, 0], ti: [0, 0, 0] }, { t: 20, s: [100, 0, 0] }] };
  const doc = importLottie(anim([
    base(1, { ks: { ...T(), p: curved } }),
    base(2, { ks: { ...T(), p: straight } }),
    { ...base(3), ty: 1, sc: '', sw: 10, sh: 10 },
  ]));
  const [a, b, c] = doc.comps[0]?.layers ?? [];
  assert.ok(a && 'separated' in a.transform.position, 'compileAe separated the overshooting track');
  assert.ok(b && 'separated' in b.transform.position);
  const curvedItems = doc.report.filter((r) => (r.data as { feature?: string } | undefined)?.feature === 'spatialCurve');
  assert.deepEqual(curvedItems.map((r) => r.at), [a.id], 'only the curved path is reported; a straight one moves the same either way');
  assert.equal(c?.kind, 'null');
  assert.ok(doc.report.some((r) => r.code === 'LOTTIE_IMPORT_REPAIRED' && r.at?.endsWith('/sc')));
  assert.deepEqual(validate(doc), []);
});
