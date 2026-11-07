// REPORT.md and README-RUN.txt of a bundle (ARCHITECTURE.md sections 6.1, 6.3, 6.8 and 15). Plain ASCII prose; no
// em dashes (house rule).
import type { BuildDoc, Comp, PlanDecision, ReportItem } from '../ir/types.ts';
import { mdCell, oneLine } from '../shared/lines.ts';
import type { ManifestLiteral } from './manifest.ts';

export interface Prediction {
  shapeLayers: number;
  textLayers: number;
  otherLayers: number;
  presets: number;
  payloadBytes: number;
  ms: number;
  rates: { msPerShapeLayer: number; msPerTextLayer: number; msPerPreset: number; msPerPayloadMB: number };
}

/** The predicted build time of section 6.3 from the calibration rates. */
export function predict(build: BuildDoc, payloadBytes: number, rates: Prediction['rates']): Prediction {
  let shape = 0;
  let text = 0;
  let other = 0;
  for (const c of build.comps) {
    for (const l of c.layers) {
      if (l.kind === 'shape') shape++;
      else if (l.kind === 'text') text++;
      else other++;
    }
  }
  const presetUses = countPresetUses(build);
  const ms = (shape + other) * rates.msPerShapeLayer + text * rates.msPerTextLayer + presetUses * rates.msPerPreset + (payloadBytes / (1024 * 1024)) * rates.msPerPayloadMB;
  return { shapeLayers: shape, textLayers: text, otherLayers: other, presets: presetUses, payloadBytes, ms: Math.round(ms), rates };
}

function countPresetUses(build: BuildDoc): number {
  let n = 0;
  const stack: unknown[] = build.comps.slice();
  while (stack.length) {
    const x = stack.pop();
    if (!x || typeof x !== 'object') continue;
    if (Array.isArray(x)) {
      for (const y of x) stack.push(y);
      continue;
    }
    const o = x as Record<string, unknown>;
    if ((o['kind'] === 'gradientFill' || o['kind'] === 'gradientStroke') && typeof o['preset'] === 'string') n++;
    for (const k of Object.keys(o)) if (k !== 'ae' && k !== 'params') stack.push(o[k]);
  }
  return n;
}

const cell = mdCell;

export interface ReportInput {
  build: BuildDoc;
  manifest: ManifestLiteral;
  calibrationEntry: string; // the entry the target resolves to ('26.5-mac' or 'default')
  calibrationMeasured: boolean;
  prediction: Prediction;
  report: ReportItem[];
  fingerprintCount: number;
  snapshotDir: string;
  skippedProps: number;
  plan?: PlanDecision[]; // the decisions materialized in the document (doc.plan), for the precomp reasons of 10.8
}

/**
 * One row per comp in build order (section 10.8: "the report lists every precomp with its CT setting and reason"): the
 * comp, its size and layer count, and every precomp layer that uses it with its collapse-transformation switch and the
 * plan decisions recorded for that layer or comp.
 */
export function compRows(build: BuildDoc, plan: readonly PlanDecision[] = []): string[] {
  const main = build.comps[0];
  const reasons = (ids: string[]): string => {
    const hit = plan.filter((d) => ids.includes(d.target)).map((d) => `${d.kind} (${d.reason})`);
    return [...new Set(hit)].join(', ');
  };
  const users = new Map<string, { comp: Comp; name: string; id: string; ct: boolean }[]>();
  for (const c of build.comps) {
    for (const l of c.layers) {
      if (l.kind !== 'precomp') continue;
      const list = users.get(l.comp) ?? [];
      list.push({ comp: c, name: l.name, id: l.id, ct: l.ae.collapse === true });
      users.set(l.comp, list);
    }
  }
  const out = ['| Comp | Size | Layers | Used by | CT | Reason |', '|---|---|---|---|---|---|'];
  for (const c of build.comps) {
    const used = users.get(c.id) ?? [];
    const size = `${c.width}x${c.height} @ ${c.fps} fps, ${c.durationFrames} frames`;
    if (c === main) {
      out.push(`| ${cell(c.name)} | ${size} | ${c.layers.length} | main comp | | |`);
      continue;
    }
    if (!used.length) {
      out.push(`| ${cell(c.name)} | ${size} | ${c.layers.length} | nothing (not exported back) | | ${cell(reasons([c.id]))} |`);
      continue;
    }
    for (const u of used) {
      out.push(`| ${cell(c.name)} | ${size} | ${c.layers.length} | ${cell(u.name)} in ${cell(u.comp.name)} | ${u.ct ? 'on' : 'off'} | ${cell(reasons([u.id, c.id]))} |`);
    }
  }
  return out;
}

export function reportMd(r: ReportInput): string {
  const m = r.manifest;
  const p = r.prediction;
  const out: string[] = [];
  out.push(`# Build ${m.name} (${m.buildId})`, '');
  out.push(`- Mode: ${m.mode}; AE target ${oneLine(m.aeTarget)}; calibration entry \`${r.calibrationEntry}\` (${r.calibrationMeasured ? 'measured' : 'default values, conservative mode'})`);
  out.push(`- Comps: ${r.build.comps.length}; layers: ${p.shapeLayers} shape, ${p.textLayers} text, ${p.otherLayers} other`);
  out.push(`- Payload: ${p.payloadBytes} bytes in ${m.chunks.length} chunk(s); presets: ${m.presets.length} file(s) used ${p.presets} time(s); assets: ${m.assets.length}`);
  out.push(
    `- Predicted build time: about ${(p.ms / 1000).toFixed(1)} s (${p.rates.msPerShapeLayer} ms per shape or other layer, ${p.rates.msPerTextLayer} ms per text layer, ${p.rates.msPerPreset} ms per preset, ${p.rates.msPerPayloadMB} ms per MB of payload; the conservative figures with the comp open in the viewer)`,
  );
  out.push(`- Snapshot: \`${r.snapshotDir}\` (${r.fingerprintCount} property fingerprints${r.skippedProps ? `; ${r.skippedProps} typed field(s) without an AE property were not emitted` : ''})`);
  out.push('', '## Comps', '', ...compRows(r.build, r.plan ?? []));
  out.push('', '## Chunks', '', '| File | Bytes | sha8 |', '|---|---|---|');
  for (const c of m.chunks) out.push(`| ${c.file} | ${c.bytes} | ${c.sha8} |`);
  if (m.presets.length) {
    out.push('', '## Gradient presets', '', '| File | Kind |', '|---|---|');
    for (const pr of m.presets) out.push(`| ${pr.file} | ${pr.kind} |`);
  }
  if (m.assets.length) {
    out.push('', '## Assets', '', '| File | Bytes | Size | Alpha | Export scale |', '|---|---|---|---|---|');
    for (const a of m.assets) {
      const scales = [...new Set(r.build.assets.filter((x) => x.path === a.file).map((x) => x.exportScale ?? 1))].join(', ');
      out.push(`| ${a.file} | ${a.bytes} | ${a.w}x${a.h} | ${a.alpha} | ${scales || '1'} |`);
    }
  }
  const human = r.report.filter((it) => it.level === 'needs-human');
  if (human.length) {
    out.push('', `## Needs a human (predicted for AE ${oneLine(m.aeTarget)})`, '');
    for (const it of human) out.push(`- ${it.code}: ${oneLine(it.message)}`);
  }
  out.push('', '## Report', '');
  if (!r.report.length) out.push('Nothing to report.');
  else {
    out.push('| Level | Code | At | Message |', '|---|---|---|---|');
    for (const it of r.report) out.push(`| ${it.level} | ${it.code} | ${cell(it.at ?? '')} | ${cell(it.message)} |`);
  }
  out.push('');
  return out.join('\n');
}

function seconds(frame: number, fps: number): string {
  return (frame / fps).toFixed(3);
}

export function readmeRun(opts: { name: string; buildId: string; aeTarget: string; frames: number[]; fps: number; compName: string; evidenceAep: boolean; keyed?: boolean }): string {
  const lines = [
    `aebridge build ${opts.buildId} (${opts.name})`,
    '',
    'HOW TO RUN',
    `1. Open After Effects ${oneLine(opts.aeTarget)} or newer. No preference changes are needed.`,
    `2. Choose File > Scripts > Run Script File... and pick ${opts.name}.jsx in this folder.`,
    '3. Keep every file in this folder together: the script reads lib/, presets/, assets/ and the data files beside it.',
    '4. Wait for the report palette. Run one script at a time; starting a second script while one runs blocks After Effects.',
    `5. The working project is saved as ${opts.name}.aep in this folder.`,
    '',
    'EVIDENCE',
    `The script saves these frames of the comp "${oneLine(opts.compName)}" into EVIDENCE/ by itself:`,
    ...opts.frames.map((f) => `  frame ${f} at ${seconds(f, opts.fps)} s -> EVIDENCE/frame-${f}.png`),
    'If a listed file is missing afterwards, open the comp, move the time indicator to the listed time, choose',
    'Composition > Save Frame As > File..., and save a PNG under the listed name. A render-queue item limited to these',
    'frames is added for you when the automatic save failed.',
    opts.evidenceAep
      ? 'The run also saves EVIDENCE/run-<nn>.aep. These evidence copies can contain the whole project; build with --no-evidence-aep where that matters.'
      : 'This build was made with --no-evidence-aep: no evidence project is saved. With the preference "Allow Scripts to Write Files and Access Network" off (the usual case) that means no machine-readable run.json either: copy the report palette text if you need it. Only the frames are saved.',
    '',
    ...(opts.keyed === true
      ? [
          'THE EASE GATE',
          'This build holds keys. After the script has run, run aeb-export.jsx from this folder, then, where aebridge is installed,',
          'aeb motion verify <this folder>: its exit status says whether every ease came back as it was built.',
          '',
        ]
      : []),
    'ROUND TRIP',
    'After editing in After Effects, run aeb-export.jsx from the NEWEST handoff folder of this project (it names the build',
    'it belongs to), then, where aebridge is installed, aeb ae ingest EVIDENCE/export-<nn>.aep.',
    '',
  ];
  return lines.join('\n');
}
