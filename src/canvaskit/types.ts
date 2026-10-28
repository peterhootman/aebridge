// Minimal typings for the slice of CanvasKit 0.42.0 the bridge calls. canvaskit-wasm is vendored under
// dist/vendor (no npm package, so no bundled .d.ts); these mirror the upstream canvaskit-wasm/types for the
// members used by src/canvaskit, src/raster and src/render. Members not listed are reachable through the
// index signature as unknown, so a new call site adds a typed member here rather than casting.

export interface EmbindObject {
  delete(): void;
  isDeleted(): boolean;
}

/** A WASM-heap allocation from CanvasKit.Malloc; freed with CanvasKit.Free. */
export interface MallocObj {
  readonly length: number;
  readonly byteOffset: number;
  toTypedArray(): Uint8Array;
  subarray(start: number, end: number): Uint8Array;
}

export type Color = Float32Array;
export type Rect = Float32Array;

export interface ImageInfo {
  width: number;
  height: number;
  colorType: unknown;
  alphaType: unknown;
  colorSpace: unknown;
}

export interface SkImage extends EmbindObject {
  width(): number;
  height(): number;
  encodeToBytes(format?: unknown, quality?: number): Uint8Array | null;
}

export interface SkCanvas {
  clear(color: Color): void;
  save(): number;
  restore(): void;
  scale(sx: number, sy: number): void;
  translate(dx: number, dy: number): void;
  drawPaint(paint: unknown): void;
  drawPath(path: unknown, paint: unknown): void;
  drawRect(rect: Rect, paint: unknown): void;
  drawImage(image: SkImage, left: number, top: number, paint?: unknown): void;
}

export interface SkSurface extends EmbindObject {
  width(): number;
  height(): number;
  getCanvas(): SkCanvas;
  flush(): void;
  makeImageSnapshot(bounds?: Rect | number[]): SkImage;
}

/** A Skottie animation created by MakeManagedAnimation. */
export interface ManagedAnimation extends EmbindObject {
  /** [width, height] as a Float32Array(2), not an object. */
  size(): Float32Array;
  fps(): number;
  duration(): number;
  version(): string;
  seekFrame(frame: number, damageRect?: Rect): Rect;
  seek(t: number, damageRect?: Rect): Rect;
  render(canvas: SkCanvas, dstRect?: Rect): void;
}

export interface ShaderFactory {
  MakeLinearGradient(start: number[], end: number[], colors: Float32Array | number[][], pos: number[] | null, mode: unknown, localMatrix?: unknown, flags?: number): EmbindObject;
  MakeRadialGradient(center: number[], radius: number, colors: Float32Array | number[][], pos: number[] | null, mode: unknown, localMatrix?: unknown, flags?: number): EmbindObject;
  MakeSweepGradient(cx: number, cy: number, colors: Float32Array | number[][], pos: number[] | null, mode: unknown, localMatrix?: unknown, flags?: number, startAngle?: number, endAngle?: number): EmbindObject;
  MakeTwoPointConicalGradient(start: number[], startRadius: number, end: number[], endRadius: number, colors: Float32Array | number[][], pos: number[] | null, mode: unknown, localMatrix?: unknown, flags?: number): EmbindObject;
  [extra: string]: unknown;
}

export interface CanvasKit {
  MakeManagedAnimation(json: string, assets?: Record<string, ArrayBuffer | Uint8Array>, filterPrefix?: string, soundMap?: unknown, logger?: unknown): ManagedAnimation | null;
  MakeRasterDirectSurface(info: ImageInfo, pixels: MallocObj, bytesPerRow: number): SkSurface | null;
  MakeSurface(width: number, height: number): SkSurface | null;
  Malloc(typedArray: Uint8ArrayConstructor | Float32ArrayConstructor, length: number): MallocObj;
  Free(m: MallocObj): void;
  LTRBRect(left: number, top: number, right: number, bottom: number): Rect;
  XYWHRect(x: number, y: number, width: number, height: number): Rect;
  Color4f(r: number, g: number, b: number, a?: number): Color;
  TRANSPARENT: Color;
  BLACK: Color;
  WHITE: Color;
  ColorType: { RGBA_8888: unknown; BGRA_8888: unknown; [extra: string]: unknown };
  AlphaType: { Opaque: unknown; Premul: unknown; Unpremul: unknown };
  ColorSpace: { SRGB: unknown; DISPLAY_P3: unknown; [extra: string]: unknown };
  ImageFormat: { PNG: unknown; JPEG: unknown; WEBP: unknown };
  TileMode: { Clamp: unknown; Repeat: unknown; Mirror: unknown; Decal: unknown };
  Shader: ShaderFactory;
  [extra: string]: unknown;
}

export interface CanvasKitInitOptions {
  locateFile?: (file: string, prefix?: string) => string;
}

export type CanvasKitInit = (options?: CanvasKitInitOptions) => Promise<CanvasKit>;
