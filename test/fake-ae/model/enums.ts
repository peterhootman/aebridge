// AE enumerations as the fake exposes them: plain objects of name -> number. Scripts compare enums by name
// (`x === BlendingMode.NORMAL`, section 6.2), so only distinctness matters; the numbers that were measured are
// AE's own (MaskMode.ADD 6813 measured p12; ImportAsType default 3813 = FOOTAGE and AlphaMode 5412 = STRAIGHT on an
// imported SVG, measured p11), the rest follow AE's numbering style and are not claimed to be AE's values.
import enumsJson from '../../../src/ir/enums.json' with { type: 'json' };

const seq = (start: number, names: string[]): Record<string, number> => {
  const out: Record<string, number> = {};
  names.forEach((n, i) => {
    out[n] = start + i;
  });
  return out;
};

export const PVT_NAMES = [
  'NO_VALUE', 'ThreeD_SPATIAL', 'ThreeD', 'TwoD_SPATIAL', 'TwoD', 'OneD', 'COLOR', 'CUSTOM_VALUE', 'MARKER',
  'LAYER_INDEX', 'MASK_INDEX', 'SHAPE', 'TEXT_DOCUMENT',
] as const;
export type Pvt = (typeof PVT_NAMES)[number];

export const PropertyValueType = seq(6412, [...PVT_NAMES]);
export const PropertyType = seq(6812, ['PROPERTY', 'INDEXED_GROUP', 'NAMED_GROUP']);
export const KeyframeInterpolationType = seq(6612, ['LINEAR', 'BEZIER', 'HOLD']);
export type Interp = 'LINEAR' | 'BEZIER' | 'HOLD';
export const TrackMatteType = seq(5012, ['NO_TRACK_MATTE', 'ALPHA', 'ALPHA_INVERTED', 'LUMA', 'LUMA_INVERTED']);
export const MaskMode = seq(6812, ['NONE', 'ADD', 'SUBTRACT', 'INTERSECT', 'LIGHTEN', 'DARKEN', 'DIFFERENCE']);
export const MaskMotionBlur = seq(7012, ['SAME_AS_LAYER', 'ON', 'OFF']);
export const MaskFeatherFalloff = seq(7212, ['FFO_LINEAR', 'FFO_SMOOTH']);
export const CloseOptions = seq(1212, ['DO_NOT_SAVE_CHANGES', 'PROMPT_TO_SAVE_CHANGES', 'SAVE_CHANGES']);
export const ImportAsType = seq(3812, ['COMP_CROPPED_LAYERS', 'FOOTAGE', 'COMP', 'PROJECT']);
// STRAIGHT 5412 is what an imported SVG footage item read back (measured p11); IGNORE 5413 and PREMULTIPLIED 5414 are
// the values types-for-adobe declares for every version (not measured).
export const AlphaMode = { STRAIGHT: 5412, IGNORE: 5413, PREMULTIPLIED: 5414 } as Record<string, number>;
export const LayerQuality = seq(4912, ['WIREFRAME', 'DRAFT', 'BEST']);
export const LayerSamplingQuality = seq(4812, ['BILINEAR', 'BICUBIC']);
export const FrameBlendingType = seq(4012, ['NO_FRAME_BLEND', 'FRAME_MIX', 'PIXEL_MOTION']);
export const AutoOrientType = seq(4212, ['NO_AUTO_ORIENT', 'ALONG_PATH', 'CAMERA_OR_POINT_OF_INTEREST', 'CHARACTERS_TOWARD_CAMERA']);
export const LightType = seq(4412, ['PARALLEL', 'SPOT', 'POINT', 'AMBIENT']);
export const PurgeTarget = seq(3012, ['ALL_CACHES', 'UNDO_CACHES', 'SNAPSHOT_CACHES', 'IMAGE_CACHES', 'ALL_MEMORY_CACHES']);
export const ResolveType = seq(3412, ['ACCEPT_THEIRS', 'ACCEPT_YOURS', 'ACCEPT_THEIRS_AND_COPY']);
export const ParagraphJustification = seq(7413, [
  'LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT', 'FULL_JUSTIFY_LASTLINE_RIGHT',
  'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL', 'MULTIPLE_JUSTIFICATIONS',
]);
// AE's own numbers (p49 text_enums).
export const FontCapsOption = seq(11012, ['FONT_NORMAL_CAPS', 'FONT_SMALL_CAPS', 'FONT_ALL_CAPS', 'FONT_ALL_SMALL_CAPS']);
export const FontBaselineOption = seq(11212, ['FONT_NORMAL_BASELINE', 'FONT_FAUXED_SUPERSCRIPT', 'FONT_FAUXED_SUBSCRIPT']);
export const AutoKernType = seq(11412, ['NO_AUTO_KERN', 'METRIC_KERN', 'OPTICAL_KERN']);
export const LineJoinType = seq(11812, ['LINE_JOIN_MITER', 'LINE_JOIN_ROUND', 'LINE_JOIN_BEVEL']);
export const ComposerEngine = seq(10412, ['LATIN_CJK_ENGINE', 'UNIVERSAL_TYPE_ENGINE']);
export const DigitSet = seq(12012, ['DEFAULT_DIGITS', 'ARABIC_DIGITS', 'HINDI_DIGITS', 'FARSI_DIGITS', 'ARABIC_DIGITS_RTL']);
export const ParagraphDirection = seq(10212, ['DIRECTION_LEFT_TO_RIGHT', 'DIRECTION_RIGHT_TO_LEFT']);
export const LeadingType = seq(10812, ['ROMAN_LEADING_TYPE', 'JAPANESE_LEADING_TYPE']);
export const BaselineDirection = seq(11612, ['BASELINE_WITH_STREAM', 'BASELINE_VERTICAL_ROTATED', 'BASELINE_VERTICAL_CROSS_STREAM']);
export const LineOrientation = seq(13212, ['HORIZONTAL', 'VERTICAL_RIGHT_TO_LEFT', 'VERTICAL_LEFT_TO_RIGHT']);
// Box text enums arrived with 24.6 (section 6.2: boxVerticalAlignment and boxFirstBaselineAlignmentMinimum 24.6).
export const BoxFirstBaselineAlignment = seq(15012, [
  'ASCENT', 'CAP_HEIGHT', 'EM_BOX', 'LEADING', 'LEGACY_METRIC', 'MINIMUM_VALUE_ASIAN', 'MINIMUM_VALUE_ROMAN',
  'TYPO_ASCENT', 'X_HEIGHT',
]);
// TOP 12812 and NONE 13412 are the defaults AE read back (measured p03); the rest follow in order.
export const BoxVerticalAlignment = seq(12812, ['TOP', 'CENTER', 'BOTTOM', 'JUSTIFY']);
export const BoxAutoFitPolicy = seq(13412, ['NONE', 'HEIGHT_CURSOR', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE']);
export const FontTechnology = seq(12412, ['CFF', 'TT', 'TYPE1', 'BITMAP']);
// TT_COLLECTION 12613 and TRUETYPE 12619 are AE's values (measured p03); the rest fill the gaps.
export const FontType = { TYPE1: 12612, TT_COLLECTION: 12613, OPENTYPE_CFF: 12614, OPENTYPE_TT: 12615, OPENTYPE_VARIABLE: 12616, TT_VARIABLE: 12617, UNKNOWN: 12618, TRUETYPE: 12619 } as Record<string, number>;

/** The complete AE BlendingMode list from src/ir/enums.json, numbered in that order. */
export const BlendingMode = seq(
  5212,
  (enumsJson as unknown as { blendingMode: { ae: string }[] }).blendingMode.map((b) => b.ae),
);

export const ENUMS: Record<string, Record<string, number>> = {
  PropertyValueType, PropertyType, KeyframeInterpolationType, TrackMatteType, MaskMode, MaskMotionBlur,
  MaskFeatherFalloff, CloseOptions, ImportAsType, AlphaMode, LayerQuality, LayerSamplingQuality, FrameBlendingType,
  AutoOrientType, LightType, PurgeTarget, ResolveType, ParagraphJustification, FontCapsOption, FontBaselineOption,
  AutoKernType, LineJoinType, ComposerEngine, BlendingMode, DigitSet, ParagraphDirection, LeadingType, BaselineDirection, LineOrientation,
};
/** Enums the fake defines only from 24.6 on. */
export const ENUMS_246: Record<string, Record<string, number>> = {
  BoxFirstBaselineAlignment,
  BoxVerticalAlignment,
  BoxTextVerticalAlignment: BoxVerticalAlignment,
  BoxAutoFitPolicy,
};

export function enumName(table: Record<string, number>, v: unknown): string | null {
  for (const k of Object.keys(table)) if (table[k] === v) return k;
  return null;
}

export function pvtValue(p: Pvt): number {
  return PropertyValueType[p] as number;
}

export function interpValue(i: Interp): number {
  return KeyframeInterpolationType[i] as number;
}

export function interpName(v: unknown): Interp | null {
  const n = enumName(KeyframeInterpolationType, v);
  return n === null ? null : (n as Interp);
}
