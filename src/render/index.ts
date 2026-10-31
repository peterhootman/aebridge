// The render module (ARCHITECTURE section 4 render row, section 8, recipe 12.7). Contract exports: renderFrames,
// pickBackend, compare, sheet, gif, previewHtml, serve. The rest are exported for the CLI (render, preview,
// verify) and evidence ingest: mp4, the manifest and sampling helpers, compareReport, the backend availability
// check, PNG helpers and the error classes.
export { renderFrames, collectFrames, renderManifest, sampleFrames } from './frames.ts';
export { pickBackend, backendAvailability, builtinFidelity } from './backend.ts';
export type { BackendAvailability } from './backend.ts';
export { compare, compareReport, scaleRect, maxWindowCount, leafGeometry, textVerdict, GEOMETRY_GATES, TEXT_GATES, PIXELMATCH_VERSION, ODIFF_VERSION } from './compare.ts';
export { fitBoxText, lottieWebLines, TEXT_FIT_MAX, TEXT_FIT_STEP } from './text-fit.ts';
export { sheet, frameLabel, fpsLabel } from './sheet.ts';
export { gif } from './gif.ts';
export { mp4, findFfmpeg, holds } from './mp4.ts';
export { activeAt, documentAt, growRect, leafAtFrame, movesAt, nestedFrame, textAtFrame } from './motion-rects.ts';
export type { TextAtFrame } from './motion-rects.ts';
export { previewHtml, layerTree, escapeHtml } from './preview.ts';
export { serve, resolveUnder } from './serve.ts';
export type { Served } from './serve.ts';
export { planFonts, scanFeatures, parseLottie, walkLayers, firstFamily } from './lottie-scan.ts';
export type { FontPlan, FaceResolution, FeatureScan } from './lottie-scan.ts';
export { RenderError, CompareError, errorItem } from './errors.ts';
export { decodePng, encodePng, compositeOver, boxResample } from './pixels.ts';
export type { Bitmap } from './pixels.ts';
export { scriptJson, scriptSource, dataUrl } from './assets.ts';
export { CANVASKIT_ENGINE, canvasKitDocument } from './backends/canvaskit.ts';
export { openBrowser } from './backends/browser.ts';
export type { BrowserSession } from './backends/browser.ts';
export type {
  BackendName, BackendPref, LottieDoc, LottieLayer, LottieAsset, LottieFontFace, RenderOptions, RenderedFrame, RenderStream,
  FidelityFn, RenderManifest, CompareOptions, SheetFrame, SheetOptions, SheetResult, GifOptions, Mp4Options, Mp4Result, PreviewOptions,
} from './types.ts';
