// The svg module contract (ARCHITECTURE.md section 4, svg row): importSvg(text, opts) to an AeirProject. Extra exports:
// importSvgDetailed (the same import without writing files: the document plus the decoded images, for the CLI and tests),
// SvgImportError (thrown for input that yields no document), the option type and defaults, and the sanitizer limits.
export { importSvg, importSvgDetailed, SVG_DEFAULTS, type SvgImportOptions, type SvgImportResult } from './import.ts';
export { SvgImportError, type SvgErrorCode } from './report.ts';
export { LIMITS as SVG_LIMITS } from './sanitize.ts';
