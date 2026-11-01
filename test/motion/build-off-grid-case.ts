// The live case of L-47: short segments off the frame grid, which no live run has read. handoff/played-stretch-02 read 2-key tracks over 30
// frames, so the length's error there was 5e-5 of the segment; a 1-frame segment at the same error reads 1.5e-3. One solid per stretch and
// route, every key on a whole comp frame: `node --experimental-strip-types test/motion/build-off-grid-case.ts work/off-grid.aeir.json`,
// then `aeb build ae`, `aeb ae run`, `aeb evidence ingest --preview none`, `aeb ae run <bundle>/aeb-export.jsx`, `aeb motion verify`.
// test/motion/off-grid.test.ts runs the same document through the fake.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { AeirProject, Comp } from '../../src/ir/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

const STRETCHES = [133, 150, 75, 730];
const wave = (i: number): string => (30 * Math.sin(i / 3) + i * 7).toFixed(3);
const steps = (n: number, gap: number): string => Array.from({ length: n }, (_, i) => `[${i * gap}, ${wave(i)}]`).join(', ');
const moves = Array.from({ length: 12 }, (_, i) => `[${i * 2}, [${100 + i * 40}, ${200 + (i % 2) * 90}]]`).join(', ');

const ROUTES: [string, (name: string) => string][] = [
  ['linear 1 frame', (n) => `sel('${n}').rotation.keys([${steps(20, 1)}]);`],
  ['linear 3 frames', (n) => `sel('${n}').rotation.keys([${steps(20, 3)}]);`],
  ['handle 1 frame', (n) => `sel('${n}').rotation.keys([${steps(20, 1)}], { ease: ease.cubic(0.3, 2, 0.7, -1) });`],
  ['literal steep', (n) => `sel('${n}').rotation.keys([[2, 11.467], [6, -492.238], [26, -211.189]], { ease: ease.ae(-1835.132, 8.132, 2694.601, 99.646) });`],
  ['spatial 2 frames', (n) => `sel('${n}').position.keys([${moves}], { ease: ease.outExpo });`],
];

export function offGridCase(): AeirProject {
  const scene = fixture();
  const home = (scene.comps[0] as Comp).name;
  const names: { name: string; stretch: number }[] = [];
  const add: string[] = [];
  const keys: string[] = [];
  for (const stretch of STRETCHES) {
    for (const [route, write] of ROUTES) {
      const name = `off ${stretch} ${route}`;
      names.push({ name, stretch });
      add.push(`comp.add.solid('${name}', '#3366ff', { size: [40, 40] });`);
      keys.push(write(name));
    }
  }
  const run = (body: string, doc: AeirProject): AeirProject => runScript(script(`import { motion, ease } from 'aeb/motion';\nexport default motion('${home}', ({ comp, sel }) => {\n${body}\n});\n`), doc, { script: 'motion/off-grid.js' });
  const out = run(keys.join('\n'), run(add.join('\n'), scene));
  for (const layer of (out.comps[0] as Comp).layers) {
    const row = names.find((r) => r.name === layer.name);
    if (row) layer.stretch = row.stretch;
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const file = process.argv[2] ?? 'work/off-grid.aeir.json';
  writeFileSync(file, JSON.stringify(offGridCase(), null, 2) + '\n');
  console.log(`wrote ${file}`);
}
