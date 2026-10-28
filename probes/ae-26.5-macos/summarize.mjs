// summarize.mjs <results/x.json> [maxLen] : compact print, dropping "no spatial" noise
import fs from 'node:fs';
const r = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const max = parseInt(process.argv[3] || '1200', 10);
function clean(v) {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') { const o = {}; for (const k of Object.keys(v)) { const x = v[k]; if (typeof x === 'string' && /does not have a spatial/.test(x)) continue; o[k] = clean(x); } return o; }
  return v;
}
function show(k, v) { const s = JSON.stringify(clean(v)); console.log(k, s.length > max ? s.slice(0, max) + '...' : s); }
for (const k of Object.keys(r)) {
  if (r[k] && typeof r[k] === 'object' && !Array.isArray(r[k])) { console.log('=== ' + k); for (const kk of Object.keys(r[k])) show('  ' + kk, r[k][kk]); }
  else show(k, r[k]);
}
