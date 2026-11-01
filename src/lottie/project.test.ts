// project(): the Phase 0 IR renders on CanvasKit (text from chars[] glyphs where Helvetica exists), and every IR feature
// is either mapped or reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AeirProject, Animated, Layer, LayerBase, ShapeLayer, TextLayer, Vec2 } from '../ir/types.ts';
import { fidelity, project, GLYPH_MARKER_COMP } from './index.ts';
import type { LottieKeyframe, LottieLayer, LottieProp } from './types.ts';
import { ckFrame, helveticaBytes, PHASE0 } from './test-util.ts';

const HELV = helveticaBytes();
const phase0 = (): AeirProject => JSON.parse(readFileSync(PHASE0, 'utf8')) as AeirProject;
const helvetica = (doc: AeirProject) => [{ id: doc.fonts[0]?.id as string, family: 'Helvetica', style: 'Regular', bytes: HELV as Uint8Array }];

test('phase0: CanvasKit loads the projection and frame 59 draws the card and the background', async () => {
  const doc = phase0();
  const { lottie, report } = project(doc);
  assert.equal(lottie.v, '5.12.2');
  assert.deepEqual([lottie.w, lottie.h, lottie.fr, lottie.ip, lottie.op], [400, 300, 30, 0, 60]);
  assert.deepEqual(lottie.layers.map((l) => [l.ind, l.ty, l.nm]), [[1, 5, 'Hello bridge'], [2, 4, 'Card'], [3, 4, '■ BG']]);
  // Without font bytes there are no outlines, and the report says so instead of drawing nothing silently.
  assert.deepEqual(report.map((r) => r.code), ['GLYPHS_MISSING']);
  const f0 = await ckFrame(lottie, {}, 0);
  assert.ok(f0.ink().n > 0, 'frame 0 is not empty');
  assert.deepEqual(f0.px(5, 5), [240, 240, 240, 255], 'the BG layer (0.941 grey)');
  assert.deepEqual(f0.px(200, 150), [240, 240, 240, 255], 'the card is transparent at frame 0 (opacity key 0)');
  const f59 = await ckFrame(lottie, {}, 59);
  assert.deepEqual(f59.px(200, 150), [255, 0, 0, 255], 'card fill');
  const stroke = f59.px(100, 150);
  assert.ok((stroke[2] as number) > 200 && (stroke[0] as number) < 60, `the 2 px blue stroke on the card's left edge, got ${stroke}`);
  // AE evidence (phase0-integration-notes): card fill x 100..300, y 90..210 at frame 59.
  assert.deepEqual(f59.px(150, 92), [255, 0, 0, 255]);
  assert.deepEqual(f59.px(150, 213), [240, 240, 240, 255]);
});

test('phase0 with Helvetica: chars[] draws the text where After Effects drew it', { skip: HELV ? false : 'system Helvetica not installed' }, async () => {
  const doc = phase0();
  const { lottie, report, fontAssets } = project(doc, { fonts: helvetica(doc) });
  assert.deepEqual(report, []);
  assert.deepEqual(fontAssets, { Helvetica: 'font:helvetica' });
  assert.deepEqual(lottie.fonts?.list, [{ fName: 'Helvetica', fFamily: 'Helvetica', fStyle: 'Regular', fWeight: '400', ascent: 77.002, origin: 0 }]);
  const chars = lottie.chars ?? [];
  assert.deepEqual(chars.filter((c) => c.fFamily === 'Helvetica').map((c) => c.ch).sort(), [' ', 'H', 'b', 'd', 'e', 'g', 'i', 'l', 'o', 'r']);
  assert.ok(chars.some((c) => (c as { t?: number }).t === 1), 'the composition glyph that makes Skottie use chars[]');
  assert.ok(lottie.assets.some((a) => a.id === GLYPH_MARKER_COMP));
  const f = await ckFrame(lottie, {}, 59);
  // White text ink: After Effects 26.5 drew x 123..309, y 135..167 (phase0-integration-notes); the preview has no kerning.
  let minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < f.height; y++) {
    for (let x = 0; x < f.width; x++) {
      const p = f.px(x, y);
      if ((p[0] as number) > 250 && (p[1] as number) > 250 && (p[2] as number) > 250) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
      }
    }
  }
  assert.ok(Math.abs(minX - 123) <= 2 && Math.abs(maxX - 309) <= 3, `text x ${minX}..${maxX}, AE 123..309`);
  assert.ok(Math.abs(minY - 135) <= 2 && Math.abs(maxY - 167) <= 2, `text y ${minY}..${maxY}, AE 135..167`);
});

// --------------------------------------------------------------------------------------------- synthetic documents

function base(id: string, name: string): LayerBase {
  return {
    id, name, role: 'content', inPoint: 0, outPoint: 60, startTime: 0,
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true }, blend: 'NORMAL',
    transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [0, 0] } }, opacity: { k: 100 },
    masks: [], effects: [], styles: [], markers: [],
  };
}
function rectLayer(id: string, name: string, x: number, y: number, w: number, h: number, color: [number, number, number], groupOpacity = 100): ShapeLayer {
  return {
    ...base(id, name), kind: 'shape',
    contents: [{
      kind: 'group', id: `${id}#g`, name: 'g', enabled: true,
      transform: { anchor: { k: [0, 0] }, position: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, skew: { k: 0 }, skewAxis: { k: 0 }, opacity: { k: groupOpacity } },
      items: [
        { kind: 'rect', id: `${id}#r`, name: 'r', enabled: true, size: { k: [w, h] }, position: { k: [x + w / 2, y + h / 2] }, roundness: { k: 0 }, direction: 1 },
        { kind: 'fill', id: `${id}#f`, name: 'f', enabled: true, color: { k: color }, opacity: { k: 100 }, fillRule: 1 },
      ],
    }],
  };
}
function docWith(layers: Layer[], extra: Partial<AeirProject> = {}): AeirProject {
  const d = phase0();
  (d.comps[0] as { layers: Layer[] }).layers = layers;
  d.comps[0]!.width = 200;
  d.comps[0]!.height = 200;
  return { ...d, ...extra };
}

test('shared matte: the source is hidden and a td copy sits directly above each non-adjacent consumer', async () => {
  const matte = { ...rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SM1', 'matte', 0, 0, 100, 200, [1, 1, 1]), role: 'matte' as const };
  const a = { ...rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SA1', 'a', 0, 0, 200, 100, [1, 0, 0]), matte: { source: matte.id, type: 'ALPHA' as const } };
  const between = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SB1', 'between', 150, 150, 50, 50, [0, 1, 0]);
  const c = { ...rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SC1', 'c', 0, 100, 200, 100, [0, 0, 1]), matte: { source: matte.id, type: 'ALPHA' as const } };
  const { lottie, report } = project(docWith([matte, a, between, c]));
  assert.deepEqual(report, []);
  const names = lottie.layers.map((l) => [l.nm, l.ind, l.td ?? 0, l.tt ?? 0, l.tp ?? 0]);
  assert.deepEqual(names, [
    ['matte', 1, 1, 0, 0],            // serves the consumer directly below
    ['a', 2, 0, 1, 1],
    ['between', 3, 0, 0, 0],
    ['matte (matte copy)', 5, 1, 0, 0],
    ['c', 4, 0, 1, 5],
  ]);
  const f = await ckFrame(lottie, {}, 0);
  assert.deepEqual(f.px(50, 50), [255, 0, 0, 255]);
  assert.deepEqual(f.px(150, 50)[3], 0, 'a is matted');
  assert.deepEqual(f.px(50, 150), [0, 0, 255, 255]);
  assert.deepEqual(f.px(120, 120)[3], 0, 'c is matted by the copy');
  assert.deepEqual(f.px(175, 175), [0, 255, 0, 255], 'the layer in between is not');
});

test('a matte source not directly above its first consumer is hidden; the copy does the matting', () => {
  const matte = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SM2', 'matte', 0, 0, 100, 200, [1, 1, 1]);
  const other = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SB2', 'other', 0, 0, 10, 10, [0, 1, 0]);
  const a = { ...rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SA2', 'a', 0, 0, 200, 100, [1, 0, 0]), matte: { source: matte.id, type: 'LUMA_INVERTED' as const } };
  const { lottie } = project(docWith([matte, other, a]));
  assert.deepEqual(lottie.layers.map((l) => [l.nm, l.hd ?? false, l.td ?? 0, l.tt ?? 0, l.tp ?? 0]), [
    ['matte', true, 0, 0, 0], ['other', false, 0, 0, 0], ['matte (matte copy)', false, 1, 0, 0], ['a', false, 0, 4, 4],
  ]);
});

function keyed<T>(keys: { t: number; v: T; easeOut?: { x: number | number[]; y: number | number[] }; easeIn?: { x: number | number[]; y: number | number[] }; hold?: boolean; to?: Vec2; ti?: Vec2 }[]): Animated<T> {
  return { keys };
}

test('keyframes: handles split across keys, 6 decimals, holds, spatial tangents with AE\'s third element, ae-only keys', () => {
  const l = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SK1', 'k', 0, 0, 10, 10, [1, 0, 0]);
  l.transform.position = keyed<Vec2>([
    { t: 0, v: [0, 0], easeOut: { x: 0.123456, y: 0.98765 }, to: [10, 0] },
    { t: 10.123456, v: [100, 0], easeIn: { x: 0.5, y: 0.5 }, ti: [-10, 5], hold: true },
    { t: 20, v: [100, 100] },
  ]);
  l.transform.scale = keyed<Vec2>([{ t: 0, v: [100, 100], easeOut: { x: [0.2, 0.2], y: [0, 0] } }, { t: 5, v: [50, 50] }]);
  // An opacity track with only exact AE data (a roundtrip read-back): handles come from shared.aeToHandles.
  l.opacity = { keys: [
    { t: 0, v: 0, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 33.33 }], easeOut: [{ speed: 0, influence: 75 }] } },
    { t: 30, v: 100, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 50 }], easeOut: [{ speed: 0, influence: 33.33 }] } },
  ] };
  const { lottie } = project(docWith([l]));
  const ks = (lottie.layers[0] as LottieLayer).ks;
  const p = (ks.p as LottieProp).k as LottieKeyframe[];
  assert.deepEqual(p[0], { t: 0, s: [0, 0, 0], o: { x: 0.123456, y: 0.98765 }, i: { x: 0.5, y: 0.5 }, to: [10, 0, 0], ti: [-10, 5, 0] });
  assert.deepEqual(p[1], { t: 10.123456, s: [100, 0, 0], h: 1 });
  assert.deepEqual(p[2], { t: 20, s: [100, 100, 0] });
  const s = (ks.s as LottieProp).k as LottieKeyframe[];
  assert.deepEqual(s[0], { t: 0, s: [100, 100, 100], o: { x: 0.2, y: 0 }, i: { x: 0.833333, y: 0.833333 } }, 'a missing in handle is the diagonal default, and o and i are both scalars (lottie-web reads NaN from a mixed pair)');
  const o = (ks.o as LottieProp).k as LottieKeyframe[];
  assert.deepEqual(o[0], { t: 0, s: [0], o: { x: 0.75, y: 0 }, i: { x: 0.5, y: 1 } });
});

test('group opacity of a one-layer node lands on the group transform, as AE composites it (decisions row Group opacity)', async () => {
  // p05 case A in IR form: a 50% group holding red over blue, over a white layer.
  const l = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SG1', 'node', 0, 0, 1, 1, [1, 0, 0], 50);
  const g = l.contents[0];
  assert.ok(g && g.kind === 'group');
  const red = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SG2', 'red', 10, 50, 120, 100, [1, 0, 0]).contents[0];
  const blue = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SG3', 'blue', 70, 50, 120, 100, [0, 0, 1]).contents[0];
  assert.ok(red && blue);
  g.items = [red, blue];
  const white = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SG4', 'white', 0, 0, 200, 200, [1, 1, 1]);
  const { lottie } = project(docWith([l, white]));
  const tr = (lottie.layers[0]?.shapes?.[0] as unknown as { it: { ty: string; o?: LottieProp }[] }).it.at(-1);
  assert.deepEqual([tr?.ty, tr?.o], ['tr', { a: 0, k: 50 }]);
  const f = await ckFrame(lottie, {}, 0);
  assert.deepEqual(f.px(100, 100), [255, 127, 127, 255], 'atomic, the After Effects p05 value');
});

test('losses: every IR feature Lottie cannot carry is reported, and nothing silently', () => {
  const doc = phase0();
  const root = doc.comps[0];
  assert.ok(root);
  const card = root.layers[1] as ShapeLayer;
  const text = root.layers[0] as TextLayer;
  card.styles = [{ kind: 'raw', group: 'ADBE Satin', params: [] }, { kind: 'dropShadow', color: [0, 0, 0], opacity: 0.5, angle: 120, distance: 4, size: 6, spread: 0 }];
  card.effects = [{ kind: 'raw', matchName: 'ADBE Glo2', params: [] }, { kind: 'setMatte', source: text.id, channel: 4, invert: false }];
  card.extra = [{ mn: 'ADBE Layer Overrides', children: [] }];
  card.blend = 'LINEAR_BURN';
  card.ae.motionBlur = true;
  card.masks = [{ id: 'm', name: 'M', mode: 'ADD', inverted: false, path: { k: { closed: true, v: [[0, 0], [10, 0], [10, 10]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] } }, opacity: { k: 100 }, feather: { k: [4, 4] }, expansion: { k: 0 } }];
  card.transform.rotation = { k: 0, expression: 'time * 10' };
  const group = card.contents[0];
  assert.ok(group && group.kind === 'group');
  group.items.push({ kind: 'gradientFill', id: 'gf', name: 'Grad', enabled: true, type: 'linear', start: { k: [0, 0] }, end: { k: [10, 0] }, opacity: { k: 100 }, fillRule: 1,
    stops: { color: [{ pos: 0, mid: 0.25, rgb: [1, 0, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }] } });
  const textDoc = 'k' in text.doc ? text.doc.k : undefined;
  assert.ok(textDoc);
  textDoc.runs = [{ start: 0, end: 5, size: 40 }];
  textDoc.spaceAfter = 4;
  text.opacity = { keys: [{ t: 0, v: 0, easeOut: { x: 0.5, y: 0 } }, { t: 10, v: 100 }], baked: { kind: 'spring', from: 0, to: 10, everyFrame: 1, smooth: false } };
  doc.footage.push({ id: 'ph', name: 'placeholder', source: { kind: 'placeholder', width: 10, height: 10 } });
  root.layers.push({ ...base('cl:01JBG7QZ7V3M2X9K4N5P6R8SAD', 'adjust'), kind: 'adjustment', footage: 'ph' });
  root.layers.push({ ...base('cl:01JBG7QZ7V3M2X9K4N5P6R8SFT', 'ph'), kind: 'footage', footage: 'ph' });
  doc.comps.push({ id: 'pre', name: 'pre', width: 10, height: 10, fps: 24, durationFrames: 10, bgColor: [0, 0, 0], hideShyLayers: false, layers: [], markers: [] });
  root.layers.push({ ...base('cl:01JBG7QZ7V3M2X9K4N5P6R8SPC', 'pc'), kind: 'precomp', comp: 'pre', timeRemap: { keys: [{ t: 0, v: 0 }, { t: 10, v: 30 }] }, ae: { label: 15, shy: false, guide: false, locked: false, enabled: true, collapse: true } });
  doc.plan.push({ id: 'd1', target: 'cl:01JBG7QZ7V3M2X9K4N5P6R8SPC', reason: 'CT_FORCED_OFF', kind: 'ctOff', params: { reason: 'opacity' } });

  const { lottie, report } = project(doc);
  const got = report.map((r) => `${r.code}:${(r.data as { feature?: string } | undefined)?.feature ?? ''}`).sort();
  assert.deepEqual(got, [
    'BACKEND_CANNOT_SHOW:adjustment-layer',
    'BACKEND_CANNOT_SHOW:text-runs',
    'BAKED_TRACK:',
    'CT_FORCED_OFF:',
    'EXPRESSION_DROPPED:',
    'GLYPHS_MISSING:',
    'IR_LOTTIE_UNSUPPORTED:blend',
    'IR_LOTTIE_UNSUPPORTED:collapse',
    'IR_LOTTIE_UNSUPPORTED:compFps',
    'IR_LOTTIE_UNSUPPORTED:effect',
    'IR_LOTTIE_UNSUPPORTED:effect',
    'IR_LOTTIE_UNSUPPORTED:extra',
    'IR_LOTTIE_UNSUPPORTED:footage',
    'IR_LOTTIE_UNSUPPORTED:gradientMidpoint',
    'IR_LOTTIE_UNSUPPORTED:maskFeather',
    'IR_LOTTIE_UNSUPPORTED:motionBlur',
    'IR_LOTTIE_UNSUPPORTED:paragraphSpacing',
    'IR_LOTTIE_UNSUPPORTED:style',
    'TEXT_RUNS_PREVIEW:',
  ]);
  // Mapped, not lost: the drop shadow style, the precomp's time remap in seconds, the midpoint as an extra stop.
  const cardOut = lottie.layers[1] as LottieLayer;
  assert.deepEqual((cardOut.sy ?? []).map((s) => s['ty']), [1]);
  const pc = lottie.layers.find((l) => l.nm === 'pc') as LottieLayer;
  assert.deepEqual(((pc.tm as LottieProp).k as LottieKeyframe[]).map((k) => k.s), [[0], [1]]);
  const grad = (cardOut.shapes?.[0]?.['it'] as { ty: string; g?: { p: number; k: LottieProp } }[]).find((s) => s.ty === 'gf');
  assert.deepEqual(grad?.g, { p: 3, k: { a: 0, k: [0, 1, 0, 0, 0.25, 0.5, 0, 0.5, 1, 0, 0, 1] } });
  // With expressions on, the expression is carried as x and nothing is dropped.
  const withX = project(doc, { expressions: true });
  assert.equal((withX.lottie.layers[1]?.ks.r as LottieProp).x, 'time * 10');
  assert.ok(!withX.report.some((r) => r.code === 'EXPRESSION_DROPPED'));
  // backend: the fidelity scan is appended (the expression cannot run on CanvasKit).
  const ck = project(doc, { expressions: true, backend: 'canvaskit' });
  assert.ok(ck.report.some((r) => r.code === 'BACKEND_CANNOT_SHOW' && (r.data as { feature: string }).feature === 'expressions' && r.at === card.id));
  assert.deepEqual(ck.report.filter((r) => r.code === 'BACKEND_CANNOT_SHOW' && (r.data as { backend?: string }).backend !== 'all'), fidelity(ck.lottie, 'canvaskit'));
});

test('separated position, solid footage, guides and solo', () => {
  const a = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SS1', 'a', 0, 0, 10, 10, [1, 0, 0]);
  a.transform.position = { separated: true, x: { k: 5 }, y: { keys: [{ t: 0, v: 0, easeOut: { x: 0.3, y: 0 } }, { t: 10, v: 50, easeIn: { x: 0.7, y: 1 } }] } };
  const guide = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SS2', 'guide', 0, 0, 10, 10, [0, 1, 0]);
  guide.ae.guide = true;
  const doc = docWith([a, guide]);
  doc.footage.push({ id: 'solid1', name: 'Solid', source: { kind: 'solid', color: [1, 0.5, 0], width: 40, height: 30 } });
  (doc.comps[0]!.layers as Layer[]).push({ ...base('cl:01JBG7QZ7V3M2X9K4N5P6R8SS3', 'solid'), kind: 'solid', footage: 'solid1' });
  const { lottie, report } = project(doc);
  assert.deepEqual(report, []);
  const p = lottie.layers[0]?.ks.p as { s: true; x: LottieProp; y: LottieProp };
  assert.equal(p.s, true);
  assert.deepEqual(p.x, { a: 0, k: 5 });
  assert.deepEqual(((p.y.k as LottieKeyframe[])[0]), { t: 0, s: [0], o: { x: 0.3, y: 0 }, i: { x: 0.7, y: 1 } });
  assert.equal(lottie.layers[1]?.hd, true, 'guide layers do not render');
  assert.deepEqual([lottie.layers[2]?.ty, lottie.layers[2]?.sc, lottie.layers[2]?.sw, lottie.layers[2]?.sh], [1, '#ff8000', 40, 30]);
  a.ae.solo = true;
  const solo = project(doc).lottie;
  assert.deepEqual(solo.layers.map((l) => l.hd ?? false), [false, true, true]);
});

test('Repeat Edge Pixels is projected as the IR says: on, the blur is clamped to the shape (AE 26.5 measured); off, it glows past it', async () => {
  for (const repeatEdge of [true, false]) {
    const glow = rectLayer('cl:01JBG7QZ7V3M2X9K4N5P6R8SG1', 'glow', 80, 90, 40, 20, [1, 0, 0]);
    glow.effects = [{ kind: 'gaussianBlur', name: 'Gaussian Blur 1', blurriness: { k: 20 }, dimensions: 1, repeatEdge }];
    const { lottie } = project(docWith([glow]));
    const ef = lottie.layers[0]?.ef?.[0] as { ef: { nm: string; v: { k: number } }[] };
    assert.equal(ef.ef.find((e) => e.nm === 'Repeat Edge Pixels')?.v.k, repeatEdge ? 1 : 0);
    const f = await ckFrame(lottie, {}, 0);
    const below = f.px(100, 118)[3] as number;
    if (repeatEdge) assert.equal(below, 0, 'clamped: nothing 8 px below the rectangle');
    else assert.ok(below > 0, 'the glow reaches 8 px below the rectangle');
  }
});

// ------------------------------------------------------------------------------------------------ Stencil Alpha (D2)

/** phase0's comp holding [the rounded r = 40 stencil, a full blue plate, a full white ■ BG], optionally text above. */
function stencilDoc(opts: { text?: boolean; keyed?: boolean } = {}): AeirProject {
  const doc = phase0();
  const comp = doc.comps[0]!;
  const [text, , bgLayer] = comp.layers as [Layer, Layer, ShapeLayer];
  const white = JSON.parse(JSON.stringify(bgLayer)) as ShapeLayer;
  ((white.contents[0] as { items: { kind: string; color?: { k: number[] } }[] }).items[1]!).color = { k: [1, 1, 1] };
  const blue = JSON.parse(JSON.stringify(white)) as ShapeLayer;
  blue.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8BLU';
  blue.name = 'Blue';
  blue.role = 'content';
  blue.origin = undefined as never;
  delete (blue as Partial<ShapeLayer>).origin;
  ((blue.contents[0] as { items: { kind: string; color?: { k: number[] } }[] }).items[1]!).color = { k: [0, 0, 1] };
  const r = 40;
  const c = r * 0.5523;
  const path = {
    closed: true as const,
    v: [[r, 0], [400 - r, 0], [400, r], [400, 300 - r], [400 - r, 300], [r, 300], [0, 300 - r], [0, r]] as Vec2[],
    i: [[-c, 0], [0, 0], [0, -c], [0, 0], [c, 0], [0, 0], [0, c], [0, 0]] as Vec2[],
    o: [[0, 0], [c, 0], [0, 0], [0, c], [0, 0], [-c, 0], [0, 0], [0, -c]] as Vec2[],
  };
  const stencil = JSON.parse(JSON.stringify(white)) as ShapeLayer;
  stencil.id = 'cl:01JBG7QZ7V3M2X9K4N5P6R8CRN';
  stencil.name = '▨ Phase0 corners';
  stencil.role = 'matte';
  stencil.blend = 'STENCIL_ALPHA';
  stencil.ae = { label: 3, shy: true, guide: false, locked: true, enabled: true };
  const g = stencil.contents[0] as { items: unknown[] };
  g.items = [{ kind: 'path', id: `${stencil.id}#path`, name: 'Outline', enabled: true, path: opts.keyed ? { keys: [{ t: 0, v: path }, { t: 30, v: path }] } : { k: path }, direction: 1 }, g.items[1]];
  comp.layers = opts.text ? [text, stencil, blue, white] : [stencil, blue, white];
  return doc;
}

test('a Stencil Alpha layer projects as a precomp of the layers below it with an ADD mask of its outline', async () => {
  const doc = stencilDoc({ text: true });
  const { lottie, report } = project(doc);
  assert.deepEqual(lottie.layers.map((l) => [l.ind, l.ty, l.nm]), [[1, 5, 'Hello bridge'], [2, 0, '▨ Phase0 corners']]);
  const holder = lottie.layers[1] as LottieLayer & { refId?: string; w?: number; h?: number; masksProperties?: { mode: string; inv: boolean; o: LottieProp }[] };
  assert.equal(holder.refId, 'fig:1:1#stencil-1');
  assert.deepEqual([holder.w, holder.h, holder.bm, holder.hd], [400, 300, 0, undefined]);
  assert.equal(holder.masksProperties?.length, 1);
  assert.equal(holder.masksProperties?.[0]?.mode, 'a');
  assert.equal(holder.masksProperties?.[0]?.inv, false);
  // below 100 % so Skottie masks the composited precomp once instead of clipping each draw (see maskOpacity)
  assert.equal((holder.masksProperties?.[0]?.o as { k: number }).k, 99.99);
  const asset = lottie.assets.find((a) => a.id === 'fig:1:1#stencil-1') as { layers: LottieLayer[] } | undefined;
  assert.ok(asset, 'the stencil precomp asset');
  assert.deepEqual(asset.layers.map((l) => l.nm), ['Blue', '■ BG']);
  // no blend loss: the stencil is drawn, not dropped
  assert.ok(!report.some((r) => r.code === 'IR_LOTTIE_UNSUPPORTED' && (r.data as { feature?: string } | undefined)?.feature === 'blend'), JSON.stringify(report));
  assert.ok(!report.some((r) => (r.data as { feature?: string } | undefined)?.feature === 'stencil'));
});

test('the stencil precomp is clipped once: corner pixels are blue at partial alpha, never white-tinted (no fringe)', async () => {
  const { lottie } = project(stencilDoc());
  const f = await ckFrame(lottie, {}, 0);
  assert.deepEqual(f.px(1, 1)[3], 0, 'outside the rounded corner is transparent');
  assert.deepEqual(f.px(200, 150), [0, 0, 255, 255], 'inside is the blue plate');
  let edge = 0;
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const p = f.px(x, y);
      if ((p[3] as number) === 0 || (p[3] as number) === 255) continue;
      edge++;
      // a second anti-aliased edge would composite the white ■ BG into the blue: red and green would rise
      assert.ok((p[0] as number) <= 8 && (p[1] as number) <= 8, `corner pixel (${x}, ${y}) is ${p}, white leaks in`);
    }
  }
  assert.ok(edge > 10, `the corner has an anti-aliased edge (${edge} px)`);
});

/** stencilDoc with a null above the stencil, keyed 100 px to the right over 30 frames, and the blue plate parented to it. */
function rigDoc(grand = false): { doc: AeirProject; rig: string } {
  const doc = stencilDoc();
  const comp = doc.comps[0] as AeirProject['comps'][number];
  const [stencil, blue] = comp.layers as [ShapeLayer, ShapeLayer];
  const base = { role: 'content', inPoint: 0, outPoint: 60, startTime: 0, ae: { label: 0, shy: false, guide: false, locked: false, enabled: true }, blend: 'NORMAL', opacity: { k: 100 }, masks: [], effects: [], styles: [], markers: [], kind: 'null' };
  const keyed = { anchor: { k: [0, 0] }, position: { keys: [{ t: 0, v: [0, 0] }, { t: 30, v: [100, 0] }] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  const still = { anchor: { k: [0, 0] }, position: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  const rig = { ...base, id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8RIG', name: 'Rig', transform: keyed } as unknown as Layer;
  const low = { ...base, id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8LOW', name: 'Low', transform: still, parent: rig.id } as unknown as Layer;
  blue.parent = grand ? low.id : rig.id;
  comp.layers = grand ? [rig, low, stencil, ...comp.layers.slice(1)] : [rig, stencil, ...comp.layers.slice(1)];
  return { doc, rig: rig.id };
}

test('a layer below a stencil keeps a parent above it: a rig at the top of the stack still drives the layers the stencil clips', async () => {
  for (const grand of [false, true]) {
    const { doc, rig } = rigDoc(grand);
    const { lottie, report } = project(doc);
    const asset = lottie.assets.find((a) => a.id === `${doc.comps[0]?.id}#stencil-${grand ? 2 : 1}`) as { layers: LottieLayer[] } | undefined;
    assert.ok(asset, 'the stencil precomp');
    const plate = asset.layers.find((l) => l.ty === 4 && l.nm !== '■ BG') as LottieLayer;
    assert.equal(typeof plate.parent, 'number', 'the old code dropped the link, so the plate sat still');
    const copies = asset.layers.filter((l) => l.ty === 3);
    assert.equal(copies.length, grand ? 2 : 1);
    assert.ok(copies.every((l) => l.ln === undefined), 'the copy owns no layer id');
    assert.equal((asset.layers.find((l) => l.ind === plate.parent) as LottieLayer).ty, 3);
    assert.ok(!report.some((r) => (r.data as { feature?: string } | undefined)?.feature === 'stencil'));
    assert.ok(lottie.layers.some((l) => l.ln === rig), 'the rig stays in its place in the stack');
    const start = await ckFrame(lottie, {}, 0);
    const moved = await ckFrame(lottie, {}, 30);
    assert.deepEqual(start.px(60, 150), [0, 0, 255, 255], 'frame 0: the plate covers it');
    assert.deepEqual(moved.px(60, 150), [255, 255, 255, 255], 'frame 30: the plate moved right and the white BG shows');
  }
});

test('a carried parent keeps its stretch, and its copy reports nothing the original did not', () => {
  const plain = rigDoc();
  const { doc, rig } = rigDoc();
  const row = (doc.comps[0] as AeirProject['comps'][number]).layers.find((l) => l.id === rig) as Layer;
  row.stretch = 200;
  const { lottie } = project(doc);
  const asset = lottie.assets.find((a) => a.id === `${doc.comps[0]?.id}#stencil-1`) as { layers: LottieLayer[] };
  const copy = asset.layers.find((l) => l.ty === 3) as LottieLayer;
  assert.equal(copy.sr, 2, 'keys on a stretched parent play at that rate, on the copy too');
  // the row comes from the rig itself, and the copy must not say it twice
  ((plain.doc.comps[0] as AeirProject['comps'][number]).layers.find((l) => l.id === plain.rig) as Layer).transform.rotation = { k: 0, expression: 'time * 10' };
  const rows = project(plain.doc).report.filter((i) => i.code === 'EXPRESSION_DROPPED');
  assert.equal(rows.length, 1, JSON.stringify(rows));
});

test('a stencil the preview cannot turn into a mask is hidden and reported, the layers below stay unclipped', () => {
  const { lottie, report } = project(stencilDoc({ keyed: true }));
  assert.deepEqual(lottie.layers.map((l) => [l.ty, l.nm, l.hd ?? false]), [[4, '▨ Phase0 corners', true], [4, 'Blue', false], [4, '■ BG', false]]);
  const r = report.find((x) => x.code === 'IR_LOTTIE_UNSUPPORTED' && (x.data as { feature?: string } | undefined)?.feature === 'stencil');
  assert.ok(r, JSON.stringify(report));
  assert.equal(r.level, 'loss');
  assert.equal(r.at, '/comps/0/layers/0/blend');
});

test('small caps reach AE and no preview: a BACKEND_CANNOT_SHOW row, in the fidelity table too', () => {
  const doc = phase0();
  const text = doc.comps[0]?.layers.find((l) => l.kind === 'text') as TextLayer;
  (text.doc as { k: { caps?: string } }).k.caps = 'SMALL';
  const { report } = project(doc);
  const row = report.find((r) => r.code === 'BACKEND_CANNOT_SHOW' && (r.data as { feature?: string }).feature === 'small-caps');
  assert.equal(row?.level, 'loss');
  assert.match(row?.message ?? '', /as typed, unkerned/);
  const table = JSON.parse(readFileSync(new URL('../../docs/fidelity.json', import.meta.url), 'utf8')) as { features: { id: string; support: Record<string, { level: string }> }[] };
  assert.deepEqual(Object.values(table.features.find((f) => f.id === 'small-caps')?.support ?? {}).map((s) => s.level), ['no', 'no', 'no']);
  assert.deepEqual(Object.values(table.features.find((f) => f.id === 'ligatures')?.support ?? {}).map((s) => s.level), ['yes', 'yes', 'yes'], 'AE forms none by default either (p35)');
});
