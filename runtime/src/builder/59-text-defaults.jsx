// 59-text-defaults: the style members a build writes on every new text layer, at After Effects' default (p49), before the IR's own, so the
// Character and Paragraph panels of the machine that runs a build cannot leak into it (the contract's addition of 2026-11-03). AEB.textDefaults
// in 60-text.jsx writes them. Generated from src/ae/export-defaults.ts by src/ae/text-defaults.ts, which says why a member is left out; do not
// edit: node --experimental-strip-types src/ae/text-defaults.ts --write, then npm run build.
// [member, default, the enum the default names]
AEB.TEXT_DEFAULTS = [
  ['fauxBold', false],
  ['fauxItalic', false],
  ['horizontalScale', 1],
  ['verticalScale', 1],
  ['tsume', 0],
  ['ligature', false],
  ['digitSet', 'DEFAULT_DIGITS', 'DigitSet'],
  ['fontBaselineOption', 'FONT_NORMAL_BASELINE', 'FontBaselineOption'],
  ['autoKernType', 'METRIC_KERN', 'AutoKernType'],
  ['lineJoinType', 'LINE_JOIN_MITER', 'LineJoinType'],
  ['baselineDirection', 'BASELINE_WITH_STREAM', 'BaselineDirection'],
  ['noBreak', false],
  ['lineOrientation', 'HORIZONTAL', 'LineOrientation'],
  ['firstLineIndent', 0],
  ['startIndent', 0],
  ['endIndent', 0],
  ['direction', 'DIRECTION_LEFT_TO_RIGHT', 'ParagraphDirection'],
  ['leadingType', 'ROMAN_LEADING_TYPE', 'LeadingType'],
  ['autoHyphenate', true],
  ['everyLineComposer', false],
  ['hangingRoman', false],
  ['baselineShift', 0],
  ['fontCapsOption', 'FONT_NORMAL_CAPS', 'FontCapsOption'],
  ['strokeWidth', 1],
  ['strokeOverFill', true],
  ['spaceBefore', 0],
  ['spaceAfter', 0]
];
