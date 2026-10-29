// Figma effects (rule 10.15). DROP_SHADOW to the ADBE Drop Shadow effect (direction 90 + atan2(y, x), distance hypot, softness
// the radius times effects.shadowSoftnessMultiplier, opacity 0..1 in the IR and alpha * 255 at emit, measured p06); LAYER_BLUR
// to ADBE Gaussian Blur 2 with Repeat Edge Pixels OFF (radius times effects.blurMultiplier; AE 26.5 clamps a shape layer's
// blur to the shape's bounds when the checkbox is on, measured on the Phase 1 UI Card run); INNER_SHADOW to the innerShadow layer
// style (the runtime applies it through executeCommand where the version has a measured command id, else LAYER_STYLE_SKIPPED);
// BACKGROUND_BLUR to a `» name bg blur` adjustment layer parented to the node, masked by its fill region, with Gaussian Blur
// (radius times effects.bgBlurMultiplier) and a layer comment; the adjustment solid is the node grown by about three blur
// sigmas so AE blurs the backdrop beyond the node's edge into the region (Figma samples it), the mask keeps the node's region.
// Several drop shadows on one node stack in AE (each later Drop Shadow is cast from the layer plus the earlier shadows,
// Figma casts each from the node alone): SHADOW_STACKED. TEXTURE, NOISE, GLASS and progressive blurs are not represented
// (EFFECT_DROPPED). Every multiplier comes from calibration.json; until probe P10 measures them every one is a default
// (CALIBRATION_DEFAULT, once per key, and the key listed in calibration.assumed).
import { get as calibrationGet } from '../calibration.ts';
import type { AdjustmentLayer, BezierPath, Effect, Footage, LayerStyle } from '../ir/types.ts';
import { transformPath } from './geometry.ts';
import { detClId } from './ids.ts';
import { LABEL, newLayerBase, origin, report, reportOnce, rgb, round6, type CompCtx, type ImportCtx } from './import-ctx.ts';
import { insideMasks } from './stroke.ts';
import type { FEffect, FNode } from './types.ts';

function multiplier(ctx: ImportCtx, key: string): number {
  const r = calibrationGet(key, '26.5', 'mac');
  const value = typeof r.value === 'number' ? r.value : 1;
  if (!r.measured) {
    ctx.assumed.add(key);
    reportOnce(ctx, `cal:${key}`, 'warn', 'CALIBRATION_DEFAULT', `${key} = ${value} is a default (AEUX convention); probe P10 measures it`, { key, value });
  }
  return value;
}

/**
 * AE's Gaussian Blur sigma per unit of blurriness: 0.2625 on 26.5 (the edge fit of the UI Card glow, live run 2026-10-28,
 * docs/research/ae-26.5-phase1-measurements.md). Read from calibration.json key effects.aeBlurSigmaFactor once that key
 * exists (requested in docs/dev-notes/phase1-requests-fix-round2.md), else the measured value.
 */
export function aeBlurSigmaFactor(): number {
  try {
    const v = calibrationGet('effects.aeBlurSigmaFactor', '26.5', 'mac').value;
    if (typeof v === 'number' && v > 0) return v;
  } catch {
    // the key is not in calibration.json yet
  }
  return AE_BLUR_SIGMA_FACTOR_26_5;
}

/** The measured 26.5 value behind aeBlurSigmaFactor() (sigma = 0.2625 x blurriness). */
export const AE_BLUR_SIGMA_FACTOR_26_5 = 0.2625;

export interface EffectPlan {
  effects: Effect[];
  styles: LayerStyle[];
  /** a background-blur helper to place directly below the primary */
  below: AdjustmentLayer[];
}

function visible(e: FEffect): boolean {
  return e && e.visible !== false;
}

/** Effects and layer styles of a node; `paths` is the node's fill region in layer space (the background-blur mask). */
export function planEffects(ctx: ImportCtx, cc: CompCtx, node: FNode, primaryId: string, paths: BezierPath[], fillRule: 1 | 2, anchor: [number, number]): EffectPlan {
  const out: EffectPlan = { effects: [], styles: [], below: [] };
  const s = ctx.s;
  const list = (node.effects ?? []).filter(visible);
  let blurs = 0;
  const shadows = list.filter((e) => e.type === 'DROP_SHADOW').length;
  if (shadows > 1) report(ctx, 'loss', 'SHADOW_STACKED', `node ${node.id} "${node.name}": ${shadows} drop shadows stack in AE (each later Drop Shadow is cast from the layer plus the earlier shadows; Figma casts each from the node alone), so the outer shadows come out darker and larger`, primaryId, { shadows });
  list.forEach((e, k) => {
    // a shadow's own blend mode (MULTIPLY, LINEAR_BURN, ...) has no slot on the Drop Shadow effect, and the inner-shadow
    // style is written with its default blend: reported, never flattened without a trace
    const eBlend = (e as { blendMode?: unknown }).blendMode;
    if ((e.type === 'DROP_SHADOW' || e.type === 'INNER_SHADOW') && typeof eBlend === 'string' && eBlend !== 'NORMAL' && eBlend !== 'PASS_THROUGH') {
      report(ctx, 'loss', 'EFFECT_BLEND_DROPPED', `node ${node.id} "${node.name}": the ${e.type === 'DROP_SHADOW' ? 'drop' : 'inner'} shadow's blend mode ${eBlend} is not applied; AE draws it NORMAL`, primaryId, { type: e.type, blendMode: eBlend });
    }
    const color = rgb(e.color);
    const alpha = typeof e.color?.a === 'number' ? e.color.a : 1;
    const ox = e.offset?.x ?? 0;
    const oy = e.offset?.y ?? 0;
    const radius = typeof e.radius === 'number' ? e.radius : 0;
    if (e.type === 'DROP_SHADOW') {
      const soft = multiplier(ctx, 'effects.shadowSoftnessMultiplier');
      let dir = 90 + (Math.atan2(oy, ox) * 180) / Math.PI;
      dir = ((dir % 360) + 360) % 360;
      out.effects.push({
        kind: 'dropShadow',
        name: `Drop Shadow ${k + 1}`,
        color: { k: color },
        opacity: { k: round6(alpha) },
        direction: { k: round6(dir) },
        distance: { k: round6(Math.hypot(ox, oy) * s) },
        softness: { k: round6(radius * soft * s) },
      });
      if (typeof e.spread === 'number' && e.spread !== 0) report(ctx, 'loss', 'SHADOW_SPREAD_DROPPED', `node ${node.id} "${node.name}": drop shadow spread ${e.spread} has no equivalent on the Drop Shadow effect`, primaryId, { spread: e.spread });
      if (e.showShadowBehindNode === false) report(ctx, 'info', 'FRAME_EFFECT_APPROX', `node ${node.id} "${node.name}": showShadowBehindNode is off; AE draws the shadow behind translucent content too`, primaryId);
      return;
    }
    if (e.type === 'INNER_SHADOW') {
      const soft = multiplier(ctx, 'effects.shadowSoftnessMultiplier');
      multiplier(ctx, 'styles.shadowOpacityScale');
      // the layer-style angle is the light direction: opposite the offset, counter-clockwise from +x on a y-up axis
      let angle = (Math.atan2(oy, -ox) * 180) / Math.PI;
      angle = ((angle % 360) + 360) % 360;
      const size = radius * soft * s;
      const choke = radius > 0 && typeof e.spread === 'number' ? Math.max(0, Math.min(100, (e.spread / radius) * 100)) : 0;
      out.styles.push({ kind: 'innerShadow', color, opacity: round6(alpha), angle: round6(angle), distance: round6(Math.hypot(ox, oy) * s), size: round6(size), choke: round6(choke) });
      return;
    }
    if (e.type === 'LAYER_BLUR') {
      if (e['blurType'] === 'PROGRESSIVE') {
        report(ctx, 'loss', 'EFFECT_DROPPED', `node ${node.id} "${node.name}": a progressive layer blur is drawn uniform`, primaryId);
      }
      blurs++;
      const m = multiplier(ctx, 'effects.blurMultiplier');
      // Repeat Edge Pixels off: Figma's layer blur spreads past the node (absoluteRenderBounds grows by the radius), and on
      // AE 26.5 the checkbox clamps a shape layer's blur to the shape's own bounds (measured, Phase 1 UI Card run)
      out.effects.push({ kind: 'gaussianBlur', name: `Gaussian Blur ${k + 1}`, blurriness: { k: round6(radius * m * s) }, dimensions: 1, repeatEdge: false });
      return;
    }
    if (e.type === 'BACKGROUND_BLUR') {
      const m = multiplier(ctx, 'effects.bgBlurMultiplier');
      // the blur's input is the adjustment layer's own rectangle: grow it by about three sigmas of AE's blur (sigma is
      // 0.2625 x blurriness, measured on the Phase 1 run) so the backdrop beyond the node feeds the blur, as in Figma
      const margin = Math.ceil(3 * aeBlurSigmaFactor() * radius * m * s);
      const w = Math.max(1, Math.round((node.size?.x ?? 0) * s)) + 2 * margin;
      const h = Math.max(1, Math.round((node.size?.y ?? 0) * s)) + 2 * margin;
      const fid = `solid:adjustment-${w}x${h}`;
      let footage = ctx.footage.find((f) => f.id === fid);
      if (!footage) {
        footage = { id: fid, name: `Adjustment Layer ${w}x${h}`, folder: cc.solidsFolder, source: { kind: 'solid', color: [1, 1, 1], width: w, height: h } } satisfies Footage;
        ctx.footage.push(footage);
      }
      const id = detClId(`${ctx.scene.fileKey}|${node.id}|bgblur${k}`);
      const layer: AdjustmentLayer = { ...newLayerBase(cc, id, `» ${node.name} bg blur`, 'bgblur', LABEL.helper), kind: 'adjustment', footage: fid };
      layer.parent = primaryId;
      layer.helperOf = primaryId;
      layer.transform = { anchor: { k: [w / 2, h / 2] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [anchor[0], anchor[1]] } };
      layer.effects = [{ kind: 'gaussianBlur', name: 'Gaussian Blur', blurriness: { k: round6(radius * m * s) }, dimensions: 1, repeatEdge: true }];
      // the node's region in the grown layer's space: shifted by the margin
      const shifted = margin > 0 ? paths.map((p) => transformPath(p, [[1, 0, margin], [0, 1, margin]])) : paths;
      const masks = insideMasks(id, shifted, fillRule, 'Region');
      if (masks) layer.masks = masks;
      // the note lives in the layer comment (a frame-0 marker would collide with the emitter's identity marker)
      layer.ae.comment = `background blur ${radius}px approximated by an adjustment layer (${round6(radius * m * s)} blurriness); the backdrop is sampled ${margin} px past the node`;
      layer.origin = origin(ctx, node);
      out.below.push(layer);
      report(ctx, 'info', 'BG_BLUR_ADJUSTMENT', `node ${node.id} "${node.name}": background blur ${radius} built as the adjustment layer "${layer.name}"`, id);
      return;
    }
    report(ctx, 'loss', 'EFFECT_DROPPED', `node ${node.id} "${node.name}": ${e.type} effect is not represented`, primaryId, { type: e.type });
  });
  if (blurs > 1) report(ctx, 'info', 'FRAME_EFFECT_APPROX', `node ${node.id} "${node.name}": ${blurs} layer blurs stacked`, primaryId);
  return out;
}
