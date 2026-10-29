// Local rasterization of paints After Effects cannot represent (ARCHITECTURE decision 7, section 4 raster row):
// angular gradients through CanvasKit's MakeSweepGradient, diamond gradients computed per pixel (Skia has no
// diamond shader), linear, radial, solid and image paints for paint stacks that are rasterized whole (the
// `frameFootage` plate of 10.22), and the pattern fallbacks (IMAGE paints in TILE mode, PATTERN paints from a
// supplied tile), all clipped by the node's geometry with anti-aliasing. Zero Figma budget is spent.
//
// Coordinates: `path` and `size` are in node units (layer-local, origin at the node's top-left); the PNG is
// ceil(size * scale) pixels. Paints use the FigmaScene shapes (src/figma/scene.schema.json): gradient handles are
// normalized to the node size, handle 0 the origin, handle 1 the x axis end, handle 2 the y axis end, so one
// affine map from gradient space (origin h0, x toward h1, y toward h2) covers every gradient type: linear
// t = gx, radial t = |g|, angular t = angle from the +x axis clockwise / 360 (screen space, y down), diamond
// t = |gx| + |gy| (the four-quadrant construction Figma's own CSS export uses). Colors interpolate in straight
// (unpremultiplied) sRGB, Skia's default.
import { createRasterSurface, loadCanvasKit } from '../canvaskit/index.ts';
import type { CanvasKit, SkCanvas } from '../canvaskit/index.ts';
import type { BezierPath, ReportItem, Vec2 } from '../ir/types.ts';

export type PngBuffer = Uint8Array;

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

export interface FigmaColorStop {
  position: number;
  color: RgbaColor;
}

export interface FigmaPaintLike {
  type: string;
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  color?: RgbaColor;
  gradientHandlePositions?: { x: number; y: number }[];
  gradientStops?: FigmaColorStop[];
  scaleMode?: 'FILL' | 'FIT' | 'TILE' | 'STRETCH';
  imageRef?: string;
  imageHash?: string;
  imageTransform?: number[][];
  scalingFactor?: number;
  rotation?: number;
  sourceNodeId?: string;
  tileType?: 'RECTANGULAR' | 'HORIZONTAL_HEXAGONAL' | 'VERTICAL_HEXAGONAL';
  spacing?: { x: number; y: number };
  horizontalAlignment?: 'START' | 'CENTER' | 'END';
  verticalAlignment?: 'START' | 'CENTER' | 'END';
  [extra: string]: unknown;
}

export interface RasterOptions {
  /** 'nonzero' (default) or 'evenodd', the node's winding rule. */
  fillRule?: 'nonzero' | 'evenodd';
  /** Encoded image bytes keyed by imageRef (REST) or imageHash (MCP dump). */
  images?: Record<string, Uint8Array>;
  /** A PATTERN paint's source node rendered as PNG, keyed by sourceNodeId, with that node's size in node units. */
  patternTiles?: Record<string, { png: Uint8Array; size: Vec2 }>;
  /** Receives RASTER_* report items (missing image or tile, unsupported paint or blend mode, degenerate gradient). */
  report?: ReportItem[];
}

export class RasterError extends Error {
  code: 'RASTER_INVALID_INPUT';
  constructor(message: string) {
    super(message);
    this.name = 'RasterError';
    this.code = 'RASTER_INVALID_INPUT';
  }
}

function item(level: ReportItem['level'], code: string, message: string, data?: unknown): ReportItem {
  const out: ReportItem = { level, code, stage: 'raster', message };
  if (data !== undefined) out.data = data;
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Affine helpers. A Mat is [a, b, c, d, e, f] with x' = a x + c y + e, y' = b x + d y + f.
// ---------------------------------------------------------------------------------------------------------------

type Mat = [number, number, number, number, number, number];

function mul(m: Mat, n: Mat): Mat {
  return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
}

function invert(m: Mat): Mat | null {
  const det = m[0] * m[3] - m[1] * m[2];
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

/** CanvasKit's 3x3 row-major matrix. */
function toSk(m: Mat): number[] {
  return [m[0], m[2], m[4], m[1], m[3], m[5], 0, 0, 1];
}

const scaleMat = (sx: number, sy: number): Mat => [sx, 0, 0, sy, 0, 0];
const translateMat = (tx: number, ty: number): Mat => [1, 0, 0, 1, tx, ty];

/** Gradient space to device pixels: origin at handle 0, x toward handle 1, y toward handle 2. */
export function gradientMatrix(handles: { x: number; y: number }[], size: Vec2, scale: number): Mat {
  const h0 = handles[0] ?? { x: 0.5, y: 0.5 };
  const h1 = handles[1] ?? { x: 1, y: 0.5 };
  const h2 = handles[2] ?? { x: h0.x - (h1.y - h0.y) * (size[1] ? size[0] / size[1] : 1), y: h0.y + (h1.x - h0.x) * (size[0] ? size[1] / size[0] : 1) };
  const sx = size[0] * scale;
  const sy = size[1] * scale;
  return [(h1.x - h0.x) * sx, (h1.y - h0.y) * sy, (h2.x - h0.x) * sx, (h2.y - h0.y) * sy, h0.x * sx, h0.y * sy];
}

// ---------------------------------------------------------------------------------------------------------------
// Stops
// ---------------------------------------------------------------------------------------------------------------

interface Stop {
  t: number;
  c: [number, number, number, number]; // straight RGBA 0..1
}

function stopsOf(paint: FigmaPaintLike): Stop[] {
  const op = paint.opacity ?? 1;
  const stops = (paint.gradientStops ?? [])
    .map((s) => ({ t: Math.min(1, Math.max(0, s.position)), c: [s.color.r, s.color.g, s.color.b, (s.color.a ?? 1) * op] as [number, number, number, number] }))
    .sort((a, b) => a.t - b.t);
  return stops.length ? stops : [{ t: 0, c: [0, 0, 0, 0] }];
}

/** The straight RGBA (0..1) of a stop list at t, linear between stops, clamped at the ends. */
export function sampleStops(stops: Stop[], t: number): [number, number, number, number] {
  const first = stops[0] as Stop;
  const last = stops[stops.length - 1] as Stop;
  if (t <= first.t) return first.c;
  if (t >= last.t) return last.c;
  for (let i = 1; i < stops.length; i++) {
    const b = stops[i] as Stop;
    if (t <= b.t) {
      const a = stops[i - 1] as Stop;
      const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0;
      return [a.c[0] + (b.c[0] - a.c[0]) * f, a.c[1] + (b.c[1] - a.c[1]) * f, a.c[2] + (b.c[2] - a.c[2]) * f, a.c[3] + (b.c[3] - a.c[3]) * f];
    }
  }
  return last.c;
}

// ---------------------------------------------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------------------------------------------

interface SkPathLike {
  setFillType(t: unknown): unknown;
  delete(): void;
}

/** Builds one Skia path from the BezierPath list in device pixels through Path.MakeFromCmds (Path is immutable in 0.42). */
function buildPath(ck: CanvasKit, paths: BezierPath[], scale: number, fillRule: 'nonzero' | 'evenodd'): SkPathLike {
  const verbs = ck as unknown as { MOVE_VERB: number; LINE_VERB: number; CUBIC_VERB: number; CLOSE_VERB: number };
  const cmds: number[] = [];
  for (const bp of paths) {
    const n = bp.v.length;
    if (n === 0) continue;
    const pt = (k: number): Vec2 => bp.v[k] as Vec2;
    const v0 = pt(0);
    cmds.push(verbs.MOVE_VERB, v0[0] * scale, v0[1] * scale);
    const segs = bp.closed ? n : n - 1;
    for (let k = 0; k < segs; k++) {
      const a = pt(k);
      const j = (k + 1) % n;
      const b = pt(j);
      const o = (bp.o[k] ?? [0, 0]) as Vec2;
      const i = (bp.i[j] ?? [0, 0]) as Vec2;
      if (o[0] === 0 && o[1] === 0 && i[0] === 0 && i[1] === 0) cmds.push(verbs.LINE_VERB, b[0] * scale, b[1] * scale);
      else cmds.push(verbs.CUBIC_VERB, (a[0] + o[0]) * scale, (a[1] + o[1]) * scale, (b[0] + i[0]) * scale, (b[1] + i[1]) * scale, b[0] * scale, b[1] * scale);
    }
    if (bp.closed) cmds.push(verbs.CLOSE_VERB);
  }
  const Path = ck.Path as unknown as { MakeFromCmds(cmds: number[]): SkPathLike | null };
  const p = Path.MakeFromCmds(cmds);
  if (!p) throw new RasterError('CanvasKit could not build the clip path');
  const ft = ck.FillType as { Winding: unknown; EvenOdd: unknown };
  p.setFillType(fillRule === 'evenodd' ? ft.EvenOdd : ft.Winding);
  return p;
}

/** A rectangle path of the node's size, for callers that rasterize a plain box. */
export function rectPath(size: Vec2): BezierPath {
  return { closed: true, v: [[0, 0], [size[0], 0], [size[0], size[1]], [0, size[1]]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] };
}

// ---------------------------------------------------------------------------------------------------------------
// Drawing
// ---------------------------------------------------------------------------------------------------------------

interface SkPaintLike {
  setAntiAlias(aa: boolean): void;
  setShader(s: unknown): void;
  setColor(c: Float32Array): void;
  setBlendMode(m: unknown): void;
  setAlphaf(a: number): void;
  delete(): void;
}

interface SkImageLike {
  width(): number;
  height(): number;
  makeShaderOptions(tx: unknown, ty: unknown, fm: unknown, mm: unknown, localMatrix?: number[]): { delete(): void };
  delete(): void;
}

const BLEND: Record<string, string> = {
  NORMAL: 'SrcOver',
  PASS_THROUGH: 'SrcOver',
  DARKEN: 'Darken',
  MULTIPLY: 'Multiply',
  COLOR_BURN: 'ColorBurn',
  LIGHTEN: 'Lighten',
  SCREEN: 'Screen',
  LINEAR_DODGE: 'Plus',
  COLOR_DODGE: 'ColorDodge',
  OVERLAY: 'Overlay',
  SOFT_LIGHT: 'SoftLight',
  HARD_LIGHT: 'HardLight',
  DIFFERENCE: 'Difference',
  EXCLUSION: 'Exclusion',
  HUE: 'Hue',
  SATURATION: 'Saturation',
  COLOR: 'Color',
  LUMINOSITY: 'Luminosity',
};

function newPaint(ck: CanvasKit, paint: FigmaPaintLike, report: ReportItem[]): SkPaintLike {
  const Paint = ck.Paint as unknown as new () => SkPaintLike;
  const p = new Paint();
  p.setAntiAlias(true);
  const modes = ck.BlendMode as Record<string, unknown>;
  const name = paint.blendMode ? BLEND[paint.blendMode] : 'SrcOver';
  if (paint.blendMode && !name) report.push(item('warn', 'RASTER_BLEND_UNSUPPORTED', `blend mode ${paint.blendMode} has no Skia equivalent; drawn as NORMAL`));
  p.setBlendMode(modes[name ?? 'SrcOver'] ?? modes.SrcOver);
  return p;
}

/** Stop colors flattened to one Float32Array (r, g, b, a per stop), CanvasKit's InputFlattenedColorArray. */
function colorList(stops: Stop[]): Float32Array {
  const out = new Float32Array(stops.length * 4);
  stops.forEach((s, i) => out.set(s.c, i * 4));
  return out;
}

function drawShaderPaint(ck: CanvasKit, canvas: SkCanvas, paint: FigmaPaintLike, shader: { delete(): void }, report: ReportItem[]): void {
  const p = newPaint(ck, paint, report);
  p.setShader(shader);
  canvas.drawPaint(p);
  p.delete();
  shader.delete();
}

function drawGradient(ck: CanvasKit, canvas: SkCanvas, paint: FigmaPaintLike, size: Vec2, scale: number, W: number, H: number, report: ReportItem[]): void {
  const stops = stopsOf(paint);
  const m = gradientMatrix(paint.gradientHandlePositions ?? [], size, scale);
  const inv = invert(m);
  if (!inv) {
    report.push(item('warn', 'RASTER_GRADIENT_DEGENERATE', `${paint.type} handles are collinear; filled with the last stop color`));
    const p = newPaint(ck, paint, report);
    const c = (stops[stops.length - 1] as Stop).c;
    p.setColor(Float32Array.of(c[0], c[1], c[2], c[3]));
    canvas.drawPaint(p);
    p.delete();
    return;
  }
  const colors = colorList(stops);
  const pos = stops.map((s) => s.t);
  const clamp = (ck.TileMode as { Clamp: unknown }).Clamp;
  const local = toSk(m);
  const S = ck.Shader;
  if (paint.type === 'GRADIENT_LINEAR') drawShaderPaint(ck, canvas, paint, S.MakeLinearGradient([0, 0], [1, 0], colors, pos, clamp, local, 0), report);
  else if (paint.type === 'GRADIENT_RADIAL') drawShaderPaint(ck, canvas, paint, S.MakeRadialGradient([0, 0], 1, colors, pos, clamp, local, 0), report);
  else if (paint.type === 'GRADIENT_ANGULAR') drawShaderPaint(ck, canvas, paint, S.MakeSweepGradient(0, 0, colors, pos, clamp, local, 0, 0, 360), report);
  else drawDiamond(ck, canvas, paint, stops, inv, W, H, report);
}

/** Diamond: t = |gx| + |gy| per device pixel center, written into an image and drawn through the clip. */
function drawDiamond(ck: CanvasKit, canvas: SkCanvas, paint: FigmaPaintLike, stops: Stop[], inv: Mat, W: number, H: number, report: ReportItem[]): void {
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const dx = x + 0.5;
      const dy = y + 0.5;
      const gx = inv[0] * dx + inv[2] * dy + inv[4];
      const gy = inv[1] * dx + inv[3] * dy + inv[5];
      const c = sampleStops(stops, Math.abs(gx) + Math.abs(gy));
      const o = (y * W + x) * 4;
      px[o] = Math.round(c[0] * 255);
      px[o + 1] = Math.round(c[1] * 255);
      px[o + 2] = Math.round(c[2] * 255);
      px[o + 3] = Math.round(c[3] * 255);
    }
  }
  drawPixels(ck, canvas, paint, px, W, H, report);
}

function drawPixels(ck: CanvasKit, canvas: SkCanvas, paint: FigmaPaintLike, px: Uint8Array, W: number, H: number, report: ReportItem[]): void {
  const makeImage = ck.MakeImage as (info: unknown, bytes: Uint8Array, rowBytes: number) => SkImageLike | null;
  const img = makeImage({ width: W, height: H, alphaType: ck.AlphaType.Unpremul, colorType: ck.ColorType.RGBA_8888, colorSpace: ck.ColorSpace.SRGB }, px, W * 4);
  if (!img) throw new RasterError(`CanvasKit could not wrap a ${W}x${H} pixel buffer`);
  const p = newPaint(ck, paint, report);
  canvas.drawImage(img as never, 0, 0, p);
  p.delete();
  img.delete();
}

function decodeImage(ck: CanvasKit, bytes: Uint8Array): SkImageLike | null {
  const f = ck.MakeImageFromEncoded as (b: Uint8Array) => SkImageLike | null;
  return f(bytes);
}

/** A neutral hatch for paints whose bytes are missing, so the gap is visible rather than silently empty. */
function drawPlaceholder(ck: CanvasKit, canvas: SkCanvas, W: number, H: number, report: ReportItem[]): void {
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const v = ((x + y) >> 3) & 1 ? 200 : 160;
      const o = (y * W + x) * 4;
      px[o] = v;
      px[o + 1] = v;
      px[o + 2] = v;
      px[o + 3] = 255;
    }
  }
  drawPixels(ck, canvas, { type: 'PLACEHOLDER' }, px, W, H, report);
}

function rotationMat(deg: number, w: number, h: number): { m: Mat; w: number; h: number } {
  const q = ((Math.round((deg || 0) / 90) % 4) + 4) % 4;
  if (q === 0) return { m: [1, 0, 0, 1, 0, 0], w, h };
  if (q === 1) return { m: [0, 1, -1, 0, h, 0], w: h, h: w };
  if (q === 2) return { m: [-1, 0, 0, -1, w, h], w, h };
  return { m: [0, -1, 1, 0, 0, w], w: h, h: w };
}

function drawImagePaint(ck: CanvasKit, canvas: SkCanvas, paint: FigmaPaintLike, size: Vec2, scale: number, W: number, H: number, opts: RasterOptions, report: ReportItem[]): void {
  const key = paint.imageRef ?? paint.imageHash ?? '';
  const bytes = opts.images?.[key];
  const img = bytes ? decodeImage(ck, bytes) : null;
  if (!img) {
    report.push(item('warn', 'RASTER_IMAGE_MISSING', `image ${key || '(no imageRef)'} was ${bytes ? 'not decodable' : 'not supplied'}; a placeholder hatch was drawn`, { imageRef: key }));
    drawPlaceholder(ck, canvas, W, H, report);
    return;
  }
  const iw = img.width();
  const ih = img.height();
  const mode = paint.scaleMode ?? 'FILL';
  const TM = ck.TileMode as { Repeat: unknown };
  const FM = ck.FilterMode as { Linear: unknown };
  const MM = ck.MipmapMode as { None: unknown };
  let local: Mat;
  if (mode === 'TILE') {
    const k = paint.scalingFactor && paint.scalingFactor > 0 ? paint.scalingFactor : 1;
    local = mul(scaleMat(scale, scale), scaleMat(k, k));
  } else if (mode === 'STRETCH') {
    // imageTransform maps node-normalized coordinates to image-normalized ones (Figma's crop convention; the
    // direction is checked by fixture F1, section 16)
    const t = paint.imageTransform;
    const T: Mat = t && t.length >= 2 ? [t[0]?.[0] ?? 1, t[1]?.[0] ?? 0, t[0]?.[1] ?? 0, t[1]?.[1] ?? 1, t[0]?.[2] ?? 0, t[1]?.[2] ?? 0] : [1, 0, 0, 1, 0, 0];
    const Ti = invert(T) ?? [1, 0, 0, 1, 0, 0];
    local = mul(scaleMat(size[0] * scale, size[1] * scale), mul(Ti, scaleMat(1 / iw, 1 / ih)));
  } else {
    const rot = rotationMat(paint.rotation ?? 0, iw, ih);
    const s = mode === 'FIT' ? Math.min(size[0] / rot.w, size[1] / rot.h) : Math.max(size[0] / rot.w, size[1] / rot.h);
    const dx = (size[0] - rot.w * s) / 2;
    const dy = (size[1] - rot.h * s) / 2;
    local = mul(scaleMat(scale, scale), mul(translateMat(dx, dy), mul(scaleMat(s, s), rot.m)));
  }
  const op = paint.opacity ?? 1;
  const p = newPaint(ck, paint, report);
  if (op < 1) p.setAlphaf(op);
  if (mode === 'TILE') {
    const shader = img.makeShaderOptions(TM.Repeat, TM.Repeat, FM.Linear, MM.None, toSk(local));
    p.setShader(shader);
    canvas.drawPaint(p);
    shader.delete();
  } else {
    // the image as one rect under the placement matrix: edges stay geometric (anti-aliased by coverage), never
    // faded by filtering against transparent texels outside the image
    const c = canvas as SkCanvas & { concat(m: number[]): void; drawImageRectOptions(img: unknown, src: Float32Array, dst: Float32Array, fm: unknown, mm: unknown, paint: unknown): void };
    c.save();
    c.concat(toSk(local));
    c.drawImageRectOptions(img, ck.XYWHRect(0, 0, iw, ih), ck.XYWHRect(0, 0, iw, ih), FM.Linear, MM.None, p);
    c.restore();
  }
  p.delete();
  img.delete();
}

function drawPattern(ck: CanvasKit, canvas: SkCanvas, paint: FigmaPaintLike, size: Vec2, scale: number, W: number, H: number, opts: RasterOptions, report: ReportItem[]): void {
  const id = paint.sourceNodeId ?? '';
  const src = opts.patternTiles?.[id];
  const img = src ? decodeImage(ck, src.png) : null;
  if (!src || !img) {
    report.push(item('warn', 'RASTER_PATTERN_PLACEHOLDER', `pattern source ${id || '(none)'} was ${src ? 'not decodable' : 'not supplied'}; a placeholder hatch was drawn (export the source node and pass it as a pattern tile)`, { sourceNodeId: id }));
    drawPlaceholder(ck, canvas, W, H, report);
    return;
  }
  // Tile pitch in node units: the source size times scalingFactor, plus spacing (taken as node units; the unit
  // of Figma's spacing vector is unverified).
  const k = paint.scalingFactor && paint.scalingFactor > 0 ? paint.scalingFactor : 1;
  const tw = src.size[0] * k;
  const th = src.size[1] * k;
  if (!(tw > 0 && th > 0)) throw new RasterError(`pattern tile ${id} has an empty size`);
  const px = tw + (paint.spacing?.x ?? 0);
  const py = th + (paint.spacing?.y ?? 0);
  const align = (a: string | undefined, span: number, t: number, pitch: number): number => {
    const start = a === 'CENTER' ? (span - t) / 2 : a === 'END' ? span - t : 0;
    return start - Math.ceil(start / pitch) * pitch;
  };
  const x0 = align(paint.horizontalAlignment, size[0], tw, px);
  const y0 = align(paint.verticalAlignment, size[1], th, py);
  const hexH = paint.tileType === 'HORIZONTAL_HEXAGONAL';
  const hexV = paint.tileType === 'VERTICAL_HEXAGONAL';
  const p = newPaint(ck, paint, report);
  if ((paint.opacity ?? 1) < 1) p.setAlphaf(paint.opacity ?? 1);
  const c = canvas as SkCanvas & { drawImageRectOptions(img: unknown, src: Float32Array, dst: Float32Array, fm: unknown, mm: unknown, paint: unknown): void };
  const FM = ck.FilterMode as { Linear: unknown };
  const MM = ck.MipmapMode as { None: unknown };
  const srcRect = ck.XYWHRect(0, 0, img.width(), img.height());
  let row = 0;
  for (let y = y0 - py; y < size[1] + py; y += py, row++) {
    let col = 0;
    for (let x = x0 - px; x < size[0] + px; x += px, col++) {
      const ox = hexH && row % 2 ? px / 2 : 0;
      const oy = hexV && col % 2 ? py / 2 : 0;
      c.drawImageRectOptions(img, srcRect, ck.XYWHRect((x + ox) * scale, (y + oy) * scale, tw * scale, th * scale), FM.Linear, MM.None, p);
    }
  }
  p.delete();
  img.delete();
}

function drawOne(ck: CanvasKit, canvas: SkCanvas, paint: FigmaPaintLike, size: Vec2, scale: number, W: number, H: number, opts: RasterOptions, report: ReportItem[]): void {
  if (!paint || paint.visible === false) return;
  switch (paint.type) {
    case 'SOLID': {
      const c = paint.color ?? { r: 0, g: 0, b: 0, a: 1 };
      const p = newPaint(ck, paint, report);
      p.setColor(Float32Array.of(c.r, c.g, c.b, (c.a ?? 1) * (paint.opacity ?? 1)));
      canvas.drawPaint(p);
      p.delete();
      return;
    }
    case 'GRADIENT_LINEAR':
    case 'GRADIENT_RADIAL':
    case 'GRADIENT_ANGULAR':
    case 'GRADIENT_DIAMOND':
      drawGradient(ck, canvas, paint, size, scale, W, H, report);
      return;
    case 'IMAGE':
      drawImagePaint(ck, canvas, paint, size, scale, W, H, opts, report);
      return;
    case 'PATTERN':
      drawPattern(ck, canvas, paint, size, scale, W, H, opts, report);
      return;
    default:
      report.push(item('warn', 'RASTER_PAINT_UNSUPPORTED', `paint type ${String(paint.type)} cannot be rasterized; skipped`, { type: paint.type }));
  }
}

/**
 * Rasterizes one paint, or a paint stack bottom first (Figma's fills order), into a PNG of ceil(size * scale)
 * pixels clipped by `path` (one BezierPath or the node's compound list) with anti-aliasing. Transparent outside.
 */
export async function rasterizePaint(
  paint: FigmaPaintLike | FigmaPaintLike[] | unknown,
  path: BezierPath | BezierPath[],
  size: Vec2,
  scale: number,
  opts: RasterOptions = {},
): Promise<PngBuffer> {
  if (!Array.isArray(size) || !(size[0] > 0) || !(size[1] > 0)) throw new RasterError(`size ${JSON.stringify(size)} must be two positive numbers`);
  if (!(scale > 0) || !Number.isFinite(scale)) throw new RasterError(`scale ${scale} must be a positive number`);
  const paths = Array.isArray(path) ? path : [path];
  for (const p of paths) {
    if (!p || !Array.isArray(p.v) || !Array.isArray(p.i) || !Array.isArray(p.o) || p.v.length !== p.i.length || p.v.length !== p.o.length) {
      throw new RasterError('every path needs v, i and o arrays of equal length');
    }
  }
  const paints = (Array.isArray(paint) ? paint : [paint]) as FigmaPaintLike[];
  const report = opts.report ?? [];
  const ck = await loadCanvasKit();
  const W = Math.max(1, Math.ceil(size[0] * scale));
  const H = Math.max(1, Math.ceil(size[1] * scale));
  const surface = createRasterSurface(ck, W, H);
  const skPath = buildPath(ck, paths, scale, opts.fillRule ?? 'nonzero');
  try {
    surface.clear();
    const canvas = surface.canvas as SkCanvas & { clipPath(p: unknown, op: unknown, aa: boolean): void };
    canvas.save();
    canvas.clipPath(skPath, (ck.ClipOp as { Intersect: unknown }).Intersect, true);
    for (const p of paints) drawOne(ck, canvas, p, size, scale, W, H, opts, report);
    canvas.restore();
    return surface.toPng();
  } finally {
    skPath.delete();
    surface.dispose();
  }
}
