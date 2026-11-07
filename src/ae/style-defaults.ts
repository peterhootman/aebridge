// What every layer style leaf reads where no build wrote it (P3-39): the 97 leaves of p53, on a style never applied, a style applied and untouched, on a solid, a shape and a text
// layer alike, 0 differing (probes/results/26.5-mac/p53_styles.json, probes/ae-26.5-macos/REPORT.md section 22). Generated once from that file and committed, so nothing reads a probe
// at run time; test/roundtrip/reads.test.ts "the 97 leaves of a layer style are p53's" holds the two equal. null is a leaf with no value to read, NO_VALUE, whose `value` throws (p53). A leaf a build does write is held
// to what it wrote, and this table is for the ones it does not: Noise on a built Drop Shadow, which read as nothing until a table said what it should read (secondread [6]).
export const STYLE_DEFAULTS: Readonly<Record<string, number | readonly number[] | null>> = {
  'ADBE Global Angle2': 120, // Global Light Angle
  'ADBE Global Altitude2': 30, // Global Light Altitude
  'ADBE Layer Fill Opacity2': 100, // Fill Opacity
  'ADBE R Channel Blend': 1, // Red
  'ADBE G Channel Blend': 1, // Green
  'ADBE B Channel Blend': 1, // Blue
  'ADBE Blend Interior': 0, // Blend Interior Styles as Group
  'ADBE Blend Ranges': 1, // Use Blend Ranges from Source
  'dropShadow/mode2': 5, // Blend Mode
  'dropShadow/color': [0, 0, 0, 1], // Color
  'dropShadow/opacity': 75, // Opacity
  'dropShadow/useGlobalAngle': 0, // Use Global Light
  'dropShadow/localLightingAngle': 120, // Angle
  'dropShadow/distance': 5, // Distance
  'dropShadow/chokeMatte': 0, // Spread
  'dropShadow/blur': 5, // Size
  'dropShadow/noise': 0, // Noise
  'dropShadow/layerConceals': 1, // Layer Knocks Out Drop Shadow
  'innerShadow/mode2': 5, // Blend Mode
  'innerShadow/color': [0, 0, 0, 1], // Color
  'innerShadow/opacity': 75, // Opacity
  'innerShadow/useGlobalAngle': 0, // Use Global Light
  'innerShadow/localLightingAngle': 120, // Angle
  'innerShadow/distance': 5, // Distance
  'innerShadow/chokeMatte': 0, // Choke
  'innerShadow/blur': 5, // Size
  'innerShadow/noise': 0, // Noise
  'outerGlow/mode2': 11, // Blend Mode
  'outerGlow/opacity': 75, // Opacity
  'outerGlow/noise': 0, // Noise
  'outerGlow/AEColorChoice': 1, // Color Type
  'outerGlow/color': [1, 1, 0.74509803921569, 1], // Color
  'outerGlow/gradient': null, // Colors
  'outerGlow/gradientSmoothness': 100, // Gradient Smoothness
  'outerGlow/glowTechnique': 1, // Technique
  'outerGlow/chokeMatte': 0, // Spread
  'outerGlow/blur': 5, // Size
  'outerGlow/inputRange': 50, // Range
  'outerGlow/shadingNoise': 0, // Jitter
  'innerGlow/mode2': 11, // Blend Mode
  'innerGlow/opacity': 75, // Opacity
  'innerGlow/noise': 0, // Noise
  'innerGlow/AEColorChoice': 1, // Color Type
  'innerGlow/color': [1, 1, 0.74509803921569, 1], // Color
  'innerGlow/gradient': null, // Colors
  'innerGlow/gradientSmoothness': 100, // Gradient Smoothness
  'innerGlow/glowTechnique': 1, // Technique
  'innerGlow/innerGlowSource': 1, // Source
  'innerGlow/chokeMatte': 0, // Choke
  'innerGlow/blur': 5, // Size
  'innerGlow/inputRange': 50, // Range
  'innerGlow/shadingNoise': 0, // Jitter
  'bevelEmboss/bevelStyle': 2, // Style
  'bevelEmboss/bevelTechnique': 1, // Technique
  'bevelEmboss/strengthRatio': 100, // Depth
  'bevelEmboss/bevelDirection': 1, // Direction
  'bevelEmboss/blur': 5, // Size
  'bevelEmboss/softness': 0, // Soften
  'bevelEmboss/useGlobalAngle': 0, // Use Global Light
  'bevelEmboss/localLightingAngle': 120, // Angle
  'bevelEmboss/localLightingAltitude': 30, // Altitude
  'bevelEmboss/highlightMode': 11, // Highlight Mode
  'bevelEmboss/highlightColor': [1, 1, 1, 1], // Highlight Color
  'bevelEmboss/highlightOpacity': 75, // Highlight Opacity
  'bevelEmboss/shadowMode': 5, // Shadow Mode
  'bevelEmboss/shadowColor': [0, 0, 0, 1], // Shadow Color
  'bevelEmboss/shadowOpacity': 75, // Shadow Opacity
  'chromeFX/mode2': 5, // Blend Mode
  'chromeFX/color': [0, 0, 0, 1], // Color
  'chromeFX/opacity': 50, // Opacity
  'chromeFX/localLightingAngle': 19, // Angle
  'chromeFX/distance': 11, // Distance
  'chromeFX/blur': 14, // Size
  'chromeFX/invert': 1, // Invert
  'solidFill/mode2': 1, // Blend Mode
  'solidFill/color': [1, 0, 0, 1], // Color
  'solidFill/opacity': 100, // Opacity
  'gradientFill/mode2': 1, // Blend Mode
  'gradientFill/opacity': 100, // Opacity
  'gradientFill/gradient': null, // Colors
  'gradientFill/gradientSmoothness': 100, // Gradient Smoothness
  'gradientFill/angle': 90, // Angle
  'gradientFill/type': 1, // Style
  'gradientFill/reverse': 0, // Reverse
  'gradientFill/align': 1, // Align with Layer
  'gradientFill/scale': 100, // Scale
  'gradientFill/offset': [0, 0], // Offset
  'patternFill/mode2': 1, // Blend Mode
  'patternFill/opacity': 100, // Opacity
  'patternFill/align': 1, // Link with Layer
  'patternFill/scale': 100, // Scale
  'patternFill/phase': [0, 0], // Offset
  'frameFX/mode2': 1, // Blend Mode
  'frameFX/color': [1, 0, 0, 1], // Color
  'frameFX/size': 3, // Size
  'frameFX/opacity': 100, // Opacity
  'frameFX/style': 1, // Position
};
