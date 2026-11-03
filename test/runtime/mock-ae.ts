// A small Node model of the After Effects scripting surface the runtime and the exporter touch, for the
// runtime's own tests. It is not the fake AE of section 12.2 (test/fake-ae/ belongs to its own module); it
// exists so the hand-written ES3 can be executed before an integrator runs it on the live AE 26.5.
//
// Property trees come from src/ae/matchnames.json (childrenOf), so the matchNames the runtime uses must be
// rows of the table. The measured traps it models (probes/ae-26.5-macos/REPORT.md):
//   - a held property reference throws "Object is invalid" after a sibling is inserted in an indexed group (p02);
//   - setValue on a Dashes child before addProperty throws (the property is hidden, p12);
//   - setTemporalEaseAtKey needs exactly the arity of the value type and switches both sides to BEZIER;
//     setInterpolationTypeAtKey(LINEAR, LINEAR) after an ease discards it and is logged as a violation (p04);
//   - KeyframeEase rejects influence outside [0.1, 100]; TEXT_DOCUMENT keys accept HOLD only (p04);
//   - Position and Anchor Point are ThreeD_SPATIAL and Scale ThreeD (3 elements), COLOR 4 elements, spatial
//     tangents of the property's dimension (p04);
//   - File.open('w') throws with the write preference off (p01); project.save and saveFrameToPng work;
//   - setting leading turns autoLeading off; '\n' reads back as '\r' (p03).
//   - Phase 2 key surface: a key reads temporal continuous false, spatial continuous true (p04); a negative spatial speed
//     is stored as 0, COLOR and SHAPE too (p04, p16 d); auto-Bezier replaces a key's eases (p04 flags_set_true); roving moves
//     the key and leaves its neighbours' eases alone (p16 h); timeRemapEnabled makes two keys at the layer's start and
//     the start plus the source's duration, and removing the last one switches remapping off (p16 e, p17 c_remap);
//     animator properties arrive through addProperty, Tracking Amount brings Tracking Type (p06). The mock lists only the
//     added ones, where AE lists all 103 hidden (test/fake-ae models that); continuous true copies the in speed over the
//     out speed (p16 g), and the selector triple Units does not name is hidden, so a write to it throws (p16 f).
//   - Phase 1 surface: selection (layers and properties; a new layer becomes the only selected layer, likely),
//     executeCommand 2004 and 9000..9008 acting on the active comp only (the pessimistic case of P12: a command
//     against a closed comp does nothing until openInViewer), layer styles switched on only by the command
//     (setting enabled on a style group throws), applyPreset with both failure signatures (p02: nothing selected
//     adds a Shape Layer, a layer-only selection appends a Group), importFile and importPlaceholder, solids filed
//     into an auto-created Solids folder, layers.add for footage, solids and comps.
// The script runs in a node:vm context from which JSON, the ES5 array extras, Object.keys and
// String.prototype.trim have been deleted, like ExtendScript (p01).
import vm from 'node:vm';
import { childrenOf, lookup, type MatchRow } from '../../src/ae/matchnames.ts';

type Dict = Record<string, unknown>;

const ENUM_NAMES: Record<string, string[]> = {
  PropertyValueType: ['NO_VALUE', 'ThreeD_SPATIAL', 'ThreeD', 'TwoD_SPATIAL', 'TwoD', 'OneD', 'COLOR', 'CUSTOM_VALUE', 'MARKER',
    'LAYER_INDEX', 'MASK_INDEX', 'SHAPE', 'TEXT_DOCUMENT'],
  PropertyType: ['PROPERTY', 'INDEXED_GROUP', 'NAMED_GROUP'],
  KeyframeInterpolationType: ['LINEAR', 'BEZIER', 'HOLD'],
  BlendingMode: ['ADD', 'ALPHA_ADD', 'CLASSIC_COLOR_BURN', 'CLASSIC_COLOR_DODGE', 'CLASSIC_DIFFERENCE', 'COLOR', 'COLOR_BURN',
    'COLOR_DODGE', 'DANCING_DISSOLVE', 'DARKEN', 'DARKER_COLOR', 'DIFFERENCE', 'DISSOLVE', 'DIVIDE', 'EXCLUSION', 'HARD_LIGHT',
    'HARD_MIX', 'HUE', 'LIGHTEN', 'LIGHTER_COLOR', 'LINEAR_BURN', 'LINEAR_DODGE', 'LINEAR_LIGHT', 'LUMINESCENT_PREMUL',
    'LUMINOSITY', 'MULTIPLY', 'NORMAL', 'OVERLAY', 'PIN_LIGHT', 'SATURATION', 'SCREEN', 'SILHOUETE_ALPHA', 'SILHOUETTE_LUMA',
    'SOFT_LIGHT', 'STENCIL_ALPHA', 'STENCIL_LUMA', 'SUBTRACT', 'VIVID_LIGHT'],
  TrackMatteType: ['NO_TRACK_MATTE', 'ALPHA', 'ALPHA_INVERTED', 'LUMA', 'LUMA_INVERTED'],
  MaskMode: ['NONE', 'ADD', 'SUBTRACT', 'INTERSECT', 'LIGHTEN', 'DARKEN', 'DIFFERENCE'],
  ParagraphJustification: ['LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT',
    'FULL_JUSTIFY_LASTLINE_RIGHT', 'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL', 'MULTIPLE_JUSTIFICATIONS'],
  FontCapsOption: ['FONT_NORMAL_CAPS', 'FONT_SMALL_CAPS', 'FONT_ALL_CAPS', 'FONT_ALL_SMALL_CAPS'],
  BoxVerticalAlignment: ['TOP', 'CENTER', 'BOTTOM', 'JUSTIFY'],
  BoxAutoFitPolicy: ['NONE', 'HEIGHT_CURSOR', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE'],
  CloseOptions: ['DO_NOT_SAVE_CHANGES', 'PROMPT_TO_SAVE_CHANGES', 'SAVE_CHANGES'],
  AlphaMode: ['IGNORE', 'STRAIGHT', 'PREMULTIPLIED', 'NO_ALPHA'],
  ImportAsType: ['COMP_CROPPED_LAYERS', 'FOOTAGE', 'COMP', 'PROJECT'],
};

export const ENUMS: Record<string, Record<string, number>> = {};
let enumBase = 5000;
for (const [name, members] of Object.entries(ENUM_NAMES)) {
  const o: Record<string, number> = {};
  members.forEach((m, i) => { o[m] = enumBase + i; });
  ENUMS[name] = o;
  enumBase += 100;
}
const PVT = ENUMS['PropertyValueType']!;
const KIT = ENUMS['KeyframeInterpolationType']!;

const TYPE_TO_PVT: Record<string, string> = {
  OneD: 'OneD', TwoD: 'TwoD', TwoDSpatial: 'TwoD_SPATIAL', ThreeD: 'ThreeD', ThreeDSpatial: 'ThreeD_SPATIAL', Color: 'COLOR',
  Shape: 'SHAPE', TextDocument: 'TEXT_DOCUMENT', LayerIndex: 'LAYER_INDEX', MaskIndex: 'MASK_INDEX', Custom: 'CUSTOM_VALUE',
  NoValue: 'NO_VALUE',
};
const DIMS: Record<string, number> = { ThreeD_SPATIAL: 3, ThreeD: 3, TwoD_SPATIAL: 2, TwoD: 2, COLOR: 4, OneD: 1 };
const ARITY: Record<string, number> = { TwoD: 2, ThreeD: 3 };

const arr = (v: unknown): unknown[] => Array.from(v as ArrayLike<unknown>);
const clone = <T>(v: T): T => (v === undefined ? v : structuredClone(v));

// ------------------------------------------------------------------ files

export class Vfs {
  files = new Map<string, string>();
  dirs = new Set<string>(['/']);
  prefOn = false;
  log: string[] = [];
  addDir(path: string): void {
    let p = path.replace(/\/+$/, '');
    while (p && !this.dirs.has(p)) { this.dirs.add(p); p = p.slice(0, p.lastIndexOf('/')); }
  }
  write(path: string, text: string): void {
    this.addDir(path.slice(0, path.lastIndexOf('/')));
    this.files.set(path, text);
  }
}

function norm(path: string): string {
  let p = String(path).replace(/^file:\/\//, '');
  p = decodeURIComponent(p);
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return '/' + out.join('/');
}

function makeFileClasses(vfs: Vfs) {
  class FolderM {
    path: string;
    constructor(path: string) { this.path = norm(path); }
    get absoluteURI(): string { return this.path; }
    get fsName(): string { return this.path; }
    get name(): string { return this.path.slice(this.path.lastIndexOf('/') + 1); }
    get exists(): boolean { return vfs.dirs.has(this.path); }
    get parent(): FolderM | null { return this.path === '/' ? null : new FolderM(this.path.slice(0, this.path.lastIndexOf('/')) || '/'); }
    create(): boolean { vfs.addDir(this.path); return true; }
  }
  class FileM {
    path: string;
    encoding = 'ASCII';
    lineFeed = 'Macintosh';
    private mode: string | null = null;
    private buf = '';
    private pos = 0;
    constructor(path: string) { this.path = norm(path); }
    get absoluteURI(): string { return this.path; }
    get fsName(): string { return this.path; }
    get name(): string { return this.path.slice(this.path.lastIndexOf('/') + 1); }
    get exists(): boolean { return vfs.files.has(this.path); }
    get length(): number { return vfs.files.get(this.path)?.length ?? 0; }
    get parent(): FolderM { return new FolderM(this.path.slice(0, this.path.lastIndexOf('/')) || '/'); }
    open(mode: string): boolean {
      if (mode === 'w') {
        if (!vfs.dirs.has(this.parent.path)) return false;
        vfs.files.set(this.path, '');
        if (!vfs.prefOn) {
          throw new Error('Permission denied (is Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network enabled?)');
        }
        this.mode = 'w';
        this.buf = '';
        return true;
      }
      if (!this.exists) return false;
      this.mode = 'r';
      this.buf = vfs.files.get(this.path) ?? '';
      this.pos = 0;
      return true;
    }
    read(): string { const s = this.buf.slice(this.pos); this.pos = this.buf.length; return s; }
    write(s: string): boolean { if (this.mode !== 'w') return false; this.buf += String(s); return true; }
    close(): boolean { if (this.mode === 'w') { vfs.files.set(this.path, this.buf); vfs.log.push('write ' + this.path); } this.mode = null; return true; }
    remove(): boolean { return vfs.files.delete(this.path); }
    static openDialog(): null { vfs.log.push('openDialog'); return null; }
  }
  return { FileM, FolderM };
}

// ------------------------------------------------------------------ values

export class ShapeM {
  vertices: number[][] = [];
  inTangents: number[][] = [];
  outTangents: number[][] = [];
  closed = true;
}

export class KeyframeEaseM {
  speed: number;
  influence: number;
  constructor(speed: number, influence: number) {
    if (!(influence >= 0.1 && influence <= 100)) throw new Error(`Value ${influence} out of range 0.1 to 100`);
    this.speed = speed;
    this.influence = influence;
  }
}

export class MarkerValueM {
  comment: string;
  duration = 0;
  label = 0;
  protectedRegion = false;
  private params: Dict = {};
  constructor(comment: string) { this.comment = String(comment); }
  setParameters(p: Dict): void { this.params = { ...p }; }
  getParameters(): Dict { return { ...this.params }; }
}

interface CharStyle { font: string; fontSize: number; fillColor: number[]; tracking: number }

export class TextDocumentM {
  private _text = '';
  font = 'ArialMT';
  fontSize = 12;
  applyFill = true;
  fillColor: number[] = [1, 1, 1];
  applyStroke = false;
  strokeColor: number[] = [0, 0, 0];
  strokeWidth = 0;
  strokeOverFill = false;
  tracking = 0;
  private _leading = 14.4;
  private _autoLeading = true;
  baselineShift = 0;
  justification = ENUMS['ParagraphJustification']!['LEFT_JUSTIFY']!;
  fontCapsOption = ENUMS['FontCapsOption']!['FONT_NORMAL_CAPS']!;
  spaceAfter = 0;
  spaceBefore = 0;
  boxText = false;
  pointText = true;
  _boxSize: number[] = [0, 0];
  boxVerticalAlignment = ENUMS['BoxVerticalAlignment']!['TOP']!;
  boxFirstBaselineAlignmentMinimum = 0;
  boxAutoFitPolicy = ENUMS['BoxAutoFitPolicy']!['NONE']!;
  composedLineCount = 1;
  baselineLocs: number[] = [];
  fontObject: { postScriptName: string; familyName: string; styleName: string; isSubstitute: boolean } = { postScriptName: 'ArialMT', familyName: 'Arial', styleName: 'Regular', isSubstitute: false };
  chars: CharStyle[] = [];
  constructor(text?: string) { if (text !== undefined) this.text = text; }
  get text(): string { return this._text; }
  set text(v: string) {
    this._text = String(v).replace(/\r\n|\n/g, '\r');
    this.chars = Array.from(this._text, () => ({ font: this.font, fontSize: this.fontSize, fillColor: [...this.fillColor], tracking: this.tracking }));
  }
  get leading(): number { return this._autoLeading ? 1.2 * this.fontSize : this._leading; }
  set leading(v: number) { this._leading = v; this._autoLeading = false; }
  get autoLeading(): boolean { return this._autoLeading; }
  set autoLeading(v: boolean) { this._autoLeading = v; }
  get boxTextSize(): number[] { if (!this.boxText) throw new Error('not box text'); return [...this._boxSize]; }
  set boxTextSize(v: number[]) { if (!this.boxText) throw new Error('not box text'); this._boxSize = arr(v) as number[]; }
  get boxTextPos(): number[] { if (!this.boxText) throw new Error('not box text'); return [-this._boxSize[0]! / 2, -this._boxSize[1]! / 2]; }
  characterRange(a: number, b?: number) {
    const end = b === undefined ? a + 1 : (b === -1 ? this._text.length : b);
    if (a < 0 || end > this._text.length || end < a) throw new Error('invalid range');
    if (end === this._text.length && this._text.endsWith('\r') && end > a) throw new Error('range spans the final carriage return');
    const doc = this;
    const pick = (k: keyof CharStyle) => {
      const vals = doc.chars.slice(a, end).map((c) => JSON.stringify(c[k]));
      return new Set(vals).size === 1 ? clone(doc.chars[a]![k]) : undefined;
    };
    const set = (k: keyof CharStyle, v: unknown) => { for (let i = a; i < end; i++) (doc.chars[i] as unknown as Dict)[k] = Array.isArray(v) || (v && typeof v === 'object') ? arr(v) : v; };
    return {
      get font() { return pick('font'); }, set font(v) { set('font', v); },
      get fontSize() { return pick('fontSize'); }, set fontSize(v) { set('fontSize', v); },
      get fillColor() { return pick('fillColor'); }, set fillColor(v) { set('fillColor', v); },
      get tracking() { return pick('tracking'); }, set tracking(v) { set('tracking', v); },
      applyFill: true,
      fontCapsOption: ENUMS['FontCapsOption']!['FONT_NORMAL_CAPS']!,
      baselineShift: 0,
      autoLeading: true,
      applyStroke: false,
      strokeWidth: 1,
      strokeOverFill: true,
    };
  }
  copy(): TextDocumentM {
    const t = new TextDocumentM();
    Object.assign(t, structuredClone({ ...this }));
    Object.setPrototypeOf(t, TextDocumentM.prototype);
    return t;
  }
}

// ------------------------------------------------------------------ property tree

export interface Key {
  t: number; v: unknown; inI: number; outI: number; inE: { speed: number; influence: number }[]; outE: { speed: number; influence: number }[];
  eased: boolean; tin: number[]; tout: number[]; roving: boolean; tcont: boolean; tauto: boolean; scont: boolean; sauto: boolean;
}

abstract class Node {
  mn: string;
  name: string;
  selected = false;
  parent: GroupNode | null = null;
  constructor(mn: string, name: string) { this.mn = mn; this.name = name; }
}

class PropNode extends Node {
  pvt: string;
  value: unknown;
  keys: Key[] = [];
  hidden = false;
  expression = '';
  preset: string | null = null; // Grad Colors: the preset file whose stream landed here
  constructor(mn: string, name: string, pvt: string, value: unknown) { super(mn, name); this.pvt = pvt; this.value = value; }
}

class GroupNode extends Node {
  indexed: boolean;
  children: Node[] = [];
  epoch = 0;
  enabled = true;
  extra: Dict = {};
  constructor(mn: string, name: string, indexed: boolean) { super(mn, name); this.indexed = indexed; }
  add(n: Node): void { n.parent = this; this.children.push(n); }
}

// The group animator properties are added to: empty at first and, like an indexed group, a sibling insertion
// invalidates held references (the table lists every child, so `indexed` is false there).
const ANIMATOR_PROPS = 'ADBE Text Animator Properties';

function rowDefault(row: MatchRow, pvt: string): unknown {
  if (row.default !== null && row.default !== undefined && typeof row.default !== 'string') return clone(row.default);
  if (pvt === 'SHAPE') return new ShapeM();
  if (pvt === 'TEXT_DOCUMENT') return new TextDocumentM('');
  if (DIMS[pvt] && DIMS[pvt]! > 1) return new Array(DIMS[pvt]).fill(0);
  return 0;
}

// Instantiates a group from the table; indexed groups start empty.
function instantiate(mn: string): Node {
  const row = lookup(mn);
  if (!row) throw new Error(`mock: no matchnames row for ${mn}`);
  if (row.kind === 'property') {
    const pvt = TYPE_TO_PVT[row.type as string] ?? 'CUSTOM_VALUE';
    return new PropNode(mn, row.name, pvt, rowDefault(row, pvt));
  }
  const g = new GroupNode(mn, row.name, row.indexed === true || mn === ANIMATOR_PROPS);
  if (!g.indexed) {
    for (const c of childrenOf(mn)) g.add(instantiate(c.mn));
    if (mn === 'ADBE Vector Stroke Dashes') for (const c of g.children) (c as PropNode).hidden = true;
  }
  if (mn === 'ADBE Layer Styles' || /\/enabled$/.test(mn)) g.enabled = false;
  if (mn === 'ADBE Mask Atom') g.extra = { maskMode: ENUMS['MaskMode']!['ADD'], inverted: false, locked: false };
  return g;
}

// ------------------------------------------------------------------ the mock application

export interface MockOptions {
  version?: string;
  os?: string;
  prefOn?: boolean;
  fonts?: string[];
}

export interface SaveRecord { path: string; folders: string[]; comps: string[] }

export interface WindowRecord {
  type: string;
  title: string;
  texts: string[];
  closed: boolean;
  closes: number;
  /** The window itself: `win.close()` is the title bar's close button, `button('Close').onClick()` the Close button. */
  win: { close(): boolean; controls: Dict[] };
}

export class MockAE {
  vfs = new Vfs();
  calls: string[] = [];
  violations: string[] = [];
  saves: SaveRecord[] = [];
  frames: { comp: string; time: number; path: string; bpc: number; afterViewer: boolean }[] = [];
  /** Every Window created; `closed` turns true on close(), or when a modal show() returns. */
  windows: WindowRecord[] = [];
  /** $.gc() calls. */
  gcCalls = 0;
  alerts: string[] = [];
  /** Preset applies: the preset file and where its stream went ('paint' = a selected G-Fill or G-Stroke). */
  presetLog: { file: string; landed: 'paint' | 'newLayer' | 'newGroup' }[] = [];
  /** When set, every applyPreset behaves as if this were the selection (to exercise the failure signatures). */
  forcePresetCase: 'newLayer' | 'newGroup' | null = null;
  /** When false, executeCommand does nothing at all (an unverifiable command). */
  commandsWork = true;
  /** p16 c, the bad answer: naming BEZIER beside a HOLD side discards that side's ease. */
  bezierReassertDiscardsEase = false;
  /** Runs after every call that writes keys, so a test can make AE store something else than was written. */
  afterKeyCall: ((mn: string, keys: Key[]) => void) | null = null;
  undoDepth = 0;
  context: vm.Context;
  project: Dict;
  installedFonts: Set<string>;
  private items: Dict[] = [];
  private nextId = 1;

  constructor(opts: MockOptions = {}) {
    this.vfs.prefOn = opts.prefOn === true;
    this.installedFonts = new Set(opts.fonts ?? ['Helvetica', 'Georgia', 'ArialMT']);
    const { FileM, FolderM } = makeFileClasses(this.vfs);
    const ae = this;
    this.project = this.newProject();
    const g: Dict = {
      File: FileM, Folder: FolderM, Shape: ShapeM, KeyframeEase: KeyframeEaseM, MarkerValue: MarkerValueM, TextDocument: TextDocumentM,
      CompItem: CompItemM, FolderItem: FolderItemM, ImportOptions: ImportOptionsM,
      alert: (s: string) => { ae.alerts.push(String(s)); },
      Window: makeWindowClass(ae),
    };
    for (const [k, v] of Object.entries(ENUMS)) g[k] = v;
    g['app'] = {
      version: opts.version ?? '26.5x89',
      buildNumber: 89,
      get project() { return ae.project; },
      newProject: () => { ae.project = ae.newProject(); ae.calls.push('newProject'); return ae.project; },
      beginUndoGroup: (n: string) => { ae.undoDepth++; ae.calls.push('beginUndoGroup ' + n); },
      endUndoGroup: () => { ae.undoDepth--; ae.calls.push('endUndoGroup'); },
      beginSuppressDialogs: () => { ae.calls.push('beginSuppressDialogs'); },
      endSuppressDialogs: () => { ae.calls.push('endSuppressDialogs'); },
      executeCommand: (id: number) => { ae.calls.push('executeCommand ' + id); ae.executeCommand(id); },
      preferences: {
        havePref: (section: string) => section === 'Main Pref Section',
        getPrefAsLong: () => (ae.vfs.prefOn ? 1 : 0),
      },
      fonts: {
        freezeSyncSubstitutedFonts: false,
        missingOrSubstitutedFonts: [],
        getFontsByPostScriptName: (name: string) => (ae.installedFonts.has(name) ? [{ postScriptName: name, isSubstitute: false }] : []),
      },
    };
    this.context = vm.createContext(g);
    vm.runInContext([
      'delete JSON;',
      'delete Array.prototype.map; delete Array.prototype.forEach; delete Array.prototype.filter; delete Array.prototype.indexOf;',
      'delete Array.prototype.reduce; delete Array.prototype.some; delete Array.prototype.every; delete Array.prototype.lastIndexOf;',
      'delete Array.isArray; delete Object.keys; delete String.prototype.trim;',
    ].join('\n'), this.context);
    const ctxGlobal = vm.runInContext('this', this.context) as Dict;
    let fileName = '';
    let hires = 0;
    g['$'] = undefined;
    ctxGlobal['$'] = {
      get fileName() { return fileName; },
      set fileName(v: string) { fileName = v; },
      os: opts.os ?? 'Macintosh OS 26.5.1/64',
      version: '4.5.6',
      get hiresTimer() { hires += 1500; return 1500; },
      global: ctxGlobal,
      evalFile: (f: { path: string }) => ae.runFile(f.path),
      writeln: () => undefined,
      gc: () => { ae.gcCalls++; },
    };
  }

  root = new FolderItemM(this, 'Root');

  /** The menu commands of p07 against the active comp (a closed comp is untouched: the pessimistic P12 case). */
  executeCommand(id: number): void {
    const comp = this.project['activeItem'];
    if (!this.commandsWork || !(comp instanceof CompItemM)) return;
    if (id === 2004) {
      for (const l of comp.layerList) { l.selected = false; for (const n of descendants(l.root)) n.selected = false; }
      return;
    }
    const styles = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevelEmboss', 'chromeFX', 'solidFill', 'gradientFill', 'frameFX'];
    const style = styles[id - 9000];
    if (style === undefined) return;
    for (const l of comp.layerList.filter((x) => x.selected)) {
      const ls = l.root.children.find((c) => c.mn === 'ADBE Layer Styles') as GroupNode | undefined;
      const g = ls?.children.find((c) => c.mn === style + '/enabled') as GroupNode | undefined;
      if (ls && g) { g.enabled = true; ls.enabled = true; }
    }
  }

  newProject(): Dict {
    const ae = this;
    this.items = [];
    this.root = new FolderItemM(this, 'Root');
    const proj: Dict = {
      file: null,
      dirty: false,
      workingSpace: 'None',
      linearizeWorkingSpace: false,
      linearBlending: false,
      bitsPerChannel: 8,
      activeItem: null,
      get numItems() { return ae.items.length; },
      item: (i: number) => ae.items[i - 1],
      rootFolder: ae.root,
      items: {
        addFolder: (name: string) => ae.addItem(new FolderItemM(ae, name)),
        addComp: (name: string, w: number, h: number, pa: number, dur: number, fps: number) => ae.addItem(new CompItemM(ae, name, w, h, dur, fps)),
      },
      importFile: (io: ImportOptionsM) => {
        const f = io.file as { path: string } | null;
        if (!f) throw new Error('ImportOptions.file is not a File.');
        const text = ae.vfs.files.get(f.path);
        if (text === undefined) throw new Error(`Unable to import file "${f.path}": the file does not exist.`);
        const m = /^PNG (\d+) (\d+)/.exec(text);
        const item = new FootageItemM(ae, f.path.slice(f.path.lastIndexOf('/') + 1), m ? Number(m[1]) : 100, m ? Number(m[2]) : 100, 'file', /alpha/.test(text));
        ae.calls.push('importFile ' + f.path + ' ' + io.importAs);
        return ae.addItem(item);
      },
      importPlaceholder: (name: string, w: number, h: number) => {
        ae.calls.push(`importPlaceholder ${name} ${w}x${h}`);
        return ae.addItem(new FootageItemM(ae, name, w, h, 'placeholder', false));
      },
      save: (f: { path: string }) => {
        ae.saves.push({ path: f.path, folders: ae.items.filter((it) => it instanceof FolderItemM).map((it) => String(it['name'])), comps: ae.items.filter((it) => it instanceof CompItemM).map((it) => String(it['name'])) });
        ae.vfs.write(f.path, 'RIFX mock project');
        proj['file'] = f;
        proj['dirty'] = false;
        ae.calls.push('save ' + f.path);
        return true;
      },
      close: () => { ae.calls.push('closeProject'); },
      renderQueue: { items: { add: () => { ae.calls.push('renderQueue.add'); return { outputModule: () => ({ applyTemplate: () => undefined }) }; } } },
    };
    return proj;
  }

  addItem<T extends Dict>(item: T): T {
    (item as Dict)['id'] = this.nextId++;
    this.items.push(item);
    return item;
  }

  removeItem(item: Dict): void {
    const kill = new Set<Dict>([item]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const it of this.items) if (!kill.has(it) && kill.has(it['parentFolder'] as Dict)) { kill.add(it); grew = true; }
    }
    this.items = this.items.filter((it) => !kill.has(it));
  }

  folderNames(): string[] { return this.items.filter((it) => it instanceof FolderItemM).map((it) => String(it['name'])); }

  footage(): FootageItemM[] { return this.items.filter((it): it is FootageItemM => it instanceof FootageItemM); }

  /** The project panel item a folder of that name holds (a test helper). */
  itemsIn(folder: FolderItemM): Dict[] { return this.items.filter((it) => it['parentFolder'] === folder); }

  comps(): CompItemM[] { return this.items.filter((it): it is CompItemM => it instanceof CompItemM); }

  folderItems(): FolderItemM[] { return this.items.filter((it): it is FolderItemM => it instanceof FolderItemM); }

  runFile(path: string): unknown {
    const text = this.vfs.files.get(norm(path));
    if (text === undefined) throw new Error('mock: no file ' + path);
    const dollar = (vm.runInContext('this', this.context) as Dict)['$'] as Dict;
    const before = dollar['fileName'];
    dollar['fileName'] = norm(path);
    try {
      return vm.runInContext(text.replace(/^[ \t]*#(include|includepath|target|targetengine|script|strict)\b.*$/gm, ''), this.context, { filename: path });
    } finally {
      dollar['fileName'] = before;
    }
  }

  run(code: string): unknown { return vm.runInContext(code, this.context); }
}

// ------------------------------------------------------------------ items

class FolderItemM {
  [k: string]: unknown;
  name: string;
  comment = '';
  label = 0;
  parentFolder: unknown = null;
  typeName = 'Folder';
  private ae: MockAE;
  constructor(ae: MockAE, name: string) { this.ae = ae; this.name = String(name); this.id = -1; }
  get numItems(): number { return this.ae.itemsIn(this).length; }
  remove(): void { this.ae.calls.push('removeFolder ' + this.name); this.ae.removeItem(this); }
}

class FootageItemM {
  [k: string]: unknown;
  name: string;
  comment = '';
  label = 4;
  parentFolder: unknown = null;
  typeName = 'Footage';
  width: number;
  height: number;
  kind: string;
  mainSource: Dict;
  private ae: MockAE;
  constructor(ae: MockAE, name: string, w: number, h: number, kind: string, hasAlpha: boolean, color?: number[]) {
    this.ae = ae; this.name = String(name); this.width = w; this.height = h; this.kind = kind;
    this.mainSource = { hasAlpha, alphaMode: ENUMS['AlphaMode']!['PREMULTIPLIED'], ...(color ? { color: arr(color) } : {}) };
  }
  remove(): void { this.ae.removeItem(this); }
}

class ImportOptionsM {
  file: unknown = null;
  importAs = ENUMS['ImportAsType']!['FOOTAGE']!;
  constructor(file?: unknown) { if (file !== undefined) this.file = file; }
  canImportAs(t: number): boolean { return t === ENUMS['ImportAsType']!['FOOTAGE'] || t === ENUMS['ImportAsType']!['COMP_CROPPED_LAYERS']; }
}

function descendants(g: GroupNode): Node[] {
  const out: Node[] = [];
  const stack: Node[] = [...g.children];
  while (stack.length) { const n = stack.pop()!; out.push(n); if (n instanceof GroupNode) stack.push(...n.children); }
  return out;
}

class CompItemM {
  [k: string]: unknown;
  name: string;
  width: number;
  height: number;
  duration: number;
  frameRate: number;
  pixelAspect = 1;
  bgColor: number[] = [0, 0, 0];
  comment = '';
  label = 15;
  parentFolder: unknown = null;
  workAreaStart = 0;
  workAreaDuration: number;
  hideShyLayers = false;
  typeName = 'Composition';
  ae: MockAE;
  layerList: LayerM[] = [];
  markerNode: PropNode;
  markerProperty: unknown;
  layers: Dict;
  constructor(ae: MockAE, name: string, w: number, h: number, dur: number, fps: number) {
    this.ae = ae; this.name = String(name); this.width = w; this.height = h; this.duration = dur; this.frameRate = fps;
    this.workAreaDuration = dur;
    this.markerNode = new PropNode('ADBE Marker', 'Marker', 'MARKER', null);
    this.markerProperty = handle(ae, this.markerNode);
    const comp = this;
    this.layers = {
      addShape: () => comp.addLayer(new LayerM(ae, comp, 'shape', 'Shape Layer 1')),
      addText: (t: string) => { ae.calls.push('addText ' + JSON.stringify(String(t))); const l = new LayerM(ae, comp, 'text', String(t)); l.setDoc(new TextDocumentM(String(t)), null); return comp.addLayer(l); },
      addBoxText: (size: number[], t?: string) => {
        const s = arr(size) as number[];
        ae.calls.push('addBoxText ' + JSON.stringify(s) + ' ' + JSON.stringify(t));
        if (t === undefined) throw new Error('mock: the runtime must use the two-argument addBoxText');
        const l = new LayerM(ae, comp, 'text', String(t));
        l.setDoc(new TextDocumentM(String(t)), s);
        return comp.addLayer(l);
      },
      addNull: () => comp.addLayer(new LayerM(ae, comp, 'null', 'Null 1')),
      addSolid: (color: number[], name: string, w: number, h: number) => {
        let solids = ae.folderItems().find((f) => f.name === 'Solids' && f.parentFolder === null);
        if (!solids) { solids = ae.addItem(new FolderItemM(ae, 'Solids')); ae.calls.push('autoFolder Solids'); }
        const src = ae.addItem(new FootageItemM(ae, name, w, h, 'solid', false, color));
        src.parentFolder = solids;
        const l = new LayerM(ae, comp, 'solid', name);
        l.source = src;
        return comp.addLayer(l);
      },
      add: (src: Dict, dur?: number) => {
        let l: LayerM;
        if (src instanceof CompItemM) l = new LayerM(ae, comp, 'precomp', String(src.name));
        else if (src instanceof FootageItemM) l = new LayerM(ae, comp, src.kind === 'solid' ? 'solid' : 'footage', String(src.name));
        else throw new Error('mock: layers.add needs an item');
        l.source = src;
        ae.calls.push(`layers.add ${String(src['name'])} ${dur ?? ''}`.trim());
        return comp.addLayer(l);
      },
    };
  }
  /** A new layer becomes the only selected layer of its comp (likely; the fake models the same). */
  addLayer(l: LayerM): LayerM {
    for (const x of this.layerList) x.selected = false;
    this.layerList.unshift(l);
    l.selected = true;
    this.ae.calls.push('addLayer ' + l.kind);
    return l;
  }
  get selectedLayers(): LayerM[] { return this.layerList.filter((l) => l.selected); }
  get selectedProperties(): unknown[] {
    const out: unknown[] = [];
    for (const l of this.layerList) for (const n of descendants(l.root)) if (n.selected) out.push(handle(this.ae, n));
    return out;
  }
  get numLayers(): number { return this.layerList.length; }
  layer(i: number): LayerM { const l = this.layerList[i - 1]; if (!l) throw new Error('no layer ' + i); return l; }
  openInViewer(): void { this.ae.project['activeItem'] = this; this.ae.calls.push('openInViewer ' + this.name); }
  saveFrameToPng(t: number, f: { path: string }): void {
    this.ae.frames.push({ comp: this.name, time: t, path: f.path, bpc: Number(this.ae.project['bitsPerChannel']), afterViewer: this.ae.project['activeItem'] === this });
    this.ae.calls.push('saveFrameToPng ' + t);
  }
  remove(): void { this.ae.removeItem(this); }
}

// ------------------------------------------------------------------ layers

const LAYER_MN: Record<string, string> = { shape: 'ADBE Vector Layer', text: 'ADBE Text Layer', null: 'ADBE AV Layer', solid: 'ADBE AV Layer', precomp: 'ADBE AV Layer' };

class LayerM {
  [k: string]: unknown;
  kind: string;
  name: string;
  comment = '';
  label = 8;
  shy = false;
  guideLayer = false;
  solo = false;
  motionBlur = false;
  enabled = true;
  private _locked = false;
  blendingMode = ENUMS['BlendingMode']!['NORMAL']!;
  startTime = 0;
  inPoint = 0;
  outPoint: number;
  stretch = 100;
  parent: LayerM | null = null;
  source: unknown = null;
  nullLayer: boolean;
  adjustmentLayer = false;
  private _timeRemap = false;
  trackMatteType = ENUMS['TrackMatteType']!['NO_TRACK_MATTE']!;
  trackMatteLayer: LayerM | null = null;
  get hasTrackMatte(): boolean { return this.trackMatteLayer !== null; }
  selected = false;
  id: number;
  root: GroupNode;
  containingComp: CompItemM;
  private ae: MockAE;
  static next = 1000;
  constructor(ae: MockAE, comp: CompItemM, kind: string, name: string) {
    this.ae = ae; this.containingComp = comp; this.kind = kind; this.name = name; this.outPoint = comp.duration;
    this.nullLayer = kind === 'null';
    this.id = LayerM.next++;
    this.root = new GroupNode(LAYER_MN[kind] ?? 'ADBE AV Layer', name, false);
    this.root.add(new PropNode('ADBE Marker', 'Marker', 'MARKER', null));
    if (kind === 'text') {
      const tp = new GroupNode('ADBE Text Properties', 'Text', false);
      tp.add(new PropNode('ADBE Text Document', 'Source Text', 'TEXT_DOCUMENT', new TextDocumentM('')));
      tp.add(instantiate('ADBE Text Animators'));
      this.root.add(tp);
    }
    if (kind === 'shape') this.root.add(instantiate('ADBE Root Vectors Group'));
    this.root.add(instantiate('ADBE Mask Parade'));
    this.root.add(instantiate('ADBE Effect Parade'));
    const tg = instantiate('ADBE Transform Group') as GroupNode;
    const pos = tg.children.find((c) => c.mn === 'ADBE Position') as PropNode;
    pos.value = [comp.width / 2, comp.height / 2, 0];
    this.root.add(tg);
    this.root.add(instantiate('ADBE Layer Styles'));
    if (kind === 'precomp') this.root.add(new PropNode('ADBE Time Remapping', 'Time Remap', 'OneD', 0));
  }
  get matchName(): string { return this.root.mn; }
  get index(): number { return this.containingComp.layerList.indexOf(this) + 1; }
  get timeRemapEnabled(): boolean { return this._timeRemap; }
  /** AE makes two keys at the layer's start and the start plus the source's duration (measured p17 c_remap). */
  set timeRemapEnabled(v: boolean) {
    this._timeRemap = v;
    this.ae.calls.push(`timeRemapEnabled ${v}`);
    const p = this.root.children.find((c) => c.mn === 'ADBE Time Remapping') as PropNode | undefined;
    if (v && p) {
      const dur = this.outPoint - this.inPoint;
      p.hidden = false;
      p.keys = [newKey(this.startTime, 0, 'OneD'), newKey(this.startTime + dur, dur, 'OneD')];
    }
  }
  /** Removing the last key of Time Remapping switches it off and hides the property (measured p16 e). */
  remapCleared(): void {
    this._timeRemap = false;
    const p = this.root.children.find((c) => c.mn === 'ADBE Time Remapping') as PropNode | undefined;
    if (p) p.hidden = true;
  }
  get locked(): boolean { return this._locked; }
  set locked(v: boolean) { this._locked = v; this.ae.calls.push(`locked ${this.name} ${v}`); }
  get numProperties(): number { return this.root.children.length; }
  property(k: string | number): unknown {
    return childHandle(this.ae, this.root, k);
  }
  setDoc(td: TextDocumentM, box: number[] | null): void {
    const p = (this.root.children.find((c) => c.mn === 'ADBE Text Properties') as GroupNode).children[0] as PropNode;
    if (box) { td.boxText = true; td.pointText = false; td._boxSize = box; }
    p.value = td;
  }
  setParentWithJump(p: LayerM): void { this.parent = p; this.ae.calls.push(`setParentWithJump ${this.name} ${p.name}`); }
  setTrackMatte(src: LayerM, type: number): void {
    if (src === this) throw new Error('Invalid parameters passed to setTrackMatte()');
    this.trackMatteLayer = src; this.trackMatteType = type; src.enabled = false;
    this.ae.calls.push(`setTrackMatte ${this.name} ${src.name}`);
  }
  /** p02: a selected G-Fill or G-Stroke (or its Colors) receives the stream; a layer-only selection appends a Group
   * with a new G-Fill; nothing selected adds a Shape Layer at the top of the comp. */
  applyPreset(file: { path: string }): void {
    if (!file || !this.ae.vfs.files.has(file.path)) throw new Error('Unable to apply preset: the file does not exist.');
    this.ae.calls.push('applyPreset ' + file.path);
    const comp = this.containingComp;
    const paints = new Set(['ADBE Vector Graphic - G-Fill', 'ADBE Vector Graphic - G-Stroke']);
    const targets: GroupNode[] = [];
    if (this.ae.forcePresetCase === null) {
      for (const l of comp.layerList) for (const n of descendants(l.root)) {
        if (!n.selected) continue;
        const p = n instanceof GroupNode && paints.has(n.mn) ? n : (n.mn === 'ADBE Vector Grad Colors' && n.parent && paints.has(n.parent.mn) ? n.parent : null);
        if (p && !targets.includes(p)) targets.push(p);
      }
    }
    if (targets.length) {
      for (const t of targets) (t.children.find((c) => c.mn === 'ADBE Vector Grad Colors') as PropNode).preset = file.path;
      this.ae.presetLog.push({ file: file.path, landed: 'paint' });
      return;
    }
    const layerOnly = this.ae.forcePresetCase === 'newGroup' || (this.ae.forcePresetCase === null && comp.layerList.some((l) => l.selected));
    const owners = this.ae.forcePresetCase === 'newGroup' ? [this] : comp.layerList.filter((l) => l.selected);
    if (layerOnly) {
      for (const l of owners) {
        const root = l.root.children.find((c) => c.mn === 'ADBE Root Vectors Group') as GroupNode;
        const g = instantiate('ADBE Vector Group') as GroupNode;
        root.epoch++;
        root.add(g);
        (g.children.find((c) => c.mn === 'ADBE Vectors Group') as GroupNode).add(instantiate('ADBE Vector Graphic - G-Fill'));
      }
      this.ae.presetLog.push({ file: file.path, landed: 'newGroup' });
      return;
    }
    const sl = comp.layers['addShape'] as () => LayerM;
    sl();
    this.ae.presetLog.push({ file: file.path, landed: 'newLayer' });
  }
  remove(): void { const l = this.containingComp.layerList; l.splice(l.indexOf(this), 1); }
}

// ------------------------------------------------------------------ handles

function ancestorsOf(n: Node): GroupNode[] {
  const out: GroupNode[] = [];
  let p = n.parent;
  while (p) { out.push(p); p = p.parent; }
  return out;
}

function childHandle(ae: MockAE, g: GroupNode, k: string | number): unknown {
  let n: Node | undefined;
  if (typeof k === 'number') n = g.children[k - 1];
  else n = g.children.find((c) => c.mn === k || c.name === k);
  return n ? handle(ae, n) : null;
}

function handle(ae: MockAE, node: Node): unknown {
  const snap = ancestorsOf(node).filter((a) => a.indexed).map((a) => [a, a.epoch] as const);
  const check = () => {
    for (const [a, e] of snap) if (a.epoch !== e) throw new Error('Object is invalid');
  };
  const impl = node instanceof PropNode ? propImpl(ae, node) : groupImpl(ae, node as GroupNode);
  return new Proxy(impl, {
    get(t, k) { if (k === '__node') return node; check(); return Reflect.get(t, k, t); },
    set(t, k, v) { check(); return Reflect.set(t, k, v, t); },
  });
}

/** The layer whose property tree holds n (selecting a property selects its layer, measured p02). */
function ownerLayer(ae: MockAE, n: Node): LayerM | null {
  let root: Node = n;
  while (root.parent) root = root.parent;
  for (const c of ae.comps()) for (const l of c.layerList) if (l.root === root) return l;
  return null;
}

function groupImpl(ae: MockAE, g: GroupNode): Dict {
  return {
    get matchName() { return g.mn; },
    get name() { return g.name; },
    set name(v: string) { g.name = String(v); },
    get propertyType() { return g.indexed ? ENUMS['PropertyType']!['INDEXED_GROUP'] : ENUMS['PropertyType']!['NAMED_GROUP']; },
    get numProperties() { return g.children.length; },
    get propertyIndex() { return g.parent ? g.parent.children.indexOf(g) + 1 : 0; },
    get enabled() { return g.enabled; },
    set enabled(v: boolean) {
      if (/\/enabled$/.test(g.mn) && v === true) throw new Error('mock: a layer style is switched on by its menu command, not by enabled');
      g.enabled = v;
    },
    get selected() { return g.selected; },
    set selected(v: boolean) { g.selected = v === true; if (v === true) ownerLayer(ae, g)!.selected = true; },
    get maskMode() { return g.extra['maskMode']; },
    set maskMode(v: unknown) { g.extra['maskMode'] = v; },
    get inverted() { return g.extra['inverted']; },
    set inverted(v: unknown) { g.extra['inverted'] = v; },
    get locked() { return g.extra['locked']; },
    set locked(v: unknown) { g.extra['locked'] = v; },
    property: (k: string | number) => childHandle(ae, g, k),
    canAddProperty: (mn: string) => childrenOf(g.mn).some((c) => c.mn === mn),
    addProperty: (mn: string) => {
      ae.calls.push(`addProperty ${g.mn} ${mn}`);
      if (!g.indexed) {
        const existing = g.children.find((c) => c.mn === mn) as PropNode | undefined;
        if (!existing) throw new Error(`mock: cannot add ${mn} to ${g.mn}`);
        existing.hidden = false;
        return handle(ae, existing);
      }
      if (!childrenOf(g.mn).some((c) => c.mn === mn)) throw new Error(`mock: ${mn} is not a child of ${g.mn}`);
      const n = instantiate(mn);
      g.epoch++;
      if (g.mn === ANIMATOR_PROPS) {
        if (g.children.some((c) => c.mn === mn)) throw new Error(`mock: ${mn} is already present`);
        if (mn === 'ADBE Text Tracking Amount') g.add(instantiate('ADBE Text Track Type'));
      }
      g.add(n);
      return handle(ae, n);
    },
    remove: () => { if (g.parent) { g.parent.children.splice(g.parent.children.indexOf(g), 1); g.parent.epoch++; } },
  };
}

const HIDDEN = 'Can not "set value" with this property, because the property or a parent property is hidden';

// The Percent or Index triple of a range selector that Units does not name (pessimistic, p16 f).
function hiddenTriple(n: PropNode): boolean {
  const sel = n.parent;
  if (!sel || sel.mn !== 'ADBE Text Selector' || !/^ADBE Text (Percent|Index) /.test(n.mn)) return false;
  const adv = sel.children.find((c) => c.mn === 'ADBE Text Range Advanced') as GroupNode;
  const units = (adv.children.find((c) => c.mn === 'ADBE Text Range Units') as PropNode).value;
  return n.mn.startsWith('ADBE Text Index') ? units !== 2 : units === 2;
}

// A key as setValuesAtTimes leaves it: LINEAR (TEXT_DOCUMENT HOLD), influence 16.667, flags as p04 read them.
function newKey(t: number, v: unknown, pvt: string): Key {
  const hold = pvt === 'TEXT_DOCUMENT' ? KIT['HOLD']! : KIT['LINEAR']!;
  const ease = (): { speed: number; influence: number }[] => Array.from({ length: ARITY[pvt] ?? 1 }, () => ({ speed: 0, influence: 16.666667 }));
  return {
    t, v, inI: hold, outI: hold, inE: ease(), outE: ease(), eased: false, tin: new Array(DIMS[pvt] ?? 1).fill(0), tout: new Array(DIMS[pvt] ?? 1).fill(0),
    roving: false, tcont: false, tauto: false, scont: true, sauto: false,
  };
}

function checkValue(n: PropNode, v: unknown): void {
  const dims = DIMS[n.pvt];
  if (n.pvt === 'SHAPE') { if (!(v instanceof ShapeM)) throw new Error(`mock: ${n.mn} needs a Shape`); return; }
  if (n.pvt === 'TEXT_DOCUMENT') { if (!(v instanceof TextDocumentM)) throw new Error(`mock: ${n.mn} needs a TextDocument`); return; }
  if (n.pvt === 'OneD') { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error(`mock: ${n.mn} needs a number, got ${String(v)}`); return; }
  if (dims && dims > 1) {
    if (!Array.isArray(v) || v.length !== dims) throw new Error(`Value array does not have ${dims} elements (${n.mn}: ${JSON.stringify(v)})`);
  }
}

function storeValue(v: unknown): unknown {
  if (v instanceof TextDocumentM) return v.copy();
  if (v instanceof ShapeM) { const s = new ShapeM(); s.vertices = arr(v.vertices).map((p) => arr(p) as number[]); s.inTangents = arr(v.inTangents).map((p) => arr(p) as number[]); s.outTangents = arr(v.outTangents).map((p) => arr(p) as number[]); s.closed = v.closed; return s; }
  if (Array.isArray(v)) return arr(v);
  return v;
}

function readValue(v: unknown): unknown {
  if (v instanceof TextDocumentM) return v.copy();
  if (v instanceof ShapeM || v instanceof MarkerValueM) {
    const c = Object.create(Object.getPrototypeOf(v)) as Dict;
    for (const [k, x] of Object.entries(v)) c[k] = clone(x);
    return c;
  }
  return clone(v);
}

function composeText(n: PropNode, ae?: MockAE): void {
  const td = n.value as TextDocumentM;
  const lines = td.text.split('\r');
  td.composedLineCount = lines.length;
  const locs: number[] = [];
  const first = td.boxText ? (-td._boxSize[1]! / 2 + (td.boxFirstBaselineAlignmentMinimum || 0.719 * td.fontSize)) : 0;
  const x0 = td.boxText ? -td._boxSize[0]! / 2 : 0;
  lines.forEach((l, i) => { const y = first + i * td.leading; locs.push(x0, y, x0 + l.length * td.fontSize * 0.5, y); });
  td.baselineLocs = locs;
  // a PostScript name AE does not have reads back as set, with isSubstitute true in the same run (measured p03)
  td.fontObject = { postScriptName: td.font, familyName: td.font, styleName: 'Regular', isSubstitute: ae ? !ae.installedFonts.has(td.font) : false };
  // A document whose characters all share one style takes the document-level style (what AE does when the
  // whole text is set at once); styled runs written through characterRange are kept.
  const styles = new Set(td.chars.map((c) => JSON.stringify(c)));
  if (styles.size <= 1) {
    td.chars = Array.from(td.text, () => ({ font: td.font, fontSize: td.fontSize, fillColor: arr(td.fillColor) as number[], tracking: td.tracking }));
  }
}

function propImpl(ae: MockAE, n: PropNode): Dict {
  const dimsOf = () => DIMS[n.pvt] ?? 1;
  const key = (k: number): Key => { const x = n.keys[k - 1]; if (!x) throw new Error(`mock: ${n.mn} has no key ${k}`); return x; };
  const isText = () => n.pvt === 'TEXT_DOCUMENT';
  return {
    get matchName() { return n.mn; },
    get name() { return n.name; },
    get selected() { return n.selected; },
    set selected(v: boolean) { n.selected = v === true; if (v === true) ownerLayer(ae, n)!.selected = true; },
    get propertyType() { return ENUMS['PropertyType']!['PROPERTY']; },
    get propertyValueType() { return PVT[n.pvt]; },
    get propertyIndex() { return n.parent ? n.parent.children.indexOf(n) + 1 : 0; },
    get value() { if (n.pvt === 'NO_VALUE') throw new Error('Can not get or set a value from this property'); return readValue(n.keys.length ? n.keys[0]!.v : n.value); },
    get numKeys() { return n.keys.length; },
    get canSetExpression() { return n.pvt !== 'NO_VALUE' && !n.hidden && !hiddenTriple(n); },
    get expression() { return n.expression; },
    set expression(v: string) { n.expression = String(v); },
    get expressionEnabled() { return n.expression.length > 0; },
    get dimensionsSeparated() { return n.parent?.extra['separated'] === true; },
    set dimensionsSeparated(v: boolean) {
      if (n.keys.length) ae.violations.push('dimensionsSeparated toggled after keys exist');
      if (n.parent) n.parent.extra['separated'] = v;
      ae.calls.push(`dimensionsSeparated ${n.mn} ${v}`);
    },
    setValue(v: unknown) {
      if (n.hidden || hiddenTriple(n)) throw new Error(HIDDEN);
      if (n.pvt === 'NO_VALUE') throw new Error('Can not get or set a value from this property ... PropertyValueType.NO_VALUE');
      checkValue(n, v);
      n.value = storeValue(v);
      if (isText()) composeText(n, ae);
      ae.calls.push(`setValue ${n.mn} ${n.pvt === 'TEXT_DOCUMENT' ? '<doc>' : JSON.stringify(n.value instanceof ShapeM ? 'shape' : n.value)}`);
    },
    setValueAtTime(t: number, v: unknown) {
      const i = n.keys.findIndex((k) => Math.abs(k.t - t) < 1e-9);
      const k: Key = { t, v, inI: KIT['LINEAR']!, outI: KIT['LINEAR']!, inE: [], outE: [], eased: false, tin: [], tout: [], roving: false, tcont: false, tauto: false, scont: true, sauto: false };
      if (i >= 0) n.keys[i] = k; else { n.keys.push(k); n.keys.sort((a, b) => a.t - b.t); }
      ae.calls.push(`setValueAtTime ${n.mn} ${t}`);
    },
    setValuesAtTimes(times: number[], values: unknown[]) {
      if (n.hidden || hiddenTriple(n)) throw new Error(HIDDEN);
      const ts = arr(times) as number[], vs = arr(values);
      if (ts.length !== vs.length) throw new Error('mock: times and values differ in length');
      ts.forEach((t, i) => {
        checkValue(n, vs[i]);
        // a key on a time a key already holds replaces it, so the count shows a collapsed pair
        const at = n.keys.findIndex((x) => Math.abs(x.t - t) < 1e-9);
        const key = newKey(t, storeValue(vs[i]), n.pvt);
        if (at >= 0) n.keys[at] = key; else n.keys.push(key);
      });
      n.keys.sort((a, b) => a.t - b.t);
      ae.calls.push(`setValuesAtTimes ${n.mn} ${JSON.stringify(ts)} ${JSON.stringify(vs.map((v) => (v instanceof ShapeM ? 'shape' : v instanceof TextDocumentM ? 'doc' : storeValue(v))))}`);
      ae.afterKeyCall?.(n.mn, n.keys);
    },
    removeKey(k: number) {
      n.keys.splice(k - 1, 1);
      ae.calls.push(`removeKey ${n.mn} ${k}`);
      if (n.keys.length === 0 && n.mn === 'ADBE Time Remapping') (ownerLayer(ae, n) as unknown as { remapCleared(): void }).remapCleared();
    },
    setValueAtKey(k: number, v: unknown) {
      key(k).v = storeValue(v);
      ae.calls.push(`setValueAtKey ${n.mn} ${k}`);
    },
    keyTime: (k: number) => key(k).t,
    keyValue: (k: number) => readValue(key(k).v),
    keyInInterpolationType: (k: number) => key(k).inI,
    keyOutInterpolationType: (k: number) => key(k).outI,
    keyInTemporalEase: (k: number) => { if (isText()) throw new Error('BEZIER interpolation required for ease'); return clone(key(k).inE); },
    keyOutTemporalEase: (k: number) => { if (isText()) throw new Error('BEZIER interpolation required for ease'); return clone(key(k).outE); },
    keyTemporalContinuous: (k: number) => key(k).tcont,
    keyTemporalAutoBezier: (k: number) => key(k).tauto,
    keySpatialContinuous: (k: number) => key(k).scont,
    keySpatialAutoBezier: (k: number) => key(k).sauto,
    keyInSpatialTangent: (k: number) => clone(key(k).tin),
    keyOutSpatialTangent: (k: number) => clone(key(k).tout),
    keyRoving: (k: number) => key(k).roving,
    setInterpolationTypeAtKey(k: number, inT: number, outT?: number) {
      const x = key(k), o = outT === undefined ? inT : outT;
      if (isText() && (inT !== KIT['HOLD'] || o !== KIT['HOLD'])) throw new Error('Invalid interpolation type for this property');
      if (inT === KIT['LINEAR'] && o === KIT['LINEAR'] && x.eased) {
        ae.violations.push(`LINEAR re-assert after an ease on ${n.mn} key ${k}`);
        x.eased = false;
      }
      if (ae.bezierReassertDiscardsEase && x.eased) {
        if (inT === KIT['BEZIER'] && o === KIT['HOLD']) x.inE = x.inE.map(() => ({ speed: 0, influence: 16.666667 }));
        if (o === KIT['BEZIER'] && inT === KIT['HOLD']) x.outE = x.outE.map(() => ({ speed: 0, influence: 16.666667 }));
      }
      x.inI = inT; x.outI = o;
      ae.calls.push(`setInterpolationTypeAtKey ${n.mn} ${k} ${ENUM_NAMES['KeyframeInterpolationType']![inT - KIT['LINEAR']!]} ${ENUM_NAMES['KeyframeInterpolationType']![o - KIT['LINEAR']!]}`);
      ae.afterKeyCall?.(n.mn, n.keys);
    },
    setTemporalEaseAtKey(k: number, inE: unknown[], outE?: unknown[]) {
      if (isText()) throw new Error('BEZIER interpolation required for ease, but not permitted');
      const a = ARITY[n.pvt] ?? 1, i = arr(inE), o = arr(outE ?? inE);
      if (i.length !== a || o.length !== a) throw new Error(`Value array does not have ${a} elements`);
      const x = key(k);
      const spatial = n.pvt === 'TwoD_SPATIAL' || n.pvt === 'ThreeD_SPATIAL';
      const clamped = spatial || n.pvt === 'COLOR' || n.pvt === 'SHAPE';
      const stored = (e: unknown) => ({ speed: clamped ? Math.max(0, (e as KeyframeEaseM).speed) : (e as KeyframeEaseM).speed, influence: (e as KeyframeEaseM).influence });
      x.inE = i.map(stored);
      x.outE = o.map(stored);
      x.inI = KIT['BEZIER']!; x.outI = KIT['BEZIER']!; x.eased = true; x.tauto = false;
      ae.calls.push(`setTemporalEaseAtKey ${n.mn} ${k} ${JSON.stringify(x.inE)} ${JSON.stringify(x.outE)}`);
      ae.afterKeyCall?.(n.mn, n.keys);
    },
    setTemporalContinuousAtKey(k: number, v: boolean) {
      const x = key(k);
      x.tcont = v;
      if (v) x.outE = x.outE.map((e, j) => ({ ...e, speed: x.inE[j]!.speed }));
      ae.calls.push(`setTemporalContinuousAtKey ${n.mn} ${k} ${v}`);
    },
    setTemporalAutoBezierAtKey(k: number, v: boolean) {
      const x = key(k);
      x.tauto = v;
      if (v) { const auto = (): { speed: number; influence: number }[] => x.inE.map(() => ({ speed: 16.667, influence: 16.666667 })); x.inE = auto(); x.outE = auto(); }
      ae.calls.push(`setTemporalAutoBezierAtKey ${n.mn} ${k} ${v}`);
    },
    setSpatialTangentsAtKey(k: number, a: unknown[], b: unknown[]) {
      const d = dimsOf();
      if (!(n.pvt === 'TwoD_SPATIAL' || n.pvt === 'ThreeD_SPATIAL')) throw new Error('mock: not a spatial property');
      if (arr(a).length !== d || arr(b).length !== d) throw new Error(`Value array does not have ${d} elements`);
      key(k).tin = arr(a) as number[]; key(k).tout = arr(b) as number[];
      ae.calls.push(`setSpatialTangentsAtKey ${n.mn} ${k} ${JSON.stringify(arr(a))} ${JSON.stringify(arr(b))}`);
    },
    setSpatialContinuousAtKey: (k: number, v: boolean) => { key(k).scont = v; ae.calls.push(`setSpatialContinuousAtKey ${n.mn} ${k} ${v}`); },
    setSpatialAutoBezierAtKey: (k: number, v: boolean) => { key(k).sauto = v; ae.calls.push(`setSpatialAutoBezierAtKey ${n.mn} ${k} ${v}`); },
    setRovingAtKey(k: number, v: boolean) {
      if (k === 1 || k === n.keys.length) return;
      const x = key(k);
      x.roving = v;
      if (v) x.t = (n.keys[k - 2]!.t + n.keys[k]!.t) / 2 - 0.0123;
      ae.calls.push(`setRovingAtKey ${n.mn} ${k} ${v}`);
      ae.afterKeyCall?.(n.mn, n.keys);
    },
  };
}

// ------------------------------------------------------------------ ScriptUI

function makeWindowClass(ae: MockAE) {
  return class WindowM {
    type: string;
    title: string;
    controls: Dict[] = [];
    orientation = 'column';
    alignChildren: unknown = null;
    onClose: (() => unknown) | null = null;
    rec: WindowRecord;
    constructor(type: string, title: string) {
      this.type = type; this.title = title;
      this.rec = { type, title, texts: [], closed: false, closes: 0, win: this };
      ae.windows.push(this.rec);
    }
    add(kind: string, bounds: unknown, text?: unknown) {
      const rec = this.rec;
      let t = typeof text === 'string' ? text : '';
      if (typeof text === 'string') rec.texts.push(text);
      const c: Dict = {
        kind, characters: 0, preferredSize: null, value: 0, maxvalue: 100, onClick: null, selection: { index: 0 },
        get text() { return t; },
        set text(v: string) { t = String(v); rec.texts.push(t); },
      };
      this.controls.push(c);
      return c;
    }
    show() {
      if (this.type === 'dialog') this.rec.closed = true;
      return 1;
    }
    close() {
      this.rec.closes++;
      if (this.rec.closed) return true;
      if (typeof this.onClose === 'function') this.onClose();
      this.rec.closed = true;
      return true;
    }
    update() { return true; }
  };
}
