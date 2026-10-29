// Lottie enum tables read from src/ir/enums.json (the one place Figma, AE and Lottie values meet), plus the few Lottie
// codes enums.json does not carry (layer types, effect types, style types).
import enums from '../ir/enums.json' with { type: 'json' };
import type { BlendMode } from '../ir/types.ts';

// AE blend name -> Lottie bm (null: Lottie has none).
const AE_TO_BM = new Map<string, number | null>(enums.blendingMode.map((r) => [r.ae, r.lottie]));
// Lottie bm -> AE name: the first blendingMode row with that value (16 reads back as ADD, AE's own name for Lottie "add").
const BM_TO_AE = new Map<number, string>();
for (const r of enums.blendingMode) if (typeof r.lottie === 'number' && !BM_TO_AE.has(r.lottie)) BM_TO_AE.set(r.lottie, r.ae);

/** Lottie bm for an AE blend name: a number, null when Lottie has no such mode, undefined for an unknown name. */
export function bmOf(blend: BlendMode | undefined): number | null | undefined {
  if (blend === undefined) return 0;
  return AE_TO_BM.get(blend);
}

export function blendOf(bm: unknown): BlendMode | undefined {
  if (bm === undefined || bm === null) return 'NORMAL';
  if (typeof bm !== 'number') return undefined;
  return BM_TO_AE.get(bm);
}

const MASK_TO_AE = new Map<string, string>(enums.maskMode.map((r) => [r.lottie, r.ae]));
const MASK_TO_LOTTIE = new Map<string, string>(enums.maskMode.map((r) => [r.ae, r.lottie]));
export function maskModeOf(mode: unknown): string | undefined {
  return typeof mode === 'string' ? MASK_TO_AE.get(mode) : undefined;
}
export function lottieMaskMode(mode: string): string {
  return MASK_TO_LOTTIE.get(mode) ?? 'a';
}

const MATTE_TO_AE = new Map<number, string>(enums.trackMatte.map((r) => [r.lottie, r.ae]));
const MATTE_TO_LOTTIE = new Map<string, number>(enums.trackMatte.map((r) => [r.ae, r.lottie]));
export function matteTypeOf(tt: unknown): 'ALPHA' | 'ALPHA_INVERTED' | 'LUMA' | 'LUMA_INVERTED' | undefined {
  return typeof tt === 'number' ? (MATTE_TO_AE.get(tt) as 'ALPHA' | 'ALPHA_INVERTED' | 'LUMA' | 'LUMA_INVERTED' | undefined) : undefined;
}
export function lottieMatteType(type: string): number {
  return MATTE_TO_LOTTIE.get(type) ?? 1;
}

/** AE label per role (src/ir/enums.json `label` roles): text Yellow, shape Blue, footage Pink, precomp Sandstone, matte Aqua. */
export function labelFor(role: 'text' | 'shape' | 'footage' | 'precomp' | 'matte' | 'group'): number {
  for (const row of enums.label as { index: number; roles?: string[] }[]) if (row.roles?.includes(role)) return row.index;
  return 0;
}

export const LAYER_TYPE = { precomp: 0, solid: 1, image: 2, null: 3, shape: 4, text: 5 } as const;

// Effect types (Bodymovin effect `ty`) and matchNames for the four typed IR effects.
export const EFFECT = {
  tint: { ty: 20, mn: 'ADBE Tint' },
  fill: { ty: 21, mn: 'ADBE Fill' },
  dropShadow: { ty: 25, mn: 'ADBE Drop Shadow' },
  gaussianBlur: { ty: 29, mn: 'ADBE Gaussian Blur 2' },
} as const;

// Effect value types (Bodymovin `ef[].ty`).
export const EV = { slider: 0, angle: 1, color: 2, point: 3, checkbox: 4, dropdown: 7, layer: 10 } as const;

/** Weight from a style name (Thin 100 ... Black 900); 400 when nothing matches. */
export function styleWeight(style: string): number {
  const s = style.toLowerCase().replace(/[\s_-]/g, '');
  const table: [RegExp, number][] = [
    [/hairline|thin/, 100], [/extralight|ultralight/, 200], [/semilight|demilight/, 350], [/light/, 300],
    [/semibold|demibold/, 600], [/extrabold|ultrabold/, 800], [/heavy|black/, 900], [/bold/, 700], [/medium/, 500],
  ];
  for (const [re, w] of table) if (re.test(s)) return w;
  return 400;
}
