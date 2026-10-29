// The lottie module contract (ARCHITECTURE.md section 4, lottie row): importLottie, project, glyphs, fidelity. Extra exports
// other modules use:
//   - importLottieWithFiles: importLottie plus the decoded embedded images, for `aeb import lottie` to write beside the IR
//   - scanFeatures, loadFidelityTable, renderFidelityMarkdown: the support matrix in docs/fidelity.json, for render.pickBackend
//     and the fidelity.md writer
//   - buildGlyphs, lottieFontNames, openRenderFont: chars[] with what the projection reports about them, and the fName /
//     fFamily / fStyle the projection writes per FontRef (the render module registers native font bytes under fName)
//   - PROBES, runProbes: the backend probes behind the measured cells of docs/fidelity.json, for other backends
//   - flattenStops: IR gradient stops as Lottie's flat array
export { importLottie, importLottieWithFiles, mapAnimated } from './import.ts';
export { project, flattenStops, GLYPH_MARKER_COMP, LOTTIE_VERSION } from './project.ts';
export { glyphs, buildGlyphs, lottieFontNames, openRenderFont, faceAscent, charFor, charsUsed, glyphContours } from './glyphs.ts';
export type { GlyphBuild, LottieFontNames } from './glyphs.ts';
export { fidelity, scanFeatures, loadFidelityTable, renderFidelityMarkdown, BACKENDS } from './fidelity.ts';
export type { FidelityTable, FidelityFeature, FidelityCell, SupportLevel, Occurrence, AcceptanceRow } from './fidelity.ts';
export { PROBES, runProbes } from './probes.ts';
export type { Probe, ProbeResult, ProbeContext, RenderFn, Frame, Pixel } from './probes.ts';
export { LottieError, BACKEND_CANNOT_SHOW } from './report.ts';
export type { LottieErrorCode } from './report.ts';
export type * from './types.ts';
