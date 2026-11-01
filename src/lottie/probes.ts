// Backend probes for docs/fidelity.json: one small Lottie animation per feature, rendered on a backend, and a pixel test
// that says whether the backend showed the feature. `src/lottie/probes.test.ts` runs them on CanvasKit and
// `test/backends/probes.test.ts` on skottie-native and the browser, and each fails when a `measured` cell of
// docs/fidelity.json disagrees, so the table cannot drift from the engines. A probe compares a backend with what Lottie
// asks for. For text selectors the wanted answer is what After Effects drew on handoff/textcases-01, which Skottie matches.
import type { Char } from './types.ts';

type Rec = Record<string, unknown>;
export type Pixel = [number, number, number, number];
export interface Frame { width: number; height: number; px(x: number, y: number): Pixel }
/** Renders frame `frame` of a Lottie animation (JSON object) with the given asset map. */
export type RenderFn = (lottie: Rec, assets: Record<string, Uint8Array>, frame: number) => Promise<Frame>;

export interface ProbeResult {
  detect: string;
  level: 'yes' | 'partial' | 'no';
  observed: string;
}

export interface Probe {
  detect: string;
  run(render: RenderFn, ctx: ProbeContext): Promise<ProbeResult>;
}

export interface ProbeContext {
  /** chars[] for the probe font, family 'Probe', style 'Regular' (glyph outlines of 'H' and 'I' at least). */
  chars?: Char[];
  /** One face's bytes and its family name, for the native-font probe. */
  font?: { bytes: Uint8Array; family: string };
}

const W = 200;
const H = 200;
const sp = (k: unknown): Rec => ({ a: 0, k });
const T = (p: number[], extra: Rec = {}): Rec => ({ o: sp(100), r: sp(0), p: sp([...p, 0]), a: sp([0, 0, 0]), s: sp([100, 100, 100]), ...extra });
const TR = (o = 100): Rec => ({ ty: 'tr', p: sp([0, 0]), a: sp([0, 0]), s: sp([100, 100]), r: sp(0), o: sp(o), sk: sp(0), sa: sp(0) });
const fill = (c: number[], o = 100): Rec => ({ ty: 'fl', c: sp([...c, 1]), o: sp(o), r: 1 });
const rc = (x: number, y: number, w: number, h: number, r = 0): Rec => ({ ty: 'rc', d: 1, p: sp([x + w / 2, y + h / 2]), s: sp([w, h]), r: sp(r) });
const group = (items: Rec[], o = 100): Rec => ({ ty: 'gr', it: [...items, TR(o)] });
const rectGroup = (x: number, y: number, w: number, h: number, c: number[], extra: Rec[] = []): Rec => group([rc(x, y, w, h), ...extra, fill(c)]);

let nextInd = 1;
function layer(shapes: Rec[], extra: Rec = {}): Rec {
  return { ddd: 0, ind: nextInd++, ty: 4, nm: `L${nextInd}`, sr: 1, ks: T([0, 0]), ao: 0, ip: 0, op: 10, st: 0, bm: 0, shapes, ...extra };
}
function anim(layers: Rec[], extra: Rec = {}): Rec {
  nextInd = 1;
  return { v: '5.12.2', fr: 30, ip: 0, op: 10, w: W, h: H, ddd: 0, assets: [], layers, ...extra };
}
function reset(): void {
  nextInd = 1;
}

const RED = [1, 0, 0];
const BLUE = [0, 0, 1];
const GREEN = [0, 1, 0];
const WHITE = [1, 1, 1];

function near(p: Pixel, q: number[], tol = 6): boolean {
  return q.every((v, i) => Math.abs((p[i] as number) - v) <= tol);
}
const fmt = (p: Pixel): string => `rgba(${p.join(',')})`;

function textLayer(doc: Rec, animators: Rec[] = [], extra: Rec = {}): Rec {
  return {
    ddd: 0, ind: nextInd++, ty: 5, nm: 'Text', sr: 1, ks: T([20, 120]), ao: 0, ip: 0, op: 10, st: 0, bm: 0,
    t: { d: { k: [{ s: { s: 100, f: 'Probe-Regular', t: 'HI', j: 0, tr: 0, lh: 120, ls: 0, fc: [0, 0, 0], ...doc }, t: 0 }] }, p: {}, m: { g: 1, a: sp([0, 0]) }, a: animators },
    ...extra,
  };
}
const MARKER: Rec = { ch: '\u0000', size: 100, style: '__aeb', fFamily: '__aeb', w: 0, t: 1, data: { ip: 0, op: 1, st: 0, sr: 1, refId: '__aeb_glyph_marker', ks: {} } };
function textAnim(ctx: ProbeContext, layers: Rec[], ascent = 75): Rec {
  return anim(layers, {
    fonts: { list: [{ fName: 'Probe-Regular', fFamily: 'Probe', fStyle: 'Regular', fWeight: '400', ascent, origin: 0 }] },
    chars: [...(ctx.chars ?? []), MARKER],
    assets: [{ id: '__aeb_glyph_marker', layers: [] }],
  });
}
function inkBox(f: Frame): { n: number; minX: number; minY: number; maxX: number; maxY: number } {
  let n = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
  for (let y = 0; y < f.height; y++) {
    for (let x = 0; x < f.width; x++) {
      if ((f.px(x, y)[3] as number) > 128) {
        n++;
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
  }
  return { n, minX, minY, maxX, maxY };
}

/** The columns where ink starts, left to right (a gap of at least one blank column splits two runs). */
function inkStarts(f: Frame): number[] {
  const out: number[] = [];
  let inRun = false;
  for (let x = 0; x < f.width; x++) {
    let ink = false;
    for (let y = 0; y < f.height && !ink; y++) ink = (f.px(x, y)[3] as number) > 128;
    if (ink && !inRun) out.push(x);
    inRun = ink;
  }
  return out;
}
/** The top ink row of each column run. */
function runTops(f: Frame): number[] {
  const out: number[] = [];
  let top = Infinity;
  let inRun = false;
  for (let x = 0; x < f.width; x++) {
    let first = Infinity;
    for (let y = 0; y < f.height && first === Infinity; y++) if ((f.px(x, y)[3] as number) > 128) first = y;
    if (first !== Infinity) {
      top = Math.min(top, first);
      inRun = true;
    } else if (inRun) {
      out.push(top);
      top = Infinity;
      inRun = false;
    }
  }
  if (inRun) out.push(top);
  return out;
}
const selector = (o: Rec = {}): Rec => ({ t: 0, xe: sp(0), ne: sp(0), a: sp(100), b: 1, rn: 0, sh: 1, r: 1, sm: sp(100), s: sp(0), e: sp(100), o: sp(0), ...o });
/** The probe text 'HIHI' at 30 px with one animator; baseline at y 120, x starting at 10. */
function animated(ctx: ProbeContext, a: Rec, sel: Rec = {}, doc: Rec = {}): Rec {
  return textAnim(ctx, [textLayer({ s: 30, t: 'HIHI', lh: 36, ...doc }, [{ nm: 'probe', s: selector(sel), a }], { ks: T([10, 120]) })]);
}
/** The strongest alpha of each glyph, between where the plain text's ink starts: one column short, which is the next glyph's edge. */
function glyphAlphas(f: Frame, starts: number[]): number[] {
  return starts.map((from, i) => {
    let best = 0;
    for (let x = from; x < (starts[i + 1] ?? f.width) - 1; x++) for (let y = 0; y < f.height; y++) best = Math.max(best, f.px(x, y)[3] as number);
    return best;
  });
}
function plain(ctx: ProbeContext, doc: Rec = {}): Rec {
  return textAnim(ctx, [textLayer({ s: 30, t: 'HIHI', lh: 36, ...doc }, [], { ks: T([10, 120]) })]);
}

export const PROBES: Probe[] = [
  {
    // p05 case A: Group (opacity 50) > [Group red, Group blue] over white; atomic compositing gives 255,127,127 in the
    // overlap (After Effects, measured p05), per-group compositing 191,63,127.
    detect: 'shape:group-opacity',
    async run(render) {
      reset();
      const bg = { ddd: 0, ind: 9, ty: 1, nm: 'white', sr: 1, ks: T([0, 0]), ao: 0, ip: 0, op: 10, st: 0, bm: 0, sc: '#ffffff', sw: W, sh: H };
      const shapes = [group([rectGroup(10, 50, 120, 100, RED), rectGroup(70, 50, 120, 100, BLUE)], 50)];
      const f = await render(anim([layer(shapes), bg]), {}, 0);
      const overlap = f.px(100, 100);
      if (near(overlap, [255, 127, 127, 255], 3)) return { detect: this.detect, level: 'yes', observed: `overlap ${fmt(overlap)} (atomic, as AE)` };
      return { detect: this.detect, level: 'partial', observed: `overlap ${fmt(overlap)}; AE shows 255,127,127 (atomic group opacity)` };
    },
  },
  {
    detect: 'shape:mm',
    async run(render) {
      reset();
      // Intersect: only the overlap of the two rectangles stays.
      const shapes = [group([rc(20, 50, 100, 100), rc(80, 50, 100, 100), { ty: 'mm', mm: 4 }, fill(RED)])];
      const f = await render(anim([layer(shapes)]), {}, 0);
      const only = f.px(40, 100), both = f.px(100, 100);
      const ok = (only[3] as number) < 10 && (both[3] as number) > 245;
      // Subtract: the first listed path is the base, the rule AE is taken to follow (likely, P13)
      const g = await render(anim([layer([group([rc(20, 50, 100, 100), rc(80, 50, 100, 100), { ty: 'mm', mm: 3 }, fill(RED)])])]), {}, 0);
      const base = g.px(40, 100), cut = g.px(100, 100), other = g.px(160, 100);
      const firstIsBase = (base[3] as number) > 245 && (cut[3] as number) < 10 && (other[3] as number) < 10;
      return { detect: this.detect, level: ok && firstIsBase ? 'yes' : 'no', observed: `intersect: outside ${fmt(only)}, overlap ${fmt(both)}; subtract: first path ${fmt(base)}, overlap ${fmt(cut)}, second ${fmt(other)}` };
    },
  },
  {
    detect: 'matte:tt',
    async run(render) {
      reset();
      const matte = layer([rectGroup(0, 0, 100, 200, WHITE)], { td: 1 });
      const consumer = layer([rectGroup(0, 0, 200, 200, RED)], { tt: 1 });
      const f = await render(anim([matte, consumer]), {}, 0);
      const inside = f.px(50, 100), outside = f.px(150, 100);
      const ok = near(inside, [255, 0, 0, 255]) && (outside[3] as number) < 10;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `inside ${fmt(inside)}, outside ${fmt(outside)}` };
    },
  },
  {
    // Bodymovin 5.9 writes `hd: false` on every layer; lottie-web never draws a td layer, whatever hd says.
    detect: 'matte:td-hd-false',
    async run(render) {
      reset();
      const matte = layer([rectGroup(0, 0, 100, 200, WHITE)], { td: 1, hd: false });
      const consumer = layer([rectGroup(0, 0, 200, 200, RED)], { tt: 1 });
      const f = await render(anim([matte, consumer]), {}, 0);
      const inside = f.px(50, 100);
      const ok = near(inside, [255, 0, 0, 255]);
      return { detect: this.detect, level: ok ? 'yes' : 'partial', observed: `inside the matte ${fmt(inside)} (red when only matting, white when the matte is also drawn)` };
    },
  },
  {
    detect: 'matte:tp-shared',
    async run(render) {
      reset();
      const matte = layer([rectGroup(0, 0, 100, 200, WHITE)], { td: 1 });
      const between = layer([rectGroup(150, 0, 50, 20, GREEN)]);
      const consumer = layer([rectGroup(0, 0, 200, 200, RED)], { tt: 1, tp: 1 });
      const f = await render(anim([matte, between, consumer]), {}, 0);
      const inside = f.px(50, 100), outside = f.px(150, 100);
      const ok = near(inside, [255, 0, 0, 255]) && (outside[3] as number) < 10;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `inside ${fmt(inside)}, outside ${fmt(outside)}` };
    },
  },
  {
    detect: 'layer:sy',
    async run(render) {
      reset();
      const style = { ty: 1, nm: 'Drop Shadow', c: sp([0, 0, 0, 1]), o: sp(100), a: sp(135), s: sp(0), d: sp(30), ch: sp(0), bm: sp(1), no: sp(0), lc: sp(1) };
      const f = await render(anim([layer([rectGroup(50, 50, 80, 80, RED)], { sy: [style] })]), {}, 0);
      // AE's angle 135 sends the shadow down and right; any ink beyond the rectangle there means the style is drawn.
      const p = f.px(150, 150);
      const ok = (p[3] as number) > 128;
      return { detect: this.detect, level: ok ? 'partial' : 'no', observed: `pixel beyond the shape ${fmt(p)}` };
    },
  },
  {
    detect: 'effect:25',
    async run(render) {
      reset();
      const ef = {
        ty: 25, nm: 'Drop Shadow', mn: 'ADBE Drop Shadow', en: 1, np: 6, ef: [
          { ty: 2, nm: 'Shadow Color', mn: 'ADBE Drop Shadow-0001', ix: 1, v: sp([0, 0, 1, 1]) },
          { ty: 0, nm: 'Opacity', mn: 'ADBE Drop Shadow-0002', ix: 2, v: sp(255) },
          { ty: 1, nm: 'Direction', mn: 'ADBE Drop Shadow-0003', ix: 3, v: sp(135) },
          { ty: 0, nm: 'Distance', mn: 'ADBE Drop Shadow-0004', ix: 4, v: sp(30) },
          { ty: 0, nm: 'Softness', mn: 'ADBE Drop Shadow-0005', ix: 5, v: sp(0) },
          { ty: 7, nm: 'Shadow Only', mn: 'ADBE Drop Shadow-0006', ix: 6, v: sp(0) },
        ],
      };
      const f = await render(anim([layer([rectGroup(50, 50, 80, 80, RED)], { ef: [ef] })]), {}, 0);
      const p = f.px(145, 145); // inside the shadow (offset 21.2 px down and right), outside the shape
      const ok = near(p, [0, 0, 255, 255], 20);
      // drawn where AE draws it; softness follows the engine's own law, softer than AE's (the Calibration frame, section 8)
      return { detect: this.detect, level: ok ? 'partial' : 'no', observed: `shadow pixel ${fmt(p)}` };
    },
  },
  {
    detect: 'effect:29',
    async run(render) {
      reset();
      const ef = {
        ty: 29, nm: 'Gaussian Blur', mn: 'ADBE Gaussian Blur 2', en: 1, np: 3, ef: [
          { ty: 0, nm: 'Blurriness', mn: 'ADBE Gaussian Blur 2-0001', ix: 1, v: sp(30) },
          { ty: 7, nm: 'Blur Dimensions', mn: 'ADBE Gaussian Blur 2-0002', ix: 2, v: sp(1) },
          { ty: 7, nm: 'Repeat Edge Pixels', mn: 'ADBE Gaussian Blur 2-0003', ix: 3, v: sp(0) },
        ],
      };
      const f = await render(anim([layer([rectGroup(50, 50, 100, 100, RED)], { ef: [ef] })]), {}, 0);
      const edge = f.px(50, 100), outside = f.px(40, 100);
      const ok = (edge[3] as number) > 40 && (edge[3] as number) < 215 && (outside[3] as number) > 5;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `edge ${fmt(edge)}, 10 px outside ${fmt(outside)}` };
    },
  },
  {
    detect: 'effect:21',
    async run(render) {
      reset();
      const ef = {
        ty: 21, nm: 'Fill', mn: 'ADBE Fill', en: 1, np: 7, ef: [
          { ty: 10, nm: 'Fill Mask', mn: 'ADBE Fill-0001', ix: 1, v: sp(0) },
          { ty: 7, nm: 'All Masks', mn: 'ADBE Fill-0007', ix: 2, v: sp(0) },
          { ty: 2, nm: 'Color', mn: 'ADBE Fill-0002', ix: 3, v: sp([0, 0, 1, 1]) },
          { ty: 7, nm: 'Invert', mn: 'ADBE Fill-0006', ix: 4, v: sp(0) },
          { ty: 0, nm: 'Horizontal Feather', mn: 'ADBE Fill-0003', ix: 5, v: sp(0) },
          { ty: 0, nm: 'Vertical Feather', mn: 'ADBE Fill-0004', ix: 6, v: sp(0) },
          { ty: 0, nm: 'Opacity', mn: 'ADBE Fill-0005', ix: 7, v: sp(1) },
        ],
      };
      const f = await render(anim([layer([rectGroup(50, 50, 100, 100, RED)], { ef: [ef] })]), {}, 0);
      const p = f.px(100, 100);
      return { detect: this.detect, level: near(p, [0, 0, 255, 255]) ? 'yes' : 'no', observed: `pixel ${fmt(p)}` };
    },
  },
  {
    detect: 'effect:20',
    async run(render) {
      reset();
      const ef = {
        ty: 20, nm: 'Tint', mn: 'ADBE Tint', en: 1, np: 3, ef: [
          { ty: 2, nm: 'Map Black To', mn: 'ADBE Tint-0001', ix: 1, v: sp([1, 0, 0, 1]) },
          { ty: 2, nm: 'Map White To', mn: 'ADBE Tint-0002', ix: 2, v: sp([0, 0, 1, 1]) },
          { ty: 0, nm: 'Amount to Tint', mn: 'ADBE Tint-0003', ix: 3, v: sp(100) },
        ],
      };
      const f = await render(anim([layer([rectGroup(50, 50, 100, 100, WHITE)], { ef: [ef] })]), {}, 0);
      const p = f.px(100, 100);
      return { detect: this.detect, level: near(p, [0, 0, 255, 255], 10) ? 'yes' : 'no', observed: `white mapped to ${fmt(p)}` };
    },
  },
  {
    detect: 'layer:blend-add',
    async run(render) {
      reset();
      const top = layer([rectGroup(50, 50, 100, 100, RED)], { bm: 16 });
      const below = layer([rectGroup(0, 0, 200, 200, GREEN)]);
      const f = await render(anim([top, below]), {}, 0);
      const p = f.px(100, 100);
      return { detect: this.detect, level: near(p, [255, 255, 0, 255]) ? 'yes' : 'no', observed: `red add green ${fmt(p)}` };
    },
  },
  {
    detect: 'layer:blend',
    async run(render) {
      reset();
      const top = layer([rectGroup(50, 50, 100, 100, [1, 0.5, 0.5])], { bm: 1 });
      const below = layer([rectGroup(0, 0, 200, 200, [0.5, 1, 1])]);
      const f = await render(anim([top, below]), {}, 0);
      const p = f.px(100, 100);
      return { detect: this.detect, level: near(p, [128, 128, 128, 255], 4) ? 'yes' : 'no', observed: `multiply ${fmt(p)}` };
    },
  },
  {
    detect: 'shape:bm',
    async run(render) {
      reset();
      // A multiply fill (Lottie item bm 1) over a cyan group in the same layer: 1,.5,.5 x .5,1,1 = .5,.5,.5.
      const top = group([rc(50, 50, 100, 100), { ...fill([1, 0.5, 0.5]), bm: 1 }]);
      const below = rectGroup(0, 0, 200, 200, [0.5, 1, 1]);
      const f = await render(anim([layer([top, below])]), {}, 0);
      const p = f.px(100, 100);
      return { detect: this.detect, level: near(p, [128, 128, 128, 255], 4) ? 'yes' : 'no', observed: `item multiply ${fmt(p)}` };
    },
  },
  {
    detect: 'mask:expansion',
    async run(render) {
      reset();
      const pt = sp({ c: true, v: [[50, 50], [150, 50], [150, 150], [50, 150]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] });
      const m = { inv: false, mode: 'a', pt, o: sp(100), x: sp(-20), nm: 'Mask 1' };
      const f = await render(anim([layer([rectGroup(0, 0, 200, 200, RED)], { hasMask: true, masksProperties: [m] })]), {}, 0);
      const p = f.px(60, 100);
      return { detect: this.detect, level: (p[3] as number) < 10 ? 'yes' : 'no', observed: `10 px inside the unexpanded edge ${fmt(p)}` };
    },
  },
  {
    detect: 'mask:mode',
    async run(render) {
      reset();
      const sq = (x: number): Rec => sp({ c: true, v: [[x, 50], [x + 100, 50], [x + 100, 150], [x, 150]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] });
      const m1 = { inv: false, mode: 'a', pt: sq(20), o: sp(100), x: sp(0), nm: 'A' };
      const m2 = { inv: false, mode: 'f', pt: sq(80), o: sp(100), x: sp(0), nm: 'B' };
      const f = await render(anim([layer([rectGroup(0, 0, 200, 200, RED)], { hasMask: true, masksProperties: [m1, m2] })]), {}, 0);
      const both = f.px(100, 100), onlyB = f.px(160, 100);
      const ok = (both[3] as number) < 10 && (onlyB[3] as number) > 245;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `difference: overlap ${fmt(both)}, B only ${fmt(onlyB)}` };
    },
  },
  {
    detect: 'shape:gradient-highlight',
    async run(render) {
      reset();
      const grad = (h: number): Rec => ({ ty: 'gf', t: 2, s: sp([100, 100]), e: sp([180, 100]), h: sp(h), a: sp(0), o: sp(100), r: 1, g: { p: 2, k: sp([0, 1, 0, 0, 1, 0, 0, 1]) } });
      const a = await render(anim([layer([group([rc(0, 0, 200, 200), grad(0)])])]), {}, 0);
      const b = await render(anim([layer([group([rc(0, 0, 200, 200), grad(60)])])]), {}, 0);
      const pa = a.px(130, 100), pb = b.px(130, 100);
      const differs = Math.abs((pa[0] as number) - (pb[0] as number)) > 8;
      return { detect: this.detect, level: differs ? 'yes' : 'no', observed: `h 0 ${fmt(pa)}, h 60 ${fmt(pb)}` };
    },
  },
  {
    detect: 'image:dataurl',
    async run(render) {
      reset();
      const png = 'iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAYAAACp8Z5+AAAAEklEQVR4nGPQiHr2HxkzkC4AAALnJnHDgAnrAAAAAElFTkSuQmCC';
      const img = { ddd: 0, ind: 1, ty: 2, nm: 'img', refId: 'img_0', sr: 1, ks: T([100, 100], { a: sp([2, 2, 0]), s: sp([2000, 2000, 100]) }), ao: 0, ip: 0, op: 10, st: 0, bm: 0 };
      const f = await render(anim([img], { assets: [{ id: 'img_0', w: 4, h: 4, u: '', p: `data:image/png;base64,${png}`, e: 1 }] }), {}, 0);
      const p = f.px(100, 100);
      return { detect: this.detect, level: (p[3] as number) > 200 ? 'yes' : 'no', observed: `image centre ${fmt(p)}` };
    },
  },
  {
    detect: 'expression',
    async run(render) {
      reset();
      const l = layer([rectGroup(50, 50, 100, 100, RED)], { ks: T([0, 0], { o: { a: 0, k: 100, x: 'var $bm_rt;\n$bm_rt = 0;' } }) });
      const f = await render(anim([l]), {}, 0);
      const p = f.px(100, 100);
      return { detect: this.detect, level: (p[3] as number) < 10 ? 'yes' : 'no', observed: `opacity expression "0": pixel ${fmt(p)}` };
    },
  },
  {
    detect: 'layer:tm',
    async run(render) {
      reset();
      // A precomp whose red square moves from x 0 to x 100 over frames 0 to 10; time remap holds it at its frame 10.
      const inner = { ddd: 0, ind: 1, ty: 4, nm: 'mover', sr: 1, ks: T([0, 0], { p: { a: 1, k: [{ t: 0, s: [0, 0, 0], o: { x: 0, y: 0 }, i: { x: 1, y: 1 } }, { t: 10, s: [100, 0, 0] }] } }), ao: 0, ip: 0, op: 20, st: 0, bm: 0, shapes: [rectGroup(0, 50, 50, 50, RED)] };
      const pre = { ddd: 0, ind: 1, ty: 0, nm: 'pre', refId: 'c', w: W, h: H, sr: 1, ks: T([0, 0]), ao: 0, ip: 0, op: 20, st: 0, bm: 0, tm: sp(10 / 30) };
      const f = await render(anim([pre], { assets: [{ id: 'c', layers: [inner] }], op: 20 }), {}, 0);
      const moved = f.px(125, 75), start = f.px(25, 75);
      const ok = (moved[3] as number) > 245 && (start[3] as number) < 10;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `frame 0 remapped to 10: x 125 ${fmt(moved)}, x 25 ${fmt(start)}` };
    },
  },
  {
    detect: 'shape:dash',
    async run(render) {
      reset();
      const path = { ty: 'sh', ks: sp({ c: false, v: [[0, 100], [200, 100]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }) };
      const st = { ty: 'st', c: sp([1, 0, 0, 1]), o: sp(100), w: sp(20), lc: 1, lj: 1, ml: 4, d: [{ n: 'd', nm: 'dash', v: sp(20) }, { n: 'g', nm: 'gap', v: sp(20) }, { n: 'o', nm: 'offset', v: sp(0) }] };
      const f = await render(anim([layer([group([path, st])])]), {}, 0);
      const on = f.px(10, 100), off = f.px(30, 100);
      const ok = (on[3] as number) > 245 && (off[3] as number) < 10;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `dash ${fmt(on)}, gap ${fmt(off)}` };
    },
  },
  {
    detect: 'shape:repeater',
    async run(render) {
      reset();
      const rp = { ty: 'rp', c: sp(3), o: sp(0), m: 1, tr: { ty: 'tr', p: sp([60, 0]), a: sp([0, 0]), s: sp([100, 100]), r: sp(0), so: sp(100), eo: sp(100) } };
      const f = await render(anim([layer([group([rc(10, 80, 40, 40), fill(RED)]), rp])]), {}, 0);
      const third = f.px(150, 100);
      return { detect: this.detect, level: (third[3] as number) > 245 ? 'yes' : 'no', observed: `third copy ${fmt(third)}` };
    },
  },
  {
    detect: 'shape:offset',
    async run(render) {
      reset();
      const f = await render(anim([layer([group([rc(50, 50, 100, 100), { ty: 'op', a: sp(20), lj: 1, ml: sp(4) }, fill(RED)])])]), {}, 0);
      const p = f.px(40, 100);
      return { detect: this.detect, level: (p[3] as number) > 245 ? 'yes' : 'no', observed: `10 px outside the original edge ${fmt(p)}` };
    },
  },
  {
    detect: 'shape:trim',
    async run(render) {
      reset();
      const path = { ty: 'sh', ks: sp({ c: false, v: [[0, 100], [200, 100]], i: [[0, 0], [0, 0]], o: [[0, 0], [0, 0]] }) };
      const st = { ty: 'st', c: sp([1, 0, 0, 1]), o: sp(100), w: sp(20), lc: 1, lj: 1, ml: 4 };
      const f = await render(anim([layer([group([path, { ty: 'tm', s: sp(0), e: sp(50), o: sp(0), m: 1 }, st])])]), {}, 0);
      const kept = f.px(50, 100), cut = f.px(150, 100);
      const ok = (kept[3] as number) > 245 && (cut[3] as number) < 10;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `first half ${fmt(kept)}, second half ${fmt(cut)}` };
    },
  },
  {
    detect: 'shape:round-corners',
    async run(render) {
      reset();
      const f = await render(anim([layer([group([rc(50, 50, 100, 100), { ty: 'rd', r: sp(40) }, fill(RED)])])]), {}, 0);
      const corner = f.px(53, 53);
      return { detect: this.detect, level: (corner[3] as number) < 10 ? 'yes' : 'no', observed: `corner ${fmt(corner)}` };
    },
  },
  {
    detect: 'text:chars',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const f = await render(textAnim(ctx, [textLayer({})]), {}, 0);
      const box = inkBox(f);
      return { detect: this.detect, level: box.n > 200 ? 'yes' : 'no', observed: `ink ${box.n} px, bottom ${box.maxY} (baseline 120)` };
    },
  },
  {
    detect: 'text:no-chars',
    async run(render, ctx) {
      reset();
      if (!ctx.font) return { detect: this.detect, level: 'no', observed: 'no probe font bytes' };
      const make = (): Rec => anim([textLayer({ f: 'Native-Regular' })], { fonts: { list: [{ fName: 'Native-Regular', fFamily: ctx.font?.family, fStyle: 'Regular', fWeight: '400', ascent: 75, origin: 0 }] } });
      const without = inkBox(await render(make(), {}, 0));
      const withBytes = inkBox(await render(make(), { 'Native-Regular': ctx.font.bytes }, 0));
      // ink without the bytes is a system or CSS lookup, which substitutes silently; either way this is not the projection's text
      const level = without.n > 200 || withBytes.n > 200 ? 'partial' : 'no';
      return { detect: this.detect, level, observed: `ink ${without.n} px without the face in the asset map, ${withBytes.n} px with it` };
    },
  },
  {
    detect: 'text:animators',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const animator = { nm: 'fade', s: { t: 0, xe: sp(0), ne: sp(0), a: sp(100), b: 1, rn: 0, sh: 1, r: 1, sm: sp(100), s: sp(0), e: sp(100), o: sp(0) }, a: { o: sp(0) } };
      const f = await render(textAnim(ctx, [textLayer({}, [animator])]), {}, 0);
      const box = inkBox(f);
      return { detect: this.detect, level: box.n === 0 ? 'yes' : 'no', observed: `opacity animator 0 over the whole range: ink ${box.n} px` };
    },
  },
  {
    detect: 'text:box',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      // The projection's rule: ps[1] = -ascent * size / 100 puts lottie-web's first baseline on the layer origin (y 120).
      // Two fonts.list ascents (60 and 90) must both land there, so the backend reads `ascent` the way lottie-web does.
      const a = inkBox(await render(textAnim(ctx, [textLayer({ sz: [180, 160], ps: [0, -60] })], 60), {}, 0));
      const b = inkBox(await render(textAnim(ctx, [textLayer({ sz: [180, 160], ps: [0, -90] })], 90), {}, 0));
      const ok = a.n > 200 && b.n > 200 && Math.abs(a.maxY - 119) <= 1 && Math.abs(b.maxY - 119) <= 1;
      return { detect: this.detect, level: ok ? 'yes' : 'partial', observed: `ink bottom ${a.maxY} (ascent 60) and ${b.maxY} (ascent 90) for a first baseline expected at 120` };
    },
  },
  {
    detect: 'text:stroke',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const f = await render(textAnim(ctx, [textLayer({ fc: [1, 1, 1], sc: [0, 0, 1], sw: 6, of: true })]), {}, 0);
      let blue = 0;
      for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) if (near(f.px(x, y), [0, 0, 255, 255], 30)) blue++;
      return { detect: this.detect, level: blue > 50 ? 'yes' : 'no', observed: `${blue} stroke-coloured px` };
    },
  },
  {
    // Shape items the IR has no kind for: a pucker pulls the rectangle past its box, a zig zag roughens it, a twist turns it.
    // An item no engine knows is skipped and the rest of the group draws (the R1 question on unknown keys).
    detect: 'shape:unknown',
    async run(render) {
      reset();
      const box = async (item: Rec): Promise<ReturnType<typeof inkBox>> => inkBox(await render(anim([layer([group([rc(50, 50, 100, 100), item, fill(RED)])])]), {}, 0));
      const names: [string, Rec][] = [['twist', { ty: 'tw', a: sp(90), c: sp([100, 100]) }], ['pucker', { ty: 'pb', a: sp(50) }], ['zig zag', { ty: 'zz', r: sp(4), s: sp(20), pt: sp(1) }]];
      const drawn: string[] = [];
      for (const [name, item] of names) if ((await box(item)).minX !== 50) drawn.push(name);
      const unknown = await box({ ty: 'qq' });
      const kept = unknown.n > 9000;
      const level = !kept ? 'no' : drawn.length === names.length ? 'yes' : drawn.length > 0 ? 'partial' : 'no';
      return { detect: this.detect, level, observed: `applied: ${drawn.join(', ') || 'none'}; an unknown ty leaves ${unknown.n} px of the group` };
    },
  },
  {
    // A Scale whose x and y ease differently: x moves little by frame 15, y almost all the way. Lottie asks for 75 x 124 of
    // a 50 px square at this frame; a backend reading one ease for both draws the same fraction of each.
    detect: 'ease:per-dimension',
    async run(render) {
      reset();
      const s = { a: 1, k: [{ t: 0, s: [100, 100, 100], o: { x: [0.9, 0.1], y: [0, 0.9] }, i: { x: [0.9, 0.1], y: [0.1, 1] } }, { t: 30, s: [200, 200, 100] }] };
      const f = await render(anim([layer([rectGroup(0, 0, 50, 50, RED)], { ks: T([0, 0], { s }), op: 30 })], { op: 30 }), {}, 15);
      const box = inkBox(f);
      const w = box.maxX + 1;
      const h = box.maxY + 1;
      return { detect: this.detect, level: h > w + 20 ? 'yes' : 'partial', observed: `${w} x ${h} px at frame 15; lottie-web semantics give 51 x 99, one ease read for both axes a square` };
    },
  },
  {
    // Skottie in CanvasKit 0.42 ignores tr (measured); src/render/backends/canvaskit.ts rewrites it as a tracking animator
    // and the probe test renders through that rewrite.
    detect: 'text:doc-tracking',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const base = inkStarts(await render(plain(ctx), {}, 0));
      const tr = inkStarts(await render(plain(ctx, { tr: 500 }), {}, 0));
      const moved = (tr[1] ?? 0) - (base[1] ?? 0);
      return { detect: this.detect, level: Math.abs(moved - 15) <= 2 ? 'yes' : 'no', observed: `tr 500 at 30 px moved the second glyph ${moved} px (expected 15)` };
    },
  },
  {
    detect: 'text:animator-position',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const base = inkBox(await render(plain(ctx), {}, 0));
      const got = inkBox(await render(animated(ctx, { p: sp([30, -20, 0]) }), {}, 0));
      const ok = Math.abs(got.minX - base.minX - 30) <= 1 && Math.abs(got.minY - base.minY + 20) <= 1;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `ink moved ${got.minX - base.minX}, ${got.minY - base.minY} px for an offset of 30, -20` };
    },
  },
  {
    detect: 'text:animator-scale',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const base = inkBox(await render(plain(ctx), {}, 0));
      const got = inkBox(await render(animated(ctx, { s: sp([200, 200, 100]) }), {}, 0));
      const h0 = base.maxY - base.minY + 1;
      const h1 = got.maxY - got.minY + 1;
      return { detect: this.detect, level: Math.abs(h1 - 2 * h0) <= 2 ? 'yes' : 'no', observed: `ink height ${h0} became ${h1} at 200 percent` };
    },
  },
  {
    detect: 'text:animator-rotation',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const base = inkBox(await render(plain(ctx), {}, 0));
      const got = inkBox(await render(animated(ctx, { r: sp(90) }), {}, 0));
      const h0 = base.maxY - base.minY + 1;
      const h1 = got.maxY - got.minY + 1;
      return { detect: this.detect, level: h1 < h0 ? 'yes' : 'no', observed: `each glyph turned 90 degrees: ink height ${h0} became ${h1}` };
    },
  },
  {
    detect: 'text:animator-tracking',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const base = inkStarts(await render(plain(ctx), {}, 0));
      const got = inkStarts(await render(animated(ctx, { t: sp(20) }), {}, 0));
      const moved = (got[1] ?? 0) - (base[1] ?? 0);
      const third = (got[2] ?? 0) - (base[2] ?? 0);
      return { detect: this.detect, level: Math.abs(moved - 20) <= 1 && Math.abs(third - 40) <= 1 ? 'yes' : 'no', observed: `tracking 20 over the whole text: second glyph +${moved}, third +${third} px` };
    },
  },
  {
    detect: 'text:animator-fill',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const f = await render(animated(ctx, { fc: sp([1, 0, 0, 1]) }), {}, 0);
      let red = 0;
      for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) if (near(f.px(x, y), [255, 0, 0, 255], 30)) red++;
      return { detect: this.detect, level: red > 50 ? 'yes' : 'no', observed: `${red} px in the animator's colour` };
    },
  },
  {
    detect: 'text:animator-stroke-width',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const doc = { sc: [0, 0, 1], sw: 0.001, of: true };
      const f = await render(animated(ctx, { sw: sp(6) }, {}, doc), {}, 0);
      let blue = 0;
      for (let y = 0; y < f.height; y++) for (let x = 0; x < f.width; x++) if (near(f.px(x, y), [0, 0, 255, 255], 30)) blue++;
      return { detect: this.detect, level: blue > 50 ? 'yes' : 'no', observed: `${blue} stroke-coloured px` };
    },
  },
  {
    detect: 'text:animator-line-spacing',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const base = inkBox(await render(plain(ctx, { t: 'HI\rHI' }), {}, 0));
      const got = inkBox(await render(animated(ctx, { ls: sp(30) }, {}, { t: 'HI\rHI' }), {}, 0));
      return { detect: this.detect, level: got.maxY - got.minY !== base.maxY - base.minY ? 'yes' : 'no', observed: `two lines span ${base.maxY - base.minY} px, ${got.maxY - got.minY} px with line spacing 30` };
    },
  },
  {
    // Over the whole text every engine agrees. On a partial range After Effects moves the first selected glyph half a step and keeps
    // a step and a half after the range, as Skottie does; lottie-web keeps one step (handoff/textcases-01: 25, 92, 150, 197 at 64 px).
    detect: 'text:range-tracking',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const base = inkStarts(await render(plain(ctx), {}, 0));
      const got = inkStarts(await render(animated(ctx, { t: sp(20) }, { e: sp(50) }), {}, 0));
      const third = (got[2] ?? 0) - (base[2] ?? 0);
      return { detect: this.detect, level: Math.abs(third - 30) <= 1 ? 'yes' : third > 0 ? 'partial' : 'no', observed: `tracking 20 on the first two of four glyphs: third glyph +${third} px, +30 on After Effects` };
    },
  },
  {
    // A selection of one half gives the target at half strength. After Effects reads that as a linear mix, measured on
    // handoff/textcases-01 (75 % of 50 at the third glyph here, alpha 191); lottie-web multiplies the target by the strength first (alpha 159).
    detect: 'text:range-opacity',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const f = await render(animated(ctx, { o: sp(50) }, { e: sp(62.5) }), {}, 0);
      const starts = inkStarts(await render(plain(ctx), {}, 0));
      let best = 0;
      const x0 = (starts[2] ?? 0) + 1;
      for (let x = x0; x < x0 + 3; x++) for (let y = 95; y < 118; y++) best = Math.max(best, f.px(x, y)[3] as number);
      return { detect: this.detect, level: Math.abs(best - 191) <= 6 ? 'yes' : 'partial', observed: `the half-selected glyph has alpha ${best}; a linear mix is 191` };
    },
  },
  {
    // The reveal: the opacity stays at 0 and the range moves. Start 37.5 of four glyphs is halfway through the second, and a window
    // of 25 at Offset 50 selects the third alone. All three engines read this alike, so a target of 0 is where a preview can be trusted.
    detect: 'text:range-reveal',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const starts = inkStarts(await render(plain(ctx), {}, 0));
      const start = glyphAlphas(await render(animated(ctx, { o: sp(0) }, { s: sp(37.5) }), {}, 0), starts);
      const window = glyphAlphas(await render(animated(ctx, { o: sp(0) }, { e: sp(25), o: sp(50) }), {}, 0), starts);
      const near255 = (got: number[], want: number[]): boolean => got.length === want.length && got.every((a, i) => Math.abs(a - (want[i] as number)) <= 6);
      const ok = near255(start, [255, 128, 0, 0]) && near255(window, [255, 255, 0, 255]);
      return { detect: this.detect, level: ok ? 'yes' : 'partial', observed: `glyph alphas ${start.join(', ')} at Start 37.5; ${window.join(', ')} for a window of 25 at Offset 50` };
    },
  },
  {
    detect: 'text:range-transform',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const tops = runTops(await render(animated(ctx, { p: sp([0, -20, 0]) }, { s: sp(37.5) }), {}, 0));
      const ok = tops.length === 4 && Math.abs((tops[0] as number) - (tops[1] as number) - 10) <= 1 && Math.abs((tops[0] as number) - (tops[2] as number) - 20) <= 1;
      return { detect: this.detect, level: ok ? 'yes' : 'partial', observed: `glyph tops ${tops.join(', ')} with position -20 at Start 37.5: the second glyph is half selected` };
    },
  },
  {
    // Two glyphs, a break, two glyphs. With no share for the break, Start 60 is 2.4 of 4 glyphs: 40 % of the third. With one it would
    // be 3 of 5, and the third would still be blank. Every engine reads the first, and so does After Effects (handoff/textcases-01).
    detect: 'text:range-lines',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const f = await render(animated(ctx, { o: sp(0) }, { s: sp(60) }, { t: 'HI\rHI' }), {}, 0);
      let best = 0;
      for (let y = 126; y < f.height; y++) for (let x = 0; x < f.width; x++) best = Math.max(best, f.px(x, y)[3] as number);
      return { detect: this.detect, level: Math.abs(best - 102) <= 8 ? 'yes' : 'no', observed: `the second line's first glyph has alpha ${best} at Start 60; 102 when the break takes no share, 0 when it takes one` };
    },
  },
  {
    detect: 'text:selector-ramp',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const tops = runTops(await render(animated(ctx, { p: sp([0, -32, 0]) }, { sh: 2 }), {}, 0));
      const ok = tops.length === 4 && tops.every((t, i) => i === 0 || t < (tops[i - 1] as number));
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `glyph tops ${tops.join(', ')} under a ramp up` };
    },
  },
  {
    // Round and Smooth over eight glyphs against what After Effects printed on handoff/textcases-01 (peak ink, an opacity of 0 under the
    // selector). Skottie holds those digits; lottie-web sits 10 levels off, so a probe that only saw a curve could not tell them apart.
    detect: 'text:selector-round',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const doc = { t: 'HIHIHIHI' };
      const starts = inkStarts(await render(plain(ctx, doc), {}, 0));
      const round = glyphAlphas(await render(animated(ctx, { o: sp(0) }, { sh: 5 }, doc), {}, 0), starts);
      const smooth = glyphAlphas(await render(animated(ctx, { o: sp(0) }, { sh: 6 }, doc), {}, 0), starts);
      const near = (got: number[], want: number[]): boolean => got.length === want.length && got.every((a, i) => Math.abs(a - 255 * (want[i] as number)) <= 6);
      const ok = near(round, [0.557, 0.255, 0.09, 0.012, 0.012, 0.09, 0.255, 0.557]) && near(smooth, [0.976, 0.733, 0.267, 0.024, 0.024, 0.267, 0.733, 0.976]);
      const drawn = round.length === 8 && (round[0] as number) > (round[2] as number) && (round[2] as number) >= (round[3] as number);
      return { detect: this.detect, level: ok ? 'yes' : drawn ? 'partial' : 'no', observed: `glyph alphas Round ${round.join(', ')}; Smooth ${smooth.join(', ')}` };
    },
  },
  {
    detect: 'text:selector-index',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.length) return { detect: this.detect, level: 'no', observed: 'no probe glyphs' };
      const tops = runTops(await render(animated(ctx, { p: sp([0, -20, 0]) }, { r: 2, s: sp(0), e: sp(2) }), {}, 0));
      const ok = tops.length === 4 && Math.abs((tops[2] as number) - (tops[0] as number) - 20) <= 1 && Math.abs((tops[3] as number) - (tops[1] as number) - 20) <= 1;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `glyph tops ${tops.join(', ')} with Index units 0 to 2` };
    },
  },
  {
    detect: 'text:selector-based-on',
    async run(render, ctx) {
      reset();
      if (!ctx.chars?.some((c) => c.ch === ' ')) return { detect: this.detect, level: 'no', observed: 'no space glyph' };
      const tops = runTops(await render(animated(ctx, { p: sp([0, -20, 0]) }, { b: 3, e: sp(50) }, { t: 'HI HI' }), {}, 0));
      const ok = tops.length === 4 && Math.abs((tops[0] as number) - (tops[1] as number)) <= 1 && Math.abs((tops[2] as number) - (tops[3] as number)) <= 1 && Math.abs((tops[2] as number) - (tops[0] as number) - 20) <= 1;
      return { detect: this.detect, level: ok ? 'yes' : 'no', observed: `glyph tops ${tops.join(', ')} based on words, first of two words selected` };
    },
  },
];

/** Runs every probe (or those named) on one backend. */
export async function runProbes(render: RenderFn, ctx: ProbeContext = {}, only?: string[]): Promise<ProbeResult[]> {
  const out: ProbeResult[] = [];
  for (const p of PROBES) {
    if (only && !only.includes(p.detect)) continue;
    try {
      out.push(await p.run(render, ctx));
    } catch (e) {
      out.push({ detect: p.detect, level: 'no', observed: `probe threw: ${(e as Error).message}` });
    }
  }
  return out;
}
