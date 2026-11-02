// LayerHandle (section 7.2): one Target per property, every guard, the helper rules. Guide handles send their paint verbs to the bg
// and framestroke helpers (P2-9). The verbs themselves are in property.ts.
import type {
  AeirProject, Animated, BezierPath, Comp, Effect, FillItem, GradientFillItem, GradientStrokeItem, KeyOpts, Layer, LayerHandle, PathHandle, PathItem,
  PropertyHandle, RangeSelector, RectItem, ShapeGroup, ShapeItem, StrokeItem, TextAnimator, TextDocument, TextLayer, TextPropertyHandle, TextRangeHandle, TrimItem, Vec2,
} from '../../ir/types.ts';
import { helpersOf, isContainer, isGuide, isMatteRole } from '../../plan/model.ts';
import { sampleTrack } from '../../shared/bounds.ts';
import { fromComp, layerMatrix, type Mat2x3 } from '../../shared/index.ts';
import { apply, fromTransform, identity, invert, multiply } from '../../shared/matrix.ts';
import { MotionError, motionItem } from '../errors.ts';
import { parseColor, toFrames } from '../helpers.ts';
import { insertSegment, valueAt } from '../keys.ts';
import { duplicateLayer, moveLayer, parentMatrix, reparent, textValues } from '../layers.ts';
import { morphPaths } from '../morph.ts';
import type { MotionState } from '../types.ts';
import { labelApi } from './boundary.ts';
import { itemAt, listHandles, type ContentEntry, type ItemFamily } from './contents.ts';
import { brief, holds, keyContext, noteLine, noteShared, propertyHandle, refusedHandle, reportOnce, settableHandle, type Target } from './property.ts';
import { squircleTarget } from './squircle.ts';
import { bezier, checkOptions, invalid, notAnimatable, num, show, vec2 } from './values.ts';

export type Radii = [number, number, number, number];

export interface Bound {
  comp: Comp;
  layer: Layer;
}

interface PathRef extends Bound {
  pointer: string;
}

const LAYERS = new WeakMap<object, Bound>();
const PATHS = new WeakMap<object, PathRef>();
const HANDLES = new WeakMap<MotionState, WeakMap<Layer, LayerHandle>>();

/** The layer behind a handle. Anything else a script passes where a handle belongs is an error, never a guess. */
export function boundOf(h: unknown, what: string): Bound {
  const bound = h !== null && typeof h === 'object' ? LAYERS.get(h) : undefined;
  if (bound === undefined) throw invalid(`${what} must be a layer handle from sel() or comp.add, got ${show(h)}`);
  return bound;
}

const quoted = (layer: Layer): string => `"${layer.figmaName ?? layer.name}"`;

/** The default effect names AE shows, so effect('Drop Shadow') finds an imported shadow that carries no name. */
const EFFECT_NAMES: Partial<Record<Effect['kind'], string>> = {
  dropShadow: 'Drop Shadow',
  gaussianBlur: 'Gaussian Blur',
  fill: 'Fill',
  tint: 'Tint',
  motionTile: 'Motion Tile',
  setMatte: 'Set Matte',
};

const EFFECT_FIELDS: Partial<Record<Effect['kind'], Record<string, 'number' | 'color' | 'vector'>>> = {
  dropShadow: { color: 'color', opacity: 'number', direction: 'number', distance: 'number', softness: 'number' },
  gaussianBlur: { blurriness: 'number' },
  fill: { color: 'color', opacity: 'number' },
  tint: { black: 'color', white: 'color', amount: 'number' },
  motionTile: { outputWidth: 'number', outputHeight: 'number', tileCenter: 'vector', tileWidth: 'number', tileHeight: 'number' },
};

const STYLE_FIELDS = ['color', 'opacity', 'angle', 'distance', 'size', 'spread', 'choke', 'blend'];

const TEXT_DEFAULTS = { opacity: 100, position: [0, 0], scale: [100, 100], rotation: 0, tracking: 0 } as const;

/** The sign of each scale axis, last read while a value could say: a key at 0 has no sign, and an entrance from nothing starts on one. */
const FLIPS = new WeakMap<Layer, Vec2>();

/** A scale handle's values are magnitudes (7.2), so each axis takes the sign the layer already has: the first value on it that has one. */
function flipSigns(layer: Layer): Vec2 {
  const track = layer.transform.scale;
  const values = 'k' in track ? [track.k] : track.keys.map((k) => k.v);
  const known = FLIPS.get(layer) ?? [1, 1];
  const signOf = (axis: 0 | 1): number => {
    const v = values.find((x) => x[axis] !== 0)?.[axis];
    return v === undefined ? known[axis] : v < 0 ? -1 : 1;
  };
  const signs: Vec2 = [signOf(0), signOf(1)];
  FLIPS.set(layer, signs);
  return signs;
}

function rootItems(layer: Extract<Layer, { kind: 'shape' }>): ShapeItem[] {
  const only = layer.contents.length === 1 ? layer.contents[0] : undefined;
  return only !== undefined && only.kind === 'group' ? only.items : layer.contents;
}

/** The first trim key adds one TrimItem in the root group, after the last path and before the first paint (P2-34). */
function trimItemOf(state: MotionState, layer: Extract<Layer, { kind: 'shape' }>): ContentEntry {
  const items = rootItems(layer);
  const prefix = items === layer.contents ? '/contents' : '/contents/0/items';
  let at = items.findIndex((i) => i.kind === 'trim');
  if (at < 0) {
    const geometry = (i: ShapeItem): boolean => i.kind === 'path' || i.kind === 'rect' || i.kind === 'ellipse' || i.kind === 'polystar';
    let lastPath = -1;
    items.forEach((item, i) => {
      if (geometry(item)) lastPath = i;
    });
    if (lastPath < 0) throw notAnimatable(`${quoted(layer)} has no path to trim`);
    const trim: TrimItem = { kind: 'trim', id: `${layer.id}#trim`, name: 'Trim Paths 1', enabled: true, start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, multiple: 1 };
    at = lastPath + 1;
    items.splice(at, 0, trim);
    // a shape's Direction would need normalizing for Trim to run the same way on every path; whether AE honours it is probe P13
    state.report.push(motionItem('info', 'TRIM_DIRECTION_UNNORMALIZED', `${quoted(layer)}: Trim Paths added; path direction stays as imported (P13 is open)`, layer.id));
  }
  return { item: items[at] as ShapeItem, pointer: `${prefix}/${at}`, depth: 0, handles: [] };
}

const fullRange = (): RangeSelector => ({ start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 });

function animatorOf(layer: TextLayer): { index: number; animator: TextAnimator } {
  let index = layer.animators.findIndex((a) => a.name === 'aeb');
  if (index < 0) {
    index = layer.animators.length;
    layer.animators.push({ name: 'aeb', selectors: [fullRange()], props: {} });
  }
  return { index, animator: layer.animators[index] as TextAnimator };
}

/** AE's Based On, as the matchnames row numbers it. */
const BASED_ON = { characters: 1, charactersExcludingSpaces: 2, words: 3, lines: 4 } as const;

const RANGE_DEFAULTS = { start: 0, end: 100, offset: 0 } as const;

/** True when no animator property the aeb animator holds differs from what a text draws with none: a range over it moves nothing. */
function animatorIsInert(animator: TextAnimator): boolean {
  return Object.entries(animator.props).every(([prop, track]) => {
    if (track === undefined) return true;
    if ('keys' in track) return false;
    const rest = (TEXT_DEFAULTS as Record<string, number | readonly number[]>)[prop];
    return rest !== undefined && JSON.stringify(track.k) === JSON.stringify(rest);
  });
}

/** A stroke clip built from frame-0 geometry anywhere in the bundle (the guide's `» Card stroke` beside its `» Card bg`). */
function staticStrokeClip(comp: Comp, layer: Layer): boolean {
  const primary = layer.helperOf !== undefined ? comp.layers.find((l) => l.id === layer.helperOf) ?? layer : layer;
  return [primary, ...helpersOf(comp, primary.id)].some((l) => {
    const trick = l.origin?.figma?.strokeTrick;
    return (trick === 'mask' || trick === 'helper') && l.masks.some((m) => m.derivedFrom !== undefined && 'k' in m.path);
  });
}

function groupChain(layer: Layer, pointer: string, frame: number, fps: number): Mat2x3 {
  let m: Mat2x3 = [[1, 0, 0], [0, 1, 0]];
  if (layer.kind !== 'shape') return m;
  const segs = pointer.split('/').slice(1);
  let list: ShapeItem[] = layer.contents;
  for (let i = 1; i < segs.length; i += 2) {
    const item = list[Number(segs[i])];
    if (item === undefined || item.kind !== 'group') break;
    const g = item as ShapeGroup;
    const at = <T extends number | number[]>(track: Animated<T>): T => sampleTrack(track, frame, fps);
    m = multiply(m, fromTransform({ anchor: at(g.transform.anchor), position: at(g.transform.position), scale: at(g.transform.scale), rotation: at(g.transform.rotation) }));
    list = g.items;
  }
  return m;
}

function mapPath(p: BezierPath, m: Mat2x3): BezierPath {
  const tangent = (t: Vec2): Vec2 => [m[0][0] * t[0] + m[0][1] * t[1], m[1][0] * t[0] + m[1][1] * t[1]];
  return { closed: p.closed, v: p.v.map((q) => apply(m, q)), i: p.i.map(tangent), o: p.o.map(tangent) };
}

/**
 * Item space to comp space at a frame (7.4 step 1, ruling L-12): through the static parent chain, an animated ancestor being the
 * spec's error, and the layer's own transform as it stands at that frame, its keys included, because a morph is judged by where it
 * lands and an entrance on the same icon is the ordinary case.
 */
function pathSpace(ref: PathRef, frame: number): Mat2x3 {
  const chain = parentMatrix(ref.comp, ref.layer);
  return multiply(multiply(chain, layerMatrix(ref.layer, frame, ref.comp.fps)), groupChain(ref.layer, ref.pointer, frame, ref.comp.fps));
}

/** One step up a nesting: the comp a precomp layer sits in, and that comp's space from the nested comp's at a second of the host. */
function hostOf(doc: AeirProject, comp: Comp, seconds: number): { comp: Comp; matrix: Mat2x3 } | null | 'several' {
  const hosts = doc.comps.flatMap((c) => c.layers.filter((l) => l.kind === 'precomp' && l.comp === comp.id).map((layer) => ({ comp: c, layer })));
  const only = hosts[0];
  if (only === undefined) return null;
  if (hosts.length > 1) return 'several';
  return { comp: only.comp, matrix: multiply(parentMatrix(only.comp, only.layer), layerMatrix(only.layer, seconds * only.comp.fps, only.comp.fps)) };
}

/**
 * The source's comp space from the target's, for a morph across a precomp: both comps' way up to a comp they share, through the
 * layers that nest them (7.4 says a morph ends where the target sits, and a selector may reach through a precomp, P2-14). A comp
 * nested twice has no one place, and comps that share nothing have no common space: both are refused, never read as the same space.
 */
function acrossComps(doc: AeirProject, from: Comp, to: Comp, seconds: number, label: string): Mat2x3 {
  if (from === to) return identity();
  const refuse = (why: string): MotionError => invalid(`${label} morphTo: ${why}, so the target has no place in comp ${from.name}. Pass a value from path('M...') as the target`);
  const upFrom = new Map<Comp, Mat2x3>([[from, identity()]]);
  for (let c = from, m = identity(); ; ) {
    const up = hostOf(doc, c, seconds);
    if (up === null || up === 'several') break;
    m = multiply(up.matrix, m);
    if (upFrom.has(up.comp)) break;
    upFrom.set(up.comp, m);
    c = up.comp;
  }
  for (let c = to, m = identity(); ; ) {
    const shared = upFrom.get(c);
    if (shared !== undefined) return multiply(invert(shared), m);
    const up = hostOf(doc, c, seconds);
    if (up === 'several') throw refuse(`comp ${c.name} is nested more than once`);
    if (up === null) throw refuse(`comp ${to.name} and comp ${from.name} share no comp`);
    m = multiply(up.matrix, m);
    c = up.comp;
  }
}

/** The middle of a path's vertices: tangents stay out of it, this only has to say where a shape sits. */
function centreOf(p: BezierPath): Vec2 {
  const xs = p.v.map((q) => q[0]);
  const ys = p.v.map((q) => q[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

/** A morph target with its middle moved onto `to`. */
function moved(p: BezierPath, by: Vec2): BezierPath {
  return { ...p, v: p.v.map((q) => [q[0] + by[0], q[1] + by[1]]) };
}

export function layerHandle(state: MotionState, bound: Bound): LayerHandle {
  let handles = HANDLES.get(state);
  if (handles === undefined) {
    handles = new WeakMap();
    HANDLES.set(state, handles);
  }
  const known = handles.get(bound.layer);
  if (known !== undefined) return known;
  const { comp, layer } = bound;
  const name = quoted(layer);

  const transformTarget = <T>(field: 'anchor' | 'scale' | 'rotation', family: Target<T>['family'], coerce: (v: unknown) => T): Target<T> => {
    if (field === 'anchor' && layer.kind === 'text') {
      throw new MotionError('TEXT_ANCHOR_LOCKED', `${name}: a text layer's anchor is importer-owned and takes no keys; animate position instead`, { at: layer.id });
    }
    const label = `${name} ${field}`;
    const target: Target<T> = {
      comp, layer, pointer: `/transform/${field}`, label, family, coerce,
      read: () => layer.transform[field] as unknown as Animated<T>,
      write: (track) => {
        (layer.transform as unknown as Record<string, unknown>)[field] = track;
      },
    };
    target.touched = () => cropGuard(field);
    return target;
  };

  /** 7.2: a matte crop stays behind a turning image, so the bundle isolates; a mask crop moves with it, which is only reported. */
  const cropGuard = (field: string): void => {
    if (layer.kind !== 'footage' || layer.crop === undefined) {
      // a stroke-fallback `▨ name fill` matte is left behind the same way, by any transform key, and nothing pans under it
      if (layer.isolate !== false && helpersOf(comp, layer.id).some((h) => h.role === 'matte')) layer.isolate = 'auto';
      return;
    }
    if (layer.crop.by === 'matte' && (field === 'scale' || field === 'rotation')) {
      if (layer.isolate !== false) layer.isolate = 'auto';
    } else if (layer.crop.by === 'mask') {
      reportOnce(state, 'warn', 'CROP_MOVES_WITH_LAYER', layer.id, `${name}: the crop is a mask on the image, so it moves with the image's keyed ${field}`);
    }
  };

  const coerceVec = (label: string) => (v: unknown): Vec2 => vec2(v, label);
  const coerceNum = (label: string) => (v: unknown): number => num(v, label);

  const scaleTarget = (magnitudes: boolean): Target<Vec2> => {
    const target = transformTarget<Vec2>('scale', 'vector', (v) => {
      const [x, y] = vec2(v, `${name} scale`);
      if (!magnitudes) return [x, y];
      const [sx, sy] = flipSigns(layer);
      return [x * sx, y * sy];
    });
    if (magnitudes) target.flip = () => flipSigns(layer);
    return target;
  };

  const toParent = (v: Vec2): Vec2 => {
    try {
      return fromComp(state.doc, comp.id, layer.id, v);
    } catch (e) {
      throw new MotionError('MOTION_ANIMATED_ANCESTOR', `${name}: space: 'comp' needs a static parent chain: ${(e as Error).message}`, { at: layer.id });
    }
  };

  const jointPosition = (): Target<Vec2> => ({
    comp, layer, pointer: '/transform/position', label: `${name} position`, family: 'vector', separable: true,
    coerce: coerceVec(`${name} position`),
    fromComp: toParent,
    read: () => layer.transform.position as Animated<Vec2>,
    write: (track) => {
      layer.transform.position = track;
    },
    touched: () => cropGuard('position'),
  });

  const axisPosition = (axis: 'x' | 'y'): Target<number> => {
    const sep = layer.transform.position as { separated: true; x: Animated<number>; y: Animated<number> };
    return {
      comp, layer, pointer: `/transform/position/${axis}`, label: `${name} position ${axis}`, family: 'number',
      coerce: coerceNum(`${name} position ${axis}`),
      read: () => sep[axis],
      write: (track) => {
        sep[axis] = track;
      },
      touched: () => cropGuard('position'),
    };
  };

  const positionHandle = (): PropertyHandle<Vec2> => {
    const joint = propertyHandle<Vec2>(state, jointPosition);
    const x = propertyHandle<number>(state, () => axisPosition('x'));
    const y = propertyHandle<number>(state, () => axisPosition('y'));
    const separated = (): boolean => 'separated' in layer.transform.position;
    const pick = (v: unknown, i: 0 | 1): number => vec2(v, `${name} position`)[i];
    const axes = <R>(fn: (h: PropertyHandle<number>, i: 0 | 1) => R): [R, R] => [fn(x, 0), fn(y, 1)];
    const comped = (v: Vec2, o: { space?: string }): Vec2 => (o.space === 'comp' ? toParent(v) : v);
    const handle: PropertyHandle<Vec2> = {
      keys: (ks, o) => {
        if (!separated()) return joint.keys(ks, o);
        axes((h, i) => h.keys(ks.map(([f, v, e]) => (e === undefined ? [f, pick(v, i)] : [f, pick(v, i), e])), o));
      },
      from: (v, o) => {
        if (!separated()) return joint.from(v, o);
        const chains = axes((h, i) => h.from(pick(v, i), o));
        const to = (a: unknown, b?: unknown): void => {
          if (b === undefined) chains.forEach((c) => c.to(a as KeyOpts & { at: number | string }));
          else chains.forEach((c, i) => c.to(pick(a, i as 0 | 1), b as KeyOpts & { at: number | string }));
        };
        return { to } as ReturnType<PropertyHandle<Vec2>['from']>;
      },
      to: (v, o) => {
        if (!separated() || o === undefined || o === null) return joint.to(v, o);
        const inParent = comped(vec2(v, `${name} position`), o);
        const { space: _space, ...rest } = o;
        axes((h, i) => h.to(inParent[i], rest));
      },
      hold: (f, v, o) => {
        if (!separated()) return joint.hold(f, v, o);
        axes((h, i) => h.hold(f, pick(v, i), o));
      },
      spring: (o) => {
        if (!separated()) return joint.spring(o);
        return Math.max(...axes((h, i) => {
          const { to, from, ...rest } = o;
          return h.spring({ ...rest, to: pick(to, i), ...(from === undefined ? {} : { from: pick(from, i) }) });
        }));
      },
      bake: (o) => {
        if (!separated()) return joint.bake(o);
        axes((h) => h.bake(o));
      },
      abs: () => handle,
    };
    return handle;
  };

  const opacityTarget = (): Target<number> => {
    const container = isContainer(layer);
    const fades = comp.layers.some((l) => l.parent === layer.id || l.helperOf === layer.id);
    // a background-blur plate stays outside a container's isolation precomp, so nothing else can fade it (ruling L-14)
    const helpers = helpersOf(comp, layer.id).filter((h) => (container ? h.role === 'bgblur' : !isMatteRole(h)));
    return {
      comp, layer, pointer: '/opacity', label: `${name} opacity`, family: 'number',
      coerce: coerceNum(`${name} opacity`),
      read: () => layer.opacity,
      guarded: () => {
        // a helper that follows must not lose an animator's keys either
        const human = helpers.find((h) => 'keys' in h.opacity && h.opacity.owner === 'human');
        return human !== undefined ? human.opacity : layer.opacity;
      },
      touched: () => {
        const collapsed = layer.kind === 'precomp' && layer.ae.collapse === true;
        if (((container && fades) || collapsed) && layer.isolate !== false && layer.isolate !== 'precomp') layer.isolate = 'auto';
      },
      write: (track) => {
        layer.opacity = track;
        for (const h of helpers) h.opacity = structuredClone(track);
      },
    };
  };

  /** The layer a paint verb reaches: the guide's helper of `role`, or the layer itself (P2-9). */
  /** The comp a holder sits in: a promoted guide's paint is in its nested comp, whose rate and end are the track's. */
  const compOf = (holder: Layer): Comp => (comp.layers.includes(holder) ? comp : state.doc.comps.find((c) => c.layers.includes(holder)) ?? comp);

  const paintHolder = (role: 'bg' | 'framestroke'): Layer => {
    if (layer.kind === 'precomp') {
      // a guide promoted by an earlier run: its helpers moved into the nested comp and lost helperOf, the roles stayed (P2-9)
      const nested = state.doc.comps.find((c) => c.id === layer.comp)?.layers.find((l) => l.role === role);
      return nested ?? layer;
    }
    if (!isGuide(layer)) return layer;
    const helper = helpersOf(comp, layer.id).find((h) => h.role === role);
    if (helper === undefined) {
      const missing = role === 'bg' ? 'a background fill' : 'a stroke';
      throw notAnimatable(`${name} is a guide with no ${role} helper, so it has ${missing} to animate; its children hold the paint`);
    }
    return helper;
  };

  const shapeHolder = (family: ItemFamily, role: 'bg' | 'framestroke'): Extract<Layer, { kind: 'shape' }> => {
    const holder = paintHolder(role);
    if (holder.kind !== 'shape') {
      const hint = holder.kind === 'text' ? '; a text layer paints through text.doc' : '';
      throw notAnimatable(`${name} is a ${holder.kind} layer and has no ${family}(n)${hint}`);
    }
    return holder;
  };

  const entryOf = (family: ItemFamily, n: number, role: 'bg' | 'framestroke'): { holder: Extract<Layer, { kind: 'shape' }>; entry: ContentEntry } => {
    if (!Number.isInteger(n) || n < 0) throw invalid(`${name}: ${family}(n) takes a 0-based index, got ${show(n)}`);
    const holder = shapeHolder(family, role);
    const entry = itemAt(holder, family, n);
    if (entry === undefined) throw notAnimatable(`${quoted(holder)} has no ${family}(${n}); it has ${listHandles(holder)}`);
    return { holder, entry };
  };

  const fieldTarget = <T>(holder: Layer, item: object, pointer: string, field: string, label: string, family: Target<T>['family'], coerce: (v: unknown) => T, fallback?: T): Target<T> => ({
    comp: compOf(holder), layer: holder, pointer: `${pointer}/${field}`, label, family, coerce,
    read: () => ((item as Record<string, unknown>)[field] ?? { k: fallback }) as Animated<T>,
    write: (track) => {
      (item as Record<string, unknown>)[field] = track;
    },
  });

  const fillHandles = (n: number): ReturnType<LayerHandle['fill']> => {
    const { holder, entry } = entryOf('fill', n, 'bg');
    const item = entry.item as FillItem;
    const label = `${quoted(holder)} fill(${n})`;
    return {
      color: propertyHandle(state, () => fieldTarget(holder, item, entry.pointer, 'color', `${label} color`, 'color', parseColor)),
      opacity: propertyHandle(state, () => {
        const target = fieldTarget<number>(holder, item, entry.pointer, 'opacity', `${label} opacity`, 'number', coerceNum(`${label} opacity`));
        target.touched = () => {
          if (holder.origin?.figma?.strokeTrick === 'coverInner' || layer.origin?.figma?.strokeTrick === 'coverInner') {
            reportOnce(state, 'warn', 'STROKE_COVER_TRICK', holder.id, `${label}: this fill covers the inner half of a doubled stroke, so fading it reveals the stroke underneath`);
          }
        };
        return target;
      }) as PropertyHandle<number>,
    } as ReturnType<LayerHandle['fill']>;
  };

  const strokeHandles = (n: number): ReturnType<LayerHandle['stroke']> => {
    const { holder, entry } = entryOf('stroke', n, 'framestroke');
    const item = entry.item as StrokeItem;
    const label = `${quoted(holder)} stroke(${n})`;
    return {
      width: propertyHandle(state, () => fieldTarget<number>(holder, item, entry.pointer, 'width', `${label} width`, 'number', coerceNum(`${label} width`))),
      color: propertyHandle(state, () => fieldTarget(holder, item, entry.pointer, 'color', `${label} color`, 'color', parseColor)) as PropertyHandle<unknown> as ReturnType<LayerHandle['stroke']>['color'],
      dashOffset: propertyHandle(state, () => {
        if (item.dashes === undefined || item.dashes.length === 0) throw notAnimatable(`${label} has no dashes, so it has no dash offset to animate`);
        return fieldTarget<number>(holder, item, entry.pointer, 'dashOffset', `${label} dashOffset`, 'number', coerceNum(`${label} dashOffset`), 0);
      }),
    };
  };

  const gradientHandles = (n: number): ReturnType<LayerHandle['gradient']> => {
    if (!Number.isInteger(n) || n < 0) throw invalid(`${name}: gradient(n) takes a 0-based index, got ${show(n)}`);
    // a guide's gradients sit on either helper: bg first, then the stroke's, counted on from there
    let holder: Extract<Layer, { kind: 'shape' }>;
    let entry: ContentEntry | undefined;
    if (isGuide(layer)) {
      let left = n;
      entry = undefined;
      holder = shapeHolder('gradient', 'bg');
      for (const role of ['bg', 'framestroke'] as const) {
        const helper = helpersOf(comp, layer.id).find((h) => h.role === role);
        if (helper === undefined || helper.kind !== 'shape') continue;
        const found = itemAt(helper, 'gradient', left);
        if (found !== undefined) {
          holder = helper;
          entry = found;
          break;
        }
        for (let k = 0; itemAt(helper, 'gradient', k) !== undefined; k++) left--;
      }
    } else {
      holder = shapeHolder('gradient', 'bg');
      entry = itemAt(holder, 'gradient', n);
    }
    if (entry === undefined) throw notAnimatable(`${quoted(holder)} has no gradient(${n}); it has ${listHandles(holder)}`);
    const found = entry;
    const item = found.item as GradientFillItem | GradientStrokeItem;
    const owner = holder;
    const label = `${quoted(owner)} gradient(${n})`;
    return {
      start: propertyHandle(state, () => fieldTarget<Vec2>(owner, item, found.pointer, 'start', `${label} start`, 'vector', coerceVec(`${label} start`))),
      end: propertyHandle(state, () => fieldTarget<Vec2>(owner, item, found.pointer, 'end', `${label} end`, 'vector', coerceVec(`${label} end`))),
      opacity: propertyHandle(state, () => fieldTarget<number>(owner, item, found.pointer, 'opacity', `${label} opacity`, 'number', coerceNum(`${label} opacity`))),
      colors: refusedHandle(() => new MotionError(
        'GRADIENT_ANIM_REJECTED',
        `${label}: gradient stops cannot be keyed from a script (ADBE Vector Grad Colors is NO_VALUE for setValue); crossfade two gradient fills with fill opacity instead`,
        { at: `${owner.id}${found.pointer}/stops` },
      )),
    };
  };

  const clipWarning = (holder: Layer, what: string): void => {
    if (staticStrokeClip(compOf(holder), holder)) reportOnce(state, 'warn', 'STROKE_MASK_STATIC', holder.id, `${quoted(holder)}: ${what} is keyed, but the stroke clip is a mask built from frame 0, so it stays behind`);
  };

  const pathBase = (holder: Layer, item: PathItem, pointer: string, label: string): Target<BezierPath> => ({
    comp: compOf(holder), layer: holder, pointer: `${pointer}/path`, label, family: 'path',
    coerce: (v) => bezier(v, label),
    read: () => item.path,
    write: (track) => {
      item.path = track;
    },
    touched: () => clipWarning(holder, label),
  });

  const pathHandle = (n: number): PathHandle => {
    const { holder, entry } = entryOf('path', n, 'bg');
    const item = entry.item as PathItem;
    const label = `${quoted(holder)} path(${n})`;
    const target = (): Target<BezierPath> => pathBase(holder, item, entry.pointer, label);
    const ref: PathRef = { comp: compOf(holder), layer: holder, pointer: `${entry.pointer}/path` };
    const morphTo: PathHandle['morphTo'] = (to, o) => {
      if (o === undefined || o === null || typeof o !== 'object') throw invalid(`${label}: morphTo(target, { at, dur, ease? }), got ${show(o)}`);
      checkOptions(o, ['at', 'dur', 'ease', 'correspondence', 'inPlace', 'force'], `${label} morphTo()`);
      const t = target();
      const track = t.read();
      if ('keys' in track && track.owner === 'human' && o.force !== true) {
        throw new MotionError('HUMAN_TRACK', `${label}: an animator edited these keys (owner human); pass { force: true } to rewrite them`, { at: `${holder.id}${t.pointer}` });
      }
      const report = (code: string, message: string): void => void state.report.push(motionItem('info', code, `${label}: ${message}`, `${holder.id}${t.pointer}`));
      const at = toFrames(o.at, t.comp.fps, report);
      if (o.dur === undefined) throw new MotionError('MOTION_DUR_REQUIRED', `${label}: morphTo needs dur`);
      const dur = toFrames(o.dur, t.comp.fps, report);
      if (dur <= 0) throw new MotionError('MOTION_DUR_REQUIRED', `${label}: dur must be at least one frame, got ${dur}`);
      const correspondence = o.correspondence ?? 'arclength';
      if (correspondence !== 'arclength' && correspondence !== 'index') throw invalid(`${label}: correspondence is 'arclength' or 'index', got ${show(correspondence)}`);
      const ctx = keyContext(state, t, track);
      const other = to !== null && typeof to === 'object' ? PATHS.get(to) : undefined;
      let targetPath: BezierPath;
      const landing = at + dur;
      const landingOf = (r: PathRef): number => (landing * r.comp.fps) / ref.comp.fps;
      // a script is never type-checked
      const inPlace: unknown = o.inPlace;
      if (inPlace !== undefined && typeof inPlace !== 'boolean') throw invalid(`${label}: inPlace is true or false, got ${show(inPlace)}`);
      let raw: BezierPath | undefined;
      /** The target's space to the source's at the landing, both layers as they stand at this line. */
      const carried = (): Mat2x3 => {
        const target = other as PathRef;
        const seconds = landing / ref.comp.fps;
        const space = multiply(acrossComps(state.doc, ref.comp, target.comp, seconds, label), morphSpace(target, label, landingOf(target)));
        const own = morphSpace(ref, label, landingOf(ref));
        try {
          return multiply(invert(own), space);
        } catch {
          throw invalid(`${label} morphTo: "${ref.layer.figmaName ?? ref.layer.name}" has no size at frame ${landing}, where the morph lands, so the target has no place in it. Pass { inPlace: true } to morph where it stands, or a value from path('M...') as the target`);
        }
      };
      if (other !== undefined) {
        // 7.4 step 1: read both in their own layer space and carry the target into the source's, where the morph lands. inPlace
        // needs no landing, since the target moves onto the source's middle whatever the layers do
        const value = other.layer.kind === 'shape' ? itemPath(other) : undefined;
        if (value === undefined) throw invalid(`${label}: the morph target is not a path`);
        raw = value;
        targetPath = inPlace === true ? value : mapPath(value, carried());
      } else {
        targetPath = bezier(to, `${label} morphTo target`);
      }
      const source = valueAt(track, at, ctx);
      const [cx, cy] = centreOf(source);
      const [tx, ty] = centreOf(targetPath);
      if (inPlace === true) {
        targetPath = moved(targetPath, [cx - tx, cy - ty]);
      } else {
        const away = Math.hypot(tx - cx, ty - cy);
        const span = Math.max(...source.v.map((q) => Math.hypot(q[0] - cx, q[1] - cy)));
        if (away > Math.max(span, 1)) report('MORPH_TRAVELS', `the target sits ${Math.round(away)} px away, so the shape travels there as it morphs; pass { inPlace: true } to morph where it stands`);
      }
      const { from: a, to: b } = morphPaths(source, targetPath, { correspondence });
      // one track keeps one vertex count, and the keys around this segment were written at the old one
      const stale = 'keys' in track ? track.keys.filter((k) => (k.t < at || k.t > landing) && k.v.v.length !== a.v.length) : [];
      if (stale.length > 0) throw invalid(`${label} morphTo: this morph needs ${a.v.length} vertices, and the key at frame ${(stale[0] as { t: number }).t} holds ${(stale[0] as { v: BezierPath }).v.v.length}: a track keeps one count, so in a chain of morphs write the one with the most vertices first`);
      const next = insertSegment(track, a, b, at, dur, o.ease, ctx);
      if ('keys' in next) next.authored = { kind: 'morph', from: holder.id, to: other !== undefined ? other.layer.id : 'path', correspondence };
      t.touched?.();
      t.write(next);
      noteShared(state, t);
      noteLine(state, t);
      if (raw === undefined || inPlace === true) return;
      // read as the two layers stood at this line, so a transform keyed further down moves the landing with no other sign of it
      const landed = centreOf(targetPath);
      const wanted = centreOf(raw);
      state.afterScript?.push(() => {
        const at2 = `${holder.id}${t.pointer}`;
        const warn = (message: string): void => void state.report.push(motionItem('warn', 'MORPH_LANDING_MOVED', `${label}: ${message}`, at2));
        try {
          const a = apply(morphSpace(ref, label, landingOf(ref)), landed);
          const b = apply(acrossComps(state.doc, ref.comp, (other as PathRef).comp, landing / ref.comp.fps, label), apply(morphSpace(other as PathRef, label, landingOf(other as PathRef)), wanted));
          const off = Math.hypot(a[0] - b[0], a[1] - b[1]);
          if (off > 0.05) warn(`a layer it reads was keyed after this morphTo, so it lands ${Math.round(off * 10) / 10} px from the target at frame ${landing}; write morphTo below those keys`);
        } catch (e) {
          if (!(e instanceof MotionError)) throw e;
          warn(e.message.replace(/^MOTION_ANIMATED_ANCESTOR: /, ''));
        }
      });
    };
    const handle: PathHandle = { ...propertyHandle(state, target), morphTo };
    PATHS.set(handle, ref);
    return handle;
  };

  const rectHandles = (n: number): ReturnType<LayerHandle['rect']> => {
    const { holder, entry } = entryOf('rect', n, 'bg');
    const label = `${quoted(holder)} rect(${n})`;
    if (entry.item.kind === 'path') {
      const item = entry.item;
      const base = pathBase(holder, item, entry.pointer, label);
      const touched = (): void => clipWarning(holder, label);
      return {
        size: propertyHandle(state, () => squircleTarget<Vec2>(state, base, item, 'size', touched)),
        radii: propertyHandle(state, () => squircleTarget<Radii>(state, base, item, 'radii', touched)),
        smoothing: propertyHandle(state, () => squircleTarget<number>(state, base, item, 'smoothing', touched)),
        roundness: refusedHandle(() => notAnimatable(`${label} is a squircle path, which has no roundness; key rect(${n}).radii`)),
      };
    }
    const item = entry.item as RectItem;
    const refused = (what: string): MotionError =>
      notAnimatable(`${label} is a parametric rect, which has no ${what}; key rect(${n}).roundness, or make a squircle with comp.add.squircle`);
    return {
      size: propertyHandle(state, () => {
        const target = fieldTarget<Vec2>(holder, item, entry.pointer, 'size', `${label} size`, 'vector', coerceVec(`${label} size`));
        target.touched = () => clipWarning(holder, `${label} size`);
        return target;
      }),
      roundness: propertyHandle(state, () => fieldTarget<number>(holder, item, entry.pointer, 'roundness', `${label} roundness`, 'number', coerceNum(`${label} roundness`))),
      radii: refusedHandle(() => refused('per-corner radii')),
      smoothing: refusedHandle(() => refused('corner smoothing')),
    };
  };

  const trimHandle = (field: 'start' | 'end' | 'offset'): PropertyHandle<number> =>
    propertyHandle(state, () => {
      if (layer.kind !== 'shape') throw notAnimatable(`${name} is a ${layer.kind} layer: trim works on shape layers`);
      if (isGuide(layer)) throw notAnimatable(`${name} is a guide and draws nothing to trim; trim the shape you see, such as a child or sel('» ${layer.figmaName ?? layer.name} stroke')`);
      const entry = trimItemOf(state, layer);
      const label = `${name} trim ${field}`;
      return fieldTarget<number>(layer, entry.item, entry.pointer, field, label, 'number', coerceNum(label));
    });

  const textLayer = (what: string): TextLayer => {
    if (layer.kind !== 'text') throw notAnimatable(`${name} is a ${layer.kind} layer: ${what} works on text layers`);
    return layer;
  };

  const animatorHandle = <T>(prop: keyof typeof TEXT_DEFAULTS, family: Target<T>['family'], coerce: (v: unknown) => T): TextPropertyHandle<T> =>
    settableHandle(state, () => {
      const text = textLayer(`text.${prop}`);
      const { index, animator } = animatorOf(text);
      return {
        comp, layer, pointer: `/animators/${index}/props/${prop}`, label: `${name} text.${prop}`, family, coerce,
        read: () => (animator.props[prop] ?? { k: TEXT_DEFAULTS[prop] }) as Animated<T>,
        write: (track) => {
          (animator.props as Record<string, unknown>)[prop] = track;
        },
      };
    });

  /** The selector of the aeb animator (L-22), made with the animator when no text.* verb has run yet. */
  const selectorOf = (what: string): { index: number; animator: TextAnimator; selector: RangeSelector } => {
    const text = textLayer(what);
    const { index, animator } = animatorOf(text);
    if (animator.selectors.length === 0) animator.selectors.push(fullRange());
    const selector = animator.selectors[0] as RangeSelector;
    if (selector.units !== 1) throw notAnimatable(`${name}: text.range works in percent, and this layer's aeb selector is in Index units`);
    // read when the script ends, so the order of the lines does not matter: an animator property with a selector over it is the point
    state.afterScript?.push(() => {
      if (!animatorIsInert(animator)) return;
      reportOnce(state, 'warn', 'TEXT_RANGE_INERT', layer.id, `${name}: text.range selects glyphs, and no text.* value changes them, so nothing moves; a reveal also needs one such as text.opacity.set(0)`);
    });
    return { index, animator, selector };
  };

  const rangeHandle = (field: keyof typeof RANGE_DEFAULTS): TextPropertyHandle<number> =>
    settableHandle(state, () => {
      const { index, selector } = selectorOf(`text.range.${field}`);
      const label = `${name} text.range.${field}`;
      return {
        comp, layer, pointer: `/animators/${index}/selectors/0/${field}`, label, family: 'number', coerce: coerceNum(label),
        read: () => selector[field],
        write: (track) => {
          selector[field] = track;
        },
      };
    });

  const textRange = (): TextRangeHandle => {
    const range: TextRangeHandle = {
      start: rangeHandle('start'),
      end: rangeHandle('end'),
      offset: rangeHandle('offset'),
      basedOn: (unit) => {
        const { selector } = selectorOf('text.range.basedOn');
        // a script is never type-checked
        const value = Object.hasOwn(BASED_ON, unit) ? BASED_ON[unit] : undefined;
        if (value === undefined) throw invalid(`${name}: text.range.basedOn takes ${Object.keys(BASED_ON).map((k) => `'${k}'`).join(', ')}, got ${show(unit)}`);
        selector.basedOn = value;
      },
    };
    labelApi(range, { name: `${name} text.range`, code: 'MOTION_SCRIPT_INVALID' });
    return range;
  };

  const docHandle = (): PropertyHandle<TextDocument> =>
    propertyHandle(state, () => {
      const text = textLayer('text.doc');
      const label = `${name} text.doc`;
      const current = (): TextDocument => ('k' in text.doc ? text.doc.k : (text.doc.keys[0] as { v: TextDocument }).v);
      return {
        comp, layer, pointer: '/doc', label, family: 'doc',
        // a script cannot read the document, so a partial one fills in from the rest
        coerce: (v) => {
          if (v === null || typeof v !== 'object' || Array.isArray(v)) throw invalid(`${label}: a value is a TextDocument (or part of one), got ${show(v)}`);
          const given = v as Partial<TextDocument>;
          const merged: TextDocument = textValues(state, { ...structuredClone(current()), ...structuredClone(given) }, given, label);
          merged.text = merged.text.replace(/\r\n|\n/g, '\r'); // a paragraph break is \r (3.2)
          return merged;
        },
        read: () => text.doc,
        write: (track) => {
          text.doc = track;
        },
      };
    });

  /**
   * An effect's opacity is the IR's 0 to 1 (P2-30), where every other opacity in this API is percent. 100 reads like the others and would
   * pass a run and a render, then fail the build as 25500 of AE's 255, a number the script never wrote (L-44), and a value below 0 the same
   * way as -127.5 (L-56). 1 meant as percent cannot be told. Up to 2 is a slip past the end, not a percent, so the number to write is the end.
   */
  const fraction = (flabel: string) => (v: unknown): number => {
    const x = num(v, flabel);
    if (x < 0) throw invalid(`${flabel} runs from 0 to 1, so ${show(v)} is below none at all; write 0`);
    if (x > 1) throw invalid(`${flabel} runs from 0 to 1, not in percent as a layer's opacity does, so ${show(v)} is past full strength; write ${x < 2 ? 1 : Math.min(1, x / 100)}`);
    return x;
  };

  /**
   * A relative `from()` on an effect's opacity, judged where it lands (L-56). What the script wrote is a step, so a refusal is about the
   * step (L-64): `fraction`'s "write 1" keeps its relative and lands past the end again, for ever, and its "write 0" passes as a flat
   * track. It says the step, where that lands, and the step that lands on the end. A segment that ends on that end, on a target or on the
   * rest, would have that step write a flat track, so it says so and names the step to the other end (L-67). A printed step has twelve
   * digits where those still land inside.
   */
  const fractionStep = (flabel: string) => (rest: number, by: number, goal: () => number): number => {
    const lands = rest + by;
    if (lands >= 0 && lands <= 1) return lands;
    const stepTo = (end: number): string => {
      const exact = end - rest;
      const short = Number(exact.toPrecision(12));
      return `a step of ${show(rest + short >= 0 && rest + short <= 1 ? short : exact)} lands on ${end}`;
    };
    const [end, other] = lands > 1 ? [1, 0] : [0, 1];
    // rounded onto the end it would read as landing there and past it in one sentence, so that one prints in full, as stepTo does
    const full = Number(lands.toPrecision(12));
    const landed = brief(lands) !== show(end) ? brief(lands) : show(full === end ? lands : full);
    const head = lands > 1 ? `${flabel} runs from 0 to 1, not in percent as a layer's opacity does, so a step of ${show(by)} lands on ${landed}, past full strength` : `${flabel} runs from 0 to 1, so a step of ${show(by)} lands on ${landed}, below none at all`;
    throw invalid(holds(end, goal()) ? `${head}; the segment ends on ${end}, so a step that lands there writes a flat track; ${stepTo(other)}` : `${head}; ${stepTo(end)}`);
  };

  const effectHandles = (query: string): Record<string, PropertyHandle<unknown>> => {
    // its own name first; the default name then reaches an effect that was renamed, or never named
    let i = layer.effects.findIndex((e) => e.name === query || (e.kind === 'raw' && e.matchName === query));
    if (i < 0) i = layer.effects.findIndex((e) => EFFECT_NAMES[e.kind] === query);
    const effect = layer.effects[i];
    if (effect === undefined) {
      const names = layer.effects.map((e) => e.name ?? EFFECT_NAMES[e.kind] ?? e.kind);
      throw notAnimatable(`${name} has no effect ${JSON.stringify(query)}; it has ${names.length > 0 ? names.join(', ') : 'no effects'}`);
    }
    const label = `${name} effect ${JSON.stringify(query)}`;
    const out: Record<string, PropertyHandle<unknown>> = {};
    if (effect.kind === 'raw') {
      effect.params.forEach((param, j) => {
        out[param.matchName] = propertyHandle<unknown>(state, () => {
          const sample = 'k' in param.value ? param.value.k : param.value.keys[0]?.v;
          const array = Array.isArray(sample);
          const coerce = (v: unknown): unknown => (array ? structuredClone(v) : num(v, `${label} ${param.matchName}`));
          return fieldTarget<unknown>(layer, param, `/effects/${i}/params/${j}`, 'value', `${label} ${param.matchName}`, array ? 'vector' : 'number', coerce);
        });
      });
      return out;
    }
    const fields = EFFECT_FIELDS[effect.kind];
    if (fields === undefined) throw notAnimatable(`${label} has nothing a key can drive`);
    for (const [field, family] of Object.entries(fields)) {
      out[field] = propertyHandle<unknown>(state, () => {
        const flabel = `${label} ${field}`;
        const coerce = family === 'color' ? parseColor : family === 'vector' ? (v: unknown): Vec2 => vec2(v, flabel) : field === 'opacity' ? fraction(flabel) : (v: unknown): number => num(v, flabel);
        const target = fieldTarget<unknown>(layer, effect, `/effects/${i}`, field, flabel, family, coerce);
        return field === 'opacity' ? { ...target, step: fractionStep(flabel) } : target;
      });
    }
    return out;
  };

  const styleHandles = (kind: string): Record<string, PropertyHandle<unknown>> => {
    const out: Record<string, PropertyHandle<unknown>> = {};
    const reject = (field: string): MotionError => new MotionError(
      'STYLE_ANIM_REJECTED',
      `${name} style ${JSON.stringify(kind)} ${field}: a layer style cannot be animated from a script, since the document holds its fields as plain numbers. After the build, key it by hand in After Effects, under Layer Styles on this layer`,
      { at: `${layer.id}/styles/${kind}` },
    );
    for (const field of STYLE_FIELDS) out[field] = refusedHandle(() => reject(field));
    return out;
  };

  const timeRemap = propertyHandle<number>(state, () => {
    if (layer.kind !== 'precomp') throw notAnimatable(`${name} is a ${layer.kind} layer: timeRemap works on precomp layers, sel('X:precomp')`);
    return {
      comp, layer, pointer: '/timeRemap', label: `${name} timeRemap`, family: 'number',
      coerce: coerceNum(`${name} timeRemap`),
      read: () => layer.timeRemap ?? { k: 0 },
      write: (track) => {
        layer.timeRemap = track;
      },
    };
  });

  const scale = propertyHandle<Vec2>(state, () => scaleTarget(true), { abs: () => propertyHandle<Vec2>(state, () => scaleTarget(false)) });

  const handle: LayerHandle = {
    id: layer.id,
    position: positionHandle(),
    anchor: propertyHandle<Vec2>(state, () => transformTarget<Vec2>('anchor', 'vector', coerceVec(`${name} anchor`))),
    scale,
    rotation: propertyHandle<number>(state, () => transformTarget<number>('rotation', 'number', coerceNum(`${name} rotation`))),
    opacity: propertyHandle<number>(state, opacityTarget),
    path: pathHandle,
    fill: fillHandles,
    stroke: strokeHandles,
    gradient: gradientHandles,
    rect: rectHandles,
    trim: { start: trimHandle('start'), end: trimHandle('end'), offset: trimHandle('offset') },
    text: {
      doc: docHandle(),
      opacity: animatorHandle<number>('opacity', 'number', coerceNum(`${name} text.opacity`)),
      position: animatorHandle<Vec2>('position', 'vector', coerceVec(`${name} text.position`)),
      scale: animatorHandle<Vec2>('scale', 'vector', coerceVec(`${name} text.scale`)),
      rotation: animatorHandle<number>('rotation', 'number', coerceNum(`${name} text.rotation`)),
      tracking: animatorHandle<number>('tracking', 'number', coerceNum(`${name} text.tracking`)),
      range: textRange(),
    },
    effect: effectHandles,
    style: styleHandles,
    timeRemap,
    marker: (frame, text) => {
      if (typeof text !== 'string') throw invalid(`${name}: marker(frame, name) takes a string, got ${show(text)}`);
      const t = toFrames(frame, comp.fps, (code, message) => void state.report.push(motionItem('info', code, `${name} marker: ${message}`, layer.id)));
      layer.markers.push({ t, comment: text });
    },
    parentTo: (h, o) => {
      if (o !== undefined && (o === null || typeof o !== 'object')) throw invalid(`${name}: parentTo(handle, { at }), got ${show(o)}`);
      checkOptions(o, ['at'], `${name} parentTo()`);
      const report = (code: string, message: string): void => void state.report.push(motionItem('info', code, `${name} parentTo: ${message}`, layer.id));
      const at = o?.at === undefined ? undefined : toFrames(o.at, comp.fps, report);
      reparent(state, layer, h === null ? null : boundOf(h, `${name}: parentTo()`).layer, at);
    },
    moveAbove: (h) => moveLayer(bound, boundOf(h, `${name}: moveAbove()`), 'above'),
    moveBelow: (h) => moveLayer(bound, boundOf(h, `${name}: moveBelow()`), 'below'),
    duplicate: (newName) => duplicateLayer(state, bound, newName),
    helpers: () => helpersOf(comp, layer.id).reverse().map((h) => layerHandle(state, { comp, layer: h })),
    isolate: (mode: unknown) => {
      if (mode === 'stroke') {
        throw new MotionError('ISOLATE_STROKE_DEFERRED', `${name}: isolate('stroke') is not built: precomposing one covered shape does not fix a fill fade; use isolate('auto')`, { at: layer.id });
      }
      if (mode !== 'auto' && mode !== 'precomp' && mode !== false) throw invalid(`${name}: isolate takes 'auto', 'precomp' or false, got ${show(mode)}`);
      layer.isolate = mode;
    },
  };
  LAYERS.set(handle, bound);
  handles.set(layer, handle);
  labelApi(handle, { name, code: 'PROPERTY_NOT_ANIMATABLE' });
  return handle;
}

/** pathSpace, with what to do when a chain is animated. */
function morphSpace(ref: PathRef, label: string, frame: number): Mat2x3 {
  try {
    return pathSpace(ref, frame);
  } catch (e) {
    if (!(e instanceof MotionError) || e.code !== 'MOTION_ANIMATED_ANCESTOR') throw e;
    const why = e.message.replace(/^MOTION_ANIMATED_ANCESTOR: /, '');
    throw new MotionError(e.code, `${label} morphTo: ${why}. Key the layers themselves rather than a parent, or pass a value from path('M...') as the target`, { at: ref.layer.id });
  }
}

function itemPath(ref: PathRef): BezierPath | undefined {
  if (ref.layer.kind !== 'shape') return undefined;
  let cur: unknown = ref.layer;
  for (const seg of ref.pointer.split('/').slice(1)) cur = (cur as Record<string, unknown>)[seg];
  const track = cur as Animated<BezierPath>;
  return 'k' in track ? track.k : track.keys[0]?.v;
}
