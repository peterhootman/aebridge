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
// differently, so pixel-identical 1x text is impossible. Ink is coverage toward the text's fills over a backdrop estimated
// per pixel from the reference (the glyphs inpainted), so a gradient or glass backdrop is not ink. Each text leaf is judged
// on its ink bounding box (TEXT_GATES.bbox comp px per edge, plus a width the importer predicted with FONT_METRICS_DIFFER
// on the edge away from the justification point, decision R3), its position (TEXT_GATES.shift: the whole text registered on the
// reference, decision R1b), its line count (ink bands, equal in both images) and each fill's ink-core colour (TEXT_GATES.color
// levels), for every candidate. Against an After Effects frame the identity gates read the ink itself: its total (inkRatio,
// another weight), the worst em window of what still differs (localInk: other glyphs, a line or a word moved), the colour of each
// pixel of ink (colorOff) and ink just outside the text's region (strayInk); a preview candidate only reports those four, and is
// held to a wide ink band (TEXT_STRENGTH) when the reference is an After Effects frame. The
// footprint and mass centroids are readings and gate nothing. A text leaf that passes has its glyph pixels (only those) taken out
// of the scoring mask, so the per-layer ratio, the global score and the window gate see only what is not glyph rasterization, the
// backdrop inside the text box included. A text leaf that fails keeps its pixels and fails.
//
// A shape leaf's centroid weighs all the ink in its rect, so a plate reads the rasterization of what is drawn on it. When only
// the centroid fails, the leaf is read a second time without the text leaves' own ink and the rects of the shape leaves above it
// (`opts.leaves` runs top of the stack first); each of those is held by its own gates, and the pixel scores stay on all of it.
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
  // the geometric gates are in source px (comp px over meta.pixelScale): D1's 1 px at 1x is 2 comp px in a --scale 2 comp
  const unit = opts.pixelScale && opts.pixelScale > 0 ? opts.pixelScale : 1;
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
        `the reference is ${refRaw.width}x${refRaw.height} and the candidate ${candRaw.width}x${candRaw.height}; ${opts.sizeWayOut ?? "render again at the reference's integer multiple or pass --resample"}`,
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
  // the glyph pixels of every text leaf (passing or not): the shape leaves are measured without them
  const glyphs = new Uint8Array(ignore.length);
  // all the ink a text leaf owns, its fringe and a fading text included (coverage then stays under TEXT_CORE, so `glyphs` misses it)
  const textInk = new Uint8Array(ignore.length);
  if (textLeaves.length > 0) {
    text = {
      gates: { bbox: TEXT_GATES.bbox, shift: TEXT_GATES.shift, lines: 'equal', color: TEXT_GATES.color, ...(opts.textStrength === true && opts.textIdentity === false ? { inkBand: [...TEXT_STRENGTH] } : {}), ...(opts.textIdentity !== false ? { inkRatio: TEXT_GATES.inkRatio, localInk: TEXT_GATES.localInk, colorOff: TEXT_GATES.colorOff, strayInk: TEXT_GATES.strayInk } : {}), ...(opts.textPixels ? { pixelsScored: true } : {}) },
      // --text-pixels keeps the passing text in the scores: the verdicts mark a throwaway copy instead
      layers: textLeaves.map((leaf) =>
        textVerdict(
          ref,
          cand,
          ignore,
          opts.textPixels ? new Uint8Array(ignore.length) : scoring,
          leaf,
          scale,
          textLeaves.filter((o) => o !== leaf).map((o) => o.rect),
          glyphs,
          unit,
          { identity: opts.textIdentity !== false, strength: opts.textStrength === true, ink: textInk },
        ),
      ),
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
    // text is judged apart (`text` above): shape leaves are measured with every text leaf's glyph pixels masked (only
    // those, so the backdrop inside a text box still counts for the shape under it), so a reflow or a font difference
    // cannot move a shape's ink, and a shape defect is not hidden behind a failing text layer
    const shapeIgnore = new Uint8Array(ignore);
    for (let i = 0; i < glyphs.length; i++) if (glyphs[i]) shapeIgnore[i] = 255;
    // what the leaves measured so far own: they are above the next one, and only a leaf with a verdict can answer for its rect
    const above = new Uint8Array(shapeIgnore);
    for (let i = 0; i < textInk.length; i++) if (textInk[i]) above[i] = 255;
    geometry = opts.leaves.filter((l) => !l.text).map((leaf) => {
      const g = leafGeometry(ref, cand, shapeIgnore, leaf, scale, unit, above);
      if (leaf.gate === false && g.pass !== null) return { ...g, pass: null, note: `measured, not gated: ${leaf.gateNote ?? 'the backend shows this layer differently (BACKEND_CANNOT_SHOW warn)'}${g.pass ? '' : '; it would fail the gate'}` };
      if (g.pass !== null) {
        const [rx, ry, rw, rh] = scaleRect(leaf.rect, scale, w, h);
        for (let yy = ry; yy < ry + rh; yy++) above.fill(255, yy * w + rx, yy * w + rx + rw);
      }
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
 * Text gates (decision D1, comp pixels): every ink-bbox edge within 1 px (2 frame px at 2x; decision R3 adds a predicted
 * FONT_METRICS_DIFFER width on the edge away from the justification point), the registered whole-text `shift` within 0.75 px on
 * each axis (decision R1b: the gated text position, for every candidate), the same number of lines in both images, and the colour
 * condition (decision R2: it stays, COMPARE_TEXT_COLOR): each fill's ink core within `color` levels (worst channel, 0..255) of the
 * reference's. AE against Figma with Inter 3.19 measures 0 to 7 levels on the Phase 1 frames, so 16 passes them and fails a
 * recoloured text.
 *
 * The footprint centroid (decision R1) and the mass centroid are reported and gate nothing. The footprint counts pixels over a
 * threshold, so at 1x it cannot read position: fringe weight and raster phase move it, Figma's own 2x export box-filtered to 1x
 * reads -1.265 px on 6:20 against Figma's own 1x, and real moves read the move plus a raster-phase term, sometimes with the wrong
 * sign. `shift` read the true move in all twelve measured cases and reads at most 0.1 px on the 25 honest texts (ARCHITECTURE 13).
 *
 * The identity gates, against an After Effects frame only, carry what position cannot, set on the 25 texts of the Phase 1 frames,
 * AE against Figma (docs/dev-notes/phase1-closeout-ae.md section 10): `inkRatio`, total ink within 10 percent, reads 0.998 to 1.055
 * and one weight either way reads 0.85 or 1.14 and up; `localInk` reads at most 0.138 (the rotated badge, 0.115 elsewhere), a different glyph 0.15 and up (a look-alike
 * at 1x can read less, the string readback TEXT_CONTENT_MISMATCH closes that); `colorOff` reads 0; `strayInk` reads 0 and counts
 * pixels. With a FONT_METRICS_DIFFER prediction the face is another build and its outlines differ, so `inkRatio` and `localInk`
 * are read and not gated (R3).
 */
export const TEXT_GATES = { bbox: 1, shift: 0.75, color: 16, inkRatio: 0.1, localInk: 0.15, colorOff: 0.25, strayInk: 6 } as const;
/**
 * How much stronger or fainter a preview may draw a text than the After Effects frame it is held to (L-33). The identity gates are off
 * for a preview, whose ink is Skia's, and every other gate reads a faint text as a good one: the same outline, and no ink core for
 * the colour gate to read. On the real frames of the three bundles inkRatio reads 0.58 to 1.23 on correct text, and 4.28 and 4.99 on
 * a text AE draws at 20 percent and the preview at 100.
 */
export const TEXT_STRENGTH: readonly [number, number] = [0.4, 2.5];
/** Shape-leaf gates (comp pixels): ink-weighted centroid and each ink edge. Text is gated by TEXT_GATES. */
export const GEOMETRY_GATES = { shape: { centroid: 0.5, edge: 1 } } as const;
const INK = 0.1;
/** A row belongs to a line when its strongest ink reaches this share of the leaf's strongest ink (anti-aliased rows between tight lines stay below it). */
const LINE_ROW = 0.35;

interface Ink {
  bbox: [number, number, number, number] | null; // x0, y0, x1, y1 (exclusive), frame pixels
  centroid: [number, number] | null;
  // sub-pixel ink extent: the column (row) profile of the strongest ink, summed and divided by the strongest ink, so an
  // anti-aliased edge counts by its coverage (a 40 px rect at any sub-pixel offset measures 40); frame pixels
  span: [number, number] | null;
  // the two profiles the span is read from: the strongest ink per column and per row
  columns: Float64Array;
  rows: Float64Array;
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

/**
 * A span read again without the cells the two images do not really disagree on: where the candidate's strongest ink is within INK of
 * the reference's, the cell takes the reference's value. INK is what counts as ink against the colour around a leaf, so a gap under
 * it is no ink one image has and the other lacks; it can still decide which of two cells straddling INK the span ends on. On a real
 * frame that is a whole pixel or two (ruling L-26): a rotated dot's ring rim reads 0.07 and 0.16 in the same column.
 */
function agreedExtent(ref: Float64Array, cand: Float64Array): number {
  return subExtent(cand.map((v, i) => (Math.abs(v - (ref[i] as number)) <= INK ? (ref[i] as number) : v)));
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
    columns: colMax,
    rows: rowMax,
    footprint: dMax > 0 ? [profileCentre(colMax, x), profileCentre(rowMax, y)] : null,
  };
}

/**
 * The geometric check of one leaf: the leaf's rect grown by 2 comp pixels (so its edges are inside), the colour around
 * it taken from the reference, and the ink bbox and ink-weighted centroid of both images against that colour.
 *
 * A leaf that fails on its ink span alone is read again without the cells where the two images agree within INK (agreedExtent).
 *
 * `above` is `ignore` plus the pixels of the leaves drawn above this one. A leaf that fails on its centroid alone is read again
 * with that mask: a plate cut by the frame has its own colour as the colour around it, so its centroid is only what sits on it,
 * and Header bar (400 x 64, frame 12 of the section 7 example) reads 2.796 px with its edges at 0 and 0, 0 alone. It passes
 * only if that reading passes with all four edges at exactly 0; a plate that moved leaves ink outside those pixels and fails it.
 */
export function leafGeometry(ref: Bitmap, cand: Bitmap, ignore: Uint8Array, leaf: { id: string; rect: Rect; text: boolean }, scale: number, unit = 1, above?: Uint8Array): NonNullable<CompareResult['geometry']>[number] {
  const grow = 2 * unit;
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
  const gates = GEOMETRY_GATES.shape;
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  if (a.centroid && b.centroid) out.centroid = [r3((b.centroid[0] - a.centroid[0]) / scale), r3((b.centroid[1] - a.centroid[1]) / scale)];
  if (a.bbox && b.bbox) out.edges = [0, 1, 2, 3].map((k) => r3((((b.bbox as number[])[k] as number) - ((a.bbox as number[])[k] as number)) / scale)) as [number, number, number, number];
  if (!a.bbox !== !b.bbox) return { ...out, pass: false, note: a.bbox ? 'the candidate draws no ink where the reference does' : 'the candidate draws ink where the reference has none' };
  // the edge gate allows one frame pixel of quantization on top of the comp-pixel gate
  const edgeGate = gates.edge * unit + 1 / scale;
  const cOk = !out.centroid || (Math.abs(out.centroid[0]) <= gates.centroid * unit && Math.abs(out.centroid[1]) <= gates.centroid * unit);
  const eOk = !out.edges || out.edges.every((d) => Math.abs(d) <= edgeGate);
  // a symmetric grow or shrink moves both edges of an axis the same way, so neither edge alone nor the centroid sees
  // it: the sub-pixel ink span (coverage-weighted, so anti-aliasing at both edges does not add up to a whole pixel) is
  // held to the comp-pixel edge gate without the quantization pixel
  const spans = a.span && b.span ? [r3((b.span[0] - a.span[0]) / scale), r3((b.span[1] - a.span[1]) / scale)] : [];
  const sOk = spans.every((d) => Math.abs(d) <= gates.edge * unit + 1e-9);
  out.pass = cOk && eOk && sOk;
  if (!sOk) out.note = `ink span changed by ${spans.map((d) => r3(d)).join(', ')} px (width, height)`;
  if (!sOk && cOk && eOk && a.span && b.span) {
    const agreed = [r3((agreedExtent(a.columns, b.columns) - a.span[0]) / scale), r3((agreedExtent(a.rows, b.rows) - a.span[1]) / scale)];
    if (agreed.every((d) => Math.abs(d) <= gates.edge * unit + 1e-9)) {
      out.pass = true;
      out.note = `the ink span moved ${spans.join(', ')} px on cells the two images differ in by no more than ink is told from its surround; the cells they do differ in read ${agreed.join(', ')} px`;
    }
  }
  if (above && !cOk && eOk && sOk) {
    const alone = leafGeometry(ref, cand, above, leaf, scale, unit);
    if (alone.pass === true && (alone.edges ?? []).every((d) => d === 0)) {
      out.pass = true;
      out.note = `the centroid moved ${(out.centroid as number[]).join(', ')} px on what is drawn above this layer, which is judged on its own; alone it reads ${alone.centroid?.join(', ') ?? 'no ink'}`;
    }
  }
  return out;
}

type TextRow = NonNullable<CompareResult['text']>['layers'][number];

/** A text leaf as the compare reads it: `fills` are the text's fill colours (the document's and each run's, 0..1). */
export interface TextLeaf {
  id: string;
  rect: Rect;
  gate?: boolean;
  gateNote?: string;
  fills?: [number, number, number][];
  /** Decision R3: the importer's predicted ink-width delta of the installed face, comp px, signed (FONT_METRICS_DIFFER). */
  fontDelta?: number;
  /** The IR justification the predicted width grows away from: 0 left, 1 right, 2 centre, 3 justified (as left). */
  justify?: number;
  /** The font size, comp px: the size of the local ink window. Without it the window is the height of a line band. */
  em?: number;
}

// Text ink is measured as coverage, not as distance from the colour around the rect: every pixel is read as a blend of
// the backdrop under it and one of the text's fills, c = B + a x (F - B). B is estimated per pixel from the reference
// (the glyph pixels inpainted from the backdrop around them), so a gradient, a blurred glass panel or an image behind the
// text is not ink, and a defect in that backdrop stays scored.
/** Coverage above which a pixel counts for the ink bbox and the line bands. */
const TEXT_INK = 0.15;
/** Coverage below which a pixel is noise (not in the centroids). */
const TEXT_FLOOR = 0.04;
/** Coverage of a glyph core: these pixels, grown by round(scale), are what a passing text takes out of the pixel scores. */
const TEXT_CORE = 0.25;
/** A pixel farther than this (share of 255, worst channel) from the backdrop-to-fill segment is not a blend of the two. */
const TEXT_RESIDUAL = 0.1;
/** Below this contrast between a fill and the backdrop (share of 255, worst channel) coverage cannot be read. */
const TEXT_CONTRAST = 0.12;
/** The colour core of a fill: its pixels at this share or more of that fill's strongest distance from the backdrop. */
const TEXT_COLOR_CORE = 0.85;
/** The blur (source px) under the local ink reading: past a stem's raster, short of a glyph's shape. */
const TEXT_SIGMA = 0.8;
/** Past the text's region, a pixel this far from the other image toward a fill is ink one of them drew alone. */
const TEXT_STRAY = 0.5;
/** The registration step, frame px. */
const TEXT_SHIFT_STEP = 0.05;

interface TextField {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 1 where the pixel is measured: not masked. */
  mine: Uint8Array;
  /** The backdrop estimate per pixel (r, g, b, 0..255). */
  back: Float32Array;
  fills: [number, number, number][];
  /** Share of the region's border that reads as glyph ink: the backdrop is inpainted from that border, so it must show. */
  covered: number;
  /** Median contrast between the backdrop and the nearest fill over the inpainted pixels (share of 255). */
  contrast: number;
}

interface Coverage {
  a: Float32Array; // coverage 0..1 per region pixel
  res: Float32Array; // residual off the backdrop-to-fill segment, share of 255
  k: Int8Array; // the fill it blends toward, -1 when no fill has contrast
}

const px = (img: Bitmap, i: number): [number, number, number] => [img.data[i * 4] as number, img.data[i * 4 + 1] as number, img.data[i * 4 + 2] as number];

/** Coverage, residual and fill of one colour `c` over backdrop `b` against the fills. */
function blendOf(c: [number, number, number], b: [number, number, number], fills: [number, number, number][]): { a: number; res: number; k: number } {
  let best = { a: 0, res: Infinity, k: -1 };
  for (let k = 0; k < fills.length; k++) {
    const f = fills[k] as [number, number, number];
    const v0 = f[0] - b[0];
    const v1 = f[1] - b[1];
    const v2 = f[2] - b[2];
    if (Math.max(Math.abs(v0), Math.abs(v1), Math.abs(v2)) < TEXT_CONTRAST * 255) continue;
    const l2 = v0 * v0 + v1 * v1 + v2 * v2;
    const a = Math.max(0, Math.min(1, ((c[0] - b[0]) * v0 + (c[1] - b[1]) * v1 + (c[2] - b[2]) * v2) / l2));
    const res = Math.max(Math.abs(c[0] - (b[0] + a * v0)), Math.abs(c[1] - (b[1] + a * v1)), Math.abs(c[2] - (b[2] + a * v2))) / 255;
    if (res < best.res - 1e-9 || (Math.abs(res - best.res) <= 1e-9 && a > best.a)) best = { a, res, k };
  }
  return best.k < 0 ? { a: 0, res: 0, k: -1 } : best;
}

/**
 * Which inked pixels of one image belong to this text leaf: the 8-connected components of its coverage (over TEXT_FLOOR,
 * so a glyph keeps its fringe), each given to this leaf unless a neighbouring text leaf's rect holds more of it (a glyph
 * of the label below whose top reaches into this leaf's line box is the label's).
 */
function nearerOwn(comp: number[], f: TextField, own: IntRect, rival: IntRect): boolean {
  let sx = 0;
  let sy = 0;
  for (const i of comp) {
    sx += f.x + (i % f.w) + 0.5;
    sy += f.y + Math.floor(i / f.w) + 0.5;
  }
  const to = (r: IntRect): number => Math.hypot(sx / comp.length - (r[0] + r[2] / 2), sy / comp.length - (r[1] + r[3] / 2));
  return to(own) <= to(rival);
}

function ownedInk(f: TextField, cov: Coverage, own: IntRect, others: IntRect[]): Uint8Array {
  const n = f.w * f.h;
  const out = new Uint8Array(n);
  const seen = new Uint8Array(n);
  const stack: number[] = [];
  const inside = (r: IntRect, i: number): boolean => {
    const xx = f.x + (i % f.w);
    const yy = f.y + Math.floor(i / f.w);
    return xx >= r[0] && yy >= r[1] && xx < r[0] + r[2] && yy < r[1] + r[3];
  };
  const near = others.filter((o) => o[0] < f.x + f.w && o[0] + o[2] > f.x && o[1] < f.y + f.h && o[1] + o[3] > f.y);
  for (let s = 0; s < n; s++) {
    if (seen[s] || !f.mine[s] || (cov.a[s] as number) <= TEXT_FLOOR) continue;
    const comp: number[] = [];
    seen[s] = 1;
    stack.push(s);
    while (stack.length) {
      const i = stack.pop() as number;
      comp.push(i);
      const j = Math.floor(i / f.w);
      const k = i % f.w;
      for (let dj = -1; dj <= 1; dj++) {
        for (let dk = -1; dk <= 1; dk++) {
          const jj = j + dj;
          const kk = k + dk;
          if (jj < 0 || jj >= f.h || kk < 0 || kk >= f.w) continue;
          const q = jj * f.w + kk;
          if (seen[q] || !f.mine[q] || (cov.a[q] as number) <= TEXT_FLOOR) continue;
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    let mineN = 0;
    for (const i of comp) if (inside(own, i)) mineN++;
    let theirs = 0;
    let rival: IntRect | null = null;
    for (const o of near) {
      let c = 0;
      for (const i of comp) if (inside(o, i)) c++;
      if (c > theirs) {
        theirs = c;
        rival = o;
      }
    }
    // a tie is a piece inside where two rects overlap: a fading glyph comes apart, and the top of a label's letter is a component of
    // its own there, so it goes to the rect whose middle it is nearer (L-27)
    const mine = mineN > theirs || (mineN === theirs && (rival === null || nearerOwn(comp, f, own, rival)));
    if (mine) for (const i of comp) out[i] = 1;
  }
  return out;
}

/**
 * The measuring field of one text leaf: the region (its rect grown) and the backdrop under it, estimated from
 * the reference in two rounds: a first guess per pixel (the least fill-like colour within a few pixels: strokes are thin),
 * then the pixels that read as a blend toward a fill, grown by the fringe, are inpainted from the backdrop around them.
 */
function textField(ref: Bitmap, ignore: Uint8Array, region: IntRect, fills: [number, number, number][], scale: number): TextField {
  const [x, y, w, h] = region;
  const W = ref.width;
  const mine = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let k = 0; k < w; k++) if (!ignore[(y + j) * W + x + k]) mine[j * w + k] = 1;
  // a text without a known fill: its colour is the reference pixel farthest from the colour around the rect
  let F = fills;
  if (F.length === 0) {
    const ring = ringColor(ref, x, y, w, h);
    let far = -1;
    let at: [number, number, number] = [0, 0, 0];
    for (let i = 0; i < w * h; i++) {
      if (!mine[i]) continue;
      const c = px(ref, (y + Math.floor(i / w)) * W + x + (i % w));
      const d = Math.max(Math.abs(c[0] - ring[0]), Math.abs(c[1] - ring[1]), Math.abs(c[2] - ring[2]));
      if (d > far) {
        far = d;
        at = c;
      }
    }
    F = [at];
  }
  const fillDist = (c: [number, number, number]): number => Math.min(...F.map((f) => Math.max(Math.abs(c[0] - f[0]), Math.abs(c[1] - f[1]), Math.abs(c[2] - f[2]))));
  // round 0: the least fill-like colour within R pixels
  const R = Math.max(2, Math.round(2 * scale));
  const back = new Float32Array(w * h * 3);
  const fd = new Float32Array(w * h).fill(-1);
  for (let i = 0; i < w * h; i++) if (mine[i]) fd[i] = fillDist(px(ref, (y + Math.floor(i / w)) * W + x + (i % w)));
  for (let j = 0; j < h; j++) {
    for (let k = 0; k < w; k++) {
      let best = -1;
      let bi = -1;
      for (let dj = -R; dj <= R; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= h) continue;
        for (let dk = -R; dk <= R; dk++) {
          const kk = k + dk;
          if (kk < 0 || kk >= w) continue;
          const v = fd[jj * w + kk] as number;
          if (v > best) {
            best = v;
            bi = jj * w + kk;
          }
        }
      }
      const c = bi >= 0 ? px(ref, (y + Math.floor(bi / w)) * W + x + (bi % w)) : ringColor(ref, x, y, w, h);
      back.set(c, (j * w + k) * 3);
    }
  }
  const unknown = new Uint8Array(w * h);
  const grow = Math.max(1, Math.round(scale));
  let covered = 0;
  const contrasts: number[] = [];
  for (let round = 0; round < 2; round++) {
    const glyph = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) {
      if (!mine[i]) continue;
      const b = [back[i * 3], back[i * 3 + 1], back[i * 3 + 2]] as [number, number, number];
      const m = blendOf(px(ref, (y + Math.floor(i / w)) * W + x + (i % w)), b, F);
      if (m.k >= 0 && m.a > TEXT_FLOOR * 2.5 && m.res <= TEXT_RESIDUAL) glyph[i] = 1;
    }
    unknown.fill(0);
    covered = 0;
    let measured = 0;
    for (let j = 0; j < h; j++) {
      for (let k = 0; k < w; k++) {
        const i = j * w + k;
        if (!mine[i]) {
          unknown[i] = 1;
          continue;
        }
        const edge = j === 0 || k === 0 || j === h - 1 || k === w - 1;
        if (edge) measured++;
        let hit = false;
        for (let dj = -grow; dj <= grow && !hit; dj++) {
          const jj = j + dj;
          if (jj < 0 || jj >= h) continue;
          for (let dk = -grow; dk <= grow; dk++) {
            const kk = k + dk;
            if (kk >= 0 && kk < w && glyph[jj * w + kk]) {
              hit = true;
              break;
            }
          }
        }
        if (hit) {
          unknown[i] = 1;
          if (edge) covered++;
        } else back.set(px(ref, (y + j) * W + x + k), i * 3);
      }
    }
    covered = measured > 0 ? covered / measured : 1;
    // inpaint: Gauss-Seidel sweeps of the 4-neighbour mean over the unknown pixels, alternating direction
    for (let it = 0; it < 60; it++) {
      const fwd = it % 2 === 0;
      for (let s = 0; s < w * h; s++) {
        const i = fwd ? s : w * h - 1 - s;
        if (!unknown[i]) continue;
        const j = Math.floor(i / w);
        const k = i % w;
        let n = 0;
        let r0 = 0;
        let r1 = 0;
        let r2 = 0;
        for (const [dj, dk] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const jj = j + dj;
          const kk = k + dk;
          if (jj < 0 || jj >= h || kk < 0 || kk >= w) continue;
          const q = (jj * w + kk) * 3;
          r0 += back[q] as number;
          r1 += back[q + 1] as number;
          r2 += back[q + 2] as number;
          n++;
        }
        if (n > 0) back.set([r0 / n, r1 / n, r2 / n], i * 3);
      }
    }
  }
  for (let i = 0; i < w * h; i++) {
    if (!mine[i] || !unknown[i]) continue;
    const b = [back[i * 3], back[i * 3 + 1], back[i * 3 + 2]] as number[];
    contrasts.push(Math.max(...F.map((f) => Math.max(Math.abs(f[0] - (b[0] as number)), Math.abs(f[1] - (b[1] as number)), Math.abs(f[2] - (b[2] as number))))) / 255);
  }
  contrasts.sort((p, q) => p - q);
  const contrast = contrasts.length ? (contrasts[Math.floor(contrasts.length / 2)] as number) : 1;
  return { x, y, w, h, mine, back, fills: F, covered, contrast };
}

function coverageOf(img: Bitmap, f: TextField): Coverage {
  const n = f.w * f.h;
  const out: Coverage = { a: new Float32Array(n), res: new Float32Array(n), k: new Int8Array(n).fill(-1) };
  for (let i = 0; i < n; i++) {
    if (!f.mine[i]) continue;
    const b = [f.back[i * 3], f.back[i * 3 + 1], f.back[i * 3 + 2]] as [number, number, number];
    const m = blendOf(px(img, (f.y + Math.floor(i / f.w)) * img.width + f.x + (i % f.w)), b, f.fills);
    out.a[i] = m.a;
    out.res[i] = m.res;
    out.k[i] = m.k;
  }
  return out;
}

interface TextInk {
  bbox: [number, number, number, number] | null; // x0, y0, x1, y1 (exclusive), frame pixels
  mass: [number, number] | null; // coverage-weighted centroid, frame pixels
  footprint: [number, number] | null; // read only (R1b): the mean position of the owned pixels whose coverage passes TEXT_INK, frame pixels
  lines: number; // bands of rows inside the leaf's own rect whose strongest coverage reaches LINE_ROW of the strongest
}

function textInkOf(f: TextField, cov: Coverage, owned: Uint8Array, own: IntRect): TextInk {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  let m = 0;
  let mx = 0;
  let my = 0;
  // the footprint (decision R1, read only since R1b): every pixel whose coverage passes the ink threshold counts once, however dark
  let fn = 0;
  let fx = 0;
  let fy = 0;
  const lineRow = new Float64Array(f.h);
  let top = 0;
  for (let j = 0; j < f.h; j++) {
    for (let k = 0; k < f.w; k++) {
      const i = j * f.w + k;
      const a = cov.a[i] as number;
      if (!owned[i] || a <= TEXT_FLOOR) continue;
      const xx = f.x + k;
      const yy = f.y + j;
      if (xx >= own[0] && xx < own[0] + own[2] && yy >= own[1] && yy < own[1] + own[3]) {
        if (a > (lineRow[j] as number)) lineRow[j] = a;
        if (a > top) top = a;
      }
      m += a;
      mx += a * (xx + 0.5);
      my += a * (yy + 0.5);
      if (a > TEXT_INK) {
        fn++;
        fx += xx + 0.5;
        fy += yy + 0.5;
        if (xx < x0) x0 = xx;
        if (yy < y0) y0 = yy;
        if (xx + 1 > x1) x1 = xx + 1;
        if (yy + 1 > y1) y1 = yy + 1;
      }
    }
  }
  let lines = 0;
  if (top > TEXT_INK) {
    // a share of the strongest ink, as LINE_ROW says: a text fading through 25 percent reads its own rows at this share too, where a
    // fixed TEXT_INK would be most of its ink and split a line on the thin rows inside it (L-27)
    const on = Math.max(TEXT_FLOOR, LINE_ROW * top);
    let inLine = false;
    for (let j = 0; j < f.h; j++) {
      const inked = (lineRow[j] as number) >= on;
      if (inked && !inLine) lines++;
      inLine = inked;
    }
  }
  return {
    bbox: x1 > x0 ? [x0, y0, x1, y1] : null,
    mass: m > 0 ? [mx / m, my / m] : null,
    footprint: fn > 0 ? [fx / fn, fy / fn] : null,
    lines,
  };
}

/** One Gaussian pass over a coverage field (separable, edges clamped). */
function blurred(a: Float32Array, w: number, h: number, sigma: number): Float32Array {
  const R = Math.max(1, Math.ceil(3 * sigma));
  const k: number[] = [];
  let sum = 0;
  for (let i = -R; i <= R; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma));
    k.push(v);
    sum += v;
  }
  const t = new Float32Array(a.length);
  const out = new Float32Array(a.length);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v = 0;
      for (let d = -R; d <= R; d++) v += (a[j * w + Math.min(w - 1, Math.max(0, i + d))] as number) * (k[d + R] as number);
      t[j * w + i] = v / sum;
    }
  }
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      let v = 0;
      for (let d = -R; d <= R; d++) v += (t[Math.min(h - 1, Math.max(0, j + d)) * w + i] as number) * (k[d + R] as number);
      out[j * w + i] = v / sum;
    }
  }
  return out;
}

/** The offset (frame px, within +-reach, TEXT_SHIFT_STEP apart) that best lays profile `q` over `p`: least sum of (p - q(x - d)) squared. */
function bestOffset(p: Float64Array, q: Float64Array, reach: number): number {
  const n = p.length;
  let best = 0;
  let bestCost = Infinity;
  const steps = Math.round(reach / TEXT_SHIFT_STEP);
  for (let s = -steps; s <= steps; s++) {
    const d = s * TEXT_SHIFT_STEP;
    let cost = 0;
    for (let i = 0; i < n; i++) {
      const x = i - d;
      const x0 = Math.floor(x);
      const f = x - x0;
      const e = (p[i] as number) - ((1 - f) * (q[x0] ?? 0) + f * (q[x0 + 1] ?? 0));
      cost += e * e;
    }
    // a tie goes to the smaller move
    if (cost < bestCost - 1e-9 || (Math.abs(cost - bestCost) <= 1e-9 && Math.abs(d) < Math.abs(best))) {
      bestCost = cost;
      best = d;
    }
  }
  return best;
}

/** `a` moved by (dx, dy) frame px, bilinear. */
function shifted(a: Float32Array, w: number, h: number, dx: number, dy: number): Float32Array {
  const out = new Float32Array(a.length);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const x = i - dx;
      const y = j - dy;
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      if (x0 < -1 || y0 < -1 || x0 >= w || y0 >= h) continue;
      const fx = x - x0;
      const fy = y - y0;
      const at = (yy: number, xx: number): number => (yy >= 0 && yy < h && xx >= 0 && xx < w ? (a[yy * w + xx] as number) : 0);
      out[j * w + i] = (1 - fy) * ((1 - fx) * at(y0, x0) + fx * at(y0, x0 + 1)) + fy * ((1 - fx) * at(y0 + 1, x0) + fx * at(y0 + 1, x0 + 1));
    }
  }
  return out;
}

/** A summed-area table with one extra row and column. */
function integral(a: ArrayLike<number>, w: number, h: number): Float64Array {
  const t = new Float64Array((w + 1) * (h + 1));
  for (let j = 0; j < h; j++) {
    let row = 0;
    for (let i = 0; i < w; i++) {
      row += a[j * w + i] as number;
      t[(j + 1) * (w + 1) + i + 1] = (t[j * (w + 1) + i + 1] as number) + row;
    }
  }
  return t;
}

const boxSum = (t: Float64Array, w: number, x: number, y: number, bw: number, bh: number): number => (t[(y + bh) * (w + 1) + x + bw] as number) - (t[y * (w + 1) + x + bw] as number) - (t[(y + bh) * (w + 1) + x] as number) + (t[y * (w + 1) + x] as number);

interface TextAgreement {
  /** the whole-text move that best lays the candidate's ink over the reference's, frame px (decision R1b: the gated position) */
  shift: [number, number];
  /** total ink of the candidate over the reference's */
  inkRatio: number;
  /** the worst em window: sum |A - B| over sum max(A, B), weight-normalised, after the shift */
  localInk: number;
  /** the worst em window: share of the candidate's core pixels off the backdrop-to-fill segment or on another fill than the reference's */
  colorOff: number;
}

/**
 * How well two inks agree beyond their outer box: which glyphs were drawn, at what weight, in what colour where. Coverage is
 * blurred by `sigma` (a stem's exact raster goes, its shape stays), the candidate registered on the reference through the two
 * profiles, its weight normalised (AE draws 2 to 6 percent heavier), and the worst `em` window read. `reach` bounds the search.
 */
function textAgreement(f: TextField, ca: Coverage, cb: Coverage, oa: Uint8Array, ob: Uint8Array, em: number, sigma: number, reach: number): TextAgreement {
  const { w, h } = f;
  const n = w * h;
  const rawA = new Float32Array(n);
  const rawB = new Float32Array(n);
  let sa = 0;
  let sb = 0;
  for (let i = 0; i < n; i++) {
    const u = oa[i] && (ca.a[i] as number) > TEXT_FLOOR ? (ca.a[i] as number) : 0;
    const v = ob[i] && (cb.a[i] as number) > TEXT_FLOOR ? (cb.a[i] as number) : 0;
    rawA[i] = u;
    rawB[i] = v;
    sa += u;
    sb += v;
  }
  if (sa <= 0 || sb <= 0) return { shift: [0, 0], inkRatio: sa > 0 ? 0 : Infinity, localInk: 1, colorOff: 0 };
  const A = blurred(rawA, w, h, sigma);
  const B0 = blurred(rawB, w, h, sigma);
  const col = (a: Float32Array): Float64Array => {
    const p = new Float64Array(w);
    for (let i = 0; i < n; i++) p[i % w] = (p[i % w] as number) + (a[i] as number);
    return p;
  };
  const row = (a: Float32Array): Float64Array => {
    const p = new Float64Array(h);
    for (let i = 0; i < n; i++) p[Math.floor(i / w)] = (p[Math.floor(i / w)] as number) + (a[i] as number);
    return p;
  };
  const k = sa / sb;
  const scaled = (p: Float64Array): Float64Array => p.map((v) => v * k);
  const dx = bestOffset(col(A), scaled(col(B0)), reach);
  const dy = bestOffset(row(A), scaled(row(B0)), reach);
  const S = Math.max(4, Math.round(em));
  const bw = Math.min(S, w);
  const bh = Math.min(S, h);
  const least = 0.02 * bw * bh; // a window holding a sliver of ink reads nothing but noise
  // half the move on each side: bilinear sampling softens what it moves, and both inks are then softened alike
  const movedA = shifted(A, w, h, -dx / 2, -dy / 2);
  const movedB = shifted(B0, w, h, dx / 2, dy / 2);
  const worstOver = (): number => {
    const d = new Float32Array(n);
    const m = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const u = movedA[i] as number;
      const v = k * (movedB[i] as number);
      d[i] = Math.abs(u - v);
      m[i] = Math.max(u, v);
    }
    const td = integral(d, w, h);
    const tm = integral(m, w, h);
    let worst = 0;
    for (let y = 0; y + bh <= h; y++) {
      for (let x = 0; x + bw <= w; x++) {
        const mm = boxSum(tm, w, x, y, bw, bh);
        if (mm < least) continue;
        const r = boxSum(td, w, x, y, bw, bh) / mm;
        if (r > worst) worst = r;
      }
    }
    return worst;
  };
  const localInk = worstOver();
  // the colour of each pixel of ink: on the segment toward a fill, and the same fill as the reference at that pixel
  const core = new Uint8Array(n);
  const off = new Uint8Array(n);
  const rx = Math.round(dx);
  const ry = Math.round(dy);
  for (let j = 0; j < h; j++) {
    for (let i = 0; i < w; i++) {
      const q = j * w + i;
      if (!ob[q] || (cb.a[q] as number) <= TEXT_CORE) continue;
      core[q] = 1;
      if ((cb.res[q] as number) > 2 * TEXT_RESIDUAL) {
        off[q] = 1;
        continue;
      }
      const jj = j - ry;
      const ii = i - rx;
      if (jj < 0 || jj >= h || ii < 0 || ii >= w) continue;
      const p = jj * w + ii;
      if (oa[p] && (ca.a[p] as number) > TEXT_CORE && (ca.k[p] as number) !== (cb.k[q] as number)) off[q] = 1;
    }
  }
  const tc = integral(core, w, h);
  const to = integral(off, w, h);
  let colorOff = 0;
  const fewest = Math.max(3, 0.04 * bw * bh);
  for (let y = 0; y + bh <= h; y++) {
    for (let x = 0; x + bw <= w; x++) {
      const c = boxSum(tc, w, x, y, bw, bh);
      if (c < fewest) continue;
      const r = boxSum(to, w, x, y, bw, bh) / c;
      if (r > colorOff) colorOff = r;
    }
  }
  return { shift: [dx, dy], inkRatio: sb / sa, localInk, colorOff };
}

/**
 * Ink one image draws just outside a text's measuring region: the text region is the leaf's rect grown by 2 px, so a wider
 * glyph or a stray line past it reaches no other text gate. The ring is the rect grown by `reach` frame px, less that region
 * and every other text's rect. No text belongs there, so each image's pixel is the other's backdrop: a pixel counts when one
 * has moved over TEXT_STRAY of the way from the other toward a fill. Returns how many pixels do.
 */
function strayInk(ref: Bitmap, cand: Bitmap, ignore: Uint8Array, region: IntRect, reach: number, fills: [number, number, number][], others: IntRect[]): number {
  const W = ref.width;
  const x0 = Math.max(0, region[0] - reach);
  const y0 = Math.max(0, region[1] - reach);
  const x1 = Math.min(W, region[0] + region[2] + reach);
  const y1 = Math.min(ref.height, region[1] + region[3] + reach);
  const inside = (r: IntRect, xx: number, yy: number): boolean => xx >= r[0] && yy >= r[1] && xx < r[0] + r[2] && yy < r[1] + r[3];
  let n = 0;
  for (let yy = y0; yy < y1; yy++) {
    for (let xx = x0; xx < x1; xx++) {
      const i = yy * W + xx;
      if (ignore[i] || inside(region, xx, yy) || others.some((o) => inside(o, xx, yy))) continue;
      const p = px(ref, i);
      const q = px(cand, i);
      const added = blendOf(q, p, fills);
      const lost = blendOf(p, q, fills);
      if ((added.k >= 0 && added.a > TEXT_STRAY && added.res <= TEXT_RESIDUAL) || (lost.k >= 0 && lost.a > TEXT_STRAY && lost.res <= TEXT_RESIDUAL)) n++;
    }
  }
  return n;
}

const hex = (c: readonly number[]): string => `#${c.map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('')}`;

/**
 * The colour of each fill's ink core in one image: the pixels whose nearest fill it is, with coverage over TEXT_CORE, and of
 * those the ones at TEXT_COLOR_CORE or more of the fill's strongest distance from the backdrop, averaged. Index = fill; null
 * when the image draws no core for that fill. It says nothing about where a colour is: `colorOff` in textAgreement does.
 */
function coreColors(img: Bitmap, f: TextField, cov: Coverage, owned: Uint8Array): ([number, number, number] | null)[] {
  const groups = f.fills.map(() => [] as { d: number; c: [number, number, number] }[]);
  for (let i = 0; i < f.w * f.h; i++) {
    const k = cov.k[i] as number;
    if (!owned[i] || k < 0 || (cov.a[i] as number) <= TEXT_CORE) continue;
    const c = px(img, (f.y + Math.floor(i / f.w)) * img.width + f.x + (i % f.w));
    const d = Math.max(Math.abs(c[0] - (f.back[i * 3] as number)), Math.abs(c[1] - (f.back[i * 3 + 1] as number)), Math.abs(c[2] - (f.back[i * 3 + 2] as number)));
    (groups[k] as { d: number; c: [number, number, number] }[]).push({ d, c });
  }
  return groups.map((g) => {
    if (g.length === 0) return null;
    const top = Math.max(...g.map((p) => p.d));
    const core = g.filter((p) => p.d >= TEXT_COLOR_CORE * top);
    return [0, 1, 2].map((ch) => core.reduce((s, p) => s + (p.c[ch] as number), 0) / core.length) as [number, number, number];
  });
}

/**
 * The D1 verdict of one text leaf, plus the colour condition: the rect grown by 2 comp pixels, the backdrop estimated per
 * pixel from the reference, and in both images the coverage toward the text's fills. Gates: every ink-bbox edge within
 * TEXT_GATES.bbox, the registered shift within TEXT_GATES.shift (decision R1b), equal line bands inside the leaf's own rect, per
 * fill the ink-core colour within TEXT_GATES.color levels, and unless `opts.identity` is false the identity gates (textAgreement,
 * strayInk). The centroids are read and gate nothing. When it passes (gated or not), the glyph cores of both images,
 * grown by round(scale) frame pixels, are set in `scoring` (only those pixels: the backdrop inside the text box stays
 * scored). `glyphs`, when given, receives those glyph pixels whatever the verdict (the shape leaves are measured without
 * them), or the whole rect when the text could not be measured. `others` are the other text leaves' rects in comp px.
 * `opts.ink`, when given, receives the ink this leaf owns in either image, the fringe included. `opts.strength` holds a preview to
 * the wide ink band of TEXT_STRENGTH with the identity gates off.
 */
export function textVerdict(ref: Bitmap, cand: Bitmap, ignore: Uint8Array, scoring: Uint8Array, leaf: TextLeaf, scale: number, others: Rect[] = [], glyphs?: Uint8Array, unit = 1, opts: { identity?: boolean; strength?: boolean; ink?: Uint8Array } = {}): TextRow {
  const grow = 2 * unit;
  const region = scaleRect({ x: leaf.rect.x - grow, y: leaf.rect.y - grow, width: leaf.rect.width + 2 * grow, height: leaf.rect.height + 2 * grow }, scale, ref.width, ref.height);
  const [x, y, w, h] = region;
  const own = scaleRect(leaf.rect, scale, ref.width, ref.height);
  const out: TextRow = { id: leaf.id, lines: null, bbox: null, centroid: null, pass: null, excluded: 0 };
  const maskAll = (): void => {
    if (!glyphs) return;
    for (let yy = y; yy < y + h; yy++) glyphs.fill(255, yy * ref.width + x, yy * ref.width + x + w);
  };
  if (w < 3 || h < 3) return { ...out, note: 'outside the frame' };
  if (w * h > 0.5 * ref.width * ref.height) {
    maskAll();
    return { ...out, note: 'covers most of the frame' };
  }
  let open = 0;
  for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!ignore[yy * ref.width + xx]) open++;
  if (open < 0.5 * w * h) {
    maskAll();
    return { ...out, note: 'mostly masked' };
  }
  const fills = (leaf.fills ?? []).map((c) => c.map((v) => (v <= 1 ? v * 255 : v)) as [number, number, number]);
  const field = textField(ref, ignore, region, fills, scale);
  if (field.covered > 0.5) {
    maskAll();
    return { ...out, note: `the backdrop cannot be separated from the text (${Math.round(field.covered * 100)}% of the border around it reads as glyph ink); its pixels stay scored` };
  }
  const ca = coverageOf(ref, field);
  const cb = coverageOf(cand, field);
  const near = others.map((r) => scaleRect(r, scale, ref.width, ref.height));
  const oa = ownedInk(field, ca, own, near);
  const ob = ownedInk(field, cb, own, near);
  if (opts.ink) for (let i = 0; i < w * h; i++) if (oa[i] || ob[i]) opts.ink[(y + Math.floor(i / w)) * ref.width + x + (i % w)] = 255;
  const a = textInkOf(field, ca, oa, own);
  const b = textInkOf(field, cb, ob, own);
  if (!a.bbox && !b.bbox) return { ...out, note: 'no ink in either image' };
  if (field.contrast < TEXT_CONTRAST) {
    maskAll();
    return { ...out, note: `the text's fill is within ${Math.round(field.contrast * 255)} levels of its backdrop, too close to read its coverage; its pixels stay scored` };
  }
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  out.lines = [a.lines, b.lines];
  // decision R1b: both centroids are readings and gate nothing. The footprint (decision R1: the mean position of the pixels
  // whose coverage passes TEXT_INK, unweighted) counts pixels over a threshold, so fringe weight and raster phase move it: with
  // Inter 3.19 it reads up to 1.404 px on text that did not move, the mass centroid 0.488 px.
  if (a.footprint && b.footprint) out.centroid = [r3((b.footprint[0] - a.footprint[0]) / scale), r3((b.footprint[1] - a.footprint[1]) / scale)];
  if (a.mass && b.mass) out.massCentroid = [r3((b.mass[0] - a.mass[0]) / scale), r3((b.mass[1] - a.mass[1]) / scale)];
  if (a.bbox && b.bbox) out.bbox = [0, 1, 2, 3].map((k) => r3((((b.bbox as number[])[k] as number) - ((a.bbox as number[])[k] as number)) / scale)) as [number, number, number, number];
  // the colour condition: per fill, the ink core of the reference against the candidate's
  const colA = coreColors(ref, field, ca, oa);
  const colB = coreColors(cand, field, cb, ob);
  out.colors = field.fills.map((fill, k) => {
    const p = colA[k] ?? null;
    const q = colB[k] ?? null;
    return { fill: hex(fill), ref: p ? hex(p) : null, cand: q ? hex(q) : null, diff: p && q ? Math.round(Math.max(Math.abs(p[0] - q[0]), Math.abs(p[1] - q[1]), Math.abs(p[2] - q[2]))) : null };
  });
  const why: string[] = [];
  if (!a.bbox || !b.bbox) why.push(a.bbox ? 'the candidate draws no ink where the reference does' : 'the candidate draws ink where the reference has none');
  const source = scale * unit; // frame px per source px
  // a leaf that does not carry its size: a line band is about 1.2 em
  const em = leaf.em && leaf.em > 0 ? leaf.em * scale : own[3] / Math.max(1, a.lines) / 1.2;
  const agreement = a.bbox && b.bbox ? textAgreement(field, ca, cb, oa, ob, em, TEXT_SIGMA * source, 3 * source) : null;
  if (agreement) {
    // the registration says how far to move the candidate back; the row says how far it moved
    out.shift = [r3(-agreement.shift[0] / scale) + 0, r3(-agreement.shift[1] / scale) + 0];
    out.inkRatio = r3(agreement.inkRatio);
    out.localInk = r3(agreement.localInk);
    out.colorOff = r3(agreement.colorOff);
    out.strayInk = strayInk(ref, cand, ignore, region, Math.max(1, Math.round(em)), field.fills, near);
  }
  // decision R3: a width the importer predicted (FONT_METRICS_DIFFER) is allowed on the edge away from the justification
  // point only, and the horizontal shift by up to half of it in that direction; without a prediction both stay strict
  const allow = fontAllowance(leaf);
  if (allow) out.fontDelta = r3(allow.delta);
  const within = (d: number, gate: number, shift: number): boolean => d >= Math.min(0, shift) - gate - 1e-9 && d <= Math.max(0, shift) + gate + 1e-9;
  const bboxOk = (relax: boolean): boolean => !out.bbox || out.bbox.every((d, k) => within(d, TEXT_GATES.bbox * unit, relax && allow ? (allow.edges[k] as number) : 0));
  // decision R1b: the registered shift is the gated position, for every candidate
  const shiftOk = (relax: boolean): boolean => !out.shift || out.shift.every((d, k) => within(d, TEXT_GATES.shift * unit, relax && allow && k === 0 ? allow.shiftX : 0));
  const strictOk = bboxOk(false) && shiftOk(false);
  const relaxedOk = bboxOk(true) && shiftOk(true);
  if (out.bbox && !bboxOk(true)) why.push(`ink bbox moved ${out.bbox.join(', ')} px (left, top, right, bottom; gate ${TEXT_GATES.bbox * unit} px${allow ? `, plus the predicted ${r3(allow.delta)} px of FONT_METRICS_DIFFER on the ${allow.side}` : ''})`);
  if (out.shift && !shiftOk(true)) why.push(`the ink moved ${out.shift.join(', ')} px as a whole (gate ${TEXT_GATES.shift * unit} px${allow && allow.shiftX !== 0 ? `, plus ${r3(allow.shiftX)} px across for FONT_METRICS_DIFFER` : ''})`);
  if (out.lines[0] !== out.lines[1]) why.push(`${out.lines[1]} line(s) drawn where the reference has ${out.lines[0]}`);
  // what is drawn, not only where its outer box lies (the identity gates): a prediction means the outlines themselves differ
  // from Figma's, so with one the weight and the glyphs are read and not gated (decision R3); the colour never relaxes
  const identity = opts.identity !== false;
  if (identity && agreement) {
    if (!allow && Math.abs(agreement.inkRatio - 1) > TEXT_GATES.inkRatio) why.push(`${out.inkRatio} of the reference's ink (gate ${r3(1 - TEXT_GATES.inkRatio)} to ${r3(1 + TEXT_GATES.inkRatio)}: another weight or something added)`);
    if ((out.strayInk as number) > TEXT_GATES.strayInk) why.push(`${out.strayInk} pixel(s) of ink just outside the text's box (gate ${TEXT_GATES.strayInk})`);
    if (!allow && agreement.localInk > TEXT_GATES.localInk) why.push(`the ink differs by ${out.localInk} in its worst em window (gate ${TEXT_GATES.localInk}: other glyphs, or glyphs or lines moved inside the text)`);
  }
  if (!identity && opts.strength === true && agreement && !allow && (agreement.inkRatio < TEXT_STRENGTH[0] || agreement.inkRatio > TEXT_STRENGTH[1])) why.push(`${out.inkRatio} of the reference's ink (gate ${TEXT_STRENGTH[0]} to ${TEXT_STRENGTH[1]}: the same text at another strength, a fade on the wrong frames)`);
  const colorWhy: string[] = [];
  for (const c of out.colors) {
    if (c.ref && !c.cand) colorWhy.push(`no ink in fill ${c.fill} where the reference has ${c.ref}`);
    else if (c.ref && c.cand && (c.diff as number) > TEXT_GATES.color) colorWhy.push(`fill ${c.fill} drawn ${c.cand} where the reference has ${c.ref} (${c.diff} levels; gate ${TEXT_GATES.color})`);
  }
  if (identity && agreement && agreement.colorOff > TEXT_GATES.colorOff) colorWhy.push(`${out.colorOff} of the core pixels in the worst em window are in another colour than the reference's there (gate ${TEXT_GATES.colorOff})`);
  if (colorWhy.length) {
    out.colorFail = true;
    why.push(`colour: ${colorWhy.join('; ')}`);
  }
  const ok = why.length === 0;
  const explained = ok && allow !== null && relaxedOk && !strictOk;
  if (explained) out.explained = true;
  const core = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if ((oa[i] && (ca.a[i] as number) > TEXT_CORE && (ca.res[i] as number) <= TEXT_RESIDUAL) || (ob[i] && (cb.a[i] as number) > TEXT_CORE && (cb.res[i] as number) <= TEXT_RESIDUAL)) core[i] = 1;
  }
  const r = Math.max(1, Math.round(scale));
  let n = 0;
  for (let j = 0; j < h; j++) {
    for (let k = 0; k < w; k++) {
      if (!field.mine[j * w + k]) continue;
      let hit = false;
      for (let dj = -r; dj <= r && !hit; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= h) continue;
        for (let dk = -r; dk <= r; dk++) {
          const kk = k + dk;
          if (kk >= 0 && kk < w && core[jj * w + kk]) {
            hit = true;
            break;
          }
        }
      }
      if (!hit) continue;
      const i = (y + j) * ref.width + (x + k);
      if (glyphs) glyphs[i] = 255;
      if (!ok || scoring[i]) continue;
      scoring[i] = 255;
      n++;
    }
  }
  // the window gate leaves out the predicted extra strip too, and only it: beyond the reference's ink edge on each allowed
  // side, as wide as the allowance, over the rows either image inks
  if (ok && allow && a.bbox && b.bbox) {
    const ry0 = Math.max(y, Math.min(a.bbox[1], b.bbox[1]) - r);
    const ry1 = Math.min(y + h, Math.max(a.bbox[3], b.bbox[3]) + r);
    const strips: [number, number][] = [];
    const reach = (e: number): number => Math.ceil((Math.abs(e) + TEXT_GATES.bbox * unit) * scale);
    if (allow.edges[2] !== 0) strips.push(allow.edges[2] > 0 ? [a.bbox[2], a.bbox[2] + reach(allow.edges[2])] : [a.bbox[2] - reach(allow.edges[2]), a.bbox[2]]);
    if (allow.edges[0] !== 0) strips.push(allow.edges[0] < 0 ? [a.bbox[0] - reach(allow.edges[0]), a.bbox[0]] : [a.bbox[0], a.bbox[0] + reach(allow.edges[0])]);
    for (const [sx0, sx1] of strips) {
      for (let yy = ry0; yy < ry1; yy++) {
        for (let xx = Math.max(x, sx0); xx < Math.min(x + w, sx1); xx++) {
          if (!field.mine[(yy - y) * w + (xx - x)]) continue;
          const i = yy * ref.width + xx;
          if (scoring[i]) continue;
          scoring[i] = 255;
          n++;
        }
      }
    }
  }
  out.excluded = n;
  if (leaf.gate === false) return { ...out, pass: null, note: `measured, not gated: ${leaf.gateNote ?? 'the backend shows this layer differently (BACKEND_CANNOT_SHOW warn)'}${ok ? '' : `; it would fail: ${why.join('; ')}`}` };
  out.pass = ok;
  if (!ok) out.note = why.join('; ');
  else if (explained && allow) out.note = `explained by FONT_METRICS_DIFFER (delta ${r3(allow.delta)} px)`;
  return out;
}

/**
 * Decision R3: what a predicted ink-width delta (comp px, installed face minus Figma) allows. `edges` is the expected move
 * of each ink-bbox edge (left, top, right, bottom): the whole delta on the edge away from the justification point (right
 * for left and justified text, left for right-aligned), half on each side for centred text, never on the anchor edge;
 * `shiftX` the expected horizontal whole-text move (half the delta away from the anchor, 0 for centred text). The gate is
 * then the strict one widened from 0 to that expected move. null without a prediction.
 */
export function fontAllowance(leaf: Pick<TextLeaf, 'fontDelta' | 'justify'>): { delta: number; edges: [number, number, number, number]; shiftX: number; side: string } | null {
  const d = leaf.fontDelta;
  if (typeof d !== 'number' || !Number.isFinite(d) || d === 0) return null;
  const j = leaf.justify ?? 0;
  if (j === 1) return { delta: d, edges: [-d, 0, 0, 0], shiftX: -d / 2, side: 'left edge' };
  if (j === 2) return { delta: d, edges: [-d / 2, 0, d / 2, 0], shiftX: 0, side: 'left and right edges (half each)' };
  return { delta: d, edges: [0, 0, d, 0], shiftX: d / 2, side: 'right edge' };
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
 * failed gate (12.5). COMPARE_RESAMPLED when --resample was used. `stage` is the calling command, and `hint` closes the
 * COMPARE_FAILED message when the caller, which holds the document, knows more about why this frame cannot match.
 */
export function compareReport(result: CompareResult, stage = 'render', hint = ''): ReportItem[] {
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
      item('error', 'COMPARE_FAILED', stage, `the compare failed its gates (${why.join('; ')}); diff.png shows where the images differ${hint}`, {
        data: { windowDiff: result.windowDiff, maxWindowDiff: result.maxWindowDiff, layers: failLayers.map((l) => l.id), leaves: failLeaves.map((g) => g.id), text: failText.map((t) => ({ id: t.id, reason: t.note })) },
      }),
    );
  }
  if (texts.length > 0 && result.text) {
    const passed = texts.filter((t) => t.pass === true);
    const excluded = texts.reduce((n, t) => n + t.excluded, 0);
    const g = result.text.gates;
    const explained = passed.filter((t) => t.explained);
    out.push(
      item('info', 'COMPARE_TEXT_GEOMETRY', stage, `${passed.length} of ${texts.length} text layer(s) pass on geometry (ink bbox ${g.bbox} px, whole-text shift ${g.shift} px, equal line count${g.color !== undefined ? `, ink-core colour ${g.color} levels` : ''}${g.localInk !== undefined ? `, ink ratio ${g.inkRatio}, local ink ${g.localInk}, colour position ${g.colorOff}, stray ink ${g.strayInk} px` : ''})${explained.length ? ` (${explained.map((t) => `${t.id} explained by FONT_METRICS_DIFFER (delta ${t.fontDelta} px)`).join(', ')})` : ''}${failText.length ? `, ${failText.length} fail` : ''}; the glyph pixels of the passing ones (${excluded} frame px) are excluded from the per-layer ratio and the window gate`, {
        data: { gates: g, pass: passed.map((t) => t.id), fail: failText.map((t) => t.id), unchecked: texts.filter((t) => t.pass === null).map((t) => t.id), excluded, ...(explained.length ? { explained: explained.map((t) => ({ id: t.id, fontDelta: t.fontDelta })) } : {}) },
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
    out.push(item('warn', 'COMPARE_GEOMETRY', stage, `layer ${g.id}: ${parts.join('; ')} (gate ${GEOMETRY_GATES.shape.centroid} px centroid, ${GEOMETRY_GATES.shape.edge} px edges)`, { at: g.id, data: g }));
  }
  for (const t of failText) {
    if (t.colorFail) {
      const bad = (t.colors ?? []).filter((c) => c.ref && (!c.cand || (c.diff as number) > TEXT_GATES.color));
      const place = (t.colorOff ?? 0) > TEXT_GATES.colorOff ? [`${t.colorOff} of the core pixels in the worst em window in another colour than the reference's there (gate ${TEXT_GATES.colorOff})`] : [];
      out.push(item('warn', 'COMPARE_TEXT_COLOR', stage, `text ${t.id}: ${[...bad.map((c) => (c.cand ? `fill ${c.fill} drawn ${c.cand}, the reference ${c.ref} (${c.diff} levels)` : `no ink in fill ${c.fill}, the reference draws ${c.ref}`)), ...place].join('; ')} (gate ${TEXT_GATES.color} levels on the ink core)`, { at: t.id, data: { colors: t.colors, colorOff: t.colorOff, gate: TEXT_GATES.color } }));
    }
    out.push(item('warn', 'COMPARE_GEOMETRY', stage, `text ${t.id}: ${t.note ?? 'geometry failed'} (text gates: ink bbox ${TEXT_GATES.bbox} px, whole-text shift ${TEXT_GATES.shift} px, equal line count, ink-core colour ${TEXT_GATES.color} levels, and against an AE frame ink ratio ${TEXT_GATES.inkRatio}, local ink ${TEXT_GATES.localInk}, colour position ${TEXT_GATES.colorOff}, stray ink ${TEXT_GATES.strayInk} px; its pixels stay in the scores)`, { at: t.id, data: { ...t, text: true } }));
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
