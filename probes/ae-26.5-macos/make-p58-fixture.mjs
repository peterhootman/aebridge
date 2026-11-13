#!/usr/bin/env node
// Makes data/p58_missing.aep, the project p58_reopen opens, from the p58_src.aep that `aeb probe run make_p58_fixture` saved into
// probes/results/<target>/. The footage path in it already leads nowhere, since the PNG was written into the probe's staging folder, which the runner deletes
// after the run. This step renames in the saved bytes, each to a name of the same length so every RIFX chunk keeps its size: the PNG's file name, so no
// folder After Effects looks in holds it, its own included; and Menlo-Regular with its family, so the "renamed font" text names a font no machine has where
// After Effects did not keep the made-up PostScript name on "no such font". Each name is replaced as ASCII and as UTF-16 in both byte orders, in the
// RIFX form and in the XMP packet After Effects writes after it.
// Usage: node probes/ae-26.5-macos/make-p58-fixture.mjs [path/to/p58_src.aep]
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..', '..');
const src = process.argv[2] ?? path.join(root, 'probes', 'results', '26.5-mac', 'p58_src.aep');
const out = path.join(here, 'data', 'p58_missing.aep');
// longest first, so the family name never cuts into the PostScript name
const RENAMES = [
  ['p58_footage.png', 'p58_missing.png'],
  ['Menlo-Regular', 'AebNoFont-Reg'],
  ['Menlo', 'AebNf'],
];

function encodings(s) {
  const be = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) be.writeUInt16BE(s.charCodeAt(i), i * 2);
  const le = Buffer.alloc(s.length * 2);
  for (let i = 0; i < s.length; i++) le.writeUInt16LE(s.charCodeAt(i), i * 2);
  return { ascii: Buffer.from(s, 'latin1'), utf16be: be, utf16le: le };
}

const buf = readFileSync(src);
if (buf.toString('latin1', 0, 4) !== 'RIFX') throw new Error(`${src} is not a RIFX file`);
const counts = {};
for (const [from, to] of RENAMES) {
  if (from.length !== to.length) throw new Error(`${from} and ${to} differ in length`);
  const a = encodings(from);
  const b = encodings(to);
  for (const enc of Object.keys(a)) {
    let n = 0;
    for (let at = buf.indexOf(a[enc]); at >= 0; at = buf.indexOf(a[enc], at + 1)) {
      b[enc].copy(buf, at);
      n++;
    }
    counts[`${from} (${enc})`] = n;
  }
}
const left = RENAMES.flatMap(([from]) => Object.values(encodings(from)).filter((e) => buf.indexOf(e) >= 0).map(() => from));
if (left.length > 0) throw new Error(`still in the bytes: ${left.join(', ')}`);
// After Effects appends an XMP packet after the RIFX form, so the form's declared size need only fit in the file, as src/ae/rifx.ts assertWhole has it
if (8 + buf.readUInt32BE(4) > buf.length) throw new Error('the RIFX form runs past the end of the file');
writeFileSync(out, buf);
console.log(`wrote ${path.relative(root, out)} (${buf.length} bytes) from ${path.relative(root, src)}`);
for (const [k, n] of Object.entries(counts)) console.log(`  ${k}: ${n}`);
