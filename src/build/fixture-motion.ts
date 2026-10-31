// The Phase 2 build fixtures. They write IR by hand, so they need neither the motion API nor anything else under src/motion:
// the build must hold on its own, and the exit test in test/motion runs the real script.
//
// motionExampleDoc: the section 7 example's end state on test/fixtures/ir/motion-example.aeir.json, as finishMotion leaves
//   it (compile comes later, in buildAe; the motion-stage plan is applied here): keys, a hold, an `ae` ease, springs with
//   `authored` and `baked`, a morph, a time remap, text animators with a full range selector, a new null, a new solid and
//   a comp marker. The morph target is a shifted copy of the source, not a real 12-to-8 morph (src/motion/morph.ts owns that).
// keyEveryStatic: every static property of a document turned into a two-key track, so a build proves each key kind on one
//   real document instead of a hand-picked list.
// stressDoc: dense LINEAR spring keys on many layers, the shape that fills chunks fastest.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AeKeyData, AeirProject, Animated, BezierPath, Comp, Footage, Keyframe, Layer, NullLayer, RGB, ShapeGroup, ShapeLayer, SolidLayer, TextAnimator, TextDocument, TextLayer, Vec2 } from '../ir/types.ts';
import { springSample, springSettle } from '../shared/index.ts';
import { applyPlan, planIsolation } from '../plan/index.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const MOTION_FIXTURE = path.resolve(HERE, '../../test/fixtures/ir/motion-example.aeir.json');
const NULL_ID = 'cl:01JBPH2C7R0000000000000000';
const SOLID_ID = 'cl:01JBPH2C7R0000000000000001';
const DIM_FOOTAGE = 'solid:dim';

const OUT_QUINT = { easeOut: { x: 0.22, y: 1 } };
const OUT_QUINT_IN = { easeIn: { x: 0.36, y: 1 } };

function track<T>(a: T, b: T, t0: number, t1: number, ease: { out?: Partial<Keyframe<T>>; in?: Partial<Keyframe<T>> } = {}): Animated<T> {
  return { keys: [{ t: t0, v: a, ...ease.out }, { t: t1, v: b, ...ease.in }], owner: 'motion' };
}

/** A spring baked per frame as motion-compile writes it: LINEAR keys, `authored`, `baked`, the last key snapped to `to`. */
export function bakedSpring(from: number[], to: number[], at: number, stiffness: number, damping: number): Animated<Vec2> {
  const params = { from, to, stiffness, damping };
  const s = springSettle(params, 30, 300);
  const keys: Keyframe<Vec2>[] = [];
  for (let f = 0; f <= s.frame; f++) keys.push({ t: at + f, v: (f === s.frame ? to : springSample(params, f / 30)) as Vec2 });
  return {
    keys,
    owner: 'motion',
    authored: { kind: 'spring', mass: 1, stiffness, damping, velocity: 0, from, to, at, settleFrame: at + s.frame },
    baked: { kind: 'spring', from: at, to: at + s.frame, everyFrame: 1, smooth: false, settled: 'threshold' },
  };
}

const named = (comp: Comp, name: string): Layer => {
  const hit = comp.layers.find((l) => l.figmaName === name || l.name === name);
  if (!hit) throw new Error(`fixture-motion: no layer ${name}`);
  return hit;
};

const firstGroup = (l: Layer): ShapeGroup => (l as ShapeLayer).contents[0] as ShapeGroup;

function trackingAnimator(l: TextLayer): void {
  l.animators = [{
    name: 'aeb',
    selectors: [{ start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 }],
    props: { tracking: track<number | number[] | RGB>(200, 0, 0, 20) },
  }];
}

const newLayerBase = {
  role: 'content' as const,
  inPoint: 0,
  outPoint: 60,
  startTime: 0,
  ae: { label: 6, shy: false, guide: false, locked: false, enabled: true },
  blend: 'NORMAL' as const,
  transform: { anchor: { k: [0, 0] as Vec2 }, position: { k: [0, 0] as Vec2 }, scale: { k: [100, 100] as Vec2 }, rotation: { k: 0 } },
  opacity: { k: 100 },
  masks: [],
  effects: [],
  styles: [],
  markers: [],
  createdBy: { stage: 'motion' as const, script: 'test/motion/example.ts' },
};

/** The section 7 end state, plan applied, ready for buildAe. */
export function motionExampleDoc(): AeirProject {
  const doc = JSON.parse(readFileSync(MOTION_FIXTURE, 'utf8')) as AeirProject;
  const comp = doc.comps[0] as Comp;
  doc.meta.source = { kind: 'motion', script: 'test/motion/example.ts', base: doc.id, from: doc.meta.source };
  comp.durationFrames = 60;
  comp.workArea = [0, 60];
  for (const l of comp.layers) l.outPoint = Math.min(l.outPoint, 60);

  const card = named(comp, 'Card');
  const rest = (card.transform.position as { k: Vec2 }).k;
  card.transform.position = {
    keys: [{ t: 0, v: [rest[0], rest[1] + 40], ...OUT_QUINT, to: [0, 0], ti: [0, 0] }, { t: 18, v: rest, ...OUT_QUINT_IN, to: [0, 0], ti: [0, 0] }],
    owner: 'motion',
  };
  card.opacity = track(0, 100, 0, 18, { out: { easeOut: { x: 0.33, y: 1 } }, in: { easeIn: { x: 0.68, y: 1 } } });
  card.isolate = 'auto';

  ['Item 1', 'Item 2', 'Item 3', 'Item 4'].forEach((n, i) => {
    named(comp, n).transform.scale = bakedSpring([80, 80], [100, 100], i * 3, 180, 14);
  });

  const hero = named(comp, 'Hero');
  hero.transform.scale = track<Vec2>([108, 108], [100, 100], 0, 60);
  const heroAe = (): AeKeyData => ({ interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 33.33 }], easeOut: [{ speed: 0, influence: 75 }], temporalContinuous: false, temporalAutoBezier: false });
  hero.transform.rotation = { keys: [{ t: 0, v: -6, ae: heroAe() }, { t: 24, v: 0, ae: heroAe() }], owner: 'motion' };

  const bgFill = firstGroup(named(comp, '» Card bg')).items.find((x) => x.kind === 'fill');
  if (bgFill?.kind === 'fill') bgFill.color = track<RGB>([0.18, 0.357, 1], [0.106, 0.247, 0.8], 0, 30);
  const stroke = firstGroup(named(comp, '» Card stroke')).items.find((x) => x.kind === 'stroke');
  if (stroke?.kind === 'stroke') stroke.width = { keys: [{ t: 0, v: 2, hold: true }, { t: 10, v: 4, hold: true }], owner: 'motion' };

  for (const n of ['Card title', 'Card price']) trackingAnimator(named(comp, n) as TextLayer);

  const fab = named(comp, 'Fab');
  const fabRest = (fab.transform.position as { k: Vec2 }).k;
  const fabSpring = bakedSpring(fabRest, [320, 640], 12, 220, 18);
  fab.transform.position = fabSpring;
  const settle = (fabSpring as { baked: { to: number } }).baked.to;
  fab.opacity = track(100, 0, settle, settle + 10);

  const menuPath = firstGroup(named(comp, 'Menu')).items.find((x) => x.kind === 'path');
  if (menuPath?.kind === 'path') {
    const from = (menuPath.path as { k: BezierPath }).k;
    const to: BezierPath = { ...from, v: from.v.map((p) => [p[0] + 3, p[1] - 2] as Vec2) };
    menuPath.path = track(from, to, 0, 12, { out: { easeOut: { x: 0.65, y: 0 } }, in: { easeIn: { x: 0.35, y: 1 } } });
  }

  (named(comp, 'Spinner') as Layer & { timeRemap?: Animated<number> }).timeRemap = track(0, 30, 0, 60, { out: { easeOut: { x: 0.37, y: 0 } }, in: { easeIn: { x: 0.63, y: 1 } } });

  const header = named(comp, 'Header');
  header.opacity = track(100, 0, 0, 30);
  header.isolate = 'auto';

  const ctrl: NullLayer = { ...structuredClone(newLayerBase), id: NULL_ID, name: 'List ctrl', kind: 'null' };
  comp.layers.splice(comp.layers.indexOf(named(comp, 'Item 1')), 0, ctrl);
  // parentTo(ctrl) rebases at the frame the chains land on (L-10), where Card is back at rest: the items keep their place in the
  // design, so the position takes the old chain's translation there
  for (const n of ['Item 1', 'Item 2', 'Item 3', 'Item 4']) {
    const item = named(comp, n);
    const p = (item.transform.position as { k: Vec2 }).k;
    item.transform.position = { k: [p[0] + 40, p[1] + 364] };
    item.parent = NULL_ID;
  }
  const footage: Footage = { id: DIM_FOOTAGE, name: 'Dim', folder: 'folder:12:1/Solids', source: { kind: 'solid', color: [0, 0, 0], width: comp.width, height: comp.height } };
  doc.footage.push(footage);
  const dim: SolidLayer = { ...structuredClone(newLayerBase), id: SOLID_ID, name: 'Dim', kind: 'solid', footage: DIM_FOOTAGE };
  dim.opacity = track(0, 60, 0, 12);
  comp.layers.splice(comp.layers.indexOf(named(comp, 'Card')) + 1, 0, dim);
  comp.markers.push({ t: 0, comment: 'intro', duration: 30 });

  const planOpts = { components: 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: false, stage: 'motion' } as const;
  return applyPlan(doc, planIsolation(doc, planOpts));
}

// ---------------------------------------------------------------- every key kind

/**
 * What keyEveryStatic leaves static: the repeater's skew, skewAxis and opacity have no AE property (measured p06, a keyed one
 * is TRACK_NOT_EMITTED) and a text layer's anchor is importer-owned (TEXT_ANCHOR_LOCKED).
 */
function staysStatic(pointer: string, layer: Layer, item: Record<string, unknown>): boolean {
  if (layer.kind === 'text' && pointer === '/transform/anchor') return true;
  return item['kind'] === 'repeater' && /\/transform\/(skew|skewAxis|opacity)$/.test(pointer);
}

// a second value inside every property's AE range (Star Points stops at 3, percentages at 100, effect opacity at 1)
function nextValue(v: unknown): unknown {
  if (typeof v === 'number') return v > 50 ? v * 0.5 : v > 1 ? v + 1 : v === 0 ? 0.5 : v * 0.5;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? (x === 0 ? 0.25 : x * 0.5) : x));
  const o = v as Partial<BezierPath> & Partial<TextDocument>;
  if (Array.isArray(o.v)) return { ...o, v: o.v.map((p) => [p[0] + 1, p[1] + 2]) };
  if (typeof o.text === 'string') return { ...o, text: `${o.text}!`, runs: [] };
  throw new Error(`fixture-motion: no second value for ${JSON.stringify(v).slice(0, 60)}`);
}

/** An animator with every property the IR names and one range selector, static, for keyEveryStatic to key. */
export function fullAnimator(name: string, units: 1 | 2): TextAnimator {
  return {
    name,
    selectors: [{ start: { k: 10 }, end: { k: 90 }, offset: { k: 5 }, units, basedOn: 1, shape: 1, mode: 1 }],
    props: {
      opacity: { k: 50 }, position: { k: [4, 5] }, scale: { k: [90, 95] }, rotation: { k: 3 }, tracking: { k: 20 },
      fillColor: { k: [1, 0, 0] }, strokeWidth: { k: 2 }, lineSpacing: { k: [1, 2] },
    },
  };
}

const STRUCTURAL = new Set(['ae', 'origin', 'markers', 'keys', 'stops', 'crop', 'place']);

/** Key every `{ k }` field of a document's layers in place, frames 2 and 22. Returns the plain pointers keyed, per layer id. */
export function keyEveryStatic(doc: AeirProject): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      const done: string[] = [];
      const stack: { node: unknown; at: string; item: Record<string, unknown> }[] = [{ node: layer, at: '', item: layer as unknown as Record<string, unknown> }];
      while (stack.length) {
        const cur = stack.pop() as (typeof stack)[number];
        if (!cur.node || typeof cur.node !== 'object') continue;
        if (Array.isArray(cur.node)) {
          cur.node.forEach((x, i) => stack.push({ node: x, at: `${cur.at}/${i}`, item: cur.item }));
          continue;
        }
        const o = cur.node as Record<string, unknown>;
        const item = typeof o['kind'] === 'string' ? o : cur.item;
        for (const [k, v] of Object.entries(o)) {
          if (STRUCTURAL.has(k)) continue;
          const p = `${cur.at}/${k}`;
          if (!v || typeof v !== 'object' || Array.isArray(v) || !('k' in v)) {
            stack.push({ node: v, at: p, item });
            continue;
          }
          if (staysStatic(p, layer, item)) continue;
          const value = (v as { k: unknown }).k;
          o[k] = { keys: [{ t: 2, v: value, easeOut: { x: 0.25, y: 0.1 } }, { t: 22, v: nextValue(value), easeIn: { x: 0.75, y: 0.9 } }], owner: 'motion' };
          done.push(p);
        }
      }
      out.set(layer.id, done);
    }
  }
  return out;
}

// ---------------------------------------------------------------- stress

/** `layers` shape layers, each with a `keys`-frame baked spring on Position: dense LINEAR keys, as a long spring gives. */
export function stressDoc(layers: number, keys: number): AeirProject {
  const doc = JSON.parse(readFileSync(MOTION_FIXTURE, 'utf8')) as AeirProject;
  const comp = doc.comps[0] as Comp;
  const template = named(comp, 'Hero') as ShapeLayer;
  comp.durationFrames = keys + 30;
  comp.workArea = [0, keys + 30];
  for (let i = 0; i < layers; i++) {
    const l = structuredClone(template);
    l.id = `fig:77:${i}`;
    l.name = `Dense ${i}`;
    l.figmaName = `Dense ${i}`;
    l.outPoint = comp.durationFrames;
    delete l.origin;
    // a slow, barely damped spring, sampled by hand so each layer's numbers differ and no two keys compress alike
    const list: Keyframe<Vec2>[] = [];
    for (let f = 0; f < keys; f++) {
      const u = f / 30;
      const e = Math.exp(-0.15 * u) * Math.sin(2.1 * u + i);
      list.push({ t: f, v: [200 + i * 0.37 + 100 * (1 - e), 300 - i * 0.21 + 100 * (1 + e)] });
    }
    l.transform.position = {
      keys: list,
      owner: 'motion',
      authored: { kind: 'spring', mass: 1, stiffness: 4.4, damping: 0.3, velocity: 0, from: [0, 0], to: [300, 400], at: 0, settleFrame: keys - 1 },
      baked: { kind: 'spring', from: 0, to: keys - 1, everyFrame: 1, smooth: false, settled: 'compEnd' },
    };
    comp.layers.push(l);
  }
  return doc;
}
