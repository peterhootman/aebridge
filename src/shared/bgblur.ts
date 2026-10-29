// The After Effects form of a background blur (Figma BACKGROUND_BLUR, an SVG backdrop blur): the effect the
// `bgblur` adjustment helper carries, and how far its solid must reach past the region it blurs.
//
// Measured on AE 26.5x89 macOS (probes p14_bgblur_alpha and p15_bgblur_kernel, probes/ae-26.5-macos/REPORT.md
// section 14): through an adjustment layer, Gaussian Blur (ADBE Gaussian Blur 2) with Repeat Edge Pixels on leaves
// partly transparent pixels inside an opaque backdrop, decaying from the top and left edges of the blurred buffer
// (the glass chip's alpha deficit, M5: alpha 231 to 254, with or without a mask, a track matte or a parent), and its
// colour channels are not a Gaussian (every dark edge dips below the darkest backdrop value, best Gaussian fit rms 17
// to 42 levels). Gaussian Blur (Legacy), ADBE Gaussian Blur, has no Repeat Edge Pixels, leaves the alpha alone and is
// a clean Gaussian (rms 0.4 to 1.1 levels) with sigma = 0.381 x blurriness + 0.48 px; at blurriness 12 it matches
// Figma's background blur of radius 12 within rms 0.71 levels (max 2.5). It is built as a raw effect (the IR's
// gaussianBlur kind is ADBE Gaussian Blur 2).
import type { Effect } from '../ir/types.ts';

export const LEGACY_GAUSSIAN_BLUR = 'ADBE Gaussian Blur';

/** Sigma in px of Gaussian Blur (Legacy) at a blurriness (p15 fit over blurriness 4 to 48). */
export function legacyBlurSigma(blurriness: number): number {
  return blurriness > 0 ? 0.381 * blurriness + 0.48 : 0;
}

/** Pixels the adjustment solid must reach past the region: three sigmas of the legacy blur, so the backdrop beyond the
 * region feeds the blur and the solid's own edge (transparent beyond it) stays out of the region. */
export function backgroundBlurMargin(blurriness: number): number {
  return blurriness > 0 ? Math.ceil(3 * legacyBlurSigma(blurriness)) : 0;
}

/** The background-blur effect: Gaussian Blur (Legacy) with Blurriness and Blur Dimensions 1 (horizontal and vertical). */
export function backgroundBlurEffect(blurriness: number, name = 'Background Blur'): Effect {
  return {
    kind: 'raw',
    matchName: LEGACY_GAUSSIAN_BLUR,
    name,
    params: [
      { matchName: `${LEGACY_GAUSSIAN_BLUR}-0001`, value: { k: blurriness } },
      { matchName: `${LEGACY_GAUSSIAN_BLUR}-0002`, value: { k: 1 } },
    ],
  };
}
