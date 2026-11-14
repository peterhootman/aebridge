// app, app.preferences, app.settings, $, menu commands, and the ScriptUI stand-ins.
//
// Measured (p07): findMenuCommandId names and ids; executeCommand(2004) Deselect All clears selected layers and
// properties in one call; with exactly one layer selected 9000..9008 each switch the matching layer style on
// (Blending Options turns on with the first); 9009..9012 do nothing; "Hide Shy Layers" resolves to a negative id
// and executing it does nothing; "Create Shapes from Vector Layer" (3973) on a selected SVG footage layer adds a
// '<name> Outlines' shape layer above it and switches the footage off (p11). Measured (p01): app.version 26.5x89, buildNumber 89, $.version 4.5.6, $.os
// "Macintosh OS 26.5.1/64"; the preference Pref_SCRIPTING_FILE_NETWORK_SECURITY in "Main Pref Section" read 0.
// Pessimistic (section 12.2, not measured): a menu command acts on the active comp only, so against a comp that
// is not the active item it does nothing; the runtime's readback-and-retry with openInViewer (6.6) exercises it.
import { ApiObject } from '../api.ts';
import type { FakeAe } from '../host.ts';
import { aeError, type CallLog } from '../types.ts';
import { FileApi, resolveScriptPath } from './files.ts';
import { CompItemApi, createShapesFromVectorLayer, ProjectApi } from './items.ts';
import type { LayerApi } from './layers.ts';
import type { GroupNode } from './props.ts';
import { FontsApi } from './text.ts';

/** findMenuCommandId as measured on 26.5 (p07); names AE did not find return 0. */
export const MENU_IDS: Record<string, number> = {
  'Deselect All': 2004,
  'Convert Expression to Keyframes': 2639,
  'Rove Across Time': 3153,
  'Create Shapes from Vector Layer': 3973,
  'Create Shapes from Text': 3781,
  'Convert To Bezier Path': 4162,
  'Easy Ease': 2509,
  'Select All': 23,
  'Keyframe Interpolation...': 2227,
  'Separate Dimensions': 3764,
  'Fit to Comp': 2156,
  'Auto-Orient...': 2165,
  'Hide Shy Layers': -16580618,
  'Drop Shadow': 9000,
  'Inner Shadow': 9001,
  'Outer Glow': 9002,
  'Inner Glow': 9003,
  'Bevel and Emboss': 9004,
  Satin: 9005,
  'Color Overlay': 9006,
  'Gradient Overlay': 9007,
  Stroke: 9008,
};

/** Layer-style command id -> the ADBE Layer Styles child it switches on (measured p07). */
export const STYLE_COMMANDS: Record<number, string> = {
  9000: 'dropShadow/enabled',
  9001: 'innerShadow/enabled',
  9002: 'outerGlow/enabled',
  9003: 'innerGlow/enabled',
  9004: 'bevelEmboss/enabled',
  9005: 'chromeFX/enabled',
  9006: 'solidFill/enabled',
  9007: 'gradientFill/enabled',
  9008: 'frameFX/enabled',
};

export const VERSION_STRINGS: Record<string, { version: string; build: number }> = {
  '24.0': { version: '24.0x46', build: 46 },
  '24.6': { version: '24.6x55', build: 55 },
  '25.1': { version: '25.1x31', build: 31 },
  '26.5': { version: '26.5x89', build: 89 },
};

export class PreferencesApi extends ApiObject {
  readonly _store = new Map<string, unknown>();
  _path(): string {
    return 'app.preferences';
  }
  _className(): string {
    return 'Preferences';
  }
  _key(section: unknown, key: unknown): string {
    return `${String(section)}|${String(key)}`;
  }
  _lookup(section: unknown, key: unknown): unknown {
    const s = String(section);
    const k = String(key);
    if (k === 'Pref_SCRIPTING_FILE_NETWORK_SECURITY') {
      const which = this._host._opts.prefSection;
      const name = which === 'main' ? 'Main Pref Section' : which === 'v2' ? 'Main Pref Section v2' : null;
      if (name !== null && s === name) return this._host._writePref ? 1 : 0;
      return undefined;
    }
    return this._store.get(this._key(s, k));
  }
  havePref(section: unknown, key: unknown, _type?: unknown): boolean {
    return this._lookup(section, key) !== undefined;
  }
  getPrefAsLong(section: unknown, key: unknown, _type?: unknown): number {
    const v = this._lookup(section, key);
    if (v === undefined) throw aeError(`Unable to read the preference ${String(key)} in ${String(section)}.`);
    return Math.trunc(Number(v));
  }
  getPrefAsFloat(section: unknown, key: unknown, _type?: unknown): number {
    const v = this._lookup(section, key);
    if (v === undefined) throw aeError(`Unable to read the preference ${String(key)} in ${String(section)}.`);
    return Number(v);
  }
  getPrefAsString(section: unknown, key: unknown, _type?: unknown): string {
    const v = this._lookup(section, key);
    if (v === undefined) throw aeError(`Unable to read the preference ${String(key)} in ${String(section)}.`);
    return String(v);
  }
  getPrefAsBool(section: unknown, key: unknown, _type?: unknown): boolean {
    const v = this._lookup(section, key);
    if (v === undefined) throw aeError(`Unable to read the preference ${String(key)} in ${String(section)}.`);
    return Boolean(v);
  }
  _save(section: unknown, key: unknown, value: unknown): void {
    this._host._violation('PREFERENCE_WRITTEN', `the script wrote the preference ${String(key)} in ${String(section)}; the bridge never changes AE preferences`, this._path());
    this._store.set(this._key(section, key), value);
  }
  savePrefAsLong(section: unknown, key: unknown, value: unknown, _type?: unknown): void {
    this._save(section, key, Math.trunc(Number(value)));
  }
  savePrefAsFloat(section: unknown, key: unknown, value: unknown, _type?: unknown): void {
    this._save(section, key, Number(value));
  }
  savePrefAsString(section: unknown, key: unknown, value: unknown, _type?: unknown): void {
    this._save(section, key, String(value));
  }
  savePrefAsBool(section: unknown, key: unknown, value: unknown, _type?: unknown): void {
    this._save(section, key, Boolean(value));
  }
  saveToDisk(): void {}
  reload(): void {}
}

export class SettingsApi extends ApiObject {
  readonly _store = new Map<string, string>();
  _path(): string {
    return 'app.settings';
  }
  _className(): string {
    return 'Settings';
  }
  haveSetting(section: unknown, key: unknown): boolean {
    return this._store.has(`${String(section)}|${String(key)}`);
  }
  getSetting(section: unknown, key: unknown): string {
    const v = this._store.get(`${String(section)}|${String(key)}`);
    if (v === undefined) throw aeError(`Unable to read the setting ${String(key)} in ${String(section)}.`);
    return v;
  }
  saveSetting(section: unknown, key: unknown, value: unknown): void {
    this._store.set(`${String(section)}|${String(key)}`, String(value));
  }
}

export class ApplicationApi extends ApiObject {
  _clipboard: LayerApi[] = [];
  _project: ProjectApi;
  readonly _prefs: PreferencesApi;
  readonly _settings: SettingsApi;
  readonly _fontsApi: FontsApi;
  _undoDepth = 0;
  _suppress = 0;
  constructor(host: FakeAe) {
    super(host);
    this._project = new ProjectApi(host);
    this._prefs = new PreferencesApi(host);
    this._settings = new SettingsApi(host);
    this._fontsApi = new FontsApi(host);
  }
  _path(): string {
    return 'app';
  }
  _className(): string {
    return 'Application';
  }
  override _hasMember(name: string): boolean {
    if (name === 'fonts') return this._host._version >= 24.0;
    return true;
  }
  get version(): string {
    return this._host._appVersion;
  }
  get buildNumber(): number {
    return this._host._buildNumber;
  }
  get buildName(): string {
    return this._host._appVersion;
  }
  get isWatchFolder(): boolean {
    return false;
  }
  get isRenderEngine(): boolean {
    return false;
  }
  get isUISuppressed(): boolean {
    return this._suppress > 0;
  }
  get language(): number {
    return 0;
  }
  get memoryInUse(): number {
    return 512 * 1024 * 1024;
  }
  get project(): ProjectApi {
    return this._project;
  }
  get preferences(): PreferencesApi {
    return this._prefs;
  }
  get settings(): SettingsApi {
    return this._settings;
  }
  get fonts(): FontsApi {
    return this._fontsApi;
  }
  get activeViewer(): null {
    return null;
  }
  get effects(): { displayName: string; matchName: string; category: string; version: string }[] {
    return this._host._effectList();
  }
  get exitCode(): number {
    return 0;
  }
  set exitCode(_v: unknown) {}
  get exitAfterLaunchAndEval(): boolean {
    return false;
  }
  set exitAfterLaunchAndEval(_v: unknown) {}
  get saveProjectOnCrash(): boolean {
    return true;
  }
  set saveProjectOnCrash(_v: unknown) {}
  get onError(): null {
    return null;
  }
  set onError(_v: unknown) {}
  newProject(): ProjectApi {
    this._host._closeProject(this._project);
    return this._project;
  }
  open(file?: unknown): ProjectApi | null {
    if (file === undefined || file === null) {
      this._host._dialog('open-dialog', 'app.open() without a file (no human)');
      return null;
    }
    const vpath = file instanceof FileApi ? file._vpath : resolveScriptPath(this._host, file);
    return this._host._openProject(vpath);
  }
  quit(): void {
    this._host._note('app', 'quit', 'app.quit() ignored by the fake');
  }
  activate(): void {}
  purge(_target: unknown): void {}
  /** One undo step for everything written while the outermost group is open, a group opened inside it included (p59 nested); FakeAe._groupBegin. */
  beginUndoGroup(name?: unknown): void {
    if (this._undoDepth === 0) this._host._groupBegin(String(name ?? ''));
    this._undoDepth++;
  }
  endUndoGroup(): void {
    if (this._undoDepth === 0) return;
    this._undoDepth--;
    if (this._undoDepth === 0) this._host._groupEnd();
  }
  beginSuppressDialogs(): void {
    this._suppress++;
  }
  endSuppressDialogs(_alert?: unknown): void {
    if (this._suppress > 0) this._suppress--;
  }
  setMemoryUsageLimits(_a: unknown, _b: unknown): void {}
  setSavePreferencesOnQuit(_v: unknown): void {}
  scheduleTask(_code: unknown, _delay: unknown, _repeat: unknown): number {
    this._host._unmodeled('Application', 'scheduleTask');
    return 0;
  }
  cancelTask(_id: unknown): void {}
  findMenuCommandId(name: unknown): number {
    return MENU_IDS[String(name)] ?? 0;
  }
  /**
   * Edit Paste (measured p52 paste): a new id each time, a cut one included, the comment, marker and keys kept, directly above the first selected layer or on top, and selected.
   * A name the comp holds is numbered, and one it does not hold is kept. A child pasted with its parent points at the pasted parent.
   */
  _paste(comp: CompItemApi): void {
    const at = comp._layers.findIndex((l) => l._selected);
    const made = new Map<LayerApi, LayerApi>();
    const list = [...this._clipboard];
    for (const [i, src] of list.entries()) {
      const name = comp._layers.some((l) => l.name === src.name) ? src._copyName() : src.name;
      const copy = this._host._cloneLayer(src, comp);
      copy._name = name;
      comp._layers.splice(Math.max(at, 0) + i, 0, copy);
      made.set(src, copy);
      this._host._trap('paste-new-id', `layer#${copy._id}`, `layer#${src._id} pasted on a new id`);
    }
    for (const [src, copy] of made) copy._parent = src._parent ? (made.get(src._parent) ?? (src._comp === comp ? src._parent : null)) : null;
    for (const l of comp._layers) l._selected = [...made.values()].includes(l);
  }
  executeCommand(id: unknown): void {
    const n = Number(id);
    this._host._advance(n === 2004 ? 0.2 : 1);
    if (n === 16) {
      // Edit > Undo (p44 f_undo, p59): FakeAe._undo
      this._host._undo();
      return;
    }
    // a command that writes the project is an edit of it: not the selection (2004, 23) and not a copy (19), which leave it clean (p44 d_dirty)
    if (n !== 2004 && n !== 23 && n !== 19 && n !== MENU_IDS['Hide Shy Layers'] && !(n >= 9009 && n <= 9012)) this._host._edited(this._project);
    const active = this._project._activeItem;
    const comp = active instanceof CompItemApi ? active : null;
    const needsComp = n === 2004 || n === 23 || STYLE_COMMANDS[n] !== undefined || n === 3764 || n === 3973 || n === 18 || n === 19 || n === 20;
    if (needsComp && comp === null) {
      this._host._trap('command-inactive-comp', 'app', `executeCommand(${n}) with no active comp did nothing`);
      return;
    }
    if (n === 2004) {
      // Deselect All: layers and properties in one call (measured p07)
      for (const l of (comp as CompItemApi)._layers) {
        l._selected = false;
        for (const d of l._root.descendants()) d.selected = false;
      }
      this._host._trap('deselect-all-clears', (comp as CompItemApi)._path(), 'layers and properties deselected');
      return;
    }
    if (n === 23) {
      for (const l of (comp as CompItemApi)._layers) l._selected = true;
      return;
    }
    if (n === 18 || n === 19) {
      const sel = (comp as CompItemApi)._layers.filter((l) => l._selected);
      if (sel.length > 0) this._clipboard = sel;
      if (n === 18) for (const l of sel) l.remove();
      return;
    }
    if (n === 20) {
      this._paste(comp as CompItemApi);
      return;
    }
    const style = STYLE_COMMANDS[n];
    if (style !== undefined) {
      const sel = (comp as CompItemApi)._layers.filter((l) => l._selected);
      for (const l of sel) {
        const styles = l._root.group('ADBE Layer Styles');
        if (!styles) continue;
        const g = styles.find(style) as GroupNode | undefined;
        if (!g) continue;
        g.enabled = true;
        g.applied = true;
        styles.enabled = true;
        styles.applied = true;
        const blend = styles.find('ADBE Blend Options Group');
        if (blend) blend.enabled = true;
      }
      if (sel.length > 0) this._host._trap('layer-style-command', (comp as CompItemApi)._path(), `${style} switched on for ${sel.length} layer(s)`);
      return;
    }
    if (n === 3764) {
      for (const p of (comp as CompItemApi).selectedProperties) {
        const api = p as unknown as { matchName: string; dimensionsSeparated: boolean };
        if (api.matchName === 'ADBE Position') api.dimensionsSeparated = true;
      }
      return;
    }
    if (n === 3973) {
      const c = comp as CompItemApi;
      for (const l of c._layers.filter((x) => x._selected)) createShapesFromVectorLayer(this._host, c, l);
      return;
    }
    if (n === MENU_IDS['Hide Shy Layers']) {
      this._host._trap('hide-shy-command-noop', 'app', 'the Hide Shy Layers menu id does nothing; set comp.hideShyLayers');
      return;
    }
    if (n >= 9009 && n <= 9012) return;
    this._host._unmodeled('executeCommand', String(n));
  }
}

/** `$`: the ExtendScript engine object. */
export class DollarApi extends ApiObject {
  _path(): string {
    return '$';
  }
  _className(): string {
    return '$';
  }
  get fileName(): string {
    return this._host._scriptFileName;
  }
  get version(): string {
    return '4.5.6';
  }
  get engineName(): string {
    return 'main';
  }
  get buildDate(): string {
    return 'Mon Jan 01 2024 00:00:00 GMT+0000';
  }
  get os(): string {
    return this._host._os === 'win' ? 'Windows/64 10.0' : 'Macintosh OS 26.5.1/64';
  }
  get includePath(): string {
    return '';
  }
  set includePath(_v: unknown) {}
  get level(): number {
    return 0;
  }
  get locale(): string {
    return 'en_US';
  }
  get decimalPoint(): string {
    return '.';
  }
  get memCache(): number {
    return 102400; // measured p08
  }
  get error(): null {
    return null;
  }
  get screens(): unknown[] {
    return [];
  }
  get global(): unknown {
    return this._host._globalObject();
  }
  /** Microseconds since the previous read (it resets on read), on the virtual clock. */
  get hiresTimer(): number {
    return this._host._hires();
  }
  sleep(ms: unknown): void {
    this._host._advance(Number(ms));
  }
  writeln(...parts: unknown[]): void {
    this._host._dialog('writeln', parts.map(String).join(''));
  }
  write(...parts: unknown[]): void {
    this._host._dialog('write', parts.map(String).join(''));
  }
  gc(): void {}
  bp(): void {}
  evalFile(file: unknown, _timeout?: unknown): unknown {
    const v = file instanceof FileApi ? file._vpath : resolveScriptPath(this._host, file);
    return this._host._evalFile(v);
  }
  getenv(name: unknown): string | null {
    return String(name) === 'HOME' ? '/Users/fake' : null;
  }
  setenv(_name: unknown, _value: unknown): void {}
  colorPicker(_c?: unknown): number {
    this._host._dialog('colorPicker', 'colorPicker (no human)');
    return -1;
  }
}

/** ScriptUI controls: a property bag with the methods the runtime's palettes call. A Window is entered in CallLog.windows. */
export class ControlApi extends ApiObject {
  readonly _type: string;
  readonly _props = new Map<string, unknown>();
  readonly _children: ControlApi[] = [];
  readonly _id: number;
  /** The CallLog.windows row of a Window; null for a control. */
  _ledger: CallLog['windows'][number] | null = null;
  constructor(host: FakeAe, type: string, text?: unknown) {
    super(host);
    this._type = type;
    this._id = host._nextControlId();
    if (text !== undefined) this._props.set('text', String(text));
  }
  _path(): string {
    return `ui#${this._id}:${this._type}`;
  }
  _className(): string {
    return this._type === 'window' || this._type === 'palette' || this._type === 'dialog' ? 'Window' : 'Control';
  }
  override _attr(name: string): unknown {
    return this._props.get(name);
  }
  override _setAttr(name: string, value: unknown): boolean {
    this._props.set(name, value);
    return true;
  }
  get text(): string {
    return String(this._props.get('text') ?? '');
  }
  set text(v: unknown) {
    let s = String(v);
    const cap = this._host._opts.editTextMaxChars;
    if (this._type === 'edittext' && cap > 0 && s.length > cap) {
      this._host._trap('edittext-cap', this._path(), `EditText kept ${cap} of ${s.length} characters`);
      s = s.slice(0, cap);
    }
    this._props.set('text', s);
  }
  get type(): string {
    return this._type;
  }
  get children(): ControlApi[] {
    return [...this._children];
  }
  get layout(): { layout(): void; resize(): void } {
    return { layout: () => undefined, resize: () => undefined };
  }
  add(type: unknown, _bounds?: unknown, text?: unknown, _props?: unknown): ControlApi {
    const c = new ControlApi(this._host, String(type), text);
    this._children.push(c);
    return c;
  }
  remove(_c: unknown): void {}
  show(): number {
    this._host._dialog(`window:${this._type}`, this.text);
    if (this._ledger) this._ledger.shown = true;
    if (this._type !== 'dialog') return 0;
    // a modal show() returns only once the dialog has closed
    if (this._ledger) this._ledger.closed = true;
    return 2;
  }
  hide(): void {}
  /** Calls onClose first, as ScriptUI does; a window closed once stays closed. */
  close(_r?: unknown): void {
    if (!this._ledger || this._ledger.closed) return;
    this._callback('onClose');
    this._ledger.closed = true;
  }
  update(): void {}
  center(): void {}
  /** Runs the control's callback, as a click does ('onClick' by default). */
  notify(ev?: unknown): void {
    this._callback(ev === undefined ? 'onClick' : String(ev));
  }
  private _callback(name: string): void {
    const fn = this._props.get(name);
    if (typeof fn === 'function') (fn as () => unknown).call(undefined);
  }
}

export function newWindow(host: FakeAe, type: unknown, title?: unknown): ControlApi {
  const w = new ControlApi(host, String(type ?? 'palette'), title);
  w._ledger = { run: host._runLabel, type: w._type, title: w.text, shown: false, closed: false };
  host._log.windows.push(w._ledger);
  return w;
}

