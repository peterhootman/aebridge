// Ease arity of an IR property: how many AeEase entries each side of a key carries (ARCHITECTURE.md section 6.5, measured p04).
//
//   1 for OneD, COLOR, SHAPE and every spatial property (Position included, even though AE reports it ThreeD_SPATIAL)
//   2 for TwoD (shape group Scale, Rect and Ellipse Size, Mask Feather, Text Line Spacing)
//   3 for ThreeD (layer Scale, Text Scale 3D)
//
// The spec makes `ir` depend on `matchnames` for this one check (section 4): `defaultArity` asks src/ae/typed-map.ts
// (`arityAt`, the measured table keyed by the kind-qualified matchName path) first and falls back to the table below, which
// derives the arity from the layer-relative JSON pointer alone (every pointer below maps to exactly one matchName row with a
// fixed value type). lint() takes any resolver through its options.

import type { Layer } from './types.ts';
import { arityAt } from '../ae/typed-map.ts';

export type ArityResolver = (layerPointer: string, layer: Layer) => number | undefined;

interface Rule {
  re: RegExp;
  arity: number;
}

const RULES: Rule[] = [
  // layer transform and opacity
  { re: /^\/transform\/position$/, arity: 1 },
  { re: /^\/transform\/position\/[xy]$/, arity: 1 },
  { re: /^\/transform\/anchor$/, arity: 1 },
  { re: /^\/transform\/scale$/, arity: 3 },
  { re: /^\/transform\/rotation$/, arity: 1 },
  { re: /^\/opacity$/, arity: 1 },
  { re: /^\/timeRemap$/, arity: 1 },
  // masks
  { re: /^\/masks\/\d+\/path$/, arity: 1 },
  { re: /^\/masks\/\d+\/opacity$/, arity: 1 },
  { re: /^\/masks\/\d+\/feather$/, arity: 2 },
  { re: /^\/masks\/\d+\/expansion$/, arity: 1 },
  // effects (typed kinds); raw params are unknown
  { re: /^\/effects\/\d+\/tileCenter$/, arity: 1 },
  { re: /^\/effects\/\d+\/(color|opacity|direction|distance|softness|blurriness|black|white|amount|outputWidth|outputHeight|tileWidth|tileHeight)$/, arity: 1 },
  // shape items at any nesting (groups and repeaters)
  { re: /\/transform\/(anchor|position|rotation|skew|skewAxis|opacity|startOpacity|endOpacity)$/, arity: 1 },
  { re: /\/transform\/scale$/, arity: 2 },
  { re: /\/(path|roundness|color|opacity|width|dashOffset|start|end|offset|highlightLength|highlightAngle|radius|amount|copies|points|rotation|outerRadius|innerRadius|outerRoundness|innerRoundness)$/, arity: 1 },
  { re: /\/(size)$/, arity: 2 },
  { re: /\/position$/, arity: 1 },
  { re: /\/dashes\/\d+\/(dash|gap)$/, arity: 1 },
  // text animators and range selectors
  { re: /^\/animators\/\d+\/props\/(opacity|position|rotation|tracking|fillColor|strokeWidth)$/, arity: 1 },
  { re: /^\/animators\/\d+\/props\/scale$/, arity: 3 },
  { re: /^\/animators\/\d+\/props\/lineSpacing$/, arity: 2 },
  { re: /^\/animators\/\d+\/selectors\/\d+\/(start|end|offset)$/, arity: 1 },
];

/** The measured table first (typed-map.arityAt), then the built-in table for a pointer the table does not map. */
export const defaultArity: ArityResolver = (layerPointer, layer) => {
  let measured: number | undefined;
  try {
    measured = arityAt(layer, layerPointer);
  } catch {
    measured = undefined;
  }
  return measured ?? builtinArity(layerPointer, layer);
};

/** The built-in resolver: the arity for a layer-relative property pointer, or undefined when the pointer is not a typed property. */
export const builtinArity: ArityResolver = (layerPointer) => {
  // Text documents are HOLD only and carry no eases (measured p04); callers never ask, but answer consistently.
  if (layerPointer === '/doc') return 0;
  if (layerPointer.startsWith('/effects/') && /\/params\/\d+\/value$/.test(layerPointer)) return undefined;
  for (const rule of RULES) if (rule.re.test(layerPointer)) return rule.arity;
  return undefined;
};
