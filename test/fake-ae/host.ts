// The fake After Effects host: one project model, the scripts that run against it, and the call log.
//
// Each script run gets a fresh node:vm realm (a new ExtendScript engine, as for every File > Scripts > Run
// Script File) with no JSON, no ES5 array or object extras and no console (realm.ts), the AE globals installed
// as proxies over the model (api.ts, model/), #include resolved and the text gated and depth-instrumented
// (script.ts). The project model persists across runs, so the exporter walks exactly the tree the build left.
import { mkdirSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import { parse } from 'acorn';
import { MATCHNAMES } from '../../src/ae/matchnames.ts';
import { get as calibration } from '../../src/calibration.ts';
import { ApiObject, READ_MEMBERS } from './api.ts';
import { createRealm, LONG_ARRAY, toInner, toOuter, type Realm } from './realm.ts';
import { cloneGraph, serializeProject } from './save.ts';
import { flatten, gate, instrument, mapLine, ScriptLoadError, type Flattened } from './script.ts';
import { AeError, aeError, FakeAeError, type CallEntry, type CallLog, type FakeAeOptions, type FontSpec } from './types.ts';
import { realToVirtual, Vfs, virtualBase, virtualParent } from './vfs.ts';
import { lintPath } from '../../src/build/slug.ts';
import { ApplicationApi, ControlApi, DollarApi, newWindow, VERSION_STRINGS } from './model/app.ts';
import { ENUMS, ENUMS_246 } from './model/enums.ts';
import { encodePath, FileApi, FolderApi, resolveScriptPath } from './model/files.ts';
import {
  AVItemApi, CompItemApi, FileSourceApi, FolderItemApi, FootageItemApi, ItemApi, ItemCollectionApi, LayerCollectionApi, OutputModuleApi, PlaceholderSourceApi,
  ProjectApi, RenderQueueApi, RenderQueueItemApi, RenderQueueItemsApi, SolidSourceApi,
} from './model/items.ts';
import { AVLayerApi, CameraLayerApi, copyLayerInto, LayerApi, LightLayerApi, ShapeLayerApi, TextLayerApi } from './model/layers.ts';
import { applyPreset } from './model/presets.ts';
import { MaskPropertyGroupApi, PropertyApi, PropertyBaseApi, PropertyGroupApi, rowExists, textValueIn, type Owner, type PropNode } from './model/props.ts';
import { applyPanel, CharacterRangeApi, DEFAULT_FONTS, FontObjectApi, FontRegistry, layoutText, TextDocumentApi, type TextState } from './model/text.ts';
import { ImportOptionsApi, KeyframeEaseApi, MarkerValueApi, ShapeApi } from './model/values.ts';

const EPOCH = Date.UTC(2026, 9, 28, 12, 0, 0);
// A guard against a script that never ends, not a claim about speed: node:vm's timeout is wall clock, so load stretches it, and the
// matrix's 19 s ran past 120 s on this machine at a load of 400 to 800 with nothing wrong. A real endless loop still fails here.

/**
 * The time scale of AE's stored key times, read from p33: 1024 ticks a frame at 24, 25 and 30, the same 30720 at 60, and 23976 at
 * 23.976, 29.97 and 59.94. Whole rates in between follow the rule those fit, the largest doubling at or under 32768; nothing else was read.
 */
export function keyTimeScale(fps: number): number {
  if (!Number.isInteger(fps)) return 23976;
  let scale = fps;
  while (scale * 2 <= 32768) scale *= 2;
  return scale;
}

/**
 * What AE keeps for a key written at t seconds (p33_keytime): the double goes through float32, then to the nearest tick. This reproduces
 * every bin of p33's 30 histograms, 256 s to 8192 s on five rates. Below 512 s the float32 step is under half a tick, so a time on a
 * frame comes back as frame / fps, and past it the error grows to 3e-5 s at 512, 1.3e-4 at 2048 and 5e-4 at 8192.
 */
export function storedKeyTime(t: number, fps: number): number {
  const scale = keyTimeScale(fps);
  return Math.round(Math.fround(t) * scale) / scale;
}

export const SCRIPT_GUARD_MS = 1_800_000;

/** Calls and setters on the project's objects that write nothing to it (p44 d_dirty: reads, comp.time, openInViewer and selection leave it clean). */
const NOT_EDITS: ReadonlySet<string> = new Set(['openInViewer', 'saveFrameToPng', 'itemByID', 'save', 'saveWithDialog', 'close', 'render', 'selected', 'time']);

/** One Undo step: the project as it stood before it, and the name of its group ('' for writes outside any group). */
interface UndoStep {
  name: string;
  snap: ProjectApi;
}

/** A project's undo history: its steps, the group open on it, whether a run of writes outside any group has its step, and the project as last saved or opened. */
interface UndoState {
  saved: ProjectApi | null;
  steps: UndoStep[];
  group: { name: string; snap: ProjectApi | null } | null;
  loose: boolean;
}

/** What one edit did to the history, so a write that throws takes it back: After Effects counts no step for a write it refused. */
interface EditMark {
  project: ProjectApi;
  wasClean: boolean;
  grouped: boolean;
  pushed: boolean;
}

export interface ResolvedOptions {
  appVersion: string;
  os: 'mac' | 'win';
  writePref: boolean;
  prefSection: 'main' | 'v2' | 'none';
  fonts: FontSpec[];
  maxDepth: number;
  logReads: boolean;
  seed: number;
  pathMap: Record<string, string>;
  timeoutMs: number;
  msPerCall: number;
  msPerFolder: number;
  failOnViolation: boolean;
  confirm: boolean;
  outDir: string | null;
  keyTimeModel: 'measured' | 'exact';
  editTextMaxChars: number;
  displayRoots: Record<string, string>;
  undoHistory: boolean;
  textPanel: Record<string, unknown>;
}

export interface RunOptions {
  /** Virtual path of the script. */
  file: string;
  label: string;
  /** Text to evaluate instead of reading `file` (the file path still drives $.fileName and #include). */
  text?: string;
  /** Folders searched for #include files after the including file's folder. */
  extraIncludeDirs?: string[];
  /** Appended right after the named included file (basename), e.g. the exporter's --full override. */
  injectAfter?: { file: string; text: string };
  /** Evaluated in the realm before the script (a global the script expects, e.g. AEB_EXPORT). */
  prelude?: string;
}

export interface RunOutcome {
  /** The script's completion value as plain data. */
  value: unknown;
  /** The error that escaped the script, as text; null when it completed. */
  error: string | null;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function resolveOptions(o: FakeAeOptions): ResolvedOptions {
  const ver = o.appVersion ?? '26.5';
  const osName = o.os ?? 'mac';
  let maxDepth = o.maxDepth;
  if (maxDepth === undefined) {
    try {
      maxDepth = Number(calibration('runtime.maxDepth', ver, osName).value);
    } catch {
      maxDepth = 400;
    }
  }
  return {
    appVersion: ver,
    os: osName,
    writePref: o.writePref ?? false,
    prefSection: o.prefSection ?? 'main',
    fonts: o.fonts ?? DEFAULT_FONTS,
    maxDepth,
    logReads: o.logReads ?? false,
    seed: o.seed ?? 20261028,
    pathMap: o.pathMap ?? {},
    timeoutMs: o.timeoutMs ?? SCRIPT_GUARD_MS,
    msPerCall: o.msPerCall ?? 0.05,
    msPerFolder: o.msPerFolder ?? 0,
    failOnViolation: o.failOnViolation ?? true,
    confirm: o.confirm ?? true,
    outDir: o.outDir ?? null,
    keyTimeModel: o.keyTimeModel ?? 'measured',
    editTextMaxChars: o.editTextMaxChars ?? 0,
    displayRoots: o.displayRoots ?? {},
    undoHistory: o.undoHistory ?? true,
    textPanel: o.textPanel ?? {},
  };
}

export class FakeAe {
  readonly _opts: ResolvedOptions;
  readonly _versionString: string;
  readonly _version: number;
  readonly _appVersion: string;
  readonly _buildNumber: number;
  readonly _os: 'mac' | 'win';
  _writePref: boolean;
  readonly _vfs: Vfs;
  readonly _fonts: FontRegistry;
  readonly _log: CallLog;
  readonly _app: ApplicationApi;
  readonly _dollar: DollarApi;
  _now = 0;
  _hiresAt = 0;
  _epoch = 0;
  _currentFolder: string;
  /** The bundle folder runBundle runs (virtual path); paths below it are linted (3.1). Null outside runBundle. */
  _bundleRoot: string | null = null;
  _scriptFileName = '';
  _runLabel = 'setup';
  _activeViewer: unknown = null;
  private layerSeq = 0;
  private itemSeq = 0;
  private controlSeq = 0;
  private seq = 0;
  private evalSeq = 0;
  private realm: Realm | null = null;
  private readonly proxyOf = new WeakMap<ApiObject, object>();
  private readonly targetOf = new WeakMap<object, ApiObject>();
  private readonly fnCache = new WeakMap<ApiObject, Map<string, (...a: unknown[]) => unknown>>();
  private readonly expandos = new WeakMap<ApiObject, Map<string, unknown>>();
  private readonly lineMaps = new Map<string, Flattened>();
  readonly savedProjects = new Map<string, ProjectApi>();
  private readonly history = new WeakMap<ProjectApi, UndoState>();
  private readonly unmodeledSet = new Set<string>();
  private readonly longArrayRuns = new Set<string>();
  private readonly scriptReads = new Set<string>();
  private readonly displayRoots: [string, string][];
  private readonly rng: () => number;
  private ctorNames = new Map<string, unknown>();

  constructor(options: FakeAeOptions = {}) {
    this._opts = resolveOptions(options);
    const m = /^(\d+)\.(\d+)/.exec(this._opts.appVersion);
    if (!m) throw new Error(`fake AE: cannot read a version from ${this._opts.appVersion}`);
    this._versionString = `${m[1]}.${m[2]}`;
    this._version = Number(this._versionString);
    const known = VERSION_STRINGS[this._versionString];
    this._appVersion = /x\d+/.test(this._opts.appVersion) ? this._opts.appVersion : (known?.version ?? `${this._versionString}x1`);
    this._buildNumber = Number(/x(\d+)/.exec(this._appVersion)?.[1] ?? '1');
    this._os = this._opts.os;
    this._writePref = this._opts.writePref;
    this._vfs = new Vfs(this._opts.pathMap);
    this._fonts = new FontRegistry(this._opts.fonts);
    this._log = { entries: [], traps: {}, violations: [], unmodeled: [], internalErrors: [], uncaught: [], dialogs: [], windows: [], saves: [], maxDepthSeen: 0 };
    this.rng = mulberry32(this._opts.seed);
    this._currentFolder = realToVirtual(os.homedir());
    this.displayRoots = [];
    for (const [real, label] of Object.entries(this._opts.displayRoots)) this.addDisplayRoot(real, label);
    this.addDisplayRoot(path.resolve(import.meta.dirname, '..', '..'), '<repo>');
    this.addDisplayRoot(os.tmpdir(), '<tmp>');
    this.addDisplayRoot(os.homedir(), '~');
    this._app = new ApplicationApi(this);
    this._dollar = new DollarApi(this);
  }

  addDisplayRoot(real: string, label: string): void {
    const v = realToVirtual(real);
    if (!this.displayRoots.some(([p]) => p === v)) this.displayRoots.push([v, label]);
    this.displayRoots.sort((a, b) => b[0].length - a[0].length);
  }

  get log(): CallLog {
    return this._log;
  }
  get app(): ApplicationApi {
    return this._app;
  }
  get project(): ProjectApi {
    return this._app._project;
  }

  // ---------------------------------------------------------------------------------------------------------
  // counters, clock, log

  _nextEpoch(): number {
    return ++this._epoch;
  }
  _nextLayerId(): number {
    return ++this.layerSeq;
  }
  _nextItemId(): number {
    return ++this.itemSeq;
  }
  _nextControlId(): number {
    return ++this.controlSeq;
  }
  _tick(): void {
    this._advance(this._opts.msPerCall);
  }
  _advance(ms: number): void {
    if (Number.isFinite(ms) && ms > 0) this._now = Math.round((this._now + ms) * 1e6) / 1e6;
    this._vfs.flush(this._now);
  }
  _hires(): number {
    const us = Math.round((this._now - this._hiresAt) * 1000);
    this._hiresAt = this._now;
    return us;
  }
  _keyTime(t: number, fps: number | undefined): number {
    return this._opts.keyTimeModel === 'exact' || fps === undefined ? t : storedKeyTime(t, fps);
  }
  private entry(e: Omit<CallEntry, 'seq' | 'run'>): void {
    this._log.entries.push({ seq: ++this.seq, run: this._runLabel, ...e });
  }
  _trap(id: string, target: string, detail: string): void {
    this._log.traps[id] = (this._log.traps[id] ?? 0) + 1;
    this.entry({ kind: 'trap', target: this.displayText(target), member: id, value: this.displayText(detail), trap: id });
  }
  /** A trap every read would raise: once a run is enough to say it happened. */
  _trapOnce(id: string, target: string, detail: string): void {
    if (this._log.traps[id] === undefined) this._trap(id, target, detail);
  }
  // Past LONG_ARRAY an element costs in proportion to the array's length and join in proportion to its square: fitted to p26 and p28
  // (a push at 40,000 members 0.4 ms, 40,000 pushes 8 s, a join of 40,000 short strings 15 s). Billed to the virtual clock, so a
  // run's timings show what the real one would, and a violation once a run, since no script of this repo may grow one.
  _longArray(op: 'push' | 'join', n: number): void {
    this._advance(op === 'push' ? n * 1e-5 : n * n * 9.4e-6);
    if (this.longArrayRuns.has(this._runLabel)) return;
    this.longArrayRuns.add(this._runLabel);
    this._trap('long-array-quadratic', 'script', `${op} at ${n} members`);
    this._violation('ARRAY_TOO_LONG', `${op} on an array of ${n} members; on AE 26.5 every operation past about ${LONG_ARRAY} members pays for all of them (p26, p28: 100,000 pushes took 66 s), so build text in a short string and flush it`, 'script');
  }
  _violation(code: string, detail: string, target?: string): void {
    const v: CallLog['violations'][number] = { code, detail: this.displayText(detail), run: this._runLabel };
    if (target !== undefined) v.target = this.displayText(target);
    this._log.violations.push(v);
  }
  _unmodeled(cls: string, member: string): void {
    const key = `${cls}.${member}`;
    if (!this.unmodeledSet.has(key)) {
      this.unmodeledSet.add(key);
      this._log.unmodeled.push(key);
    }
  }
  _dialog(kind: string, text: string): void {
    this._log.dialogs.push({ run: this._runLabel, kind, text: this.displayText(text) });
    this.entry({ kind: 'note', target: 'dialog', member: kind, value: this.displayText(text.length > 300 ? `${text.slice(0, 300)}...(${text.length})` : text) });
  }
  _note(target: string, member: string, text: string): void {
    this.entry({ kind: 'note', target, member, value: this.displayText(text) });
  }

  _displayPath(v: string): string {
    for (const [p, label] of this.displayRoots) {
      if (v === p) return label;
      if (v.startsWith(`${p}/`)) return label + v.slice(p.length);
    }
    return v;
  }
  displayText(s: string): string {
    let out = s;
    for (const [p, label] of this.displayRoots) {
      out = out.split(encodePath(p)).join(label).split(p).join(label);
    }
    return out;
  }

  /** JSON-safe form of a value for the log. */
  summarize(v: unknown, depth = 0): unknown {
    if (v === undefined) return null;
    if (v === null || typeof v === 'boolean') return v;
    if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 1e9) / 1e9 : String(v);
    if (typeof v === 'string') {
      const s = this.displayText(v);
      return s.length > 240 ? `${s.slice(0, 240)}...(${s.length} chars)` : s;
    }
    if (typeof v === 'function') return '<function>';
    if (depth > 6) return '<deep>';
    if (Array.isArray(v)) {
      const a = v.slice(0, 64).map((x) => this.summarize(x, depth + 1));
      if (v.length > 64) a.push(`...(${v.length} items)`);
      return a;
    }
    if (v instanceof ShapeApi) return { Shape: { v: v._vertices, i: v._inTangents, o: v._outTangents, closed: v._closed } };
    if (v instanceof KeyframeEaseApi) return { KeyframeEase: [v._speed, v._influence] };
    if (v instanceof MarkerValueApi) return { MarkerValue: v._plain() };
    if (v instanceof TextDocumentApi) return { TextDocument: this.summarize({ text: v._s.text, font: v._s.font, fontSize: v._s.fontSize, box: v._s.boxText, runs: v._s.runs.length }, depth + 1) };
    if (v instanceof FileApi || v instanceof FolderApi) return { [v._className()]: this._displayPath(v._vpath) };
    if (v instanceof ApiObject) return { ref: v._path() };
    if (typeof v === 'object') {
      const o: Record<string, unknown> = {};
      for (const k of Object.keys(v as object)) o[k] = this.summarize((v as Record<string, unknown>)[k], depth + 1);
      return o;
    }
    return String(v);
  }

  // ---------------------------------------------------------------------------------------------------------
  // the script boundary

  _toScript(v: unknown): unknown {
    const realm = this.realm;
    if (!realm) return v;
    return toInner(realm, v, (o) => (o instanceof ApiObject ? this._expose(o) : o));
  }
  _fromScript(v: unknown): unknown {
    const realm = this.realm;
    if (!realm) return v;
    return toOuter(realm, v, (o) => this.targetOf.get(o));
  }
  /** The model object behind a proxy the script holds, or undefined. */
  unwrap(v: unknown): ApiObject | undefined {
    return v !== null && typeof v === 'object' ? this.targetOf.get(v) : undefined;
  }

  innerError(kind: AeError['kind'], message: string): Error {
    const r = this.realm;
    if (!r) return new Error(message);
    const C = kind === 'ReferenceError' ? r.ReferenceError : kind === 'TypeError' ? r.TypeError : r.Error;
    const e = new C(message);
    if (kind === 'InternalError') e.name = 'InternalError';
    return e;
  }

  private isInnerError(e: unknown): boolean {
    const r = this.realm;
    return !!r && e !== null && typeof e === 'object' && Object.prototype.isPrototypeOf.call(r.Error.prototype, e);
  }

  /** Converts anything the model threw into what the script sees, logging it. */
  scriptError(e: unknown, target: string, member: string, args?: unknown[]): unknown {
    if (e instanceof AeError) {
      if (e.trap) this._trap(e.trap, target, e.message);
      const entry: Omit<CallEntry, 'seq' | 'run'> = { kind: 'throw', target: this.displayText(target), member, error: `${e.kind}: ${this.displayText(e.message)}` };
      if (args !== undefined) entry.args = args.map((a) => this.summarize(a));
      this.entry(entry);
      return this.innerError(e.kind, e.message);
    }
    if (this.isInnerError(e)) return e;
    const err = e as Error;
    this._log.internalErrors.push(`${target} ${member}: ${err?.stack ?? String(e)}`);
    return this.innerError('Error', `fake AE internal error in ${member}: ${err?.message ?? String(e)}`);
  }

  private findMember(t: ApiObject, key: string): PropertyDescriptor | null {
    let p = Object.getPrototypeOf(t) as object | null;
    while (p && p !== Object.prototype) {
      const d = Object.getOwnPropertyDescriptor(p, key);
      if (d) return d;
      p = Object.getPrototypeOf(p) as object | null;
    }
    return null;
  }

  private invalid(t: ApiObject, member: string): unknown {
    return this.scriptError(new AeError('ReferenceError', 'Object is invalid', 'stale-reference'), t._path(), member);
  }

  _expose(obj: ApiObject): object {
    const cached = this.proxyOf.get(obj);
    if (cached) return cached;
    const host = this;
    const proxy = new Proxy(obj, {
      get(t, key) {
        return host.proxyGet(t, key);
      },
      set(t, key, value) {
        host.proxySet(t, key, value);
        return true;
      },
      has(t, key) {
        if (typeof key !== 'string' || !t._hasMember(key)) return false;
        return host.findMember(t, key) !== null || t._attr(key) !== undefined || (host.expandos.get(t)?.has(key) ?? false);
      },
      ownKeys(t) {
        return t._valid() ? t._attrNames() : [];
      },
      getOwnPropertyDescriptor(t, key) {
        if (typeof key === 'string' && t._attrNames().includes(key)) {
          return { value: host.proxyGet(t, key), writable: true, enumerable: true, configurable: true };
        }
        return undefined;
      },
      defineProperty() {
        return false;
      },
      deleteProperty() {
        return true;
      },
    });
    this.proxyOf.set(obj, proxy);
    this.targetOf.set(proxy, obj);
    return proxy;
  }

  private proxyGet(t: ApiObject, key: string | symbol): unknown {
    if (typeof key === 'symbol') return undefined;
    this._tick();
    if (!t._valid()) throw this.invalid(t, key);
    if (key.startsWith('_')) {
      this._unmodeled(t._className(), key);
      return undefined;
    }
    if (!t._hasMember(key)) {
      if (key === 'canSetValue') this._trap('can-set-value-undefined', t._path(), 'typeof canSetValue is undefined (measured p06)');
      return undefined;
    }
    // obj.constructor is the AE class (p11 read item.mainSource.constructor.name as "FileSource"), never the model's
    if (key === 'constructor') return this.ctorNames.get(t._className()) ?? (Object.prototype as unknown as Record<string, unknown>)[key];
    const d = this.findMember(t, key);
    if (d) {
      if (d.get) {
        let v: unknown;
        try {
          v = d.get.call(t);
        } catch (e) {
          throw this.scriptError(e, t._path(), key);
        }
        if (this._opts.logReads) this.entry({ kind: 'call', target: this.displayText(t._path()), member: key, result: this.summarize(v) });
        return this._toScript(v);
      }
      if (typeof d.value === 'function') return this.methodFn(t, key, d.value as (...a: unknown[]) => unknown);
    }
    const ex = this.expandos.get(t);
    if (ex?.has(key)) return ex.get(key);
    let a: unknown;
    try {
      a = t._attr(key);
    } catch (e) {
      throw this.scriptError(e, t._path(), key);
    }
    if (a !== undefined) return this._toScript(a);
    if (key in Object.prototype) return (Object.prototype as unknown as Record<string, unknown>)[key];
    this._unmodeled(t._className(), key);
    return undefined;
  }

  private proxySet(t: ApiObject, key: string | symbol, value: unknown): void {
    if (typeof key === 'symbol') return;
    this._tick();
    if (!t._valid()) throw this.invalid(t, key);
    const v = this._fromScript(value);
    const target = t._path();
    const d = this.findMember(t, key);
    if (d?.set && t._hasMember(key)) {
      const mark = this._edit(t, key);
      try {
        d.set.call(t, v);
      } catch (e) {
        this._unedit(mark);
        throw this.scriptError(e, target, key, [v]);
      }
      this.entry({ kind: 'set', target: this.displayText(target), member: key, value: this.summarize(v) });
      return;
    }
    if (d?.get) throw this.scriptError(aeError(`Attribute ${key} is read-only.`), target, key, [v]);
    if (t._setAttr(key, v)) {
      this.entry({ kind: 'set', target: this.displayText(target), member: key, value: this.summarize(v) });
      return;
    }
    this._unmodeled(t._className(), `${key}=`);
    let ex = this.expandos.get(t);
    if (!ex) {
      ex = new Map();
      this.expandos.set(t, ex);
    }
    ex.set(key, value);
  }

  private methodFn(t: ApiObject, key: string, fn: (...a: unknown[]) => unknown): (...a: unknown[]) => unknown {
    let m = this.fnCache.get(t);
    if (!m) {
      m = new Map();
      this.fnCache.set(t, m);
    }
    let f = m.get(key);
    if (!f) {
      const host = this;
      f = function (...args: unknown[]): unknown {
        return host.invoke(t, key, fn, args);
      };
      m.set(key, f);
    }
    return f;
  }

  private invoke(t: ApiObject, key: string, fn: (...a: unknown[]) => unknown, rawArgs: unknown[]): unknown {
    this._tick();
    if (!t._valid()) throw this.invalid(t, key);
    const args = rawArgs.map((a) => this._fromScript(a));
    const target = t._path();
    let result: unknown;
    const mark = this._edit(t, key);
    try {
      result = fn.apply(t, args);
    } catch (e) {
      this._unedit(mark);
      throw this.scriptError(e, target, key, args);
    }
    if (!READ_MEMBERS.has(key) || this._opts.logReads) {
      this.entry({ kind: 'call', target: this.displayText(target), member: key, args: args.map((a) => this.summarize(a)), result: this.summarize(result) });
    }
    return this._toScript(result);
  }

  /** A constructor function for the script: `new X(...)` (or `X(...)` where AE allows it) builds via factory. */
  private ctor(name: string, proto: object, factory: ((args: unknown[]) => ApiObject) | null): unknown {
    const host = this;
    const fn = function (...args: unknown[]): unknown {
      host._tick();
      if (!factory) throw host.innerError('TypeError', `${name} is not a constructor`);
      const outer = args.map((a) => host._fromScript(a));
      let obj: ApiObject;
      try {
        obj = factory(outer);
      } catch (e) {
        throw host.scriptError(e, name, 'constructor', outer);
      }
      return host._expose(obj);
    };
    fn.prototype = proto;
    Object.defineProperty(fn, 'name', { value: name });
    this.ctorNames.set(name, fn);
    return fn;
  }

  // ---------------------------------------------------------------------------------------------------------
  // running scripts

  private lineOf(stack: string): { file: string; line: number } | null {
    const re = /(fakeae:\/\/[^\s:()]+):(\d+):(\d+)/g;
    const m = re.exec(stack);
    if (!m) return null;
    const flat = this.lineMaps.get(m[1] as string);
    if (!flat) return null;
    return mapLine(flat, Number(m[2]));
  }

  private makeRealm(label: string): Realm {
    const realm = createRealm(`fake-ae:${label}`, () => EPOCH + this._now, this.rng, (stack) => this.lineOf(stack)?.line ?? null, (from, to) => this._trap('number-call-snaps', 'script', `Number(${from}) reads ${to}`), (op, n) => this._longArray(op, n));
    this.realm = realm;
    this.ctorNames = new Map();
    this.installGlobals(realm);
    return realm;
  }

  private installGlobals(realm: Realm): void {
    const g = realm.global;
    const host = this;
    const def = (name: string, v: unknown): void => {
      g[name] = v;
    };
    def('app', this._expose(this._app));
    def('$', this._expose(this._dollar));
    // classes the script can construct
    const file = this.ctor('File', FileApi.prototype, (a) => new FileApi(this, resolveScriptPath(this, a[0]))) as Record<string, unknown>;
    const folder = this.ctor('Folder', FolderApi.prototype, (a) => new FolderApi(this, resolveScriptPath(this, a[0]))) as Record<string, unknown>;
    file['fs'] = this._os === 'win' ? 'Windows' : 'Macintosh';
    folder['fs'] = file['fs'];
    file['openDialog'] = (prompt?: unknown) => {
      host._dialog('File.openDialog', String(prompt ?? ''));
      return null;
    };
    file['saveDialog'] = (prompt?: unknown) => {
      host._dialog('File.saveDialog', String(prompt ?? ''));
      return null;
    };
    folder['selectDialog'] = (prompt?: unknown) => {
      host._dialog('Folder.selectDialog', String(prompt ?? ''));
      return null;
    };
    file['decode'] = (s: unknown) => decodeURIComponent(String(s));
    file['encode'] = (s: unknown) => encodePath(String(s));
    folder['decode'] = file['decode'];
    folder['encode'] = file['encode'];
    file['isEncodingAvailable'] = () => true;
    for (const [k, real] of [
      ['temp', os.tmpdir()],
      ['desktop', path.join(os.homedir(), 'Desktop')],
      ['myDocuments', path.join(os.homedir(), 'Documents')],
      ['userData', path.join(os.homedir(), 'Library', 'Application Support')],
      ['appData', '/Library/Application Support'],
      ['startup', '/Applications/Adobe After Effects 2026'],
      ['system', '/System'],
      ['trash', path.join(os.homedir(), '.Trash')],
    ] as [string, string][]) {
      Object.defineProperty(folder, k, { get: () => host._toScript(new FolderApi(host, realToVirtual(real))), configurable: true });
    }
    Object.defineProperty(folder, 'current', {
      get: () => host._toScript(new FolderApi(host, host._currentFolder)),
      set: (v: unknown) => {
        const t = host.unwrap(v);
        host._currentFolder = t instanceof FolderApi ? t._vpath : resolveScriptPath(host, v);
      },
      configurable: true,
    });
    def('File', file);
    def('Folder', folder);
    def('Shape', this.ctor('Shape', ShapeApi.prototype, () => new ShapeApi(this)));
    def('KeyframeEase', this.ctor('KeyframeEase', KeyframeEaseApi.prototype, (a) => new KeyframeEaseApi(this, a[0], a[1])));
    def('MarkerValue', this.ctor('MarkerValue', MarkerValueApi.prototype, (a) => new MarkerValueApi(this, a[0], a[1], a[2], a[3], a[4], a[5])));
    def('TextDocument', this.ctor('TextDocument', TextDocumentApi.prototype, (a) => new TextDocumentApi(this, a[0])));
    def('ImportOptions', this.ctor('ImportOptions', ImportOptionsApi.prototype, (a) => new ImportOptionsApi(this, a[0])));
    def('Window', this.ctor('Window', ControlApi.prototype, (a) => newWindow(this, a[0], a[1])));
    // classes for instanceof only
    const only: [string, object][] = [
      ['Project', ProjectApi.prototype], ['Item', ItemApi.prototype], ['AVItem', AVItemApi.prototype],
      ['CompItem', CompItemApi.prototype], ['FolderItem', FolderItemApi.prototype], ['FootageItem', FootageItemApi.prototype],
      ['Layer', LayerApi.prototype], ['AVLayer', AVLayerApi.prototype], ['ShapeLayer', ShapeLayerApi.prototype],
      ['TextLayer', TextLayerApi.prototype], ['CameraLayer', CameraLayerApi.prototype], ['LightLayer', LightLayerApi.prototype],
      ['PropertyBase', PropertyBaseApi.prototype], ['PropertyGroup', PropertyGroupApi.prototype],
      ['MaskPropertyGroup', MaskPropertyGroupApi.prototype], ['Property', PropertyApi.prototype],
      ['SolidSource', SolidSourceApi.prototype], ['FileSource', FileSourceApi.prototype], ['PlaceholderSource', PlaceholderSourceApi.prototype],
      ['RenderQueueItem', RenderQueueItemApi.prototype], ['OutputModule', OutputModuleApi.prototype],
      ['CharacterRange', CharacterRangeApi.prototype], ['Font', FontObjectApi.prototype],
    ];
    for (const [n, proto] of only) def(n, this.ctor(n, proto, null));
    // enums
    for (const [n, table] of Object.entries(ENUMS)) def(n, this._toScript({ ...table }));
    if (this._version >= 24.6) for (const [n, table] of Object.entries(ENUMS_246)) def(n, this._toScript({ ...table }));
    // functions
    def('alert', (msg?: unknown) => {
      host._dialog('alert', String(msg ?? ''));
    });
    def('confirm', (msg?: unknown) => {
      host._dialog('confirm', String(msg ?? ''));
      return host._opts.confirm;
    });
    def('prompt', (msg?: unknown) => {
      host._dialog('prompt', String(msg ?? ''));
      return null;
    });
    def('writeLn', (msg?: unknown) => {
      host._dialog('writeLn', String(msg ?? ''));
    });
    def('isValid', (obj: unknown) => {
      const t = host.unwrap(obj);
      return t ? t._valid() : obj !== null && obj !== undefined;
    });
    def('timeToCurrentFormat', (t: unknown, fps: unknown) => {
      const f = Math.round(Number(t) * Number(fps));
      const r = Math.round(Number(fps));
      const pad = (n: number) => String(n).padStart(2, '0');
      return `${Math.floor(f / (3600 * r))}:${pad(Math.floor(f / (60 * r)) % 60)}:${pad(Math.floor(f / r) % 60)}:${pad(f % r)}`;
    });
    def('currentFormatToTime', (s: unknown, fps: unknown) => {
      const parts = String(s).split(/[:;]/).map(Number);
      const r = Math.round(Number(fps));
      const [h = 0, m = 0, sec = 0, fr = 0] = parts.length === 4 ? parts : [0, 0, 0, parts[0] ?? 0];
      return (((h * 60 + m) * 60 + sec) * r + fr) / Number(fps);
    });
    def('generateRandomNumber', () => this.rng());
    def('ScriptUI', this._toScript({ version: '6.2', environment: { keyboardState: { shiftKey: false, ctrlKey: false, altKey: false, metaKey: false } } }));
    // depth instrumentation
    g['__aebD'] = vm.runInContext(`({d:0,max:${this._opts.maxDepth},seen:0})`, realm.ctx);
    def('__aebOverrun', () => {
      host._violation('STACK_OVERRUN', `a call nested deeper than runtime.maxDepth (${host._opts.maxDepth}); ExtendScript overruns at 479 frames (measured p08) and no runtime routine may recurse`, 'script');
      host._trap('stack-overrun', 'script', `depth > ${host._opts.maxDepth}`);
      throw host.innerError('InternalError', 'Stack overrun');
    });
  }

  _globalObject(): unknown {
    return this.realm?.global ?? null;
  }

  private readText(v: string, opts: RunOptions): string | null {
    if (opts.text !== undefined && v === opts.file) return opts.text;
    const b = this._vfs.readFile(v);
    if (b === null) return null;
    let s = b.toString('utf8');
    if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
    if (opts.injectAfter && virtualBase(v) === opts.injectAfter.file) s = `${s}\n${opts.injectAfter.text}`;
    return s;
  }

  private load(opts: RunOptions): { text: string; filename: string } {
    const flat = flatten(opts.file, (v) => this.readText(v, opts), opts.extraIncludeDirs ?? []);
    const raw = (v: string): Buffer | null => {
      if (opts.text !== undefined && v === opts.file) return Buffer.from(opts.text, 'utf8');
      return this._vfs.readFile(v);
    };
    const findings = [...gate(flat, raw)];
    const inst = instrument(flat);
    findings.push(...inst.findings);
    for (const f of findings) this._violation(f.code, `${this._displayPath(f.file)}:${f.line}: ${f.detail}`, 'script');
    const filename = `fakeae://${opts.label.replace(/[^A-Za-z0-9_-]/g, '_')}-${++this.evalSeq}`;
    this.lineMaps.set(filename, flat);
    return { text: inst.text, filename };
  }

  /** Runs one script in a fresh realm against the current project model. */
  run(opts: RunOptions): RunOutcome {
    this._runLabel = opts.label;
    this._scriptFileName = opts.file;
    const firstWindow = this._log.windows.length;
    const realm = this.makeRealm(opts.label);
    let loaded: { text: string; filename: string };
    try {
      loaded = this.load(opts);
    } catch (e) {
      if (e instanceof ScriptLoadError) {
        this._dialog('parse-error', `Unable to execute script at line ${e.line}. ${e.message}`);
        throw new FakeAeError(e.code === 'INCLUDE_MISSING' ? 'INCLUDE_MISSING' : 'SCRIPT_PARSE_ERROR', this.displayText(e.message), { calls: this._log });
      }
      throw e;
    }
    let value: unknown;
    let error: string | null = null;
    try {
      if (opts.prelude) vm.runInContext(opts.prelude, realm.ctx, { filename: 'fakeae://prelude', timeout: this._opts.timeoutMs });
      value = vm.runInContext(loaded.text, realm.ctx, { filename: loaded.filename, timeout: this._opts.timeoutMs });
    } catch (e) {
      if (e !== null && typeof e === 'object' && (e as { code?: string }).code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') {
        throw new FakeAeError('SCRIPT_TIMEOUT', `${opts.label} ran longer than ${this._opts.timeoutMs} ms`, { calls: this._log });
      }
      const err = e as { name?: string; message?: string; stack?: string };
      const loc = this.lineOf(String(err?.stack ?? ''));
      error = `${err?.name ?? 'Error'}: ${err?.message ?? String(e)}`;
      this._log.uncaught.push({ run: opts.label, message: this.displayText(error), line: loc?.line ?? null, file: loc ? this._displayPath(loc.file) : null });
      this._dialog('error', `Unable to execute script at line ${loc?.line ?? '?'}. ${error}`);
    }
    const d = realm.global['__aebD'] as { seen?: number } | undefined;
    this._log.maxDepthSeen = Math.max(this._log.maxDepthSeen, Number(d?.seen ?? 0));
    // every PNG existed by the end of the run (measured p01)
    this._vfs.flush(Number.POSITIVE_INFINITY);
    this.checkWindows(opts.file, firstWindow);
    const plain = this.plainValue(value);
    this.realm = null;
    return { value: plain, error };
  }

  /**
   * An unattended run (EVIDENCE/.unattended beside the script, what `aeb ae run` writes) ends with no window of its own
   * open: nobody is there to close it, and AE 26.5 kept such windows until it quit (2026-10-30). Windows of earlier
   * runs are not judged here, because each fake run has a fresh realm and cannot reach them; test/runtime does.
   */
  private checkWindows(file: string, firstWindow: number): void {
    const dir = virtualParent(file);
    if (dir === null || this._vfs.stat(`${dir}/EVIDENCE/.unattended`) !== 'file') return;
    for (const w of this._log.windows.slice(firstWindow)) {
      if (!w.closed) this._violation('WINDOW_LEFT_OPEN', `an unattended run left the ${w.type} "${w.title}" open`, 'script');
    }
  }

  /** $.evalFile in the current realm. */
  _evalFile(v: string): unknown {
    const realm = this.realm;
    if (!realm) throw aeError('$.evalFile outside a script run');
    if (this._vfs.stat(v) !== 'file') throw aeError(`File or folder does not exist: ${this._displayPath(v)}`);
    const saved = this._scriptFileName;
    const loaded = this.load({ file: v, label: `${this._runLabel}-evalFile` });
    try {
      return vm.runInContext(loaded.text, realm.ctx, { filename: loaded.filename, timeout: this._opts.timeoutMs });
    } finally {
      this._scriptFileName = saved;
    }
  }

  /** Called when a script reads a .jsx through File.read (chunks evaluated with eval): AE parses it as ES3. */
  _noteScriptRead(v: string, text: string): void {
    const key = `${v}|${text.length}`;
    if (this.scriptReads.has(key)) return;
    this.scriptReads.add(key);
    try {
      parse(text, { ecmaVersion: 3, allowReserved: true, sourceType: 'script' });
    } catch (e) {
      this._violation('CHUNK_NOT_ES3', `${this._displayPath(v)}: ${(e as Error).message}`, 'script');
    }
    if (/[^\x09\x0a\x0d\x20-\x7e]/.test(text)) this._violation('NON_ASCII', `${this._displayPath(v)}: raw non-ASCII in a chunk read by File.read`, 'script');
  }

  private plainValue(v: unknown, depth = 0): unknown {
    if (v === null || v === undefined) return v ?? null;
    if (typeof v !== 'object') return typeof v === 'function' ? '<function>' : v;
    if (depth > 32) return '<deep>';
    const t = this.unwrap(v);
    if (t) return this.summarize(t);
    // script-realm arrays have no map (the realm strips it), so copy by index
    if (Array.isArray(v)) {
      const out: unknown[] = [];
      for (let i = 0; i < v.length; i++) out.push(this.plainValue(v[i], depth + 1));
      return out;
    }
    const o: Record<string, unknown> = {};
    for (const k of Object.keys(v as object)) o[k] = this.plainValue((v as Record<string, unknown>)[k], depth + 1);
    return o;
  }

  // ---------------------------------------------------------------------------------------------------------
  // model services

  _selectOwner(owner: Owner): void {
    if (owner instanceof LayerApi) owner._selected = true;
  }
  _layerApiFor(owner: Owner): unknown {
    return owner instanceof LayerApi ? owner : null;
  }
  _isComp(v: unknown): boolean {
    return v instanceof CompItemApi;
  }
  _isItem(v: unknown): boolean {
    return v instanceof ItemApi;
  }
  _cloneLayer(src: LayerApi, comp: CompItemApi): LayerApi {
    return copyLayerInto(this, src, comp);
  }
  _applyPreset(layer: LayerApi, file: unknown): void {
    applyPreset(this, layer, file);
  }
  _effectList(): { displayName: string; matchName: string; category: string; version: string }[] {
    return MATCHNAMES.rows
      .filter((r) => r.container === 'effect' && rowExists(this, r.mn))
      .map((r) => ({ displayName: r.name, matchName: r.mn, category: 'fake', version: r.minVersion }));
  }
  _usedFontNames(): string[] {
    const out = new Set<string>();
    for (const c of this.project._comps()) {
      for (const l of c._layers) {
        if (l instanceof TextLayerApi) {
          const s = l._docState();
          out.add(s.font);
          for (const r of s.runs) if (r.attrs.font) out.add(r.attrs.font);
        }
      }
    }
    return [...out];
  }

  /** A new text layer's document under FakeAeOptions.textPanel: the panels' state for every member, as p49 read the defaults of its run. */
  _panelText(s: TextState, target: string): TextState {
    const members = Object.keys(this._opts.textPanel);
    if (members.length === 0) return s;
    const doc = new TextDocumentApi(this, undefined, s);
    applyPanel(doc, this._opts.textPanel);
    this._trap('text-takes-panel', target, `a new text layer took the panels' ${members.join(', ')}`);
    return doc._s;
  }

  /** A value written to a Source Text property: the layer keeps its box, fonts register (p03), runs reset on strings. */
  _textIn(p: PropNode, v: unknown, base: TextState): TextState {
    const { state, resetRuns } = textValueIn(v, base);
    if (resetRuns) this._trap('text-setvalue-order', p.path(), 'setValue(string) kept the attributes and reset every character run');
    if (typeof v === 'string' && /\n/.test(v)) this._trap('newline-reads-cr', p.path(), 'line feeds stored as a single carriage return');
    // setValue never turns point text into box text or back: the layer's kind (the base document's) wins, and a
    // detached `new TextDocument()` set on a box layer keeps the layer's box geometry
    state.boxText = base.boxText;
    if (base.boxText && !(v instanceof TextDocumentApi && v._s.boxText)) {
      state.boxTextSize = [...base.boxTextSize] as [number, number];
      state.boxTextPos = [...base.boxTextPos] as [number, number];
    }
    for (const font of [state.font, ...state.runs.map((r) => r.attrs.font).filter((f): f is string => typeof f === 'string')]) {
      if (!this._fonts.isInstalled(font)) {
        if (!this._fonts.substitutes.has(font)) this._trap('font-substitute-same-run', p.path(), `${font} is not installed; isSubstitute reads true in this run`);
        this._fonts.use(font);
      }
    }
    if (state.boxFirstBaselineAlignmentMinimum > 0) this._trap('first-baseline-minimum-absolute', p.path(), `first baseline ${state.boxFirstBaselineAlignmentMinimum} px below the box top`);
    if (state.boxText) this._trap('box-text-centred', p.path(), `boxTextPos ${state.boxTextPos.join(', ')}`);
    return state;
  }
  _textOut(_p: PropNode, s: TextState): TextDocumentApi {
    const d = new TextDocumentApi(this, undefined, s);
    d._layout = layoutText(this, s);
    return d;
  }

  /**
   * Section 3.1: the path lint of build and of the fake-AE File shim. Any file or folder path the scripts name below the
   * bundle root (EVIDENCE/run-<nn>.aep, frame-<n>.png, the project save, presets, assets) must pass src/build/slug.ts
   * lintPath; a path that does not is a PATH_REJECTED violation.
   */
  _lintEmittedPath(vpath: string, what: string): void {
    const root = this._bundleRoot;
    if (root === null || !vpath.startsWith(`${root}/`)) return;
    const rel = vpath.slice(root.length + 1);
    const problems = lintPath(rel);
    if (problems.length) this._violation('PATH_REJECTED', `${what} ${rel}: ${problems.join('; ')} (3.1 path lint)`);
  }
  _saveProject(project: ProjectApi, vpath: string): void {
    this._lintEmittedPath(vpath, 'project.save to');
    const parent = virtualParent(vpath);
    if (parent !== null && this._vfs.stat(parent) !== 'dir') throw aeError(`Unable to save the project: the folder ${this._displayPath(parent)} does not exist.`);
    const buf = serializeProject(this, project);
    this._vfs.writeFile(vpath, buf, this._now);
    const snap = cloneGraph(project, this);
    this.savedProjects.set(vpath, snap);
    // dirty false after a save, to a copy or back (p44 b_save_copy): the project as saved is what the next step stood at
    project._dirty = false;
    this._undoState(project).saved = snap;
    const channels = [...new Set(project._items.map((i) => /^AEB:([^:]+):/.exec(i._name)?.[1]).filter((x): x is string => x !== undefined))];
    this._log.saves.push({ run: this._runLabel, file: this._displayPath(vpath), channels });
    this._advance(50);
  }
  _closeProject(project: ProjectApi): void {
    project._closed = true;
    if (this._app._project === project) this._app._project = new ProjectApi(this);
    this._activeViewer = null;
  }
  _openProject(vpath: string): ProjectApi {
    const snap = this.savedProjects.get(vpath);
    if (!snap) {
      if (this._vfs.stat(vpath) === 'file') {
        this._unmodeled('Application', 'open(a project this fake did not save)');
        throw aeError(`The fake can only reopen projects it saved itself (${this._displayPath(vpath)}).`);
      }
      throw aeError(`File or folder does not exist: ${this._displayPath(vpath)}`);
    }
    const p = cloneGraph(snap, this);
    p._closed = false;
    p._file = vpath;
    p._dirty = false;
    this._app._project._closed = true;
    this._app._project = p;
    // a project opened holds no history (p59 reopen), and stands as saved
    this._undoState(p).saved = snap;
    return p;
  }

  // ---------------------------------------------------------------------------------------------------------
  // dirty and the undo history (p44 d_dirty, f_undo; p59)

  _undoState(p: ProjectApi): UndoState {
    let s = this.history.get(p);
    if (s === undefined) {
      s = { saved: null, steps: [], group: null, loose: false };
      this.history.set(p, s);
    }
    return s;
  }

  /** Whether a call or a setter on t writes the project: one of its objects, and no read. */
  _isEdit(t: ApiObject, member: string): boolean {
    if (READ_MEMBERS.has(member) || NOT_EDITS.has(member)) return false;
    return (
      t instanceof ProjectApi || t instanceof ItemApi || t instanceof LayerApi || t instanceof PropertyBaseApi || t instanceof ItemCollectionApi ||
      t instanceof LayerCollectionApi || t instanceof SolidSourceApi || t instanceof FileSourceApi || t instanceof PlaceholderSourceApi ||
      t instanceof RenderQueueApi || t instanceof RenderQueueItemsApi || t instanceof RenderQueueItemApi || t instanceof OutputModuleApi
    );
  }

  _edit(t: ApiObject, member: string): EditMark | null {
    return this._isEdit(t, member) ? this._edited(this._app._project) : null;
  }

  /**
   * An edit of the open project, before it is applied: the project reads dirty from here (p44 d_dirty), and its history takes what it stood
   * at, once a group at the first write inside it, so a group with no write is no step (p59 empty_group), and once a run of writes outside
   * any group. Where nothing was written since the last save or open that state is the project as saved, and no copy is made. Writes outside
   * a group are one step a run here, where After Effects makes each its own: the runtime never undoes anything but its own group.
   */
  _edited(p: ProjectApi): EditMark {
    const mark: EditMark = { project: p, wasClean: !p._dirty, grouped: false, pushed: false };
    p._dirty = true;
    if (!this._opts.undoHistory || p._closed) return mark;
    const st = this._undoState(p);
    const before = (): ProjectApi => (mark.wasClean && st.saved !== null ? st.saved : cloneGraph(p, this));
    if (st.group !== null) {
      if (st.group.snap === null) {
        st.group.snap = before();
        mark.grouped = true;
      }
    } else if (!st.loose) {
      st.loose = true;
      st.steps.push({ name: '', snap: before() });
      mark.pushed = true;
    }
    return mark;
  }

  /** A write After Effects refused: no step, and dirty as it was. */
  _unedit(mark: EditMark | null): void {
    if (mark === null) return;
    const st = this.history.get(mark.project);
    if (mark.grouped && st?.group) st.group.snap = null;
    if (mark.pushed && st) {
      st.steps.pop();
      st.loose = false;
    }
    if (mark.wasClean) mark.project._dirty = false;
  }

  _groupBegin(name: string): void {
    const st = this._undoState(this._app._project);
    st.group = { name, snap: null };
    st.loose = false;
  }

  _groupEnd(): void {
    const st = this._undoState(this._app._project);
    const g = st.group;
    st.group = null;
    st.loose = false;
    if (g === null) return;
    if (g.snap === null) {
      this._trap('undo-empty-group', 'app', `the undo group "${g.name}" held no write, so it is no undo step`);
      return;
    }
    st.steps.push({ name: g.name, snap: g.snap });
  }

  /**
   * app.executeCommand(16): the last step taken back (p44 f_undo, p59), the project left on its file and dirty. The fake stands a copy of the
   * project as it was in place of the open one, so every reference held before the Undo throws, where After Effects keeps one to what still
   * stands (p44): pessimistic, so a script finds everything again after an Undo.
   */
  _undo(): void {
    const p = this._app._project;
    const st = this.history.get(p);
    const step = st?.steps.pop();
    if (st === undefined || step === undefined) {
      this._trap('undo-nothing', 'project', 'an Undo with no history changed nothing (p59 reopen: the history goes with a close)');
      return;
    }
    const back = cloneGraph(step.snap, this);
    back._closed = false;
    back._file = p._file;
    back._dirty = true;
    p._closed = true;
    this._app._project = back;
    this._activeViewer = null;
    const next = this._undoState(back);
    next.steps = st.steps;
    next.saved = st.saved;
    this._trap('undo-command', 'project', `an Undo took back ${step.name === '' ? 'the writes outside any group' : `the group "${step.name}"`}`);
  }

  /** Writes the overlay (saved projects, frames, files) under outDir, bundle-relative where possible. */
  persist(outDir: string, bundleReal?: string): string[] {
    const bundleV = bundleReal ? realToVirtual(bundleReal) : null;
    const written: string[] = [];
    for (const f of this._vfs.files()) {
      const rel = bundleV && f.path.startsWith(`${bundleV}/`) ? f.path.slice(bundleV.length + 1) : path.join('_abs', f.path);
      const dest = path.join(outDir, rel);
      mkdirSync(path.dirname(dest), { recursive: true });
      writeFileSync(dest, f.data);
      written.push(dest);
    }
    return written;
  }
}
