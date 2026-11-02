// L-66, the hole in L-37: lint read a time remap's key values, so ease.outBack from 0 to 89 on a nested comp of 90 sat in range while its
// curve ran to frame 97.7 and Spinner was gone from frame 23 to frame 54, with `aeb motion run`, `aeb validate` and `aeb build ae` all saying ok.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, Animated, Comp, Layer, ReportItem } from '../../src/ir/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { sampleTrack } from '../../src/shared/bounds.ts';
import { fixture, script } from './api-util.ts';

const run = (body: string): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ comp, sel }) => {
    ${body}
  });
`), fixture(), { script: 'motion/test.js' });

const rows = (doc: AeirProject): ReportItem[] => lint(doc, 'ae').filter((i) => i.code === 'PRECOMP_RUNS_OUT');
const spinner = (doc: AeirProject): Layer & { timeRemap: { keys: { t: number; v: number }[] } } => (doc.comps.find((c) => c.name === 'Home') as Comp).layers.find((l) => l.kind === 'precomp' && l.timeRemap !== undefined) as never;
const remapped = (keys: string, ease: string): string => `sel('Spinner:precomp').timeRemap.keys(${keys}, { ease: ease.${ease} });`;

test('an overshoot past the end warns at the frame it goes blank, and says how far and for how long', () => {
  const doc = run(remapped('[[0, 0], [60, 89]]', 'outBack'));
  const list = rows(doc);
  assert.equal(list.length, 1);
  const [row] = list as [ReportItem];
  assert.equal(row.level, 'warn');
  const data = row.data as { frame: number; remap: number; end: number };
  const track = spinner(doc).timeRemap as unknown as Animated<number>;
  const first = Array.from({ length: 61 }, (_, f) => f).find((f) => sampleTrack(track, f, 30) >= 90);
  assert.equal(data.frame, first);
  assert.ok(data.frame > 0 && data.frame < 30, String(data.frame));
  assert.ok(data.remap > 97 && data.remap < 98, String(data.remap));
  assert.equal(data.end, 90);
  assert.match(row.message, /keys sit inside comp Spinner, and its ease carries the curve between them to frame 97\.\d+, past the end at frame 90, so everything inside goes blank from about frame \d+ to about frame 5\d of comp Home: the last frame with a picture is 89/);
});

test('the row reaches aeb motion run too, and what the run writes is what it wrote: a warn on the report and no key touched', () => {
  const doc = run(remapped('[[0, 0], [60, 89]]', 'outBack'));
  assert.equal(doc.report.filter((i) => i.code === 'PRECOMP_RUNS_OUT').length, 1);
  assert.deepEqual(spinner(doc).timeRemap.keys.map((k) => [k.t, k.v]), [[0, 0], [60, 89]]);
  const before = JSON.stringify(doc);
  lint(doc, 'ae');
  assert.equal(JSON.stringify(doc), before, 'lint changes no IR');
});

test('an overshoot that lands on the end goes blank where the curve gets there, before the key', () => {
  const doc = run(remapped('[[0, 0], [60, 90]]', 'outBack'));
  const row = rows(doc)[0] as ReportItem;
  assert.ok((row.data as { frame: number }).frame < 30, row.message);
  assert.match(row.message, /asks for frame 90 of comp Spinner, which ends at frame 90, so everything inside goes blank from about frame \d+ of comp Home/);
});

test('a curve past the end on frames the layer does not draw has no row', () => {
  const quiet = run(remapped('[[0, 0], [60, 89]]', 'outBack'));
  spinner(quiet).outPoint = 5;
  assert.deepEqual(rows(quiet), []);
});

test('control: a curve that stays in range is quiet, overshoot or not', () => {
  assert.deepEqual(rows(run(remapped('[[0, 0], [60, 50]]', 'outBack'))), []);
  assert.deepEqual(rows(run(remapped('[[0, 0], [60, 89]]', 'outCubic'))), []);
  assert.deepEqual(rows(run(remapped('[[0, 0], [60, 89]]', 'linear'))), []);
  assert.deepEqual(rows(run("sel('Spinner:precomp').timeRemap.keys([[0, 0], [60, 89]]);")), []);
});

test('control: a hold has no curve, a key on the end keeps its text, and the last frame with a picture passes', () => {
  assert.deepEqual(rows(run("sel('Spinner:precomp').timeRemap.keys([[0, 0, ease.hold], [60, 89]]);")), []);
  const ramp = rows(run("sel('Spinner:precomp').timeRemap.keys([[0, 0], [30, 90]]);"));
  assert.equal((ramp[0]?.data as { frame: number }).frame, 30);
  assert.match(ramp[0]?.message ?? '', /asks for frame 90 of comp Spinner, which ends at frame 90, so everything inside goes blank from about frame 30 of comp Home/);
});

test('control: an elastic still bakes and warns as it did', () => {
  const doc = run(remapped('[[0, 0], [60, 89]]', 'outElastic'));
  assert.equal(rows(doc).length, 1);
  assert.match(rows(doc)[0]?.message ?? '', /asks for frame 90 of comp Spinner/);
});

// Not a remap, but the other row this stage adds to a finished document: a static Position flagged separated leaves its expression behind.
test('aeb motion run says a static Position flagged separated lost its expression, and writes the axes with none', () => {
  const scene = fixture();
  const layer = (scene.comps[0] as Comp).layers.find((l) => (l.figmaName ?? l.name) === 'Hero') as Layer;
  layer.ae.dimensionsSeparated = true;
  (layer.transform.position as { expression?: string }).expression = 'value + [10, 0]';
  const out = runScript(script("import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => {\n  sel('Hero').opacity.keys([[0, 0], [10, 100]]);\n});\n"), scene, { script: 'motion/test.js' });
  const rows = out.report.filter((i) => i.code === 'EXPRESSION_DROPPED');
  assert.equal(rows.length, 1);
  assert.match(rows[0]?.message ?? '', /the scene keeps it, the document this run writes does not/);
  assert.ok(!JSON.stringify(out.comps).includes('value + [10, 0]'));
});
