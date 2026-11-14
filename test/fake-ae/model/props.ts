// The property tree: groups and properties built from src/ae/matchnames.json (value types, ease arity,
// ranges, defaults, minimum versions), handles that go stale, and every Property method the runtime and the
// exporter call. The measured behaviors each carry their traps.json id where the fake raises or records them.
import { MATCHNAMES, compareVersions, type MatchRow } from '../../../src/ae/matchnames.ts';
import type { GradientStops } from '../../../src/ir/types.ts';
import { ApiObject } from '../api.ts';
import type { FakeAe } from '../host.ts';
import { AeError, aeError, LQ, paramError, RQ } from '../types.ts';
import { enumName, interpName, interpValue, MaskFeatherFalloff, MaskMode, MaskMotionBlur, PropertyType, pvtValue, type Interp, type Pvt } from './enums.ts';
import { cloneKey, cloneValue, freezeRovingKey, newKey, percentTrip, reportedEase, retimeRovingRun, valueAtTime, type Key, type ValueKind } from './keys.ts';
import { cloneTextState, defaultTextState, normalizeBreaks, TextDocumentApi, type TextState } from './text.ts';
import { KeyframeEaseApi, MarkerValueApi, ShapeApi, type Ease } from './values.ts';

const ROWS = new Map<string, MatchRow>(MATCHNAMES.rows.map((r) => [r.mn, r]));

// Measured child orders that differ from the table's row order (shared rows; p06_matchnames.json).
const ORDER: Record<string, string[]> = {
  'ADBE Vector Graphic - G-Fill': [
    'ADBE Vector Blend Mode', 'ADBE Vector Composite Order', 'ADBE Vector Fill Rule', 'ADBE Vector Grad Type',
    'ADBE Vector Grad Start Pt', 'ADBE Vector Grad End Pt', 'ADBE Vector Grad HiLite Length', 'ADBE Vector Grad HiLite Angle',
    'ADBE Vector Grad Scale', 'ADBE Vector Grad Rotation', 'ADBE Vector Grad Colors', 'ADBE Vector Fill Opacity',
  ],
  'ADBE Vector Graphic - G-Stroke': [
    'ADBE Vector Blend Mode', 'ADBE Vector Composite Order', 'ADBE Vector Grad Type', 'ADBE Vector Grad Start Pt',
    'ADBE Vector Grad End Pt', 'ADBE Vector Grad HiLite Length', 'ADBE Vector Grad HiLite Angle', 'ADBE Vector Grad Scale',
    'ADBE Vector Grad Rotation', 'ADBE Vector Grad Colors', 'ADBE Vector Stroke Opacity', 'ADBE Vector Stroke Width',
    'ADBE Vector Stroke Line Cap', 'ADBE Vector Stroke Line Join', 'ADBE Vector Stroke Miter Limit', 'ADBE Vector Stroke Dashes',
    'ADBE Vector Stroke Taper', 'ADBE Vector Stroke Wave',
  ],
  'ADBE Text Wiggly Selector': [
    'ADBE Text Selector Mode', 'ADBE Text Wiggly Max Amount', 'ADBE Text Wiggly Min Amount', 'ADBE Text Range Type2',
    'ADBE Text Temporal Freq', 'ADBE Text Character Correlation', 'ADBE Text Temporal Phase', 'ADBE Text Spatial Phase',
    'ADBE Text Wiggly Lock Dim', 'ADBE Text Wiggly Random Seed',
  ],
};

// Groups whose children arrive through addProperty, with what each accepts.
const ADD_RULES: Record<string, (r: MatchRow) => boolean> = {
  'ADBE Root Vectors Group': (r) => r.container === 'contents',
  'ADBE Vectors Group': (r) => r.container === 'contents',
  'ADBE Mask Parade': (r) => r.mn === 'ADBE Mask Atom',
  'ADBE Effect Parade': (r) => r.container === 'effect',
  'ADBE Text Animators': (r) => r.mn === 'ADBE Text Animator',
  'ADBE Text Selectors': (r) => r.container === 'selectors',
  // all 103 exist from the start (ANIMATOR_PROPS); addProperty un-hides one. Tracking Type comes with Tracking Amount (measured p06)
  'ADBE Text Animator Properties': (r) => r.container === 'animatorProp' && r.mn !== 'ADBE Text Track Type',
  // the seven Dashes children always exist but stay hidden until addProperty names them (measured p12)
  'ADBE Vector Stroke Dashes': (r) => r.container === 'dashes',
};
// ADBE Text Animator Properties lists these from the moment the animator exists, in this order, a named group (measured p16 f
// props_order). The table holds 25 of them; the rest are stubs nothing writes, and the exporter leaves them out.
const ANIMATOR_PROPS = [
  'ADBE Text Anchor Point 3D', 'ADBE Text Position 3D', 'ADBE Text Scale 3D', 'ADBE Text Skew', 'ADBE Text Skew Axis', 'ADBE Text Rotation X',
  'ADBE Text Rotation Y', 'ADBE Text Rotation', 'ADBE Text Opacity', 'ADBE Text Fill Opacity', 'ADBE Text Stroke Opacity', 'ADBE Text Fill Color',
  'ADBE Text Stroke Color', 'ADBE Text Fill Hue', 'ADBE Text Stroke Hue', 'ADBE Text Fill Saturation', 'ADBE Text Stroke Saturation',
  'ADBE Text Fill Brightness', 'ADBE Text Stroke Brightness',
  ...['Front', 'Bevel', 'Side', 'Back'].flatMap((part) => [
    'RGB', 'Hue', 'Sat', 'Bright', 'Opacity', 'Ambient', 'Diffuse', 'Specular', 'Shininess', 'Metal', 'Reflection', 'Gloss', 'Fresnel', 'Xparency', 'XparRoll', 'IOR',
  ].map((x) => `ADBE 3DText ${part} ${x}`)),
  'ADBE 3DText Bevel Depth', 'ADBE 3DText Extrude Depth', 'ADBE Text Stroke Width', 'ADBE Text Line Anchor', 'ADBE Text Track Type', 'ADBE Text Tracking Amount',
  'ADBE Text Character Change Type', 'ADBE Text Character Range', 'ADBE Text Character Replace', 'ADBE Text Character Offset', 'ADBE Text Line Spacing',
  'ADBE Text Blur', ...[1, 2, 3, 4, 5, 6, 7, 8].map((n) => `ADBE Text VF Axis ${n}`),
];

function animatorStub(mn: string): MatchRow {
  return { ...(ROWS.get('ADBE Text Skew') as MatchRow), mn, name: mn, range: null, ir: null, default: mn === 'ADBE Text Track Type' ? 1 : 0 };
}

// Effects AE accepts that the table does not model (measured canAddProperty true, p06).
const EXTRA_EFFECTS = new Set(['ADBE Set Matte2']);

// Display-name stems of the instances addProperty creates ('Rectangle Path 1', 'Gaussian Blur 2'; p02, p06).
const INSTANCE_STEM: Record<string, string> = {
  'ADBE Vector Shape - Rect': 'Rectangle Path',
  'ADBE Vector Shape - Ellipse': 'Ellipse Path',
  'ADBE Vector Shape - Star': 'Polystar Path',
  'ADBE Vector Shape - Group': 'Path',
  'ADBE Mask Atom': 'Mask',
};
const UNNUMBERED_FIRST = (r: MatchRow): boolean => r.container === 'effect';

// Defaults the table leaves null (layer-style parameters, measured as present in p07 but not read) and the
// ones that depend on the owning layer. The style numbers are Photoshop's dialog defaults, not measured.
const STYLE_DEFAULTS: Record<string, unknown> = {
  mode2: 5, color: [0, 0, 0, 1], opacity: 75, useGlobalAngle: 1, localLightingAngle: 120, localLightingAltitude: 30,
  distance: 5, chokeMatte: 0, blur: 5, noise: 0, layerConceals: 1, size: 3, style: 1, highlightColor: [1, 1, 1, 1],
  shadowColor: [0, 0, 0, 1], highlightOpacity: 75, shadowOpacity: 75, strengthRatio: 100, softness: 0, invert: 1,
  angle: 90, scale: 100, offset: [0, 0], phase: [0, 0], AEColorChoice: 1, gradientSmoothness: 100, glowTechnique: 1,
  inputRange: 50, shadingNoise: 0, innerGlowSource: 2, bevelStyle: 2, bevelTechnique: 1, bevelDirection: 1,
  highlightMode: 2, shadowMode: 5, type: 1, reverse: 0, align: 1,
};

export interface Owner {
  readonly _host: FakeAe;
  _ownerPath(): string;
  _ownerValid(): boolean;
  /** [w, h] used by size-dependent defaults (the layer's source size, else the comp's). */
  _defaultsSize(): [number, number];
  _compSize(): [number, number];
  /** The comp's current time in seconds (what Property.value reads). */
  _time(): number;
  _ownerKind(): 'shape' | 'text' | 'av' | 'comp' | 'camera' | 'light';
  /** Where an expression on this owner runs, for the text of AE's error: a layer's index, name and comp, and whether its comp holds a layer of a name. */
  _expressionScope?(): { index: number; name: string; comp: string; hasLayer(name: string): boolean };
  /**
   * Why a key time written now would be ambiguous, or null. Whether setValuesAtTimes takes layer or composition time
   * on a layer with a non-zero startTime (or a stretch) is unmeasured (3.1, probe P12), so the bridge writes keys only
   * while startTime is 0 and stretch 100 and shifts the layer afterwards; layers implement this, comps do not.
   */
  /** The last key of ADBE Time Remapping went: AE switches remapping off (measured p16 e). */
  _remapCleared?(): void;
  _timeRemapOn?(): boolean;
  /** What a time remap may hold, in seconds. */
  _remapRange?(): [number, number];
  /** The comp's duration in seconds, on owners that live in a comp. */
  _compDuration?(): number;
  /** The comp's rate as given, what a key's time is stored against (p33). */
  _compFps?(): number;
  /** The layer's stretch: AE keeps a speed per second of the layer's own time. */
  _stretchOf?(): number;
  /** Raises the trap of a read on a reversed layer. */
  _negativeStretch?(at: string): void;
  _negativeStretchSize?(at: string): void;
}

let ROW_VERSION_CACHE = new Map<string, boolean>();

export function rowExists(host: FakeAe, mn: string): boolean {
  const row = ROWS.get(mn);
  if (!row) return false;
  const key = `${host._versionString}|${mn}`;
  let ok = ROW_VERSION_CACHE.get(key);
  if (ok === undefined) {
    ok = compareVersions(row.minVersion, host._versionString) <= 0;
    if (ROW_VERSION_CACHE.size > 5000) ROW_VERSION_CACHE = new Map();
    ROW_VERSION_CACHE.set(key, ok);
  }
  return ok;
}

export function childRows(host: FakeAe, mn: string): MatchRow[] {
  const order = ORDER[mn];
  const rows = order ? order.map((m) => ROWS.get(m)).filter((r): r is MatchRow => r !== undefined) : MATCHNAMES.rows.filter((r) => r.parent.includes(mn));
  return rows.filter((r) => rowExists(host, r.mn));
}

export function pvtOf(row: MatchRow): Pvt {
  switch (row.type) {
    case 'OneD':
      return 'OneD';
    case 'TwoD':
      return 'TwoD';
    case 'TwoDSpatial':
      return 'TwoD_SPATIAL';
    case 'ThreeD':
      return 'ThreeD';
    case 'ThreeDSpatial':
      return 'ThreeD_SPATIAL';
    case 'Color':
      return 'COLOR';
    case 'Shape':
      return 'SHAPE';
    case 'TextDocument':
      return 'TEXT_DOCUMENT';
    case 'LayerIndex':
      return 'LAYER_INDEX';
    case 'MaskIndex':
      return 'MASK_INDEX';
    case 'Custom':
      return row.mn === 'ADBE Marker' ? 'MARKER' : 'CUSTOM_VALUE';
    default:
      return 'NO_VALUE';
  }
}

export function kindOf(pvt: Pvt): ValueKind {
  switch (pvt) {
    case 'OneD':
    case 'LAYER_INDEX':
    case 'MASK_INDEX':
      return 'scalar';
    case 'TwoD':
    case 'ThreeD':
      return 'vector';
    case 'TwoD_SPATIAL':
    case 'ThreeD_SPATIAL':
      return 'spatial';
    case 'COLOR':
      return 'color';
    case 'SHAPE':
      return 'shape';
    case 'TEXT_DOCUMENT':
      return 'text';
    case 'MARKER':
      return 'marker';
    default:
      return 'none';
  }
}

/** Live ease arity by value type (measured p04: 1 for OneD, spatial, COLOR and SHAPE; 3 for ThreeD). */
export function arityOf(pvt: Pvt): number {
  if (pvt === 'TwoD') return 2;
  if (pvt === 'ThreeD') return 3;
  return 1;
}

export function dimsOf(pvt: Pvt): number {
  switch (pvt) {
    case 'TwoD':
    case 'TwoD_SPATIAL':
      return 2;
    case 'ThreeD':
    case 'ThreeD_SPATIAL':
      return 3;
    case 'COLOR':
      return 4;
    default:
      return 1;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Nodes

export abstract class TreeNode {
  readonly mn: string;
  readonly row: MatchRow | null;
  name: string;
  parent: GroupNode | null;
  readonly owner: Owner;
  validSince = 0;
  deleted = false;
  enabled = true;
  selected = false;
  constructor(owner: Owner, mn: string, row: MatchRow | null, name: string, parent: GroupNode | null) {
    this.owner = owner;
    this.mn = mn;
    this.row = row;
    this.name = name;
    this.parent = parent;
  }
  abstract isGroup(): this is GroupNode;
  index(): number {
    return this.parent ? this.parent.children.indexOf(this) + 1 : 0;
  }
  depth(): number {
    let d = 0;
    for (let p = this.parent; p; p = p.parent) d++;
    return d;
  }
  /** 'layer#3/ADBE Root Vectors Group/ADBE Vector Group:1/...' (indexed children carry their 1-based index). */
  path(): string {
    const parts: string[] = [];
    for (let n: TreeNode | null = this; n && n.parent; n = n.parent) parts.unshift(n.parent.indexed ? `${n.mn}:${n.index()}` : n.mn);
    return `${this.owner._ownerPath()}/${parts.join('/')}`;
  }
  alive(): boolean {
    for (let n: TreeNode | null = this; n; n = n.parent) if (n.deleted) return false;
    return this.owner._ownerValid();
  }
  /** Walks up to the matchName; null when none. */
  ancestor(mn: string): GroupNode | null {
    for (let p = this.parent; p; p = p.parent) if (p.mn === mn) return p;
    return null;
  }
}

export interface MaskState {
  maskMode: string;
  inverted: boolean;
  rotoBezier: boolean;
  maskMotionBlur: string;
  locked: boolean;
  color: number[];
  maskFeatherFalloff: string;
}

export class GroupNode extends TreeNode {
  readonly indexed: boolean;
  readonly children: TreeNode[] = [];
  role: 'plain' | 'effect' | 'mask' | 'style' | 'root' = 'plain';
  applied = false; // a layer style that stands on the layer, on or off, and the Layer Styles group of a layer that holds one (p48)
  mask: MaskState | null = null;
  constructor(owner: Owner, mn: string, row: MatchRow | null, name: string, parent: GroupNode | null, indexed: boolean) {
    super(owner, mn, row, name, parent);
    this.indexed = indexed;
  }
  isGroup(): this is GroupNode {
    return true;
  }
  find(mn: string): TreeNode | undefined {
    return this.children.find((c) => c.mn === mn);
  }
  prop(mn: string): PropNode | undefined {
    const c = this.find(mn);
    return c && !c.isGroup() ? (c as PropNode) : undefined;
  }
  group(mn: string): GroupNode | undefined {
    const c = this.find(mn);
    return c && c.isGroup() ? c : undefined;
  }
  /** Every descendant, iteratively (no recursion, as in the runtime). */
  descendants(): TreeNode[] {
    const out: TreeNode[] = [];
    const stack: TreeNode[] = [...this.children].reverse();
    while (stack.length > 0) {
      const n = stack.pop() as TreeNode;
      out.push(n);
      if (n.isGroup()) for (let i = n.children.length - 1; i >= 0; i--) stack.push(n.children[i] as TreeNode);
    }
    return out;
  }
}

export interface GradState {
  /** null = the untouched default stream, which a saved project does not serialize (measured p02 F0). */
  xml: string | null;
  /** The stops applyPreset parsed from the .ffx and wrote here (sorted by position); null while untouched. */
  stops: GradientStops | null;
  /** The display name of the preset file that wrote the stops. */
  preset?: string;
}

export class PropNode extends TreeNode {
  readonly pvt: Pvt;
  readonly kind: ValueKind;
  readonly dims: number;
  readonly arity: number;
  value: unknown;
  defaultValue: unknown;
  keys: Key[] = [];
  expression = '';
  expressionEnabled = false;
  /** AE's error for the expression as it last ran: an expression is run by value and by valueAtTime under it, and '' until then (a model: p57 measures it). */
  expressionErrorText = '';
  /** Dashes children before addProperty: setValue throws and the stroke renders solid (measured p12). */
  hidden = false;
  /** Position only. */
  separated = false;
  grad: GradState | null = null;
  constructor(owner: Owner, row: MatchRow, parent: GroupNode | null, pvt: Pvt) {
    super(owner, row.mn, row, row.name, parent);
    this.pvt = pvt;
    this.kind = kindOf(pvt);
    this.dims = dimsOf(pvt);
    this.arity = arityOf(pvt);
    this.value = undefined;
    this.defaultValue = undefined;
  }
  isGroup(): this is GroupNode {
    return false;
  }
  get spatial(): boolean {
    return this.pvt === 'TwoD_SPATIAL' || this.pvt === 'ThreeD_SPATIAL';
  }
  keyable(): boolean {
    return (this.row?.keyable ?? false) || this.mn === 'ADBE Vector Grad Colors';
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Building

function defaultFor(owner: Owner, row: MatchRow, pvt: Pvt): unknown {
  const [w, h] = owner._defaultsSize();
  switch (row.mn) {
    case 'ADBE Position': {
      const [cw, ch] = owner._compSize();
      return [cw / 2, ch / 2, 0];
    }
    case 'ADBE Anchor Point':
      return owner._ownerKind() === 'av' ? [w / 2, h / 2, 0] : [0, 0, 0];
    case 'ADBE Tile-0001':
      return [w / 2, h / 2];
    case 'ADBE Ramp-0001':
      return [w / 2, 0];
    case 'ADBE Ramp-0003':
      return [w / 2, h];
    case 'ADBE 4ColorGradient-0001':
      return [w * 0.1, h * 0.1];
    case 'ADBE 4ColorGradient-0003':
      return [w * 0.9, h * 0.1];
    case 'ADBE 4ColorGradient-0005':
      return [w * 0.1, h * 0.9];
    case 'ADBE 4ColorGradient-0007':
      return [w * 0.9, h * 0.9];
    case 'ADBE Global Angle2':
      return 120;
    case 'ADBE Global Altitude2':
      return 30;
    default:
  }
  if (pvt === 'SHAPE') return new ShapeApi(owner._host);
  if (pvt === 'TEXT_DOCUMENT') return defaultTextState('');
  if (pvt === 'NO_VALUE' || pvt === 'MARKER' || pvt === 'CUSTOM_VALUE') return undefined;
  if (row.default !== null && row.default !== undefined) return cloneValue(row.default);
  const slash = row.mn.indexOf('/');
  if (slash > 0) {
    const d = STYLE_DEFAULTS[row.mn.slice(slash + 1)];
    if (d !== undefined) return cloneValue(d);
  }
  if (pvt === 'COLOR') return [1, 1, 1, 1];
  const n = dimsOf(pvt);
  return n === 1 ? 0 : new Array<number>(n).fill(0);
}

export function buildProp(owner: Owner, row: MatchRow, parent: GroupNode | null): PropNode {
  const pvt = pvtOf(row);
  const node = new PropNode(owner, row, parent, pvt);
  node.defaultValue = defaultFor(owner, row, pvt);
  node.value = cloneValue(node.defaultValue);
  if (row.container === 'dashes') node.hidden = true;
  if (row.mn === 'ADBE Vector Grad Colors') node.grad = { xml: null, stops: null };
  return node;
}

/** A group with its fixed children (addable groups start empty, except Dashes). */
export function buildGroup(owner: Owner, mn: string, parent: GroupNode | null, name?: string): GroupNode {
  const row = ROWS.get(mn) ?? null;
  const g = new GroupNode(owner, mn, row, name ?? row?.name ?? mn, parent, row?.indexed ?? false);
  if (row?.container === 'effect' || EXTRA_EFFECTS.has(mn)) g.role = 'effect';
  if (mn === 'ADBE Mask Atom') {
    g.role = 'mask';
    g.mask = { maskMode: 'ADD', inverted: false, rotoBezier: false, maskMotionBlur: 'SAME_AS_LAYER', locked: false, color: [0.65, 0.65, 0.65], maskFeatherFalloff: 'FFO_SMOOTH' };
  }
  if (row?.container === 'styles' && mn !== 'ADBE Blend Options Group') {
    g.role = 'style';
    g.enabled = false; // all ten styles exist disabled on every layer (measured p07)
  }
  if (mn === 'ADBE Blend Options Group' || mn === 'ADBE Layer Styles') g.enabled = false;
  const startsEmpty = ADD_RULES[mn] !== undefined && mn !== 'ADBE Vector Stroke Dashes' && mn !== 'ADBE Text Animator Properties';
  if (mn === 'ADBE Text Animator Properties') {
    for (const child of ANIMATOR_PROPS) {
      const node = buildProp(owner, ROWS.get(child) ?? animatorStub(child), g);
      node.hidden = true;
      g.children.push(node);
    }
  } else if (!startsEmpty) {
    for (const r of childRows(owner._host, mn)) {
      if (r.mn === 'ADBE Effect Built In Params' && !(row?.container === 'effect' || EXTRA_EFFECTS.has(mn))) continue;
      g.children.push(r.kind === 'group' ? buildGroup(owner, r.mn, g) : buildProp(owner, r, g));
    }
    if (EXTRA_EFFECTS.has(mn)) {
      const bip = ROWS.get('ADBE Effect Built In Params');
      if (bip) g.children.push(buildGroup(owner, bip.mn, g));
    }
  }
  return g;
}

/** A placeholder group for a measured top-level matchName the table does not model (Geometry Options, Audio). */
export function placeholderGroup(owner: Owner, mn: string, name: string, parent: GroupNode): GroupNode {
  return new GroupNode(owner, mn, null, name, parent, false);
}

function camel(display: string): string {
  const words = display.replace(/[^A-Za-z0-9 ]/g, ' ').split(/\s+/).filter(Boolean);
  return words.map((w, i) => (i === 0 ? w.charAt(0).toLowerCase() + w.slice(1) : w.charAt(0).toUpperCase() + w.slice(1))).join('');
}

/** Child lookup the way Property.property(nameOrIndex) resolves: index, matchName, instance name, display name. */
export function lookupChild(g: GroupNode, key: unknown): TreeNode | undefined {
  if (typeof key === 'number') return g.children[key - 1];
  const s = String(key);
  return g.children.find((c) => c.mn === s) ?? g.children.find((c) => c.name === s) ?? g.children.find((c) => c.row?.name === s);
}

/** Attribute-style access: `transform.position`, `transform.anchorPoint`, `text.sourceText`. */
export function lookupAttr(g: GroupNode, key: string): TreeNode | undefined {
  if (/^\d+$/.test(key)) return g.children[Number(key) - 1];
  return g.children.find((c) => camel(c.name) === key || (c.row !== null && camel(c.row.name) === key));
}

/** Invalidates every handle to a descendant of g (sibling insertion, removal or move; measured p02). */
export function invalidateUnder(host: FakeAe, g: GroupNode): void {
  const epoch = host._nextEpoch();
  for (const d of g.descendants()) d.validSince = epoch;
}

// ---------------------------------------------------------------------------------------------------------------
// Handles

export function handleFor(host: FakeAe, node: TreeNode): PropertyBaseApi {
  if (node.isGroup()) return node.role === 'mask' ? new MaskPropertyGroupApi(host, node) : new PropertyGroupApi(host, node);
  return new PropertyApi(host, node as PropNode);
}

export abstract class PropertyBaseApi extends ApiObject {
  readonly _node: TreeNode;
  readonly _createdAt: number;
  constructor(host: FakeAe, node: TreeNode) {
    super(host);
    this._node = node;
    this._createdAt = host._epoch;
  }
  override _valid(): boolean {
    return this._node.alive() && this._createdAt >= this._node.validSince;
  }
  _invalidReason(): string {
    return this._node.alive() ? 'held reference used after a sibling insertion' : 'property deleted';
  }
  _path(): string {
    return this._node.path();
  }
  get name(): string {
    return this._node.name;
  }
  set name(v: unknown) {
    if (!this._node.parent?.indexed) throw aeError(`Can not set the name of ${this._node.mn}; only children of indexed groups can be renamed.`);
    this._node.name = String(v);
  }
  get matchName(): string {
    return this._node.mn;
  }
  get propertyIndex(): number {
    return this._node.index();
  }
  get propertyDepth(): number {
    return this._node.depth();
  }
  get parentProperty(): unknown {
    const p = this._node.parent;
    if (!p) return null;
    if (p.role === 'root') return this._host._layerApiFor(this._node.owner);
    return handleFor(this._host, p);
  }
  propertyGroup(countUp?: unknown): unknown {
    let n: TreeNode | null = this._node;
    const up = countUp === undefined ? 1 : Number(countUp);
    for (let i = 0; i < up && n; i++) n = n.parent;
    if (!n) return null;
    if (n.isGroup() && n.role === 'root') return this._host._layerApiFor(this._node.owner);
    return handleFor(this._host, n);
  }
  get isModified(): boolean {
    return modified(this._node);
  }
  get canSetEnabled(): boolean {
    const n = this._node;
    if (!n.isGroup()) return false;
    // what tells a style a human switched off from one never applied (p48), the group above them too
    if (n.role === 'style' || n.mn === 'ADBE Layer Styles') return n.applied;
    return n.role === 'effect' || n.role === 'mask' || n.parent?.indexed === true;
  }
  get enabled(): boolean {
    return this._node.enabled;
  }
  set enabled(v: unknown) {
    const n = this._node;
    if (n.isGroup() && n.role === 'style' && !n.applied) {
      throw aeError(`Can not set ${LQ}enabled${RQ} on a layer style; use the layer-style menu commands (9000..9008) with one layer selected.`, 'style-enabled-readonly');
    }
    if (!this.canSetEnabled) throw aeError(`Can not set ${LQ}enabled${RQ} on this property.`);
    if (n.isGroup() && n.role === 'style') this._host._trap('style-off-can-set', n.path(), `switched ${v ? 'on' : 'off'}, and canSetEnabled stays true`);
    n.enabled = Boolean(v);
  }
  get active(): boolean {
    return this._node.enabled;
  }
  get elided(): boolean {
    return false;
  }
  get isEffect(): boolean {
    return this._node.isGroup() && this._node.role === 'effect';
  }
  get isMask(): boolean {
    return this._node.isGroup() && this._node.role === 'mask';
  }
  get selected(): boolean {
    return this._node.selected;
  }
  /** Selecting a property selects its layer too (measured p02: selectedLayers reads 1 after target.selected = true). */
  set selected(v: unknown) {
    this._node.selected = Boolean(v);
    if (this._node.selected) this._host._selectOwner(this._node.owner);
  }
  moveTo(newIndex: unknown): void {
    const n = this._node;
    const p = n.parent;
    if (!p?.indexed) throw aeError(`Can not move ${n.mn}; only children of indexed groups can move.`);
    const i = Number(newIndex);
    if (!Number.isInteger(i) || i < 1 || i > p.children.length) throw paramError('moveTo', 1, `Value ${String(newIndex)} out of range 1 to ${p.children.length}.`);
    p.children.splice(p.children.indexOf(n), 1);
    p.children.splice(i - 1, 0, n);
    invalidateUnder(this._host, p);
  }
  remove(): void {
    const n = this._node;
    const p = n.parent;
    if (!p?.indexed) throw aeError(`Can not remove ${n.mn}; only children of indexed groups can be removed.`);
    p.children.splice(p.children.indexOf(n), 1);
    n.deleted = true;
    invalidateUnder(this._host, p);
  }
  duplicate(): PropertyBaseApi {
    const n = this._node;
    const p = n.parent;
    if (!p?.indexed) throw aeError(`Can not duplicate ${n.mn}; only children of indexed groups can be duplicated.`);
    const copy = cloneTree(n, p);
    copy.name = nextInstanceName(p, n.mn, n.row);
    p.children.splice(p.children.indexOf(n) + 1, 0, copy);
    invalidateUnder(this._host, p);
    return handleFor(this._host, copy);
  }
}

function modified(n: TreeNode): boolean {
  if (n.isGroup()) return n.children.some((c) => modified(c)) || (n.role === 'style' && n.enabled);
  const p = n as PropNode;
  if (p.keys.length > 0 || p.expression !== '') return true;
  if (p.grad) return p.grad.xml !== null;
  return JSON.stringify(plain(p.value)) !== JSON.stringify(plain(p.defaultValue));
}

function plain(v: unknown): unknown {
  if (v instanceof ShapeApi) return v._plain();
  if (v instanceof MarkerValueApi) return v._plain();
  return v;
}

/** Deep copy of a subtree under a new parent (duplicate, layer.duplicate). */
export function cloneTree(n: TreeNode, parent: GroupNode | null, owner: Owner = n.owner): TreeNode {
  if (n.isGroup()) {
    const g = new GroupNode(owner, n.mn, n.row, n.name, parent, n.indexed);
    g.role = n.role;
    g.enabled = n.enabled;
    g.mask = n.mask ? { ...n.mask, color: [...n.mask.color] } : null;
    for (const c of n.children) g.children.push(cloneTree(c, g, owner));
    return g;
  }
  const p = n as PropNode;
  const q = new PropNode(owner, p.row as MatchRow, parent, p.pvt);
  q.value = cloneValue(p.value);
  q.defaultValue = cloneValue(p.defaultValue);
  q.keys = p.keys.map((k) => cloneKey(k));
  q.expression = p.expression;
  q.expressionEnabled = p.expressionEnabled;
  q.hidden = p.hidden;
  q.separated = p.separated;
  q.grad = p.grad ? { ...p.grad } : null;
  q.enabled = p.enabled;
  return q;
}

export function nextInstanceName(g: GroupNode, mn: string, row: MatchRow | null): string {
  const stem = INSTANCE_STEM[mn] ?? row?.name ?? mn;
  const taken = new Set(g.children.map((c) => c.name));
  const unnumbered = row !== null ? UNNUMBERED_FIRST(row) : EXTRA_EFFECTS.has(mn);
  if (unnumbered && !taken.has(stem)) return stem;
  for (let n = unnumbered ? 2 : 1; ; n++) if (!taken.has(`${stem} ${n}`)) return `${stem} ${n}`;
}

/** Resolves addProperty's argument (matchName or display name) against what the group accepts. */
export function addableRow(host: FakeAe, g: GroupNode, name: string): MatchRow | 'extra-effect' | null {
  const rule = ADD_RULES[g.mn];
  if (!rule) return null;
  if (g.mn === 'ADBE Effect Parade' && EXTRA_EFFECTS.has(name)) return 'extra-effect';
  for (const r of MATCHNAMES.rows) {
    if (r.mn !== name && r.name !== name) continue;
    if (!rule(r) || !rowExists(host, r.mn)) continue;
    if (g.mn === 'ADBE Text Animator Properties' || g.mn === 'ADBE Vector Stroke Dashes' || g.mn === 'ADBE Text Selectors') {
      if (!r.parent.includes(g.mn)) continue;
    }
    return r;
  }
  return null;
}

/** addProperty on a group node; returns the new (or, for Dashes, the unhidden) child. */
export function addPropertyTo(host: FakeAe, g: GroupNode, name: string): TreeNode {
  const r = addableRow(host, g, name);
  if (r === null) {
    throw paramError('addProperty', 1, `${LQ}${name}${RQ} is not a matchName or name this group can add.`);
  }
  if (r === 'extra-effect') {
    const e = buildGroup(g.owner, name, g, nextInstanceName(g, name, null));
    host._unmodeled('Effect', name);
    g.children.push(e);
    invalidateUnder(host, g);
    return e;
  }
  if (g.mn === 'ADBE Vector Stroke Dashes' || g.mn === 'ADBE Text Animator Properties') {
    // the count stays 7 (Dashes, measured p12) or 103 (Animator Properties, measured p16 f, p17): addProperty un-hides the
    // named child and returns it, twice without complaint, and because nothing is inserted the references it returned
    // before stay valid (p12: Dash 1 and Gap 1 set after Offset was added; p16 f: a held Tracking Amount)
    const child = g.prop(r.mn) as PropNode;
    child.hidden = false;
    return child;
  }
  let node: TreeNode;
  if (r.kind === 'group') node = buildGroup(g.owner, r.mn, g, nextInstanceName(g, r.mn, r));
  else node = buildProp(g.owner, r, g);
  g.children.push(node);
  invalidateUnder(host, g);
  return node;
}

/** ADBE Text Range Units hides the triple it does not name (measured p16 f, p17 e_props). */
function hiddenTriple(p: PropNode): boolean {
  const triple = /^ADBE Text (Percent|Index) (Start|End|Offset)$/.exec(p.mn);
  if (!triple) return false;
  const units = p.parent?.group('ADBE Text Range Advanced')?.prop('ADBE Text Range Units');
  return triple[1] !== (units && Number(units.value) === 2 ? 'Index' : 'Percent');
}

export class PropertyGroupApi extends PropertyBaseApi {
  get _group(): GroupNode {
    return this._node as GroupNode;
  }
  _className(): string {
    return 'PropertyGroup';
  }
  override _attr(name: string): unknown {
    const c = lookupAttr(this._group, name);
    return c ? handleFor(this._host, c) : undefined;
  }
  get propertyType(): number {
    return PropertyType[this._group.indexed ? 'INDEXED_GROUP' : 'NAMED_GROUP'] as number;
  }
  get numProperties(): number {
    return this._group.children.length;
  }
  property(key: unknown): PropertyBaseApi | null {
    const c = lookupChild(this._group, key);
    return c ? handleFor(this._host, c) : null;
  }
  canAddProperty(name: unknown): boolean {
    return addableRow(this._host, this._group, String(name)) !== null;
  }
  addProperty(name: unknown): PropertyBaseApi {
    return handleFor(this._host, addPropertyTo(this._host, this._group, String(name)));
  }
}

export class MaskPropertyGroupApi extends PropertyGroupApi {
  override _className(): string {
    return 'MaskPropertyGroup';
  }
  get _m(): MaskState {
    return this._group.mask as MaskState;
  }
  get maskMode(): number {
    return MaskMode[this._m.maskMode] as number;
  }
  set maskMode(v: unknown) {
    const n = enumName(MaskMode, v);
    if (n === null) throw aeError(`Value ${String(v)} is not a MaskMode`);
    this._m.maskMode = n;
  }
  get inverted(): boolean {
    return this._m.inverted;
  }
  set inverted(v: unknown) {
    this._m.inverted = Boolean(v);
  }
  get rotoBezier(): boolean {
    return this._m.rotoBezier;
  }
  set rotoBezier(v: unknown) {
    this._m.rotoBezier = Boolean(v);
  }
  get maskMotionBlur(): number {
    return MaskMotionBlur[this._m.maskMotionBlur] as number;
  }
  set maskMotionBlur(v: unknown) {
    this._m.maskMotionBlur = enumName(MaskMotionBlur, v) ?? this._m.maskMotionBlur;
  }
  get locked(): boolean {
    return this._m.locked;
  }
  set locked(v: unknown) {
    this._m.locked = Boolean(v);
  }
  get color(): number[] {
    return [...this._m.color];
  }
  set color(v: unknown) {
    if (Array.isArray(v) && v.length >= 3) this._m.color = [Number(v[0]), Number(v[1]), Number(v[2])];
  }
  get maskFeatherFalloff(): number {
    return MaskFeatherFalloff[this._m.maskFeatherFalloff] as number;
  }
  set maskFeatherFalloff(v: unknown) {
    this._m.maskFeatherFalloff = enumName(MaskFeatherFalloff, v) ?? this._m.maskFeatherFalloff;
  }
}

const NOT_SPATIAL = 'This property does not have a spatial PropertyValueType (ThreeD_SPATIAL or TwoD_SPATIAL).';
const HIDDEN = `Can not ${LQ}set value${RQ} with this property, because the property or a parent property is hidden.`;
// Speeds AE keeps as fractions of 100 (measured p17 b_stored on Scale, p16 b on Opacity; Rotation, Position, Rect Size, Path and
// Fill Color store the number as given). Other percent properties were not run.
const PERCENT_SPEED = new Set(['ADBE Scale', 'ADBE Opacity']);

const EXPRESSION_OFFSET = 7;

export class PropertyApi extends PropertyBaseApi {
  get _p(): PropNode {
    return this._node as PropNode;
  }
  _className(): string {
    return 'Property';
  }
  override _hasMember(name: string): boolean {
    if (name === 'canSetValue') return false; // typeof canSetValue === 'undefined' on 26.5 (measured p06)
    if (name === 'keyLabel' || name === 'setLabelAtKey') return this._host._version >= 22.6;
    return true;
  }
  get propertyType(): number {
    return PropertyType['PROPERTY'] as number;
  }
  get propertyValueType(): number {
    return pvtValue(this._p.pvt);
  }
  get numKeys(): number {
    return this._p.keys.length;
  }
  get canVaryOverTime(): boolean {
    return this._p.keyable();
  }
  get isTimeVarying(): boolean {
    return this._p.keys.length > 0 || (this._p.expressionEnabled && this._p.expression !== '');
  }
  get isSpatial(): boolean {
    return this._p.spatial;
  }
  get hasMin(): boolean {
    return this._p.row?.range?.[0] !== null && this._p.row?.range?.[0] !== undefined;
  }
  get hasMax(): boolean {
    return this._p.row?.range?.[1] !== null && this._p.row?.range?.[1] !== undefined;
  }
  get minValue(): number {
    const r = this._p.row?.range?.[0];
    if (r === null || r === undefined) throw aeError('This property has no minimum value.');
    return r;
  }
  get maxValue(): number {
    const r = this._p.row?.range?.[1];
    if (r === null || r === undefined) throw aeError('This property has no maximum value.');
    return r;
  }
  get unitsText(): string {
    return '';
  }
  get isDropdownEffect(): boolean {
    return false;
  }
  get selectedKeys(): number[] {
    const out: number[] = [];
    this._p.keys.forEach((k, i) => {
      if (k.selected) out.push(i + 1);
    });
    return out;
  }
  get canSetExpression(): boolean {
    // false on what is hidden: an animator property nobody added, the selector triple Units does not name, and Tracking Type,
    // which comes with Tracking Amount and stays false (measured p17 e_props)
    return this._p.pvt !== 'NO_VALUE' && !this._p.hidden && !hiddenTriple(this._p);
  }
  get expression(): string {
    if (this._p.pvt === 'NO_VALUE') throw aeError('Can not set expression or expressionEnabled on this property.', 'grad-colors-no-value');
    return this._p.expression;
  }
  set expression(v: unknown) {
    if (this._p.pvt === 'NO_VALUE') throw aeError('Can not set expression or expressionEnabled on this property.', 'grad-colors-no-value');
    this._p.expression = String(v);
    this._p.expressionEnabled = this._p.expression !== '';
  }
  get expressionEnabled(): boolean {
    return this._p.expressionEnabled;
  }
  set expressionEnabled(v: unknown) {
    if (this._p.pvt === 'NO_VALUE') throw aeError('Can not set expression or expressionEnabled on this property.', 'grad-colors-no-value');
    this._p.expressionEnabled = Boolean(v);
  }
  get expressionError(): string {
    return this._p.expressionEnabled && this._p.expression !== '' ? this._p.expressionErrorText : '';
  }
  /**
   * The one failure the fake models, p55's: an expression naming a layer its comp does not hold, as `thisComp.layer("name")`, reads expressionEnabled true, falls back to the
   * value under it and says AE's text, with the lone \r p57 read between its two sentences. Every other expression runs. The text is filled when AE runs the expression, which a value read does; whether AE fills it before is p57's.
   */
  _runExpression(): boolean {
    const p = this._p;
    const scope = p.owner._expressionScope?.();
    const named = [...p.expression.matchAll(/thisComp\.layer\(\s*(["'])((?:(?!\1).)*)\1\s*\)/g)].map((m) => m[2] as string);
    const missing = scope === undefined ? undefined : named.find((n) => !scope.hasLayer(n));
    p.expressionErrorText = missing === undefined || scope === undefined ? '' : `Expression disabled. Error at line 1 in property \u2018${p.name}\u2019 of layer ${scope.index} (\u2018${scope.name}\u2019) in comp \u2018${scope.comp}\u2019. \rError: layer named \u2018${missing}\u2019 is missing or does not exist. It may have been renamed, moved, or deleted, or the name may have been mistyped`;
    return missing === undefined;
  }

  // ---- separation (ADBE Position and its followers)
  get dimensionsSeparated(): boolean {
    return this._p.mn === 'ADBE Position' ? this._p.separated : false;
  }
  set dimensionsSeparated(v: unknown) {
    if (this._p.mn !== 'ADBE Position') throw aeError('Can not separate the dimensions of this property.');
    setSeparated(this._host, this._p, Boolean(v));
  }
  get isSeparationLeader(): boolean {
    return this._p.mn === 'ADBE Position';
  }
  get isSeparationFollower(): boolean {
    return /^ADBE Position_[012]$/.test(this._p.mn);
  }
  get separationDimension(): number {
    const m = /^ADBE Position_([012])$/.exec(this._p.mn);
    return m ? Number(m[1]) : 0;
  }
  get separationLeader(): unknown {
    if (!this.isSeparationFollower) return null;
    const lead = this._p.parent?.prop('ADBE Position');
    return lead ? handleFor(this._host, lead) : null;
  }
  getSeparationFollower(dim: unknown): unknown {
    if (this._p.mn !== 'ADBE Position') throw aeError('This property has no separation followers.');
    const f = this._p.parent?.prop(`ADBE Position_${Number(dim)}`);
    return f ? handleFor(this._host, f) : null;
  }

  // ---- values
  get value(): unknown {
    const p = this._p;
    if (p.pvt === 'NO_VALUE') throw noValue(p);
    return this._afterExpression(this._readValue(this._p.owner._time()));
  }
  _readValue(t: number): unknown {
    const p = this._p;
    if (p.mn === 'ADBE Position' && p.separated) {
      const g = p.parent as GroupNode;
      const read = (mn: string): number => {
        const f = g.prop(mn) as PropNode;
        return Number(f.keys.length ? valueAtTime(f.kind, f.keys, t, 1) : f.value);
      };
      return [read('ADBE Position_0'), read('ADBE Position_1'), read('ADBE Position_2')];
    }
    if (p.pvt === 'MARKER') throw aeError('Can not get the value of a marker property; read keyValue(k).');
    const v = p.keys.length > 0 && p.pvt !== 'TEXT_DOCUMENT' ? valueAtTime(p.kind, p.keys, t, p.arity, pointUnit(p)) : p.keys.length > 0 ? holdText(p, t) : p.value;
    return this._out(playedInRange(p, v));
  }
  _out(v: unknown): unknown {
    const p = this._p;
    if (p.pvt === 'SHAPE') return (v as ShapeApi)._clone();
    if (p.pvt === 'TEXT_DOCUMENT') return this._host._textOut(p, v as TextState);
    if (v instanceof MarkerValueApi) return v._clone();
    return cloneValue(v);
  }
  // AE runs a property's expression on `value` and in valueAtTime, unless that second argument is true, keyed or static (L-49, L-61). The
  // fake evaluates no expression, so one reads a fixed distance off the value under it, all a test needs to tell the two readings apart. The
  // text `value` is the identity, and p06 reads a static property through it.
  _afterExpression(v: unknown): unknown {
    const p = this._p;
    if (!p.expressionEnabled || p.expression === '') return v;
    if (!this._runExpression() || p.expression === 'value') return v;
    if (typeof v === 'number') return v + EXPRESSION_OFFSET;
    return Array.isArray(v) ? v.map((x) => (typeof x === 'number' ? x + EXPRESSION_OFFSET : x)) : v;
  }
  valueAtTime(t: unknown, preExpression?: unknown): unknown {
    if (this._p.pvt === 'NO_VALUE') throw noValue(this._p);
    const v = this._readValue(Number(t));
    return preExpression === true ? v : this._afterExpression(v);
  }
  setValue(v: unknown): void {
    const p = this._p;
    this._checkWritable('setValue');
    if (p.keys.length > 0) {
      throw aeError('Can not call setValue() on a property with keyframes. Use setValueAtTime() or setValueAtKey() instead.', 'setvalue-keyed');
    }
    if (p.pvt === 'TEXT_DOCUMENT') {
      p.value = this._host._textIn(p, v, p.value as TextState);
      return;
    }
    p.value = coerce(this._host, p, v, 'setValue', 1);
  }
  setValueAtTime(t: unknown, v: unknown): void {
    this.setValuesAtTimes([t], [v]);
  }
  setValuesAtTimes(times: unknown, values: unknown): void {
    const p = this._p;
    this._checkWritable('setValuesAtTimes');
    if (!p.keyable() && p.pvt !== 'MARKER') throw aeError(`Can not create keyframes on ${p.mn}; it can not vary over time.`);
    if (!Array.isArray(times)) throw paramError('setValuesAtTimes', 1, 'Value is not an array.');
    if (!Array.isArray(values)) throw paramError('setValuesAtTimes', 2, 'Value is not an array.');
    if (times.length !== values.length) throw paramError('setValuesAtTimes', 2, 'Array is not of the correct length.');
    const hold = p.pvt === 'TEXT_DOCUMENT' || p.pvt === 'MARKER';
    if (p.ancestor('ADBE Text Animator')) this._host._trap('animator-keys-unmeasured', this._path(), `${times.length} key(s) on ${p.mn}`);
    const end = p.owner._compDuration?.();
    for (let i = 0; i < times.length; i++) {
      const t = this._host._keyTime(Number(times[i]), p.owner._compFps?.());
      if (!Number.isFinite(t)) throw paramError('setValuesAtTimes', 1, `Value ${String(times[i])} is not a finite number.`);
      if (end !== undefined && p.pvt !== 'MARKER' && t >= end - 1e-9) this._host._trap('key-at-comp-end', this._path(), `key at ${t} s of a ${end} s comp`);
      let v: unknown;
      if (p.pvt === 'TEXT_DOCUMENT') v = this._host._textIn(p, values[i], (p.keys[0]?.v as TextState | undefined) ?? (p.value as TextState));
      else if (p.pvt === 'MARKER') {
        if (!(values[i] instanceof MarkerValueApi)) throw paramError('setValuesAtTimes', 2, 'Value is not a MarkerValue.');
        v = (values[i] as MarkerValueApi)._clone();
      } else v = coerce(this._host, p, values[i], 'setValuesAtTimes', 2);
      upsertKey(p, t, v, hold);
    }
    checkShapeKeys(this._host, p);
  }
  setValueAtKey(k: unknown, v: unknown): void {
    const p = this._p;
    const key = this._key('setValueAtKey', k);
    this._checkWritable('setValueAtKey');
    if (p.pvt === 'MARKER') {
      // the marker at that key replaced, the count unchanged; one read with keyValue keeps its protectedRegion, a new MarkerValue clears it (p44 a_marker)
      if (!(v instanceof MarkerValueApi)) throw paramError('setValueAtKey', 2, 'Value is not a MarkerValue.');
      key.v = v._clone();
      this._host._trap('marker-rewrite-in-place', this._path(), `marker ${String(k)} replaced in place`);
      return;
    }
    key.v = p.pvt === 'TEXT_DOCUMENT' ? this._host._textIn(p, v, key.v as TextState) : coerce(this._host, p, v, 'setValueAtKey', 2);
    checkShapeKeys(this._host, p);
  }
  addKey(t: unknown): number {
    const p = this._p;
    if (!p.keyable() && p.pvt !== 'MARKER') throw aeError(`Can not create keyframes on ${p.mn}; it can not vary over time.`);
    const time = this._host._keyTime(Number(t), p.owner._compFps?.());
    const v = p.pvt === 'NO_VALUE' ? undefined : p.keys.length > 0 ? cloneValue(p.pvt === 'TEXT_DOCUMENT' ? holdText(p, time) : valueAtTime(p.kind, p.keys, time, p.arity, pointUnit(p))) : cloneValue(p.value);
    return upsertKey(p, time, v, p.pvt === 'TEXT_DOCUMENT') + 1;
  }
  removeKey(k: unknown): void {
    this._key('removeKey', k);
    this._p.keys.splice(Number(k) - 1, 1);
    if (this._p.keys.length === 0 && this._p.mn === 'ADBE Time Remapping') {
      this._p.owner._remapCleared?.();
      this._host._trap('time-remap-last-key', this._path(), 'the last key removed: remapping is off');
    }
  }
  nearestKeyIndex(t: unknown): number {
    const p = this._p;
    if (p.keys.length === 0) throw aeError('Can not operations on keys for this property because it has no keyframes.');
    const time = Number(t);
    let best = 0;
    p.keys.forEach((k, i) => {
      if (Math.abs(k.t - time) < Math.abs((p.keys[best] as Key).t - time)) best = i;
    });
    return best + 1;
  }
  keyTime(k: unknown): number {
    if (this._p.keys.length === 0) throw aeError('Can not operations on keys for this property because it has no keyframes.');
    return this._key('keyTime', k).t;
  }
  keyValue(k: unknown): unknown {
    if (this._p.keys.length === 0) throw aeError('Can not operations on keys for this property because it has no keyframes.');
    // a read of Time Remapping clamps to the source's length, and what is stored stands (measured p50 short_after, short_lengthened_again)
    const v = this._key('keyValue', k).v;
    if (this._p.mn !== 'ADBE Time Remapping') return this._out(v);
    const read = playedInRange(this._p, v);
    if (read !== v) this._host._trap('remap-read-clamps', this._path(), `${String(v)} reads ${String(read)}`);
    return this._out(read);
  }
  keyInInterpolationType(k: unknown): number {
    return interpValue(this._key('keyInInterpolationType', k).inType);
  }
  keyOutInterpolationType(k: unknown): number {
    return interpValue(this._key('keyOutInterpolationType', k).outType);
  }
  isInterpolationTypeValid(type: unknown): boolean {
    const n = interpName(type);
    if (n === null) return false;
    if (this._p.pvt === 'TEXT_DOCUMENT') return n === 'HOLD';
    return this._p.keyable();
  }
  setInterpolationTypeAtKey(k: unknown, inType: unknown, outType?: unknown): void {
    const p = this._p;
    const key = this._key('setInterpolationTypeAtKey', k);
    const a = interpName(inType);
    const b = outType === undefined ? a : interpName(outType);
    if (a === null) throw paramError('setInterpolationTypeAtKey', 2, 'Value is not a KeyframeInterpolationType.');
    if (b === null) throw paramError('setInterpolationTypeAtKey', 3, 'Value is not a KeyframeInterpolationType.');
    if (p.pvt === 'TEXT_DOCUMENT' && (a !== 'HOLD' || b !== 'HOLD')) throw aeError('Invalid interpolation type for this property.', 'text-document-hold-only');
    if (a === 'LINEAR' && b === 'LINEAR' && key.eased) {
      this._host._violation('LINEAR_REASSERT_AFTER_EASE', `setInterpolationTypeAtKey(${Number(k)}, LINEAR, LINEAR) after setTemporalEaseAtKey discards the ease (measured p04); never re-assert LINEAR (6.5 step 6)`, this._path());
      this._host._trap('linear-reassert-discards-ease', this._path(), `key ${Number(k)}`);
    }
    if ((a === 'HOLD') !== (b === 'HOLD')) this._host._trap('one-sided-hold', this._path(), `key ${Number(k)} ${a}/${b}`);
    applySide(p, key, 'in', a);
    applySide(p, key, 'out', b);
    if (a === 'LINEAR' && b === 'LINEAR') key.eased = false;
  }
  keyInTemporalEase(k: unknown): KeyframeEaseApi[] {
    const i = this._easeIndex('keyInTemporalEase', k);
    return reportedEase(this._p.kind, this._p.keys, i, 'in', this._p.arity, pointUnit(this._p)).map((e) => rawEase(this._host, e));
  }
  keyOutTemporalEase(k: unknown): KeyframeEaseApi[] {
    const i = this._easeIndex('keyOutTemporalEase', k);
    return reportedEase(this._p.kind, this._p.keys, i, 'out', this._p.arity, pointUnit(this._p)).map((e) => rawEase(this._host, e));
  }
  setTemporalEaseAtKey(k: unknown, inEase: unknown, outEase?: unknown): void {
    const p = this._p;
    const key = this._key('setTemporalEaseAtKey', k);
    if (p.pvt === 'TEXT_DOCUMENT' || p.pvt === 'MARKER' || p.pvt === 'NO_VALUE') {
      throw aeError('Can not set temporal ease. BEZIER interpolation required for ease, but not permitted for this property.', 'text-document-hold-only');
    }
    const ins = easeList(inEase, p.arity, 2);
    const outs = outEase === undefined ? ins : easeList(outEase, p.arity, 3);
    if (p.pvt === 'TwoD') this._host._trap('ease-arity-twod', this._path(), `${p.mn} took 2 eases`);
    // a negative speed goes to 0 on the families whose speed is a length: spatial (p04), COLOR and SHAPE (measured p16 d, p17 j)
    const store = (list: Ease[]): Ease[] =>
      list.map((e) => {
        const influence = percentTrip(e.influence);
        if (p.spatial && e.speed < 0) {
          this._host._trap('spatial-negative-speed', this._path(), `speed ${e.speed} stored as 0`);
          return { speed: 0, influence };
        }
        if ((p.pvt === 'COLOR' || p.pvt === 'SHAPE') && e.speed < 0) {
          this._host._trap('negative-speed-clamped', this._path(), `speed ${e.speed} stored as 0 on ${p.pvt}`);
          return { speed: 0, influence };
        }
        return { speed: PERCENT_SPEED.has(p.mn) ? percentTrip(e.speed) : pointTrip(p, e.speed), influence };
      });
    if (key.inType !== 'BEZIER' || key.outType !== 'BEZIER') this._host._trap('ease-linear-to-bezier', this._path(), `key ${Number(k)} ${key.inType}/${key.outType} -> BEZIER/BEZIER`);
    key.inType = 'BEZIER';
    key.outType = 'BEZIER';
    key.inEase = store(ins);
    key.outEase = store(outs);
    key.tAuto = false;
    key.eased = true;
  }
  keyTemporalContinuous(k: unknown): boolean {
    return this._key('keyTemporalContinuous', k).tCont;
  }
  setTemporalContinuousAtKey(k: unknown, v: unknown): void {
    const key = this._key('setTemporalContinuousAtKey', k);
    const on = Boolean(v);
    if (on && key.inEase && key.outEase && key.inEase.some((e, i) => e.speed !== key.outEase?.[i]?.speed)) {
      // the in speed wins, the influences stay, on a key that read false and on one that already read true (measured p16 g, p17 g)
      const ins = key.inEase;
      key.outEase = key.outEase.map((e, i) => ({ speed: ins[i]?.speed ?? e.speed, influence: e.influence }));
      this._host._trap('continuous-equalizes-speeds', this._path(), `key ${Number(k)}`);
    }
    key.tCont = on;
  }
  keyTemporalAutoBezier(k: unknown): boolean {
    return this._key('keyTemporalAutoBezier', k).tAuto;
  }
  setTemporalAutoBezierAtKey(k: unknown, v: unknown): void {
    const key = this._key('setTemporalAutoBezierAtKey', k);
    key.tAuto = Boolean(v);
    if (key.tAuto) {
      // both sides BEZIER and the key continuous, a LINEAR key included (measured p16 g, p17 f_auto)
      key.inType = 'BEZIER';
      key.outType = 'BEZIER';
      key.tCont = true;
    }
    if (key.tAuto && (Number(k) === 1 || Number(k) === this._p.keys.length)) this._host._trap('auto-bezier-end-key', this._path(), `key ${Number(k)} of ${this._p.keys.length}`);
  }
  keySpatialContinuous(k: unknown): boolean {
    this._spatial();
    return this._key('keySpatialContinuous', k).sCont;
  }
  setSpatialContinuousAtKey(k: unknown, v: unknown): void {
    this._spatial();
    this._key('setSpatialContinuousAtKey', k).sCont = Boolean(v);
  }
  keySpatialAutoBezier(k: unknown): boolean {
    this._spatial();
    return this._key('keySpatialAutoBezier', k).sAuto;
  }
  setSpatialAutoBezierAtKey(k: unknown, v: unknown): void {
    this._spatial();
    this._key('setSpatialAutoBezierAtKey', k).sAuto = Boolean(v);
  }
  keyInSpatialTangent(k: unknown): number[] {
    this._spatial();
    return [...((this._key('keyInSpatialTangent', k).inTan ?? []) as number[])];
  }
  keyOutSpatialTangent(k: unknown): number[] {
    this._spatial();
    return [...((this._key('keyOutSpatialTangent', k).outTan ?? []) as number[])];
  }
  setSpatialTangentsAtKey(k: unknown, inTan: unknown, outTan?: unknown): void {
    this._spatial();
    const key = this._key('setSpatialTangentsAtKey', k);
    const d = this._p.dims;
    const check = (v: unknown, n: number): number[] => {
      if (!Array.isArray(v) || v.length !== d || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
        throw paramError('setSpatialTangentsAtKey', n, `Value array does not have ${d} elements.`, 'spatial-tangent-arity');
      }
      return (v as number[]).map((x) => Math.fround(x)); // float32 (measured p17 b_values: 1/3 reads 0.3333333432674408)
    };
    key.inTan = check(inTan, 2);
    key.outTan = outTan === undefined ? [...key.inTan] : check(outTan, 3);
  }
  keyRoving(k: unknown): boolean {
    this._spatial();
    return this._key('keyRoving', k).roving;
  }
  setRovingAtKey(k: unknown, v: unknown): void {
    this._spatial();
    const p = this._p;
    const key = this._key('setRovingAtKey', k);
    const i = Number(k) - 1;
    const on = Boolean(v);
    if (on && (i === 0 || i === p.keys.length - 1)) {
      this._host._trap('roving-first-key', this._path(), `setRovingAtKey(${i + 1}, true) ignored on an end key`);
      return;
    }
    if (on && !key.roving) {
      const before = key.t;
      key.roving = true;
      retimeRoving(p);
      this._host._trap('roving-moves-key', this._path(), `key ${i + 1} moved ${before} -> ${key.t} s`);
    } else if (!on && key.roving) {
      let a = i - 1;
      while (a > 0 && (p.keys[a] as Key).roving) a--;
      let b = i + 1;
      while (b < p.keys.length - 1 && (p.keys[b] as Key).roving) b++;
      freezeRovingKey(p.kind, p.keys, a, i, b);
      key.roving = false;
    }
  }
  keySelected(k: unknown): boolean {
    return this._key('keySelected', k).selected;
  }
  setSelectedAtKey(k: unknown, v: unknown): void {
    this._key('setSelectedAtKey', k).selected = Boolean(v);
  }
  keyLabel(k: unknown): number {
    return this._key('keyLabel', k).label;
  }
  setLabelAtKey(k: unknown, v: unknown): void {
    this._key('setLabelAtKey', k).label = Number(v);
  }

  // ---- helpers
  _checkWritable(method: string): void {
    const p = this._p;
    if (p.pvt === 'NO_VALUE') throw noValue(p);
    if (p.hidden) throw aeError(HIDDEN, 'dash-hidden');
    if (p.mn === 'ADBE Time Remapping' && p.owner._timeRemapOn?.() === false) {
      throw aeError(`Can not ${LQ}${method === 'setValuesAtTimes' ? 'set value at times' : 'set value'}${RQ} with this property, because the property or a parent property is hidden.`, 'time-remap-last-key');
    }
    if (p.mn === 'ADBE Vector Stroke Miter Limit') {
      const join = p.parent?.prop('ADBE Vector Stroke Line Join');
      const jv = join ? (join.value !== undefined ? join.value : join.defaultValue) : 1;
      if (jv !== undefined && Number(jv) !== 1) throw aeError(HIDDEN, 'miter-hidden-without-miter-join');
    }
    if (p.mn === 'ADBE Vector Offset Miter Limit') {
      // pessimistic (not measured): Offset Paths is assumed to hide its Miter Limit the way a stroke does
      const join = p.parent?.prop('ADBE Vector Offset Line Join');
      const jv = join ? (join.value !== undefined ? join.value : join.defaultValue) : 1;
      if (jv !== undefined && Number(jv) !== 1) throw aeError(HIDDEN, 'offset-miter-hidden-without-miter-join');
    }
    if (hiddenTriple(p)) throw aeError(HIDDEN, 'selector-hidden-triple');
    if (p.mn === 'ADBE Position' && p.separated) throw aeError(HIDDEN, 'position-hidden-when-joined');
    if (/^ADBE Position_[012]$/.test(p.mn) && !(p.parent?.prop('ADBE Position')?.separated ?? false)) throw aeError(HIDDEN, 'position-hidden-when-joined');
    if (p.pvt === 'CUSTOM_VALUE') throw aeError(`Can not ${method} on a custom-value property.`);
    if (p.pvt === 'MARKER' && method === 'setValue') throw aeError('Can not set the value of a marker property; use setValueAtTime with a MarkerValue.');
  }
  _spatial(): void {
    if (!this._p.spatial) throw aeError(NOT_SPATIAL, 'roving-not-spatial');
  }
  _key(method: string, k: unknown): Key {
    const keys = this._p.keys;
    if (keys.length === 0) throw paramError(method, 1, 'The range has no values.');
    const i = Number(k);
    if (!Number.isInteger(i) || i < 1 || i > keys.length) throw paramError(method, 1, `Value ${String(k)} out of range 1 to ${keys.length}.`);
    return keys[i - 1] as Key;
  }
  _easeIndex(method: string, k: unknown): number {
    this._key(method, k);
    return Number(k) - 1;
  }
}

function rawEase(host: FakeAe, e: Ease): KeyframeEaseApi {
  const k = Object.create(KeyframeEaseApi.prototype) as KeyframeEaseApi;
  (k as unknown as { _host: FakeAe })._host = host;
  k._speed = e.speed;
  k._influence = e.influence;
  return k;
}

function noValue(p: PropNode): AeError {
  return aeError(`Can not get or set a value from this property (matchname is ${LQ}${p.mn}${RQ}). This property’s propertyValueType is PropertyValueType.NO_VALUE.`, 'grad-colors-no-value');
}

function holdText(p: PropNode, t: number): unknown {
  let v = (p.keys[0] as Key).v;
  for (const k of p.keys) if (k.t <= t) v = k.v;
  return v;
}

function easeList(v: unknown, arity: number, param: number): Ease[] {
  if (!Array.isArray(v)) throw paramError('setTemporalEaseAtKey', param, 'Value is not an array.');
  if (v.length !== arity) throw paramError('setTemporalEaseAtKey', param, `Value array does not have ${arity} elements.`, 'ease-arity');
  return v.map((e) => {
    if (!(e instanceof KeyframeEaseApi)) throw paramError('setTemporalEaseAtKey', param, 'Value is not a KeyframeEase.');
    return { speed: e._speed, influence: e._influence };
  });
}

function applySide(p: PropNode, key: Key, side: 'in' | 'out', type: Interp): void {
  const was = side === 'in' ? key.inType : key.outType;
  if (side === 'in') key.inType = type;
  else key.outType = type;
  if (type === 'LINEAR') {
    // a LINEAR re-assert discards the ease (measured p04)
    if (side === 'in') key.inEase = null;
    else key.outEase = null;
  } else if (type === 'BEZIER' && was !== 'BEZIER') {
    const stored = side === 'in' ? key.inEase : key.outEase;
    // AE reads 0 / 0 on a key it switched to BEZIER itself (measured bezier_default); a HOLD side keeps its ease
    if (!stored) {
      const zero = new Array(p.arity).fill(0).map(() => ({ speed: 0, influence: 0 }));
      if (side === 'in') key.inEase = zero;
      else key.outEase = zero;
    }
  }
  // HOLD keeps whatever ease the key had (likely; P12 confirms, section 6.5 step 5)
}

function upsertKey(p: PropNode, t: number, v: unknown, hold: boolean): number {
  const keys = p.keys;
  const spatialDims = p.spatial ? p.dims : 0;
  const last = keys[keys.length - 1];
  if (!last || t > last.t + 1e-9) {
    keys.push(newKey(t, v, spatialDims, hold));
    return keys.length - 1;
  }
  // binary search for the first key at or after t
  let lo = 0;
  let hi = keys.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if ((keys[mid] as Key).t < t - 1e-9) lo = mid + 1;
    else hi = mid;
  }
  const at = keys[lo];
  if (at && Math.abs(at.t - t) <= 1e-9) {
    at.v = v;
    return lo;
  }
  keys.splice(lo, 0, newKey(t, v, spatialDims, hold));
  return lo;
}

/** Re-times every run of roving keys between non-roving neighbors (keys.ts retimeRovingRun). */
function retimeRoving(p: PropNode): void {
  const keys = p.keys;
  let i = 0;
  while (i < keys.length - 1) {
    let j = i + 1;
    while (j < keys.length - 1 && (keys[j] as Key).roving) j++;
    if (j > i + 1) retimeRovingRun(p.kind, keys, i, j);
    i = j;
  }
}

function setSeparated(host: FakeAe, pos: PropNode, on: boolean): void {
  if (pos.separated === on) return;
  const g = pos.parent as GroupNode;
  const followers = ['ADBE Position_0', 'ADBE Position_1', 'ADBE Position_2'].map((m) => g.prop(m) as PropNode);
  if (on) {
    const eased = pos.keys.some((k) => k.eased || k.inType !== 'LINEAR' || k.outType !== 'LINEAR');
    followers.forEach((f, d) => {
      // the end keys come back temporal-continuous (measured p04 px_keys)
      f.keys = pos.keys.map((k, i) => {
        const nk = newKey(k.t, ((k.v as number[])[d] ?? 0), 0, false);
        nk.tCont = i === 0 || i === pos.keys.length - 1;
        return nk;
      });
      f.value = (pos.value as number[])[d] ?? 0;
    });
    pos.keys = [];
    pos.separated = true;
    if (eased) host._trap('separate-discards-eases', pos.path(), 'keys moved to ADBE Position_0/_1 as LINEAR keys');
  } else {
    const eased = followers.some((f) => f.keys.some((k) => k.eased || k.inType !== 'LINEAR' || k.outType !== 'LINEAR'));
    const times = [...new Set(followers.flatMap((f) => f.keys.map((k) => k.t)))].sort((a, b) => a - b);
    pos.separated = false;
    pos.keys = times.map((t) => {
      const v = followers.map((f) => Number(f.keys.length ? valueAtTime(f.kind, f.keys, t, 1) : f.value));
      const nk = newKey(t, v, 3, false);
      nk.sCont = false;
      return nk;
    });
    pos.value = followers.map((f) => Number(f.value));
    for (const f of followers) f.keys = [];
    if (eased) host._trap('separate-discards-eases', pos.path(), 'un-separating brought the keys back LINEAR; the eases are gone');
  }
}

/**
 * What AE reads a speed in on this property against units per composition second: comp heights on an effect's Point param on a shape or
 * text layer (measured p37), and per second of the layer's own time on a stretched layer, SHAPE aside (measured handoff/played-stretch-01),
 * signed on a negative stretch (measured p43).
 */
export function pointUnit(p: PropNode): number {
  const stretch = p.owner._stretchOf?.() ?? 100;
  if (stretch < 0) p.owner._negativeStretch?.(p.path());
  // a spatial or COLOR speed is a size, which a negative one cannot be (p47: 0 played error at -100, -200 and -50), so the sign of the stretch does not reach it
  const unit = stretch !== 0 && p.pvt !== 'SHAPE' ? 100 / stretch : 1;
  const sized = p.pvt === 'COLOR' || p.pvt === 'TwoD_SPATIAL' || p.pvt === 'ThreeD_SPATIAL';
  if (sized && stretch < 0) p.owner._negativeStretchSize?.(p.path());
  return pointHeight(p) * (sized ? Math.abs(unit) : unit);
}

function pointHeight(p: PropNode): number {
  if (p.pvt !== 'TwoD_SPATIAL' && p.pvt !== 'ThreeD_SPATIAL') return 1;
  const kind = p.owner._ownerKind();
  if (kind !== 'shape' && kind !== 'text') return 1;
  for (let up = p.parent; up !== null; up = up.parent) if (up.mn === 'ADBE Effect Parade') return p.owner._compSize()[1];
  return 1;
}

/** A written speed on an effect's Point param goes in and out as a fraction of the source's height, one ulp away on 31 to 46 of 400 (measured p37). A shape or text layer has no source and keeps it. */
function pointTrip(p: PropNode, x: number): number {
  if (p.pvt !== 'TwoD_SPATIAL' || p.owner._ownerKind() !== 'av') return x;
  for (let up = p.parent; up !== null; up = up.parent) {
    if (up.mn !== 'ADBE Effect Parade') continue;
    const h = p.owner._defaultsSize()[1];
    return (x / h) * h;
  }
  return x;
}

/** A curve that leaves the property's range plays at its edge: a literal ease asked Drop Shadow Opacity for 1034 and it read 255 (handoff/ease-matrix-50). */
function playedInRange(p: PropNode, v: unknown): unknown {
  const r = p.mn === 'ADBE Time Remapping' ? p.owner._remapRange?.() : p.row?.range;
  if (!r || p.keys.length === 0) return v;
  const lo = r[0] ?? -Infinity, hi = r[1] ?? Infinity;
  const clamp = (x: unknown): unknown => (typeof x === 'number' ? Math.min(hi, Math.max(lo, x)) : x);
  return Array.isArray(v) ? v.map(clamp) : clamp(v);
}

function rangeCheck(p: PropNode, x: number, method: string, param: number): void {
  // a time remap has no range of its own: AE holds it to the source's length, both ends included (handoff/lc-remap-01 and -02)
  const r = p.mn === 'ADBE Time Remapping' ? p.owner._remapRange?.() : p.row?.range;
  if (!r) return;
  const [lo, hi] = r;
  if ((lo !== null && x < lo) || (hi !== null && x > hi)) {
    throw paramError(method, param, `Value ${x} out of range ${lo ?? '-inf'} to ${hi ?? 'inf'}.`, 'value-range');
  }
}

/** Validates and normalizes a value for a property (pads Position to 3 elements, measured p04). */
export function coerce(host: FakeAe, p: PropNode, v: unknown, method: string, param: number): unknown {
  switch (p.pvt) {
    case 'OneD':
    case 'LAYER_INDEX':
    case 'MASK_INDEX': {
      const x = typeof v === 'boolean' ? Number(v) : v;
      if (typeof x !== 'number' || !Number.isFinite(x)) throw paramError(method, param, `Value ${String(v)} is not a finite number.`);
      rangeCheck(p, x, method, param);
      return p.pvt === 'OneD' ? Math.fround(x) : x; // float32 (measured p17 b_values: 1/3 reads 0.3333333432674408)
    }
    case 'TwoD':
    case 'TwoD_SPATIAL':
    case 'ThreeD':
    case 'ThreeD_SPATIAL':
    case 'COLOR': {
      if (!Array.isArray(v) || v.some((x) => typeof x !== 'number' || !Number.isFinite(x))) {
        throw paramError(method, param, 'Value is not an array of finite numbers.');
      }
      const a = [...(v as number[])];
      const d = p.dims;
      if (p.pvt === 'COLOR' && a.length === 3) a.push(1);
      if ((p.pvt === 'ThreeD' || p.pvt === 'ThreeD_SPATIAL') && a.length === 2) {
        if (p.mn === 'ADBE Position') host._trap('position-third-element', p.path(), 'a 2-element Position was padded to 3 (ThreeD_SPATIAL on a 2D layer)');
        a.push(p.mn === 'ADBE Scale' ? 100 : 0);
      }
      if ((p.pvt === 'TwoD' || p.pvt === 'TwoD_SPATIAL') && a.length === 3) a.pop();
      if (a.length !== d) throw paramError(method, param, 'Array is not of the correct length.');
      for (const x of a) rangeCheck(p, x, method, param);
      return a.map((x) => Math.fround(x)); // float32 as well (measured p17 b_values, p18 color_value)
    }
    case 'SHAPE': {
      if (!(v instanceof ShapeApi)) throw paramError(method, param, 'Value is not a Shape.');
      const s = v._clone();
      const n = s._vertices.length;
      // a Shape with only vertices set takes zero tangents (the probe p04 set vertices and closed only)
      if (s._inTangents.length === 0) s._inTangents = s._vertices.map(() => [0, 0]);
      if (s._outTangents.length === 0) s._outTangents = s._vertices.map(() => [0, 0]);
      if (s._inTangents.length !== n || s._outTangents.length !== n) {
        throw paramError(method, param, 'The Shape vertices, inTangents and outTangents arrays must have the same length.', 'shape-tangent-lengths');
      }
      if (n === 1) {
        host._violation('ONE_VERTEX_SHAPE', `a one-vertex Shape was written to ${p.mn}; AE's response is not measured and the lint forbids it (IR_PATH_TOO_SHORT)`, p.path());
        host._trap('one-vertex-shape', p.path(), 'one-vertex Shape');
      }
      return s;
    }
    case 'TEXT_DOCUMENT':
      return v;
    case 'NO_VALUE':
      throw noValue(p);
    default:
      throw paramError(method, param, `Can not set a value on a ${p.pvt} property.`);
  }
}

/** Keyed SHAPE tracks with unequal vertex counts: AE morphs them its own way; the fake fails the run. */
function checkShapeKeys(host: FakeAe, p: PropNode): void {
  if (p.pvt !== 'SHAPE' || p.keys.length < 2) return;
  const counts = new Set(p.keys.map((k) => (k.v as ShapeApi)._vertices.length));
  if (counts.size > 1) {
    host._violation('UNEQUAL_SHAPE_KEYS', `keys of ${p.mn} carry ${[...counts].join(', ')} vertices; equalize through the morph helper (7.4, IR_PATH_VERTEX_COUNT)`, p.path());
    host._trap('unequal-shapes', p.path(), [...counts].join('/'));
  }
}

export function textValueIn(v: unknown, base: TextState): { state: TextState; resetRuns: boolean } {
  if (v instanceof TextDocumentApi) {
    const s = cloneTextState(v._s);
    return { state: s, resetRuns: false };
  }
  if (typeof v === 'string' || typeof v === 'number') {
    const s = cloneTextState(base);
    const had = s.runs.length > 0;
    s.text = normalizeBreaks(String(v));
    s.runs = [];
    return { state: s, resetRuns: had };
  }
  throw paramError('setValue', 1, 'Value is not a TextDocument or a string.');
}

