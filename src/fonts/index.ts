// The fonts module contract (ARCHITECTURE.md section 4, fonts row): buildIndex, match, fallback, metrics,
// figmaBaselines, aeFirstBaseline, styleKey, doctor. Extra exports other modules need:
//   - renderFonts / renderFont: the RenderFont records the render module consumes (section 8), one face per record
//   - openFace: a fontkit face with its variation applied, for the lottie module's chars[] generation
//   - predictLines: the fontkit line-wrap prediction the figma importer compares with Figma's line count
//     (TEXT_REFLOW_RISK) and feeds to figmaBaselines for fixed boxes
//   - lineInk / fontVersion: the ink extent of a laid-out line and the face's version string, for the importer's
//     prediction of a face that sets a text wider or narrower than Figma did (FONT_METRICS_DIFFER, 10.13)
//   - buildMismatch, knownBuild, buildFix: the table of the builds Figma uses, for `aeb fonts doctor` and the guidance of
//     FONT_METRICS_DIFFER (Figma's Inter is 3.19)
//   - matchDetail, toQuery, candidatesFor: the matcher's explanation, for `aeb fonts doctor` and the importer
//   - defaultIndex: this machine's index, built once per process
export { buildIndex, defaultIndex, resetDefaultIndex, defaultCacheFile, describeFaces } from './scan.ts';
export type { BuildIndexOptions, FontIndexEx, IndexedFace, IndexedInstance } from './scan.ts';
export { fontDirs, windowsRegistryFonts, parseRegistryOutput } from './dirs.ts';
export type { FontDir, DirOptions } from './dirs.ts';
export { match, matchDetail, fallback, fallbackFace, toQuery, candidatesFor, styleForWeight } from './match.ts';
export type { FontQuery, TypeStyleLike, MatchInput, MatchDetail } from './match.ts';
export { metrics, refMetrics, faceMetrics, openFace, openResolved, instanceCoords, aeFirstBaseline } from './metrics.ts';
export type { FaceMetrics, FaceSelector, ResolvedFont, AeFirstBaseline } from './metrics.ts';
export { lineInk, fontVersion } from './ink.ts';
export type { InkRun, LineInk } from './ink.ts';
export { KNOWN_BUILDS, knownBuild, buildFix, buildMismatch, isFigmaBuild, parseFontVersion } from './known-builds.ts';
export type { KnownBuild, BuildMismatch } from './known-builds.ts';
export { figmaBaselines, predictLines, roundHalfUp, hardLines } from './baseline.ts';
export type { FigmaTextLike, FigmaBaselineOptions, FigmaBaselines, WrapOptions, WrapResult } from './baseline.ts';
export { styleKey, normalizeStyle, normalizeFamily, styleTokens, tn5902Named, tn5902Arbitrary, psStyleSuffix, sfProCandidates } from './names.ts';
export { doctor } from './doctor.ts';
export type { DoctorOptions } from './doctor.ts';
export { renderFonts, renderFont } from './render.ts';
export type { RenderFontEx, RenderFontOptions } from './render.ts';
export { extractFace, sniffFormat } from './sfnt.ts';
export { vendorFontDir, vendoredIndex } from './vendor.ts';
