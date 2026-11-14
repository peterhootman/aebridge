// Layers: Layer, AVLayer, ShapeLayer, TextLayer, CameraLayer, LightLayer, and the track matte, parenting,
// stacking and selection behavior the runtime depends on.
//
// Measured (p10): setTrackMatte(matte, type) shares one matte across any number of consumers anywhere in the
// stack and switches the matte's video off (enabled false) by itself; setTrackMatte(self) throws "Invalid
// parameters passed to setTrackMatte()"; removeTrackMatte() clears hasTrackMatte but keeps trackMatteType; the
// legacy trackMatteType setter takes the layer directly above as the matte. Measured (p04): ADBE Position is
// ThreeD_SPATIAL with three elements on a 2D layer. Documented (section 6.5 step 1): timeRemapEnabled = true
// creates two keys at the layer's in and out points. Likely (not measured): a layer added by script becomes the
// only selected layer of its comp.
import { ApiObject } from '../api.ts';
import type { FakeAe } from '../host.ts';
import { aeError, LQ, paramError, RQ } from '../types.ts';
import { BlendingMode, enumName, FrameBlendingType, LayerQuality, LayerSamplingQuality, PropertyType, TrackMatteType } from './enums.ts';
import type { CompItemApi, FootageItemApi, ItemApi } from './items.ts';
import { newKey, valueAtTime } from './keys.ts';
import {
  buildGroup, buildProp, cloneTree, GroupNode, handleFor, lookupAttr, lookupChild, placeholderGroup, PropNode,
  type Owner, type PropertyBaseApi,
} from './props.ts';
import { fileKindOf } from './media.ts';
import { layoutText, type TextState } from './text.ts';
import { MATCHNAMES } from '../../../src/ae/matchnames.ts';

const ROW = (mn: string) => {
  const r = MATCHNAMES.rows.find((x) => x.mn === mn);
  if (!r) throw new Error(`fake AE: matchnames.json has no ${mn}`);
  return r;
};

// Measured top level of a shape layer (p06 shapeLayer_topLevel); the last five are not in matchnames.json and
// exist here as empty groups so propertyIndex values match AE.
const TAIL: [string, string][] = [
  ['ADBE Extrsn Options Group', 'Geometry Options'],
  ['ADBE Material Options Group', 'Material Options'],
  ['ADBE Audio Group', 'Audio'],
  ['ADBE Layer Sets', 'Sets'],
  ['ADBE Layer Credential ID', ''],
];
// A footage layer has 15 top-level properties (measured p11, an SVG footage layer: numProperties 15); the four
// beyond a shape layer's set (Time Remapping aside) were not read by name, so these matchNames are likely, not
// measured. Other AV layer kinds keep the shape layer's tail, which the Phase 0 goldens pin.
const FOOTAGE_EXTRA: Record<string, [string, string]> = {
  'ADBE Time Remapping': ['ADBE MTrackers', 'Motion Trackers'],
  'ADBE Effect Parade': ['ADBE Layer Overrides', 'Essential Properties'],
  'ADBE Layer Styles': ['ADBE Plane Options Group', 'Geometry Options'],
  'ADBE Audio Group': ['ADBE Data Group', 'Data'],
};

export type LayerKind = 'shape' | 'text' | 'solid' | 'null' | 'footage' | 'precomp' | 'camera' | 'light';

export abstract class LayerApi extends ApiObject implements Owner {
  readonly _comp: CompItemApi;
  readonly _id: number;
  _kind: LayerKind;
  _name: string;
  _nameSet = false;
  _comment = '';
  _label = 1;
  _enabled = true;
  _solo = false;
  _shy = false;
  _locked = false;
  _selected = false;
  _startTime = 0;
  _inPoint = 0;
  _outPoint: number;
  _stretch = 100;
  _parent: LayerApi | null = null;
  _removed = false;
  _autoOrient = 4212;
  readonly _root: GroupNode;
  constructor(host: FakeAe, comp: CompItemApi, kind: LayerKind, name: string, duration: number) {
    super(host);
    this._comp = comp;
    this._kind = kind;
    this._id = host._nextLayerId();
    this._name = name;
    this._outPoint = duration;
    this._root = new GroupNode(this, 'ADBE Layer Root', null, '', null, false);
    this._root.role = 'root';
  }
  _ownerPath(): string {
    return `layer#${this._id}`;
  }
  _path(): string {
    return this._ownerPath();
  }
  override _valid(): boolean {
    return !this._removed && this._comp._valid();
  }
  _ownerValid(): boolean {
    return this._valid();
  }
  _compSize(): [number, number] {
    return [this._comp._width, this._comp._height];
  }
  _defaultsSize(): [number, number] {
    return this._compSize();
  }
  _time(): number {
    return this._comp._time;
  }
  _compDuration(): number {
    return this._comp._duration;
  }
  _compFps(): number {
    return this._comp._fps;
  }
  _expressionScope(): { index: number; name: string; comp: string; hasLayer(name: string): boolean } {
    const comp = this._comp;
    return { index: this.index, name: this._name, comp: comp._name, hasLayer: (n) => comp._layers.some((l) => !l._removed && l._name === n) };
  }
  _stretchOf(): number {
    return this._stretch;
  }
  _negativeStretchSize(at: string): void {
    this._host._trap('negative-stretch-size', at, `stretch ${this._stretch}: a spatial or COLOR speed is held and played as a size`);
  }
  _negativeStretch(at: string): void {
    this._host._trap('negative-stretch-keys', at, `stretch ${this._stretch}: keys in layer time, sides swapped, speed signed`);
  }
  _ownerKind(): 'shape' | 'text' | 'av' | 'comp' | 'camera' | 'light' {
    if (this._kind === 'shape' || this._kind === 'text' || this._kind === 'camera' || this._kind === 'light') return this._kind;
    return 'av';
  }
  /** Builds the top-level groups; subclasses call it once their own fields are set. */
  _buildTop(): void {
    const r = this._root;
    const extra = (after: string): void => {
      const x = this._kind === 'footage' ? FOOTAGE_EXTRA[after] : undefined;
      if (x) r.children.push(placeholderGroup(this, x[0], x[1], r));
    };
    const add = (mn: string): void => {
      const row = ROW(mn);
      r.children.push(row.kind === 'group' ? buildGroup(this, mn, r) : buildProp(this, row, r));
      extra(mn);
    };
    add('ADBE Marker');
    if (this._kind === 'shape') add('ADBE Root Vectors Group');
    if (this._kind === 'text') add('ADBE Text Properties');
    if (this._kind === 'precomp' || this._kind === 'footage') add('ADBE Time Remapping');
    if (this._kind !== 'camera' && this._kind !== 'light') {
      add('ADBE Mask Parade');
      add('ADBE Effect Parade');
    }
    add('ADBE Transform Group');
    if (this._kind !== 'camera' && this._kind !== 'light') {
      add('ADBE Layer Styles');
      for (const [mn, name] of TAIL) {
        r.children.push(placeholderGroup(this, mn, name, r));
        extra(mn);
      }
    }
  }
  _className(): string {
    return 'Layer';
  }
  override _attr(name: string): unknown {
    const alias: Record<string, string> = {
      mask: 'ADBE Mask Parade', effect: 'ADBE Effect Parade', content: 'ADBE Root Vectors Group', layerStyle: 'ADBE Layer Styles',
      marker: 'ADBE Marker', timeRemap: 'ADBE Time Remapping', transform: 'ADBE Transform Group', text: 'ADBE Text Properties',
    };
    const mn = alias[name];
    const c = mn ? this._root.find(mn) : lookupAttr(this._root, name);
    return c ? handleFor(this._host, c) : undefined;
  }
  _transform(): GroupNode {
    return this._root.group('ADBE Transform Group') as GroupNode;
  }
  _prop(...path: string[]): PropNode {
    let g: GroupNode = this._root;
    for (let i = 0; i < path.length - 1; i++) g = g.group(path[i] as string) as GroupNode;
    return g.prop(path[path.length - 1] as string) as PropNode;
  }
  _sourceSize(): [number, number] {
    return this._compSize();
  }
  // ---- identity
  get id(): number {
    return this._id;
  }
  get index(): number {
    return this._comp._layers.indexOf(this) + 1;
  }
  get name(): string {
    return this._name;
  }
  set name(v: unknown) {
    this._refuseLocked('name');
    this._name = String(v);
    this._nameSet = true;
    const source = (this as unknown as { _source?: { _name: string } | null })._source;
    if (this._name === '' && source) {
      // a name cleared comes from the source again, and reads as one never set (p52 name_cleared)
      this._name = source._name;
      this._nameSet = false;
    }
  }
  get isNameSet(): boolean {
    return this._nameSet;
  }
  /** AE numbers a name that is the layer's own (p52 dup_names). A name that comes from the source, on a precomp, solid, footage or null layer never named, it leaves as it is. */
  _copyName(): string {
    if (!this._nameSet && this._kind !== 'shape' && this._kind !== 'text' && this._kind !== 'camera' && this._kind !== 'light') {
      this._host._trap('copy-name-unnumbered', `layer#${this._id}`, `${this._name}: a name from the source is not numbered`);
      return this._name;
    }
    const taken = new Set(this._comp._layers.map((l) => l.name));
    const stem = this.name.replace(/ \d+$/, '');
    for (let n = 2; ; n++) if (!taken.has(`${stem} ${n}`)) return `${stem} ${n}`;
  }
  get matchName(): string {
    return 'ADBE AV Layer';
  }
  get comment(): string {
    return this._comment;
  }
  set comment(v: unknown) {
    if (this._locked) throw aeError(`Can not set attribute ${LQ}comment${RQ} on Layer ${LQ}${this.name}${RQ} because the Layer is locked.`, 'locked-comment');
    this._comment = String(v);
  }
  get label(): number {
    return this._label;
  }
  set label(v: unknown) {
    const n = Number(v);
    if (!Number.isInteger(n) || n < 0 || n > 16) throw paramError('label', 1, `Value ${String(v)} out of range 0 to 16.`);
    this._label = n;
  }
  get containingComp(): CompItemApi {
    return this._comp;
  }
  // ---- switches
  get enabled(): boolean {
    return this._enabled;
  }
  set enabled(v: unknown) {
    this._enabled = Boolean(v);
  }
  get solo(): boolean {
    return this._solo;
  }
  set solo(v: unknown) {
    this._solo = Boolean(v);
  }
  get shy(): boolean {
    return this._shy;
  }
  set shy(v: unknown) {
    this._shy = Boolean(v);
  }
  get locked(): boolean {
    return this._locked;
  }
  set locked(v: unknown) {
    this._locked = Boolean(v);
  }
  get selected(): boolean {
    return this._selected;
  }
  set selected(v: unknown) {
    this._selected = Boolean(v);
  }
  get hasVideo(): boolean {
    return this._kind !== 'camera' && this._kind !== 'light';
  }
  get hasAudio(): boolean {
    return false;
  }
  get active(): boolean {
    const t = this._comp._time;
    return this._enabled && t >= this._inPoint && t < this._outPoint;
  }
  get nullLayer(): boolean {
    return this._kind === 'null';
  }
  get autoOrient(): number {
    return this._autoOrient;
  }
  set autoOrient(v: unknown) {
    this._autoOrient = Number(v);
  }
  activeAtTime(t: unknown): boolean {
    const x = Number(t);
    return this._enabled && x >= this._inPoint && x < this._outPoint;
  }
  // ---- timing (seconds)
  get time(): number {
    return this._comp._time - this._startTime;
  }
  get startTime(): number {
    return this._startTime;
  }
  set startTime(v: unknown) {
    this._refuseLocked('startTime');
    const s = Number(v);
    const d = s - this._startTime;
    this._startTime = s;
    this._inPoint += d;
    this._outPoint += d;
    // keys and layer markers live in layer time, so they move with the layer (documented; keyTime reads composition time)
    if (d !== 0) this._mapKeyTimes((t) => t + d);
  }
  /** Every key of the layer's properties, markers included, through f (composition seconds in, composition seconds out). */
  _mapKeyTimes(f: (t: number) => number): void {
    for (const n of this._root.descendants()) {
      if (n.isGroup()) continue;
      for (const k of (n as PropNode).keys) k.t = f(k.t);
    }
  }
  get inPoint(): number {
    return this._inPoint;
  }
  set inPoint(v: unknown) {
    this._refuseLocked('inPoint');
    this._inPoint = Number(v);
  }
  get outPoint(): number {
    return this._outPoint;
  }
  set outPoint(v: unknown) {
    this._refuseLocked('outPoint');
    this._outPoint = Number(v);
  }
  get stretch(): number {
    return this._stretch;
  }
  set stretch(v: unknown) {
    this._refuseLocked('stretch');
    const s = Number(v);
    const old = this._stretch;
    this._stretch = s;
    // composition time = startTime + layer time x stretch / 100: keys, and the in and out points, scale about startTime
    // (measured p17 i_stretch: stretch 50 on a 2 s layer, then startTime 0.5, reads 0.5 to 1.5)
    if (s !== old && old !== 0 && Number.isFinite(s)) {
      // going negative moves the keys and the in point early by 0.01 frame x |S| / 100 (measured p43 neg*_before_*: 3.3e-4 s at -100 and 30 fps);
      // key order stays layer time, so keyTime descends with the index from there
      const early = s < 0 && old > 0 ? (0.01 * Math.abs(s)) / 100 / this._compFps() : 0;
      if (early !== 0) this._host._trap('negative-stretch-shift', `layer#${this._id}`, `${early} s early at stretch ${s}`);
      const scale = (t: number): number => this._startTime + ((t - this._startTime) * s) / old - early;
      this._mapKeyTimes(scale);
      this._inPoint = scale(this._inPoint);
      this._outPoint = scale(this._outPoint);
    }
  }
  // ---- parenting
  get parent(): LayerApi | null {
    return this._parent && !this._parent._removed ? this._parent : null;
  }
  /**
   * Documented (scripting guide, Layer.parent): setting `parent` re-expresses the child's transform so it does
   * not move (a parent rotated 30 degrees gives the child -30); setParentWithJump keeps the values and lets the
   * layer jump. The bridge writes positions already in parent space, so it must use setParentWithJump (6.2).
   */
  set parent(v: unknown) {
    this._refuseLocked('parent');
    this._setParent(v, false);
  }
  setParentWithJump(v: unknown): void {
    this._refuseLocked('parent');
    this._setParent(v, true);
  }
  /**
   * p46 locked: a locked layer refuses its name, startTime, stretch, inPoint and parent (setParentWithJump included, which names the attribute
   * `parent`) and a move of itself, and takes every other write (locked-refuses, locked-accepts). outPoint and moveToEnd were not read, and the
   * fake refuses them too, which is the pessimistic side.
   */
  _refuseLocked(member: string, call = false): void {
    if (!this._locked) return;
    throw aeError(`Can not ${call ? 'call method' : 'set attribute'} ${LQ}${member}${RQ} on Layer ${LQ}${this.name}${RQ} because the Layer is locked.`, 'locked-refuses');
  }
  _setParent(v: unknown, jump: boolean): void {
    let next: LayerApi | null = null;
    if (v !== null && v !== undefined) {
      if (!(v instanceof LayerApi)) throw paramError('parent', 1, 'Value is not a Layer.');
      if (v._comp !== this._comp) throw aeError('Can not parent a layer to a layer in another composition.');
      for (let p: LayerApi | null = v; p; p = p._parent) if (p === this) throw aeError('Can not parent a layer to itself or to one of its children.');
      next = v;
    }
    if (!jump && next !== this._parent) {
      const changed = compensate(this, this._parent, next);
      if (changed) this._host._trap('parent-setter-compensates', this._path(), 'layer.parent = x rewrote the transform values; setParentWithJump keeps them');
    }
    this._parent = next;
  }
  /** Static 2D world matrix of the layer's own transform chain at the comp's current time. */
  _world(): Mat {
    let m: Mat = [1, 0, 0, 1, 0, 0];
    const chain: LayerApi[] = [];
    for (let l: LayerApi | null = this; l; l = l._parent) chain.unshift(l);
    for (const l of chain) m = mul(m, l._local());
    return m;
  }
  _local(): Mat {
    const t = this._transform();
    const at = (mn: string): number[] => {
      const p = t.prop(mn) as PropNode;
      const v = p.keys.length ? valueAtTime(p.kind, p.keys, this._comp._time, p.arity) : p.value;
      return Array.isArray(v) ? (v as number[]) : [Number(v)];
    };
    const pos = (t.prop('ADBE Position') as PropNode).separated
      ? [Number((t.prop('ADBE Position_0') as PropNode).value), Number((t.prop('ADBE Position_1') as PropNode).value)]
      : at('ADBE Position');
    const anc = at('ADBE Anchor Point');
    const sc = at('ADBE Scale');
    const rot = ((at('ADBE Rotate Z')[0] ?? 0) * Math.PI) / 180;
    const sx = (sc[0] ?? 100) / 100;
    const sy = (sc[1] ?? 100) / 100;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    // T(pos) R(rot) S(scale) T(-anchor)
    const m: Mat = [c * sx, s * sx, -s * sy, c * sy, pos[0] ?? 0, pos[1] ?? 0];
    return mul(m, [1, 0, 0, 1, -(anc[0] ?? 0), -(anc[1] ?? 0)]);
  }
  // ---- property-group face of the layer
  get numProperties(): number {
    return this._root.children.length;
  }
  get propertyType(): number {
    return PropertyType['NAMED_GROUP'] as number;
  }
  get propertyDepth(): number {
    return 0;
  }
  get propertyIndex(): number {
    return this.index;
  }
  get parentProperty(): null {
    return null;
  }
  get isModified(): boolean {
    return true;
  }
  get selectedProperties(): PropertyBaseApi[] {
    return this._root.descendants().filter((n) => n.selected).map((n) => handleFor(this._host, n));
  }
  property(key: unknown): PropertyBaseApi | null {
    const c = lookupChild(this._root, key);
    return c ? handleFor(this._host, c) : null;
  }
  propertyGroup(): null {
    return null;
  }
  canAddProperty(): boolean {
    return false;
  }
  addProperty(name: unknown): never {
    throw paramError('addProperty', 1, `${String(name)} can not be added to a layer.`);
  }
  // ---- stacking
  remove(): void {
    const list = this._comp._layers;
    list.splice(list.indexOf(this), 1);
    this._removed = true;
    this._host._trap('ids-never-reused', `layer#${this._id}`, 'the id of a deleted layer never comes back, but for an undo');
    for (const l of list) {
      if (l._parent === this) l._parent = null;
      if (l instanceof AVLayerApi && l._matte?.layer === this) l._matte = null;
    }
  }
  _move(to: number): void {
    const list = this._comp._layers;
    list.splice(list.indexOf(this), 1);
    list.splice(Math.max(0, Math.min(list.length, to)), 0, this);
  }
  moveToBeginning(): void {
    this._refuseLocked('moveToBeginning', true);
    this._move(0);
  }
  moveToEnd(): void {
    this._refuseLocked('moveToEnd', true);
    this._move(this._comp._layers.length);
  }
  moveAfter(other: unknown): void {
    this._refuseLocked('moveAfter', true);
    if (!(other instanceof LayerApi) || other._comp !== this._comp || other === this) throw paramError('moveAfter', 1, 'Value is not another layer of this composition.');
    this._move(this._comp._layers.indexOf(other) + (this._comp._layers.indexOf(this) < this._comp._layers.indexOf(other) ? 0 : 1));
  }
  moveBefore(other: unknown): void {
    this._refuseLocked('moveBefore', true);
    if (!(other instanceof LayerApi) || other._comp !== this._comp || other === this) throw paramError('moveBefore', 1, 'Value is not another layer of this composition.');
    this._move(this._comp._layers.indexOf(other) - (this._comp._layers.indexOf(this) < this._comp._layers.indexOf(other) ? 1 : 0));
  }
  /** A new layer directly above, `<name> 2`, a new id, the same comment, marker, keys and timing; the original keeps its id (measured p41 dup_after). */
  duplicate(): LayerApi {
    const name = this._copyName();
    const copy = this._host._cloneLayer(this, this._comp);
    copy._name = name;
    copy._nameSet = this._nameSet || name !== this._name;
    copy._parent = this._parent;
    if (copy instanceof AVLayerApi && this instanceof AVLayerApi && this._matte) copy._matte = { ...this._matte };
    const list = this._comp._layers;
    list.splice(list.indexOf(this), 0, copy);
    this._host._trap('layer-duplicate-identity', `layer#${copy._id}`, `layer#${this._id} copied with its comment and marker`);
    return copy;
  }
  /** Layer 1 of the target, a new id, the same comment, marker, keys and timing (measured p41 copy_into_after). */
  copyToComp(comp: unknown): void {
    if (!this._host._isComp(comp)) throw paramError('copyToComp', 1, 'Value is not a CompItem.');
    const copy = this._host._cloneLayer(this, comp as CompItemApi);
    (comp as CompItemApi)._layers.unshift(copy);
    this._host._trap('copy-to-comp-identity', `layer#${copy._id}`, `layer#${this._id} copied with its comment and marker`);
    dropParentAcross(this, copy);
    if (copy instanceof AVLayerApi && this instanceof AVLayerApi && this._matte) copy._matte = { layer: null, active: false };
  }
  applyPreset(file: unknown): void {
    this._host._applyPreset(this, file);
  }
  sourceRectAtTime(_t?: unknown, _extents?: unknown): { top: number; left: number; width: number; height: number } {
    const [w, h] = this._sourceSize();
    return { top: 0, left: 0, width: w, height: h };
  }
}

export class AVLayerApi extends LayerApi {
  _blend = 'NORMAL';
  _adjustment = false;
  _guide = false;
  _motionBlur = false;
  _threeD = false;
  _threeDPerChar = false;
  _frameBlendingType = 'NO_FRAME_BLEND';
  _audioEnabled = true;
  _collapse = false;
  _preserveTransparency = false;
  _quality = 'BEST';
  _sampling = 'BILINEAR';
  _effectsActive = true;
  _timeRemapEnabled = false;
  _matte: { layer: LayerApi | null; active: boolean } | null = null;
  _matteType = 'NO_TRACK_MATTE';
  _source: ItemApi | null;
  _size: [number, number];
  constructor(host: FakeAe, comp: CompItemApi, kind: LayerKind, name: string, duration: number, source: ItemApi | null, size: [number, number]) {
    super(host, comp, kind, name, duration);
    this._source = source;
    this._size = size;
  }
  override _className(): string {
    return 'AVLayer';
  }
  override _hasMember(name: string): boolean {
    const v = this._host._version;
    if (name === 'setTrackMatte' || name === 'removeTrackMatte' || name === 'trackMatteLayer') return v >= 23.0;
    return true;
  }
  override _defaultsSize(): [number, number] {
    return this._kind === 'shape' || this._kind === 'text' ? this._compSize() : this._size;
  }
  override _sourceSize(): [number, number] {
    return this._size;
  }
  override get matchName(): string {
    return 'ADBE AV Layer';
  }
  get width(): number {
    return this._size[0];
  }
  get height(): number {
    return this._size[1];
  }
  get source(): ItemApi | null {
    return this._source;
  }
  get isNameFromSource(): boolean {
    return this._source !== null && !this._nameSet;
  }
  replaceSource(item: unknown, _fix?: unknown): void {
    if (!this._host._isItem(item)) throw paramError('replaceSource', 1, 'Value is not an AVItem.');
    this._source = item as ItemApi;
  }
  get blendingMode(): number {
    return BlendingMode[this._blend] as number;
  }
  set blendingMode(v: unknown) {
    const n = enumName(BlendingMode, v);
    if (n === null) throw paramError('blendingMode', 1, `Value ${String(v)} is not a BlendingMode.`);
    this._blend = n;
  }
  get adjustmentLayer(): boolean {
    return this._adjustment;
  }
  set adjustmentLayer(v: unknown) {
    this._adjustment = Boolean(v);
  }
  get guideLayer(): boolean {
    return this._guide;
  }
  set guideLayer(v: unknown) {
    this._guide = Boolean(v);
  }
  get motionBlur(): boolean {
    return this._motionBlur;
  }
  set motionBlur(v: unknown) {
    this._motionBlur = Boolean(v);
  }
  get threeDLayer(): boolean {
    return this._threeD;
  }
  set threeDLayer(v: unknown) {
    this._threeD = Boolean(v);
  }
  get frameBlendingType(): number {
    return FrameBlendingType[this._frameBlendingType] as number;
  }
  set frameBlendingType(v: unknown) {
    this._frameBlendingType = enumName(FrameBlendingType, v) ?? this._frameBlendingType;
  }
  get threeDPerChar(): boolean {
    return this._threeDPerChar;
  }
  /** Shape and text layers read true whatever a build wrote: 391 of 391 layers across 11 live bundles (P3-5). */
  get collapseTransformation(): boolean {
    if (this._kind !== 'shape' && this._kind !== 'text') return this._collapse;
    this._host._trapOnce('collapse-reads-true', `layer#${this._id}`, 'a shape or text layer');
    return true;
  }
  set collapseTransformation(v: unknown) {
    if (!this.canSetCollapseTransformation) {
      throw aeError(`Can not set ${LQ}collapseTransformation${RQ} on this layer: it is not a composition or vector layer.`, 'collapse-not-settable');
    }
    this._collapse = Boolean(v);
  }
  /**
   * Precomp layers collapse, shape and text layers and vector footage rasterize continuously: true (an SVG footage
   * layer read true, measured p11). Raster footage, solids, adjustment layers and nulls: false (likely, not measured).
   */
  get canSetCollapseTransformation(): boolean {
    if (this._kind === 'precomp' || this._kind === 'shape' || this._kind === 'text') return true;
    if (this._kind !== 'footage') return false;
    const src = (this._source as { _source?: { _vpath?: unknown } } | null)?._source;
    return typeof src?._vpath === 'string' && fileKindOf(src._vpath) === 'vector';
  }
  get preserveTransparency(): boolean {
    return this._preserveTransparency;
  }
  set preserveTransparency(v: unknown) {
    this._preserveTransparency = Boolean(v);
  }
  get quality(): number {
    return LayerQuality[this._quality] as number;
  }
  set quality(v: unknown) {
    this._quality = enumName(LayerQuality, v) ?? this._quality;
  }
  get samplingQuality(): number {
    return LayerSamplingQuality[this._sampling] as number;
  }
  set samplingQuality(v: unknown) {
    this._sampling = enumName(LayerSamplingQuality, v) ?? this._sampling;
  }
  get effectsActive(): boolean {
    return this._effectsActive;
  }
  set effectsActive(v: unknown) {
    this._effectsActive = Boolean(v);
  }
  get audioEnabled(): boolean {
    return this._audioEnabled;
  }
  set audioEnabled(v: unknown) {
    this._audioEnabled = Boolean(v);
  }
  get canSetTimeRemapEnabled(): boolean {
    return this._kind === 'precomp' || (this._kind === 'footage' && !((this._source as FootageItemApi | null)?._isStill ?? true));
  }
  _remapCleared(): void {
    this._timeRemapEnabled = false;
  }
  _remapRange(): [number, number] {
    return [0, (this._source as { duration?: number } | null)?.duration ?? this._outPoint - this._startTime];
  }
  _timeRemapOn(): boolean {
    return this._timeRemapEnabled;
  }
  get timeRemapEnabled(): boolean {
    return this._timeRemapEnabled;
  }
  set timeRemapEnabled(v: unknown) {
    const on = Boolean(v);
    if (on === this._timeRemapEnabled) return;
    if (!this.canSetTimeRemapEnabled) throw aeError('Can not enable time remapping on this layer.');
    this._timeRemapEnabled = on;
    const tr = this._root.prop('ADBE Time Remapping') as PropNode;
    if (on) {
      // two default keys, at the layer's start and at the start plus the source's duration, in and out points aside (measured
      // p16 e, p17 c_remap: a 3 s source at startTime 0.5 trimmed to 1..2 s reads 0 at 0.5 s and 3 at 3.5 s)
      const dur = (this._source as { _duration?: number; duration?: number } | null)?.duration ?? this._outPoint - this._startTime;
      tr.keys = [newKey(this._startTime, 0, 0, false), newKey(this._startTime + dur, dur, 0, false)];
      this._host._trap('time-remap-two-keys', tr.path(), `keys at ${this._startTime} and ${this._startTime + dur} s`);
    } else tr.keys = [];
  }
  // ---- track mattes (23.0+ API, measured p10)
  get trackMatteType(): number {
    return TrackMatteType[this._matteType] as number;
  }
  set trackMatteType(v: unknown) {
    const n = enumName(TrackMatteType, v);
    if (n === null) throw paramError('trackMatteType', 1, `Value ${String(v)} is not a TrackMatteType.`);
    // the legacy setter takes the layer directly above (measured p10 legacy_and_edge)
    const above = this._comp._layers[this._comp._layers.indexOf(this) - 1] ?? null;
    this._matteType = n;
    if (n === 'NO_TRACK_MATTE') this._matte = null;
    else {
      this._matte = { layer: above, active: true };
      if (above) this._disableMatte(above);
    }
  }
  get hasTrackMatte(): boolean {
    return this._matte !== null && this._matte.active && this._matte.layer !== null && !this._matte.layer._removed;
  }
  /** Its matte source went to another comp: trackMatteType stays and hasTrackMatte reads false (measured p41 true_old). */
  _matteLeft(): void {
    this._matte = { layer: null, active: false };
    this._host._trap('precompose-matte-source-moved', `layer#${this._id}`, `trackMatteType stays ${this._matteType}, hasTrackMatte false`);
  }
  get isTrackMatte(): boolean {
    return this._comp._layers.some((l) => l instanceof AVLayerApi && l.hasTrackMatte && l._matte?.layer === this);
  }
  get trackMatteLayer(): LayerApi | null {
    return this.hasTrackMatte ? (this._matte?.layer ?? null) : null;
  }
  setTrackMatte(layer: unknown, type: unknown): void {
    const n = enumName(TrackMatteType, type);
    if (layer === null || layer === undefined) {
      if (n !== 'NO_TRACK_MATTE') throw aeError('Invalid parameters passed to setTrackMatte()', 'track-matte-self');
      this._matte = null;
      this._matteType = 'NO_TRACK_MATTE';
      return;
    }
    if (!(layer instanceof LayerApi) || layer === this || layer._comp !== this._comp || n === null) {
      throw aeError('Invalid parameters passed to setTrackMatte()', 'track-matte-self');
    }
    this._matte = { layer, active: n !== 'NO_TRACK_MATTE' };
    this._matteType = n;
    if (n !== 'NO_TRACK_MATTE') this._disableMatte(layer);
  }
  removeTrackMatte(): void {
    if (this._matte) this._matte.active = false;
  }
  _disableMatte(matte: LayerApi): void {
    if (matte._enabled) this._host._trap('track-matte-disables-matte', matte._path(), 'the matte layer was switched off by setTrackMatte');
    matte._enabled = false;
  }
  openInViewer(): null {
    return null;
  }
}

export class ShapeLayerApi extends AVLayerApi {
  override _className(): string {
    return 'ShapeLayer';
  }
  /** The contents' bounds in layer space (p12: a 120x80 rect centred on the anchor reads -60, -40, 120, 80). */
  override sourceRectAtTime(_t?: unknown, extents?: unknown): { top: number; left: number; width: number; height: number } {
    const b = contentBounds(this._root.group('ADBE Root Vectors Group'), Boolean(extents));
    if (!b) return { top: 0, left: 0, width: 0, height: 0 };
    return { top: b[1], left: b[0], width: b[2] - b[0], height: b[3] - b[1] };
  }
  override get matchName(): string {
    return 'ADBE Vector Layer';
  }
}

export class TextLayerApi extends AVLayerApi {
  override _className(): string {
    return 'TextLayer';
  }
  override get matchName(): string {
    return 'ADBE Text Layer';
  }
  override get name(): string {
    if (this._nameSet) return this._name;
    const doc = this._docState();
    return doc.text.split('\r')[0] ?? '';
  }
  override set name(v: unknown) {
    this._name = String(v);
    this._nameSet = true;
  }
  _docState(): TextState {
    const p = this._prop('ADBE Text Properties', 'ADBE Text Document');
    return (p.keys[0]?.v as TextState | undefined) ?? (p.value as TextState);
  }
  override sourceRectAtTime(_t?: unknown, _extents?: unknown): { top: number; left: number; width: number; height: number } {
    const ink = layoutText(this._host, this._docState()).ink;
    return { top: ink.top, left: ink.left, width: ink.width, height: ink.height };
  }
}

// Measured p49 layers: a camera or a light holds none of the AV members (threeDLayer, quality, effectsActive, hasTrackMatte and the rest read undefined, with no throw, which
// is what a member this class lacks reads), autoOrient is CAMERA_OR_POINT_OF_INTEREST, and label is 4 on a camera and 6 on a light.
export class CameraLayerApi extends LayerApi {
  override _autoOrient = 4214;
  override _label = 4;
  override _className(): string {
    return 'CameraLayer';
  }
  override get matchName(): string {
    return 'ADBE Camera Layer';
  }
  get blendingMode(): undefined {
    this._host._trap('camera-light-members', this._path(), 'blendingMode and the AV members read undefined, with no throw');
    return undefined;
  }
}

export class LightLayerApi extends LayerApi {
  override _autoOrient = 4214;
  override _label = 6;
  override _className(): string {
    return 'LightLayer';
  }
  override get matchName(): string {
    return 'ADBE Light Layer';
  }
  get blendingMode(): undefined {
    this._host._trap('camera-light-members', this._path(), 'blendingMode and the AV members read undefined, with no throw');
    return undefined;
  }
}

/**
 * A layer leaving its parent's comp: the parent goes and every Position value and key shifts by one constant, the parent's Position at time 0 or
 * at its first key, not at the playhead, speeds and influences unchanged (measured p41 true_new, time_new, with parents that only translate).
 */
export function dropParentAcross(src: LayerApi, moved: LayerApi, parentNow?: LayerApi): void {
  const parent = parentNow ?? src._parent;
  moved._parent = null;
  if (!parent || parent._removed) return;
  const from = parent._root.group('ADBE Transform Group')?.prop('ADBE Position');
  const to = moved._root.group('ADBE Transform Group')?.prop('ADBE Position');
  if (!from || !to) return;
  const at = (from.keys[0]?.v ?? from.value) as number[];
  const shift = (v: unknown): number[] => (v as number[]).map((x, i) => x + (at[i] ?? 0));
  to.value = shift(to.value);
  for (const k of to.keys) k.v = shift(k.v);
  src._host._trap('precompose-parent-across', `layer#${moved._id}`, `parent gone, Position shifted by [${at.join(', ')}]`);
}

/** Deep copy of a layer into a comp (duplicate, copyToComp, project reopen). */
export function copyLayerInto(host: FakeAe, src: LayerApi, comp: CompItemApi): LayerApi {
  let copy: LayerApi;
  const dur = src._outPoint;
  if (src instanceof ShapeLayerApi) copy = new ShapeLayerApi(host, comp, src._kind, src._name, dur, src._source, src._size);
  else if (src instanceof TextLayerApi) copy = new TextLayerApi(host, comp, src._kind, src._name, dur, src._source, src._size);
  else if (src instanceof AVLayerApi) copy = new AVLayerApi(host, comp, src._kind, src._name, dur, src._source, src._size);
  else if (src instanceof CameraLayerApi) copy = new CameraLayerApi(host, comp, src._kind, src._name, dur);
  else copy = new LightLayerApi(host, comp, src._kind, src._name, dur);
  const keep = ['_nameSet', '_comment', '_label', '_enabled', '_solo', '_shy', '_locked', '_startTime', '_inPoint', '_outPoint', '_stretch', '_autoOrient'] as const;
  for (const k of keep) (copy as unknown as Record<string, unknown>)[k] = (src as unknown as Record<string, unknown>)[k];
  if (src instanceof AVLayerApi && copy instanceof AVLayerApi) {
    const av = ['_blend', '_adjustment', '_guide', '_motionBlur', '_threeD', '_threeDPerChar', '_frameBlendingType', '_audioEnabled', '_collapse', '_preserveTransparency', '_quality', '_sampling', '_effectsActive', '_timeRemapEnabled', '_matteType'] as const;
    for (const k of av) (copy as unknown as Record<string, unknown>)[k] = (src as unknown as Record<string, unknown>)[k];
  }
  for (const c of src._root.children) copy._root.children.push(cloneTree(c, copy._root, copy));
  return copy;
}

type Box = [number, number, number, number];

function val(n: GroupNode, mn: string): unknown {
  return (n.prop(mn) as PropNode | undefined)?.value;
}

/** Static bounds of shape contents (rect, ellipse, star, path; group transforms by position, anchor, scale). */
export function contentBounds(root: GroupNode | undefined, extents: boolean): Box | null {
  if (!root) return null;
  let box: Box | null = null;
  const grow = (b: Box | null): void => {
    if (!b) return;
    box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b;
  };
  let stroke = 0;
  for (const c of root.children) {
    if (!c.isGroup()) continue;
    if (c.mn === 'ADBE Vector Graphic - Stroke' || c.mn === 'ADBE Vector Graphic - G-Stroke') stroke = Math.max(stroke, Number(val(c, 'ADBE Vector Stroke Width') ?? 0));
  }
  for (const c of root.children) {
    if (!c.isGroup()) continue;
    if (c.mn === 'ADBE Vector Shape - Rect' || c.mn === 'ADBE Vector Shape - Ellipse') {
      const size = (val(c, c.mn === 'ADBE Vector Shape - Rect' ? 'ADBE Vector Rect Size' : 'ADBE Vector Ellipse Size') as number[]) ?? [0, 0];
      const pos = (val(c, c.mn === 'ADBE Vector Shape - Rect' ? 'ADBE Vector Rect Position' : 'ADBE Vector Ellipse Position') as number[]) ?? [0, 0];
      grow([(pos[0] ?? 0) - (size[0] ?? 0) / 2, (pos[1] ?? 0) - (size[1] ?? 0) / 2, (pos[0] ?? 0) + (size[0] ?? 0) / 2, (pos[1] ?? 0) + (size[1] ?? 0) / 2]);
    } else if (c.mn === 'ADBE Vector Shape - Star') {
      const pos = (val(c, 'ADBE Vector Star Position') as number[]) ?? [0, 0];
      const r = Number(val(c, 'ADBE Vector Star Outer Radius') ?? 0);
      grow([(pos[0] ?? 0) - r, (pos[1] ?? 0) - r, (pos[0] ?? 0) + r, (pos[1] ?? 0) + r]);
    } else if (c.mn === 'ADBE Vector Shape - Group') {
      const shape = val(c, 'ADBE Vector Shape') as { _vertices?: number[][] } | undefined;
      const vs = shape?._vertices ?? [];
      if (vs.length > 0) {
        const xs = vs.map((v) => v[0] ?? 0);
        const ys = vs.map((v) => v[1] ?? 0);
        grow([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
      }
    } else if (c.mn === 'ADBE Vector Group') {
      const inner = contentBounds(c.group('ADBE Vectors Group'), extents);
      if (inner) {
        const xf = c.group('ADBE Vector Transform Group');
        const pos = (xf ? (val(xf, 'ADBE Vector Position') as number[]) : null) ?? [0, 0];
        const anc = (xf ? (val(xf, 'ADBE Vector Anchor') as number[]) : null) ?? [0, 0];
        const sc = (xf ? (val(xf, 'ADBE Vector Scale') as number[]) : null) ?? [100, 100];
        const map = (x: number, y: number): [number, number] => [(x - (anc[0] ?? 0)) * ((sc[0] ?? 100) / 100) + (pos[0] ?? 0), (y - (anc[1] ?? 0)) * ((sc[1] ?? 100) / 100) + (pos[1] ?? 0)];
        const a = map(inner[0], inner[1]);
        const b = map(inner[2], inner[3]);
        grow([Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[0], b[0]), Math.max(a[1], b[1])]);
      }
    }
  }
  const out = box as Box | null;
  if (out && extents && stroke > 0) return [out[0] - stroke / 2, out[1] - stroke / 2, out[2] + stroke / 2, out[3] + stroke / 2];
  return out;
}

type Mat = [number, number, number, number, number, number];

/**
 * The outline of a shape layer in Stencil Alpha, as polygons in comp pixels (the layer's world matrix applied): its
 * Shape paths (curves sampled), parametric rectangles (roundness ignored) and ellipses, through each Vector Group's
 * anchor, position, scale and rotation. saveFrameToPng uses it to give the frame AE's alpha: outside the stencil the
 * composite is transparent (decision D2, the rounded root clip). Null for a disabled layer or one in another blend mode.
 */
export function stencilPolygons(layer: LayerApi): [number, number][][] | null {
  if (!(layer instanceof ShapeLayerApi) || !layer._enabled || layer._blend !== 'STENCIL_ALPHA') return null;
  const out: [number, number][][] = [];
  const at = (m: Mat, x: number, y: number): [number, number] => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
  const walk = (g: GroupNode | undefined, m: Mat): void => {
    if (!g) return;
    for (const c of g.children) {
      if (!c.isGroup()) continue;
      if (c.mn === 'ADBE Vector Shape - Group') {
        const sh = val(c, 'ADBE Vector Shape') as { _vertices?: number[][]; _inTangents?: number[][]; _outTangents?: number[][] } | undefined;
        const v = sh?._vertices ?? [];
        const ti = sh?._inTangents ?? [];
        const to = sh?._outTangents ?? [];
        const poly: [number, number][] = [];
        for (let k = 0; k < v.length; k++) {
          const p0 = v[k] as number[];
          const p1 = v[(k + 1) % v.length] as number[];
          const c0 = [(p0[0] ?? 0) + (to[k]?.[0] ?? 0), (p0[1] ?? 0) + (to[k]?.[1] ?? 0)];
          const c1 = [(p1[0] ?? 0) + (ti[(k + 1) % v.length]?.[0] ?? 0), (p1[1] ?? 0) + (ti[(k + 1) % v.length]?.[1] ?? 0)];
          for (let n = 0; n < 16; n++) {
            const t = n / 16;
            const u = 1 - t;
            const x = u * u * u * (p0[0] ?? 0) + 3 * u * u * t * (c0[0] as number) + 3 * u * t * t * (c1[0] as number) + t * t * t * (p1[0] ?? 0);
            const y = u * u * u * (p0[1] ?? 0) + 3 * u * u * t * (c0[1] as number) + 3 * u * t * t * (c1[1] as number) + t * t * t * (p1[1] ?? 0);
            poly.push(at(m, x, y));
          }
        }
        if (poly.length > 2) out.push(poly);
      } else if (c.mn === 'ADBE Vector Shape - Rect' || c.mn === 'ADBE Vector Shape - Ellipse') {
        const rect = c.mn === 'ADBE Vector Shape - Rect';
        const size = (val(c, rect ? 'ADBE Vector Rect Size' : 'ADBE Vector Ellipse Size') as number[]) ?? [0, 0];
        const pos = (val(c, rect ? 'ADBE Vector Rect Position' : 'ADBE Vector Ellipse Position') as number[]) ?? [0, 0];
        const [cx, cy, hw, hh] = [pos[0] ?? 0, pos[1] ?? 0, (size[0] ?? 0) / 2, (size[1] ?? 0) / 2];
        const pts: [number, number][] = rect
          ? [[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]]
          : Array.from({ length: 64 }, (_, n) => [cx + hw * Math.cos((n * Math.PI) / 32), cy + hh * Math.sin((n * Math.PI) / 32)] as [number, number]);
        out.push(pts.map(([x, y]) => at(m, x, y)));
      } else if (c.mn === 'ADBE Vector Group') {
        const xf = c.group('ADBE Vector Transform Group');
        const pos = (xf ? (val(xf, 'ADBE Vector Position') as number[]) : null) ?? [0, 0];
        const anc = (xf ? (val(xf, 'ADBE Vector Anchor') as number[]) : null) ?? [0, 0];
        const sc = (xf ? (val(xf, 'ADBE Vector Scale') as number[]) : null) ?? [100, 100];
        const r = ((xf ? Number(val(xf, 'ADBE Vector Rotation') ?? 0) : 0) * Math.PI) / 180;
        const sx = (sc[0] ?? 100) / 100;
        const sy = (sc[1] ?? 100) / 100;
        const g2: Mat = [Math.cos(r) * sx, Math.sin(r) * sx, -Math.sin(r) * sy, Math.cos(r) * sy, 0, 0];
        g2[4] = (pos[0] ?? 0) - (g2[0] * (anc[0] ?? 0) + g2[2] * (anc[1] ?? 0));
        g2[5] = (pos[1] ?? 0) - (g2[1] * (anc[0] ?? 0) + g2[3] * (anc[1] ?? 0));
        walk(c.group('ADBE Vectors Group'), mul(m, g2));
      }
    }
  };
  walk(layer._root.group('ADBE Root Vectors Group'), layer._world());
  return out;
}

function mul(a: Mat, b: Mat): Mat {
  return [
    a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1],
    a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3],
    a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5],
  ];
}

function inv(m: Mat): Mat {
  const det = m[0] * m[3] - m[1] * m[2];
  if (Math.abs(det) < 1e-12) return [1, 0, 0, 1, 0, 0];
  const a = m[3] / det;
  const b = -m[1] / det;
  const c = -m[2] / det;
  const d = m[0] / det;
  return [a, b, c, d, -(a * m[4] + c * m[5]), -(b * m[4] + d * m[5])];
}

const rotOf = (m: Mat): number => (Math.atan2(m[1], m[0]) * 180) / Math.PI;
const scaleOf = (m: Mat): [number, number] => [Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])];

/** Re-expresses the child's Position, Rotation and Scale (static values and every key) under the new parent. */
function compensate(child: LayerApi, from: LayerApi | null, to: LayerApi | null): boolean {
  const wFrom: Mat = from ? from._world() : [1, 0, 0, 1, 0, 0];
  const wTo: Mat = to ? to._world() : [1, 0, 0, 1, 0, 0];
  const map = mul(inv(wTo), wFrom);
  const identity = Math.abs(map[0] - 1) < 1e-12 && Math.abs(map[1]) < 1e-12 && Math.abs(map[2]) < 1e-12 && Math.abs(map[3] - 1) < 1e-12 && Math.abs(map[4]) < 1e-12 && Math.abs(map[5]) < 1e-12;
  if (identity) return false;
  const dRot = rotOf(wFrom) - rotOf(wTo);
  const sFrom = scaleOf(wFrom);
  const sTo = scaleOf(wTo);
  const t = child._transform();
  const apply = (mn: string, f: (v: unknown) => unknown): void => {
    const p = t.prop(mn) as PropNode | undefined;
    if (!p) return;
    p.value = f(p.value);
    for (const k of p.keys) k.v = f(k.v);
  };
  const pos = t.prop('ADBE Position') as PropNode;
  if (pos.separated) {
    const x = t.prop('ADBE Position_0') as PropNode;
    const y = t.prop('ADBE Position_1') as PropNode;
    const px = Number(x.value);
    const py = Number(y.value);
    x.value = map[0] * px + map[2] * py + map[4];
    y.value = map[1] * px + map[3] * py + map[5];
  } else {
    apply('ADBE Position', (v) => {
      const a = v as number[];
      const px = a[0] ?? 0;
      const py = a[1] ?? 0;
      return [map[0] * px + map[2] * py + map[4], map[1] * px + map[3] * py + map[5], a[2] ?? 0];
    });
  }
  apply('ADBE Rotate Z', (v) => Number(v) + dRot);
  apply('ADBE Scale', (v) => {
    const a = v as number[];
    return [((a[0] ?? 100) * sFrom[0]) / (sTo[0] || 1), ((a[1] ?? 100) * sFrom[1]) / (sTo[1] || 1), a[2] ?? 100];
  });
  return true;
}
