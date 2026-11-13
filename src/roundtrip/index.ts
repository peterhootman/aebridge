// The read side of the round trip: from what After Effects holds to a typed document (ARCHITECTURE.md section 11, docs/dev-notes/phase3-contracts.md).
export { align } from './align.ts';
export type { Alignment, Named } from './align.ts';
export { decideIdentity } from './identity.ts';
export type { Identity, IdentityInput } from './identity.ts';
export { PageError, partFiles, readAepChannel, readPages } from './ingest.ts';
export type { ChannelRead } from './ingest.ts';
export { fromNative, keysFromNative, textFromNative, toFrames } from './inverse.ts';
export type { InverseContext } from './inverse.ts';
export { merge } from './merge.ts';
export { animatorNotes, noteItems } from './notes.ts';
export type { AnimatorNote } from './notes.ts';
export type { MergeOptions, MergeResult } from './merge.ts';
export { exportSha256, overlaid, ownMarker, readExport } from './overlay.ts';
export { ingestExport, secondRead } from './second-read.ts';
export type { OverlayChange, OverlayCounts, OverlayUncompared, ReadExportOptions, ReadExportResult } from './overlay.ts';
export { atDefault, floatStep, irKeysThatDiffer, keysThatDiffer, sameBackground, sameIr, sameNumber, sameStops, sameValue, timeRule } from './tolerance.ts';
