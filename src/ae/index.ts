// Public surface of src/ae (ARCHITECTURE section 4, rows "matchnames" and "ae").
// The directory is shared by three owners: the matchName table and typed map, the RIFX and PNG readers,
// and the launcher, probe and evidence code. Each adds its exports here; nothing else is defined in this file.

export {
  lookup, childrenOf, minVersion, arity, arityOfType, rows, compareVersions, aboveVersion,
  MATCHNAMES, ARITY_BY_TYPE, MatchNameError,
} from './matchnames.ts';
export type { ValueType, Arity, Evidence, Container, CalibrationUse, MatchRow, MatchTable } from './matchnames.ts';

export {
  toMatchPath, fromMatchPath, qualifyPointer, arityAt, parsePointer, plainPointer,
  ITEM_GROUP, EFFECT_GROUP, STYLE_GROUP, TypedMapError,
} from './typed-map.ts';
export type { PointerSegment } from './typed-map.ts';

export { readAep, readAepBuffer, readChannel, readGradients, parsePropMap, walkRifx, RifxError } from './rifx.ts';
export type { AepContents, ChannelPayload, GradientBlob, RifxChunk } from './rifx.ts';

export { decodePng, isPng, PngError, PNG_SIGNATURE } from './png.ts';
export type { DecodedPng } from './png.ts';

// Launcher, probe runner and evidence ingest (Phase 0, ae owner) add their exports below:
// run (launch.ts), probe and probe ingest (probe.ts), ingestEvidence (evidence.ts).
