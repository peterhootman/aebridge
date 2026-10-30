// `aeb fonts doctor` (followup-4, ARCHITECTURE section 4 fonts row): one line per font of a document with the
// match stage, the file, the PostScript name After Effects is asked for and the TN5902 candidates, and a warning
// for every font that will be substituted. The results are advisory: the runtime's font cascade runs anyway
// (app.fonts.getFontsByPostScriptName over the candidates, fontObject.isSubstitute read in the same run,
// measured p03). Given a run.json, the doctor reconciles its prediction with what After Effects reported.
import { existsSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, FontRef, ReportItem, RunJson } from '../ir/types.ts';
import { fontVersion } from './ink.ts';
import { buildFix, buildMismatch, knownBuild } from './known-builds.ts';
import { fallbackFace, matchDetail } from './match.ts';
import type { MatchDetail } from './match.ts';
import { metrics, refMetrics } from './metrics.ts';
import type { ResolvedFont } from './metrics.ts';
import type { FontIndexEx } from './scan.ts';
import { defaultIndex } from './scan.ts';

export interface DoctorOptions {
  index?: FontIndexEx; // the machine index (default: this machine's, cached)
  rematch?: boolean; // re-run the matcher for fonts the IR already resolved (default false: trust the IR unless its file is gone)
}

function item(level: ReportItem['level'], code: string, message: string, extra: Partial<ReportItem> = {}): ReportItem {
  return { level, code, stage: 'fonts', message, ...extra };
}

/** Text layers per font id (document font and run fonts), keyed by FontRef id. */
function usage(doc: Pick<AeirProject, 'comps'>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  const add = (font: string | undefined, layer: string): void => {
    if (!font) return;
    const list = out.get(font) ?? [];
    if (!list.includes(layer)) list.push(layer);
    out.set(font, list);
  };
  for (const comp of doc.comps ?? []) {
    for (const layer of comp.layers ?? []) {
      if (layer.kind !== 'text') continue;
      const docs = 'k' in layer.doc ? [layer.doc.k] : layer.doc.keys.map((k) => k.v);
      for (const td of docs) {
        add(td.font, layer.id);
        for (const run of td.runs ?? []) add(run.font, layer.id);
      }
    }
  }
  return out;
}

function label(f: FontRef): string {
  return `${f.family} ${f.style}`.trim();
}

function sameMetrics(a: ResolvedFont['metrics'], b: ResolvedFont['metrics']): boolean {
  return a.upm === b.upm && a.asc === b.asc && a.desc === b.desc && a.lineGap === b.lineGap;
}

/**
 * Section 4 contract `doctor(doc, run?)`: ReportItems at stage `fonts`. Codes: FONT_RESOLVED (info, one per font),
 * FONT_SUBSTITUTED (warn: unresolved here, or substitute/missing in run.json), FONT_MATCH_APPROXIMATE (warn: the
 * nearest face differs in weight, italic or width), FONT_BUILD_MISMATCH (warn: a family whose Figma build is known,
 * installed in another build; one per family and version, before any text differs), FONT_VARIABLE_INSTANCE (info),
 * FONT_FILE_MISSING (warn: the IR names a file this machine lacks), FONT_METRICS_CHANGED (warn: the file's metrics differ from the IR's),
 * FONT_FOUND_IN_AE (info: After Effects found a font this machine's index did not), FONT_STATUS_UNKNOWN (info: the
 * run was below AE 24.0, no font status).
 */
export function doctor(doc: Pick<AeirProject, 'fonts' | 'comps'>, run?: RunJson, opts: DoctorOptions = {}): ReportItem[] {
  const out: ReportItem[] = [];
  const used = usage(doc);
  const fonts = doc.fonts ?? [];
  const finalStage = new Map<string, ResolvedFont>();
  const builds = new Map<string, string[]>();
  let index: FontIndexEx | null = opts.index ?? null;
  const getIndex = (): FontIndexEx => {
    if (!index) index = defaultIndex();
    return index;
  };

  fonts.forEach((f, i) => {
    const at = `/fonts/${i}`;
    const layers = used.get(f.id) ?? [];
    let resolved = f.resolved;
    let detail: MatchDetail | null = null;
    let note = '';
    if (resolved && !existsSync(resolved.file)) {
      out.push(
        item('warn', 'FONT_FILE_MISSING', `${label(f)}: the IR resolved it to ${resolved.file}, which is not on this machine; matched again here`, {
          at,
          fallback: 'Re-run the import on this machine, or install the font',
          data: { id: f.id, file: resolved.file, psName: resolved.psName },
        }),
      );
      resolved = undefined;
    }
    if (!resolved || opts.rematch) {
      detail = matchDetail(f, getIndex());
      if (!resolved) note = f.resolved ? ' (matched again)' : ' (not resolved in the IR; matched now)';
      resolved = detail.resolved;
    } else if (resolved.stage !== 'unresolved') {
      try {
        const now = refMetrics(metrics(resolved.file, resolved.faceIndex));
        if (!sameMetrics(now, resolved.metrics)) {
          out.push(
            item('warn', 'FONT_METRICS_CHANGED', `${label(f)}: ${path.basename(resolved.file)} has different vertical metrics than when the IR was made; baselines were predicted with the old ones`, {
              at,
              fallback: 'Re-run the import so the baselines are predicted from the installed file',
              data: { id: f.id, ir: resolved.metrics, file: now },
            }),
          );
        }
      } catch {
        // unreadable file: FONT_FILE_MISSING covers the missing case; a parse failure shows up at render time
      }
    }
    finalStage.set(f.id, resolved);
    const base = { id: f.id, family: f.family, style: f.style, stage: resolved.stage, file: resolved.file, faceIndex: resolved.faceIndex, psName: resolved.psName, candidates: resolved.candidates, layers, advisory: true };

    if (resolved.stage === 'unresolved') {
      const fb = detail?.fallback ?? safeFallbackFace(f);
      const known = knownBuild(f.family);
      out.push(
        item('warn', 'FONT_SUBSTITUTED', `${label(f)} is not installed on this machine${note}; After Effects will substitute it unless it has one of ${resolved.candidates.join(', ')}; the preview draws ${fb ? `${fb.psName} (${path.basename(fb.file)})` : 'the vendored fallback'}`, {
          at,
          fallback: known ? `${buildFix(known)}${fb ? ` (or the vendored copy: ${fb.file})` : ''} on the machine that runs After Effects, or accept the substitute` : fb ? `Install ${label(f)} (for ${f.family === 'Roboto' ? `the vendored copy: ${fb.file}` : 'example from Adobe Fonts'}) on the machine that runs After Effects, or accept the substitute` : 'Install the font on the machine that runs After Effects',
          evidence: 'verified',
          data: { ...base, fallbackFile: fb?.file, fallbackPsName: fb?.psName, source: 'index' },
        }),
      );
      return;
    }
    out.push(item('info', 'FONT_RESOLVED', `${label(f)} -> ${resolved.psName} (${path.basename(resolved.file)}${resolved.faceIndex ? ` face ${resolved.faceIndex}` : ''}), stage ${resolved.stage}${note}`, { at, data: base }));
    if (detail?.approximate) {
      const a = detail.approximate;
      out.push(
        item('warn', 'FONT_MATCH_APPROXIMATE', `${label(f)}: no exact face installed; using ${resolved.psName} (weight ${a.weight}${a.italic !== f.italic ? `, ${a.italic ? 'italic' : 'upright'}` : ''}${a.remainder ? `, ${a.remainder}` : ''}) instead`, {
          at,
          fallback: `Install ${label(f)} for an exact match`,
          data: { ...base, approximate: a, requestedWeight: f.weight, requestedItalic: f.italic },
        }),
      );
    }
    if (resolved.stage === 'variable') {
      out.push(
        item('info', 'FONT_VARIABLE_INSTANCE', `${label(f)} resolves to an instance of the variable font ${path.basename(resolved.file)}; After Effects mints it from ${resolved.candidates.join(', ')}`, {
          at,
          data: { ...base, instance: detail?.instance },
        }),
      );
    }
    const version = fontVersion(resolved);
    const mismatch = buildMismatch(f.family, version);
    if (mismatch) {
      // one line per family and installed version, however many of its styles the document uses
      const key = `${mismatch.family}\u0000${version}`;
      const seen = builds.get(key);
      if (seen) seen.push(f.id);
      else {
        const ids = [f.id];
        builds.set(key, ids);
        out.push(
          item('warn', 'FONT_BUILD_MISMATCH', `${f.family} resolves to ${path.basename(resolved.file)}, version ${mismatch.installed}, which is not the build Figma uses, so After Effects will lay text out differently from Figma. ${mismatch.fix}`, {
            at,
            fallback: `${mismatch.fix}, remove the ${mismatch.installed} faces, restart After Effects and import again`,
            data: { family: mismatch.family, build: mismatch.build, release: mismatch.release, releaseUrl: mismatch.releaseUrl, measurement: mismatch.measurement, installed: mismatch.installed, version, file: resolved.file, fonts: ids },
          }),
        );
      }
    }
  });

  if (run) reconcile(out, fonts, finalStage, run);
  return out;
}

function safeFallbackFace(f: FontRef): { file: string; psName: string; family: string } | null {
  try {
    return fallbackFace(f);
  } catch {
    return null;
  }
}

function fontFor(fonts: FontRef[], resolved: Map<string, ResolvedFont>, name: string): FontRef | undefined {
  return fonts.find((f) => {
    const r = resolved.get(f.id);
    return f.postScriptName === name || r?.psName === name || Boolean(r?.candidates.includes(name));
  });
}

/** Compares the prediction with what the runtime saw (run.json, written in the same AE session as the build). */
function reconcile(out: ReportItem[], fonts: FontRef[], resolved: Map<string, ResolvedFont>, run: RunJson): void {
  const reported = new Set<string>();
  let unknown = 0;
  for (const [token, layer] of Object.entries(run.layers ?? {})) {
    const font = layer.font;
    if (!font) continue;
    const layerId = token.startsWith('aeb:') ? token.slice(4) : token;
    const ref = fontFor(fonts, resolved, font.chosen ?? font.name) ?? fontFor(fonts, resolved, font.name);
    const r = ref ? resolved.get(ref.id) : undefined;
    if (font.status === 'substitute' || font.status === 'missing' || font.isSubstitute) {
      reported.add(font.name);
      out.push(
        item('warn', 'FONT_SUBSTITUTED', `After Effects ${font.status === 'missing' ? 'did not find' : 'substituted'} ${font.name} on layer ${layerId}${r && r.stage !== 'unresolved' ? ' although this machine has the file (the build ran on another machine, or AE has not loaded it)' : ''}`, {
          at: layerId,
          fallback: 'Install the font on the machine that runs After Effects, then rebuild',
          evidence: 'measured',
          data: { token, name: font.name, status: font.status, isSubstitute: font.isSubstitute, candidates: font.candidates, chosen: font.chosen, fontId: ref?.id, predictedStage: r?.stage, source: 'run' },
        }),
      );
    } else if (font.status === 'found' && r && r.stage === 'unresolved') {
      out.push(
        item('info', 'FONT_FOUND_IN_AE', `After Effects found ${font.chosen ?? font.name} on layer ${layerId}, which this machine's index did not; the preview drew the fallback, so AE and the preview differ`, {
          at: layerId,
          data: { token, name: font.name, chosen: font.chosen, fontId: ref?.id },
        }),
      );
    } else if (font.status === 'unknown') unknown++;
  }
  if (unknown) {
    out.push(item('info', 'FONT_STATUS_UNKNOWN', `${unknown} text layer(s) ran on an After Effects below 24.0, which reports no font status; check the fonts by eye`, { data: { layers: unknown, version: run.app?.version } }));
  }
  for (const name of run.fontsProject?.missingOrSubstituted ?? []) {
    if (reported.has(name)) continue;
    reported.add(name);
    const ref = fontFor(fonts, resolved, name);
    out.push(
      item('warn', 'FONT_SUBSTITUTED', `After Effects lists ${name} as missing or substituted in the project`, {
        evidence: 'measured',
        data: { name, fontId: ref?.id, source: 'project' },
      }),
    );
  }
}
