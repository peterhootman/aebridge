// The per-layer pixel compare (section 8 "Pixel compare", recipe 12.7): the one implementation behind
// `aeb render --compare`, `aeb verify` and `aeb evidence ingest`. Argument order: `a` is the reference (the Figma
// PNG or the AE evidence frame), `b` the candidate (the preview render); pixelmatch's diffColorAlt then marks
// pixels darker in the candidate.
//
// Steps: decode both PNGs with pngjs (no ICC or gamma applied, 3.1); equal dimensions or COMPARE_SIZE_MISMATCH
// (only resample: true box-filters the candidate to the reference size, recorded as resampled: true); composite
// both over the comp background so alpha never counts; copy into fresh, 4-byte-aligned buffers (pixelmatch 8
// builds Uint32Array views); build the ignoreMask from `masked`; the windowed global gate (max diff pixels in any
// 16x16 window against maxWindowDiff, 28 x scale); the diffMask pass; the per-layer scan of the diff mask inside
// each rect times scale (diffPixels, ratio over unmasked pixels, diffBBox, pass at layerRatio 0.02); outputs.
//
// Text is gated geometrically before any pixel score (decision D1): Figma, Skia and After Effects rasterize glyphs
// differently, so pixel-identical 1x text is impossible. Each text leaf is judged on its ink bounding box (TEXT_GATES.bbox
// comp px per edge), its ink-weighted centroid (TEXT_GATES.centroid) and its line count (ink bands, equal in both
// images); a text leaf that passes has its ink taken out of the scoring mask, so the per-layer ratio, the global score
// and the window gate see only what is not glyph rasterization. A text leaf that fails keeps its pixels and fails.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pixelmatch from 'pixelmatch';
import { CompareError, item } from './errors.ts';
import { resolveOptional } from './optional.ts';
import { alignedCopy, blank, blit, boxResample, compositeOver, crop, decodePng, encodePng, isPngBytes, toRgb, unmatte, type Bitmap } from './pixels.ts';
import type { CompareOptions, CompareResult, Rect, ReportItem } from './types.ts';

export const PIXELMATCH_VERSION = '8.0.0';
export const ODIFF_VERSION = '4.5.0';
const DEFAULT_WINDOW = 16;
const DEFAULT_MAX_WINDOW_DIFF = 28;
const DEFAULT_LAYER_RATIO = 0.02;

type IntRect = [number, number, number, number];

/** A rect in comp pixels scaled to frame pixels and clipped to the frame; [x, y, w, h] integers. */
export function scaleRect(r: Rect, scale: number, w: number, h: number): IntRect {
  const x0 = Math.max(0, Math.floor(r.x * scale));
  const y0 = Math.max(0, Math.floor(r.y * scale));
  const x1 = Math.min(w, Math.ceil((r.x + r.width) * scale));
  const y1 = Math.min(h, Math.ceil((r.y + r.height) * scale));
  return [x0, y0, Math.max(0, x1 - x0), Math.max(0, y1 - y0)];
}

function decode(bytes: Uint8Array, which: string): Bitmap {
  if (!isPngBytes(bytes)) throw new CompareError('COMPARE_DECODE_FAILED', `the ${which} image is not a PNG`);
  try {
    return decodePng(bytes);
  } catch (err) {
    throw new CompareError('COMPARE_DECODE_FAILED', `the ${which} PNG could not be decoded: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Max count of set pixels in any n x n window of a 0/1 mask (the same statistic pixelmatch's windowSize returns). */
export function maxWindowCount(mask: Uint8Array, w: number, h: number, size: number): number {
  const n = Math.min(Math.max(Math.floor(size), 1), w, h);
  const col = new Uint32Array(w);
  let best = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      col[x] = (col[x] as number) + (mask[y * w + x] as number);
      if (y >= n) col[x] = (col[x] as number) - (mask[(y - n) * w + x] as number);
    }
    if (y < n - 1) continue;
    let sum = 0;
    for (let x = 0; x < w; x++) {
      sum += col[x] as number;
      if (x >= n) sum -= col[x - n] as number;
      if (x >= n - 1 && sum > best) best = sum;
    }
  }
  return best;
}

function odiffBinary(): string | null {
  const pkg = resolveOptional('odiff-bin/package.json');
  if (!pkg) return null;
  const bin = path.join(path.dirname(pkg), 'bin', process.platform === 'win32' ? 'odiff.exe' : 'odiff');
  return bin;
}

/** Runs odiff-bin on two prepared bitmaps; returns its diff mask as RGBA (alpha > 0 where pixels differ). */
function odiffMask(ref: Bitmap, cand: Bitmap, ignore: Uint8Array, threshold: number): Uint8Array {
  const bin = odiffBinary();
  if (!bin) throw new CompareError('COMPARE_ENGINE_UNAVAILABLE', 'odiff-bin is not installed (it is an optional dependency); use --diff-engine pixelmatch');
  const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-odiff-'));
  try {
    // odiff takes ignore regions, not a mask: masked pixels are made equal in both inputs instead, which is
    // exactly what pixelmatch's ignoreMask does.
    const r = alignedCopy(ref.data);
    const c = alignedCopy(cand.data);
    for (let i = 0; i < ignore.length; i++) {
      if (!ignore[i]) continue;
      const o = i * 4;
      c[o] = r[o] as number;
      c[o + 1] = r[o + 1] as number;
      c[o + 2] = r[o + 2] as number;
      c[o + 3] = r[o + 3] as number;
    }
    const pa = path.join(dir, 'a.png');
    const pb = path.join(dir, 'b.png');
    const pd = path.join(dir, 'diff.png');
    writeFileSync(pa, encodePng({ width: ref.width, height: ref.height, data: r }));
    writeFileSync(pb, encodePng({ width: cand.width, height: cand.height, data: c }));
    const res = spawnSync(bin, [pa, pb, pd, `--threshold=${threshold}`, '--antialiasing', '--diff-mask'], { encoding: 'utf8' });
    if (res.error) throw new CompareError('COMPARE_ENGINE_UNAVAILABLE', `odiff could not run: ${res.error.message}`);
    if (res.status === 0) return new Uint8Array(ref.width * ref.height * 4);
    if (res.status !== 22) throw new CompareError('COMPARE_ENGINE_UNAVAILABLE', `odiff exited ${res.status}: ${(res.stderr || res.stdout || '').trim()}`);
    return decodePng(readFileSync(pd)).data;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function safeName(id: string): string {
  return id.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120) || 'layer';
}

/**
 * Compares a reference PNG `a` with a candidate PNG `b`. Layer rects and masked rects are in comp pixels;
 * `opts.scale` (pixelScale) maps them to frame pixels. Throws CompareError COMPARE_SIZE_MISMATCH,
 * COMPARE_DECODE_FAILED or COMPARE_ENGINE_UNAVAILABLE. `pass` is true when the windowed global gate passes and
 * no layer exceeds layerRatio.
 */
export function compare(
  a: Uint8Array,
  b: Uint8Array,
  layers: { id: string; rect: Rect; gate?: boolean }[],
  masked: { rect: Rect; code: string; layer?: string; holes?: Rect[] }[],
  opts: CompareOptions,
): CompareResult {
  const threshold = opts.threshold ?? 0.1;
  const scale = opts.scale > 0 ? opts.scale : 1;
  const windowSize = opts.windowSize ?? DEFAULT_WINDOW;
  const maxWindowDiff = opts.maxWindowDiff ?? DEFAULT_MAX_WINDOW_DIFF * scale;
  const layerRatio = opts.layerRatio ?? DEFAULT_LAYER_RATIO;
  const engine = opts.engine ?? 'pixelmatch';
  const bg = toRgb(opts.background, [255, 255, 255]);

  let refRaw = decode(a, 'reference');
  let candRaw = decode(b, 'candidate');
  if (opts.matte?.reference !== undefined) refRaw = unmatte(refRaw, toRgb(opts.matte.reference, [0, 0, 0]));
  if (opts.matte?.candidate !== undefined) candRaw = unmatte(candRaw, toRgb(opts.matte.candidate, [0, 0, 0]));
  let resampled = false;
  if (refRaw.width !== candRaw.width || refRaw.height !== candRaw.height) {
    if (!opts.resample) {
      throw new CompareError(
        'COMPARE_SIZE_MISMATCH',
        `the reference is ${refRaw.width}x${refRaw.height} and the candidate ${candRaw.width}x${candRaw.height}; render again at the reference's integer multiple or pass --resample`,
        { reference: [refRaw.width, refRaw.height], candidate: [candRaw.width, candRaw.height] },
      );
    }
    candRaw = boxResample(candRaw, refRaw.width, refRaw.height);
    resampled = true;
  }
  const w = refRaw.width;
  const h = refRaw.height;
  const ref = compositeOver(refRaw, bg);
  const cand = compositeOver(candRaw, bg);
  const refData = alignedCopy(ref.data);
  const candData = alignedCopy(cand.data);

  // ignoreMask: one byte per pixel, 255 where skipped
  const ignore = new Uint8Array(new ArrayBuffer(w * h));
  const maskedOut: CompareResult['masked'] = [];
  for (const m of masked) {
    const [x, y, mw, mh] = scaleRect(m.rect, scale, w, h);
    // a masked rect may keep holes scored (the layers drawn above a background blur), so a mask covers only the
    // pixels the flagged layer owns
    const holes = (m.holes ?? []).map((r) => scaleRect(r, scale, w, h));
    for (let yy = y; yy < y + mh; yy++) {
      if (holes.length === 0) {
        ignore.fill(255, yy * w + x, yy * w + x + mw);
        continue;
      }
      for (let xx = x; xx < x + mw; xx++) {
        if (holes.some(([hx, hy, hw, hh]) => xx >= hx && xx < hx + hw && yy >= hy && yy < hy + hh)) continue;
        ignore[yy * w + xx] = 255;
      }
    }
    const entry: CompareResult['masked'][number] = { rect: [m.rect.x, m.rect.y, m.rect.width, m.rect.height], code: m.code };
    if (m.layer !== undefined) entry.layer = m.layer;
    if (m.holes && m.holes.length > 0) entry.holes = m.holes.map((r) => [r.x, r.y, r.width, r.height]);
    maskedOut.push(entry);
  }

  // D1: the text verdicts come first, because a text leaf whose geometry passes leaves the pixel scores. `scoring` is the
  // ignoreMask of every pixel score (window gate, global, per-layer); `ignore` (the masks alone) stays the one the
  // geometric checks read, so a text leaf's own ink is always measured.
  const scoring = new Uint8Array(ignore);
  let text: CompareResult['text'];
  const textLeaves = (opts.leaves ?? []).filter((l) => l.text);
  if (textLeaves.length > 0) {
    text = {
      gates: { bbox: TEXT_GATES.bbox, centroid: TEXT_GATES.centroid, lines: 'equal', ...(opts.textPixels ? { pixelsScored: true } : {}) },
      // --text-pixels keeps the passing text in the scores: the verdicts mark a throwaway copy instead
      layers: textLeaves.map((leaf) => textVerdict(ref, cand, ignore, opts.textPixels ? new Uint8Array(ignore.length) : scoring, leaf, scale)),
    };
  }

  let diffRgba: Uint8Array;
  let windowDiff: number;
  if (engine === 'odiff') {
    diffRgba = odiffMask(ref, cand, scoring, threshold);
    const bits = new Uint8Array(w * h);
    for (let i = 0; i < bits.length; i++) bits[i] = (diffRgba[i * 4 + 3] as number) > 0 && !scoring[i] ? 1 : 0;
    windowDiff = maxWindowCount(bits, w, h, windowSize);
  } else {
    windowDiff = pixelmatch(refData, candData, null, w, h, { threshold, includeAA: false, windowSize, ignoreMask: scoring });
    diffRgba = new Uint8Array(new ArrayBuffer(w * h * 4));
    pixelmatch(refData, candData, diffRgba, w, h, { threshold, includeAA: false, diffMask: true, diffColorAlt: [255, 0, 255], ignoreMask: scoring });
  }

  // global score: differing pixels over unmasked pixels
  let diffTotal = 0;
  let unmasked = 0;
  for (let i = 0; i < w * h; i++) {
    if (scoring[i]) continue;
    unmasked++;
    if ((diffRgba[i * 4 + 3] as number) > 0) diffTotal++;
  }
  const global = unmasked > 0 ? diffTotal / unmasked : 0;

  const scanned: CompareResult['layers'] = layers.map((layer) => {
    const [x, y, lw, lh] = scaleRect(layer.rect, scale, w, h);
    let diffPixels = 0;
    let maskedPixels = 0;
    let bx0 = Infinity;
    let by0 = Infinity;
    let bx1 = -Infinity;
    let by1 = -Infinity;
    for (let yy = y; yy < y + lh; yy++) {
      for (let xx = x; xx < x + lw; xx++) {
        const i = yy * w + xx;
        if (scoring[i]) {
          maskedPixels++;
          continue;
        }
        if ((diffRgba[i * 4 + 3] as number) > 0) {
          diffPixels++;
          if (xx < bx0) bx0 = xx;
          if (yy < by0) by0 = yy;
          if (xx > bx1) bx1 = xx;
          if (yy > by1) by1 = yy;
        }
      }
    }
    const area = lw * lh;
    const open = area - maskedPixels;
    const ratio = open > 0 ? diffPixels / open : 0;
    const row: CompareResult['layers'][number] = {
      id: layer.id,
      rect: [layer.rect.x, layer.rect.y, layer.rect.width, layer.rect.height],
      diffPixels,
      ratio,
      diffBBox: diffPixels > 0 ? [bx0, by0, bx1 - bx0 + 1, by1 - by0 + 1] : null,
      mismatch: ratio,
      pass: ratio <= layerRatio,
      maskedRatio: area > 0 ? maskedPixels / area : 0,
    };
    // nothing scored is not a pass: a rect with no unmasked pixel (or outside the frame) is unmeasured
    if (open <= 0) {
      row.pass = null;
      row.note = area > 0 ? 'every pixel is masked' : 'outside the frame';
    } else if (layer.gate === false) {
      row.pass = null;
      row.note = 'measured, not gated: the backend shows this layer differently (BACKEND_CANNOT_SHOW warn)';
    }
    return row;
  });
  scanned.sort((p, q) => q.ratio - p.ratio || p.id.localeCompare(q.id));

  let geometry: CompareResult['geometry'];
  if (opts.leaves) {
    // text is judged apart (`text` above): shape leaves are measured with every text leaf's rect masked, so a reflow or a
    // font difference cannot move a shape's ink, and a shape defect is not hidden behind a failing text layer
    const shapeIgnore = new Uint8Array(ignore);
    for (const t of textLeaves) {
      const [x, y, tw, th] = scaleRect(t.rect, scale, w, h);
      for (let yy = y; yy < y + th; yy++) shapeIgnore.fill(255, yy * w + x, yy * w + x + tw);
    }
    geometry = opts.leaves.filter((l) => !l.text).map((leaf) => {
      const g = leafGeometry(ref, cand, shapeIgnore, leaf, scale);
      if (leaf.gate === false && g.pass !== null) return { ...g, pass: null, note: `measured, not gated: the backend shows this layer differently (BACKEND_CANNOT_SHOW warn)${g.pass ? '' : '; it would fail the gate'}` };
      return g;
    });
  }

  const result: CompareResult = {
    engine,
    version: engine === 'odiff' ? ODIFF_VERSION : PIXELMATCH_VERSION,
    global,
    scale,
    resampled,
    threshold,
    windowDiff,
    maxWindowDiff,
    windowSize,
    pass: windowDiff <= maxWindowDiff && scanned.every((l) => l.pass !== false) && (geometry ?? []).every((g) => g.pass !== false) && (text?.layers ?? []).every((t) => t.pass !== false),
    layers: scanned,
    masked: maskedOut,
    worst: scanned.filter((l) => l.ratio > 0).slice(0, 5).map((l) => l.id),
    crops: {},
  };
  if (geometry) result.geometry = geometry;
  if (text) result.text = text;
  result.checked = { layers: scanned.filter((l) => l.pass !== null).length, leaves: (geometry ?? []).filter((g) => g.pass !== null).length, ...(text ? { text: text.layers.filter((t) => t.pass !== null).length } : {}) };

  if (opts.outDir) writeOutputs(opts.outDir, ref, cand, diffRgba, result, scale);
  return result;
}

/**
 * Text gates (decision D1, comp pixels): every ink-bbox edge within 1 px (2 frame px at 2x), the ink-weighted centroid
 * within 0.75 px on each axis, and the same number of lines in both images.
 */
export const TEXT_GATES = { bbox: 1, centroid: 0.75 } as const;
/** Leaf gates (comp pixels): ink-weighted centroid and each ink edge; `text` mirrors TEXT_GATES for older readers. */
export const GEOMETRY_GATES = { shape: { centroid: 0.5, edge: 1 }, text: { centroid: TEXT_GATES.centroid, edge: TEXT_GATES.bbox } } as const;
const INK = 0.1;
/** A row belongs to a line when its strongest ink reaches this share of the leaf's strongest ink (anti-aliased rows between tight lines stay below it). */
const LINE_ROW = 0.35;

interface Ink {
  bbox: [number, number, number, number] | null; // x0, y0, x1, y1 (exclusive), frame pixels
  centroid: [number, number] | null;
  // sub-pixel ink extent: the column (row) profile of the strongest ink, summed and divided by the strongest ink, so an
  // anti-aliased edge counts by its coverage (a 40 px rect at any sub-pixel offset measures 40); frame pixels
  span: [number, number] | null;
  // the centroid of the ink's footprint: each column (row) weighted by its strongest ink, not by its ink mass, so a
  // renderer that draws stems heavier (more ink per column, same columns) does not move it; frame pixels
  footprint: [number, number] | null;
}

/** The colour around a rect: the most common 4-bit colour bin on the rect's one-pixel ring in the reference, averaged. */
function ringColor(img: Bitmap, x: number, y: number, w: number, h: number): [number, number, number] {
  const bins = new Map<number, { n: number; r: number; g: number; b: number }>();
  const add = (xx: number, yy: number): void => {
    if (xx < 0 || yy < 0 || xx >= img.width || yy >= img.height) return;
    const o = (yy * img.width + xx) * 4;
    const r = img.data[o] as number;
    const g = img.data[o + 1] as number;
    const b = img.data[o + 2] as number;
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    const e = bins.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
    e.n++;
    e.r += r;
    e.g += g;
    e.b += b;
    bins.set(key, e);
  };
  for (let xx = x; xx < x + w; xx++) {
    add(xx, y);
    add(xx, y + h - 1);
  }
  for (let yy = y; yy < y + h; yy++) {
    add(x, yy);
    add(x + w - 1, yy);
  }
  let best: { n: number; r: number; g: number; b: number } | null = null;
  for (const e of bins.values()) if (!best || e.n > best.n) best = e;
  return best ? [best.r / best.n, best.g / best.n, best.b / best.n] : [255, 255, 255];
}

/**
 * The sub-pixel length of an ink profile (the strongest ink per column or row): the outermost inked cells count by their
 * coverage, read as their ink over the ink just inside them, so an anti-aliased edge at any sub-pixel offset is measured
 * where it is rather than rounded out to a whole pixel on each side.
 */
function subExtent(profile: Float64Array): number {
  const on = INK;
  let a = -1;
  let b = -1;
  for (let i = 0; i < profile.length; i++) if ((profile[i] as number) > on) {
    if (a < 0) a = i;
    b = i;
  }
  if (a < 0) return 0;
  if (a === b) return Math.min(1, profile[a] as number);
  const frac = (i: number, step: number): number => {
    const inner = Math.max(profile[i + step] ?? 0, profile[i + 2 * step] ?? 0);
    return inner > 0 ? Math.min(1, (profile[i] as number) / inner) : 1;
  };
  return b + frac(b, -1) - (a + 1 - frac(a, 1));
}

function inkOf(img: Bitmap, ignore: Uint8Array, bg: [number, number, number], x: number, y: number, w: number, h: number): Ink {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let m = 0;
  let mx = 0;
  let my = 0;
  const colMax = new Float64Array(w);
  const rowMax = new Float64Array(h);
  let dMax = 0;
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      const i = yy * img.width + xx;
      if (ignore[i]) continue;
      const o = i * 4;
      const d = Math.max(Math.abs((img.data[o] as number) - bg[0]), Math.abs((img.data[o + 1] as number) - bg[1]), Math.abs((img.data[o + 2] as number) - bg[2])) / 255;
      if (d <= INK / 5) continue;
      if (d > (colMax[xx - x] as number)) colMax[xx - x] = d;
      if (d > (rowMax[yy - y] as number)) rowMax[yy - y] = d;
      if (d > dMax) dMax = d;
      m += d;
      mx += d * (xx + 0.5);
      my += d * (yy + 0.5);
      if (d > INK) {
        if (xx < x0) x0 = xx;
        if (yy < y0) y0 = yy;
        if (xx + 1 > x1) x1 = xx + 1;
        if (yy + 1 > y1) y1 = yy + 1;
      }
    }
  }
  const profileCentre = (profile: Float64Array, origin: number): number => {
    let s = 0;
    let sx = 0;
    for (let i = 0; i < profile.length; i++) {
      s += profile[i] as number;
      sx += (profile[i] as number) * (origin + i + 0.5);
    }
    return sx / s;
  };
  return {
    bbox: x1 > x0 ? [x0, y0, x1, y1] : null,
    centroid: m > 0 ? [mx / m, my / m] : null,
    span: dMax > 0 ? [subExtent(colMax), subExtent(rowMax)] : null,
    footprint: dMax > 0 ? [profileCentre(colMax, x), profileCentre(rowMax, y)] : null,
  };
}

/**
 * The geometric check of one leaf: the leaf's rect grown by 2 comp pixels (so its edges are inside), the colour around
 * it taken from the reference, and the ink bbox and ink-weighted centroid of both images against that colour.
 */
export function leafGeometry(ref: Bitmap, cand: Bitmap, ignore: Uint8Array, leaf: { id: string; rect: Rect; text: boolean }, scale: number): NonNullable<CompareResult['geometry']>[number] {
  const grow = 2;
  const [x, y, w, h] = scaleRect({ x: leaf.rect.x - grow, y: leaf.rect.y - grow, width: leaf.rect.width + 2 * grow, height: leaf.rect.height + 2 * grow }, scale, ref.width, ref.height);
  const out = { id: leaf.id, text: leaf.text, centroid: null as [number, number] | null, edges: null as [number, number, number, number] | null, pass: true } as NonNullable<CompareResult['geometry']>[number];
  // unmeasured leaves are pass null (COMPARE_UNCHECKED lists them), never a silent pass
  if (w < 3 || h < 3) return { ...out, pass: null, note: 'outside the frame' };
  // a plate under most of the frame (the comp background) has every other layer's ink inside it: not measurable
  if (w * h > 0.5 * ref.width * ref.height) return { ...out, pass: null, note: 'covers most of the frame' };
  let open = 0;
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!ignore[yy * ref.width + xx]) open++;
  if (open < 0.5 * w * h) return { ...out, pass: null, note: 'mostly masked' };
  const bg = ringColor(ref, x, y, w, h);
  const a = inkOf(ref, ignore, bg, x, y, w, h);
  const b = inkOf(cand, ignore, bg, x, y, w, h);
  const gates = leaf.text ? GEOMETRY_GATES.text : GEOMETRY_GATES.shape;
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  if (a.centroid && b.centroid) out.centroid = [r3((b.centroid[0] - a.centroid[0]) / scale), r3((b.centroid[1] - a.centroid[1]) / scale)];
  if (a.bbox && b.bbox) out.edges = [0, 1, 2, 3].map((k) => r3((((b.bbox as number[])[k] as number) - ((a.bbox as number[])[k] as number)) / scale)) as [number, number, number, number];
  if (!a.bbox !== !b.bbox) return { ...out, pass: false, note: a.bbox ? 'the candidate draws no ink where the reference does' : 'the candidate draws ink where the reference has none' };
  // the edge gate allows one frame pixel of quantization on top of the comp-pixel gate
  const edgeGate = gates.edge + 1 / scale;
  const cOk = !out.centroid || (Math.abs(out.centroid[0]) <= gates.centroid && Math.abs(out.centroid[1]) <= gates.centroid);
  const eOk = !out.edges || out.edges.every((d) => Math.abs(d) <= edgeGate);
  // a symmetric grow or shrink moves both edges of an axis the same way, so neither edge alone nor the centroid sees
  // it: the sub-pixel ink span (coverage-weighted, so anti-aliasing at both edges does not add up to a whole pixel) is
  // held to the comp-pixel edge gate without the quantization pixel
  const spans = a.span && b.span ? [r3((b.span[0] - a.span[0]) / scale), r3((b.span[1] - a.span[1]) / scale)] : [];
  const sOk = spans.every((d) => Math.abs(d) <= gates.edge + 1e-9);
  out.pass = cOk && eOk && sOk;
  if (!sOk) out.note = `ink span changed by ${spans.map((d) => r3(d)).join(', ')} px (width, height)`;
  return out;
}

/** The number of lines in a rect: runs of rows whose strongest ink reaches LINE_ROW of the rect's strongest ink. */
export function inkLines(img: Bitmap, ignore: Uint8Array, bg: [number, number, number], x: number, y: number, w: number, h: number): number {
  const rowMax = new Float64Array(h);
  let dMax = 0;
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      const i = yy * img.width + xx;
      if (ignore[i]) continue;
      const o = i * 4;
      const d = Math.max(Math.abs((img.data[o] as number) - bg[0]), Math.abs((img.data[o + 1] as number) - bg[1]), Math.abs((img.data[o + 2] as number) - bg[2])) / 255;
      if (d > (rowMax[yy - y] as number)) rowMax[yy - y] = d;
      if (d > dMax) dMax = d;
    }
  }
  if (dMax <= INK) return 0;
  const on = Math.max(INK, LINE_ROW * dMax);
  let lines = 0;
  let inLine = false;
  for (let k = 0; k < h; k++) {
    const inked = (rowMax[k] as number) >= on;
    if (inked && !inLine) lines++;
    inLine = inked;
  }
  return lines;
}

type TextRow = NonNullable<CompareResult['text']>['layers'][number];

/**
 * The D1 verdict of one text leaf (ink bbox, ink centroid, line count against TEXT_GATES), measured like a shape leaf (the
 * rect grown by 2 comp pixels, the colour around it from the reference, `ignore` holding only the real masks). When the
 * measurement is within the gates (gated or not), the ink of both images inside the rect, grown by round(scale) frame
 * pixels for the anti-aliased fringe, is set in `scoring`, so no pixel score sees glyph rasterization.
 */
export function textVerdict(ref: Bitmap, cand: Bitmap, ignore: Uint8Array, scoring: Uint8Array, leaf: { id: string; rect: Rect; gate?: boolean }, scale: number): TextRow {
  const grow = 2;
  const [x, y, w, h] = scaleRect({ x: leaf.rect.x - grow, y: leaf.rect.y - grow, width: leaf.rect.width + 2 * grow, height: leaf.rect.height + 2 * grow }, scale, ref.width, ref.height);
  const out: TextRow = { id: leaf.id, lines: null, bbox: null, centroid: null, pass: null, excluded: 0 };
  if (w < 3 || h < 3) return { ...out, note: 'outside the frame' };
  if (w * h > 0.5 * ref.width * ref.height) return { ...out, note: 'covers most of the frame' };
  let open = 0;
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!ignore[yy * ref.width + xx]) open++;
  if (open < 0.5 * w * h) return { ...out, note: 'mostly masked' };
  const bg = ringColor(ref, x, y, w, h);
  const a = inkOf(ref, ignore, bg, x, y, w, h);
  const b = inkOf(cand, ignore, bg, x, y, w, h);
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  out.lines = [inkLines(ref, ignore, bg, x, y, w, h), inkLines(cand, ignore, bg, x, y, w, h)];
  // the gated centroid is the footprint's (glyph placement), not the ink mass's: renderers draw stems with different
  // weight, and in a text of several runs (Bold beside Regular) a heavier Regular run pulls the mass centroid toward it
  // with no glyph moved (UI Card 6:20 in AE: 1.35 px). The mass centroid is kept for reading.
  if (a.footprint && b.footprint) out.centroid = [r3((b.footprint[0] - a.footprint[0]) / scale), r3((b.footprint[1] - a.footprint[1]) / scale)];
  if (a.centroid && b.centroid) out.massCentroid = [r3((b.centroid[0] - a.centroid[0]) / scale), r3((b.centroid[1] - a.centroid[1]) / scale)];
  if (a.bbox && b.bbox) out.bbox = [0, 1, 2, 3].map((k) => r3((((b.bbox as number[])[k] as number) - ((a.bbox as number[])[k] as number)) / scale)) as [number, number, number, number];
  const why: string[] = [];
  if (!a.bbox && !b.bbox) return { ...out, note: 'no ink in either image' };
  if (!a.bbox || !b.bbox) why.push(a.bbox ? 'the candidate draws no ink where the reference does' : 'the candidate draws ink where the reference has none');
  if (out.bbox && !out.bbox.every((d) => Math.abs(d) <= TEXT_GATES.bbox + 1e-9)) why.push(`ink bbox moved ${out.bbox.join(', ')} px (left, top, right, bottom; gate ${TEXT_GATES.bbox} px)`);
  if (out.centroid && !out.centroid.every((d) => Math.abs(d) <= TEXT_GATES.centroid + 1e-9)) why.push(`ink centroid moved ${out.centroid.join(', ')} px (gate ${TEXT_GATES.centroid} px)`);
  if (out.lines[0] !== out.lines[1]) why.push(`${out.lines[1]} line(s) drawn where the reference has ${out.lines[0]}`);
  const ok = why.length === 0;
  if (ok) out.excluded = excludeInk(ref, cand, ignore, scoring, bg, x, y, w, h, Math.max(1, Math.round(scale)));
  if (leaf.gate === false) return { ...out, pass: null, note: `measured, not gated: the backend shows this layer differently (BACKEND_CANNOT_SHOW warn)${ok ? '' : `; it would fail: ${why.join('; ')}`}` };
  out.pass = ok;
  if (!ok) out.note = why.join('; ');
  return out;
}

/** Sets the ink of both images inside a rect, grown by `r` pixels and kept inside the rect, in `scoring`; returns the count newly set. */
function excludeInk(ref: Bitmap, cand: Bitmap, ignore: Uint8Array, scoring: Uint8Array, bg: [number, number, number], x: number, y: number, w: number, h: number, r: number): number {
  const ink = new Uint8Array(w * h);
  const dist = (img: Bitmap, o: number): number => Math.max(Math.abs((img.data[o] as number) - bg[0]), Math.abs((img.data[o + 1] as number) - bg[1]), Math.abs((img.data[o + 2] as number) - bg[2])) / 255;
  for (let yy = y; yy < y + h; yy++) {
    for (let xx = x; xx < x + w; xx++) {
      const i = yy * ref.width + xx;
      if (ignore[i]) continue;
      if (dist(ref, i * 4) > INK / 5 || dist(cand, i * 4) > INK / 5) ink[(yy - y) * w + (xx - x)] = 1;
    }
  }
  let n = 0;
  for (let j = 0; j < h; j++) {
    for (let k = 0; k < w; k++) {
      let hit = false;
      for (let dj = -r; dj <= r && !hit; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= h) continue;
        for (let dk = -r; dk <= r; dk++) {
          const kk = k + dk;
          if (kk >= 0 && kk < w && ink[jj * w + kk]) {
            hit = true;
            break;
          }
        }
      }
      if (!hit) continue;
      const i = (y + j) * ref.width + (x + k);
      if (scoring[i]) continue;
      scoring[i] = 255;
      n++;
    }
  }
  return n;
}

/** diff.png (the mask over a 25 percent copy of the reference), compare.json and one crop per failing layer. */
function writeOutputs(outDir: string, ref: Bitmap, cand: Bitmap, diffRgba: Uint8Array, result: CompareResult, scale: number): void {
  mkdirSync(outDir, { recursive: true });
  const w = ref.width;
  const h = ref.height;
  const diff = { width: w, height: h, data: diffRgba };
  const base = blank(w, h);
  for (let i = 0; i < w * h * 4; i += 4) {
    // 25 percent of the reference over white
    base.data[i] = Math.round(255 - 0.25 * (255 - (ref.data[i] as number)));
    base.data[i + 1] = Math.round(255 - 0.25 * (255 - (ref.data[i + 1] as number)));
    base.data[i + 2] = Math.round(255 - 0.25 * (255 - (ref.data[i + 2] as number)));
    base.data[i + 3] = 255;
  }
  blit(base, diff, 0, 0, true);
  writeFileSync(path.join(outDir, 'diff.png'), encodePng(base));
  const failing = result.layers.filter((l) => l.pass === false);
  if (failing.length) mkdirSync(path.join(outDir, 'crops'), { recursive: true });
  for (const l of failing) {
    const [x, y, cw, ch] = scaleRect({ x: l.rect[0], y: l.rect[1], width: l.rect[2], height: l.rect[3] }, scale, w, h);
    if (cw === 0 || ch === 0) continue;
    const gap = 4;
    const sheet = blank(cw * 3 + gap * 2, ch, [255, 255, 255, 255]);
    blit(sheet, crop(ref, x, y, cw, ch), 0, 0);
    blit(sheet, crop(cand, x, y, cw, ch), cw + gap, 0);
    const d = crop(base, x, y, cw, ch);
    blit(sheet, d, (cw + gap) * 2, 0);
    const file = path.join('crops', `${safeName(l.id)}.png`);
    writeFileSync(path.join(outDir, file), encodePng(sheet));
    result.crops[l.id] = file;
  }
  writeFileSync(path.join(outDir, 'compare.json'), `${JSON.stringify(result, null, 2)}\n`);
}

/**
 * Report items for a CompareResult: COMPARE_WINDOW_DIFF when the windowed global gate fails, COMPARE_GEOMETRY and
 * COMPARE_LAYER_DIFF per failing leaf and layer (worst first, warn: the detail), COMPARE_UNCHECKED (info) listing what
 * was not scored, and one COMPARE_FAILED (error) whenever `pass` is false, so every command that compares exits 1 on a
 * failed gate (12.5). COMPARE_RESAMPLED when --resample was used. `stage` is the calling command.
 */
export function compareReport(result: CompareResult, stage = 'render'): ReportItem[] {
  const out: ReportItem[] = [];
  const geo = result.geometry ?? [];
  const failLayers = result.layers.filter((l) => l.pass === false);
  const failLeaves = geo.filter((g) => g.pass === false);
  const texts = result.text?.layers ?? [];
  const failText = texts.filter((t) => t.pass === false);
  if (!result.pass) {
    const why: string[] = [];
    if (result.windowDiff > result.maxWindowDiff) why.push(`window ${result.windowDiff}/${result.maxWindowDiff}`);
    if (failLayers.length) why.push(`${failLayers.length} layer(s) over the ratio gate: ${failLayers.slice(0, 5).map((l) => l.id).join(', ')}`);
    if (failLeaves.length) why.push(`${failLeaves.length} leaf geometr${failLeaves.length === 1 ? 'y' : 'ies'}: ${failLeaves.slice(0, 5).map((g) => g.id).join(', ')}`);
    if (failText.length) why.push(`${failText.length} text layer(s) failed their geometry: ${failText.slice(0, 5).map((t) => `${t.id} (${t.note ?? 'geometry'})`).join(', ')}`);
    out.push(
      item('error', 'COMPARE_FAILED', stage, `the compare failed its gates (${why.join('; ')})`, {
        data: { windowDiff: result.windowDiff, maxWindowDiff: result.maxWindowDiff, layers: failLayers.map((l) => l.id), leaves: failLeaves.map((g) => g.id), text: failText.map((t) => ({ id: t.id, reason: t.note })) },
      }),
    );
  }
  if (texts.length > 0 && result.text) {
    const passed = texts.filter((t) => t.pass === true);
    const excluded = texts.reduce((n, t) => n + t.excluded, 0);
    const g = result.text.gates;
    out.push(
      item('info', 'COMPARE_TEXT_GEOMETRY', stage, `${passed.length} of ${texts.length} text layer(s) pass on geometry (ink bbox ${g.bbox} px, centroid ${g.centroid} px, equal line count)${failText.length ? `, ${failText.length} fail` : ''}; the ink of the passing ones (${excluded} frame px) is excluded from the per-layer ratio and the window gate`, {
        data: { gates: g, pass: passed.map((t) => t.id), fail: failText.map((t) => t.id), unchecked: texts.filter((t) => t.pass === null).map((t) => t.id), excluded },
      }),
    );
  }
  const worst = result.layers.filter((l) => l.ratio > 0).slice(0, 5).map((l) => ({ id: l.id, ratio: l.ratio, diffBBox: l.diffBBox, pass: l.pass }));
  if (worst.length > 0) out.push(item('info', 'COMPARE_SUMMARY', stage, `worst layers: ${worst.map((w) => `${w.id} ${(w.ratio * 100).toFixed(2)}%`).join(', ')}`, { data: { pass: result.pass, worst } }));
  const unLayers = result.layers.filter((l) => l.pass === null);
  const unLeaves = geo.filter((g) => g.pass === null);
  const unText = texts.filter((t) => t.pass === null);
  const unAll = [...unLayers, ...unLeaves, ...unText];
  if (unAll.length > 0) {
    const fmt = (x: { id: string; note?: string | undefined }): string => `${x.id} (${x.note ?? 'not scored'})`;
    const textPart = texts.length > 0 ? ` and ${result.checked?.text ?? texts.length - unText.length} of ${texts.length} text layer(s)` : '';
    out.push(
      item('info', 'COMPARE_UNCHECKED', stage, `${result.checked?.layers ?? result.layers.length - unLayers.length} of ${result.layers.length} layer(s) and ${result.checked?.leaves ?? geo.length - unLeaves.length} of ${geo.length} leaf geometries${textPart} were checked; not gated: ${unAll.slice(0, 12).map(fmt).join(', ')}${unAll.length > 12 ? `, +${unAll.length - 12} more` : ''}`, {
        data: { layers: unLayers.map((l) => ({ id: l.id, note: l.note })), leaves: unLeaves.map((g) => ({ id: g.id, note: g.note })), text: unText.map((t) => ({ id: t.id, note: t.note })) },
      }),
    );
  }
  if (result.resampled) out.push(item('info', 'COMPARE_RESAMPLED', stage, 'the candidate was box-filter resampled to the reference size (--resample); one-pixel errors may be hidden'));
  if (result.windowDiff > result.maxWindowDiff) {
    out.push(item('warn', 'COMPARE_WINDOW_DIFF', stage, `the worst ${result.windowSize}x${result.windowSize} window has ${result.windowDiff} differing pixels (gate ${result.maxWindowDiff})`, { data: { windowDiff: result.windowDiff, maxWindowDiff: result.maxWindowDiff } }));
  }
  for (const g of geo) {
    if (g.pass !== false) continue;
    const parts: string[] = [];
    if (g.centroid) parts.push(`ink centroid moved ${g.centroid[0]}, ${g.centroid[1]} px`);
    if (g.edges) parts.push(`ink edges moved ${g.edges.join(', ')} px (left, top, right, bottom)`);
    if (g.note) parts.push(g.note);
    out.push(item('warn', 'COMPARE_GEOMETRY', stage, `${g.text ? 'text' : 'layer'} ${g.id}: ${parts.join('; ')} (gate ${g.text ? GEOMETRY_GATES.text.centroid : GEOMETRY_GATES.shape.centroid} px centroid, ${g.text ? GEOMETRY_GATES.text.edge : GEOMETRY_GATES.shape.edge} px edges)`, { at: g.id, data: g }));
  }
  for (const t of failText) {
    out.push(item('warn', 'COMPARE_GEOMETRY', stage, `text ${t.id}: ${t.note ?? 'geometry failed'} (text gates: ink bbox ${TEXT_GATES.bbox} px, centroid ${TEXT_GATES.centroid} px, equal line count; its pixels stay in the scores)`, { at: t.id, data: { ...t, text: true } }));
  }
  for (const l of result.layers) {
    if (l.pass !== false) continue;
    const pct = (l.ratio * 100).toFixed(2);
    const data: Record<string, unknown> = { ratio: l.ratio, diffPixels: l.diffPixels, diffBBox: l.diffBBox };
    if (result.crops[l.id]) data.crop = result.crops[l.id];
    out.push(item('warn', 'COMPARE_LAYER_DIFF', stage, `layer ${l.id}: ${pct}% of its unmasked pixels differ (${l.diffPixels} px${l.diffBBox ? `, box ${l.diffBBox.join(',')}` : ''})`, { at: l.id, data }));
  }
  return out;
}
