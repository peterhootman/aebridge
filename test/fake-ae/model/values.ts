// Value objects a script constructs itself: Shape, KeyframeEase, MarkerValue, ImportOptions.
import { ApiObject } from '../api.ts';
import type { FakeAe } from '../host.ts';
import { aeError, paramError } from '../types.ts';
import { enumName, ImportAsType } from './enums.ts';
import { fileKindOf, importTypesFor } from './media.ts';

export type Vec = number[];

function isNumArray(v: unknown, n?: number): v is number[] {
  return Array.isArray(v) && (n === undefined || v.length === n) && v.every((x) => typeof x === 'number');
}

function pointList(v: unknown, what: string): Vec[] {
  if (!Array.isArray(v)) throw aeError(`${what} must be an array of points`);
  return v.map((p) => {
    if (!isNumArray(p) || p.length < 2) throw aeError(`${what} must be an array of [x, y] points`);
    return [p[0] as number, p[1] as number];
  });
}

const FEATHER = ['featherSegLocs', 'featherRelSegLocs', 'featherRadii', 'featherInterps', 'featherTensions', 'featherTypes', 'featherRelCornerAngles'] as const;

/** `new Shape()`: vertices, inTangents, outTangents (relative to their vertex), closed (default true). */
export class ShapeApi extends ApiObject {
  _vertices: Vec[] = [];
  _inTangents: Vec[] = [];
  _outTangents: Vec[] = [];
  _closed = true;
  _feather: Record<string, unknown[]> = {};
  constructor(host: FakeAe) {
    super(host);
    for (const f of FEATHER) this._feather[f] = [];
  }
  _path(): string {
    return 'Shape';
  }
  _className(): string {
    return 'Shape';
  }
  override _attrNames(): string[] {
    return ['vertices', 'inTangents', 'outTangents', 'closed', ...FEATHER];
  }
  get vertices(): Vec[] {
    return this._vertices.map((p) => [...p]);
  }
  set vertices(v: unknown) {
    this._vertices = pointList(v, 'vertices');
  }
  get inTangents(): Vec[] {
    return this._inTangents.map((p) => [...p]);
  }
  set inTangents(v: unknown) {
    this._inTangents = pointList(v, 'inTangents');
  }
  get outTangents(): Vec[] {
    return this._outTangents.map((p) => [...p]);
  }
  set outTangents(v: unknown) {
    this._outTangents = pointList(v, 'outTangents');
  }
  get closed(): boolean {
    return this._closed;
  }
  set closed(v: unknown) {
    this._closed = Boolean(v);
  }
  get featherSegLocs(): unknown[] {
    return [...(this._feather['featherSegLocs'] ?? [])];
  }
  set featherSegLocs(v: unknown) {
    this._feather['featherSegLocs'] = Array.isArray(v) ? [...v] : [];
  }
  get featherRelSegLocs(): unknown[] {
    return [...(this._feather['featherRelSegLocs'] ?? [])];
  }
  set featherRelSegLocs(v: unknown) {
    this._feather['featherRelSegLocs'] = Array.isArray(v) ? [...v] : [];
  }
  get featherRadii(): unknown[] {
    return [...(this._feather['featherRadii'] ?? [])];
  }
  set featherRadii(v: unknown) {
    this._feather['featherRadii'] = Array.isArray(v) ? [...v] : [];
  }
  get featherInterps(): unknown[] {
    return [...(this._feather['featherInterps'] ?? [])];
  }
  set featherInterps(v: unknown) {
    this._feather['featherInterps'] = Array.isArray(v) ? [...v] : [];
  }
  get featherTensions(): unknown[] {
    return [...(this._feather['featherTensions'] ?? [])];
  }
  set featherTensions(v: unknown) {
    this._feather['featherTensions'] = Array.isArray(v) ? [...v] : [];
  }
  get featherTypes(): unknown[] {
    return [...(this._feather['featherTypes'] ?? [])];
  }
  set featherTypes(v: unknown) {
    this._feather['featherTypes'] = Array.isArray(v) ? [...v] : [];
  }
  get featherRelCornerAngles(): unknown[] {
    return [...(this._feather['featherRelCornerAngles'] ?? [])];
  }
  set featherRelCornerAngles(v: unknown) {
    this._feather['featherRelCornerAngles'] = Array.isArray(v) ? [...v] : [];
  }
  _clone(): ShapeApi {
    const s = new ShapeApi(this._host);
    s._vertices = this._vertices.map((p) => [...p]);
    s._inTangents = this._inTangents.map((p) => [...p]);
    s._outTangents = this._outTangents.map((p) => [...p]);
    s._closed = this._closed;
    for (const f of FEATHER) s._feather[f] = [...(this._feather[f] ?? [])];
    return s;
  }
  /** Plain data for logs, saves and comparisons. */
  _plain(): { v: Vec[]; i: Vec[]; o: Vec[]; closed: boolean } {
    return { v: this.vertices, i: this.inTangents, o: this.outTangents, closed: this._closed };
  }
}

/**
 * `new KeyframeEase(speed, influence)`. Influence outside 0.1..100 throws (0, 0.01 and 101 measured p04, with
 * this exact wording); speed is unbounded (-200 and 5000 accepted, measured).
 */
export class KeyframeEaseApi extends ApiObject {
  _speed = 0;
  _influence = 16.667;
  constructor(host: FakeAe, speed: unknown, influence: unknown) {
    super(host);
    const s = Number(speed);
    const inf = Number(influence);
    if (!Number.isFinite(s)) throw paramError('Constructor', 1, `Value ${String(speed)} is not a finite number.`);
    KeyframeEaseApi._check(inf, influence);
    this._speed = s;
    this._influence = inf;
  }
  static _check(inf: number, raw: unknown): void {
    if (!Number.isFinite(inf) || inf < 0.1 || inf > 100) {
      throw paramError('Constructor', 2, `Value ${String(raw)} out of range 0.1 to 100.`, 'influence-range');
    }
  }
  _path(): string {
    return 'KeyframeEase';
  }
  _className(): string {
    return 'KeyframeEase';
  }
  override _attrNames(): string[] {
    return ['speed', 'influence'];
  }
  get speed(): number {
    return this._speed;
  }
  set speed(v: unknown) {
    const s = Number(v);
    if (!Number.isFinite(s)) throw aeError(`Value ${String(v)} is not a finite number.`);
    this._speed = s;
  }
  get influence(): number {
    return this._influence;
  }
  set influence(v: unknown) {
    const inf = Number(v);
    KeyframeEaseApi._check(inf, v);
    this._influence = inf;
  }
}

/** A raw ease as the model stores it (influence may be 0 on keys AE switched to BEZIER itself, measured p04). */
export interface Ease {
  speed: number;
  influence: number;
}

/** `new MarkerValue(comment, chapter, url, frameTarget, cuePointName, params)`. */
export class MarkerValueApi extends ApiObject {
  _comment = '';
  _duration = 0;
  _chapter = '';
  _url = '';
  _frameTarget = '';
  _cuePointName = '';
  _eventCuePoint = true; // measured p49 marker_defaults
  _label = 0;
  _protectedRegion = false;
  _params: Record<string, string> = {};
  constructor(host: FakeAe, comment?: unknown, chapter?: unknown, url?: unknown, frameTarget?: unknown, cuePointName?: unknown, params?: unknown) {
    super(host);
    this._comment = comment === undefined ? '' : String(comment);
    if (chapter !== undefined) this._chapter = String(chapter);
    if (url !== undefined) this._url = String(url);
    if (frameTarget !== undefined) this._frameTarget = String(frameTarget);
    if (cuePointName !== undefined) this._cuePointName = String(cuePointName);
    if (params !== undefined && params !== null && typeof params === 'object') this.setParameters(params);
  }
  _path(): string {
    return 'MarkerValue';
  }
  _className(): string {
    return 'MarkerValue';
  }
  override _attrNames(): string[] {
    return ['comment', 'duration', 'chapter', 'url', 'frameTarget', 'cuePointName', 'eventCuePoint', 'label', 'protectedRegion'];
  }
  get comment(): string {
    return this._comment;
  }
  set comment(v: unknown) {
    this._comment = String(v);
  }
  get duration(): number {
    return this._duration;
  }
  set duration(v: unknown) {
    this._duration = Number(v);
  }
  get chapter(): string {
    return this._chapter;
  }
  set chapter(v: unknown) {
    this._chapter = String(v);
  }
  get url(): string {
    return this._url;
  }
  set url(v: unknown) {
    this._url = String(v);
  }
  get frameTarget(): string {
    return this._frameTarget;
  }
  set frameTarget(v: unknown) {
    this._frameTarget = String(v);
  }
  get cuePointName(): string {
    return this._cuePointName;
  }
  set cuePointName(v: unknown) {
    this._cuePointName = String(v);
  }
  get eventCuePoint(): boolean {
    return this._eventCuePoint;
  }
  set eventCuePoint(v: unknown) {
    this._eventCuePoint = Boolean(v);
  }
  get label(): number {
    return this._label;
  }
  set label(v: unknown) {
    this._label = Number(v);
  }
  get protectedRegion(): boolean {
    return this._protectedRegion;
  }
  set protectedRegion(v: unknown) {
    this._protectedRegion = Boolean(v);
  }
  getParameters(): Record<string, string> {
    return { ...this._params };
  }
  setParameters(obj: unknown): void {
    const out: Record<string, string> = {};
    if (obj && typeof obj === 'object') for (const k of Object.keys(obj)) out[k] = String((obj as Record<string, unknown>)[k]);
    this._params = out;
  }
  _clone(): MarkerValueApi {
    const m = new MarkerValueApi(this._host, this._comment);
    m._duration = this._duration;
    m._chapter = this._chapter;
    m._url = this._url;
    m._frameTarget = this._frameTarget;
    m._cuePointName = this._cuePointName;
    m._eventCuePoint = this._eventCuePoint;
    m._label = this._label;
    m._protectedRegion = this._protectedRegion;
    m._params = { ...this._params };
    return m;
  }
  _plain(): Record<string, unknown> {
    return { comment: this._comment, duration: this._duration, label: this._label, protectedRegion: this._protectedRegion, params: { ...this._params } };
  }
}

/**
 * `new ImportOptions(file)`. importAs defaults to FOOTAGE (3813, measured p11). canImportAs answers by the file's
 * importer family (SVG measured p11: FOOTAGE and COMP_CROPPED_LAYERS; raster stills FOOTAGE only; projects PROJECT),
 * and setting importAs to a type the file cannot take throws (likely: the scripting guide says a type canImportAs
 * accepts can be set, not measured otherwise).
 */
export class ImportOptionsApi extends ApiObject {
  _file: unknown = null;
  _importAs = ImportAsType['FOOTAGE'] as number;
  _sequence = false;
  _forceAlphabetical = false;
  constructor(host: FakeAe, file?: unknown) {
    super(host);
    if (file !== undefined) this._file = file;
  }
  _path(): string {
    return 'ImportOptions';
  }
  _className(): string {
    return 'ImportOptions';
  }
  /** The import types the current file offers, by name; null when no file is set. */
  _types(): string[] | null {
    const v = (this._file as { _vpath?: unknown } | null)?._vpath;
    return typeof v === 'string' ? importTypesFor(fileKindOf(v)) : null;
  }
  get file(): unknown {
    return this._file;
  }
  set file(v: unknown) {
    this._file = v;
  }
  get importAs(): number {
    return this._importAs;
  }
  set importAs(v: unknown) {
    const n = enumName(ImportAsType, v);
    if (n === null) throw paramError('importAs', 1, `Value ${String(v)} is not an ImportAsType.`);
    const types = this._types();
    if (types !== null && !types.includes(n)) throw aeError(`ImportOptions: the file can not be imported as ${n}.`, 'import-as-refused');
    this._importAs = v as number;
  }
  get sequence(): boolean {
    return this._sequence;
  }
  set sequence(v: unknown) {
    this._sequence = Boolean(v);
  }
  get forceAlphabetical(): boolean {
    return this._forceAlphabetical;
  }
  set forceAlphabetical(v: unknown) {
    this._forceAlphabetical = Boolean(v);
  }
  canImportAs(type: unknown): boolean {
    const n = enumName(ImportAsType, type);
    const types = this._types();
    return n !== null && types !== null && types.includes(n);
  }
}
