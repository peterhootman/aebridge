// Writes p21_literal.jsx from a corpus: node gen_p21.mjs <corpus.json>. The corpus is every speed and influence literal of a real
// bundle, keyed by significant digits. Committed beside the probe so the probe's data can be regenerated from any build.
import fs from 'node:fs';
const corpus = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const all = Object.values(corpus).flat();
const buf = new DataView(new ArrayBuffer(8));
function parts(x) {
  buf.setFloat64(0, Math.abs(x));
  const hi = buf.getUint32(0), lo = buf.getUint32(4);
  const exp = (hi >>> 20) & 0x7ff;
  let m = (BigInt((hi & 0xfffff) + (exp ? 0x100000 : 0)) << 32n) | BigInt(lo);
  let e = (exp || 1) - 1075;
  while (m !== 0n && m % 2n === 0n) { m /= 2n; e++; }
  return { neg: x < 0, m, e };
}
function expr(x, base) {
  if (x === 0 || Number.isInteger(x)) return String(x);
  const { neg, m, e } = parts(x);
  const f = (v) => (base === 16 ? '0x' + v.toString(16) : v.toString());
  let s = (neg ? '-' : '') + f(m);
  let k = -e;
  while (k > 0) { const step = Math.min(k, 52); s += '/' + f(1n << BigInt(step)); k -= step; }
  return s;
}
let seed = 7; const pick = [];
const pool = all.filter((t) => t.replace(/^-/, '').replace('.', '').replace(/^0+/, '').length >= 16);
while (pick.length < 600 && pool.length) { seed = (seed * 48271) % 2147483647; pick.push(pool.splice(seed % pool.length, 1)[0]); }
const tpl = fs.readFileSync(new URL('./p21_literal.tpl.jsx', import.meta.url), 'latin1');
const out = tpl
  .replace('/*LITERALS*/""', JSON.stringify('[' + all.join(',') + ']'))
  .replace('/*DECIMAL*/""', JSON.stringify('[' + pick.map((t) => expr(Number(t), 10)).join(',') + ']'))
  .replace('/*HEX*/""', JSON.stringify('[' + pick.map((t) => expr(Number(t), 16)).join(',') + ']'))
  .replace('/*PICK*/""', JSON.stringify(pick.join(',')));
fs.writeFileSync(new URL('./p21_literal.jsx', import.meta.url), out, 'latin1');
fs.writeFileSync(process.argv[2].replace(/\.json$/, '.expected.json'), JSON.stringify({ literals: all.map((t) => Number(t).toPrecision(17)), source: all, pick: pick.map((t) => Number(t).toPrecision(17)) }));
console.log('literals', all.length, 'picked', pick.length);
