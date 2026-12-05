// Public types of the fake After Effects (ARCHITECTURE section 4, fake-ae row; section 12 item 2).
import type { ExportDoc, RunJson } from '../../src/ir/types.ts';

export type { ExportDoc, RunJson };

/** One installed font the fake's app.fonts knows. Ascent and the other first-baseline offsets are em fractions. */
export interface FontSpec {
  postScriptName: string;
  family: string;
  style: string;
  /** Box top to first baseline under BoxFirstBaselineAlignment.ASCENT, as a fraction of the font size (p03). */
  ascent?: number;
  location?: string;
  /** FontType number (12613 TrueType collection, 12619 TrueType, measured p03); default from the file extension. */
  fontType?: number;
}

export interface FakeAeOptions {
  /** '24.0', '24.6', '25.1' or '26.5' (default), or a full '26.5x89' string. */
  appVersion?: string;
  os?: 'mac' | 'win';
  /** Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network. Default false. */
  writePref?: boolean;
  /** Which preference section answers havePref: 'main' (26.5 measured), 'v2', or 'none' (forces the empirical path). */
  prefSection?: 'main' | 'v2' | 'none';
  /** Installed fonts; defaults to the macOS faces the probes used plus Arial and Times. */
  fonts?: FontSpec[];
  /** Call-depth limit; default calibration runtime.maxDepth for the target (400). */
  maxDepth?: number;
  /** Also log read-only calls (lookups, getters of key data). Default false. */
  logReads?: boolean;
  /** Seed of the script realm's Math.random. */
  seed?: number;
  /** Virtual-path prefix rewrites for disk reads, e.g. a probe's hard-coded data folder to the repo copy. */
  pathMap?: Record<string, string>;
  /** Wall-clock bound per script evaluation (node:vm timeout). Default SCRIPT_GUARD_MS. */
  timeoutMs?: number;
  /** Virtual milliseconds each host call costs; drives $.hiresTimer, Date and the async PNG writes. Default 0.05. */
  msPerCall?: number;
  /** Virtual milliseconds on top of msPerCall that each project folder costs, to bill the folder channel alone. Default 0. */
  msPerFolder?: number;
  /** The exporter runJsx runs after the build; default <bundleDir>/aeb-export.jsx, then runtime/dist/aeb-export.jsx. */
  exporter?: string;
  /** Throw after the run when a violation (a behavior AE tolerates but the bridge must never rely on) was seen. Default true. */
  failOnViolation?: boolean;
  /** What confirm() answers. Default true. */
  confirm?: boolean;
  /** Persist every file the scripts wrote (saved projects, frames, files written with the preference on) under this folder. */
  outDir?: string;
  /** What a key's time becomes: 'measured' (default, storedKeyTime in host.ts, p33) or 'exact', the time as given. */
  keyTimeModel?: 'measured' | 'exact';
  /** Characters a ScriptUI EditText keeps (0 = unlimited); exercises the pages channel's re-paging (11.1). */
  editTextMaxChars?: number;
  /** Real folders whose paths the call log prints as <label> (runJsx adds the bundle as <bundle>). */
  displayRoots?: Record<string, string>;
  /**
   * Whether the project keeps an undo history (default true): one step per undo group with a write in it and one per run of writes outside
   * any, which app.executeCommand(16) takes back (p44, p59). false is After Effects with no history to undo, as after a close and an open
   * (p59 reopen): an Undo changes nothing, which is how a test reaches the update's close-and-reopen fallback (P3-75).
   */
  undoHistory?: boolean;
  /**
   * The Character and Paragraph panels of the machine, which a new text layer (addText or addBoxText with a string or nothing) takes for every
   * member a script leaves alone (p49 read the panel's font, size, leading and fill as the defaults of its run). Members by AE's names, an enum's
   * value by its name: `{ fauxItalic: true, fontCapsOption: 'FONT_ALL_CAPS', horizontalScale: 0.9 }`. Default: none, AE's own defaults.
   */
  textPanel?: Record<string, unknown>;
}

/** One host interaction. Read-only calls are omitted unless logReads is set; every throw is kept. */
export interface CallEntry {
  seq: number;
  /** Which script run: 'build', 'export', or the label passed to FakeAe.run. */
  run: string;
  kind: 'call' | 'set' | 'throw' | 'trap' | 'note';
  /** Stable path of the receiver: 'app', 'project', 'item#3', 'layer#2', 'layer#2/ADBE Transform Group/ADBE Opacity'. */
  target: string;
  member: string;
  args?: unknown[];
  value?: unknown;
  result?: unknown;
  error?: string;
  /** The traps.json id when the interaction hit a modeled trap. */
  trap?: string;
}

/** A behavior After Effects accepts (or silently mishandles) that the bridge must never rely on; the fake fails the run. */
export interface Violation {
  code: string;
  detail: string;
  run: string;
  target?: string;
}

export interface SaveRecord {
  run: string;
  /** Virtual path of the saved project. */
  file: string;
  /** Channel names (AEB:<name>:...) present in the saved project. */
  channels: string[];
}

export interface CallLog {
  entries: CallEntry[];
  /** traps.json id -> number of hits. */
  traps: Record<string, number>;
  violations: Violation[];
  /** Members the scripts touched that the fake does not model, as 'Class.member'. */
  unmodeled: string[];
  /** Exceptions inside the fake itself (bugs in the fake, never in the script). */
  internalErrors: string[];
  /** Errors that escaped a script (AE would show its "Unable to execute script" modal). */
  uncaught: { run: string; message: string; line: number | null; file: string | null }[];
  /** alert, confirm, prompt, $.writeln and ScriptUI windows shown, in order. */
  dialogs: { run: string; kind: string; text: string }[];
  /** Every ScriptUI Window created, in order. A palette closes through close(); a modal dialog when show() returns. */
  windows: { run: string; type: string; title: string; shown: boolean; closed: boolean }[];
  saves: SaveRecord[];
  /** Deepest script call depth reached. */
  maxDepthSeen: number;
}

export interface RunJsxOptions extends FakeAeOptions {
  /** The entry script; default the single <name>.jsx in bundleDir that is not aeb-export*.jsx or *.manifest.jsx or *.data.NN.jsx. */
  entry?: string;
  /** Run as `aeb ae run` does: EVIDENCE/.unattended exists during both runs, and a run that leaves a window open is a violation. */
  unattended?: boolean;
}

export interface RunJsxResult {
  export: ExportDoc;
  calls: CallLog;
  run: RunJson;
}

export type FakeAeErrorCode =
  | 'SCRIPT_PARSE_ERROR'
  | 'SCRIPT_TIMEOUT'
  | 'INCLUDE_MISSING'
  | 'ENTRY_MISSING'
  | 'EXPORTER_MISSING'
  | 'RUN_JSON_MISSING'
  | 'EXPORT_MISSING'
  | 'CHANNEL_INVALID'
  | 'EDIT_FAILED'
  | 'VIOLATIONS';

/** Raised by runJsx; `partial` carries whatever the run produced so a failing test can show it. */
export class FakeAeError extends Error {
  readonly code: FakeAeErrorCode;
  readonly partial: { export?: ExportDoc | undefined; run?: RunJson | undefined; calls?: CallLog | undefined };
  constructor(code: FakeAeErrorCode, message: string, partial: FakeAeError['partial'] = {}) {
    super(`${code}: ${message}`);
    this.name = 'FakeAeError';
    this.code = code;
    this.partial = partial;
  }
}

/**
 * The error class the model throws. `kind` picks the script-realm constructor: AE reports most failures as
 * Error('After Effects error: ...'), stale references and write refusals as ReferenceError, a stack overrun as
 * InternalError. `trap` names the traps.json entry the throw belongs to.
 */
export class AeError extends Error {
  readonly kind: 'Error' | 'ReferenceError' | 'InternalError' | 'TypeError';
  readonly trap: string | undefined;
  constructor(kind: AeError['kind'], message: string, trap?: string) {
    super(message);
    this.name = 'AeError';
    this.kind = kind;
    this.trap = trap;
  }
}

/** `After Effects error: <msg>`, the prefix every API failure carries (measured p04, p06, p10, p12). */
export function aeError(msg: string, trap?: string): AeError {
  return new AeError('Error', `After Effects error: ${msg}`, trap);
}

// U+201C and U+201D: AE quotes method names with curly quotes ("Unable to call “setValue”").
export const LQ = '“';
export const RQ = '”';

/** "Unable to call “<method>” because of parameter <n>. <why>" (measured wording, p04). */
export function paramError(method: string, n: number, why: string, trap?: string): AeError {
  return aeError(`Unable to call ${LQ}${method}${RQ} because of parameter ${n}. ${why}`, trap);
}
