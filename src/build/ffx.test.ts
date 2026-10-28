import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { GradientStops } from '../ir/types.ts';
import { buildFfx, findPlaceholders, formatFixed8, genFfx, gradientXml, presetKey, presetSha, templatePath, type FfxPath } from './ffx.ts';
import { parsePropMap, readGradients, walkRifx } from '../ae/rifx.ts';

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../probes/ae-26.5-macos/data');

// The inputs of probes/ae-26.5-macos/scripts/gen_probe_ffx.py, transcribed.
interface Row {
  pos: number;
  r: number;
  g: number;
  b: number;
  a: number;
}
const toStops = (rows: Row[]): GradientStops => ({
  color: rows.map((s) => ({ pos: s.pos, mid: 0.5, rgb: [s.r, s.g, s.b] })),
  alpha: rows.map((s) => ({ pos: s.pos, mid: 0.5, a: s.a })),
});
const stops2 = (k: number): Row[] => [
  { pos: 0, r: k / 20, g: 0, b: 0, a: 1 },
  { pos: 1, r: 0, g: k / 20, b: 1, a: 0.5 },
];
const stops7 = (k: number): Row[] => Array.from({ length: 7 }, (_, i) => ({ pos: i / 6, r: k / 20, g: i / 6, b: 1 - i / 6, a: i % 2 === 0 ? 1 : 0.5 }));
const ROOT = [-1, 'ADBE Root Vectors Group'] as const;
const CONT = [-1, 'ADBE Vectors Group'] as const;
const GC = [-1, 'ADBE Vector Grad Colors'] as const;
const GF = 'ADBE Vector Graphic - G-Fill';
const GS = 'ADBE Vector Graphic - G-Stroke';
const p = (gi: number, kind: string, fi: number): FfxPath => [ROOT, [gi, 'ADBE Vector Group'], CONT, [fi, kind], GC];
const CASES: Record<string, [number, (k: number) => Row[], FfxPath]> = {
  a2: [1, stops2, p(0, GF, 1)],
  a7: [2, stops7, p(0, GF, 1)],
  b2: [3, stops2, p(0, GF, 2)],
  b7: [4, stops7, p(0, GF, 2)],
  c2: [5, stops2, p(1, GF, 1)],
  c7: [6, stops7, p(1, GF, 1)],
  d2: [7, stops2, p(0, GS, 1)],
  d7: [8, stops7, p(0, GS, 1)],
  e2_wrongidx: [9, stops2, p(0, GF, 0)],
  e7_wrongall: [10, stops7, [ROOT, [3, 'ADBE Vector Group'], CONT, [7, 'ADBE Vector Graphic - Fill'], GC]],
  g2_startend: [12, stops2, p(0, GF, 1)],
  h2_nosel: [13, stops2, p(0, GF, 1)],
  i2_notviewer: [14, stops2, p(0, GF, 1)],
  j2_selcolors: [15, stops2, p(0, GF, 1)],
  k2_gfillpath_on_gstroke: [16, stops2, p(0, GF, 2)],
  l2_unsorted: [17, (k) => [{ pos: 1, r: k / 20, g: 0, b: 0, a: 1 }, { pos: 0, r: 0, g: k / 20, b: 1, a: 1 }], p(0, GF, 1)],
};

test('genFfx golden: reproduces the measured probe preset b2.ffx byte for byte (AEUX template path, G-Fill)', () => {
  const want = readFileSync(path.join(DATA, 'b2.ffx'));
  const got = genFfx(toStops(stops2(3)), 'fill');
  assert.equal(got.length, want.length);
  assert.ok(got.equals(want));
});

test('the generator reproduces all sixteen generated probe presets byte for byte', () => {
  for (const [name, [k, fn, path_]] of Object.entries(CASES)) {
    const want = readFileSync(path.join(DATA, `${name}.ffx`));
    assert.ok(buildFfx(gradientXml(toStops(fn(k))), path_).equals(want), name);
  }
});

test('no generated file carries placeholder text; the raw AEUX template is caught', () => {
  for (const f of readdirSync(DATA).filter((x) => x.endsWith('.ffx'))) {
    const left = findPlaceholders(readFileSync(path.join(DATA, f)));
    if (f === 'f0_template_raw.ffx') assert.deepEqual(left.sort(), ['midPoint', 'points[', 'rampPoint']);
    else assert.deepEqual(left, [], f);
  }
  const rand = [0, 0.25, 0.5, 1];
  for (const kind of ['fill', 'stroke'] as const) {
    const buf = genFfx({ color: rand.map((pos) => ({ pos, mid: 0.5, rgb: [pos, 1 - pos, 0.5] })), alpha: [{ pos: 0, mid: 0.5, a: 1 }] }, kind);
    assert.deepEqual(findPlaceholders(buf), []);
  }
});

test('genFfx output reads back through the RIFX reader with the stops written, G-Stroke kind in the path', () => {
  const stops: GradientStops = {
    color: [
      { pos: 0.8, mid: 0.4, rgb: [0.1, 0.2, 0.3] },
      { pos: 0.1, mid: 0.5, rgb: [1, 0.5, 0] },
    ],
    alpha: [
      { pos: 0, mid: 0.5, a: 0.25 },
      { pos: 1, mid: 0.6, a: 1 },
    ],
  };
  const buf = genFfx(stops, 'stroke');
  assert.ok(buf.toString('latin1').includes(GS));
  assert.ok(!buf.toString('latin1').includes(GF));
  const blobs = readGradients(walkRifx(buf));
  assert.equal(blobs.length, 1);
  assert.deepEqual(blobs[0]?.stops, stops);
  const xml = gradientXml(stops).toString('utf8');
  assert.deepEqual(parsePropMap(xml), stops);
  assert.deepEqual(templatePath('fill')[3], [2, GF]);
  assert.throws(() => genFfx({ color: [], alpha: [] }, 'fill'), RangeError);
  assert.throws(() => genFfx({ color: [{ pos: NaN, mid: 0.5, rgb: [0, 0, 0] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }] }, 'fill'), RangeError);
  assert.throws(() => genFfx(stops, 'gradient' as 'fill'), TypeError);
});

test("formatFixed8 matches Python's '%.8f' (round half to even on the exact double)", () => {
  const cases: [number, string][] = [
    [1 / 512, '0.00195312'],
    [123.456789125, '123.45678913'],
    [-0, '-0.00000000'],
    [0.15, '0.15000000'],
    [5e-324, '0.00000000'],
    [1, '1.00000000'],
    [2.5e-9, '0.00000000'],
    [7.5e-9, '0.00000001'],
    [0.123456785, '0.12345678'],
    [-1e-10, '-0.00000000'],
    [1 / 3, '0.33333333'],
    [2 / 3, '0.66666667'],
    [0.05, '0.05000000'],
    [1e21, '1000000000000000000000.00000000'],
    [0.1 + 0.2, '0.30000000'],
  ];
  for (const [v, want] of cases) assert.equal(formatFixed8(v), want, String(v));
  assert.throws(() => formatFixed8(Infinity), RangeError);
});

test('presetSha identifies a stop list and paint kind', () => {
  const s = toStops(stops2(3));
  assert.equal(presetSha(s, 'fill'), presetSha(structuredClone(s), 'fill'));
  assert.notEqual(presetSha(s, 'fill'), presetSha(s, 'stroke'));
  assert.notEqual(presetSha(s, 'fill'), presetSha(toStops(stops2(4)), 'fill'));
  assert.match(presetSha(s, 'fill'), /^[0-9a-f]{64}$/);
  assert.ok(presetKey(s, 'fill').startsWith('aeb-ffx-1|fill|'));
});
