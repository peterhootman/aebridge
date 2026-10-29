// The raster module (ARCHITECTURE section 4 raster row): rasterizePaint(paint, path, size, scale) plus the types
// and helpers the plan and import stages use around it (rectPath for a plain box, gradientMatrix and sampleStops
// for tests and previews of the same math).
export { rasterizePaint, rectPath, gradientMatrix, sampleStops, RasterError } from './raster.ts';
export type { PngBuffer, RasterOptions, FigmaPaintLike, FigmaColorStop, RgbaColor } from './raster.ts';
