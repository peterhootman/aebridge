// Phase 1 build checks and plan application (ARCHITECTURE.md sections 3.2, 6.6, 6.7, 10.8, 10.13 and 10.14): the
// isolation planner's decisions at build time, the calibration a document needs on its target (conservative mode),
// fonts that did not resolve on the builder's machine, comps nothing reaches, and the pixel size of footage files.
import type { AeirProject, Comp, Layer, PlanDecision, PlanOptions, ReportItem } from '../ir/types.ts';
import { trackInfoOf } from '../ae/track-info.ts';
import { get as calibrationGet } from '../calibration.ts';
import { compileAe } from '../shared/compile.ts';
import { BuildError } from './errors.ts';
import { styleCommandMeasured, targetMeasured } from './expected.ts';
import { styleName } from './leaves.ts';
import { unreachableComps } from './build-doc.ts';

const STAGE = 'build';

function item(level: ReportItem['level'], code: string, message: string, at?: string, extra: Partial<ReportItem> = {}): ReportItem {
  const r: ReportItem = { level, code, stage: STAGE, message, ...extra };
  if (at !== undefined) r.at = at;
  return r;
}

export interface Planner {
  planIsolation: (doc: AeirProject, opts: PlanOptions) => PlanDecision[];
  applyPlan: (doc: AeirProject, decisions: PlanDecision[]) => AeirProject;
}

/** Every PlanDecision kind of section 3.2: the build applies these through the planner and refuses any other. */
export const PLAN_KINDS: readonly PlanDecision['kind'][] = [
  'precomp', 'clipPrecomp', 'guide', 'matte', 'mattePrecomp', 'stroke', 'crop', 'flatten', 'combine', 'rasterize',
  'helperBundle', 'ctOff', 'framePaints', 'groupOpacity', 'skip', 'frameFootage', 'rootCorners',
];

// The asset a two-phase decision needs before applyPlan can place it (3.2: the caller rasterizes and fills it in).
function missingAsset(d: PlanDecision, doc: AeirProject): string | null {
  const has = (id: unknown): boolean => typeof id === 'string' && doc.assets.some((a) => a.id === id);
  if (d.kind === 'rasterize' && !has(d.params.assetId)) return 'rasterize needs params.assetId (rasterizePaint runs at import, two-phase protocol of 3.2)';
  if (d.kind === 'frameFootage' && !has(d.params.asset)) return 'frameFootage needs params.asset (the frame raster is made at import, 10.22)';
  return null;
}

/** A compiled document after the stage-build plan, compiled again where the plan did anything: what a build holds, and so what an ancestor is (P3-3). */
export function planOver(work: AeirProject, planner: Planner, opts: { force: boolean; components?: PlanOptions['components'] }): { doc: AeirProject; report: ReportItem[] } {
  const planned = planAtBuild(work, planner, opts);
  return { doc: planned.applied.length ? compileAe(planned.doc, { kindOf: trackInfoOf }) : work, report: planned.report };
}

/**
 * planIsolation at stage 'build' and the application of what it returns: every known kind goes through the planner's
 * applyPlan (whose report lines are passed on); an unknown kind, or a rasterize or frameFootage decision whose asset
 * was never made, is BUILD_PLAN_DRIFT and nothing is written. Deviation from 3.2 by the Phase 1 task: 3.2 applies only
 * ctOff at build time; this applies every known kind (docs/dev-notes/phase1-requests-build.md).
 */
export function planAtBuild(work: AeirProject, planner: Planner, opts: { force: boolean; components?: PlanOptions['components'] }): { doc: AeirProject; report: ReportItem[]; applied: PlanDecision[] } {
  const planOpts: PlanOptions = { components: opts.components ?? 'shared', flattenPlainGroups: false, layerBudget: { warn: 150, combine: 400, refuse: 1000 }, force: opts.force, stage: 'build' };
  let decisions: PlanDecision[];
  try {
    decisions = planner.planIsolation(work, planOpts);
  } catch (e) {
    throw new BuildError('PLAN_APPLY_FAILED', `planIsolation (stage build) threw: ${(e as Error).message}`, [item('error', 'PLAN_APPLY_FAILED', `planIsolation threw: ${(e as Error).message}`)]);
  }
  const unknown = decisions.filter((d) => !(PLAN_KINDS as readonly string[]).includes(d.kind));
  const unplaced = decisions.map((d) => ({ d, why: missingAsset(d, work) })).filter((x) => x.why !== null);
  if (unknown.length || unplaced.length) {
    const kinds = [...new Set(unknown.map((d) => String(d.kind)))].sort();
    const parts: string[] = [];
    if (unknown.length) parts.push(`${unknown.length} decision(s) of unknown kind ${kinds.join(', ')}`);
    if (unplaced.length) parts.push(`${unplaced.length} two-phase decision(s) without their asset`);
    throw new BuildError(
      'BUILD_PLAN_DRIFT',
      `planIsolation (stage build) returned ${parts.join(' and ')}; re-run the import (or the motion pass) so the plan is materialized in the IR`,
      [
        ...unknown.map((d) => item('error', 'BUILD_PLAN_DRIFT', `plan decision ${d.id} of unknown kind ${String(d.kind)} on ${d.target}`, d.target, { data: { id: d.id, kind: d.kind, reason: d.reason } })),
        ...unplaced.map(({ d, why }) => item('error', 'BUILD_PLAN_DRIFT', `plan decision ${d.id} (${d.kind}) on ${d.target}: ${why}`, d.target, { data: { id: d.id, kind: d.kind, reason: d.reason } })),
      ],
    );
  }
  if (!decisions.length) return { doc: work, report: [], applied: [] };
  const before = work.report.length;
  let out: AeirProject;
  try {
    out = planner.applyPlan(work, decisions);
  } catch (e) {
    throw new BuildError('PLAN_APPLY_FAILED', `applyPlan threw on the stage-build decisions: ${(e as Error).message}`, [
      item('error', 'PLAN_APPLY_FAILED', `applyPlan threw: ${(e as Error).message}`, undefined, { data: decisions.map((d) => ({ id: d.id, kind: d.kind, target: d.target })) }),
    ]);
  }
  const report: ReportItem[] = (out.report ?? []).slice(before).map((r) => ({ ...r }));
  const counts = new Map<string, number>();
  for (const d of decisions) counts.set(d.kind, (counts.get(d.kind) ?? 0) + 1);
  const summary = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, n]) => `${n} ${k}`).join(', ');
  report.push(item('info', 'PLAN_APPLIED', `planIsolation (stage build) returned ${decisions.length} decision(s), all applied: ${summary}`, undefined, { data: decisions.map((d) => ({ id: d.id, kind: d.kind, target: d.target, reason: d.reason })) }));
  return { doc: out, report, applied: decisions };
}

function eachLayer(doc: AeirProject, f: (layer: Layer, at: string, comp: Comp) => void): void {
  doc.comps.forEach((comp, ci) => comp.layers.forEach((layer, li) => f(layer, `/comps/${ci}/layers/${li}`, comp)));
}

function measured(key: string, aeTarget: string, os: string): boolean {
  try {
    return calibrationGet(key, aeTarget, os).measured;
  } catch {
    return false;
  }
}

export interface CalibrationCheck {
  report: ReportItem[];
  skips: ReportItem[]; // conservative-mode skips: --strict-probes refuses on any
}

/**
 * The calibration the document needs on its target (6.7): features the runtime skips there with a needs-human marker
 * (layer styles without a measured command id; the 24.6 box alignment members on a target without a measured entry),
 * and values emitted with a default calibration (style shadow opacity, the importer's assumed multipliers) as
 * CALIBRATION_DEFAULT lines. The runtime decides again by the live version; these are the predictions for the target.
 */
export function calibrationCheck(doc: AeirProject, aeTarget: string, os: string, assumeDefaults: boolean): CalibrationCheck {
  const report: ReportItem[] = [];
  const skips: ReportItem[] = [];
  const styleOk = styleCommandMeasured(aeTarget, os);
  const target = `${aeTarget}-${os}`;
  const isMeasuredTarget = targetMeasured(aeTarget, os);
  const version = parseFloat(aeTarget);
  let shadowStyles = 0;
  let boxTexts = 0;
  let sized = 0;
  eachLayer(doc, (layer, at) => {
    sized += layer.effects.filter((e) => e.kind === 'gaussianBlur' || e.kind === 'dropShadow' || (e.kind === 'raw' && /Gaussian Blur/.test(e.matchName))).length + layer.styles.length;
    layer.styles.forEach((style, i) => {
      const name = styleName(style);
      if (!styleOk(name)) {
        const r = item(
          'needs-human',
          'LAYER_STYLE_SKIPPED',
          `layer style ${name} on "${layer.name}": no measured command id for ${target}, so the runtime skips it${assumeDefaults ? ' (--assume-defaults leaves out the needs-human marker)' : ' and adds a needs-human marker'}`,
          `${at}/styles/${i}`,
          { calibration: 'default' },
        );
        report.push(r);
        skips.push(r);
      } else if (style.kind === 'dropShadow' || style.kind === 'innerShadow') shadowStyles++;
    });
    if (layer.kind === 'text' && ('k' in layer.doc ? layer.doc.k.box : layer.doc.keys[0]?.v.box)) boxTexts++;
  });
  if (shadowStyles && !measured('styles.shadowOpacityScale', aeTarget, os)) {
    report.push(item('warn', 'CALIBRATION_DEFAULT', `${shadowStyles} layer-style shadow(s) write opacity with the default styles.shadowOpacityScale (percent, unmeasured until P10)`, undefined, { calibration: 'default', data: { key: 'styles.shadowOpacityScale' } }));
  }
  if (boxTexts && version >= 24.6 && !isMeasuredTarget) {
    const r = item(
      assumeDefaults ? 'info' : 'needs-human',
      'TEXT_BASELINE_READBACK',
      assumeDefaults
        ? `${boxTexts} box text layer(s): --assume-defaults writes the 24.6 box alignment members on ${target}, which has no measured entry`
        : `${boxTexts} box text layer(s): ${target} has no measured entry, so the runtime leaves the 24.6 box alignment members unset and places every box by the baselineLocs readback`,
      undefined,
      { calibration: 'default' },
    );
    report.push(r);
    if (!assumeDefaults) skips.push(r);
  }
  // blur, shadow and layer-style sizes are converted at import with the 26.5-mac P10 measurement for every target (the
  // AEUX defaults they replaced were up to 2.6x off); a target without its own P10 measurement keeps them, unverified
  if (sized && !measured('effects.blurMultiplier', aeTarget, os)) {
    report.push(item('warn', 'CALIBRATION_DEFAULT', `${sized} blur, shadow or layer-style size(s) were converted at import with the 26.5-mac measurement (probe P10); ${target} has no P10 measurement, so they are unverified there`, undefined, { calibration: 'default', data: { keys: ['effects.blurMultiplier', 'effects.bgBlurMultiplier', 'effects.shadowSoftnessMultiplier', 'styles.dropShadowSizeMultiplier', 'styles.innerShadowSizeMultiplier'], measuredOn: '26.5-mac', count: sized } }));
  }
  const assumed = [...new Set(doc.calibration?.assumed ?? [])].sort();
  if (assumed.length) {
    report.push(item('warn', 'CALIBRATION_DEFAULT', `the importer used ${assumed.length} calibration value(s) without probe results: ${assumed.join(', ')}`, undefined, { calibration: 'default', data: { assumed } }));
  }
  return { report, skips };
}

/** FONT_SUBSTITUTED predictions: text fonts that did not resolve to a face on the builder's machine. */
export function fontReport(doc: AeirProject): ReportItem[] {
  const used = new Map<string, string>(); // font id -> first pointer using it
  eachLayer(doc, (layer, at) => {
    if (layer.kind !== 'text') return;
    const docs = 'k' in layer.doc ? [layer.doc.k] : layer.doc.keys.map((k) => k.v);
    for (const d of docs) {
      if (!used.has(d.font)) used.set(d.font, `${at}/doc`);
      for (const r of d.runs) if (r.font !== undefined && !used.has(r.font)) used.set(r.font, `${at}/doc`);
    }
  });
  const out: ReportItem[] = [];
  for (const [id, at] of used) {
    const f = doc.fonts.find((x) => x.id === id);
    if (!f) continue;
    const label = `${f.family} ${f.style}${f.postScriptName ? ` (${f.postScriptName})` : ''}`;
    if (!f.resolved) {
      out.push(item('info', 'FONT_SUBSTITUTED', `font ${label} was never resolved (run aeb fonts doctor <ir>); the runtime reports whether After Effects has it`, at, { data: { font: id } }));
    } else if (f.resolved.stage === 'unresolved') {
      out.push(item('warn', 'FONT_SUBSTITUTED', `font ${label} is not installed on this machine; After Effects substitutes it unless the face is installed there (the runtime keeps the PostScript name and reports the live status)`, at, { data: { font: id, candidates: f.resolved.candidates } }));
    }
  }
  return out;
}

/** COMP_UNREACHABLE: comps the main comp does not reach through precomp layers. */
export function compReport(doc: AeirProject): ReportItem[] {
  return unreachableComps(doc.comps).map((c) =>
    item('info', 'COMP_UNREACHABLE', `comp "${c.name}" is not reached from the main comp through any precomp layer: it is built and filed, and the exporter finds it by the build's marker`, `/comps/${doc.comps.indexOf(c)}`),
  );
}

/** The pixel size of a PNG, JPEG, GIF or WebP file from its header; null for anything else. */
export function imageSize(bytes: Buffer): { w: number; h: number } | null {
  if (bytes.length >= 24 && bytes.readUInt32BE(0) === 0x89504e47 && bytes.toString('latin1', 12, 16) === 'IHDR') {
    return { w: bytes.readUInt32BE(16), h: bytes.readUInt32BE(20) };
  }
  if (bytes.length >= 10 && (bytes.toString('latin1', 0, 6) === 'GIF87a' || bytes.toString('latin1', 0, 6) === 'GIF89a')) {
    return { w: bytes.readUInt16LE(6), h: bytes.readUInt16LE(8) };
  }
  if (bytes.length >= 30 && bytes.toString('latin1', 0, 4) === 'RIFF' && bytes.toString('latin1', 8, 12) === 'WEBP') {
    const kind = bytes.toString('latin1', 12, 16);
    if (kind === 'VP8X') return { w: 1 + bytes.readUIntLE(24, 3), h: 1 + bytes.readUIntLE(27, 3) };
    if (kind === 'VP8 ' && bytes.length >= 30) return { w: bytes.readUInt16LE(26) & 0x3fff, h: bytes.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L' && bytes.length >= 25) {
      const b = bytes.readUInt32LE(21);
      return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
    }
    return null;
  }
  if (bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8) {
    // walk the JPEG segments to the first start-of-frame marker (SOF0..SOF15 except DHT, JPG and DAC)
    let i = 2;
    while (i + 9 < bytes.length) {
      if (bytes[i] !== 0xff) return null;
      const marker = bytes[i + 1] as number;
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        i += 2;
        continue;
      }
      const len = bytes.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { w: bytes.readUInt16BE(i + 7), h: bytes.readUInt16BE(i + 5) };
      }
      i += 2 + len;
    }
  }
  return null;
}
