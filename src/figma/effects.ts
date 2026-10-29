// Figma effects (rule 10.15). DROP_SHADOW to the ADBE Drop Shadow effect (direction 90 + atan2(y, x), distance hypot, softness
// the radius times effects.shadowSoftnessMultiplier, opacity 0..1 in the IR and alpha * 255 at emit, measured p06); LAYER_BLUR
// to ADBE Gaussian Blur 2 with Repeat Edge Pixels OFF (radius times effects.blurMultiplier; AE 26.5 clamps a shape layer's
// blur to the shape's bounds when the checkbox is on, measured on the Phase 1 UI Card run); INNER_SHADOW to the innerShadow layer
// style, its size the radius times styles.innerShadowSizeMultiplier (the runtime applies it through executeCommand where
// the version has a measured command id, else LAYER_STYLE_SKIPPED);
// BACKGROUND_BLUR to a `» name bg blur` adjustment layer parented to the node, masked by its fill region, with Gaussian Blur
// (Legacy) as a raw effect (radius times effects.bgBlurMultiplier; shared/bgblur.ts: Gaussian Blur 2 through an adjustment
// layer leaves an alpha deficit with Repeat Edge Pixels on and rings in the colour channels, measured p14 and p15) and a
// layer comment; the adjustment solid is the node grown by three sigmas of that blur so AE blurs the backdrop beyond the
// node's edge into the region (Figma samples it), the mask keeps the node's region.
// A drop shadow with a positive spread becomes the Drop Shadow layer style instead (Size = radius x
// styles.dropShadowSizeMultiplier + spread, Spread the dilated share; SHADOW_SPREAD_STYLE). An AE layer has one Drop
// Shadow style and one Inner Shadow style: the largest positive spread takes the former (the other spread shadows are built
// as the effect without their spread, SHADOW_SPREAD_DROPPED), the first inner shadow the latter (the rest EFFECT_DROPPED).
// Several drop shadows on one node stack in AE (each later Drop Shadow is cast from the layer plus the earlier shadows,
// Figma casts each from the node alone): SHADOW_STACKED. TEXTURE, NOISE, GLASS and progressive blurs are not represented
// (EFFECT_DROPPED). Every multiplier comes from calibration.json at its 26.5-mac entry (measured by probe P10 for every
// key used here; an unmeasured key would report CALIBRATION_DEFAULT once and be listed in calibration.assumed). A build for
// another target reports the sizes as unverified there (build/features.ts, CALIBRATION_DEFAULT).
import { get as calibrationGet } from '../calibration.ts';
import type { AdjustmentLayer, BezierPath, Effect, Footage, LayerStyle } from '../ir/types.ts';
import { backgroundBlurEffect, backgroundBlurMargin } from '../shared/bgblur.ts';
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
  // an AE layer has one Drop Shadow style and one Inner Shadow style: the positive-spread drop shadow with the largest
  // spread takes the style (the others are built as the Drop Shadow effect without their spread, SHADOW_SPREAD_DROPPED),
  // and the first inner shadow takes the Inner Shadow style (the others are dropped, EFFECT_DROPPED)
  let styleShadow = -1;
  let innerStyle = -1;
  list.forEach((e, k) => {
    if (e.type === 'DROP_SHADOW' && typeof e.spread === 'number' && e.spread > 0 && (styleShadow < 0 || e.spread > ((list[styleShadow] as FEffect).spread as number))) styleShadow = k;
    if (e.type === 'INNER_SHADOW' && innerStyle < 0) innerStyle = k;
  });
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
    if (e.type === 'DROP_SHADOW' && typeof e.spread === 'number' && e.spread > 0 && k === styleShadow) {
      // a positive spread is a dilation before the blur (Figma, fitted 5.96 for spread 6, p13); the Drop Shadow effect
      // has none, the Drop Shadow layer style does: its Size is the dilation plus the blur and Spread (chokeMatte) is the
      // dilated share in percent (p13: size 14, spread 43 dilates 5.75 px and blurs at sigma 3.50 = 0.427 x 14 x 0.57)
      const sizeMul = multiplier(ctx, 'styles.dropShadowSizeMultiplier');
      multiplier(ctx, 'styles.shadowOpacityScale');
      const blur = radius * sizeMul * s;
      const dilate = e.spread * s;
      const size = blur + dilate;
      // the layer-style angle is the light direction: opposite the offset, counter-clockwise from +x on a y-up axis
      let angle = (Math.atan2(oy, -ox) * 180) / Math.PI;
      angle = ((angle % 360) + 360) % 360;
      const spread = size > 0 ? Math.min(100, (dilate / size) * 100) : 0;
      out.styles.push({ kind: 'dropShadow', color, opacity: round6(alpha), angle: round6(angle), distance: round6(Math.hypot(ox, oy) * s), size: round6(size), spread: round6(spread) });
      report(ctx, 'info', 'SHADOW_SPREAD_STYLE', `node ${node.id} "${node.name}": drop shadow with spread ${e.spread} built as the Drop Shadow layer style (size ${round6(size)}, spread ${round6(spread)}%)`, primaryId, { spread: e.spread, size: round6(size), chokeMatte: round6(spread) });
      if (e.showShadowBehindNode === false) report(ctx, 'info', 'FRAME_EFFECT_APPROX', `node ${node.id} "${node.name}": showShadowBehindNode is off; AE draws the shadow behind translucent content too`, primaryId);
      return;
    }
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
      if (typeof e.spread === 'number' && e.spread < 0) report(ctx, 'loss', 'SHADOW_SPREAD_DROPPED', `node ${node.id} "${node.name}": drop shadow spread ${e.spread} (an erosion) has no equivalent on the Drop Shadow effect or style`, primaryId, { spread: e.spread });
      else if (typeof e.spread === 'number' && e.spread > 0) {
        const kept = list[styleShadow] as FEffect;
        report(ctx, 'loss', 'SHADOW_SPREAD_DROPPED', `node ${node.id} "${node.name}": drop shadow ${k + 1} (spread ${e.spread}) is built as the Drop Shadow effect without its spread: an AE layer has one Drop Shadow style, taken by the shadow with spread ${String(kept.spread)}`, primaryId, { spread: e.spread, styleTakenBy: styleShadow + 1 });
      }
      if (e.showShadowBehindNode === false) report(ctx, 'info', 'FRAME_EFFECT_APPROX', `node ${node.id} "${node.name}": showShadowBehindNode is off; AE draws the shadow behind translucent content too`, primaryId);
      return;
    }
    if (e.type === 'INNER_SHADOW' && k !== innerStyle) {
      report(ctx, 'loss', 'EFFECT_DROPPED', `node ${node.id} "${node.name}": inner shadow ${k + 1} is dropped: an AE layer has one Inner Shadow style, taken by the first inner shadow`, primaryId, { type: e.type, index: k + 1 });
      return;
    }
    if (e.type === 'INNER_SHADOW') {
      // the layer style's Size per Figma radius (p13: 1.00, the Drop Shadow effect's softness curve is a different law)
      const soft = multiplier(ctx, 'styles.innerShadowSizeMultiplier');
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
      // the blur's input is the adjustment layer's own rectangle: grow it by three sigmas of the legacy blur (sigma =
      // 0.381 x blurriness + 0.48, measured p15) so the backdrop beyond the node feeds the blur, as in Figma, and the
      // solid's own edge (transparent beyond it, the legacy blur has no Repeat Edge Pixels) stays out of the region
      const blurriness = round6(radius * m * s);
      const margin = backgroundBlurMargin(blurriness);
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
      layer.effects = [backgroundBlurEffect(blurriness, 'Gaussian Blur (Legacy)')];
      // the node's region in the grown layer's space: shifted by the margin
      const shifted = margin > 0 ? paths.map((p) => transformPath(p, [[1, 0, margin], [0, 1, margin]])) : paths;
      const masks = insideMasks(id, shifted, fillRule, 'Region');
      if (masks) layer.masks = masks;
      // the note lives in the layer comment (a frame-0 marker would collide with the emitter's identity marker)
      layer.ae.comment = `background blur ${radius}px approximated by an adjustment layer (Gaussian Blur (Legacy), ${blurriness} blurriness); the backdrop is sampled ${margin} px past the node`;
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
