// The live probe suite replayed against the fake: each committed probe script (probes/ae-26.5-macos/scripts)
// runs unmodified in the fake, its result comes back through the same folder channel it used in AE, and the
// result is compared with what AE 26.5 recorded (probes/ae-26.5-macos/results/<probe>.json). The listed
// exceptions are the parts the fake does not reproduce, each with its reason; everything else must match
// (numbers within 1e-3 relative, Helvetica text metrics within 0.05 px).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readAepBuffer, readGradients, walkRifx } from '../../src/ae/rifx.ts';
import { FakeAe } from './host.ts';
import { REPO } from './test-helpers.ts';
import { normalizeVirtual, realToVirtual } from './vfs.ts';

const PROBES = path.join(REPO, 'probes', 'ae-26.5-macos');
const evidenceSrc = readFileSync(path.join(PROBES, 'scripts', 'evidence.jsx'), 'utf8');
const OUT_DIR = /outDir: "([^"]+)"/.exec(evidenceSrc)?.[1] as string;
const DATA_DIR = /dataDir: "([^"]+)"/.exec(evidenceSrc)?.[1] as string;

// Paths (regexes over the dotted key path) the fake does not reproduce, with the reason.
const COMMON: [RegExp, string][] = [
  [/\.elapsed_ms$|_ms$|\.png_files_at_end/, 'wall-clock timings and PNG byte sizes: the fake has a virtual clock and does not render'],
];
const KNOWN: Record<string, [RegExp, string][]> = {
  p01_channel: [
    [/\.include_fileName$/, 'the probe ran from a scratch folder; the replay runs from the repo'],
    [/\.app_activeViewer$/, 'app.activeViewer is not modeled (reads null)'],
  ],
  p02_gradients: [
    [/\.siblingRef_after_addGroup2_C\d\.g1_(group_name|contents_num|fill_mn)$/, 'ExtendScript creates the assignment target before the right side throws (null beside the *_err keys); V8 does not'],
  ],
  p03_text: [
    [/\.fonts_(families|total)$/, 'the fake installs nine faces, the probe machine 589'],
    [/\.m_(Georgia|Zapfino)_\d+\./, 'the fake measures every face with Helvetica advance widths'],
    [/\.newline\.u2028\.rectH$/, 'the U+2028 glyph is drawn by AE; the fake estimates its ink'],
  ],
  p04_ease: [],
  p06_matchnames: [],
  p07_commands: [
    [/\.convertExpression\./, 'Convert Expression to Keyframes (2639) needs expression evaluation, which the fake does not do'],
  ],
  p10_trackmatte: [],
  p11_svg: [],
  p12_misc: [],
  p16_motion: [
    [/\.a_number_channel\./, "ExtendScript's number formatting: the fake runs Node's, channelPrecision stands in for it where it matters"],
    [/\.f_text_animators\.tracking_baseline\./, 'the fake does not lay text out through an animator; p17 d_tracking is the measurement'],
    [/\.i_channel_size\./, 'wall-clock timings'],
  ],
  p17_precision: [
    [/\.a_forms\.(third|speed)\./, "ExtendScript's formatters and toSource: the fake runs Node's"],
    [/\.a_forms\.(exact_parsed_back_equal|exact_ms_per_1000|string_roundtrip_check_ms_per_1000)$/, "ExtendScript's parseFloat and timings; a_forms.exactSample is compared in full"],
    [/\.b_values(_partial)?$|\.ERROR_b_values$/, 'a slip in the probe: AE threw on a group index the fake answers; each reading is pinned in traps.test.ts'],
    [/\.d_tracking\./, 'the fake does not lay text out through an animator; the unit is pinned from these numbers in its own test below'],
    [/\.e_props\.animatorType$/, 'PropertyType enum numbers are not modeled'],
    [/\.e_props\.(before_add|after_add)\.canAddTrue$/, 'canAddProperty: the table holds 25 of the 95 addable rows, the rest are stubs nothing adds'],
    [/\.f_auto\.auto_then_continuous_false$/, 'a slip in the probe: X Rotation is hidden on a 2D layer, which the fake does not model'],
  ],
  p18_channel: [
    [/\.ramp\./, 'wall-clock timings and saved file sizes'],
  ],
  p41_identity: [
    [/\.id$|\.source$|\.sourceId$|\.firstLayerSource$/, 'ids differ in value, which no test reads: their order within a comp is compared in its own test below'],
    [/\.dirty_after_(save|open)$/, 'project.dirty reads true on the fake at all times (dirty-reads-and-writes, pending)'],
    [/\.active_after_open$|\.reopened\.time_new\.layers\.0\.posValue\.[01]$/, 'what a reopen leaves in the viewer and where it puts the playhead are not modeled, and no test reads either'],
  ],
  p19_outer_side: [
    [/\.threeD\.after_new_last\.key3_out\.[01]\.|\.twoD\.after_new_last\.key3_out\.0\./, 'a new last key turned the dropped speeds of all but the last dimension to 0 on TwoD and ThreeD: unexplained, and the bridge writes all keys at once'],
    [/\.\w+\.after_new_last\.key4_in\./, 'a new key after an eased last key reads its in side oddly (the old last key\'s in ease on spatial and COLOR, speed 0 elsewhere): unexplained, and the bridge writes all keys at once'],
    [/\.\w+\.after_new_last\.key3_outT$/, 'the fake leaves the side as written'],
  ],
};

function replay(probe: string): { got: Record<string, unknown>; want: Record<string, unknown>; fake: FakeAe } {
  const fake = new FakeAe({ pathMap: { [DATA_DIR]: path.join(PROBES, 'data') } });
  // the probes hard-code a macOS scratch path; the script sees it as a virtual path on every platform
  fake._vfs.mkdir(normalizeVirtual(OUT_DIR));
  const r = fake.run({ file: realToVirtual(path.join(PROBES, 'scripts', `${probe}.jsx`)), label: probe });
  assert.equal(r.error, null, `${probe} threw: ${r.error}`);
  assert.deepEqual(fake.log.internalErrors, []);
  const aep = fake._vfs.files().find((f) => f.path.endsWith(`/${probe}.aep`));
  assert.ok(aep, `${probe} saved no project`);
  const got = JSON.parse(readAepBuffer(aep.data).chunks[probe] as string) as Record<string, unknown>;
  const want = JSON.parse(readFileSync(existsSync(path.join(PROBES, 'results', `${probe}.json`)) ? path.join(PROBES, 'results', `${probe}.json`) : path.join(REPO, 'probes', 'results', '26.5-mac', `${probe}.json`), 'utf8')) as Record<string, unknown>;
  return { got, want, fake };
}

const NUMERIC = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/;

function compare(probe: string, got: unknown, want: unknown): string[] {
  const skip = [...COMMON, ...(KNOWN[probe] ?? [])];
  const diffs: string[] = [];
  const walk = (a: unknown, b: unknown, p: string): void => {
    if (skip.some(([re]) => re.test(p))) return;
    // p16 and p17 print numbers as strings, to get past the 15-digit String(number): same rule as a number
    if (typeof a === 'string' && typeof b === 'string' && a !== b && NUMERIC.test(a) && NUMERIC.test(b)) {
      if (Math.abs(Number(a) - Number(b)) > 1e-3 * Math.max(1, Math.abs(Number(b)))) diffs.push(`${p}: fake ${a}, AE ${b}`);
      return;
    }
    if (typeof a === 'number' && typeof b === 'number') {
      const tol = /m_Helvetica_\d+\..*(sourceRect|baselineLocs|pitch|boxTopToFirstBaseline)/.test(p) ? 0.05 : 1e-3 * Math.max(1, Math.abs(b));
      if (Math.abs(a - b) > tol) diffs.push(`${p}: fake ${a}, AE ${b}`);
      return;
    }
    if (b !== null && typeof b === 'object' && a !== null && typeof a === 'object') {
      for (const k of Object.keys(b as object)) walk((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${p}.${k}`);
      return;
    }
    // p41 prints a layer as `name#index id n`, and an id is another run's number: their order has its own test
    const text = (x: unknown): string | undefined => (probe === 'p41_identity' ? JSON.stringify(x)?.replace(/ id \d+/g, ' id N') : JSON.stringify(x));
    if (text(a) !== text(b)) diffs.push(`${p}: fake ${JSON.stringify(a)?.slice(0, 160)}, AE ${JSON.stringify(b)?.slice(0, 160)}`);
  };
  walk(got, want, probe);
  return diffs;
}

for (const probe of Object.keys(KNOWN)) {
  test(`${probe} replayed in the fake reproduces the AE 26.5 measurements`, () => {
    const { got, want } = replay(probe);
    assert.deepEqual(compare(probe, got, want), []);
  });
}

test('p41: ids stand in the same order as on AE, the one thing identity leans on, comp by comp', () => {
  const { got, want } = replay('p41_identity');
  const order = (rec: unknown): string[] => [...((rec as { layers?: { name: string; id: number }[] } | undefined)?.layers ?? [])].sort((a, b) => a.id - b.id).map((l) => l.name);
  for (const key of ['true_new', 'notviewer_new', 'single_true_new', 'cross_new', 'dup_after', 'compdup_copy']) assert.deepEqual(order(got[key]), order(want[key]), key);
});

test('Tracking Amount is px between characters at any size, and doc tracking 1/1000 em (p17 d_tracking, the numbers animatorReach rests on)', () => {
  const t = (JSON.parse(readFileSync(path.join(PROBES, 'results', 'p17_precision.json'), 'utf8')) as Record<string, Record<string, { width: number }>>)['d_tracking'] as Record<string, { width: number }>;
  const gap = (name: string, base: string): number => (((t[name] as { width: number }).width - (t[base] as { width: number }).width) / 9);
  assert.equal(gap('s100_anim100', 's100_none'), 100);
  assert.equal(gap('s50_anim100', 's50_none'), 100);
  assert.equal(gap('s100_anim10', 's100_none'), 10);
  assert.equal(gap('s100_animneg10', 's100_none'), -10);
  assert.equal(gap('s100_doc100', 's100_none'), 10);
  assert.equal(gap('s50_doc100', 's50_none'), 5);
});

test('the replays exercise the measured behaviors of 12.2 (stale references, presets, eases, roving, text, mattes, dashes)', () => {
  const p04 = replay('p04_ease').got as Record<string, Record<string, unknown>>;
  assert.equal((p04['position']?.['roving'] as { t: number }).t, 0.7);
  const p02 = replay('p02_gradients').got as Record<string, Record<string, unknown>>;
  assert.equal(p02['case_H2']?.['numLayers_after'], 3);
  const p12 = replay('p12_misc').got as Record<string, unknown>;
  assert.equal(((p12['b_dash_rows'] as Record<string, unknown>[])[3] as { set: string }).set.startsWith('ERR'), true);
});

test('p02: the stops applyPreset recorded from each probe .ffx are the Grad Colors blobs AE 26.5 saved, layer by layer', () => {
  const { fake } = replay('p02_gradients');
  const aep = fake._vfs.files().find((f) => f.path.endsWith('/p02_gradients.aep'));
  assert.ok(aep);
  const r4 = (x: number): number => Math.round(x * 1e4) / 1e4;
  const norm = (color: { pos: number; mid: number; rgb: number[] }[], alpha: { pos: number; mid: number; a: number }[]): unknown => ({
    color: color.map((c) => [r4(c.pos), r4(c.mid), ...c.rgb.map(r4)]),
    alpha: alpha.map((a) => [r4(a.pos), r4(a.mid), r4(a.a)]),
  });
  const got = new Map<string, unknown[]>();
  for (const g of readGradients(walkRifx(aep.data))) {
    if (g.stops === null || g.layer === null) continue;
    got.set(g.layer, [...(got.get(g.layer) ?? []), norm(g.stops.color, g.stops.alpha)]);
  }
  const want = JSON.parse(readFileSync(path.join(PROBES, 'results', 'p02_gradients.gradients.json'), 'utf8')) as {
    layer: string; colorStops: { pos: number; mid: number; rgb: number[] }[]; alphaStops: { pos: number; mid: number; a: number }[];
  }[];
  assert.equal(want.length, 23);
  const missing: string[] = [];
  for (const w of want) {
    const list = got.get(w.layer) ?? [];
    const exp = norm(w.colorStops, w.alphaStops);
    if (!list.some((x) => JSON.stringify(x) === JSON.stringify(exp))) missing.push(`${w.layer}: AE ${JSON.stringify(exp)}, fake ${JSON.stringify(list)}`);
  }
  assert.deepEqual(missing, []);
  // and nothing beyond what AE wrote: F0's placeholder stream and every untouched default stay unserialized
  assert.equal([...got.values()].reduce((n, l) => n + l.length, 0), want.length);
});
