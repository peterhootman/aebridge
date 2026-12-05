// Project, items, folders, comps, footage, the layer collection, the render queue.
//
// Measured: app.project.activeItem stays null after items.addComp and becomes the comp only after
// comp.openInViewer() (p01); AE trims leading and trailing spaces from item names (p01, p02); comp.frameRate
// reads back as a float32 (29.97 reads 29.9700012207031, p04); a new project's workingSpace reads "None" and
// linearizeWorkingSpace false (p12); app.project.save(File) works with the write preference off (p01);
// comp.saveFrameToPng writes asynchronously, File.exists false right after the call and true a few hundred ms
// later (p01), 8 and 16 bpc exact and 32 bpc far too dark (p12). Imports (p11): ImportOptions defaults to FOOTAGE; an
// SVG imports as a 200 x 120 still FileSource footage item whose alphaMode reads 5412 (STRAIGHT), or with
// COMP_CROPPED_LAYERS importFile returns null and adds one Composition named after the file (" 2" when that name is
// taken) holding one ShapeLayer of the same name, the SVG converted to shapes. PNG footage takes its size and alpha
// channel from the file header (media.ts). Likely (not measured): a null layer's source is a 100 x 100 white solid
// filed like every new solid in a root "Solids" folder; a composition can not be added inside itself or inside any
// composition it contains.
import { deflateSync } from 'node:zlib';
import { ApiObject } from '../api.ts';
import type { FakeAe } from '../host.ts';
import { aeError, paramError } from '../types.ts';
import { AlphaMode, enumName, ImportAsType } from './enums.ts';
import { FileApi, resolveScriptPath } from './files.ts';
import { cloneKey } from './keys.ts';
import { AVLayerApi, CameraLayerApi, dropParentAcross, LayerApi, LightLayerApi, ShapeLayerApi, stencilPolygons, TextLayerApi } from './layers.ts';
import { fileKindOf, importTypesFor, pngInfo, rasterInfo, svgShapes, svgSize, type SvgShapes } from './media.ts';
import { addPropertyTo, buildProp, GroupNode, handleFor, PropNode, type Owner, type PropertyBaseApi } from './props.ts';
import { defaultTextState, type TextState } from './text.ts';
import { TextDocumentApi } from './text.ts';
import { ImportOptionsApi, ShapeApi } from './values.ts';
import { MATCHNAMES } from '../../../src/ae/matchnames.ts';

/** AE's key ticks a second at each rate p33 read (src/motion/played.ts keeps the same row), and 1024 a frame at a rate it did not. */
const KEY_SCALE: ReadonlyMap<number, number> = new Map([[24, 24576], [25, 25600], [30, 30720], [60, 30720], [23.976, 23976], [29.97, 23976], [59.94, 23976]]);

export abstract class ItemApi extends ApiObject {
  readonly _project: ProjectApi;
  readonly _id: number;
  _name: string;
  _comment = '';
  _label = 0;
  _parentFolder: FolderItemApi | null = null;
  _selected = false;
  _removed = false;
  constructor(host: FakeAe, project: ProjectApi, name: string) {
    super(host);
    this._project = project;
    this._id = host._nextItemId();
    this._name = trimName(host, name);
  }
  override _valid(): boolean {
    return !this._removed && !this._project._closed;
  }
  _path(): string {
    return `item#${this._id}`;
  }
  get id(): number {
    return this._id;
  }
  get name(): string {
    return this._name;
  }
  set name(v: unknown) {
    this._name = trimName(this._host, String(v));
  }
  get comment(): string {
    return this._comment;
  }
  set comment(v: unknown) {
    this._comment = String(v);
  }
  get label(): number {
    return this._label;
  }
  set label(v: unknown) {
    this._label = Number(v);
  }
  get selected(): boolean {
    return this._selected;
  }
  set selected(v: unknown) {
    this._selected = Boolean(v);
  }
  get parentFolder(): FolderItemApi {
    return this._parentFolder ?? this._project._root;
  }
  set parentFolder(v: unknown) {
    if (!(v instanceof FolderItemApi)) throw paramError('parentFolder', 1, 'Value is not a FolderItem.');
    for (let f: FolderItemApi | null = v; f; f = f._parentFolder) if (f === (this as unknown)) throw aeError('Can not move a folder into itself.');
    this._parentFolder = v === this._project._root ? null : v;
  }
  get typeName(): string {
    return 'Item';
  }
  get dynamicLinkGUID(): string {
    return `00000000-0000-0000-0000-${String(this._id).padStart(12, '0')}`;
  }
  remove(): void {
    this._project._removeItem(this);
  }
}

/** AE trims leading and trailing spaces from item names (measured p01, p02). */
function trimName(host: FakeAe, name: string): string {
  const t = name.replace(/^ +| +$/g, '');
  if (t !== name) host._trap('item-name-trim', 'project', `"${name.slice(0, 40)}" trimmed`);
  return t;
}

export class FolderItemApi extends ItemApi {
  readonly _isRoot: boolean;
  constructor(host: FakeAe, project: ProjectApi, name: string, isRoot = false) {
    super(host, project, name);
    this._isRoot = isRoot;
  }
  _className(): string {
    return 'FolderItem';
  }
  override get typeName(): string {
    return 'Folder';
  }
  _children(): ItemApi[] {
    return this._project._items.filter((i) => (i._parentFolder ?? this._project._root) === this && i !== this);
  }
  get numItems(): number {
    return this._children().length;
  }
  item(i: unknown): ItemApi {
    const list = this._children();
    const n = Number(i);
    const it = list[n - 1];
    if (!it) throw paramError('item', 1, `Value ${String(i)} out of range 1 to ${list.length}.`);
    return it;
  }
  get items(): ItemCollectionApi {
    return new ItemCollectionApi(this._host, this._project, this);
  }
}

export class ItemCollectionApi extends ApiObject {
  readonly _project: ProjectApi;
  readonly _folder: FolderItemApi | null;
  constructor(host: FakeAe, project: ProjectApi, folder: FolderItemApi | null) {
    super(host);
    this._project = project;
    this._folder = folder;
  }
  _path(): string {
    return this._folder && !this._folder._isRoot ? `item#${this._folder._id}/items` : 'project/items';
  }
  _className(): string {
    return 'ItemCollection';
  }
  override _valid(): boolean {
    return !this._project._closed;
  }
  _list(): ItemApi[] {
    return this._folder && !this._folder._isRoot ? this._folder._children() : this._project._items;
  }
  override _attr(name: string): unknown {
    if (/^\d+$/.test(name)) return this._list()[Number(name) - 1];
    return undefined;
  }
  get length(): number {
    return this._list().length;
  }
  addComp(name: unknown, width: unknown, height: unknown, pixelAspect: unknown, duration: unknown, frameRate: unknown): CompItemApi {
    const w = Number(width);
    const h = Number(height);
    const pa = Number(pixelAspect);
    const d = Number(duration);
    const fr = Number(frameRate);
    if (!Number.isInteger(w) || w < 4 || w > 30000) throw paramError('addComp', 2, `Value ${String(width)} out of range 4 to 30000.`);
    if (!Number.isInteger(h) || h < 4 || h > 30000) throw paramError('addComp', 3, `Value ${String(height)} out of range 4 to 30000.`);
    if (!(pa >= 0.01 && pa <= 100)) throw paramError('addComp', 4, `Value ${String(pixelAspect)} out of range 0.01 to 100.`);
    if (!(d >= 0 && d <= 10800)) throw paramError('addComp', 5, `Value ${String(duration)} out of range 0 to 10800.`);
    if (!(fr >= 1 && fr <= 999)) throw paramError('addComp', 6, `Value ${String(frameRate)} out of range 1 to 999.`);
    const c = new CompItemApi(this._host, this._project, String(name), w, h, pa, d, fr);
    if (this._folder && !this._folder._isRoot) c._parentFolder = this._folder;
    this._project._items.push(c);
    return c;
  }
  addFolder(name: unknown): FolderItemApi {
    this._host._advance(this._host._opts.msPerFolder);
    const f = new FolderItemApi(this._host, this._project, String(name));
    if (this._folder && !this._folder._isRoot) f._parentFolder = this._folder;
    this._project._items.push(f);
    return f;
  }
}

abstract class SourceApi extends ApiObject {
  _alpha = 'STRAIGHT';
  _still: boolean;
  _hasAlpha = true;
  constructor(host: FakeAe, still: boolean) {
    super(host);
    this._still = still;
  }
  _path(): string {
    return 'source';
  }
  get alphaMode(): number {
    return AlphaMode[this._alpha] as number;
  }
  set alphaMode(v: unknown) {
    const n = enumName(AlphaMode, v);
    if (n === null) throw paramError('alphaMode', 1, `Value ${String(v)} is not an AlphaMode.`);
    this._alpha = n;
  }
  get isStill(): boolean {
    return this._still;
  }
  get hasAlpha(): boolean {
    return this._hasAlpha;
  }
  get invertAlpha(): boolean {
    return false;
  }
  get premulColor(): number[] {
    return [0, 0, 0];
  }
  get loop(): number {
    return 1;
  }
  get nativeFrameRate(): number {
    return 0;
  }
  get conformFrameRate(): number {
    return 0;
  }
  guessAlphaMode(): void {}
}

export class SolidSourceApi extends SourceApi {
  _color: number[];
  constructor(host: FakeAe, color: number[]) {
    super(host, true);
    this._color = color;
  }
  _className(): string {
    return 'SolidSource';
  }
  get color(): number[] {
    return [...this._color];
  }
  set color(v: unknown) {
    if (Array.isArray(v) && v.length >= 3) this._color = v.slice(0, 3).map(Number);
  }
}

export class FileSourceApi extends SourceApi {
  readonly _vpath: string;
  constructor(host: FakeAe, vpath: string, still: boolean, hasAlpha = true) {
    super(host, still);
    this._vpath = vpath;
    this._hasAlpha = hasAlpha;
    // what a still reads before the script sets it: STRAIGHT with an alpha channel (5412 measured on an SVG, p11),
    // IGNORE without one (likely)
    this._alpha = hasAlpha ? 'STRAIGHT' : 'IGNORE';
  }
  _className(): string {
    return 'FileSource';
  }
  get file(): FileApi {
    return new FileApi(this._host, this._vpath);
  }
  get missingFootagePath(): string {
    return '';
  }
}

export class PlaceholderSourceApi extends SourceApi {
  _className(): string {
    return 'PlaceholderSource';
  }
}

/** CompItem and FootageItem share AVItem in AE (`x instanceof AVItem`). */
export abstract class AVItemApi extends ItemApi {}

export class FootageItemApi extends AVItemApi {
  _source: SourceApi;
  _width: number;
  _height: number;
  _duration: number;
  _frameRate: number;
  _isStill: boolean;
  constructor(host: FakeAe, project: ProjectApi, name: string, source: SourceApi, w: number, h: number, duration: number, frameRate: number) {
    super(host, project, name);
    this._source = source;
    this._width = w;
    this._height = h;
    this._duration = duration;
    this._frameRate = frameRate;
    this._isStill = source._still;
  }
  _className(): string {
    return 'FootageItem';
  }
  override get typeName(): string {
    return 'Footage';
  }
  get mainSource(): SourceApi {
    return this._source;
  }
  get file(): FileApi | null {
    return this._source instanceof FileSourceApi ? this._source.file : null;
  }
  get width(): number {
    return this._width;
  }
  get height(): number {
    return this._height;
  }
  get duration(): number {
    return this._duration;
  }
  get frameRate(): number {
    return this._frameRate;
  }
  get pixelAspect(): number {
    return 1;
  }
  get hasVideo(): boolean {
    return true;
  }
  get hasAudio(): boolean {
    return false;
  }
  get footageMissing(): boolean {
    return this._source instanceof FileSourceApi && this._host._vfs.stat(this._source._vpath) !== 'file';
  }
  get usedIn(): CompItemApi[] {
    return this._project._comps().filter((c) => c._layers.some((l) => l instanceof AVLayerApi && l._source === this));
  }
}

/** The comp marker lives in a one-property tree owned by the comp. */
class CompMarkerOwner implements Owner {
  readonly _host: FakeAe;
  readonly _comp: CompItemApi;
  constructor(host: FakeAe, comp: CompItemApi) {
    this._host = host;
    this._comp = comp;
  }
  _ownerPath(): string {
    return `item#${this._comp._id}`;
  }
  _ownerValid(): boolean {
    return this._comp._valid();
  }
  _defaultsSize(): [number, number] {
    return [this._comp._width, this._comp._height];
  }
  _compSize(): [number, number] {
    return [this._comp._width, this._comp._height];
  }
  _time(): number {
    return this._comp._time;
  }
  _ownerKind(): 'comp' {
    return 'comp';
  }
}

export class CompItemApi extends AVItemApi {
  _width: number;
  _height: number;
  _pixelAspect: number;
  _duration: number;
  _fps: number;
  _workAreaStart = 0;
  _workAreaDuration: number;
  _bgColor: number[] = [0, 0, 0];
  _displayStartTime = 0;
  _time = 0;
  _hideShyLayers = false;
  _motionBlur = false;
  _draft3D = false;
  _frameBlending = false;
  _shutterAngle = 180;
  _shutterPhase = 0; // measured p49 comp_defaults, with the rest of these
  _resolutionFactor: number[] = [1, 1];
  _dropFrame = false;
  _preserveNestedFrameRate = false;
  _preserveNestedResolution = false;
  _renderer = 'ADBE Advanced 3d';
  _motionBlurSamplesPerFrame = 16;
  _motionBlurAdaptiveSampleLimit = 128;
  _rateMoved = false;
  readonly _layers: LayerApi[] = [];
  readonly _markerRoot: GroupNode;
  readonly _markerOwner: CompMarkerOwner;
  constructor(host: FakeAe, project: ProjectApi, name: string, w: number, h: number, pa: number, d: number, fps: number) {
    super(host, project, name);
    this._width = w;
    this._height = h;
    this._pixelAspect = pa;
    this._duration = d;
    this._fps = fps;
    this._workAreaDuration = d;
    this._label = 15; // measured p49 comp_defaults: a new comp, on a machine at AE's own label defaults
    this._markerOwner = new CompMarkerOwner(host, this);
    this._markerRoot = new GroupNode(this._markerOwner, 'ADBE Comp Root', null, '', null, false);
    this._markerRoot.role = 'root';
    const row = MATCHNAMES.rows.find((r) => r.mn === 'ADBE Marker');
    if (row) this._markerRoot.children.push(buildProp(this._markerOwner, row, this._markerRoot));
  }
  _className(): string {
    return 'CompItem';
  }
  override get typeName(): string {
    return 'Composition';
  }
  get width(): number {
    return this._width;
  }
  set width(v: unknown) {
    this._width = Number(v);
  }
  get height(): number {
    return this._height;
  }
  set height(v: unknown) {
    this._height = Number(v);
  }
  get pixelAspect(): number {
    return this._pixelAspect;
  }
  set pixelAspect(v: unknown) {
    this._pixelAspect = Number(v);
  }
  /** After a rate change the comp's duration, work area and playhead read up to whole frames of the new rate, and back when the rate returns: the stored seconds stand (measured p54). */
  _whole(seconds: number): number {
    return this._rateMoved ? Math.ceil(seconds * this._fps - 1e-6) / this._fps : seconds;
  }
  get duration(): number {
    return this._whole(this._duration);
  }
  set duration(v: unknown) {
    this._duration = Number(v);
  }
  /** Reads back as a float32 (measured p04: 29.97 reads 29.9700012207031). */
  get frameRate(): number {
    return Math.fround(this._fps);
  }
  set frameRate(v: unknown) {
    const f = Number(v);
    if (!(f >= 1 && f <= 999)) throw paramError('frameRate', 1, `Value ${String(v)} out of range 1 to 999.`);
    if (f === this._fps) return;
    this._fps = f;
    this._rateMoved = true;
    // seconds are kept, on the nearest tick of the new rate, and on no frame of it (measured p54 to_24, to_2997)
    const scale = KEY_SCALE.get(Math.round(f * 1000) / 1000) ?? 1024 * f;
    const onTick = (keys: { t: number }[]): void => {
      for (const k of keys) k.t = Math.round(k.t * scale) / scale;
    };
    for (const node of this._markerRoot.descendants()) if (node instanceof PropNode) onTick(node.keys);
    for (const layer of this._layers) for (const node of layer._root.descendants()) if (node instanceof PropNode) onTick(node.keys);
    this._host._trap('rate-keeps-seconds', this._path(), `${f} fps: keys and markers on ticks of ${scale} a second, duration ${this.duration} s`);
  }
  get frameDuration(): number {
    return 1 / this._fps;
  }
  set frameDuration(v: unknown) {
    this._fps = 1 / Number(v);
  }
  get workAreaStart(): number {
    return this._whole(this._workAreaStart);
  }
  set workAreaStart(v: unknown) {
    this._workAreaStart = Number(v);
  }
  get workAreaDuration(): number {
    return this._whole(this._workAreaDuration);
  }
  set workAreaDuration(v: unknown) {
    this._workAreaDuration = Number(v);
  }
  /** 8 bits a channel: 0.97 reads 0.96862745098039 (P3-5, 14 of 16 bundles read so). */
  get bgColor(): number[] {
    this._host._trapOnce('bg-color-8-bit', `item#${this._id}`, 'read to 8 bits a channel');
    return this._bgColor.map((c) => Math.round(c * 255) / 255);
  }
  set bgColor(v: unknown) {
    if (!Array.isArray(v) || v.length < 3) throw paramError('bgColor', 1, 'Value is not an array of 3 numbers.');
    this._bgColor = v.slice(0, 3).map(Number);
  }
  get displayStartTime(): number {
    return this._displayStartTime;
  }
  set displayStartTime(v: unknown) {
    this._displayStartTime = Number(v);
  }
  get time(): number {
    return this._whole(this._time);
  }
  set time(v: unknown) {
    this._time = Number(v);
  }
  get hideShyLayers(): boolean {
    return this._hideShyLayers;
  }
  set hideShyLayers(v: unknown) {
    this._hideShyLayers = Boolean(v);
  }
  get motionBlur(): boolean {
    return this._motionBlur;
  }
  set motionBlur(v: unknown) {
    this._motionBlur = Boolean(v);
  }
  get draft3D(): boolean {
    return this._draft3D;
  }
  set draft3D(v: unknown) {
    this._draft3D = Boolean(v);
  }
  get frameBlending(): boolean {
    return this._frameBlending;
  }
  set frameBlending(v: unknown) {
    this._frameBlending = Boolean(v);
  }
  get shutterAngle(): number {
    return this._shutterAngle;
  }
  set shutterAngle(v: unknown) {
    this._shutterAngle = Number(v);
  }
  get shutterPhase(): number {
    return this._shutterPhase;
  }
  set shutterPhase(v: unknown) {
    this._shutterPhase = Number(v);
  }
  get dropFrame(): boolean {
    return this._dropFrame;
  }
  set dropFrame(v: unknown) {
    this._dropFrame = Boolean(v);
  }
  get preserveNestedFrameRate(): boolean {
    return this._preserveNestedFrameRate;
  }
  set preserveNestedFrameRate(v: unknown) {
    this._preserveNestedFrameRate = Boolean(v);
  }
  get preserveNestedResolution(): boolean {
    return this._preserveNestedResolution;
  }
  set preserveNestedResolution(v: unknown) {
    this._preserveNestedResolution = Boolean(v);
  }
  get renderer(): string {
    return this._renderer;
  }
  set renderer(v: unknown) {
    this._host._trap('attr-defaults', `item#${this._id}`, `renderer ${String(v)}, from what a new comp reads`);
    this._renderer = String(v);
  }
  get motionBlurSamplesPerFrame(): number {
    return this._motionBlurSamplesPerFrame;
  }
  set motionBlurSamplesPerFrame(v: unknown) {
    this._motionBlurSamplesPerFrame = Number(v);
  }
  get motionBlurAdaptiveSampleLimit(): number {
    return this._motionBlurAdaptiveSampleLimit;
  }
  set motionBlurAdaptiveSampleLimit(v: unknown) {
    this._motionBlurAdaptiveSampleLimit = Number(v);
  }
  get resolutionFactor(): number[] {
    return [...this._resolutionFactor];
  }
  set resolutionFactor(v: unknown) {
    if (Array.isArray(v)) this._resolutionFactor = v.map(Number);
  }
  get hasVideo(): boolean {
    return true;
  }
  get hasAudio(): boolean {
    return false;
  }
  get footageMissing(): boolean {
    return false;
  }
  get layers(): LayerCollectionApi {
    return new LayerCollectionApi(this._host, this);
  }
  get numLayers(): number {
    return this._layers.length;
  }
  layer(a: unknown, b?: unknown): LayerApi {
    if (a instanceof LayerApi) {
      const i = this._layers.indexOf(a) + Number(b ?? 0);
      const l = this._layers[i];
      if (!l) throw paramError('layer', 2, `Value ${String(b)} out of range.`);
      return l;
    }
    if (typeof a === 'string') {
      const l = this._layers.find((x) => x.name === a);
      if (!l) throw paramError('layer', 1, `No layer named ${a}.`);
      return l;
    }
    const n = Number(a);
    const l = this._layers[n - 1];
    if (!l) throw paramError('layer', 1, `Value ${String(a)} out of range 1 to ${this._layers.length}.`);
    return l;
  }
  get selectedLayers(): LayerApi[] {
    return this._layers.filter((l) => l._selected);
  }
  get selectedProperties(): PropertyBaseApi[] {
    const out: PropertyBaseApi[] = [];
    for (const l of this._layers) for (const n of l._root.descendants()) if (n.selected) out.push(handleFor(this._host, n));
    return out;
  }
  get markerProperty(): PropertyBaseApi {
    return handleFor(this._host, this._markerRoot.children[0] as PropNode);
  }
  get usedIn(): CompItemApi[] {
    return this._project._comps().filter((c) => c._layers.some((l) => l instanceof AVLayerApi && l._source === this));
  }
  openInViewer(): { _viewer: true } | null {
    this._project._activeItem = this;
    this._host._activeViewer = this;
    return null;
  }
  /** A new item id, `<name> 2`, the same comment and comp markers, every layer a new id, parents and mattes remapped inside the copy (measured p41 compdup_*). */
  duplicate(): CompItemApi {
    const c = new CompItemApi(this._host, this._project, `${this._name} 2`, this._width, this._height, this._pixelAspect, this._duration, this._fps);
    c._bgColor = [...this._bgColor];
    c._comment = this._comment;
    (c._markerRoot.prop('ADBE Marker') as PropNode).keys = (this._markerRoot.prop('ADBE Marker') as PropNode).keys.map((k) => cloneKey(k));
    const copies = new Map<LayerApi, LayerApi>();
    // ids go out from the bottom of the stack up (p41 compdup_copy)
    for (const l of [...this._layers].reverse()) copies.set(l, this._host._cloneLayer(l, c));
    for (const l of this._layers) c._layers.push(copies.get(l) as LayerApi);
    for (const [l, copy] of copies) {
      copy._parent = l._parent ? (copies.get(l._parent) ?? null) : null;
      if (l instanceof AVLayerApi && copy instanceof AVLayerApi && l._matte) copy._matte = { layer: l._matte.layer ? (copies.get(l._matte.layer) ?? null) : null, active: l._matte.active };
    }
    this._project._items.push(c);
    this._host._trap('comp-duplicate-identity', `item#${c._id}`, `copy of item#${this._id}`);
    return c;
  }
  saveFrameToPng(t: unknown, file: unknown): void {
    if (!(file instanceof FileApi)) throw paramError('saveFrameToPng', 2, 'Value is not a File.');
    const bpc = this._project._bitsPerChannel;
    // the fake does not render; a Stencil Alpha layer still makes the frame transparent outside its outline (AE writes
    // those pixels as the comp background at alpha 0 and partly covered ones matted against it, M4), so frames of a
    // rounded clipping root carry its corners (decision D2)
    let alpha: Float32Array | undefined;
    for (const l of this._layers) {
      const polys = stencilPolygons(l);
      if (polys === null) continue;
      const cover = coverage(this._width, this._height, polys);
      if (alpha === undefined) alpha = cover;
      else for (let i = 0; i < alpha.length; i++) alpha[i] = (alpha[i] as number) * (cover[i] as number);
    }
    const png = encodePng(this._width, this._height, this._bgColor, bpc, alpha);
    // asynchronous: the file appears a few hundred ms later (measured p01); 32 bpc writes a far-too-dark
    // 16-bit PNG (measured p12, about 0.1 x the value)
    this._host._vfs.schedule(file._vpath, png, this._host._now + 300);
    this._host._trap('save-frame-async', `item#${this._id}`, `frame at ${Number(t)} s scheduled for ${this._host._displayPath(file._vpath)}`);
  }
}

export class LayerCollectionApi extends ApiObject {
  readonly _comp: CompItemApi;
  constructor(host: FakeAe, comp: CompItemApi) {
    super(host);
    this._comp = comp;
  }
  _path(): string {
    return `item#${this._comp._id}/layers`;
  }
  _className(): string {
    return 'LayerCollection';
  }
  override _valid(): boolean {
    return this._comp._valid();
  }
  override _attr(name: string): unknown {
    if (/^\d+$/.test(name)) return this._comp._layers[Number(name) - 1];
    return undefined;
  }
  get length(): number {
    return this._comp._layers.length;
  }
  _insert(l: LayerApi): LayerApi {
    l._buildTop();
    this._comp._layers.unshift(l);
    // likely (not measured): the new layer becomes the only selected layer
    for (const o of this._comp._layers) o._selected = o === l;
    this._host._trap('new-layer-selected', l._path(), 'a layer added by script is the only selected layer');
    return l;
  }
  _dur(d: unknown): number {
    return d === undefined ? this._comp._duration : Number(d);
  }
  /** The first free '<stem> N' among the comp's layer names (p02 H2: a new 'Shape Layer 1' beside 'L_H2'). */
  _freeName(stem: string): string {
    const taken = new Set(this._comp._layers.map((l) => l.name));
    for (let n = 1; ; n++) if (!taken.has(`${stem} ${n}`)) return `${stem} ${n}`;
  }
  addShape(): ShapeLayerApi {
    const l = new ShapeLayerApi(this._host, this._comp, 'shape', this._freeName('Shape Layer'), this._comp._duration, null, [this._comp._width, this._comp._height]);
    l._label = 8;
    return this._insert(l) as ShapeLayerApi;
  }
  /** Likely (not measured): the null's source is a 100 x 100 white solid named like the layer, filed in "Solids". */
  addNull(duration?: unknown): AVLayerApi {
    const name = this._freeName('Null');
    const item = this._comp._project._solidItem(name, [1, 1, 1], 100, 100);
    const l = new AVLayerApi(this._host, this._comp, 'null', name, this._dur(duration), item, [100, 100]);
    this._host._trap('null-solid-source', `item#${item._id}`, `the null's source is the solid ${name} in the Solids folder`);
    return this._insert(l) as AVLayerApi;
  }
  addSolid(color: unknown, name: unknown, width: unknown, height: unknown, _pixelAspect: unknown, duration?: unknown): AVLayerApi {
    if (!Array.isArray(color) || color.length < 3) throw paramError('addSolid', 1, 'Value is not an array of 3 numbers.');
    const w = Number(width);
    const h = Number(height);
    if (!Number.isInteger(w) || w < 1 || w > 30000) throw paramError('addSolid', 3, `Value ${String(width)} out of range 1 to 30000.`);
    if (!Number.isInteger(h) || h < 1 || h > 30000) throw paramError('addSolid', 4, `Value ${String(height)} out of range 1 to 30000.`);
    const item = this._comp._project._solidItem(String(name), color.slice(0, 3).map(Number), w, h);
    const l = new AVLayerApi(this._host, this._comp, 'solid', String(name), this._dur(duration), item, [w, h]);
    return this._insert(l) as AVLayerApi;
  }
  /**
   * A precomp layer spans its composition (the duration argument applies to still footage only, scripting guide); a
   * composition is refused inside itself or inside any composition it already contains (likely: AE refuses circular
   * nesting, the wording is not measured). Still footage takes the duration argument, else the comp's duration.
   */
  add(item: unknown, duration?: unknown): AVLayerApi {
    if (item instanceof CompItemApi) {
      if (item === this._comp) throw paramError('add', 1, 'A composition can not contain itself.', 'precomp-cycle');
      if (compReaches(item, this._comp)) {
        throw aeError(`Can not add ${LQQ(item._name)} to ${LQQ(this._comp._name)}: it already contains that composition (circular nesting).`, 'precomp-cycle');
      }
      const l = new AVLayerApi(this._host, this._comp, 'precomp', item._name, item._duration, item, [item._width, item._height]);
      l._collapse = false;
      return this._insert(l) as AVLayerApi;
    }
    if (item instanceof FootageItemApi) {
      const kind = item._source instanceof SolidSourceApi ? 'solid' : 'footage';
      const d = item._isStill ? this._dur(duration) : item._duration;
      const l = new AVLayerApi(this._host, this._comp, kind, item._name, d, item, [item._width, item._height]);
      return this._insert(l) as AVLayerApi;
    }
    throw paramError('add', 1, 'Value is not an AVItem.');
  }
  addText(text?: unknown): TextLayerApi {
    return this._text(text, null);
  }
  addBoxText(size: unknown, text?: unknown): TextLayerApi {
    if (!Array.isArray(size) || size.length !== 2 || size.some((x) => typeof x !== 'number' || !Number.isFinite(x) || x <= 0)) {
      throw paramError('addBoxText', 1, 'Value is not an array of 2 positive numbers.');
    }
    if (text !== undefined) this._host._trap('addboxtext-two-args', this._path(), 'addBoxText([w, h], text) accepted');
    return this._text(text, [size[0] as number, size[1] as number]);
  }
  _text(text: unknown, box: [number, number] | null): TextLayerApi {
    const l = new TextLayerApi(this._host, this._comp, 'text', '', this._comp._duration, null, [this._comp._width, this._comp._height]);
    this._insert(l);
    const doc = l._prop('ADBE Text Properties', 'ADBE Text Document');
    let s: TextState = defaultTextState('');
    if (text instanceof TextDocumentApi) s = { ...text._s, runs: [...text._s.runs] };
    else s = this._host._panelText(text === undefined ? s : defaultTextState(String(text)), l._path());
    if (box) {
      s.boxText = true;
      s.boxTextSize = [box[0], box[1]];
      // box centred on the anchor (measured p03: [-150, -75] for 300x150)
      s.boxTextPos = [-box[0] / 2, -box[1] / 2];
    } else s.boxText = false;
    doc.value = this._host._textIn(doc, new TextDocumentApi(this._host, undefined, s), s);
    return l;
  }
  addCamera(name: unknown, _center?: unknown): CameraLayerApi {
    const l = new CameraLayerApi(this._host, this._comp, 'camera', String(name), this._comp._duration);
    return this._insert(l) as CameraLayerApi;
  }
  addLight(name: unknown, _center?: unknown): LightLayerApi {
    const l = new LightLayerApi(this._host, this._comp, 'light', String(name), this._comp._duration);
    return this._insert(l) as LightLayerApi;
  }
  byName(name: unknown): LayerApi | null {
    return this._comp._layers.find((l) => l.name === String(name)) ?? null;
  }
  /**
   * Measured p41. moveAllAttributes true: the layers move with comment, markers, keys, eases and timing on new ids, and the new comp takes the old
   * comp's comment, comp markers, size, aspect, duration and rate. What stays is one layer at the topmost index, comment empty, no marker, a
   * new id, start 0, stretch 100, the comp's length. false: a shape or text layer refuses and nothing is made; a solid stays the same layer on a
   * new comp of its source's size. comp.time and activeItem do not move.
   */
  precompose(indices: unknown, name: unknown, moveAll?: unknown): CompItemApi {
    if (!Array.isArray(indices) || indices.length === 0) throw paramError('precompose', 1, 'Value is not an array of layer indices.');
    const comp = this._comp;
    const picked = indices.map((i) => comp._layers[Number(i) - 1]).filter((l): l is LayerApi => l !== undefined);
    if (moveAll === false) return this._precomposeInPlace(picked, String(name));
    const sub = new CompItemApi(this._host, comp._project, String(name), comp._width, comp._height, comp._pixelAspect, comp._duration, comp._fps);
    sub._comment = comp._comment;
    sub._time = comp._time;
    this._host._trap('precompose-comp-time', `item#${sub._id}`, `the new comp stands at ${comp._time} s, where the old one does`);
    (sub._markerRoot.prop('ADBE Marker') as PropNode).keys = (comp._markerRoot.prop('ADBE Marker') as PropNode).keys.map((k) => cloneKey(k));
    comp._project._items.push(sub);
    this._host._trap('precompose-copies-comp-identity', `item#${sub._id}`, `took the comment and markers of item#${comp._id}`);
    const at = Math.min(...picked.map((l) => comp._layers.indexOf(l)));
    const ordered = comp._layers.filter((l) => picked.includes(l));
    const moved = new Map<LayerApi, LayerApi>();
    // new ids go out in the order of the old ones, so a copy above its original is the lower here too only if it was (p41 true_new: 15 to 20 read 26 to 31)
    for (const l of [...ordered].sort((a, b) => a._id - b._id)) moved.set(l, this._host._cloneLayer(l, sub));
    for (const l of ordered) {
      const m = moved.get(l) as LayerApi;
      sub._layers.push(m);
      this._host._trap('precompose-moves-identity', `layer#${m._id}`, `layer#${l._id} moved with its comment, keys and timing on a new id`);
    }
    for (const l of ordered) {
      const m = moved.get(l) as LayerApi;
      const inside = l._parent ? moved.get(l._parent) : undefined;
      if (inside) {
        m._parent = inside;
        this._host._trap('precompose-parent-inside', `layer#${m._id}`, `parent is layer#${inside._id}`);
      } else dropParentAcross(l, m);
      if (!(l instanceof AVLayerApi) || !(m instanceof AVLayerApi) || !l._matte?.layer) continue;
      const source = l._matte.layer;
      let reads = moved.get(source);
      if (!reads) {
        // a consumer moved away from its matte: AE copies the matte in, and the original stays, off
        reads = this._host._cloneLayer(source, sub);
        sub._layers.splice(sub._layers.indexOf(m), 0, reads);
        this._host._trap('precompose-matte-consumer-moved', `layer#${reads._id}`, `a copy of layer#${source._id}`);
      }
      m._matte = { layer: reads, active: l._matte.active };
    }
    for (const c of comp._layers) {
      if (picked.includes(c)) continue;
      // a child left behind when its parent moves in (p41 true_new, the child reads no parent and every key moved by the parent's value)
      if (c._parent !== null && picked.includes(c._parent)) {
        dropParentAcross(c, c, moved.get(c._parent));
        this._host._trap('precompose-parent-left', `layer#${c._id}`, 'its parent moved in and it stayed');
      }
      if (c instanceof AVLayerApi && c._matte?.layer && picked.includes(c._matte.layer)) c._matteLeft();
    }
    for (const l of ordered) {
      comp._layers.splice(comp._layers.indexOf(l), 1);
      l._removed = true;
    }
    const pl = new AVLayerApi(this._host, comp, 'precomp', sub._name, comp._duration, sub, [sub._width, sub._height]);
    pl._buildTop();
    comp._layers.splice(at, 0, pl);
    this._host._trap('precompose-layer-left', `layer#${pl._id}`, `at index ${at + 1}, comment empty, on item#${sub._id}`);
    return sub;
  }
  _precomposeInPlace(picked: LayerApi[], name: string): CompItemApi {
    const l = picked[0] as LayerApi;
    if (picked.length !== 1 || !(l instanceof AVLayerApi) || l._kind !== 'solid') throw aeError('layer does not have a source.', 'precompose-leave-attributes');
    const comp = this._comp;
    const [w, h] = l._size;
    const sub = new CompItemApi(this._host, comp._project, name, w, h, comp._pixelAspect, comp._duration, comp._fps);
    comp._project._items.push(sub);
    const inner = new AVLayerApi(this._host, sub, l._kind, l._name, comp._duration, l._source, l._size);
    inner._buildTop();
    sub._layers.push(inner);
    l._source = sub;
    l._kind = 'precomp';
    if (!l._nameSet) l._name = name; // an unset name follows the source (p41 false_old_solid_text)
    this._host._trap('precompose-leave-attributes', `layer#${l._id}`, `keeps its id on item#${sub._id}`);
    return sub;
  }
}

export class RenderQueueItemApi extends ApiObject {
  readonly _comp: CompItemApi;
  _file: string | null = null;
  _template = '';
  _timeSpanStart = 0;
  _timeSpanDuration: number;
  _skipFrames = 0;
  _render = true;
  constructor(host: FakeAe, comp: CompItemApi) {
    super(host);
    this._comp = comp;
    this._timeSpanDuration = comp._duration;
  }
  _path(): string {
    return `renderQueue/item#${this._comp._id}`;
  }
  _className(): string {
    return 'RenderQueueItem';
  }
  get comp(): CompItemApi {
    return this._comp;
  }
  get timeSpanStart(): number {
    return this._timeSpanStart;
  }
  set timeSpanStart(v: unknown) {
    this._timeSpanStart = Number(v);
  }
  get timeSpanDuration(): number {
    return this._timeSpanDuration;
  }
  set timeSpanDuration(v: unknown) {
    this._timeSpanDuration = Number(v);
  }
  get skipFrames(): number {
    return this._skipFrames;
  }
  set skipFrames(v: unknown) {
    this._skipFrames = Number(v);
  }
  get render(): boolean {
    return this._render;
  }
  set render(v: unknown) {
    this._render = Boolean(v);
  }
  get numOutputModules(): number {
    return 1;
  }
  outputModule(_i: unknown): OutputModuleApi {
    return new OutputModuleApi(this._host, this);
  }
}

export class OutputModuleApi extends ApiObject {
  readonly _rq: RenderQueueItemApi;
  constructor(host: FakeAe, rq: RenderQueueItemApi) {
    super(host);
    this._rq = rq;
  }
  _path(): string {
    return `${this._rq._path()}/om1`;
  }
  _className(): string {
    return 'OutputModule';
  }
  get file(): FileApi | null {
    return this._rq._file ? new FileApi(this._host, this._rq._file) : null;
  }
  set file(v: unknown) {
    this._rq._file = v instanceof FileApi ? v._vpath : resolveScriptPath(this._host, v);
  }
  get templates(): string[] {
    return ['Lossless', 'PNG Sequence', 'High Quality'];
  }
  applyTemplate(name: unknown): void {
    this._rq._template = String(name);
  }
  setSettings(_s: unknown): void {}
  getSettings(): Record<string, unknown> {
    return { 'Output File Info': { 'Full Flat Path': this._rq._file ?? '' } };
  }
}

export class RenderQueueApi extends ApiObject {
  readonly _project: ProjectApi;
  readonly _items: RenderQueueItemApi[] = [];
  constructor(host: FakeAe, project: ProjectApi) {
    super(host);
    this._project = project;
  }
  _path(): string {
    return 'renderQueue';
  }
  _className(): string {
    return 'RenderQueue';
  }
  get numItems(): number {
    return this._items.length;
  }
  item(i: unknown): RenderQueueItemApi {
    const it = this._items[Number(i) - 1];
    if (!it) throw paramError('item', 1, `Value ${String(i)} out of range 1 to ${this._items.length}.`);
    return it;
  }
  get items(): { add(comp: unknown): RenderQueueItemApi } {
    return new RenderQueueItemsApi(this._host, this);
  }
  render(): void {
    this._host._unmodeled('RenderQueue', 'render');
  }
}

export class RenderQueueItemsApi extends ApiObject {
  readonly _rq: RenderQueueApi;
  constructor(host: FakeAe, rq: RenderQueueApi) {
    super(host);
    this._rq = rq;
  }
  _path(): string {
    return 'renderQueue/items';
  }
  _className(): string {
    return 'RQItemCollection';
  }
  override _attr(name: string): unknown {
    if (/^\d+$/.test(name)) return this._rq._items[Number(name) - 1];
    return undefined;
  }
  get length(): number {
    return this._rq._items.length;
  }
  add(comp: unknown): RenderQueueItemApi {
    if (!(comp instanceof CompItemApi)) throw paramError('add', 1, 'Value is not a CompItem.');
    const it = new RenderQueueItemApi(this._host, comp);
    this._rq._items.push(it);
    return it;
  }
}

export class ProjectApi extends ApiObject {
  readonly _items: ItemApi[] = [];
  readonly _root: FolderItemApi;
  _activeItem: ItemApi | null = null;
  _file: string | null = null;
  _closed = false;
  /** Unsaved changes: set by any write the host sees (FakeAe._edited), cleared by a save and an open (p44 d_dirty, b_save_copy). */
  _dirty = false;
  _workingSpace = 'None';
  _linearize = false;
  _linearBlending = false;
  _bitsPerChannel = 8;
  _expressionEngine = 'javascript-1.0';
  readonly _renderQueue: RenderQueueApi;
  constructor(host: FakeAe) {
    super(host);
    this._root = new FolderItemApi(host, this, 'Root', true);
    this._renderQueue = new RenderQueueApi(host, this);
  }
  _path(): string {
    return 'project';
  }
  _className(): string {
    return 'Project';
  }
  override _valid(): boolean {
    return !this._closed;
  }
  _comps(): CompItemApi[] {
    return this._items.filter((i): i is CompItemApi => i instanceof CompItemApi);
  }
  _removeItem(it: ItemApi): void {
    const kill = (x: ItemApi): void => {
      // no refusal, and every layer that used it goes with it (measured p55 one_after, two_after, solid_after)
      for (const c of this._comps()) {
        for (const l of [...c._layers]) {
          if (l instanceof AVLayerApi && l._source === x) {
            this._host._trap('comp-remove-takes-layers', `layer#${l._id}`, `${x._name} was removed, and this layer with it`);
            l.remove();
          }
        }
      }
      const i = this._items.indexOf(x);
      if (i >= 0) this._items.splice(i, 1);
      x._removed = true;
      if (x instanceof FolderItemApi) for (const c of [...this._items]) if (c._parentFolder === x) kill(c);
    };
    kill(it);
    if (this._activeItem === it) this._activeItem = null;
  }
  _solidItem(name: string, color: number[], w: number, h: number): FootageItemApi {
    let folder = this._items.find((i): i is FolderItemApi => i instanceof FolderItemApi && i._name === 'Solids' && i._parentFolder === null);
    if (!folder) {
      folder = new FolderItemApi(this._host, this, 'Solids');
      this._items.push(folder);
    }
    const f = new FootageItemApi(this._host, this, name, new SolidSourceApi(this._host, color), w, h, 0, 0);
    f._parentFolder = folder;
    this._items.push(f);
    return f;
  }
  get items(): ItemCollectionApi {
    return new ItemCollectionApi(this._host, this, null);
  }
  get numItems(): number {
    return this._items.length;
  }
  item(i: unknown): ItemApi {
    const it = this._items[Number(i) - 1];
    if (!it) throw paramError('item', 1, `Value ${String(i)} out of range 1 to ${this._items.length}.`);
    return it;
  }
  itemByID(id: unknown): ItemApi | null {
    return this._items.find((i) => i._id === Number(id)) ?? null;
  }
  get rootFolder(): FolderItemApi {
    return this._root;
  }
  get activeItem(): ItemApi | null {
    if (this._activeItem === null && this._comps().length > 0) this._host._trap('active-item-null', 'project', 'activeItem is null until comp.openInViewer()');
    return this._activeItem;
  }
  get selection(): ItemApi[] {
    return this._items.filter((i) => i._selected);
  }
  get file(): FileApi | null {
    return this._file ? new FileApi(this._host, this._file) : null;
  }
  get workingSpace(): string {
    return this._workingSpace;
  }
  set workingSpace(v: unknown) {
    this._workingSpace = String(v);
  }
  get linearizeWorkingSpace(): boolean {
    return this._linearize;
  }
  set linearizeWorkingSpace(v: unknown) {
    this._linearize = Boolean(v);
  }
  get linearBlending(): boolean {
    return this._linearBlending;
  }
  set linearBlending(v: unknown) {
    this._linearBlending = Boolean(v);
  }
  get bitsPerChannel(): number {
    return this._bitsPerChannel;
  }
  set bitsPerChannel(v: unknown) {
    const n = Number(v);
    if (n !== 8 && n !== 16 && n !== 32) throw paramError('bitsPerChannel', 1, `Value ${String(v)} must be 8, 16 or 32.`);
    this._bitsPerChannel = n;
  }
  get expressionEngine(): string {
    return this._expressionEngine;
  }
  set expressionEngine(v: unknown) {
    this._expressionEngine = String(v);
  }
  get renderQueue(): RenderQueueApi {
    return this._renderQueue;
  }
  /** False once saved or opened, true after any write, a comment written back as it was or a folder added and removed included (p44 d_dirty). */
  get dirty(): boolean {
    this._host._trapOnce('dirty-reads-and-writes', 'project', `dirty reads ${this._dirty}`);
    return this._dirty;
  }
  override _hasMember(name: string): boolean {
    if (name === 'usedFonts') return this._host._version >= 24.5;
    return true;
  }
  /** project.usedFonts (24.5+): the fonts text layers use, as { font, usedAt }. */
  get usedFonts(): { font: unknown; usedAt: unknown[] }[] {
    return this._host._app._fontsApi.usedFonts;
  }
  save(file?: unknown): boolean {
    let vpath: string;
    if (file === undefined || file === null) {
      if (this._file === null) {
        this._host._dialog('save-dialog', 'Save As dialog (no human; the save did not happen)');
        return false;
      }
      vpath = this._file;
    } else vpath = file instanceof FileApi ? file._vpath : resolveScriptPath(this._host, file);
    this._host._saveProject(this, vpath);
    this._file = vpath;
    return true;
  }
  saveWithDialog(): boolean {
    this._host._dialog('save-dialog', 'saveWithDialog (no human)');
    return false;
  }
  close(_opts?: unknown): boolean {
    this._host._closeProject(this);
    return true;
  }
  importFile(opts: unknown): FootageItemApi | null {
    if (!(opts instanceof ImportOptionsApi)) throw paramError('importFile', 1, 'Value is not an ImportOptions object.');
    const file = opts._file;
    if (!(file instanceof FileApi)) throw paramError('importFile', 1, 'ImportOptions.file is not a File.');
    const data = this._host._vfs.readFile(file._vpath);
    if (data === null) throw aeError(`Unable to import file ${LQQ(file.displayName)}: the file does not exist.`);
    const kind = fileKindOf(file._vpath);
    const as = enumName(ImportAsType, opts._importAs) ?? 'FOOTAGE';
    if (!importTypesFor(kind).includes(as)) throw aeError(`ImportOptions: the file can not be imported as ${as}.`, 'import-as-refused');
    if (as === 'COMP_CROPPED_LAYERS') return this._importAsShapeComp(file, data);
    if (as === 'PROJECT') return this._importProject(file) as unknown as FootageItemApi;
    let w = 100;
    let h = 100;
    let hasAlpha = true;
    if (kind === 'raster') {
      const png = pngInfo(data);
      if (png) {
        w = png.width;
        h = png.height;
        hasAlpha = png.hasAlpha;
        this._host._trap('footage-from-header', `project`, `${file.displayName}: ${w} x ${h}, ${hasAlpha ? 'alpha, STRAIGHT' : 'no alpha, IGNORE'}`);
      } else if (/\.png$/i.test(file._vpath)) {
        throw aeError(`Unable to import file ${LQQ(file.displayName)}: the file is damaged or is not a PNG.`);
      } else {
        const other = rasterInfo(data);
        if (other) {
          w = other.width;
          h = other.height;
          hasAlpha = other.hasAlpha;
          this._host._trap('footage-from-header', `project`, `${file.displayName}: ${w} x ${h}, ${hasAlpha ? 'alpha, STRAIGHT' : 'no alpha, IGNORE'}`);
        } else this._host._unmodeled('importFile', `raster header of ${fileKindOf(file._vpath)} ${/\.([^.]+)$/.exec(file._vpath)?.[1] ?? ''}`);
      }
    } else if (kind === 'vector') {
      const size = /\.svg$/i.test(file._vpath) ? svgSize(data.toString('utf8')) : null;
      if (size) [w, h] = size;
      else this._host._unmodeled('importFile', 'size of a vector file other than SVG');
    }
    const f = new FootageItemApi(this._host, this, file.displayName, new FileSourceApi(this._host, file._vpath, true, hasAlpha), w, h, 0, 0);
    this._items.push(f);
    return f;
  }
  /** The first free '<name>', '<name> 2', '<name> 3' among the project's item names (p11: 'test.svg 2'). */
  _freeItemName(base: string): string {
    const taken = new Set(this._items.map((i) => i._name));
    if (!taken.has(base)) return base;
    for (let n = 2; ; n++) if (!taken.has(`${base} ${n}`)) return `${base} ${n}`;
  }
  /**
   * A project into this one (measured p52 B_after_import_1, B_after_import_2): a folder named for the file, every comp, layer, folder and footage item on a new id from this
   * project's counter, layers numbered top down so their order reads the other way round, comments, markers, keys, parents and mattes verbatim, and a second import a second copy.
   */
  _importProject(file: FileApi): FolderItemApi {
    const saved = this._host.savedProjects.get(file._vpath);
    if (saved === undefined) {
      this._host._unmodeled('Project', 'importFile(PROJECT) of a project this fake did not save');
      throw aeError(`The fake imports only projects it saved (${LQQ(file.displayName)}).`);
    }
    const folder = new FolderItemApi(this._host, this, file.displayName);
    this._items.push(folder);
    const items = new Map<ItemApi, ItemApi>();
    const sourceOf = (src: ItemApi): ItemApi => items.get(src) ?? src;
    for (const f of saved._items) {
      if (!(f instanceof FootageItemApi)) continue;
      const copy = new FootageItemApi(this._host, this, f._name, f._source, f._width, f._height, f._duration, f._frameRate);
      copy._parentFolder = folder;
      copy._comment = f._comment;
      this._items.push(copy);
      items.set(f, copy);
    }
    for (const c of saved._comps()) {
      const copy = new CompItemApi(this._host, this, c._name, c._width, c._height, c._pixelAspect, c._duration, c._fps);
      copy._parentFolder = folder;
      copy._comment = c._comment;
      copy._label = c._label;
      copy._bgColor = [...c._bgColor];
      copy._hideShyLayers = c._hideShyLayers;
      copy._workAreaStart = c._workAreaStart;
      copy._workAreaDuration = c._workAreaDuration;
      (copy._markerRoot.prop('ADBE Marker') as PropNode).keys = (c._markerRoot.prop('ADBE Marker') as PropNode).keys.map((k) => cloneKey(k));
      this._items.push(copy);
      items.set(c, copy);
    }
    for (const c of saved._comps()) {
      const to = items.get(c) as CompItemApi;
      const layers = new Map<LayerApi, LayerApi>();
      for (const l of c._layers) {
        const copy = this._host._cloneLayer(l, to);
        if (copy instanceof AVLayerApi && l instanceof AVLayerApi && l._source !== null) copy._source = sourceOf(l._source);
        layers.set(l, copy);
        to._layers.push(copy);
      }
      for (const [l, copy] of layers) {
        copy._parent = l._parent ? (layers.get(l._parent) ?? null) : null;
        if (l instanceof AVLayerApi && copy instanceof AVLayerApi && l._matte) copy._matte = { layer: l._matte.layer ? (layers.get(l._matte.layer) ?? null) : null, active: l._matte.active };
      }
    }
    this._host._trap('project-import-renumbers', `item#${folder._id}`, `${saved._comps().length} comp(s) on new ids, tokens and markers verbatim`);
    return folder;
  }
  /**
   * COMP_CROPPED_LAYERS (measured p11): importFile returns null, adds no footage item, and adds one Composition at the
   * file's size holding one ShapeLayer with the same name, the SVG converted to shapes. The comp's frame rate and
   * duration are not measured (30 fps, 5 s here); the layer's anchor is the comp centre so the shapes sit where the
   * SVG draws them.
   */
  _importAsShapeComp(file: FileApi, data: Buffer): null {
    if (!/\.svg$/i.test(file._vpath)) {
      this._host._unmodeled('importFile', 'COMP_CROPPED_LAYERS of a vector file other than SVG');
      throw aeError(`The fake converts only SVG files to shape layers (${LQQ(file.displayName)}).`);
    }
    const text = data.toString('utf8');
    const [w, h] = svgSize(text) ?? [100, 100];
    const name = this._freeItemName(file.displayName);
    const comp = new CompItemApi(this._host, this, name, Math.max(4, w), Math.max(4, h), 1, 5, 30);
    this._items.push(comp);
    const layer = new ShapeLayerApi(this._host, comp, 'shape', name, comp._duration, null, [comp._width, comp._height]);
    layer._label = 8;
    layer._buildTop();
    comp._layers.push(layer);
    setAnchorAndPosition(layer, [comp._width / 2, comp._height / 2], [comp._width / 2, comp._height / 2]);
    fillFromSvg(this._host, layer, svgShapes(text));
    this._host._trap('import-comp-cropped-null', 'project', `importFile returned null and added the comp ${name} with one shape layer`);
    return null;
  }
  importPlaceholder(name: unknown, w: unknown, h: unknown, fr: unknown, d: unknown): FootageItemApi {
    const f = new FootageItemApi(this._host, this, String(name), new PlaceholderSourceApi(this._host, false), Number(w), Number(h), Number(d), Number(fr));
    this._items.push(f);
    return f;
  }
  removeUnusedFootage(): number {
    return 0;
  }
  consolidateFootage(): number {
    return 0;
  }
  reduceProject(_items: unknown): number {
    return 0;
  }
  autoFixExpressions(_old: unknown, _new: unknown): void {}
}

const LQQ = (s: string): string => `“${s}”`;

/** True when `from` contains `target` at any depth through its precomp layers (iterative). */
function compReaches(from: CompItemApi, target: CompItemApi): boolean {
  const seen = new Set<CompItemApi>();
  const stack: CompItemApi[] = [from];
  while (stack.length > 0) {
    const c = stack.pop() as CompItemApi;
    if (c === target) return true;
    if (seen.has(c)) continue;
    seen.add(c);
    for (const l of c._layers) if (l instanceof AVLayerApi && l._source instanceof CompItemApi && !l._removed) stack.push(l._source);
  }
  return false;
}

/** Sets a layer's static anchor (layer space) and position (comp space). */
function setAnchorAndPosition(layer: LayerApi, anchor: [number, number], position: [number, number]): void {
  const t = layer._transform();
  (t.prop('ADBE Anchor Point') as PropNode).value = [anchor[0], anchor[1], 0];
  (t.prop('ADBE Position') as PropNode).value = [position[0], position[1], 0];
}

/**
 * Builds the SVG's elements into a shape layer the way AE converts them (measured p11): one flat 'Group N' per
 * drawable element in document order holding its Path(s), then a Stroke when the element strokes, then a Fill when it
 * fills; groups and ids are not kept. What the reader ignores (transforms, rounded rect corners, paint servers) is
 * listed as unmodeled.
 */
export function fillFromSvg(host: FakeAe, layer: LayerApi, shapes: SvgShapes): void {
  const root = layer._root.group('ADBE Root Vectors Group');
  if (!root) return;
  for (const el of shapes.elements) {
    const g = addPropertyTo(host, root, 'ADBE Vector Group') as GroupNode;
    const contents = g.group('ADBE Vectors Group') as GroupNode;
    for (const p of el.paths) {
      const pg = addPropertyTo(host, contents, 'ADBE Vector Shape - Group') as GroupNode;
      const s = new ShapeApi(host);
      s._vertices = p.v.map((x) => [x[0], x[1]]);
      s._inTangents = p.i.map((x) => [x[0], x[1]]);
      s._outTangents = p.o.map((x) => [x[0], x[1]]);
      s._closed = p.closed;
      (pg.prop('ADBE Vector Shape') as PropNode).value = s;
    }
    if (el.stroke) {
      const st = addPropertyTo(host, contents, 'ADBE Vector Graphic - Stroke') as GroupNode;
      (st.prop('ADBE Vector Stroke Color') as PropNode).value = [...el.stroke.color, 1];
      (st.prop('ADBE Vector Stroke Width') as PropNode).value = el.stroke.width;
    }
    if (el.fill) {
      const f = addPropertyTo(host, contents, 'ADBE Vector Graphic - Fill') as GroupNode;
      (f.prop('ADBE Vector Fill Color') as PropNode).value = [...el.fill, 1];
      if (el.fillRule === 'evenodd') (f.prop('ADBE Vector Fill Rule') as PropNode).value = 2;
    }
  }
  for (const what of shapes.ignored) host._unmodeled('SVG import', what);
}

/**
 * "Create Shapes from Vector Layer" (3973, measured p11 with AE in the background): for a selected footage layer whose
 * source is an SVG, a new ShapeLayer '<file name without extension> Outlines' appears directly above it with the SVG's
 * elements as flat groups, and the footage layer's video is switched off. Its transform copies the footage layer's
 * anchor and position (not measured; it makes the shapes sit on the footage). Returns false for any other layer.
 */
export function createShapesFromVectorLayer(host: FakeAe, comp: CompItemApi, layer: LayerApi): boolean {
  if (!(layer instanceof AVLayerApi) || layer._kind !== 'footage') return false;
  const src = layer._source instanceof FootageItemApi ? layer._source._source : null;
  if (!(src instanceof FileSourceApi) || !/\.svg$/i.test(src._vpath)) return false;
  const data = host._vfs.readFile(src._vpath);
  if (data === null) return false;
  const name = `${layer.name.replace(/\.[^.]*$/, '')} Outlines`;
  const sl = new ShapeLayerApi(host, comp, 'shape', name, layer._outPoint, null, [comp._width, comp._height]);
  sl._label = 8;
  sl._inPoint = layer._inPoint;
  sl._buildTop();
  comp._layers.splice(comp._layers.indexOf(layer), 0, sl);
  const from = layer._transform();
  const to = sl._transform();
  for (const mn of ['ADBE Anchor Point', 'ADBE Position', 'ADBE Scale', 'ADBE Rotate Z', 'ADBE Opacity']) {
    const a = from.prop(mn) as PropNode | undefined;
    const b = to.prop(mn) as PropNode | undefined;
    if (a && b && a.keys.length === 0) b.value = Array.isArray(a.value) ? [...(a.value as number[])] : a.value;
  }
  fillFromSvg(host, sl, svgShapes(data.toString('utf8')));
  layer._enabled = false;
  host._trap('shapes-from-vector-layer', layer._path(), `${name} added above with ${(sl._root.group('ADBE Root Vectors Group') as GroupNode).children.length} groups; the footage layer was switched off`);
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// A minimal PNG writer for saveFrameToPng (the fake does not render; the frame is the comp background color).

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (const b of buf) c = (CRC_TABLE[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/**
 * Anti-aliased coverage of the union (nonzero) of polygons on a w x h pixel grid: four sub-scanlines per row, each span's
 * exact horizontal overlap with every pixel it crosses.
 */
export function coverage(w: number, h: number, polys: [number, number][][]): Float32Array {
  const out = new Float32Array(w * h);
  const SUB = 4;
  for (let row = 0; row < h; row++) {
    for (let s = 0; s < SUB; s++) {
      const y = row + (s + 0.5) / SUB;
      const xs: { x: number; d: number }[] = [];
      for (const poly of polys) {
        for (let k = 0; k < poly.length; k++) {
          const a = poly[k] as [number, number];
          const b = poly[(k + 1) % poly.length] as [number, number];
          if ((a[1] <= y && b[1] > y) || (b[1] <= y && a[1] > y)) xs.push({ x: a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]), d: b[1] > a[1] ? 1 : -1 });
        }
      }
      xs.sort((p, q) => p.x - q.x);
      let wind = 0;
      let from = 0;
      for (const e of xs) {
        const before = wind;
        wind += e.d;
        if (before === 0 && wind !== 0) from = e.x;
        if (before === 0 || wind !== 0) continue;
        // a span [from, e.x] inside: add its overlap with every pixel it crosses
        const x0 = Math.max(0, from);
        const x1 = Math.min(w, e.x);
        for (let px = Math.floor(x0); px < x1; px++) {
          const o = Math.min(px + 1, x1) - Math.max(px, x0);
          if (o > 0) out[row * w + px] = (out[row * w + px] as number) + o / SUB;
        }
      }
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = Math.min(1, out[i] as number);
  return out;
}

export function encodePng(w: number, h: number, rgb: number[], bpc: number, alpha?: Float32Array): Buffer {
  const depth = bpc === 8 ? 8 : 16;
  const scale = bpc === 32 ? 0.1 : 1;
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = depth;
  ihdr[9] = 6; // RGBA
  const bytesPerPx = depth === 8 ? 4 : 8;
  const row = Buffer.alloc(1 + w * bytesPerPx);
  const chan = [...rgb.slice(0, 3).map((v) => Math.max(0, Math.min(1, v * scale))), 1];
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 4; c++) {
      const v = chan[c] as number;
      if (depth === 8) row[1 + x * 4 + c] = Math.round(v * 255);
      else row.writeUInt16BE(Math.round(v * 65535), 1 + x * 8 + c * 2);
    }
  }
  const rows: Buffer[] = new Array(h).fill(row);
  if (alpha !== undefined) {
    for (let y = 0; y < h; y++) {
      const r = Buffer.from(row);
      for (let x = 0; x < w; x++) {
        const a = alpha[y * w + x] as number;
        if (depth === 8) r[1 + x * 4 + 3] = Math.round(a * 255);
        else r.writeUInt16BE(Math.round(a * 65535), 1 + x * 8 + 6);
      }
      rows[y] = r;
    }
  }
  const raw = Buffer.concat(rows);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
