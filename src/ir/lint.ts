// Lint: what the schema cannot check (ARCHITECTURE.md section 3.5). Every rule emits a ReportItem; nothing throws on a bad
// document. Codes (documented in docs/report-codes.md):
//
//   IR_DUPLICATE_ID       an id used twice in its scope (layers within a comp; items and masks within a layer; folders, footage,
//                         comps, fonts and assets within their lists)
//   IR_DANGLING_REF       parent, helperOf, matte.source, crop.matteLayer or a Set Matte source that names no layer in the same
//                         comp; a footage, comp, folder, font or asset reference that resolves to nothing
//   IR_REF_CYCLE          a parent chain, folder chain or precomp graph that loops
//   IR_MATTE_ORDER        a track matte that is not above its consumer (layers[0] is the top)
//   IR_KEY_ORDER          keyframe times not strictly ascending
//   IR_KEY_EMPTY          a keyed track with no keys (sampleTrack and the planner throw on one, and it says nothing a static value would not)
//   KEY_OUTSIDE_COMP      keys before frame 0 or after the comp's last frame (warn; a key exactly at durationFrames is allowed, P2-21)
//   IR_TRACK_UNMAPPED     a keyed track at a pointer that names no After Effects property, so the build has nowhere to write it
//   IR_TRACK_NOT_KEYABLE  a keyed track on a property matchnames.json says cannot take keys
//   IR_VALUE_RANGE        a key value outside the property's AE range (the build refuses the same value; lint says so at motion time), a time remap outside its nested comp (L-37), or a comp of no size
//   OPACITY_INERT         keyed opacity on a layer that renders nothing, a guide handle left unpromoted or a null (warn)
//   SPATIAL_SPEED_NEGATIVE a negative speed on a spatial property: AE clamps it to 0 (warn, measured p04)
//   IR_HANDLE_RANGE       a cubic handle whose x is outside [0, 1]
//   IR_PATH_LENGTHS       a BezierPath whose v, i and o lengths differ
//   IR_PATH_TOO_SHORT     a BezierPath with fewer than two vertices
//   IR_PATH_VERTEX_COUNT  animated path keys whose vertex counts differ (the morph helper of 7.4 equalizes them)
//   IR_NAN                a number that is NaN or infinite anywhere in the document
//   IR_TEXT_RUN_RANGE     a run outside the string or spanning the final '\r'
//   IR_GROUP_ORDER        indexed matchName siblings (Dash 1, Dash 2, ...) in an `extra` tree out of insertion order
//   IR_MASK_MODES         a mask list derived from fill geometry without the ADD and SUBTRACT modes of section 10.11
//   IR_INFLUENCE_RANGE    an ae ease influence outside [0.1, 100] (AE rejects 0, 0.01 and 101, measured p04)
//   IR_EASE_ARITY         an ae ease list whose length is not the property's arity (section 6.5)
//   IR_LOTTIE_UNSUPPORTED (profile lottie-safe) a feature the Lottie projection cannot carry
//   TEXT_ANCHOR_LOCKED    keys on a text layer's anchor (importer-owned pivot, section 3.1)
//   TEXT_HOLD_ONLY        a text document key that is not a hold key (AE allows HOLD only on TEXT_DOCUMENT, measured p04)
//   KEY_NO_EASE           a key with neither handles nor an ae block (compileAe fills them before a build)
//   FLIP_SIGN_CHANGED     a scale key that changes the sign of an axis (warn)
//   TRACK_UNBAKED         a track aeb motion unbake left: the build would ship its two end keys joined by a straight line (warn)
//   PRECOMP_RUNS_OUT      a precomp layer that runs past the end of its comp, so the frames after it are blank (warn)
//   AABB_UNCHECKED        a Figma-sourced layer whose box or whose Figma box could not be compared (info)
//   AABB_MISMATCH         the comp-space box differs from origin.figma.absoluteBoundingBox: warn above 0.05 px, error above 0.5 px
//   IR_EMITTER_MARK       an identity token line (TOKEN_HEAD of ids.ts) at the head of a layer, comp or folder comment, or a frame-0
//                         marker whose comment is 'aeb': both are emitter-only (section 11.2), toBuildDoc writes them

import type {
  AeirProject,
  Animated,
  BezierPath,
  Comp,
  Keyframe,
  Layer,
  Mask,
  PrecompLayer,
  PropertyGroup,
  RawProperty,
  ReportItem,
  ShapeGroup,
  ShapeItem,
  TextDocument,
  Vec2,
} from './types.ts';
import { lookup } from '../ae/matchnames.ts';
import { qualifyPointer, toMatchPath } from '../ae/typed-map.ts';
import { sampleTrack } from '../shared/bounds.ts';
import { defaultArity, type ArityResolver } from './arity.ts';
import { TOKEN_HEAD } from './ids.ts';
import { escapePointer } from './walk.ts';
import enums from './enums.json' with { type: 'json' };

export type LintProfile = 'ae' | 'lottie-safe';
export interface LintOptions {
  /** Ease arity per layer-relative property pointer; defaults to the measured matchnames table with the built-in fallback (arity.ts). */
  arity?: ArityResolver;
  /** ReportItem.stage; defaults to 'validate'. */
  stage?: string;
}

type Level = ReportItem['level'];

// Properties under which no animated property of the typed model lives.
const SCAN_STOP = new Set(['origin', 'extra', 'ae', 'authored', 'baked', 'place', 'crop', 'createdBy', 'matte', 'squircle', 'stops', 'markers', 'styles', 'keys', 'k']);

const AABB_WARN_PX = 0.05;
const AABB_ERROR_PX = 0.5;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isBezierPath(value: unknown): value is BezierPath {
  return isRecord(value) && Array.isArray(value.v) && Array.isArray(value.i) && Array.isArray(value.o) && typeof value.closed === 'boolean';
}

function isTextDocument(value: unknown): value is TextDocument {
  return isRecord(value) && typeof value.text === 'string' && Array.isArray(value.runs);
}

function isKeyed<T>(value: Animated<T>): value is Extract<Animated<T>, { keys: Keyframe<T>[] }> {
  return Array.isArray((value as { keys?: unknown }).keys);
}

function isAnimated(value: unknown): value is Animated<unknown> {
  return isRecord(value) && (Array.isArray(value.keys) || 'k' in value);
}

/**
 * The static value of an animated property, or undefined when it carries keys. The AABB cross-check compares the imported rest
 * geometry with Figma; a keyed transform or shape parameter means a motion pass moved it and the layer is reported unchecked.
 */
function staticValue<T>(value: Animated<T>): T | undefined {
  if (isKeyed(value)) return undefined;
  return (value as { k: T }).k;
}

class Linter {
  readonly items: ReportItem[] = [];
  readonly stage: string;
  readonly arity: ArityResolver;
  readonly profile: LintProfile;
  fromAe = false; // the document came back from After Effects

  constructor(profile: LintProfile, opts: LintOptions) {
    this.profile = profile;
    this.stage = opts.stage ?? 'validate';
    this.arity = opts.arity ?? defaultArity;
  }

  report(level: Level, code: string, at: string, message: string, data?: unknown): void {
    const item: ReportItem = { level, code, stage: this.stage, at, message };
    if (data !== undefined) item.data = data;
    this.items.push(item);
  }

  // ----------------------------------------------------------------------------------------------- whole-document scans

  checkNumbers(doc: AeirProject): void {
    const stack: { node: unknown; pointer: string }[] = [{ node: doc, pointer: '' }];
    while (stack.length > 0) {
      const { node, pointer } = stack.pop() as { node: unknown; pointer: string };
      if (typeof node === 'number') {
        if (!Number.isFinite(node)) this.report('error', 'IR_NAN', pointer, `${pointer}: ${String(node)} is not a finite number`);
      } else if (Array.isArray(node)) {
        for (let i = node.length - 1; i >= 0; i--) stack.push({ node: node[i], pointer: `${pointer}/${i}` });
      } else if (isRecord(node)) {
        for (const key of Object.keys(node)) stack.push({ node: node[key], pointer: `${pointer}/${escapePointer(key)}` });
      }
    }
  }

  uniqueIds(list: { id: string }[], pointer: string, scope: string): Set<string> {
    const seen = new Set<string>();
    list.forEach((entry, i) => {
      if (seen.has(entry.id)) this.report('error', 'IR_DUPLICATE_ID', `${pointer}/${i}`, `${scope}: id "${entry.id}" is used twice`);
      seen.add(entry.id);
    });
    return seen;
  }

  checkProject(doc: AeirProject): void {
    const folderIds = this.uniqueIds(doc.folders, '/folders', 'folders');
    const footageIds = this.uniqueIds(doc.footage, '/footage', 'footage');
    const compIds = this.uniqueIds(doc.comps, '/comps', 'comps');
    this.uniqueIds(doc.fonts, '/fonts', 'fonts');
    const assetIds = this.uniqueIds(doc.assets, '/assets', 'assets');

    const folderById = new Map(doc.folders.map((f) => [f.id, f]));
    doc.folders.forEach((folder, i) => {
      if (folder.parent !== undefined && !folderIds.has(folder.parent)) {
        this.report('error', 'IR_DANGLING_REF', `/folders/${i}/parent`, `folder "${folder.name}" names a missing parent folder "${folder.parent}"`);
      }
      const seen = new Set<string>([folder.id]);
      let cursor = folder.parent !== undefined ? folderById.get(folder.parent) : undefined;
      while (cursor !== undefined) {
        if (seen.has(cursor.id)) {
          this.report('error', 'IR_REF_CYCLE', `/folders/${i}/parent`, `folder "${folder.name}" is inside itself`);
          break;
        }
        seen.add(cursor.id);
        cursor = cursor.parent !== undefined ? folderById.get(cursor.parent) : undefined;
      }
    });
    doc.footage.forEach((footage, i) => {
      if (footage.folder !== undefined && !folderIds.has(footage.folder)) {
        this.report('error', 'IR_DANGLING_REF', `/footage/${i}/folder`, `footage "${footage.name}" names a missing folder "${footage.folder}"`);
      }
      if (footage.source.kind === 'file' && !assetIds.has(footage.source.asset)) {
        this.report('error', 'IR_DANGLING_REF', `/footage/${i}/source/asset`, `footage "${footage.name}" names a missing asset "${footage.source.asset}"`);
      }
    });
    doc.comps.forEach((comp, i) => {
      if (comp.folder !== undefined && !folderIds.has(comp.folder)) {
        this.report('error', 'IR_DANGLING_REF', `/comps/${i}/folder`, `comp "${comp.name}" names a missing folder "${comp.folder}"`);
      }
    });

    // Precomp graph: every precomp layer's comp must exist and the graph must be acyclic.
    const edges = new Map<string, string[]>();
    doc.comps.forEach((comp, i) => {
      const targets: string[] = [];
      comp.layers.forEach((layer, j) => {
        if (layer.kind !== 'precomp') return;
        if (!compIds.has(layer.comp)) {
          this.report('error', 'IR_DANGLING_REF', `/comps/${i}/layers/${j}/comp`, `precomp layer "${layer.name}" names a missing comp "${layer.comp}"`);
        } else {
          targets.push(layer.comp);
        }
      });
      edges.set(comp.id, targets);
    });
    const state = new Map<string, 'visiting' | 'done'>();
    const visit = (id: string, path: string[]): void => {
      const s = state.get(id);
      if (s === 'done') return;
      if (s === 'visiting') {
        const index = doc.comps.findIndex((c) => c.id === id);
        this.report('error', 'IR_REF_CYCLE', `/comps/${index}`, `precomp cycle: ${[...path, id].join(' -> ')}`);
        return;
      }
      state.set(id, 'visiting');
      for (const next of edges.get(id) ?? []) visit(next, [...path, id]);
      state.set(id, 'done');
    };
    for (const comp of doc.comps) visit(comp.id, []);

    const footageById = new Map(doc.footage.map((f) => [f.id, f]));
    const compById = new Map(doc.comps.map((c) => [c.id, c]));
    const fontIds = new Set(doc.fonts.map((f) => f.id));
    this.fromAe = doc.meta.source.kind === 'ae';
    doc.comps.forEach((comp, i) => this.checkComp(doc, comp, `/comps/${i}`, { footageIds, footageById, compById, fontIds }));
  }

  // ----------------------------------------------------------------------------------------------- per comp

  checkComp(
    doc: AeirProject,
    comp: Comp,
    pointer: string,
    refs: { footageIds: Set<string>; footageById: Map<string, AeirProject['footage'][number]>; compById: Map<string, Comp>; fontIds: Set<string> },
  ): void {
    for (const side of ['width', 'height'] as const) {
      if (comp[side] <= 0) this.report('error', 'IR_VALUE_RANGE', `${pointer}/${side}`, `comp "${comp.name}": its ${side} is ${comp[side]}, and a comp needs a size above 0`);
    }
    const layerIds = this.uniqueIds(comp.layers, `${pointer}/layers`, `comp "${comp.name}"`);
    const indexById = new Map<string, number>();
    comp.layers.forEach((layer, j) => {
      if (!indexById.has(layer.id)) indexById.set(layer.id, j);
    });

    comp.layers.forEach((layer, j) => {
      const lp = `${pointer}/layers/${j}`;
      const name = `layer "${layer.name}"`;
      const needLayer = (field: string, id: string | undefined, label: string): void => {
        if (id === undefined) return;
        if (!layerIds.has(id)) this.report('error', 'IR_DANGLING_REF', `${lp}/${field}`, `${name}: ${label} "${id}" is not a layer of comp "${comp.name}"`);
        else if (id === layer.id) this.report('error', 'IR_DANGLING_REF', `${lp}/${field}`, `${name}: ${label} points at the layer itself`);
      };
      needLayer('parent', layer.parent, 'parent');
      needLayer('helperOf', layer.helperOf, 'helperOf');
      if (layer.matte !== undefined) {
        needLayer('matte/source', layer.matte.source, 'matte source');
        const matteIndex = indexById.get(layer.matte.source);
        // AE takes a matte at any place in the stack since 23.0, and a document read back from it says where a human put one (P3-16)
        if (matteIndex !== undefined && layer.matte.source !== layer.id && matteIndex >= j && !this.fromAe) {
          this.report('error', 'IR_MATTE_ORDER', `${lp}/matte/source`, `${name}: its matte "${layer.matte.source}" must sit above it in the stack`);
        }
      }
      if (layer.kind === 'footage' && layer.crop?.matteLayer !== undefined) needLayer('crop/matteLayer', layer.crop.matteLayer, 'crop matte');
      layer.effects.forEach((effect, k) => {
        // AE points a Set Matte at its own layer when the layer it read is deleted (kitchen fixture, real AE): that is what it holds, and nothing to refuse (P3-36)
        if (effect.kind === 'setMatte' && !(this.fromAe && effect.source === layer.id)) needLayer(`effects/${k}/source`, effect.source, 'Set Matte source');
      });
      if ((layer.kind === 'footage' || layer.kind === 'solid' || layer.kind === 'adjustment') && !refs.footageIds.has(layer.footage)) {
        this.report('error', 'IR_DANGLING_REF', `${lp}/footage`, `${name} names a missing footage "${layer.footage}"`);
      }

      // Parent chain cycles.
      const seen = new Set<string>([layer.id]);
      let cursor = layer.parent;
      while (cursor !== undefined) {
        if (seen.has(cursor)) {
          if (cursor !== layer.id || layer.parent !== layer.id) this.report('error', 'IR_REF_CYCLE', `${lp}/parent`, `${name}: parent chain loops through "${cursor}"`);
          break;
        }
        seen.add(cursor);
        const idx = indexById.get(cursor);
        cursor = idx === undefined ? undefined : comp.layers[idx]?.parent;
      }

      this.checkLayer(layer, lp, refs.fontIds, comp);
      if (layer.origin?.figma !== undefined) this.checkAabb(doc, comp, layer, lp, indexById, refs);
      this.checkPrecompEnd(comp, layer, lp, refs.compById);
    });
  }

  // ----------------------------------------------------------------------------------------------- per layer

  checkLayer(layer: Layer, lp: string, fontIds: Set<string>, comp: Comp): void {
    const name = `layer "${layer.name}"`;

    if (layer.kind === 'text') {
      if (isKeyed(layer.transform.anchor)) {
        this.report('error', 'TEXT_ANCHOR_LOCKED', `${lp}/transform/anchor`, `${name}: a text layer's anchor is importer-owned and takes no keys`);
      }
      if (layer.kind === 'text' && isKeyed(layer.doc)) {
        layer.doc.keys.forEach((key, i) => {
          const held = key.hold === true || (key.ae !== undefined && key.ae.interpIn === 'HOLD' && key.ae.interpOut === 'HOLD');
          if (!held) this.report('error', 'TEXT_HOLD_ONLY', `${lp}/doc/keys/${i}`, `${name}: text document keys must be hold keys`);
        });
      }
    }

    // AE parenting never passes opacity on, and neither a guide nor a null draws anything to fade.
    if (isKeyed(layer.opacity) && (layer.ae.guide === true || layer.kind === 'null')) {
      this.report('warn', 'OPACITY_INERT', `${lp}/opacity`, `${name}: this ${layer.kind === 'null' ? 'null' : 'guide'} draws nothing, so its opacity keys fade nothing; opacity on a group handle isolates it unless isolate(false) said not to`);
    }

    this.checkMaskModes(layer, lp);
    if (layer.extra !== undefined && !this.fromAe) layer.extra.forEach((group, i) => this.checkGroupOrder(group, `${lp}/extra/${i}`));

    // Every animated property of the typed model, by layer-relative pointer.
    this.scanAnimated(layer, '', (value, rel) => this.checkProperty(layer, lp, rel, value, fontIds, comp));

    // Static paths outside animated properties.
    if (layer.kind === 'footage' && layer.crop?.maskPath !== undefined) this.checkPath(layer.crop.maskPath, `${lp}/crop/maskPath`);
    if (layer.kind === 'shape') this.scanSquircles(layer.contents, `${lp}/contents`);

    if (this.profile === 'lottie-safe') this.checkLottieSafe(layer, lp);
  }

  scanSquircles(items: ShapeItem[], pointer: string): void {
    items.forEach((item, i) => {
      if (item.kind === 'group') this.scanSquircles(item.items, `${pointer}/${i}/items`);
    });
  }

  scanAnimated(node: unknown, rel: string, cb: (value: Animated<unknown>, rel: string) => void, depth = 0): void {
    if (depth > 256) return;
    if (Array.isArray(node)) {
      node.forEach((child, i) => this.scanAnimated(child, `${rel}/${i}`, cb, depth + 1));
      return;
    }
    if (!isRecord(node)) return;
    for (const [key, value] of Object.entries(node)) {
      if (SCAN_STOP.has(key)) continue;
      const childRel = `${rel}/${escapePointer(key)}`;
      if (isAnimated(value)) cb(value, childRel);
      else if (typeof value === 'object' && value !== null) this.scanAnimated(value, childRel, cb, depth + 1);
    }
  }

  checkProperty(layer: Layer, lp: string, rel: string, value: Animated<unknown>, fontIds: Set<string>, comp: Comp): void {
    const pointer = `${lp}${rel}`;
    const name = `layer "${layer.name}"`;
    if (!isKeyed(value)) {
      const k = (value as { k: unknown }).k;
      if (isBezierPath(k)) this.checkPath(k, `${pointer}/k`);
      if (isTextDocument(k)) this.checkTextDocument(k, `${pointer}/k`, name, fontIds);
      return;
    }
    const keys = value.keys;
    if (keys.length === 0) {
      this.report('error', 'IR_KEY_EMPTY', pointer, `${name}: a keyed track with no keys; a track with nothing to say is a static value`);
      return;
    }
    if (value.unbaked !== undefined) {
      this.report('warn', 'TRACK_UNBAKED', pointer, `${name}: ${rel} was unbaked and not baked again, so a build writes its ${value.unbaked.kind} as its end keys and a straight line; run aeb motion bake <ir> -o <ir>`);
    }
    const isText = rel === '/doc';
    const arity = isText ? 0 : this.arity(rel, layer);
    this.checkTrack(layer, rel, pointer, keys, comp);
    let vertexCount: number | undefined;
    keys.forEach((key, i) => {
      const kp = `${pointer}/keys/${i}`;
      const previous = i > 0 ? keys[i - 1] : undefined;
      if (previous !== undefined && !(key.t > previous.t)) {
        this.report('error', 'IR_KEY_ORDER', kp, `${name}: key ${i} at frame ${key.t} does not follow key ${i - 1} at frame ${previous.t}`);
      }
      for (const side of ['easeOut', 'easeIn'] as const) {
        const handle = key[side];
        if (handle === undefined) continue;
        const xs = Array.isArray(handle.x) ? handle.x : [handle.x];
        if (xs.some((x) => !(x >= 0 && x <= 1))) {
          this.report('error', 'IR_HANDLE_RANGE', `${kp}/${side}/x`, `${name}: handle x must be within [0, 1], got ${JSON.stringify(handle.x)}`);
        }
      }
      if (!isText && keys.length > 1 && key.ae === undefined && key.hold !== true && key.easeIn === undefined && key.easeOut === undefined) {
        this.report('error', 'KEY_NO_EASE', kp, `${name}: key ${i} has neither handles nor an ae block (compileAe writes one)`);
      }
      if (key.ae !== undefined) {
        for (const side of ['easeIn', 'easeOut'] as const) {
          const list = key.ae[side];
          list.forEach((ease, e) => {
            // AE itself reads 0 on a side a human made BEZIER on a LINEAR key (p42 on_linear_key), so what it holds is no refusal on a document read back from it
            if (!(ease.influence >= 0.1 && ease.influence <= 100) && !(this.fromAe && ease.influence === 0)) {
              this.report('error', 'IR_INFLUENCE_RANGE', `${kp}/ae/${side}/${e}/influence`, `${name}: influence ${ease.influence} is outside [0.1, 100]`);
            }
          });
          if (arity !== undefined && arity > 0 && list.length !== arity) {
            this.report('error', 'IR_EASE_ARITY', `${kp}/ae/${side}`, `${name}: ${rel} takes ${arity} ease value(s) per side, got ${list.length}`, { arity, got: list.length });
          }
        }
      }
      if (isBezierPath(key.v)) {
        this.checkPath(key.v, `${kp}/v`);
        const n = key.v.v.length;
        if (vertexCount === undefined) vertexCount = n;
        else if (n !== vertexCount && !this.fromAe) {
          this.report('error', 'IR_PATH_VERTEX_COUNT', `${kp}/v`, `${name}: path key ${i} has ${n} vertices, key 0 has ${vertexCount} (equalize with the morph helper)`);
        }
      }
      if (isTextDocument(key.v)) this.checkTextDocument(key.v, `${kp}/v`, name, fontIds);
    });
    if (rel === '/transform/scale' || rel.endsWith('/transform/scale') || rel.endsWith('/props/scale')) this.checkScaleFlip(keys as Keyframe<Vec2>[], pointer, name);
  }

  /** What the build would otherwise reach and fail on, or silently not do, for one keyed track. */
  checkTrack(layer: Layer, rel: string, pointer: string, keys: Keyframe<unknown>[], comp: Comp): void {
    const name = `layer "${layer.name}"`;
    // a roving key's t is advisory (AE assigns it, measured p04)
    const outside = keys.filter((key) => key.ae?.roving !== true && (key.t < 0 || key.t > comp.durationFrames));
    if (outside.length > 0) {
      this.report('warn', 'KEY_OUTSIDE_COMP', pointer, `${name}: ${outside.length} key(s) lie outside comp "${comp.name}", frames 0 to ${comp.durationFrames} (first at frame ${(outside[0] as Keyframe<unknown>).t}); the comp never plays them`, { frames: outside.map((key) => key.t) });
    }
    // a raw effect's parameters are matchName trees of their own, the typed map has no row to judge them by
    if (/^\/effects\/\d+\/params\//.test(rel)) return;
    let mn: string;
    try {
      const path = toMatchPath(qualifyPointer(layer as never, rel));
      mn = (path[path.length - 1] as string).replace(/:\d+$/, '');
    } catch {
      this.report('error', 'IR_TRACK_UNMAPPED', pointer, `${name}: ${rel} names no After Effects property, so keys there have nowhere to go`);
      return;
    }
    const row = lookup(mn);
    if (row === undefined) {
      this.report('error', 'IR_TRACK_UNMAPPED', pointer, `${name}: ${rel} maps to ${mn}, which src/ae/matchnames.json does not list`);
      return;
    }
    if (row.keyable === false) {
      this.report('error', 'IR_TRACK_NOT_KEYABLE', pointer, `${name}: ${mn} cannot take keys`);
      return;
    }
    if (row.type === 'TwoDSpatial' || row.type === 'ThreeDSpatial') {
      const k = keys.findIndex((key) => [...(key.ae?.easeIn ?? []), ...(key.ae?.easeOut ?? [])].some((ease) => ease.speed < 0));
      if (k !== -1) this.report('warn', 'SPATIAL_SPEED_NEGATIVE', `${pointer}/keys/${k}`, `${name}: a negative speed on ${mn}; After Effects clamps it to 0 (measured p04), so the segment will not read back`);
    }
    // effects (0..1 in the IR, 0..255 in AE), time remap (frames, seconds) and colors are in other units than the row's range
    const range = (row as { range?: [number | null, number | null] | null }).range;
    if (!Array.isArray(range) || rel.startsWith('/effects/') || rel === '/timeRemap' || row.type === 'Color') return;
    const [lo, hi] = range;
    const beyond = (x: unknown): boolean => typeof x === 'number' && ((lo !== null && x < lo - 1e-9) || (hi !== null && x > hi + 1e-9));
    const k = keys.findIndex((key) => (Array.isArray(key.v) ? key.v.some(beyond) : beyond(key.v)));
    if (k !== -1) {
      this.report('error', 'IR_VALUE_RANGE', `${pointer}/keys/${k}`, `${name}: key ${k} of ${mn} is ${JSON.stringify((keys[k] as Keyframe<unknown>).v)}, outside After Effects' range [${lo ?? '-inf'}, ${hi ?? 'inf'}] (src/ae/matchnames.json); a baked spring or overshoot is the usual way here`, { range });
    }
  }

  checkScaleFlip(keys: Keyframe<Vec2>[], pointer: string, name: string): void {
    const sign: number[] = [];
    keys.forEach((key, i) => {
      if (!Array.isArray(key.v)) return;
      key.v.forEach((v, axis) => {
        const was = sign[axis];
        if (v === 0) return; // a key on zero is the way through, not a sign: the next non-zero key says whether it flipped
        if (was !== undefined && was !== Math.sign(v)) {
          this.report('warn', 'FLIP_SIGN_CHANGED', `${pointer}/keys/${i}`, `${name}: scale key ${i} flips the ${axis === 0 ? 'x' : 'y'} axis (to ${v})`);
        }
        sign[axis] = Math.sign(v);
      });
    });
  }

  checkPath(path: BezierPath, pointer: string): void {
    if (path.v.length !== path.i.length || path.v.length !== path.o.length) {
      this.report('error', 'IR_PATH_LENGTHS', pointer, `path has ${path.v.length} vertices, ${path.i.length} in-tangents and ${path.o.length} out-tangents`);
    }
    if (path.v.length < 2 && !this.fromAe) this.report('error', 'IR_PATH_TOO_SHORT', pointer, `path has ${path.v.length} vertex(es); two is the minimum`);
  }

  checkTextDocument(doc: TextDocument, pointer: string, name: string, fontIds: Set<string>): void {
    if (!fontIds.has(doc.font)) this.report('error', 'IR_DANGLING_REF', `${pointer}/font`, `${name} names a missing font "${doc.font}"`);
    const length = doc.text.length;
    const lastAllowed = doc.text.endsWith('\r') ? length - 1 : length;
    doc.runs.forEach((run, i) => {
      if (run.font !== undefined && !fontIds.has(run.font)) this.report('error', 'IR_DANGLING_REF', `${pointer}/runs/${i}/font`, `${name} run ${i} names a missing font "${run.font}"`);
      if (!(run.start >= 0 && run.start < run.end && run.end <= length)) {
        this.report('error', 'IR_TEXT_RUN_RANGE', `${pointer}/runs/${i}`, `${name}: run ${i} [${run.start}, ${run.end}) is outside the ${length}-character string`);
      } else if (run.end > lastAllowed) {
        this.report('error', 'IR_TEXT_RUN_RANGE', `${pointer}/runs/${i}`, `${name}: run ${i} spans the final paragraph break`);
      }
    });
  }

  checkMaskModes(layer: Layer, lp: string): void {
    const derived = layer.masks.map((mask, i) => ({ mask, i })).filter(({ mask }) => mask.derivedFrom === 'fillGeometry');
    if (derived.length === 0) return;
    const helper = layer.origin?.figma?.strokeTrick === 'helper';
    const bad = (mask: Mask, i: number, why: string): void =>
      this.report('error', 'IR_MASK_MODES', `${lp}/masks/${i}`, `layer "${layer.name}": mask "${mask.name}" ${why}`);
    if (helper) {
      // OUTSIDE stroke helper (10.11): every subpath ADD, outermost ones inverted, holes not inverted.
      derived.forEach(({ mask, i }) => {
        if (mask.mode !== 'ADD') bad(mask, i, `on an outside-stroke helper must be ADD, got ${mask.mode}`);
      });
      if (!derived.some(({ mask }) => mask.inverted)) {
        const first = derived[0] as { mask: Mask; i: number };
        bad(first.mask, first.i, 'list on an outside-stroke helper has no inverted outer subpath');
      }
      return;
    }
    // INSIDE stroke clip (10.11): outer subpaths ADD, holes SUBTRACT, the first mask the outer ADD.
    derived.forEach(({ mask, i }) => {
      if (mask.mode !== 'ADD' && mask.mode !== 'SUBTRACT') bad(mask, i, `derived from fill geometry must be ADD or SUBTRACT, got ${mask.mode}`);
    });
    const first = derived[0] as { mask: Mask; i: number };
    if (first.mask.mode !== 'ADD' || first.mask.inverted) bad(first.mask, first.i, 'is the first subpath and must be a non-inverted ADD');
  }

  checkGroupOrder(group: PropertyGroup | RawProperty, pointer: string): void {
    if (!('children' in group)) return;
    const lastIndexByBase = new Map<string, number>();
    group.children.forEach((child, i) => {
      const match = /^(.*?)[ _-]?(\d+)$/.exec(child.mn);
      if (match !== null) {
        const base = match[1] as string;
        const n = Number(match[2]);
        const last = lastIndexByBase.get(base);
        if (last !== undefined && n <= last) {
          this.report('error', 'IR_GROUP_ORDER', `${pointer}/children/${i}`, `"${child.mn}" follows "${base} ${last}"; indexed groups must be in insertion order`);
        }
        lastIndexByBase.set(base, n);
      }
      if ('children' in child) this.checkGroupOrder(child, `${pointer}/children/${i}`);
    });
  }

  checkLottieSafe(layer: Layer, lp: string): void {
    const loss = (at: string, what: string): void => this.report('loss', 'IR_LOTTIE_UNSUPPORTED', at, `layer "${layer.name}": ${what}`);
    const lottieBlend = new Map(enums.blendingMode.map((row) => [row.ae, row.lottie]));
    // a shape layer in Stencil Alpha is projected as the layers under it in a precomp masked by its outline (lottie/project.ts)
    const stencil = layer.blend === 'STENCIL_ALPHA' && layer.kind === 'shape';
    if (lottieBlend.get(layer.blend) === null && !stencil) loss(`${lp}/blend`, `blend mode ${layer.blend} has no Lottie bm`);
    if (lottieBlend.get(layer.blend) === undefined) loss(`${lp}/blend`, `blend mode ${layer.blend} is not an AE BlendingMode name`);
    if (layer.styles.length > 0) loss(`${lp}/styles`, 'layer styles are not projected');
    if (layer.extra !== undefined && layer.extra.length > 0) loss(`${lp}/extra`, 'raw matchName trees are not projected');
    layer.effects.forEach((effect, i) => {
      if (effect.kind === 'raw' || effect.kind === 'setMatte' || effect.kind === 'motionTile') loss(`${lp}/effects/${i}`, `effect ${effect.kind} is not projected`);
    });
    if (layer.kind === 'shape') {
      const scanItems = (items: ShapeItem[], pointer: string): void => {
        items.forEach((item, i) => {
          if (item.blend !== undefined && lottieBlend.get(item.blend) === null) loss(`${pointer}/${i}/blend`, `item blend mode ${item.blend} has no Lottie bm`);
          if (item.kind === 'group') scanItems(item.items, `${pointer}/${i}/items`);
        });
      };
      scanItems(layer.contents, `${lp}/contents`);
    }
    this.scanAnimated(layer, '', (value, rel) => {
      if (typeof (value as { expression?: unknown }).expression === 'string') loss(`${lp}${rel}/expression`, 'expressions are not projected');
    });
  }

  /** Past its comp's end a precomp draws nothing, with no error anywhere in AE. A time remap chooses its own frames, and a reversed layer plays from the comp's end. */
  checkPrecompEnd(comp: Comp, layer: Layer, lp: string, compById: Map<string, Comp>): void {
    if (layer.kind !== 'precomp') return;
    const nested = compById.get(layer.comp);
    if (nested === undefined) return;
    if (layer.timeRemap !== undefined) {
      this.checkRemapEnd(comp, layer, nested, lp);
      return;
    }
    if ((layer.stretch ?? 100) <= 0) return;
    const end = layer.startTime + nested.durationFrames * (comp.fps / nested.fps) * ((layer.stretch ?? 100) / 100);
    if (layer.outPoint <= end + 1e-6) return;
    this.report('warn', 'PRECOMP_RUNS_OUT', lp, `layer "${layer.name}" runs to frame ${layer.outPoint} of comp ${comp.name}, and comp ${nested.name} ends at frame ${end} of it: everything inside goes blank there; lengthen ${nested.name}, or end the layer`);
  }

  /**
   * The whole frames the layer draws on which a remap's curve asks for the end or past it, read between the keys: an overshoot's keys sit
   * in range and its curve does not, and no key says so (L-66). A hold has no curve. Below 0 is left out: no run has read what that draws.
   */
  remapPastEnd(comp: Comp, layer: PrecompLayer, remap: Animated<number>, end: number): { from: number; to: number; peak: number } | null {
    if (!('keys' in remap)) return null;
    let past: { from: number; to: number; peak: number } | null = null;
    remap.keys.forEach((a, i) => {
      const b = remap.keys[i + 1];
      if (b === undefined) return;
      for (let f = Math.max(Math.ceil(a.t), Math.ceil(layer.inPoint)); f <= b.t && f < layer.outPoint; f++) {
        const v = sampleTrack(remap, f, comp.fps);
        if (v >= end - 1e-6) past = { from: past?.from ?? f, to: f, peak: Math.max(past?.peak ?? v, v) };
      }
    });
    return past;
  }

  /**
   * A time remap chooses its own frames. After Effects holds it to 0 through the nested comp's length, both ends included, and a value
   * outside that fails the layer in the run (L-37). The end itself is accepted and draws nothing, the same blank as a layer running
   * past its comp, so the last frame with a picture is one before the end (L-35). A curve can get there with no key on it (L-66).
   */
  checkRemapEnd(comp: Comp, layer: PrecompLayer, nested: Comp, lp: string): void {
    if (this.fromAe) return; // AE keeps a key past a comp a human shortened, and reads it clamped (p50, P3-38): that is its value and no refusal
    const remap = layer.timeRemap as Animated<number>;
    const end = nested.durationFrames;
    const keys = 'keys' in remap ? remap.keys : [{ t: layer.inPoint, v: remap.k }];
    const off = keys.findIndex((k) => k.v < -1e-9 || k.v > end + 1e-9);
    if (off !== -1) {
      const at = 'keys' in remap ? `${lp}/timeRemap/keys/${off}` : `${lp}/timeRemap`;
      const held = (keys[off] as { v: number }).v;
      this.report('error', 'IR_VALUE_RANGE', at, `layer "${layer.name}": its time remap holds frame ${held} of comp ${nested.name}, outside the 0 to ${end} After Effects accepts, so the layer would fail in the run; ${held < 0 ? 'raise the key to 0 or above' : `lower the key, or lengthen ${nested.name}`}`, { range: [0, end] });
      return;
    }
    const curve = this.remapPastEnd(comp, layer, remap, end);
    const j = keys.findIndex((k) => k.v >= end - 1e-6);
    if (j < 0) {
      if (curve === null) return;
      const peak = Math.round(curve.peak * 1000) / 1000;
      this.report('warn', 'PRECOMP_RUNS_OUT', lp, `layer "${layer.name}": its time remap's keys sit inside comp ${nested.name}, and its ease carries the curve between them to frame ${peak}, past the end at frame ${end}, so everything inside goes blank from about frame ${curve.from} to about frame ${curve.to} of comp ${comp.name}: the last frame with a picture is ${end - 1}; use an ease that does not overshoot, or lengthen ${nested.name}`, { frame: curve.from, remap: peak, end });
      return;
    }
    const b = keys[j] as { t: number; v: number };
    const a = keys[j - 1] as ({ t: number; v: number; hold?: boolean } | undefined);
    // before the first key the remap holds it; on a ramp the frame is where a straight line crosses, and an ease moves that a little
    const ramp = a === undefined ? layer.inPoint : a.hold === true || b.v === a.v ? b.t : Math.ceil(a.t + ((end - a.v) / (b.v - a.v)) * (b.t - a.t) - 1e-6);
    // an overshoot that lands on the end gets there first
    const from = curve === null ? ramp : Math.min(ramp, curve.from);
    if (from >= layer.outPoint) return;
    // a remap that leaves the end again draws again: a reverse from it, or a spring whose overshoot was clamped on it, is blank only there
    const stays = keys.slice(j).every((k) => k.v >= end - 1e-6);
    this.report('warn', 'PRECOMP_RUNS_OUT', lp, `layer "${layer.name}": its time remap asks for frame ${b.v} of comp ${nested.name}, which ends at frame ${end}, so everything inside goes blank ${stays ? 'from' : 'at'} about frame ${from} of comp ${comp.name}: the last frame with a picture is ${end - 1}; lower the key, or lengthen ${nested.name}`, { frame: from, remap: b.v, end });
  }

  // ----------------------------------------------------------------------------------------------- AABB cross-check

  checkAabb(
    doc: AeirProject,
    comp: Comp,
    layer: Layer,
    lp: string,
    indexById: Map<string, number>,
    refs: { footageById: Map<string, AeirProject['footage'][number]>; compById: Map<string, Comp> },
  ): void {
    const figma = layer.origin?.figma;
    if (figma === undefined) return;
    if (layer.role !== 'content' && layer.role !== 'group' && layer.role !== 'bg') return;
    const unchecked = (why: string): void => this.report('info', 'AABB_UNCHECKED', lp, `layer "${layer.name}": AABB not compared (${why})`);
    const expected = figma.absoluteBoundingBox;
    if (expected === undefined || expected === null) return unchecked('the Figma box is null');
    if (figma.boxRebased === true) return unchecked('parentTo re-based it through an animated chain, so it sits where that chain lands');
    // a Figma box says nothing about a layer a human moved, and a false refusal on the animator's work outranks a missed check (P3-16, L-91)
    if (doc.meta.source.kind === 'ae') return unchecked('the document came back from After Effects, where a human may have moved it');
    // comp space anchors on the comp's own Figma box, or (a clip, isolation or component precomp the planner made) on the
    // single precomp layer that holds the comp, through its chain into a comp that has one
    const anchorOf = anchorChain(doc, comp.id, new Set());
    if (anchorOf === null) return unchecked('the comp carries no Figma box and no single holder precomp layer anchors it');
    const root = anchorOf.root;
    let local = localRect(layer, refs);
    let pointText = false;
    if (local === null && layer.kind === 'text' && layer.place && doc.meta.pixelScale > 0) {
      // point text: the pivot is the first baseline at the justification point (10.13); the predicted first baseline and
      // content height place the box vertically, Figma's own width sizes it (so x checks the justification point)
      const td = staticValue(layer.doc);
      if (td !== undefined && td.box === undefined) {
        const w = expected.width * doc.meta.pixelScale;
        const jx = td.justification === 1 || td.justification === 4 ? w : td.justification === 2 || td.justification === 5 ? w / 2 : 0;
        const fb = layer.place.predicted.firstBaselineFromTop;
        local = { x0: -jx, y0: -fb, x1: w - jx, y1: layer.place.predicted.contentHeight - fb };
        pointText = true;
      }
    }
    if (local === null) return unchecked('the layer geometry is keyed or not modeled by the static check');
    const own = compMatrix(comp, layer, indexById);
    if (own === null) return unchecked('the transform chain is keyed or skewed');
    const matrix = mul(anchorOf.matrix, own);
    // Figma's box of rotated point text is the hull of the rotated node, whose own width the IR does not keep
    if (pointText && (Math.abs(matrix[1]) > 1e-9 || Math.abs(matrix[2]) > 1e-9)) return unchecked('point text under rotation (the node width behind Figma\'s rotated box is not kept)');
    // a shape's exact comp-space hull: the curves transformed and then bounded (under rotation the rotated local box
    // overestimates a rounded or curved outline by its corner sweep), falling back to the rotated local box
    const hull = layer.kind === 'shape' ? itemsHull(layer.contents, matrix) : null;
    const actual = hull ?? transformRect(local, matrix);
    const scale = doc.meta.pixelScale;
    const want: Rect = {
      x0: (expected.x - root.x) * scale,
      y0: (expected.y - root.y) * scale,
      x1: (expected.x - root.x + expected.width) * scale,
      y1: (expected.y - root.y + expected.height) * scale,
    };
    // point text: Figma's node height follows leadingTrim and the line box, which the placement model does not size, so
    // its left, right and top edges are compared (the pivot's justification point and first baseline)
    if (pointText) actual.y1 = want.y1;
    const deltaOf = (r: Rect): number => Math.max(Math.abs(r.x0 - want.x0), Math.abs(r.y0 - want.y0), Math.abs(r.x1 - want.x1), Math.abs(r.y1 - want.y1));
    const delta = deltaOf(actual);
    // only geometry the importer marked as baked (a STAR, polygon or arc from fillGeometry, a stroke outline, a LINE's
    // stroke centreline) may differ from the node box; a rect, ellipse or plain path is checked strictly
    const baked = figma.geometryBaked;
    if (delta > AABB_WARN_PX && layer.kind === 'shape') {
      // Figma's absoluteBoundingBox is the node box, not the drawn geometry: a STAR, polygon or arc baked from fillGeometry
      // lies inside it, a baked stroke outline and a LINE's stroke centreline lie outside or beside it. The importer puts
      // the anchor at the node box centre ([w / 2, h / 2] in layer px, section 10.6), so the node box through the same
      // transform chain is the check that placement is right; the geometry must still lie inside the node box grown by the
      // widest stroke (its full width covers an OUTSIDE outline and a cap), and the difference is reported at info.
      const anchor = staticValue(layer.transform.anchor);
      const grow = Math.max(maxStrokeWidth(layer), (figma.strokeWeight ?? 0) * doc.meta.pixelScale) * Math.max(1, Math.hypot(matrix[0], matrix[1])) + AABB_WARN_PX;
      if (baked !== undefined && anchor !== undefined && anchor[0] >= 0 && anchor[1] >= 0) {
        const nodeBox = transformRect({ x0: 0, y0: 0, x1: 2 * anchor[0], y1: 2 * anchor[1] }, matrix);
        const boxDelta = deltaOf(nodeBox);
        const within = actual.x0 >= nodeBox.x0 - grow && actual.y0 >= nodeBox.y0 - grow && actual.x1 <= nodeBox.x1 + grow && actual.y1 <= nodeBox.y1 + grow;
        if (boxDelta <= AABB_WARN_PX && within) {
          this.report('info', 'AABB_NODE_BOX', lp, `layer "${layer.name}": the drawn geometry differs from Figma's node box by ${delta.toFixed(3)} px (baked or stroke-only geometry); the node box itself lands within ${boxDelta.toFixed(3)} px`, {
            expected: [want.x0, want.y0, want.x1 - want.x0, want.y1 - want.y0],
            geometry: [actual.x0, actual.y0, actual.x1 - actual.x0, actual.y1 - actual.y0],
            delta: boxDelta,
            geometryDelta: delta,
          });
          return;
        }
      }
      // a rounded or curved outline under a baked rotation or skew (SKEW_BAKED leaves the layer transform identity, so the
      // anchor is no node box) is drawn inside the node's rotated box, whose axis-aligned hull is what Figma reports
      const f = layer.origin?.figma as { type?: string; cornerRadii?: number[] } | undefined;
      const curved = (f?.cornerRadii ?? []).some((r) => r > 0) || ['STAR', 'REGULAR_POLYGON', 'ELLIPSE', 'BOOLEAN_OPERATION', 'VECTOR'].includes(f?.type ?? '');
      const inside = actual.x0 >= want.x0 - AABB_WARN_PX && actual.y0 >= want.y0 - AABB_WARN_PX && actual.x1 <= want.x1 + AABB_WARN_PX && actual.y1 <= want.y1 + AABB_WARN_PX;
      // (baked geometry was judged by its node box above; a misplaced baked outline can still lie inside Figma's box)
      if (curved && inside && baked === undefined) {
        this.report('info', 'AABB_NODE_BOX', lp, `layer "${layer.name}": the drawn outline lies inside Figma's box, ${delta.toFixed(3)} px in from its edge (rounded or curved corners under rotation or skew)`, {
          expected: [want.x0, want.y0, want.x1 - want.x0, want.y1 - want.y0],
          geometry: [actual.x0, actual.y0, actual.x1 - actual.x0, actual.y1 - actual.y0],
          inside: true,
          geometryDelta: delta,
        });
        return;
      }
    }
    if (delta > AABB_WARN_PX) {
      const level: Level = delta > AABB_ERROR_PX ? 'error' : 'warn';
      this.report(level, 'AABB_MISMATCH', lp, `layer "${layer.name}": comp-space box differs from Figma by ${delta.toFixed(3)} px`, {
        expected: [want.x0, want.y0, want.x1 - want.x0, want.y1 - want.y0],
        actual: [actual.x0, actual.y0, actual.x1 - actual.x0, actual.y1 - actual.y0],
        delta,
      });
    }
  }
}

// ------------------------------------------------------------------------------------------------- geometry helpers

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** 2x3 affine matrix [a, b, c, d, e, f]: x' = a x + c y + e, y' = b x + d y + f. */
type Mat = [number, number, number, number, number, number];

function mul(m: Mat, n: Mat): Mat {
  return [
    m[0] * n[0] + m[2] * n[1],
    m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3],
    m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4],
    m[1] * n[4] + m[3] * n[5] + m[5],
  ];
}

function apply(m: Mat, p: Vec2): Vec2 {
  return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]];
}

/** The local-to-parent matrix of a static layer or group transform: T(position) R(rotation) S(scale / 100) T(-anchor); null when keyed. */
function transformMatrix(t: {
  anchor: Animated<Vec2>;
  position: Animated<Vec2> | { separated: true; x: Animated<number>; y: Animated<number> };
  scale: Animated<Vec2>;
  rotation: Animated<number>;
  skew?: Animated<number>;
}): Mat | null {
  const anchor = staticValue(t.anchor);
  const scale = staticValue(t.scale);
  const rotation = staticValue(t.rotation);
  let position: Vec2 | undefined;
  if ('separated' in t.position) {
    const x = staticValue(t.position.x);
    const y = staticValue(t.position.y);
    position = x === undefined || y === undefined ? undefined : [x, y];
  } else {
    position = staticValue(t.position);
  }
  if (anchor === undefined || scale === undefined || rotation === undefined || position === undefined) return null;
  if (t.skew !== undefined && (staticValue(t.skew) ?? 0) !== 0) return null;
  const rad = (rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const sx = scale[0] / 100;
  const sy = scale[1] / 100;
  // R S
  const a = cos * sx;
  const b = sin * sx;
  const c = -sin * sy;
  const d = cos * sy;
  // T(position) (R S) T(-anchor)
  return [a, b, c, d, position[0] - (a * anchor[0] + c * anchor[1]), position[1] - (b * anchor[0] + d * anchor[1])];
}

function compMatrix(comp: Comp, layer: Layer, indexById: Map<string, number>): Mat | null {
  let m = layerMatrix(layer);
  if (m === null) return null;
  const seen = new Set<string>([layer.id]);
  let parentId = layer.parent;
  while (parentId !== undefined) {
    if (seen.has(parentId)) return null;
    seen.add(parentId);
    const idx = indexById.get(parentId);
    const parent = idx === undefined ? undefined : comp.layers[idx];
    if (parent === undefined) return null;
    const pm = transformMatrix(parent.transform);
    if (pm === null) return null;
    m = mul(pm, m);
    parentId = parent.parent;
  }
  return m;
}

function layerMatrix(layer: Layer): Mat | null {
  if (layer.kind === 'text') {
    // The pivot (first baseline at the justification point) is the local origin; the IR anchor is importer-owned.
    const pivotFree = { ...layer.transform, anchor: { k: [0, 0] as Vec2 } };
    return transformMatrix(pivotFree);
  }
  return transformMatrix(layer.transform);
}

function transformRect(r: Rect, m: Mat): Rect {
  const corners: Vec2[] = [
    [r.x0, r.y0],
    [r.x1, r.y0],
    [r.x1, r.y1],
    [r.x0, r.y1],
  ].map((p) => apply(m, p as Vec2));
  return unionPoints(corners) as Rect;
}

function unionPoints(points: Vec2[]): Rect | null {
  if (points.length === 0) return null;
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const [x, y] of points) {
    if (x < x0) x0 = x;
    if (y < y0) y0 = y;
    if (x > x1) x1 = x;
    if (y > y1) y1 = y;
  }
  return { x0, y0, x1, y1 };
}

function unionRects(rects: (Rect | null)[]): Rect | null {
  const present = rects.filter((r): r is Rect => r !== null);
  if (present.length === 0) return null;
  return {
    x0: Math.min(...present.map((r) => r.x0)),
    y0: Math.min(...present.map((r) => r.y0)),
    x1: Math.max(...present.map((r) => r.x1)),
    y1: Math.max(...present.map((r) => r.y1)),
  };
}

/** Exact extents of a cubic Bezier path (tangents relative to their vertices). */
function pathRect(path: BezierPath): Rect | null {
  const n = path.v.length;
  if (n === 0) return null;
  const points: Vec2[] = [];
  const segments = path.closed ? n : n - 1;
  for (let k = 0; k < n; k++) points.push(path.v[k] as Vec2);
  for (let k = 0; k < segments; k++) {
    const p0 = path.v[k] as Vec2;
    const p3 = path.v[(k + 1) % n] as Vec2;
    const o = path.o[k] ?? [0, 0];
    const i = path.i[(k + 1) % n] ?? [0, 0];
    const p1: Vec2 = [p0[0] + o[0], p0[1] + o[1]];
    const p2: Vec2 = [p3[0] + i[0], p3[1] + i[1]];
    for (const axis of [0, 1] as const) {
      // derivative of the cubic: a t^2 + b t + c = 0
      const a = -p0[axis] + 3 * p1[axis] - 3 * p2[axis] + p3[axis];
      const b = 2 * (p0[axis] - 2 * p1[axis] + p2[axis]);
      const c = p1[axis] - p0[axis];
      const roots: number[] = [];
      if (Math.abs(a) < 1e-12) {
        if (Math.abs(b) > 1e-12) roots.push(-c / b);
      } else {
        const disc = b * b - 4 * a * c;
        if (disc >= 0) {
          const s = Math.sqrt(disc);
          roots.push((-b + s) / (2 * a), (-b - s) / (2 * a));
        }
      }
      for (const t of roots) {
        if (!(t > 0 && t < 1)) continue;
        const u = 1 - t;
        const x = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
        const y = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
        points.push([x, y]);
      }
    }
  }
  return unionPoints(points);
}

function itemsRect(items: ShapeItem[]): Rect | null {
  let rects: (Rect | null)[] = [];
  for (const item of items) {
    if (!item.enabled) continue;
    switch (item.kind) {
      case 'group': {
        const inner = itemsRect(item.items);
        if (inner === null) continue;
        const m = transformMatrix(item.transform as ShapeGroup['transform']);
        if (m === null) return null;
        rects.push(transformRect(inner, m));
        break;
      }
      case 'path': {
        const p = staticValue(item.path);
        if (p === undefined) return null;
        rects.push(pathRect(p));
        break;
      }
      case 'rect':
      case 'ellipse': {
        const size = staticValue(item.size);
        const position = staticValue(item.position);
        if (size === undefined || position === undefined) return null;
        rects.push({ x0: position[0] - size[0] / 2, y0: position[1] - size[1] / 2, x1: position[0] + size[0] / 2, y1: position[1] + size[1] / 2 });
        break;
      }
      case 'merge': {
        // Merge Paths replaces the paths above it in the group with their combination: subtract keeps the first path's
        // region at most, intersect the overlap, the other modes the union
        const present = rects.filter((r): r is Rect => r !== null);
        if (present.length === 0) break;
        if (item.mode === 3) rects = [present[0] as Rect];
        else if (item.mode === 4) {
          const x0 = Math.max(...present.map((r) => r.x0));
          const y0 = Math.max(...present.map((r) => r.y0));
          const x1 = Math.min(...present.map((r) => r.x1));
          const y1 = Math.min(...present.map((r) => r.y1));
          rects = x1 >= x0 && y1 >= y0 ? [{ x0, y0, x1, y1 }] : [];
        } else rects = [unionRects(present)];
        break;
      }
      case 'polystar':
      case 'trim':
      case 'offset':
      case 'roundCorners':
      case 'repeater':
        return null; // geometry the static check does not model
      default:
        break; // paints and merge carry no geometry of their own
    }
  }
  return unionRects(rects);
}

/** The layer's static geometry in its own local space, or null when the check cannot model it. */
function localRect(layer: Layer, refs: { footageById: Map<string, AeirProject['footage'][number]>; compById: Map<string, Comp> }): Rect | null {
  switch (layer.kind) {
    case 'shape':
      return itemsRect(layer.contents);
    case 'text': {
      const doc = staticValue(layer.doc);
      if (doc === undefined || doc.box === undefined) return null;
      const top = layer.place?.predicted.firstBaselineFromTop ?? doc.box.firstBaselineFromTop;
      if (top === undefined) return null;
      // box.size carries the fixed-box safety extension of 10.13 (the AE box grows downward), which Figma's box does not
      // and the sub-pixel widening a wider face needs to keep Figma's lines (boxWidenPx, away from the justification side)
      const [wBox, hBox] = doc.box.size;
      const w = wBox - (layer.place?.predicted.boxWidenPx ?? 0);
      const h = hBox - (layer.place?.predicted.boxSafetyPx ?? 0);
      const jx = doc.justification === 1 || doc.justification === 4 ? w : doc.justification === 2 || doc.justification === 5 ? w / 2 : 0;
      return { x0: -jx, y0: -top, x1: w - jx, y1: h - top };
    }
    case 'footage': {
      if (layer.crop !== undefined) return null;
      const footage = refs.footageById.get(layer.footage);
      if (footage === undefined) return null;
      return { x0: 0, y0: 0, x1: footage.source.width, y1: footage.source.height };
    }
    case 'solid':
    case 'adjustment': {
      const footage = refs.footageById.get(layer.footage);
      if (footage === undefined) return null;
      return { x0: 0, y0: 0, x1: footage.source.width, y1: footage.source.height };
    }
    case 'precomp': {
      const comp = refs.compById.get(layer.comp);
      if (comp === undefined) return null;
      return { x0: 0, y0: 0, x1: comp.width, y1: comp.height };
    }
    case 'null':
      return null;
  }
}

/**
 * Lints a document that already passed validate(). `profile` 'lottie-safe' adds the losses the Lottie projection cannot carry;
 * the projection's own scan (lottie.fidelity) adds the backend-specific ones.
 */
// Section 11.2: identity tokens and both aeb markers are emitter-only; the IR's comments and markers never contain them.
function checkEmitterMarks(linter: Linter, doc: AeirProject): void {
  const comment = (c: unknown, at: string): void => {
    if (typeof c === 'string' && TOKEN_HEAD.test(c.split(/\r\n|\r|\n/)[0] ?? '')) {
      linter.report('error', 'IR_EMITTER_MARK', at, `${at}: the first line ${JSON.stringify(c.split(/\r\n|\r|\n/)[0])} is an identity token, which only the emitter writes (11.2)`);
    }
  };
  const markers = (list: unknown, at: string): void => {
    if (!Array.isArray(list)) return;
    list.forEach((m, i) => {
      // by its comment, since markers follow startTime (p17): a slid layer's is on no frame 0 (P3-7)
      if (isRecord(m) && m['comment'] === 'aeb') {
        linter.report('error', 'IR_EMITTER_MARK', `${at}/${i}`, `${at}/${i}: the 'aeb' marker is written by the emitter (11.2) and never carried in the IR`);
      }
    });
  };
  (doc.folders ?? []).forEach((f, i) => comment((f as { comment?: unknown }).comment, `/folders/${i}/comment`));
  (doc.comps ?? []).forEach((c, ci) => {
    comment((c as { comment?: unknown }).comment, `/comps/${ci}/comment`);
    markers(c.markers, `/comps/${ci}/markers`);
    (c.layers ?? []).forEach((l, li) => {
      comment(l.ae?.comment, `/comps/${ci}/layers/${li}/ae/comment`);
      markers(l.markers, `/comps/${ci}/layers/${li}/markers`);
    });
  });
}

export function lint(doc: AeirProject, profile: LintProfile = 'ae', opts: LintOptions = {}): ReportItem[] {
  const linter = new Linter(profile, opts);
  linter.checkNumbers(doc);
  linter.checkProject(doc);
  checkEmitterMarks(linter, doc);
  return linter.items;
}

/** The widest static stroke width in a shape layer's contents (layer px), 0 when none. */
function maxStrokeWidth(layer: Layer): number {
  if (layer.kind !== 'shape') return 0;
  let w = 0;
  const walk = (items: ShapeItem[]): void => {
    for (const it of items) {
      if (it.kind === 'group') walk(it.items);
      else if ((it.kind === 'stroke' || it.kind === 'gradientStroke') && it.enabled !== false) {
        const v = staticValue(it.width as never) as unknown;
        if (typeof v === 'number' && v > w) w = v;
      }
    }
  };
  walk(layer.contents);
  return w;
}

/** A static path through an affine matrix (vertices as points, tangents as vectors). */
function transformPathLint(path: BezierPath, m: Mat): BezierPath {
  const lin = (q: Vec2): Vec2 => [m[0] * q[0] + m[2] * q[1], m[1] * q[0] + m[3] * q[1]];
  return { closed: path.closed, v: path.v.map((q) => apply(m, q as Vec2)), i: path.i.map((q) => lin(q as Vec2)), o: path.o.map((q) => lin(q as Vec2)) };
}

/** The exact hull of static shape contents under `m`, or null where the geometry is keyed or not modeled. */
function itemsHull(items: ShapeItem[], m: Mat): Rect | null {
  let rects: (Rect | null)[] = [];
  const K = 0.5522847498;
  for (const item of items) {
    if (!item.enabled) continue;
    switch (item.kind) {
      case 'group': {
        const g = transformMatrix(item.transform as ShapeGroup['transform']);
        if (g === null) return null;
        const inner = itemsHull(item.items, multiplyMat(m, g));
        if (inner === null) {
          if (item.items.some((x) => x.enabled && ['path', 'rect', 'ellipse', 'group', 'polystar', 'trim', 'offset', 'roundCorners', 'repeater'].includes(x.kind))) return null;
          continue;
        }
        rects.push(inner);
        break;
      }
      case 'path': {
        const p = staticValue(item.path);
        if (p === undefined) return null;
        rects.push(pathRect(transformPathLint(p, m)));
        break;
      }
      case 'rect': {
        const size = staticValue(item.size);
        const position = staticValue(item.position);
        if (size === undefined || position === undefined) return null;
        const [cx, cy] = position;
        const hw = size[0] / 2;
        const hh = size[1] / 2;
        rects.push(unionPoints(([[cx - hw, cy - hh], [cx + hw, cy - hh], [cx + hw, cy + hh], [cx - hw, cy + hh]] as Vec2[]).map((q) => apply(m, q))));
        break;
      }
      case 'ellipse': {
        const size = staticValue(item.size);
        const position = staticValue(item.position);
        if (size === undefined || position === undefined) return null;
        const [cx, cy] = position;
        const rx = size[0] / 2;
        const ry = size[1] / 2;
        const e: BezierPath = {
          closed: true,
          v: [[cx, cy - ry], [cx + rx, cy], [cx, cy + ry], [cx - rx, cy]],
          i: [[-rx * K, 0], [0, -ry * K], [rx * K, 0], [0, ry * K]],
          o: [[rx * K, 0], [0, ry * K], [-rx * K, 0], [0, -ry * K]],
        };
        rects.push(pathRect(transformPathLint(e, m)));
        break;
      }
      case 'merge': {
        const present = rects.filter((r): r is Rect => r !== null);
        if (present.length === 0) break;
        if (item.mode === 3) rects = [present[0] as Rect];
        else if (item.mode === 4) return null;
        else rects = [unionRects(present)];
        break;
      }
      case 'polystar':
      case 'trim':
      case 'offset':
      case 'roundCorners':
      case 'repeater':
        return null;
      default:
        break;
    }
  }
  const present = rects.filter((r): r is Rect => r !== null);
  return present.length ? unionRects(present) : null;
}

function multiplyMat(a: Mat, b: Mat): Mat {
  return [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];
}

/**
 * The precomp layers that show a comp, those with a Figma origin where there are any: a duplicate has none, so a comp stays anchored on the
 * holder Figma's boxes describe (L-90). A holder a script added has none either, and with no other it is the holder.
 */
export function figmaHolders(doc: AeirProject, compId: string): { comp: Comp; layer: Layer }[] {
  const holders = doc.comps.flatMap((comp) => comp.layers.filter((l) => l.kind === 'precomp' && l.comp === compId).map((layer) => ({ comp, layer })));
  const figma = holders.filter((h) => h.layer.origin?.figma !== undefined);
  return figma.length > 0 ? figma : holders;
}

/**
 * The matrix from a comp's space into the space of the nearest comp that carries a Figma box, and that box. A comp
 * without one is anchored through the one precomp layer that holds it (a shared component comp with several holders, or
 * a keyed holder, is not anchored).
 */
function anchorChain(doc: AeirProject, compId: string, seen: Set<string>): { matrix: Mat; root: { x: number; y: number; width: number; height: number } } | null {
  if (seen.has(compId) || seen.size > 32) return null;
  seen.add(compId);
  const comp = doc.comps.find((c) => c.id === compId);
  if (!comp) return null;
  const box = comp.origin?.figma?.absoluteBoundingBox;
  if (box !== undefined && box !== null) return { matrix: [1, 0, 0, 1, 0, 0], root: box };
  const holders = figmaHolders(doc, compId);
  if (holders.length !== 1) return null;
  const h = holders[0] as { comp: Comp; layer: Layer };
  const up = anchorChain(doc, h.comp.id, seen);
  if (up === null) return null;
  const index = new Map(h.comp.layers.map((l, i) => [l.id, i] as const));
  const hm = compMatrix(h.comp, h.layer, index);
  if (hm === null) return null;
  return { matrix: mul(up.matrix, hm), root: up.root };
}
