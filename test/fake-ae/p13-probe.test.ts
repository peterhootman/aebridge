// Probe P10 (blur and shadow calibration, probes/ae-26.5-macos/scripts/p13_blur_shadow.jsx) before its live run:
// the script runs in the fake without an error, through the same folder channel as the rest of the suite, and its
// payload has the shape probes/ae-26.5-macos/fit-p13.mjs reads (docs/dev-notes/phase1-closeout-calibration.md).
// When the AE lane has run it, probes/results/26.5-mac/p13_blur_shadow.json can join the replay of probe-replay.test.ts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { readAepBuffer } from '../../src/ae/rifx.ts';
import { gateText } from '../../src/ae/gate.ts';
import { FakeAe } from './host.ts';
import { REPO } from './test-helpers.ts';
import { normalizeVirtual, realToVirtual } from './vfs.ts';

const PROBES = path.join(REPO, 'probes', 'ae-26.5-macos');
const SCRIPT = path.join(PROBES, 'scripts', 'p13_blur_shadow.jsx');
const evidenceSrc = readFileSync(path.join(PROBES, 'scripts', 'evidence.jsx'), 'utf8');
const OUT_DIR = /outDir: "([^"]+)"/.exec(evidenceSrc)?.[1] as string;
const DATA_DIR = /dataDir: "([^"]+)"/.exec(evidenceSrc)?.[1] as string;

interface P13Case {
  id: string;
  group: string;
  kind: string;
  value: number;
  size: [number, number];
  rect: [number, number, number, number];
  files: string[];
  style?: { enabled: unknown };
  stripes?: [number, number][];
}

test('p13_blur_shadow passes the launcher gate in the probe mode', () => {
  const r = gateText(SCRIPT, readFileSync(SCRIPT), { reserved: 'es3' });
  assert.deepEqual(r.problems, []);
});

test('p13_blur_shadow runs in the fake and lists every case with two frames and its geometry', () => {
  const fake = new FakeAe({ pathMap: { [DATA_DIR]: path.join(PROBES, 'data') } });
  fake._vfs.mkdir(normalizeVirtual(OUT_DIR));
  const r = fake.run({ file: realToVirtual(SCRIPT), label: 'p13_blur_shadow' });
  assert.equal(r.error, null);
  assert.deepEqual(fake.log.internalErrors, []);
  const aep = fake._vfs.files().find((f) => f.path.endsWith('/p13_blur_shadow.aep'));
  assert.ok(aep, 'the probe saved no project');
  const got = JSON.parse(readAepBuffer(aep.data).chunks['p13_blur_shadow'] as string) as Record<string, unknown>;
  assert.deepEqual(Object.keys(got).filter((k) => k.startsWith('ERROR_')), []);
  const cases = got['cases'] as P13Case[];
  const groups: Record<string, number> = {};
  for (const c of cases) groups[c.group] = (groups[c.group] ?? 0) + 1;
  assert.deepEqual(groups, { blur: 11, bgblur: 7, fxshadow: 9, 'fxshadow-opacity': 1, styleshadow: 8, 'styleshadow-opacity': 2, 'styleshadow-spread': 2, styleinner: 7 });
  const pngs = new Set(fake._vfs.files().filter((f) => f.path.endsWith('.png')).map((f) => path.posix.basename(f.path)));
  for (const c of cases) {
    assert.equal(c.files.length, 2, c.id);
    for (const f of c.files) assert.ok(pngs.has(f), `${c.id}: ${f} was not saved`);
    const [x, y, w, h] = c.rect;
    assert.ok(x >= 0 && y >= 0 && x + w <= c.size[0] && y + h <= c.size[1], `${c.id}: the rect lies inside the comp`);
    if (c.group.startsWith('style')) assert.equal(c.style?.enabled, true, `${c.id}: the layer style was switched on`);
    if (c.kind === 'bgblur') assert.equal(c.stripes?.length, 8);
  }
  const readback = got['styleReadback'] as Record<string, Record<string, unknown>>;
  assert.ok(readback['dropShadow']?.['dropShadow/opacity'] && readback['innerShadow']?.['innerShadow/blur']);
});

test('the committed Figma fits cover every effect node of the calibration dump', () => {
  const fits = JSON.parse(readFileSync(path.join(PROBES, 'data', 'p13_figma_fits.json'), 'utf8')) as { cases: { id: string; kind: string; radius: number; sigmaPerRadius: number }[] };
  const kinds = fits.cases.map((c) => c.kind).sort();
  assert.deepEqual(kinds, ['bgblur', 'blur', 'blur', 'blur', 'blur', 'blur', 'inner', 'shadow', 'shadow', 'shadow', 'shadow', 'shadow']);
  // Figma's blur radius is about 2.35 sigma for every effect kind (0.41 to 0.44 sigma per unit of radius)
  for (const c of fits.cases) assert.ok(c.sigmaPerRadius > 0.4 && c.sigmaPerRadius < 0.45, `${c.id}: ${c.sigmaPerRadius}`);
});
