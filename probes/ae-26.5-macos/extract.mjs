// extract.mjs : reassemble PROBE evidence from .aep files (RIFX walker; no dependency on `strings`).
// usage: node extract.mjs <probeName|path.aep> [...]   -> results/<probeName>.json (+ .gradients.json when Grad Colors blobs exist)
import fs from 'node:fs';
import path from 'node:path';
const here = path.dirname(new URL(import.meta.url).pathname);
const resultsDir = path.join(here, 'results');

export function walkRifx(buf) {
  const chunks = [];
  function walk(off, end, depth, parentList) {
    while (off + 8 <= end) {
      const id = buf.toString('latin1', off, off + 4);
      const size = buf.readUInt32BE(off + 4);
      const dataStart = off + 8, dataEnd = Math.min(dataStart + size, end);
      if (id === 'LIST') {
        const ltype = buf.toString('latin1', dataStart, dataStart + 4);
        chunks.push({ id, ltype, off, size, depth, parent: parentList });
        walk(dataStart + 4, dataEnd, depth + 1, ltype);
      } else {
        chunks.push({ id, off, size, depth, data: buf.subarray(dataStart, dataEnd), parent: parentList });
      }
      off = dataStart + size + (size % 2);
    }
  }
  walk(12, buf.length, 0, null);
  return chunks;
}

export function extractProbe(aepPath) {
  const buf = fs.readFileSync(aepPath);
  const chunks = walkRifx(buf);
  // group by probe name; the file may hold chunks from more than one probe
  const byName = new Map();
  for (const c of chunks) {
    if (c.id !== 'Utf8') continue;
    const s = c.data.toString('utf8');
    if (!s.startsWith('PROBE:')) continue;
    const m = /^PROBE:([^:]+):(\d{3}|END):([\s\S]*)$/.exec(s);
    if (!m) { console.error('unparsable PROBE chunk', s.slice(0, 60)); continue; }
    if (!byName.has(m[1])) byName.set(m[1], { parts: new Map(), total: null });
    const g = byName.get(m[1]);
    if (m[2] === 'END') { g.total = parseInt(m[3], 10); continue; }
    g.parts.set(parseInt(m[2], 10), m[3]);
  }
  const wanted = path.basename(aepPath, '.aep');
  const name = byName.has(wanted) ? wanted : [...byName.keys()].pop() || null;
  const g = byName.get(name) || { parts: new Map(), total: null };
  const idx = [...g.parts.keys()].sort((a, b) => a - b);
  const missing = [];
  if (g.total !== null) for (let i = 0; i < g.total; i++) if (!g.parts.has(i)) missing.push(i);
  const json = idx.map(i => g.parts.get(i)).join('');
  let obj, parseError = null;
  try { obj = JSON.parse(json); } catch (e) { parseError = e.message; }
  return { name, total: g.total, found: idx.length, missing, json, obj, parseError, chunks, buf, otherProbes: [...byName.keys()].filter(k => k !== name) };
}

// Gradient read-back: every "<prop.map" XML blob that follows an "ADBE Vector Grad Colors" tdmn.
export function extractGradients(chunks) {
  const out = [];
  let pending = null; // last tdmn == Grad Colors
  let lastLayer = null, groupNames = [];
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i];
    if (c.id === 'LIST' && c.ltype === 'Layr') { lastLayer = null; }
    if (c.id === 'Utf8' && c.parent === 'Layr' && lastLayer === null) lastLayer = c.data.toString('utf8');
    if (c.id === 'tdmn') {
      const mn = c.data.toString('latin1').replace(/\0+$/, '');
      if (mn === 'ADBE Vector Grad Colors') pending = { layer: lastLayer, index: i };
    }
    if (c.id === 'Utf8' && pending) {
      const s = c.data.toString('utf8');
      if (s.startsWith('<?xml') || s.startsWith('<prop.map')) {
        const stops = [];
        const colorBlock = s.split('<key>Color Stops</key>')[1] || '';
        const re = /<key>Stops Color<\/key>\s*<array>\s*<array\.type><float\/><\/array\.type>((?:\s*<float>[-\d.eE+]+<\/float>)+)/g;
        let m;
        while ((m = re.exec(colorBlock))) {
          const f = [...m[1].matchAll(/<float>([-\d.eE+]+)<\/float>/g)].map(x => parseFloat(x[1]));
          stops.push({ pos: +f[0].toFixed(4), mid: +f[1].toFixed(4), rgb: [f[2], f[3], f[4]].map(v => +v.toFixed(4)), a: +f[5].toFixed(4) });
        }
        const alphaBlock = (s.split('<key>Alpha Stops</key>')[1] || '').split('<key>Color Stops</key>')[0];
        const alphas = [];
        const re2 = /<key>Stops Alpha<\/key>\s*<array>\s*<array\.type><float\/><\/array\.type>((?:\s*<float>[-\d.eE+]+<\/float>)+)/g;
        while ((m = re2.exec(alphaBlock))) {
          const f = [...m[1].matchAll(/<float>([-\d.eE+]+)<\/float>/g)].map(x => parseFloat(x[1]));
          alphas.push({ pos: +f[0].toFixed(4), mid: +f[1].toFixed(4), a: +f[2].toFixed(4) });
        }
        out.push({ layer: pending.layer, chunkIndex: i, byteOffset: c.off, colorStops: stops, alphaStops: alphas, xmlLength: s.length });
        pending = null;
      }
    }
  }
  return out;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
const args = isMain ? process.argv.slice(2) : [];
if (isMain && args.length === 0) { console.error('usage: node extract.mjs <probeName|file.aep> ...'); process.exit(1); }
for (const a of args) {
  const aep = a.endsWith('.aep') ? a : path.join(resultsDir, a + '.aep');
  const r = extractProbe(aep);
  const base = r.name || path.basename(aep, '.aep');
  const outPath = path.join(resultsDir, base + '.json');
  if (r.parseError) {
    fs.writeFileSync(outPath + '.raw.txt', r.json);
    console.log(`${base}: ${r.found}/${r.total} chunks, missing=[${r.missing}], JSON PARSE ERROR: ${r.parseError} (raw saved)`);
  } else {
    fs.writeFileSync(outPath, JSON.stringify(r.obj, null, 1));
    console.log(`${base}: ${r.found}/${r.total} chunks, missing=[${r.missing}], ${r.json.length} chars -> ${outPath}`);
  }
  const grads = extractGradients(r.chunks);
  if (grads.length) {
    fs.writeFileSync(path.join(resultsDir, base + '.gradients.json'), JSON.stringify(grads, null, 1));
    console.log(`  ${grads.length} Grad Colors blobs -> ${base}.gradients.json`);
  }
}
