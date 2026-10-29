// IMAGE paints (rule 10.14): the original bitmap is kept as footage (alphaMode STRAIGHT, filed in Footage) and placed by the
// paint's scale mode: FILL covers and centres, FIT contains and centres, STRETCH (the Plugin API's CROP) maps through
// imageTransform (read as node-normalized to image-normalized space; the direction is unverified until fixture F1), TILE places
// one tile at scalingFactor (the repeat needs ADBE Tile, whose parameter indexes wait for P9: IMAGE_TILE_SINGLE). The crop is a
// `» name crop` matte layer holding the node's fill geometry, with helperOf = the image and parent = the image's parent (never
// the image), so the image can pan under a crop that stays put; a crop is omitted when the placed image already lies inside a
// plain rectangle. Rasters produced locally or exported by Figma carry Asset.exportScale and the footage Scale is
// 100 * pixelScale / exportScale (decisions row Raster export scale), never inferred from the PNG's pixel size.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { Asset, Footage, FootageLayer, ImageCrop, Layer, ShapeItem, ShapeLayer, Vec2 } from '../ir/types.ts';
import { apply, decompose, multiply } from '../shared/matrix.ts';
import type { Mat2x3 } from '../shared/types.ts';
import { detClId, sha256Hex } from './ids.ts';
import { imageSize, sniffMime } from './image-info.ts';
import { aeBlend, group, LABEL, newLayerBase, origin, report, round6, r6v, setTransform, type CompCtx, type ImportCtx } from './import-ctx.ts';
import type { FNode, FPaint } from './types.ts';

export interface ImageSource {
  asset: Asset | null;
  footage: Footage;
  w: number;
  h: number;
}

/** The asset and footage for a local image file (deduplicated by path), or a placeholder footage when the file is missing. */
export function imageSource(ctx: ImportCtx, cc: CompCtx, file: string | undefined, fallbackSize: Vec2, name: string, exportScale?: number): ImageSource {
  if (file && existsSync(file)) {
    const known = ctx.assetByPath.get(file);
    if (known) {
      const footage = ctx.footageByAsset.get(known.id) as Footage;
      return { asset: known, footage, w: known.w ?? 1, h: known.h ?? 1 };
    }
    const bytes = readFileSync(file);
    const sha = sha256Hex(bytes);
    const size = imageSize(bytes) ?? { w: Math.max(1, Math.round(fallbackSize[0])), h: Math.max(1, Math.round(fallbackSize[1])) };
    // After Effects refuses to import a still larger than 30,000 px on either side, so the layer would fail at runtime
    if (size.w > AE_MAX_FOOTAGE_PX || size.h > AE_MAX_FOOTAGE_PX) {
      report(ctx, 'loss', 'IMAGE_TOO_LARGE', `image ${path.basename(file)} for "${name}" is ${size.w} x ${size.h} px, above After Effects' ${AE_MAX_FOOTAGE_PX} px footage limit; a placeholder of the node's size stands in (downscale the image and import again)`, undefined, { width: size.w, height: size.h, limit: AE_MAX_FOOTAGE_PX });
      return placeholderSource(ctx, cc, fallbackSize, name);
    }
    const asset: Asset = { id: `img:${sha.slice(0, 16)}`, kind: 'image', path: file, sha256: sha, mime: sniffMime(bytes), w: size.w, h: size.h };
    if (exportScale !== undefined) asset.exportScale = exportScale;
    const existing = ctx.assets.find((a) => a.id === asset.id);
    const use = existing ?? asset;
    if (!existing) ctx.assets.push(asset);
    let footage = ctx.footageByAsset.get(use.id);
    if (!footage) {
      footage = { id: `footage:${sha.slice(0, 16)}`, name: path.basename(file), folder: cc.footageFolder, source: { kind: 'file', asset: use.id, width: size.w, height: size.h, alpha: 'STRAIGHT' } };
      ctx.footage.push(footage);
      ctx.footageByAsset.set(use.id, footage);
    }
    ctx.assetByPath.set(file, use);
    return { asset: use, footage, w: size.w, h: size.h };
  }
  return placeholderSource(ctx, cc, fallbackSize, name);
}

/** After Effects' largest still: importFile refuses an image above 30,000 px on either side. */
export const AE_MAX_FOOTAGE_PX = 30000;

function placeholderSource(ctx: ImportCtx, cc: CompCtx, fallbackSize: Vec2, name: string): ImageSource {
  const w = Math.max(1, Math.round(fallbackSize[0]));
  const h = Math.max(1, Math.round(fallbackSize[1]));
  const id = `footage:placeholder-${w}x${h}`;
  let footage = ctx.footage.find((f) => f.id === id);
  if (!footage) {
    footage = { id, name: `${name} (missing image)`, folder: cc.footageFolder, source: { kind: 'placeholder', width: w, height: h } };
    ctx.footage.push(footage);
  }
  return { asset: null, footage, w, h };
}

/** Image px to node px for a paint's scale mode (and its quarter-turn rotation), Figma px. */
export function placement(paint: FPaint, iw: number, ih: number, w: number, h: number): Mat2x3 {
  // the Plugin API's CROP is the REST STRETCH (imageTransform placement); an unknown mode is reported by imageLayers
  const raw = paint.scaleMode ?? 'FILL';
  const mode = raw === 'CROP' ? 'STRETCH' : raw;
  const rot = typeof paint.rotation === 'number' ? (((Math.round(paint.rotation / 90) % 4) + 4) % 4) * 90 : 0;
  // rotate the image about its own top-left so it occupies [0, rw] x [0, rh]
  const rw = rot % 180 === 0 ? iw : ih;
  const rh = rot % 180 === 0 ? ih : iw;
  const R: Mat2x3 =
    rot === 90 ? [[0, -1, ih], [1, 0, 0]] : rot === 180 ? [[-1, 0, iw], [0, -1, ih]] : rot === 270 ? [[0, 1, 0], [-1, 0, iw]] : [[1, 0, 0], [0, 1, 0]];
  if (mode === 'STRETCH' && Array.isArray(paint.imageTransform)) {
    // node-normalized -> image-normalized (assumed, F1); invert to place image px in node px
    const t = paint.imageTransform;
    const det = t[0][0] * t[1][1] - t[0][1] * t[1][0];
    if (Math.abs(det) > 1e-12) {
      const a = t[1][1] / det;
      const b = -t[0][1] / det;
      const c = -t[1][0] / det;
      const d = t[0][0] / det;
      const inv: Mat2x3 = [[a, b, -(a * t[0][2] + b * t[1][2])], [c, d, -(c * t[0][2] + d * t[1][2])]];
      const toUnit: Mat2x3 = [[1 / iw, 0, 0], [0, 1 / ih, 0]];
      const toNode: Mat2x3 = [[w, 0, 0], [0, h, 0]];
      return multiply(toNode, multiply(inv, toUnit));
    }
  }
  if (mode === 'TILE') {
    const k = typeof paint.scalingFactor === 'number' && paint.scalingFactor > 0 ? paint.scalingFactor : 1;
    return multiply([[k, 0, 0], [0, k, 0]], R);
  }
  if (mode === 'STRETCH') return multiply([[w / rw, 0, 0], [0, h / rh, 0]], R);
  const k = mode === 'FIT' ? Math.min(w / rw, h / rh) : Math.max(w / rw, h / rh);
  return multiply([[k, 0, (w - k * rw) / 2], [0, k, (h - k * rh) / 2]], R);
}

function flat(m: Mat2x3): ImageCrop['placement'] {
  return [round6(m[0][0]), round6(m[0][1]), round6(m[0][2]), round6(m[1][0]), round6(m[1][1]), round6(m[1][2])];
}

export interface ImageLayerOpts {
  id: string;
  name: string;
  role: Layer['role'];
  /** the image layer's parent (layer id) */
  parent?: string;
  /** the crop matte's parent: the image's parent unless the image is itself parented to its primary */
  cropParent?: string;
  /** the node's matrix in the parent layer's space (Figma px, before the pixel scale) */
  M: Mat2x3;
  /** the node's layer transform (what a shape layer for the node would get), reused by the crop matte */
  nodeTransform: { anchor: Vec2; position: Vec2; scale: Vec2; rotation: number };
  /** the node's fill region items in layer space (the crop geometry) */
  cropItems: ShapeItem[];
  /** true when the node's geometry is a plain unrounded rectangle */
  plainRect: boolean;
  helperOf?: string;
}

/** The footage layer for one IMAGE paint plus its crop matte (top first: [crop, image]). */
export function imageLayers(ctx: ImportCtx, cc: CompCtx, node: FNode, paint: FPaint, o: ImageLayerOpts): Layer[] {
  const s = ctx.s;
  const w = node.size?.x ?? 0;
  const h = node.size?.y ?? 0;
  const ref = typeof paint.imageRef === 'string' ? paint.imageRef : undefined;
  const file = ref ? ctx.scene.images[ref] : undefined;
  const known = paint.scaleMode === undefined || ['FILL', 'FIT', 'STRETCH', 'TILE', 'CROP'].includes(paint.scaleMode as string);
  if (!known) report(ctx, 'warn', 'IMAGE_SCALE_MODE_UNKNOWN', `node ${node.id} "${node.name}": image scale mode ${JSON.stringify(paint.scaleMode)} is not one the importer knows; the image is placed as FILL (cover and centre)`, o.id, { scaleMode: paint.scaleMode });
  const src = imageSource(ctx, cc, file, [w * s, h * s], node.name);
  if (!src.asset) report(ctx, 'warn', 'ASSET_MISSING', `node ${node.id} "${node.name}": image ${ref ?? '(no ref)'} has no local file; a placeholder footage stands in`, o.id, { imageRef: ref });
  const P = src.asset ? placement(paint, src.w, src.h, w, h) : ([[w / src.w, 0, 0], [0, h / src.h, 0]] as Mat2x3);
  const full = multiply(o.M, P);
  const d = decompose(full);
  if (Math.abs(d.skew) > 0.01) report(ctx, 'loss', 'SKEW_BAKED', `node ${node.id}: the image placement is skewed; footage cannot be baked, the orthonormal part is used`, o.id);
  const layer: FootageLayer = { ...newLayerBase(cc, o.id, o.name, o.role, LABEL.footage), kind: 'footage', footage: src.footage.id };
  if (o.parent !== undefined) layer.parent = o.parent;
  if (o.helperOf !== undefined) layer.helperOf = o.helperOf;
  const center = apply(full, [src.w / 2, src.h / 2]);
  setTransform(layer, { anchor: [src.w / 2, src.h / 2], position: [center[0] * s, center[1] * s], scale: [d.scale[0] * s, d.scale[1] * s], rotation: d.rotation });
  layer.origin = origin(ctx, node, { paint });
  const mode = (paint.scaleMode === 'CROP' ? 'STRETCH' : paint.scaleMode === 'TILE' || paint.scaleMode === 'FIT' || paint.scaleMode === 'STRETCH' ? paint.scaleMode : 'FILL') as ImageCrop['mode'];
  const crop: ImageCrop = { mode, placement: flat(multiply([[s, 0, 0], [0, s, 0]], P)), by: 'matte' };
  if (typeof paint.rotation === 'number' && paint.rotation !== 0) crop.rotation = paint.rotation;
  if (typeof paint.scalingFactor === 'number') crop.scalingFactor = paint.scalingFactor;
  if (paint.scaleMode === 'TILE') report(ctx, 'loss', 'IMAGE_TILE_SINGLE', `node ${node.id} "${node.name}": TILE image placed as one tile at scale ${paint.scalingFactor ?? 1}; the repeat (ADBE Tile) waits for probe P9`, o.id);
  if (paint.filters && Object.values(paint.filters).some((v) => typeof v === 'number' && v !== 0)) {
    report(ctx, 'loss', 'IMAGE_FILTERS_DROPPED', `node ${node.id} "${node.name}": image filters ${JSON.stringify(paint.filters)} are not applied`, o.id, { filters: paint.filters });
  }
  if (typeof paint.opacity === 'number' && paint.opacity < 1) layer.opacity = { k: round6(paint.opacity * 100) };
  if (paint.blendMode && paint.blendMode !== 'NORMAL' && paint.blendMode !== 'PASS_THROUGH') layer.blend = aeBlend(paint.blendMode, ctx, o.id);
  // inside a plain rectangle without rounding, a placed image never needs a crop when it lies inside the node
  const corners = [apply(P, [0, 0]), apply(P, [src.w, 0]), apply(P, [0, src.h]), apply(P, [src.w, src.h])];
  const inside = corners.every((p) => p[0] >= -0.01 && p[1] >= -0.01 && p[0] <= w + 0.01 && p[1] <= h + 0.01);
  if (o.plainRect && inside) {
    crop.by = 'none';
    layer.crop = crop;
    return [layer];
  }
  const cid = detClId(`${ctx.scene.fileKey}|${o.id}|crop`);
  const items: ShapeItem[] = [...o.cropItems.map((it, k) => ({ ...structuredClone(it), id: `${cid}#geo${k}` }) as ShapeItem), { kind: 'fill', id: `${cid}#fill`, name: 'Fill 1', enabled: true, color: { k: [1, 1, 1] }, opacity: { k: 100 }, fillRule: 1 }];
  const matte: ShapeLayer = { ...newLayerBase(cc, cid, `» ${node.name} crop`, 'crop', LABEL.matte), kind: 'shape', contents: [group(`${cid}#group`, 'Crop', items)] };
  matte.helperOf = o.id;
  if (o.cropParent !== undefined) matte.parent = o.cropParent;
  matte.ae.shy = true;
  setTransform(matte, o.nodeTransform);
  matte.origin = origin(ctx, node);
  crop.matteLayer = cid;
  layer.crop = crop;
  layer.matte = { source: cid, type: 'ALPHA' };
  return [matte, layer];
}

/** A footage layer for a locally rasterized or exported PNG, placed over the node at Scale 100 * pixelScale / exportScale. */
export function rasterLayer(ctx: ImportCtx, cc: CompCtx, node: FNode, id: string, name: string, role: Layer['role'], anchorInParent: Vec2, footage: Footage, exportScale: number): FootageLayer {
  const layer: FootageLayer = { ...newLayerBase(cc, id, name, role, LABEL.footage), kind: 'footage', footage: footage.id };
  const fw = footage.source.width;
  const fh = footage.source.height;
  const k = (100 * ctx.s) / exportScale;
  layer.transform = { anchor: { k: [fw / 2, fh / 2] }, scale: { k: [round6(k), round6(k)] }, rotation: { k: 0 }, position: { k: r6v(anchorInParent) } };
  layer.origin = origin(ctx, node);
  return layer;
}
