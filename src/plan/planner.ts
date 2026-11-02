// planIsolation (section 3.2, section 4 plan row): the isolation planner shared by the importers, the motion pass and the
// build. It returns PlanDecision[] and never changes its input.
//
// How it works: the planner walks a working copy of the document and, every time a rule needs a decision, emits it and
// applies it to the working copy at once (apply.ts in simulation mode). Later rules therefore see what earlier decisions
// made (the frame stroke helper a framePaints decision created gets its own stroke construction; a bundle precomp is the
// consumer a mask then mattes), and applyPlan(doc, decisions) on the real document reproduces the working copy exactly
// (two-phase raster decisions aside, whose assets the caller adds).
//
// Idempotence: a decision whose id is already in doc.plan is never emitted again, a kind that materializes once per target
// (precomps, guides, strokes, crops, skips, frame paints, rasters, combines) is never emitted twice for the same target, and
// every rule reads the materialized state (a precomp layer is not a container, a stroke with origin.figma.strokeTrick set
// is done), so planIsolation(applyPlan(doc, planIsolation(doc))) returns [].
//
// Stages (3.2): import may emit every kind; motion only precomp (from `isolate`), ctOff, helperBundle and groupOpacity;
// build only ctOff, evaluated on the final IR by the CT rule of section 2.
//
// The motion stage (5.2 step 2, 7.2 guards): a faded guide handle, or a layer the API marked `isolate: 'auto'`, is promoted
// to an isolation precomp, reason ISOLATE_AUTO. A container keeps its own transform (its keys stay on the same layer id) and
// its children, keys included, are re-based into the nested comp. A bundle whose primary is keyed is lifted: see
// isolateBundle. `isolate: false` opts a faded guide out, `isolate: 'precomp'` forces a bundle of one. A motion script
// rewrites tracks, so a rule may have to act again on a target it already acted on: opacity written to a shape layer by a
// re-run reaches the root group through a groupOpacity decision of a later pass (`params.pass`), and only that.
//
// Order of the import rules: no-paint skips (10.21), --flatten-plain-groups, `+` combines and the layer budget (10.7,
// 10.18), `*` rasters and unbuildable paints (10.14, 10.12), frame paints and image-filled frames (10.7, 10.22), stroke
// constructions (10.11), image crops (10.14), helper bundles, then per container scope from the deepest out: leaf opacity
// (10.9), mask sets and mattes (10.10), and the container's own precomp, clip precomp or guide (10.7, 10.8); then the
// stencil corners of a rounded clipping root (10.2); last the CT rule on every precomp layer that already existed.

import type { AeirProject, BezierPath, Comp, Layer, PlanDecision, PlanOptions, Vec2 } from '../ir/types.ts';
import { applyDecision, frameGeometry, subtreeSignature } from './apply.ts';
import { PlanError } from './codes.ts';
import { allGeometry, insideMasks, outsideMasks, strokeGeometry, transformPath, type FillGeometry } from './geometry.ts';
import { squirclePath } from '../shared/squircle.ts';
import {
  bundleFrame,
  chainTo,
  childNodes,
  containerFrame,
  containerMembers,
  descendants,
  figmaType,
  FRAME_LIKE,
  hangsUnder,
  hasPaintItemsOf,
  helpersOf,
  isContainer,
  isGuide,
  isImagePaint,
  isMask,
  isMatteRole,
  isRootHolder,
  liftedFrame,
  locate,
  needsRaster,
  nodeName,
  nodeSize,
  opaqueNormal,
  paintsOf,
  unpainted,
} from './model.ts';
import { clone, decisionId, derivedId, firstValue, isKeyed, opacityActive, staticTransform, transformKeyed } from './util.ts';

/** PlanOptions plus the import flags the planner reads (all optional; ImportOptions callers pass them through). */
export interface PlannerOptions extends PlanOptions {
  /** --keep-empty: disables the no-paint skip of 10.21 */
  keepEmpty?: boolean;
  /** --keep: layer names, `#<nodeId>` or layer ids exempt from the no-paint skip */
  keep?: string[];
  /** raster scale for `*` nodes and unbuildable paints (default 2) */
  rasterScale?: number;
}

type DecisionKind = PlanDecision['kind'];
type ParamsOf<K extends DecisionKind> = Extract<PlanDecision, { kind: K }>['params'];

const ALL_KINDS: DecisionKind[] = [
  'precomp',
  'clipPrecomp',
  'guide',
  'matte',
  'mattePrecomp',
  'stroke',
  'crop',
  'flatten',
  'combine',
  'rasterize',
  'helperBundle',
  'ctOff',
  'framePaints',
  'groupOpacity',
  'skip',
  'frameFootage',
  'rootCorners',
];

export const STAGE_KINDS: Record<PlanOptions['stage'], ReadonlySet<DecisionKind>> = {
  import: new Set(ALL_KINDS),
  motion: new Set<DecisionKind>(['precomp', 'ctOff', 'helperBundle', 'groupOpacity']),
  build: new Set<DecisionKind>(['ctOff']),
};

// kinds that materialize once per target; the others (ctOff, groupOpacity, helperBundle, matte) are deduplicated by id only
const ONCE_PER_TARGET = new Set<DecisionKind>(['precomp', 'clipPrecomp', 'guide', 'mattePrecomp', 'stroke', 'crop', 'flatten', 'combine', 'rasterize', 'framePaints', 'skip', 'frameFootage', 'rootCorners']);

export function planIsolation(doc: AeirProject, opts: PlanOptions): PlanDecision[] {
  const planner = new Planner(doc, opts as PlannerOptions);
  planner.run();
  return planner.out;
}

class Planner {
  readonly W: AeirProject;
  readonly opts: PlannerOptions;
  readonly allowed: ReadonlySet<DecisionKind>;
  readonly out: PlanDecision[] = [];
  readonly originalComps: string[];
  readonly componentSigs = new Map<string, string>();

  constructor(doc: AeirProject, opts: PlannerOptions) {
    this.W = clone(doc);
    this.opts = opts;
    this.allowed = STAGE_KINDS[opts.stage] ?? STAGE_KINDS.build;
    this.originalComps = this.W.comps.map((c) => c.id);
  }

  run(): void {
    if (this.opts.stage === 'build') {
      // a document that skipped the import plan (or was edited since) is still held to the refuse budget (10.18)
      const refuse = (this.opts.layerBudget ?? { warn: 150, combine: 400, refuse: 1000 }).refuse;
      const forced = this.opts.force || this.W.meta.layerBudgetForced === true;
      for (const comp of this.comps()) {
        if (comp.layers.length > refuse && !forced) throw new PlanError('LAYER_BUDGET_REFUSED', `comp "${comp.name}" holds ${comp.layers.length} layers, above the refuse budget of ${refuse}; ${this.budgetWayOut()}`);
      }
      this.planCt();
      return;
    }
    if (this.opts.stage === 'motion') {
      this.planIsolates();
      this.planGroupOpacityLeaves();
      this.planBundles();
      this.planCt();
      return;
    }
    this.planSkips();
    if (this.opts.flattenPlainGroups) this.planFlatten();
    this.planCombines();
    this.planBudget();
    this.planRasterNodes();
    this.planPaintRasters();
    this.planFrames();
    this.planStrokes();
    this.planCrops();
    this.planBundles();
    this.planScopes();
    this.planRootCorners();
    this.planCt();
  }

  // ---------------------------------------------------------------------------------------------- rounded clipping roots

  /**
   * A clipping top-level frame with rounded corners (10.2, decision D2 of the Phase 1 closeout): the frame is the main comp,
   * so no precomp layer can carry its corner mask (10.8 is for nested frames). Once every other decision has run (the root
   * frame stroke is split off, the stack is final), one rootCorners decision puts a `▨ <frame> corners` layer with blend
   * STENCIL_ALPHA under the root frame stroke and makes `■ BG` a plain rectangle, so the whole composite is clipped exactly
   * once (one anti-aliased edge, no pale fringe where two coincident edges met). The outline is the BG holder's own
   * geometry (Figma's fillGeometry, smoothing included) and, without a shape BG, shared.squirclePath from the comp's
   * origin radii and cornerSmoothing. A comp another layer precomposes is not a top-level frame and is skipped; a comp that
   * already holds the corners layer (origin.figma.cornerClip) is done, so a second pass emits nothing.
   */
  planRootCorners(): void {
    const nested = new Set<string>();
    for (const c of this.W.comps) for (const l of c.layers) if (l.kind === 'precomp') nested.add(l.comp);
    for (const comp of this.comps()) {
      if (nested.has(comp.id)) continue;
      const figma = comp.origin?.figma;
      if (figma === undefined || figma.clipsContent !== true || !FRAME_LIKE.has(figma.type) || figma.type === 'SECTION') continue;
      const radii = figma.cornerRadii ?? [0, 0, 0, 0];
      if (!radii.some((r) => r > 0)) continue;
      if (comp.layers.some((l) => l.origin?.figma?.cornerClip === true)) continue;
      if (!comp.layers.some((l) => !l.ae.guide && l.role !== 'reference' && l.role !== 'framestroke')) continue;
      const bg = comp.layers.find((l) => isRootHolder(comp, l) && l.kind === 'shape');
      const params: ParamsOf<'rootCorners'> = { path: this.rootOutline(comp, bg, radii, figma.cornerSmoothing ?? 0) };
      if (bg !== undefined) params.bg = bg.id;
      this.emit('rootCorners', comp.id, 'FRAME_CORNERS_STENCIL', params);
    }
  }

  /** The frame outline in comp pixels: the BG holder's single closed outline, else the squircle of the comp's origin. */
  rootOutline(comp: Comp, bg: Layer | undefined, radii: [number, number, number, number], smoothing: number): BezierPath {
    const r6 = (v: number): number => Math.round(v * 1e6) / 1e6 + 0;
    const clean = (p: BezierPath): BezierPath => ({ closed: true, v: p.v.map(([x, y]) => [r6(x), r6(y)]), i: p.i.map(([x, y]) => [r6(x), r6(y)]), o: p.o.map(([x, y]) => [r6(x), r6(y)]) });
    if (bg !== undefined) {
      const paths = frameGeometry(bg);
      const m = chainTo(comp, bg, undefined, 0);
      if (paths.length === 1 && paths[0]?.closed === true && m !== null) return clean(transformPath(paths[0], m));
    }
    const ps = this.W.meta.pixelScale;
    const box = comp.origin?.figma?.absoluteBoundingBox;
    const w = box ? box.width * ps : comp.width;
    const h = box ? box.height * ps : comp.height;
    const sq = squirclePath(w, h, radii.map((r) => r * ps) as [number, number, number, number], smoothing);
    return clean({ closed: true, v: sq.v, i: sq.i, o: sq.o });
  }

  // ---------------------------------------------------------------------------------------------- emission

  planned(kind: DecisionKind, target: string): boolean {
    return this.W.plan.some((d) => d.kind === kind && d.target === target);
  }

  emit<K extends DecisionKind>(kind: K, target: string, reason: string, params: ParamsOf<K>): PlanDecision | null {
    if (!this.allowed.has(kind)) return null;
    if (ONCE_PER_TARGET.has(kind) && this.planned(kind, target)) return null;
    const d = { id: decisionId(kind, target, params), kind, target, reason, params } as PlanDecision;
    if (this.W.plan.some((p) => p.id === d.id)) return null;
    applyDecision(this.W, d, { simulate: true });
    this.W.plan.push(clone(d));
    this.out.push(d);
    return d;
  }

  comps(): Comp[] {
    return this.originalComps.map((id) => this.W.comps.find((c) => c.id === id)).filter((c): c is Comp => c !== undefined);
  }

  /** Containers of a comp, deepest first (ties in stack order). */
  containersDeepestFirst(comp: Comp): string[] {
    const depth = (l: Layer): number => {
      let n = 0;
      let p = l.parent;
      const seen = new Set<string>();
      while (p !== undefined && !seen.has(p)) {
        seen.add(p);
        n++;
        p = comp.layers.find((x) => x.id === p)?.parent;
      }
      return n;
    };
    return comp.layers
      .filter((l) => isContainer(l))
      .map((l, k) => ({ id: l.id, d: depth(l), k }))
      .sort((a, b) => b.d - a.d || a.k - b.k)
      .map((x) => x.id);
  }

  // ---------------------------------------------------------------------------------------------- 10.21 no-paint skips

  kept(layer: Layer): boolean {
    if (this.opts.keepEmpty === true) return true;
    for (const sel of this.opts.keep ?? []) {
      if (sel.startsWith('#')) {
        const node = sel.slice(1);
        if (layer.origin?.figma?.nodeId === node || layer.id === `fig:${node}`) return true;
      } else if (/^(fig|cl|ae|svg|lt):/.test(sel)) {
        if (layer.id === sel) return true;
      } else if (layer.name === sel || layer.figmaName === sel) {
        return true;
      }
    }
    return false;
  }

  planSkips(): void {
    for (const comp of this.comps()) {
      const empty: string[] = [];
      const visit = (layer: Layer): boolean => {
        let kidsEmpty = true;
        for (const kid of childNodes(comp, layer.id)) if (!visit(kid)) kidsEmpty = false;
        if (layer.effects.length > 0 || layer.styles.length > 0 || isMask(layer) || this.kept(layer)) return false;
        if (helpersOf(comp, layer.id).length > 0) return false;
        const parent = layer.parent === undefined ? undefined : comp.layers.find((l) => l.id === layer.parent);
        if (parent !== undefined && figmaType(parent) === 'BOOLEAN_OPERATION') return false;
        let isEmpty: boolean;
        if (isContainer(layer)) isEmpty = kidsEmpty && (isGuide(layer) || unpainted(layer));
        else if (layer.role === 'content') isEmpty = unpainted(layer);
        else isEmpty = false;
        if (isEmpty) empty.push(layer.id);
        return isEmpty;
      };
      for (const top of childNodes(comp, undefined)) visit(top);
      for (const id of empty) {
        const layer = comp.layers.find((l) => l.id === id);
        if (layer === undefined) continue;
        this.emit('skip', id, 'EMPTY_NODE_SKIPPED', { reason: 'noPaint' });
      }
      // the main frame's background holder: no visible fill and no stroke means no `■ BG` layer (10.7)
      for (const holder of comp.layers.filter((l) => isRootHolder(comp, l))) {
        if (holder.kind === 'shape' && unpainted(holder) && holder.effects.length === 0 && !this.kept(holder)) {
          this.emit('skip', holder.id, 'FRAME_BG_OMITTED', { reason: 'noPaint' });
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- 10.7 flatten, combine, budget

  plainGroup(comp: Comp, layer: Layer): boolean {
    if (!isContainer(layer) || figmaType(layer) !== 'GROUP') return false;
    if (isMask(layer) || layer.isolate !== undefined || layer.effects.length > 0 || layer.styles.length > 0 || layer.matte !== undefined) return false;
    if (opacityActive(layer.opacity) || layer.blend !== 'NORMAL') return false;
    if (/^[+*]/.test(nodeName(layer))) return false;
    if (layer.kind === 'shape' && hasPaintItemsOf(layer)) return false;
    const t = staticTransform(layer);
    if (Math.abs(t.rotation) > 1e-9 || Math.abs(t.scale[0] - 100) > 1e-9 || Math.abs(t.scale[1] - 100) > 1e-9) return false;
    if (JSON.stringify(layer.transform).includes('"keys"')) return false;
    // a mask among its children or siblings changes the sibling sets when the group disappears
    if (childNodes(comp, layer.id).some((c) => isMask(c))) return false;
    if (childNodes(comp, layer.parent).some((c) => isMask(c))) return false;
    return true;
  }

  planFlatten(): void {
    for (const comp of this.comps()) {
      for (const id of this.containersDeepestFirst(comp)) {
        const loc = locate(this.W, id);
        if (loc === null || !this.plainGroup(loc.comp, loc.layer)) continue;
        const children = childNodes(loc.comp, id).map((l) => l.id);
        this.emit('flatten', id, 'GROUP_FLATTENED', { children });
      }
    }
  }

  /** Why a container cannot become one shape layer, or null (10.7 `+`: vector-only, Overlord's exclusions plus strokes). */
  combineRefusal(comp: Comp, layer: Layer): { code: string; why: string } | null {
    if (layer.origin?.figma?.clipsContent === true) return { code: 'COMBINE_REFUSED', why: 'it clips its content' };
    for (const m of descendants(comp, layer.id)) {
      if (m.kind === 'text' || m.kind === 'footage' || m.kind === 'solid' || m.kind === 'precomp' || m.kind === 'adjustment') return { code: 'COMBINE_REFUSED', why: `"${nodeName(m)}" is a ${m.kind} layer` };
      if (isMask(m) || m.matte !== undefined || m.masks.length > 0) return { code: 'COMBINE_REFUSED', why: `"${nodeName(m)}" is or uses a mask` };
      if (m.effects.length > 0 || m.styles.length > 0) return { code: 'COMBINE_REFUSED', why: `"${nodeName(m)}" carries effects` };
      if (m.blend !== 'NORMAL') return { code: 'COMBINE_REFUSED', why: `"${nodeName(m)}" blends` };
      if (isContainer(m) && m.origin?.figma?.clipsContent === true) return { code: 'COMBINE_REFUSED', why: `"${nodeName(m)}" clips its content` };
      if (m.kind !== 'shape' || isContainer(m)) continue;
      const strokes = paintsOf(m.contents).strokes.length > 0;
      if (!strokes) continue;
      const w = m.origin?.figma?.individualStrokeWeights;
      if (w && !(w.top === w.right && w.right === w.bottom && w.bottom === w.left)) return { code: 'STROKE_NEEDS_OWN_LAYER', why: `"${nodeName(m)}" has per-side stroke weights` };
      const align = m.origin?.figma?.strokeAlign ?? 'CENTER';
      if (align === 'INSIDE') return { code: 'STROKE_NEEDS_OWN_LAYER', why: `"${nodeName(m)}" has an INSIDE stroke, which needs its own mask set` };
      if (align === 'OUTSIDE') {
        const fills = paintsOf(m.contents).fills;
        if (fills.length === 0 || !fills.every(opaqueNormal)) return { code: 'STROKE_NEEDS_OWN_LAYER', why: `"${nodeName(m)}" has an OUTSIDE stroke on a translucent fill` };
      }
    }
    return null;
  }

  planCombines(): void {
    for (const comp of this.comps()) {
      for (const id of this.containersDeepestFirst(comp)) {
        const loc = locate(this.W, id);
        if (loc === null || !isContainer(loc.layer) || !nodeName(loc.layer).startsWith('+')) continue;
        const members = descendants(loc.comp, id).map((l) => l.id);
        const refusal = this.combineRefusal(loc.comp, loc.layer);
        if (refusal !== null) this.emit('combine', id, refusal.code, { members, strokeMode: 'refuse' });
        else this.emit('combine', id, 'GROUP_COMBINED', { members, strokeMode: 'coverInner' });
      }
    }
  }

  /**
   * What a build refused past the budget can do: only a Figma or SVG import takes --force, and it records a comp that import put past the
   * budget and no other, so a script that added the layers has to take them out again (L-99).
   */
  budgetWayOut(): string {
    let source = this.W.meta.source;
    const scripted = source.kind === 'motion';
    while (source.kind === 'motion' && source.from !== undefined) source = source.from;
    const flag = source.kind === 'figma' || source.kind === 'svg';
    if (scripted) return `split the document, or take layers out of the script${flag ? ' (re-import with --force takes a comp only where the import itself put it past the budget)' : ''}`;
    return flag ? 'split the document, or re-import with --force' : 'split the document';
  }

  planBudget(): void {
    const budget = this.opts.layerBudget ?? { warn: 150, combine: 400, refuse: 1000 };
    for (const comp of this.comps()) {
      // 10.18: the refusal is judged on what the import would build (after the no-paint skips and the `+` combines the
      // designer asked for), before the combine policy shrinks it, so a pathological file is refused rather than squeezed
      if (comp.layers.length > budget.refuse && !this.opts.force) {
        throw new PlanError('LAYER_BUDGET_REFUSED', `comp "${comp.name}" would hold ${comp.layers.length} layers, above the refuse budget of ${budget.refuse}; split the import, or import with --force`);
      }
      if (comp.layers.length <= budget.combine) continue;
      for (const id of this.containersDeepestFirst(comp)) {
        if (comp.layers.length <= budget.combine) break;
        const loc = locate(this.W, id);
        if (loc === null || loc.comp !== comp || !isContainer(loc.layer)) continue;
        const type = figmaType(loc.layer);
        if (type === 'COMPONENT' || type === 'INSTANCE' || isMask(loc.layer) || this.combineRefusal(comp, loc.layer) !== null) continue;
        const members = descendants(comp, id).map((l) => l.id);
        if (members.length < 2) continue;
        this.emit('combine', id, 'LAYER_BUDGET_COMBINE', { members, strokeMode: 'coverInner' });
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- 10.14 rasters

  rasterScale(): number {
    return this.opts.rasterScale ?? 2;
  }

  planRasterNodes(): void {
    for (const comp of this.comps()) {
      for (const layer of [...comp.layers]) {
        if (layer.helperOf !== undefined || isRootHolder(comp, layer) || !nodeName(layer).startsWith('*')) continue;
        if (locate(this.W, layer.id) === null) continue;
        this.emit('rasterize', layer.id, 'IMAGE_RASTERIZED', { paint: null, path: [], size: nodeSize(layer), scale: this.rasterScale() });
      }
    }
  }

  planPaintRasters(): void {
    for (const comp of this.comps()) {
      for (const layer of [...comp.layers]) {
        if (layer.kind !== 'shape' || layer.role !== 'content' || isContainer(layer)) continue;
        const raw = paintsOf(layer.contents)
          .fills.filter((f) => needsRaster(f))
          .map((f) => f.origin?.figma?.paint ?? clone(f));
        if (raw.length === 0) continue;
        const path: BezierPath[] = allGeometry(layer.contents).subpaths.map((s) => s.path);
        this.emit('rasterize', layer.id, 'GRADIENT_RASTERIZED', { paint: raw, path, size: nodeSize(layer), scale: this.rasterScale() });
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- 10.7, 10.22 frame paints

  planFrames(): void {
    for (const comp of this.comps()) {
      const holders = comp.layers.filter((l) => (isContainer(l) && !isGuide(l)) || isRootHolder(comp, l)).map((l) => l.id);
      for (const id of holders) {
        const loc = locate(this.W, id);
        if (loc === null || loc.layer.kind !== 'shape') continue;
        const layer = loc.layer;
        const root = isRootHolder(loc.comp, layer);
        const paints = paintsOf(layer.contents);
        const images = paints.fills.filter((f) => isImagePaint(f));
        const stroke = paints.strokes.length > 0 ? derivedId('framestroke', id) : undefined;
        if (images.length > 0) {
          if (stroke !== undefined) this.emit('framePaints', id, 'FRAME_PAINTS_SPLIT', { stroke });
          const order = paints.fills.map((f) => isImagePaint(f));
          const firstImage = order.indexOf(true);
          const nonImage = order.map((img, k) => (!img ? k : -1)).filter((k) => k >= 0);
          // non-image fills above every image fill (earlier in AE contents order) go to a shape layer above the footage;
          // any non-image fill below an image is rasterized with it, so the paint order survives
          const above = nonImage.length > 0 && nonImage.every((k) => k < firstImage);
          const params: { asset?: string; crop: { mode: 'STRETCH'; placement: [number, number, number, number, number, number]; by: 'matte' }; bgLayer?: string } = {
            crop: { mode: 'STRETCH', placement: [1, 0, 0, 1, 0, 0], by: 'matte' },
          };
          if (above) params.bgLayer = derivedId('frame-fill', id);
          this.emit('frameFootage', id, 'IMAGE_RASTERIZED', params);
          continue;
        }
        const bg = !root && paints.fills.length > 0 ? derivedId('bg', id) : undefined;
        if (bg === undefined && stroke === undefined) continue;
        const params: { bg?: string; stroke?: string } = {};
        if (bg !== undefined) params.bg = bg;
        if (stroke !== undefined) params.stroke = stroke;
        this.emit('framePaints', id, 'FRAME_PAINTS_SPLIT', params);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- 10.11 strokes

  planStrokes(): void {
    for (const comp of this.comps()) {
      for (const layer of [...comp.layers]) {
        if (layer.kind !== 'shape') continue;
        const role = layer.role;
        if (!((role === 'content' && !isContainer(layer)) || role === 'framestroke')) continue;
        if (layer.origin?.figma?.strokeTrick !== undefined) continue;
        if (paintsOf(layer.contents).strokes.length === 0) continue;
        const d = this.strokeDecision(layer);
        if (d !== null) this.emit('stroke', layer.id, d.reason, d.params);
      }
    }
  }

  strokeDecision(layer: Layer & { kind: 'shape' }): { reason: string; params: ParamsOf<'stroke'> } | null {
    const figma = layer.origin?.figma;
    const align = figma?.strokeAlign ?? (layer.role === 'framestroke' ? 'INSIDE' : 'CENTER');
    const prefix = `${layer.id}#clip-`;
    const w = figma?.individualStrokeWeights;
    if (w !== undefined && !(w.top === w.right && w.right === w.bottom && w.bottom === w.left)) {
      const geom = allGeometry(layer.contents);
      const params: ParamsOf<'stroke'> = { construction: 'per-side' };
      const masks = align === 'INSIDE' ? insideMasks(geom, prefix) : align === 'OUTSIDE' ? outsideMasks(geom, prefix) : null;
      if (masks !== null) params.masks = masks;
      return { reason: 'STROKE_PER_SIDE', params };
    }
    if (align === 'CENTER') return null;
    let geom: FillGeometry = strokeGeometry(layer.contents);
    if (geom.complex) {
      const flat = figma?.flattenedPath;
      geom = flat !== undefined && flat.length > 0 ? { ...geom, complex: false, subpaths: flat.map((p) => ({ track: { k: clone(p) }, path: clone(p) })) } : { ...geom, subpaths: [] };
      if (flat === undefined || flat.length === 0) {
        if (layer.matte !== undefined) return { reason: 'STROKE_MASK_COMPOUND', params: { construction: 'center' } };
        return { reason: 'STROKE_MASK_COMPOUND', params: { construction: align === 'INSIDE' ? 'a-mask' : this.outsideConstruction(layer) } };
      }
    }
    if (geom.open || geom.subpaths.length === 0) return { reason: 'STROKE_ALIGN_CENTERED', params: { construction: 'center' } };
    if (align === 'INSIDE') {
      const masks = insideMasks(geom, prefix);
      if (masks === null) {
        if (layer.matte !== undefined) return { reason: 'STROKE_MASK_COMPOUND', params: { construction: 'center' } };
        return { reason: 'STROKE_MASK_COMPOUND', params: { construction: 'a-mask' } };
      }
      return { reason: geom.staticOnly ? 'STROKE_MASK_STATIC' : 'STROKE_INSIDE_MASK', params: { construction: 'a-mask', masks } };
    }
    const construction = this.outsideConstruction(layer);
    if (construction === 'coverInner') return { reason: 'STROKE_COVER_TRICK', params: { construction } };
    const masks = outsideMasks(geom, prefix);
    if (masks === null) {
      if (layer.matte !== undefined && paintsOf(layer.contents).fills.length === 0) return { reason: 'STROKE_MASK_COMPOUND', params: { construction: 'center' } };
      return { reason: 'STROKE_MASK_COMPOUND', params: { construction } };
    }
    return { reason: geom.staticOnly ? 'STROKE_MASK_STATIC' : 'STROKE_OUTSIDE_HELPER', params: { construction, masks } };
  }

  outsideConstruction(layer: Layer & { kind: 'shape' }): 'coverInner' | 'a-helper' {
    const fills = paintsOf(layer.contents).fills;
    return fills.length > 0 && fills.every(opaqueNormal) ? 'coverInner' : 'a-helper';
  }

  // ---------------------------------------------------------------------------------------------- 10.14 crops

  planCrops(): void {
    for (const comp of this.comps()) {
      for (const layer of [...comp.layers]) {
        if (layer.kind !== 'footage' || layer.crop === undefined || layer.crop.matteLayer !== undefined || layer.role !== 'content') continue;
        const by = layer.crop.by;
        if (by === 'none') continue;
        const params: ParamsOf<'crop'> = { by, placement: clone(layer.crop.placement) };
        if (by === 'matte') params.matteLayer = derivedId('crop', layer.id);
        this.emit('crop', layer.id, 'IMAGE_CROP', params);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- bundles

  planBundles(): void {
    for (const comp of this.W.comps) {
      for (const layer of [...comp.layers]) {
        if (layer.helperOf !== undefined) continue;
        const helpers = comp.layers.filter((h) => h.helperOf === layer.id).map((h) => h.id);
        if (helpers.length === 0) continue;
        // idempotence (3.2): a clip precomp may have moved some helpers of an earlier bundle into the precomp, so the
        // helpers left beside the primary are a subset of what an existing bundle already records; only a helper no
        // bundle names yet makes a new decision
        const known = new Set(this.W.plan.filter((d) => d.kind === 'helperBundle' && d.target === layer.id).flatMap((d) => (d.params as { helpers: string[] }).helpers));
        if (helpers.every((h) => known.has(h))) continue;
        this.emit('helperBundle', layer.id, 'HELPER_BUNDLE', { primary: layer.id, helpers });
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- 10.8 to 10.10 per scope

  planScopes(): void {
    for (const comp of this.comps()) {
      for (const id of this.containersDeepestFirst(comp)) {
        const loc = locate(this.W, id);
        if (loc === null || !isContainer(loc.layer)) continue;
        this.planLeaves(loc.comp, id);
        this.planMasks(loc.comp, id);
        this.planContainer(id);
      }
      this.planLeaves(comp, undefined);
      this.planMasks(comp, undefined);
    }
  }

  /** A bundle's members (primary first) and whether a member already carries its own track matte. */
  bundle(comp: Comp, layer: Layer): { ids: string[]; nonMatte: Layer[]; ownMatte: boolean } {
    // a background-blur plate (an adjustment layer) blurs what lies below it in its own comp, so it never counts toward
    // isolating a bundle and never moves into one (precompose leaves it beside the bundle precomp)
    const helpers = helpersOf(comp, layer.id).filter((h) => h.role !== 'bgblur');
    const nonMatte = helpers.filter((h) => !isMatteRole(h));
    const ownMatte = layer.matte !== undefined || nonMatte.some((h) => h.matte !== undefined);
    return { ids: [layer.id, ...helpers.map((h) => h.id)], nonMatte, ownMatte };
  }

  /** 10.9: a leaf node that became several layers isolates when it fades, blends or has effects; one shape layer uses group opacity. */
  planLeaves(comp: Comp, scope: string | undefined): void {
    for (const leaf of childNodes(comp, scope)) {
      if (leaf.role !== 'content' || isContainer(leaf) || isMask(leaf) || leaf.kind === 'precomp') continue;
      const b = this.bundle(comp, leaf);
      const opacity = opacityActive(leaf.opacity);
      const effects = leaf.effects.length > 0 || leaf.styles.length > 0;
      const blend = leaf.blend !== 'NORMAL';
      const isolate = leaf.isolate === 'auto' || leaf.isolate === 'precomp';
      if (b.nonMatte.length > 0 && (opacity || effects || blend || isolate)) {
        const frame = bundleFrame(this.W, comp, b.ids, leaf);
        const reason = opacity ? 'GROUP_OPACITY_PRECOMP' : effects || blend ? 'ISOLATION_PRECOMP' : 'ISOLATE_AUTO';
        this.emit('precomp', leaf.id, reason, { size: frame.size, anchor: [frame.size[0] / 2, frame.size[1] / 2], offset: frame.offset, ct: false, members: b.ids });
      } else if (leaf.kind === 'shape' && opacity && b.nonMatte.length === 0 && !shadowsOwnFill(leaf)) {
        this.emit('groupOpacity', leaf.id, 'GROUP_OPACITY_INLINE', { value: firstValue(leaf.opacity) });
      }
    }
  }

  /** The sibling sets of 10.10 in Figma child order: each visible mask with the siblings above it until the next mask. */
  maskSets(comp: Comp, scope: string | undefined): { mask: Layer; hidden: boolean; consumers: Layer[] }[] {
    const sibs = childNodes(comp, scope).filter((l) => l.role === 'content' || l.role === 'group' || l.role === 'matte');
    const parent = scope === undefined ? undefined : comp.layers.find((l) => l.id === scope);
    const reversed = (parent?.origin?.figma?.unknownFields as Record<string, unknown> | undefined)?.itemReverseZIndex === true;
    const figmaOrder = reversed ? sibs : [...sibs].reverse();
    const sets: { mask: Layer; hidden: boolean; consumers: Layer[] }[] = [];
    let current: { mask: Layer; hidden: boolean; consumers: Layer[] } | null = null;
    for (const node of figmaOrder) {
      if (isMask(node) && node.role !== 'matte') {
        current = { mask: node, hidden: node.ae.enabled === false || node.origin?.figma?.visible === false, consumers: [] };
        sets.push(current);
      } else if (isMask(node) && node.role === 'matte') {
        current = null; // an already materialized matte: its set is planned
      } else if (current !== null) {
        current.consumers.push(node);
      }
    }
    return sets;
  }

  /** The matte layer id a mask will end up as (its bundle precomp when it has non-matte helpers). */
  matteIdOf(comp: Comp, mask: Layer): string {
    if (isContainer(mask) || mask.kind === 'precomp') return mask.id;
    return this.bundle(comp, mask).nonMatte.length > 0 ? derivedId('precomp-layer', mask.id) : mask.id;
  }

  planMasks(comp: Comp, scope: string | undefined): void {
    for (const set of this.maskSets(comp, scope)) {
      if (set.hidden) {
        this.emit('skip', set.mask.id, 'MASK_HIDDEN', { reason: 'hiddenMask' });
        continue;
      }
      if (set.consumers.length === 0) {
        this.emit('skip', set.mask.id, 'MASK_UNUSED', { reason: 'noPaint' });
        continue;
      }
      // the source: a leaf mask with helpers is one precomp so the matte holds its fill and its stroke
      let source = set.mask;
      if (!isContainer(source) && source.kind !== 'precomp') {
        const b = this.bundle(comp, source);
        if (b.nonMatte.length > 0) {
          const frame = bundleFrame(this.W, comp, b.ids, source);
          this.emit('precomp', source.id, 'MATTE_PRECOMP', { size: frame.size, anchor: [frame.size[0] / 2, frame.size[1] / 2], offset: frame.offset, ct: false, members: b.ids });
          source = locate(this.W, derivedId('precomp-layer', set.mask.id))?.layer ?? source;
        }
      }
      const consumers: string[] = [];
      for (const c of set.consumers) {
        const cur = comp.layers.find((l) => l.id === c.id);
        if (cur === undefined) {
          // a consumer that was precomposed for opacity (planLeaves) is now its bundle precomp in this comp
          const pid = derivedId('precomp-layer', c.id);
          if (comp.layers.some((l) => l.id === pid)) consumers.push(pid);
          continue;
        }
        if (isContainer(cur) || cur.kind === 'precomp') {
          consumers.push(cur.id);
          continue;
        }
        const b = this.bundle(comp, cur);
        if (b.ownMatte) {
          this.emit('mattePrecomp', cur.id, 'MATTE_PRECOMP', { members: b.ids, matteSource: source.id });
          consumers.push(derivedId('precomp-layer', cur.id));
        } else {
          consumers.push(cur.id, ...b.nonMatte.map((h) => h.id));
        }
      }
      const type = source.origin?.figma?.maskType === 'LUMINANCE' ? 'LUMA' : 'ALPHA';
      const reason = set.mask.origin?.figma?.maskType === undefined ? 'MASK_TYPE_ASSUMED' : 'MASK_MATTE';
      this.emit('matte', source.id, reason, { source: source.id, consumers, type });
    }
  }

  /** The visible mask a container is a consumer of (its parent's sibling sets), or null. */
  maskOf(comp: Comp, layer: Layer): Layer | null {
    for (const set of this.maskSets(comp, layer.parent)) {
      if (set.hidden) continue;
      if (set.consumers.some((c) => c.id === layer.id)) return set.mask;
    }
    return null;
  }

  /** 10.7 and 10.8: the container's own decision, once its children are planned. */
  planContainer(id: string): void {
    const loc = locate(this.W, id);
    if (loc === null || !isContainer(loc.layer)) return;
    const { comp, layer } = loc;
    const figma = layer.origin?.figma;
    const type = figmaType(layer) ?? 'GROUP';
    const [w, h] = nodeSize(layer);
    const clip = figma?.clipsContent === true && type !== 'SECTION' && type !== 'GROUP';
    const opacity = opacityActive(layer.opacity);
    const effects = layer.effects.length > 0 || layer.styles.length > 0;
    const blendMode = figma?.blendMode;
    const blend = layer.blend !== 'NORMAL' || (blendMode !== undefined && blendMode !== 'PASS_THROUGH' && blendMode !== 'NORMAL');
    const component = (type === 'COMPONENT' || type === 'INSTANCE') && this.opts.components !== 'inline';
    const isolate = layer.isolate === 'auto' || layer.isolate === 'precomp';
    const maskSource = isMask(layer);
    const consumerOf = this.maskOf(comp, layer);
    if (clip) {
      const params: ParamsOf<'clipPrecomp'> = { size: [w, h], anchor: [w / 2, h / 2], position: staticTransform(layer).position, derivedFrom: 'clip' };
      const radii = figma?.cornerRadii ?? [0, 0, 0, 0];
      if (radii.some((r) => r > 0) || (figma?.cornerSmoothing ?? 0) > 0) params.maskPath = frameGeometry(layer)[0] as BezierPath;
      this.emit('clipPrecomp', id, 'CLIP_PRECOMP', params);
      return;
    }
    const members = containerMembers(comp, id);
    if (opacity || effects || blend || component || isolate || maskSource) {
      const frame = containerFrame(this.W, comp, layer, members);
      const anchor = firstValue(layer.transform.anchor);
      const params: ParamsOf<'precomp'> = {
        size: frame.size,
        anchor: [anchor[0] - frame.offset[0], anchor[1] - frame.offset[1]],
        offset: frame.offset,
        ct: false,
        members,
      };
      let reason: string;
      if (component) {
        params.ct = !(opacity || effects || blend || maskSource || consumerOf !== null);
        reason = this.componentReason(comp, layer, members, frame.size);
      } else if (opacity) reason = 'GROUP_OPACITY_PRECOMP';
      else if (effects || blend) reason = 'ISOLATION_PRECOMP';
      else if (isolate) reason = 'ISOLATE_AUTO';
      else reason = 'MATTE_PRECOMP';
      this.emit('precomp', id, reason, params);
      return;
    }
    if (consumerOf !== null) {
      this.emit('mattePrecomp', id, 'MATTE_PRECOMP', { members, matteSource: this.matteIdOf(comp, consumerOf) });
      return;
    }
    this.emit('guide', id, 'GROUP_GUIDE', { name: layer.name.startsWith('▽ ') ? layer.name : `▽ ${nodeName(layer)}`, rect: [0, 0, w, h] });
  }

  /** --components shared: identical instances share one precomp (COMPONENT_PRECOMP); a differing one gets its own. */
  componentReason(comp: Comp, layer: Layer, members: string[], size: Vec2): string {
    if (this.opts.components !== 'shared') return 'COMPONENT_NOT_SHARED';
    const overrides = layer.origin?.figma?.overrides;
    if (overrides !== undefined && overrides !== null && !(Array.isArray(overrides) && overrides.length === 0)) return 'COMPONENT_NOT_SHARED';
    const key = layer.origin?.figma?.componentId ?? layer.origin?.figma?.nodeId ?? layer.id;
    const memberLayers = comp.layers.filter((l) => members.includes(l.id));
    const sig = subtreeSignature(memberLayers, layer.id, [Math.max(1, Math.ceil(size[0] - 1e-6)), Math.max(1, Math.ceil(size[1] - 1e-6))]);
    const first = this.componentSigs.get(key);
    if (first === undefined) {
      this.componentSigs.set(key, sig);
      return 'COMPONENT_PRECOMP';
    }
    return first === sig ? 'COMPONENT_PRECOMP' : 'COMPONENT_NOT_SHARED';
  }

  // ---------------------------------------------------------------------------------------------- motion stage

  planIsolates(): void {
    for (const comp of this.comps()) {
      for (const layer of [...comp.layers]) {
        // a faded guide handle renders nothing faded (AE parenting never passes opacity on): isolate it as 7.2 asks
        const fadedGuide = isGuide(layer) && opacityActive(layer.opacity) && layer.isolate !== false;
        if (layer.isolate !== 'auto' && layer.isolate !== 'precomp' && !fadedGuide) continue;
        const loc = locate(this.W, layer.id);
        if (loc === null) continue;
        const cur = loc.layer;
        if (cur.kind === 'precomp') continue; // the CT rule answers for a precomp layer
        if (isContainer(cur)) this.isolateContainer(loc.comp, cur);
        else this.isolateBundle(loc.comp, cur);
      }
    }
  }

  /** A group handle: its transform and opacity stay on the same layer id, now a precomp layer; a guide that holds nothing stays. */
  isolateContainer(comp: Comp, layer: Layer): void {
    const members = containerMembers(comp, layer.id);
    if (members.length === 0) return;
    const frame = containerFrame(this.W, comp, layer, members, { dense: true });
    const anchor = firstValue(layer.transform.anchor);
    this.emit('precomp', layer.id, 'ISOLATE_AUTO', { size: frame.size, anchor: [anchor[0] - frame.offset[0], anchor[1] - frame.offset[1]], offset: frame.offset, ct: false, members });
  }

  /**
   * A primary and its helpers. The bundle promotes when it is several visible layers, when `isolate('precomp')` asks, and
   * when a keyed primary would leave a matte beside it behind (7.2: the matte would stay fixed while the image turns).
   * Position or anchor keys alone on a primary with a crop matte are not that: it pans under its crop, which is what a crop
   * matte is for (10.14), so they promote nothing and stay on the primary if something else promotes the bundle.
   *
   * Keyed in any other way the bundle is lifted: the precomp layer takes the primary's whole transform, so the mattes turn
   * with it, a helper cannot be left behind, nothing in the comp clips however far the bundle travels, and the values stay
   * the ones the script wrote, on the layer `sel()` finds in this comp. The nested comp is then the primary's local space.
   * Two things keep a bundle unlifted, its keys on the primary: a non-matte helper beside the primary (a second image fill),
   * which never followed it, and a matte with keys of its own, whose motion is the script's and has no rest pose to take.
   */
  isolateBundle(comp: Comp, layer: Layer): void {
    if (layer.kind === 'null') return;
    const b = this.bundle(comp, layer);
    const beside = helpersOf(comp, layer.id).filter((h) => isMatteRole(h) && !hangsUnder(comp, h, layer.id));
    const t = layer.transform;
    const pans = beside.some((m) => m.role === 'crop') && !isKeyed(t.scale) && !isKeyed(t.rotation);
    const leftBehind = beside.length > 0 && transformKeyed(layer) && !pans;
    if (layer.isolate !== 'precomp' && b.nonMatte.length === 0 && !leftBehind) return;
    const lift = transformKeyed(layer) && !pans && b.nonMatte.every((h) => hangsUnder(comp, h, layer.id)) && !beside.some((m) => transformKeyed(m));
    const ids = [...new Set([...b.ids, ...descendants(comp, layer.id).filter((l) => l.role !== 'bgblur').map((l) => l.id)])];
    const frame = lift ? liftedFrame(this.W, comp, layer, ids) : bundleFrame(this.W, comp, ids, layer, { dense: true });
    const pivot = lift ? firstValue(t.anchor) : staticTransform(layer).position;
    const params: ParamsOf<'precomp'> = { size: frame.size, anchor: [pivot[0] - frame.offset[0], pivot[1] - frame.offset[1]], offset: frame.offset, ct: false, members: b.ids };
    if (lift) params.lift = true;
    this.emit('precomp', layer.id, 'ISOLATE_AUTO', params);
  }

  planGroupOpacityLeaves(): void {
    for (const comp of this.W.comps) {
      for (const layer of [...comp.layers]) {
        if (layer.kind !== 'shape' || layer.role !== 'content' || isContainer(layer) || layer.helperOf !== undefined) continue;
        if (!opacityActive(layer.opacity)) continue;
        if (this.bundle(comp, layer).nonMatte.length > 0 || shadowsOwnFill(layer)) continue;
        const params: ParamsOf<'groupOpacity'> = { value: firstValue(layer.opacity) };
        // a re-run writes /opacity again (P2-28), and the same value would be the id already in doc.plan
        const earlier = this.W.plan.filter((d) => d.kind === 'groupOpacity' && d.target === layer.id).length;
        if (earlier > 0) params.pass = earlier + 1;
        this.emit('groupOpacity', layer.id, 'GROUP_OPACITY_INLINE', params);
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- the CT rule (section 2)

  planCt(): void {
    for (const comp of this.W.comps) {
      for (const layer of [...comp.layers]) {
        if (layer.kind !== 'precomp' || layer.ae.collapse !== true) continue;
        const reason = ctViolation(this.W, comp, layer) ?? (layer.isolate === 'precomp' ? 'isolate' : null);
        if (reason !== null) this.emit('ctOff', layer.id, 'CT_FORCED_OFF', { reason });
      }
    }
  }
}

/** Why Collapse Transformations must be off on a precomp layer, or null when CT may stay on (section 2, Collapse Transformations). */
export function ctViolation(doc: AeirProject, comp: Comp, layer: Layer & { kind: 'precomp' }): 'clip' | 'opacity' | 'effects' | 'blend' | 'matte' | null {
  const nested = doc.comps.find((c) => c.id === layer.comp);
  if (layer.masks.some((m) => m.derivedFrom === 'clip') || doc.plan.some((d) => d.kind === 'clipPrecomp' && d.target === layer.id)) return 'clip';
  if (nested?.origin?.figma?.clipsContent === true && nested.origin.figma.type !== 'SECTION' && nested.origin.figma.type !== 'GROUP') return 'clip';
  if (opacityActive(layer.opacity)) return 'opacity';
  if (layer.effects.length > 0 || layer.styles.length > 0) return 'effects';
  if (layer.blend !== 'NORMAL') return 'blend';
  if (layer.matte !== undefined || comp.layers.some((l) => l.matte?.source === layer.id)) return 'matte';
  return null;
}

/**
 * True when a shape's effects or styles are computed from its contents (a drop or inner shadow, a glow): with the opacity
 * on the root group, AE would cast the shadow from the already faded fill and show it through it, where Figma fades node
 * and shadow together. The opacity then stays on the layer's transform Opacity, which AE applies after effects. A lone
 * Gaussian blur is linear in the input, so it is the same either way.
 */
export function shadowsOwnFill(layer: Layer): boolean {
  if (layer.styles.length > 0) return true;
  const fx = layer.effects;
  if (fx.length === 0) return false;
  return !(fx.length === 1 && fx[0]?.kind === 'gaussianBlur');
}
