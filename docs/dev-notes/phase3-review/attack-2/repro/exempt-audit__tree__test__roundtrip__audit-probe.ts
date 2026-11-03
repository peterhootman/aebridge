// Audit (review agent): for one notHeld row a move left, a next that changes the same property, and what the merge decides there.
import { fromMatchPath, plainPointer } from '../../src/ae/typed-map.ts';
import type { AeirProject, Layer, MergeChange, ReportItem } from '../../src/ir/types.ts';
import type { ReadExportResult } from '../../src/roundtrip/index.ts';

const NOT_HELD_KINDS = ['key Z', 'static Z', 'flag enabled of a matte source', 'flag matte added', 'group enabled', 'key auto leading', 'static auto leading', 'expression off', 'selector name', 'source', 'unwritten leaf', 'static box autoFit', 'static box size', 'static box vAlign BOTTOM', 'static box vAlign CENTER', 'static box width', 'expression added', 'static justification', 'static plain', 'static to keyed', 'static not typed'];
export const KINDS_OF_INTEREST = (kind: string): boolean => NOT_HELD_KINDS.some((k) => kind === k || kind.startsWith(`${k} `));

export interface Outcome { n: number; verdicts: Record<string, number>; ex: Record<string, string> }
export const OUTCOMES = new Map<string, Outcome>();
export const FAMILIES = new Map<string, number>();

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => v !== null && typeof v === 'object' && !Array.isArray(v);

function perturb(v: unknown, key: string): unknown {
  if (v === undefined) return key === 'blend' ? 'MULTIPLY' : key === 'enabled' ? false : key === 'name' ? 'Renamed by next' : 7;
  if (typeof v === 'number') return v + 7;
  if (typeof v === 'boolean') return !v;
  if (typeof v === 'string') return key === 'blend' ? (v === 'MULTIPLY' ? 'SCREEN' : 'MULTIPLY') : `${v} next`;
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'number' ? (x > 0.5 ? x - 0.3 : x + 0.3) : x));
  if (isObj(v)) {
    if (v['separated'] === true) return { ...v, x: perturb(v['x'], 'x') };
    if (Array.isArray(v['keys'])) {
      const keys = structuredClone(v['keys']) as { v: unknown }[];
      if (keys[0] !== undefined) keys[0].v = perturb(keys[0].v, key);
      return { ...v, keys };
    }
    if ('k' in v) return { ...v, k: perturb(v['k'], key) };
    if (typeof v['text'] === 'string') return { ...v, text: `${v['text'] as string} (next)` };
    for (const [f, x] of Object.entries(v)) if (typeof x === 'number') return { ...v, [f]: x + 7 };
    return { ...v, aebAuditPerturbed: true };
  }
  return v;
}

/** The IR pointer a row names, on the layer: its own where it is one, else typed-map's for a match path, with a style by its list index. */
function irPointer(layer: Layer, pointer: string): string | null {
  let p = pointer;
  if (!p.startsWith('/')) {
    try {
      p = plainPointer(fromMatchPath(p.split('/')));
    } catch {
      return null;
    }
  }
  return p.replace(/^\/styles\/([A-Za-z]+)/, (whole, kind: string) => {
    const at = layer.styles.findIndex((s) => s.kind === kind);
    return at < 0 ? whole : `/styles/${at}`;
  });
}

type MergeFn = (ancestor: AeirProject, ae: AeirProject, next: AeirProject | null, opts?: Record<string, unknown>) => { doc: AeirProject; items: ReportItem[] };

export function probeMerge(merge: MergeFn, anc: AeirProject, read: ReadExportResult, row: { id: string; pointer: string }, cause: string): void {
  const out = OUTCOMES.get(cause) ?? { n: 0, verdicts: {}, ex: {} };
  OUTCOMES.set(cause, out);
  out.n++;
  const say = (verdict: string, ex: string): void => {
    out.verdicts[verdict] = (out.verdicts[verdict] ?? 0) + 1;
    if (out.ex[verdict] === undefined) out.ex[verdict] = ex;
  };
  const next = structuredClone(anc);
  const layer = next.comps.flatMap((c) => c.layers).find((l) => l.id === row.id);
  if (layer === undefined) return say('no layer in the ancestor', row.id);
  const p = irPointer(layer, row.pointer);
  if (p === null) return say('row names no IR pointer', `${row.id} ${row.pointer}`);
  const segs = p.split('/').slice(1);
  let holder: unknown = layer;
  for (const s of segs.slice(0, -1)) {
    holder = (holder as Obj | unknown[] | undefined)?.[s as never];
    if (holder === undefined || holder === null || typeof holder !== 'object') return say('IR pointer has no parent in the ancestor', `${row.id} ${row.pointer} -> ${p}`);
  }
  const key = segs.at(-1) as string;
  const was = (holder as Obj)[key];
  (holder as Obj)[key] = perturb(was, key);
  let m;
  try {
    m = merge(anc, read.doc, next);
  } catch (err) {
    return say('merge threw', `${row.id} ${p}: ${(err as Error).message.slice(0, 120)}`);
  }
  const changed = (m.doc.merge?.changed ?? {}) as Record<string, MergeChange>;
  const at = `${row.id}${p}`;
  const hits = Object.entries(changed).filter(([k]) => k === at || k.startsWith(`${at}/`) || at.startsWith(`${k}/`));
  const items = m.items.filter((i) => i.at !== undefined && (i.at === at || i.at.startsWith(`${at}/`) || at.startsWith(`${i.at}/`)) && i.level !== 'info');
  const tag = `${row.id} ${row.pointer} -> ${p}: ${JSON.stringify(hits.map(([k, c]) => [k.slice(row.id.length), c.result, c.ae, c.next]))} ${JSON.stringify(items.map((i) => `${i.level} ${i.code}`))}`;
  if (hits.some(([, c]) => c.result === 'next' || c.result === 'perKey')) {
    const fam = `${cause} | ${row.pointer.replace(/:\d+/g, ':n')} -> ${p.replace(/\/\d+/g, '/n')}`;
    FAMILIES.set(fam, (FAMILIES.get(fam) ?? 0) + 1);
    return say('OVERWRITE: next written over the human', tag);
  }
  if (hits.length === 0) return say('no merge entry: next\'s change is not seen at that pointer', tag);
  if (items.some((i) => i.level === 'conflict')) return say('conflict, AE kept', tag);
  if (items.some((i) => i.code === 'UPDATE_NO_OP')) return say('UPDATE_NO_OP, AE kept', tag);
  return say('AE kept, no row', tag);
}
