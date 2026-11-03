// An untouched bundle built without --allow-expressions: its ancestor holds expressions, its expected export and AE hold none.
// Emulated on real exports by taking every expression out of expected and export alike. Does the ingest read zero human changes?
import path from 'node:path';
import { load, go, said, rows, notHeld, F } from './h.ts';
const strip = (g: any): number => {
  let n = 0;
  if (!g || typeof g !== 'object') return 0;
  if (Array.isArray(g)) { for (const x of g) n += strip(x); return n; }
  if (typeof g.expression === 'string' && 'mn' in g) { delete g.expression; n++; }
  if (typeof g.expressionOff === 'string' && 'mn' in g) { delete g.expressionOff; n++; }
  for (const k of Object.keys(g)) if (k !== 'expression') n += strip(g[k]);
  return n;
};
for (const name of ['final-expr-03', 'live-kitchen']) {
  const e = load(name);
  const control = go(e);
  const a = strip(e.expected), b = strip(e.export);
  const r = go(e);
  console.log(`${name}: control said=${said(control).length} notHeld=${(notHeld(control) ?? []).length}; expressions taken out: expected ${a}, export ${b}`);
  console.log('   said', JSON.stringify(said(r)));
  console.log('   notHeld', JSON.stringify(notHeld(r)));
  console.log('   rows', JSON.stringify(rows(r).slice(0, 6)));
}
