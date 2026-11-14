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

export { paintsByToken, readAep, readAepBuffer, readChannel, readChannelParts, readGradients, parsePropMap, walkRifx, RifxError } from './rifx.ts';
export type { AepContents, ChannelPayload, GradientBlob, PaintStops, RifxChunk } from './rifx.ts';

export { decodePng, isPng, PngError, PNG_SIGNATURE } from './png.ts';
export type { DecodedPng } from './png.ts';

// Launcher, probe runner and evidence ingest (Phase 0, ae owner). The section 4 contract is run, probe, readAep and
// ingestEvidence; the rest are the pieces the CLI needs (busy check, gate, probe ingest, the evidence detail).
export {
  run, checkBusy, clearLaunchLock, resolveEntry, defaultLockFile, appleScriptProgram, osascriptArgs, LaunchError,
  evidenceFiles, stoppedFiles, AE_BUNDLE_ID, DEFAULT_TIMEOUT_S, macAppPath, macInstalls, chooseMacApp, pinnedApp,
} from './launch.ts';
export { defaultPinFile, readPin, writePin, clearPin } from './pin.ts';
export type { Pin } from './pin.ts';
export type { RunOptions, RunResult, RunPath, LaunchErrorCode, LaunchDeps, BusyState, LockInfo } from './launch.ts';

export { gateScript, gateText, formatProblems } from './gate.ts';
export type { GateOptions, GateResult, GateProblem, GateWarning, GateInclude } from './gate.ts';

export { probe, ingest as probeIngest, ingestAll as probeIngestAll, resultTargets, resolveProbe, parseMatchnameTables } from './probe.ts';
export type { ProbeOptions, ProbeRun, ProbeScriptRun, IngestOptions, IngestReport, IngestStatus } from './probe.ts';

export { ingestEvidence, owedEvidence, readBundleManifest, readEvidence, RUNTIME_WARNING_LEVELS, stepsAfter, updateRunAfter, FRAME_WAIT_MS } from './evidence.ts';
export type { EvidenceOptions, EvidenceResult, EvidenceFrame, CompareHookContext, LayerRow } from './evidence.ts';
