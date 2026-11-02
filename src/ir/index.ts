// The ir module contract (ARCHITECTURE.md section 4, ir row): validate, lint, walk, newId, diff and the types. ids.ts also
// exposes the uuid5 namespace for svg: ids and the id grammar, which the svg, lottie, build and roundtrip modules need.

export { validate, validateContract, isAeirProject, SCHEMA_INVALID, type ContractName } from './validate.ts';
export { figmaHolders, lint, type LintProfile, type LintOptions } from './lint.ts';
export { walk, escapePointer, type WalkKind, type WalkVisitor } from './walk.ts';
export { newId, SVG_ID_NAMESPACE, uuid5, svgId, lottieId, idPrefix, isValidId, isFigId, isClId, isAeId, isSvgId, isLottieId, toToken, fromToken, type IdPrefix } from './ids.ts';
export { diff, exactChanges } from './diff.ts';
export { defaultArity, builtinArity, type ArityResolver } from './arity.ts';
export type * from './types.ts';
