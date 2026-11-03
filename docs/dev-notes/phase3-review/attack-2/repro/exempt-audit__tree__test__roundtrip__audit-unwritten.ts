// Audit helper: leaves AE reports that the expected export lacks, and whether typed-map gives each an IR pointer the ancestor holds.
import { corpus } from './corpus.ts';
import { fromMatchPath, plainPointer, parsePointer } from '../../src/ae/typed-map.ts';
import { lookup } from '../../src/ae/matchnames.ts';
import type { PropertyGroup, RawProperty, Layer } from '../../src/ir/types.ts';

const isGroup = (c: PropertyGroup | RawProperty): c is PropertyGroup => Array.isArray((c as PropertyGroup).children);

function resolve(layer: Layer, pointer: string): unknown {
  let cur: unknown = layer;
  for (const s of parsePointer(pointer)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    if (Array.isArray(cur) && s.index === null) {
      const at = cur.findIndex((x) => (x as { kind?: unknown }).kind === s.raw);
      if (at < 0) return undefined;
      cur = cur[at];
      continue;
    }
    cur = (cur as Record<string, unknown>)[s.raw];
  }
  return cur;
}

const out = new Map<string, { n: number; ex: string; pointer: string; held: string }>();
for (const e of corpus()) {
  const layers = new Map(e.snapshot.doc.comps.flatMap((c) => c.layers).map((l) => [l.id, l]));
  const exp = new Map(e.expected.comps.flatMap((c) => c.layers).map((l) => [l.identity.token, l]));
  for (const c of e.export.comps) for (const al of c.layers) {
    const el = exp.get(al.identity.token);
    const ir = layers.get(al.identity.token.slice(4));
    if (el === undefined || ir === undefined) continue;
    const walk = (eg: PropertyGroup, ag: PropertyGroup, path: string[]): void => {
      const indexed = lookup(ag.mn)?.indexed === true;
      const ek = eg.children.filter((x) => x.mn !== 'ADBE Marker'), ak = ag.children.filter((x) => x.mn !== 'ADBE Marker' && x.mn !== 'ADBE Vector Materials Group');
      ak.forEach((a, j) => {
        const i = indexed ? (ek[j]?.mn === a.mn ? j : -1) : ek.findIndex((x) => x.mn === a.mn);
        const el2 = i >= 0 ? ek[i] : undefined;
        const p = [...path, indexed ? `${a.mn}:${j + 1}` : a.mn];
        if (el2 === undefined) {
          if (isGroup(a)) return;
          let pointer = '';
          try { pointer = plainPointer(fromMatchPath(p)); } catch { pointer = '(none)'; }
          const held = pointer === '(none)' ? '' : JSON.stringify(resolve(ir, pointer))?.slice(0, 60) ?? 'undefined';
          const key = `${ir.kind} ${p.map((s) => s.replace(/:\d+$/, ':n')).join('/')} -> ${pointer.replace(/\/\d+/g, '/n')} held=${held === undefined || held === 'undefined' ? 'no' : 'YES'}`;
          const r = out.get(key) ?? { n: 0, ex: `${e.name} ${al.identity.name} value=${JSON.stringify(a.value)?.slice(0, 40)} default=${JSON.stringify(lookup(a.mn)?.default)}`, pointer, held };
          r.n++;
          out.set(key, r);
          return;
        }
        if (isGroup(a) && isGroup(el2)) walk(el2, a, p);
      });
    };
    walk(el.props, al.props, []);
  }
}
for (const [k, v] of [...out].sort()) console.log(`${String(v.n).padStart(5)} ${k}  | ${v.ex} | ${v.held}`);
