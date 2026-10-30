// Loads the other modules importFigma calls (section 4: figma depends on plan, fonts and raster). They are written in parallel
// with this module, so each is loaded on its own and a missing or broken one is reported (MODULE_UNAVAILABLE) instead of
// failing the import: without plan the document is left unplanned (PLAN_SKIPPED), without fonts every face is substituted
// (FONT_SUBSTITUTED) and baselines come from the dump's measurements or the default metrics, without raster angular and
// diamond gradients fall back to their first stop (GRADIENT_RASTERIZED at level loss).
import type { FigmaDeps } from './types.ts';

type Loose = Record<string, unknown>;

async function load(spec: string): Promise<Loose | null> {
  try {
    return (await import(spec)) as Loose;
  } catch {
    return null;
  }
}

function fn<T>(mod: Loose | null, name: string): T | undefined {
  const v = mod ? mod[name] : undefined;
  return typeof v === 'function' ? (v as T) : undefined;
}

let cached: FigmaDeps | null = null;

/** The real plan, fonts and raster functions, each undefined when its module cannot be loaded. */
export async function loadDeps(): Promise<FigmaDeps> {
  if (cached) return cached;
  // specifiers are kept in variables so a module that does not exist yet does not break type-checking of this one
  const planSpec = '../plan/index.ts';
  const fontsSpec = '../fonts/index.ts';
  const rasterSpec = '../raster/index.ts';
  // under the CJS bundle import.meta.url is undefined and new URL would throw before load's own try/catch: resolve
  // nothing then, so every dependency reports missing instead of the loader crashing
  const base = (import.meta as { url?: string }).url;
  const at = (spec: string): string => (typeof base === 'string' ? new URL(spec, base).href : spec);
  const [plan, fonts, raster] = await Promise.all([load(at(planSpec)), load(at(fontsSpec)), load(at(rasterSpec))]);
  const deps: FigmaDeps = { missing: [] };
  const missing = deps.missing as string[];
  const planIsolation = fn<FigmaDeps['planIsolation']>(plan, 'planIsolation');
  const applyPlan = fn<FigmaDeps['applyPlan']>(plan, 'applyPlan');
  if (planIsolation && applyPlan) {
    deps.planIsolation = planIsolation;
    deps.applyPlan = applyPlan;
  } else missing.push('plan');
  const match = fn<FigmaDeps['match']>(fonts, 'match');
  if (match) deps.match = match;
  const fallback = fn<FigmaDeps['fallback']>(fonts, 'fallback');
  if (fallback) deps.fallback = fallback;
  const baselines = fn<FigmaDeps['figmaBaselines']>(fonts, 'figmaBaselines');
  if (baselines) deps.figmaBaselines = baselines;
  const aeFirst = fn<FigmaDeps['aeFirstBaseline']>(fonts, 'aeFirstBaseline');
  if (aeFirst) deps.aeFirstBaseline = aeFirst;
  const predict = fn<FigmaDeps['predictLines']>(fonts, 'predictLines');
  if (predict) deps.predictLines = predict;
  const ink = fn<FigmaDeps['lineInk']>(fonts, 'lineInk');
  if (ink) deps.lineInk = ink;
  const version = fn<FigmaDeps['fontVersion']>(fonts, 'fontVersion');
  if (version) deps.fontVersion = version;
  const mismatch = fn<FigmaDeps['buildMismatch']>(fonts, 'buildMismatch');
  if (mismatch) deps.buildMismatch = mismatch;
  const figmaBuild = fn<FigmaDeps['isFigmaBuild']>(fonts, 'isFigmaBuild');
  if (figmaBuild) deps.isFigmaBuild = figmaBuild;
  if (!match || !baselines) missing.push('fonts');
  const rasterizePaint = fn<FigmaDeps['rasterizePaint']>(raster, 'rasterizePaint');
  if (rasterizePaint) deps.rasterizePaint = rasterizePaint;
  else missing.push('raster');
  cached = deps;
  return deps;
}

/** For tests: forget the cached modules. */
export function resetDeps(): void {
  cached = null;
}
