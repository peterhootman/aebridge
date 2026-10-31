// Writes p22_influence.jsx: node gen_p22.mjs <corpus.json>. Real influences go in as exact m/2^k expressions (p21: the literal parser is not exact).
import fs from 'node:fs';
const S = process.argv[2];
const dirs = process.argv.slice(3);
const seen = new Set();
for (const d of dirs) for (const f of fs.readdirSync(d).filter((x) => /data\.\d+\.jsx$/.test(x))) {
  for (const m of fs.readFileSync(d + '/' + f, 'utf8').matchAll(/"influence":(-?[0-9.e+-]+)/g)) seen.add(Number(m[1]));
}
const buf = new DataView(new ArrayBuffer(8));
function expr(x) {
  if (Number.isInteger(x)) return String(x);
  buf.setFloat64(0, x);
  const hi = buf.getUint32(0), lo = buf.getUint32(4), exp = (hi >>> 20) & 0x7ff;
  let m = (BigInt((hi & 0xfffff) + 0x100000) << 32n) | BigInt(lo), e = exp - 1075;
  while (m % 2n === 0n) { m /= 2n; e++; }
  return m.toString() + '/' + (1n << BigInt(-e)).toString();
}
const real = [...seen].filter((x) => !Number.isInteger(x) || x === 32);
const tpl = fs.readFileSync(new URL('./p22_influence.tpl.jsx', import.meta.url), 'latin1');
fs.writeFileSync(new URL('./p22_influence.jsx', import.meta.url), tpl.replace('/*REAL*/""', JSON.stringify('[' + real.map(expr).join(',') + ']')), 'latin1');
fs.writeFileSync(S, JSON.stringify(real));
console.log('real influences', real.length);
