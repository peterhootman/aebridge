// The fidelity scan (ARCHITECTURE.md section 8): which features of a projected Lottie the chosen backend cannot show, or
// shows differently. docs/fidelity.json is the runtime source (this module and render.pickBackend read it); docs/fidelity.md
// is generated from it by renderFidelityMarkdown (`node --experimental-strip-types src/lottie/fidelity-md.ts --write`).
// Each feature row names a `detect` key; scanFeatures() finds the occurrences of every key in a Lottie animation, one per
// (key, layer), and fidelity() turns each occurrence whose backend cell is not 'yes' into a BACKEND_CANNOT_SHOW item.
import table from '../../docs/fidelity.json' with { type: 'json' };
import type { ReportItem } from '../ir/types.ts';
import { item } from './report.ts';
import type { Backend, LottieAnimation } from './types.ts';

export type SupportLevel = 'yes' | 'partial' | 'no' | 'unmeasured';
export type CellEvidence = 'measured' | 'verified' | 'likely' | 'unverified';

export interface FidelityCell {
  level: SupportLevel;
  evidence: CellEvidence;
  note?: string;
}

export interface FidelityFeature {
  id: string;
  title: string;
  detect: string;
  support: Record<Backend, FidelityCell>;
  ir?: string; // how the IR reaches this Lottie feature (or that only foreign Lottie does)
  fixture?: string;
}

export interface AcceptanceRow {
  row: string;
  ours: string;
  phase: number;
  fixture: string;
  status: 'pending' | 'proven';
}

export interface FidelityTable {
  $comment: string;
  version: number;
  updated: string;
  backends: Record<Backend, { engine: string; role: string }>;
  levels: Record<SupportLevel, string>;
  features: FidelityFeature[];
  acceptance: AcceptanceRow[];
}

export const BACKENDS: Backend[] = ['canvaskit', 'skottie-native', 'browser'];

/** docs/fidelity.json, typed. */
export function loadFidelityTable(): FidelityTable {
  return table as unknown as FidelityTable;
}

export interface Occurrence {
  detect: string;
  at: string;        // JSON pointer into the Lottie
  layer?: string;    // layer nm
  irLayer?: string;  // the IR layer id the projection wrote into `ln`
  detail?: string;
}

type Rec = Record<string, unknown>;
const isRecord = (x: unknown): x is Rec => typeof x === 'object' && x !== null && !Array.isArray(x);

function hasExpression(node: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  if (Array.isArray(node)) return node.some((x) => hasExpression(x, depth + 1));
  if (!isRecord(node)) return false;
  if (typeof node['x'] === 'string' && 'k' in node) return true;
  return Object.values(node).some((v) => typeof v === 'object' && v !== null && hasExpression(v, depth + 1));
}

function nonZeroProp(p: unknown): boolean {
  if (!isRecord(p)) return false;
  const k = p['k'];
  if (typeof k === 'number') return k !== 0;
  if (Array.isArray(k)) {
    if (k.length && isRecord(k[0])) return k.some((key) => isRecord(key) && Array.isArray(key['s']) && (key['s'] as unknown[]).some((v) => typeof v === 'number' && v !== 0));
    return k.some((v) => typeof v === 'number' && v !== 0);
  }
  return false;
}

function opacityBelow100(p: unknown): boolean {
  if (!isRecord(p)) return false;
  const k = p['k'];
  if (typeof k === 'number') return k < 100;
  if (Array.isArray(k)) {
    if (k.length && isRecord(k[0])) return true; // keyed group opacity
    return typeof k[0] === 'number' && k[0] < 100;
  }
  return false;
}

/** True when a keyframe somewhere under `node` has per-dimension handles that differ (Skottie reads element [0] only). */
function perDimensionEase(node: unknown, depth = 0): boolean {
  if (depth > 64) return false;
  if (Array.isArray(node)) return node.some((x) => typeof x === 'object' && x !== null && perDimensionEase(x, depth + 1));
  if (!isRecord(node)) return false;
  const differs = (v: unknown): boolean => Array.isArray(v) && v.length > 1 && v.some((x) => x !== v[0]);
  const o = node['o'];
  if (typeof node['t'] === 'number' && isRecord(o) && (differs(o['x']) || differs(o['y']))) return true;
  return Object.values(node).some((v) => typeof v === 'object' && v !== null && perDimensionEase(v, depth + 1));
}

const staticIs = (p: unknown, v: number): boolean => isRecord(p) && (p['a'] === undefined || p['a'] === 0) && (p['k'] === v || (Array.isArray(p['k']) && p['k'][0] === v));

/** A selector that takes the whole text at full strength at every frame. */
function fullRange(sel: Rec): boolean {
  return staticIs(sel['s'], 0) && staticIs(sel['e'], 100) && staticIs(sel['o'], 0) && sel['r'] !== 2 && (sel['sh'] === undefined || sel['sh'] === 1);
}

const ANIMATOR_PROPS: Record<string, string> = {
  p: 'text:animator-position', s: 'text:animator-scale', r: 'text:animator-rotation', t: 'text:animator-tracking',
  fc: 'text:animator-fill', sw: 'text:animator-stroke-width', ls: 'text:animator-line-spacing',
};

function scanAnimator(an: Rec, at: string, lines: boolean, push: (detect: string, at: string, detail?: string) => void): void {
  const props = isRecord(an['a']) ? (an['a'] as Rec) : {};
  const sel = isRecord(an['s']) ? (an['s'] as Rec) : {};
  for (const [k, detect] of Object.entries(ANIMATOR_PROPS)) if (k in props) push(detect, `${at}/a/${k}`);
  const full = fullRange(sel);
  if (!full && 't' in props) push('text:range-tracking', `${at}/s`);
  if (!full && 'o' in props) push(staticIs(props['o'], 0) ? 'text:range-reveal' : 'text:range-opacity', `${at}/s`);
  if (!full && ('p' in props || 's' in props || 'r' in props)) push('text:range-transform', `${at}/s`);
  if (!full && lines && (sel['b'] === undefined || sel['b'] === 1 || sel['b'] === 2)) push('text:range-lines', `${at}/s`);
  const shape = sel['sh'];
  if (shape === 2 || shape === 3 || shape === 4) push('text:selector-ramp', `${at}/s/sh`, `shape ${shape}`);
  if (shape === 5 || shape === 6) push('text:selector-round', `${at}/s/sh`, `shape ${shape}`);
  if (sel['r'] === 2) push('text:selector-index', `${at}/s/r`);
  if (sel['b'] === 2 || sel['b'] === 3 || sel['b'] === 4) push('text:selector-based-on', `${at}/s/b`, `based on ${sel['b']}`);
}

const DRAWABLE = new Set(['fl', 'st', 'gf', 'gs', 'gr']);
const KNOWN_SHAPES = new Set(['gr', 'sh', 'rc', 'el', 'sr', 'fl', 'st', 'gf', 'gs', 'mm', 'tm', 'rd', 'op', 'rp', 'tr']);

function scanShapes(list: unknown, at: string, push: (detect: string, at: string, detail?: string) => void): void {
  if (!Array.isArray(list)) return;
  list.forEach((s, i) => {
    if (!isRecord(s)) return;
    const sat = `${at}/${i}`;
    const ty = s['ty'];
    if (typeof s['bm'] === 'number' && s['bm'] !== 0) push('shape:bm', sat, `bm ${s['bm']}`);
    if (typeof ty === 'string' && !KNOWN_SHAPES.has(ty)) push('shape:unknown', sat, `ty ${ty}`);
    switch (ty) {
      case 'gr': {
        const it = Array.isArray(s['it']) ? (s['it'] as unknown[]) : [];
        const tr = it.find((x) => isRecord(x) && x['ty'] === 'tr') as Rec | undefined;
        const drawables = it.filter((x) => isRecord(x) && DRAWABLE.has(x['ty'] as string)).length;
        if (tr && opacityBelow100(tr['o']) && drawables > 1) push('shape:group-opacity', sat);
        scanShapes(it, `${sat}/it`, push);
        break;
      }
      case 'mm':
        push('shape:mm', sat);
        break;
      case 'gf':
      case 'gs':
        if (s['t'] === 2 && nonZeroProp(s['h'])) push('shape:gradient-highlight', sat);
        if (ty === 'gs' && Array.isArray(s['d']) && s['d'].length) push('shape:dash', sat);
        break;
      case 'st':
        if (Array.isArray(s['d']) && s['d'].length) push('shape:dash', sat);
        break;
      case 'rp':
        push('shape:repeater', sat);
        break;
      case 'op':
        push('shape:offset', sat);
        break;
      case 'tm':
        push('shape:trim', sat);
        break;
      case 'rd':
        push('shape:round-corners', sat);
        break;
      default:
        break;
    }
  });
}

/** Every occurrence of every detect key in the animation, at most one per (key, layer). */
export function scanFeatures(lottie: LottieAnimation | Rec): Occurrence[] {
  const anim = lottie as Rec;
  const out: Occurrence[] = [];
  const seen = new Set<string>();
  const assets = Array.isArray(anim['assets']) ? (anim['assets'] as unknown[]) : [];
  const images = new Map<string, Rec>();
  for (const a of assets) if (isRecord(a) && typeof a['id'] === 'string' && !Array.isArray(a['layers'])) images.set(a['id'], a);
  const chars = Array.isArray(anim['chars']) ? (anim['chars'] as unknown[]) : [];
  const charFonts = new Set<string>();
  for (const c of chars) if (isRecord(c)) charFonts.add(`${String(c['fFamily'])}\u0000${String(c['style'])}`);
  const fonts = isRecord(anim['fonts']) && Array.isArray((anim['fonts'] as Rec)['list']) ? ((anim['fonts'] as Rec)['list'] as unknown[]) : [];
  const fontByName = new Map<string, Rec>();
  for (const f of fonts) if (isRecord(f) && typeof f['fName'] === 'string') fontByName.set(f['fName'], f);

  const comps: { layers: unknown[]; at: string }[] = [];
  if (Array.isArray(anim['layers'])) comps.push({ layers: anim['layers'] as unknown[], at: '/layers' });
  assets.forEach((a, i) => {
    if (isRecord(a) && Array.isArray(a['layers'])) comps.push({ layers: a['layers'] as unknown[], at: `/assets/${i}/layers` });
  });
  for (const comp of comps) {
    comp.layers.forEach((raw, li) => {
      if (!isRecord(raw)) return;
      const at = `${comp.at}/${li}`;
      const layer = typeof raw['nm'] === 'string' ? raw['nm'] : undefined;
      const irLayer = typeof raw['ln'] === 'string' ? raw['ln'] : undefined;
      const push = (detect: string, where: string, detail?: string): void => {
        const key = `${detect}\u0000${at}`;
        if (seen.has(key)) return;
        seen.add(key);
        const o: Occurrence = { detect, at: where };
        if (layer !== undefined) o.layer = layer;
        if (irLayer !== undefined) o.irLayer = irLayer;
        if (detail !== undefined) o.detail = detail;
        out.push(o);
      };
      if (raw['ddd'] === 1) push('layer:ddd', at);
      if (Array.isArray(raw['sy']) && raw['sy'].length) push('layer:sy', `${at}/sy`, (raw['sy'] as Rec[]).map((s) => `ty ${String(s['ty'])}`).join(', '));
      if (isRecord(raw['tm'])) push('layer:tm', `${at}/tm`);
      if (raw['bm'] === 16 || raw['bm'] === 17) push('layer:blend-add', `${at}/bm`, `bm ${raw['bm']}`);
      else if (typeof raw['bm'] === 'number' && raw['bm'] !== 0) push('layer:blend', `${at}/bm`, `bm ${raw['bm']}`);
      if ((raw['td'] === 1 || raw['td'] === true) && raw['hd'] === false) push('matte:td-hd-false', at);
      if (typeof raw['tt'] === 'number' && raw['tt'] !== 0) {
        const above = comp.layers[li - 1];
        const aboveInd = isRecord(above) ? above['ind'] : undefined;
        if (typeof raw['tp'] === 'number' && raw['tp'] !== aboveInd) push('matte:tp-shared', `${at}/tp`, `tp ${raw['tp']}`);
        else push('matte:tt', `${at}/tt`, `tt ${raw['tt']}`);
      }
      const masks = Array.isArray(raw['masksProperties']) ? (raw['masksProperties'] as unknown[]) : [];
      masks.forEach((m, mi) => {
        if (!isRecord(m)) return;
        if (m['mode'] === 'l' || m['mode'] === 'd' || m['mode'] === 'f') push('mask:mode', `${at}/masksProperties/${mi}`, `mode ${String(m['mode'])}`);
        if (nonZeroProp(m['x'])) push('mask:expansion', `${at}/masksProperties/${mi}/x`);
      });
      const effects = Array.isArray(raw['ef']) ? (raw['ef'] as unknown[]) : [];
      effects.forEach((e, ei) => {
        if (!isRecord(e)) return;
        const ty = e['ty'];
        const key = ty === 20 || ty === 21 || ty === 25 || ty === 29 ? `effect:${ty}` : 'effect:other';
        push(key, `${at}/ef/${ei}`, typeof e['mn'] === 'string' ? e['mn'] : `ty ${String(ty)}`);
      });
      if (raw['ty'] === 2 && typeof raw['refId'] === 'string') {
        const img = images.get(raw['refId']);
        if (img && (img['e'] === 1 || (typeof img['p'] === 'string' && img['p'].startsWith('data:')))) push('image:dataurl', at);
      }
      if (raw['ty'] === 5 && isRecord(raw['t'])) {
        const t = raw['t'] as Rec;
        if (Array.isArray(t['a']) && t['a'].length) {
          push('text:animators', `${at}/t/a`);
          const docs = isRecord(t['d']) && Array.isArray((t['d'] as Rec)['k']) ? ((t['d'] as Rec)['k'] as unknown[]) : [];
          const lines = docs.some((k) => isRecord(k) && isRecord(k['s']) && typeof k['s']['t'] === 'string' && /[\r\n]/.test(k['s']['t']));
          (t['a'] as unknown[]).forEach((an, ai) => {
            if (isRecord(an)) scanAnimator(an, `${at}/t/a/${ai}`, lines, push);
          });
        }
        const keys = isRecord(t['d']) && Array.isArray((t['d'] as Rec)['k']) ? ((t['d'] as Rec)['k'] as unknown[]) : [];
        for (const k of keys) {
          const s = isRecord(k) && isRecord(k['s']) ? (k['s'] as Rec) : undefined;
          if (!s) continue;
          if (Array.isArray(s['sz'])) push('text:box', `${at}/t/d`);
          if (Array.isArray(s['sc']) && typeof s['sw'] === 'number' && s['sw'] > 0) push('text:stroke', `${at}/t/d`);
          if (typeof s['tr'] === 'number' && s['tr'] !== 0) push('text:doc-tracking', `${at}/t/d`, `tr ${s['tr']}`);
          const f = typeof s['f'] === 'string' ? fontByName.get(s['f']) : undefined;
          const key = f ? `${String(f['fFamily'])}\u0000${String(f['fStyle'])}` : '';
          if (f && charFonts.has(key)) push('text:chars', `${at}/t/d`, String(s['f']));
          else push('text:no-chars', `${at}/t/d`, String(s['f'] ?? ''));
        }
      }
      if (Array.isArray(raw['shapes'])) scanShapes(raw['shapes'], `${at}/shapes`, push);
      if (hasExpression(raw)) push('expression', at);
      if (perDimensionEase({ ks: raw['ks'], shapes: raw['shapes'], ef: raw['ef'], t: raw['t'], masksProperties: raw['masksProperties'], tm: raw['tm'] })) push('ease:per-dimension', at);
    });
  }
  return out;
}

const LEVEL_TEXT: Record<Exclude<SupportLevel, 'yes'>, string> = {
  no: 'cannot show',
  partial: 'shows differently',
  unmeasured: 'has not been measured showing',
};

/** BACKEND_CANNOT_SHOW for every feature occurrence the backend does not show exactly (section 8, Fidelity report). */
export function fidelity(lottie: LottieAnimation, backend: Backend, tbl: FidelityTable = loadFidelityTable()): ReportItem[] {
  const byDetect = new Map(tbl.features.map((f) => [f.detect, f]));
  const out: ReportItem[] = [];
  for (const o of scanFeatures(lottie)) {
    const f = byDetect.get(o.detect);
    if (!f) continue;
    const cell = f.support[backend];
    if (!cell || cell.level === 'yes') continue;
    const where = o.layer !== undefined ? ` on layer "${o.layer}"` : '';
    const message = `${backend} ${LEVEL_TEXT[cell.level]} ${f.title}${where}${o.detail ? ` (${o.detail})` : ''}${cell.note ? `: ${cell.note}` : ''}`;
    const data = { feature: f.id, backend, level: cell.level, evidence: cell.evidence, lottie: o.at, ...(o.layer !== undefined ? { layer: o.layer } : {}), ...(o.irLayer !== undefined ? { irLayer: o.irLayer } : {}), ...(o.detail !== undefined ? { detail: o.detail } : {}) };
    const at = o.irLayer ?? o.at;
    if (cell.level === 'no') out.push(item('loss', 'BACKEND_CANNOT_SHOW', 'render', message, at, data));
    else out.push(item('warn', 'BACKEND_CANNOT_SHOW', 'render', message, at, data));
  }
  return out;
}

// ------------------------------------------------------------------------------------------------------------ docs

function cellText(c: FidelityCell): string {
  const tag = c.evidence === 'measured' ? 'measured' : c.evidence;
  return `${c.level} (${tag})`;
}

function esc(s: string): string {
  return s.replace(/\|/g, '\\|').replace(/\n/g, ' ');
}

/** docs/fidelity.md, rendered from docs/fidelity.json. */
export function renderFidelityMarkdown(tbl: FidelityTable = loadFidelityTable()): string {
  const lines: string[] = [];
  lines.push('# Preview fidelity');
  lines.push('');
  lines.push('Generated from `docs/fidelity.json` by `node --experimental-strip-types src/lottie/fidelity-md.ts --write`; edit the JSON, not this file.');
  lines.push(`The JSON is the runtime source: \`lottie.fidelity(lottie, backend)\` turns every occurrence of a feature whose cell is not \`yes\` into a \`BACKEND_CANNOT_SHOW\` item (\`no\` at level loss, \`partial\` and \`unmeasured\` at level warn), and \`render.pickBackend\` reads the same rows. Updated ${tbl.updated}.`);
  lines.push('');
  lines.push('## Backends');
  lines.push('');
  lines.push('| Backend | Engine | Role |');
  lines.push('|---|---|---|');
  for (const b of BACKENDS) lines.push(`| \`${b}\` | ${esc(tbl.backends[b].engine)} | ${esc(tbl.backends[b].role)} |`);
  lines.push('');
  lines.push('## Levels');
  lines.push('');
  for (const [k, v] of Object.entries(tbl.levels)) lines.push(`- \`${k}\`: ${v}`);
  lines.push('');
  lines.push('## Features');
  lines.push('');
  lines.push('Each cell is the support level and its evidence (measured: rendered on this backend by a committed test; verified: read in the engine source; likely: documentation or production use; unverified: nothing yet).');
  lines.push('');
  lines.push('| Feature | Detect key | canvaskit | skottie-native | browser | Notes |');
  lines.push('|---|---|---|---|---|---|');
  for (const f of tbl.features) {
    const notes = BACKENDS.filter((b) => f.support[b].note).map((b) => `${b}: ${f.support[b].note as string}`);
    if (f.ir) notes.unshift(`IR: ${f.ir}`);
    if (f.fixture) notes.push(`fixture: ${f.fixture}`);
    lines.push(`| ${esc(f.title)} | \`${f.detect}\` | ${BACKENDS.map((b) => cellText(f.support[b])).join(' | ')} | ${esc(notes.join('; '))} |`);
  }
  lines.push('');
  lines.push('## v1 acceptance rows (benchmarked against Overlord v2, section 13)');
  lines.push('');
  lines.push('| Row | aebridge | Phase | Fixture | Status |');
  lines.push('|---|---|---|---|---|');
  for (const a of tbl.acceptance) lines.push(`| ${esc(a.row)} | ${esc(a.ours)} | ${a.phase} | ${esc(a.fixture)} | ${a.status} |`);
  lines.push('');
  return lines.join('\n');
}
