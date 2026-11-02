// What looking at the sheets found. A sheet that is fine and a fidelity file that says so are what Claude iterates on, so each thing that made a real motion pass harder than it should be is held here: a refusal must carry
// its code, the line of the script and what to do, a misspelling must never pass in silence, and the sheet must not undercount.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, BezierPath, Layer, ReportItem, ShapeGroup } from '../../src/ir/types.ts';
import { fidelityRows } from '../../src/cli/render.ts';
import { ROOT, run, tempDir } from '../../src/cli/test-util.ts';
import { runScript } from '../../src/motion/run.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { clippedByComp } from '../../src/render/motion-rects.ts';
import { FIXTURE, fixture } from '../motion/api-util.ts';

const dirs: string[] = [];
const scratch = (): string => {
  const d = tempDir('aeb-eye-');
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const HEADER = `import { motion, ease, spring, stagger, path } from 'aeb/motion';\n`;

/** Runs a script body against the section 7 fixture; the first body line is line 4 of the file. */
function script(body: string, scene: AeirProject = fixture()): AeirProject {
  const file = path.join(scratch(), 'eye.js');
  writeFileSync(file, `${HEADER}export default motion('Home', ({ comp, sel, selAll, cue }) => {\n  comp.fps(30).duration('2s');\n${body}\n});\n`);
  return runScript(file, scene);
}

function refusal(body: string): MotionError {
  try {
    script(body);
  } catch (e) {
    assert.ok(e instanceof MotionError, String(e));
    return e;
  }
  throw new Error('the script ran');
}

test('a misspelt ease is refused at its line: it reaches the script through the boundary, not the host Proxy', () => {
  const e = refusal(`  sel('Fab').opacity.keys([[0, 0], [10, 100]], { ease: ease.outQuintic });`);
  assert.equal(e.code, 'MOTION_EASE_UNKNOWN');
  assert.match(e.message, /ease\.outQuintic does not exist/);
  assert.match(e.message, /\(line 4\)$/);
  assert.equal(refusal(`  const x = ease.outQuintic;`).code, 'MOTION_EASE_UNKNOWN');
});

test('a misspelt property names the layer, the nearest name and the line', () => {
  const e = refusal(`  sel('Fab').opacitty.keys([[0, 0], [10, 100]]);`);
  assert.equal(e.code, 'PROPERTY_NOT_ANIMATABLE');
  assert.match(e.message, /"Fab" has no "opacitty"\. Did you mean opacity\?/);
  assert.match(e.message, /\(line 4\)$/);
});

test('every API object is strict, and what the language reads on any object stays undefined', () => {
  assert.match(refusal(`  sel('Fab').fill(0).colour.keys([]);`).message, /Did you mean color\?/);
  assert.match(refusal(`  sel('Fab').position.kees([]);`).message, /Did you mean keys\?/);
  assert.match(refusal(`  selAll('Card/List/Item *').forEach(() => {});`).message, /Did you mean each\?.*It has length, each, sort, reverse/);
  assert.match(refusal(`  spring.bouncy(0.5);`).message, /spring has no "bouncy"\. Did you mean bounce\?/);
  const doc = script(`  const fab = sel('Fab');
  console.log(typeof fab.then, typeof fab.toJSON, fab.constructor, Object.getPrototypeOf(fab), Object.keys(comp).join(), JSON.stringify(ease.outCubic));`);
  const line = doc.report.find((i) => i.code === 'MOTION_CONSOLE');
  assert.equal(line?.message, `undefined undefined undefined null fps,duration,add {"kind":"penner","name":"outCubic"}`);
});

test('a bare name that lives one comp down says what to write', () => {
  const e = refusal(`  sel('Spinner dot').opacity.keys([[0, 0], [10, 100]]);`);
  assert.equal(e.code, 'SELECTOR_NO_MATCH');
  assert.match(e.message, /is in a nested comp: write sel\("Spinner\/Spinner dot"\)/);
  assert.match(e.message, /\(line 4\)$/);
  // what it says works
  assert.equal(script(`  sel("Spinner/Spinner dot").opacity.keys([[0, 0], [10, 100]]);`).report.some((i) => i.level === 'error'), false);
});

test('a role that is not one is named, and a typo still gets the closest names', () => {
  assert.match(refusal(`  sel('Fab:shapes');`).message, /:shapes is not a role \(text, image, group, shape, precomp\)/);
  assert.match(refusal(`  sel('Fabb');`).message, /closest: Fab\b/);
});

test('a verb with no at names the option, and a string where a path belongs names the helper', () => {
  for (const line of [`sel('Fab').opacity.from(0).to({ dur: 10 })`, `sel('Fab').opacity.to(50, { dur: 10 })`, `sel('Fab').position.spring({ to: [1, 1], stiffness: 100, damping: 10 })`]) {
    assert.match(refusal(`  ${line};`).message, /needs at: the frame it starts on/, line);
  }
  assert.match(refusal(`  sel('Menu').path(0).keys([[0, 'M0 0L1 1'], [10, 'M0 0L2 2']]);`).message, /Make one from SVG path data with path\('M0 0 L10 0 \.\.\.'\)/);
});

const pathOf = (doc: AeirProject, name: string): BezierPath[] => {
  const layer = doc.comps[0]?.layers.find((l) => l.name === name) as { contents: ShapeGroup[] };
  const track = (layer.contents[0]?.items[0] as unknown as { path: { keys?: { v: BezierPath }[]; k?: BezierPath } }).path;
  return track.keys !== undefined ? track.keys.map((k) => k.v) : [track.k as BezierPath];
};
const middle = (p: BezierPath): [number, number] => {
  const xs = p.v.map((q) => q[0]);
  const ys = p.v.map((q) => q[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

test('a morph ends where the target sits, says so when that is far, and { inPlace: true } stays where it stands', () => {
  // the example's Menu and Close overlap, so nothing is reported on the morph the spec names
  const near = script(`  sel('Menu').path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12 });`);
  assert.equal(near.report.some((i) => i.code === 'MORPH_TRAVELS'), false);

  const far = script(`  sel('Menu').position.keys([[0, [28, 32]], [1, [228, 232]]]);\n  sel('Menu').position.keys([[0, [228, 232]]]);\n  sel('Menu').path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12 });`);
  const travel = far.report.find((i) => i.code === 'MORPH_TRAVELS') as ReportItem;
  assert.match(travel.message, /sits 283 px away.*\{ inPlace: true \}/);

  const kept = script(`  sel('Menu').position.keys([[0, [228, 232]]]);\n  sel('Menu').path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12, inPlace: true });`);
  assert.equal(kept.report.some((i) => i.code === 'MORPH_TRAVELS'), false);
  const [a, b] = pathOf(kept, 'Menu') as [BezierPath, BezierPath];
  assert.deepEqual(middle(b), middle(a));
  assert.equal(refusal(`  sel('Menu').path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12, inPlace: 'yes' });`).code, 'MOTION_SCRIPT_INVALID');
});

test('a morph under an animated ancestor says what to do instead', () => {
  const e = refusal(`  const tri = comp.add.shape('Tri', [{ kind: 'path', id: 't', name: 'T', enabled: true, direction: 1, path: { k: path('M0 0L10 0L10 10Z') } }]);
  tri.parentTo(sel('Fab'));
  sel('Fab').position.keys([[0, [348, 748]], [10, [300, 700]]]);
  tri.path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12 });`);
  assert.equal(e.code, 'MOTION_ANIMATED_ANCESTOR', e.message);
  assert.match(e.message, /Key the layers themselves rather than a parent, or pass a value from path\('M\.\.\.'\)/);
  assert.match(e.message, /\(line 7\)$/);
});

/**
 * The section 7 fixture with Spinner's dot keyed by `keys`, and Spinner, a nested comp 40x40, with collapse off so the comp is a window.
 * Position alone moves the dot: the scene's own turn is cleared and the dot pivots on its center. With `turning` that turn stays.
 */
function orbit(keys: string, turning = false): AeirProject {
  const scene = fixture();
  if (!turning) {
    const dot = scene.comps.flatMap((c) => c.layers).find((l) => l.name === 'Spinner dot') as Layer;
    dot.transform.rotation = { k: 0 };
    dot.transform.anchor = { k: [4, 4] };
    // a scene that fails its own box check refuses before the script runs (L-89), and this dot is no longer the one Figma boxed
    delete dot.origin?.figma?.absoluteBoundingBox;
  }
  const doc = script(`  sel('Spinner/Spinner dot').position.keys(${keys});`, scene);
  for (const l of doc.comps[0]?.layers ?? []) if (l.kind === 'precomp' && l.name === 'Spinner') delete (l.ae as { collapse?: boolean }).collapse;
  return doc;
}

test('a keyed layer past the edge of a nested comp is listed with its frames; one that stays inside is not', () => {
  assert.deepEqual(clippedByComp(orbit('[[0, [20, 6]], [10, [20, 20]], [20, [20, 34]]]')), []);
  // the same keys on the dot as the scene has it: it pivots 14 px off its center and turns, so at frame 0 it hangs 12 px over the top edge
  const turning = clippedByComp(orbit('[[0, [20, 6]], [10, [20, 20]], [20, [20, 34]]]', true));
  assert.deepEqual(turning.map((c) => [c.layer.name, c.from, c.to, Math.round(c.by)]), [['Spinner dot', 0, 21, 12]], 'a turn is read as well as a move');
  const clips = clippedByComp(orbit('[[0, [20, 20]], [10, [20, 50]], [20, [20, 20]]]'));
  assert.equal(clips.length, 1);
  const clip = clips[0] as (typeof clips)[number];
  assert.equal(clip.layer.name, 'Spinner dot');
  assert.equal(clip.comp.name, 'Spinner');
  assert.deepEqual([clip.from, clip.to], [6, 14], 'the 8 px dot rises 3 px a frame, so its edge passes 40 at frame 6 and comes back at 14');
  assert.ok(Math.abs(clip.by - 14) < 0.01, String(clip.by)); // 50 + 4 - 40
});

test('what overhangs at rest, what collapses and the main comp are not cuts', () => {
  const doc = orbit('[[0, [20, -20]], [10, [20, -30]]]');
  const clip = clippedByComp(doc)[0];
  assert.ok(clip !== undefined && Math.abs(clip.by - 10) < 0.01, 'only the part past where it rests');
  const home = doc.comps[0];
  const spinner = home?.layers.find((l) => l.kind === 'precomp' && l.name === 'Spinner');
  assert.ok(spinner !== undefined);
  (spinner.ae as { collapse?: boolean }).collapse = true;
  assert.deepEqual(clippedByComp(doc), [], 'a collapsed precomp cuts nothing');
  assert.deepEqual(clippedByComp(script(`  sel('Fab').position.keys([[0, [348, 748]], [10, [800, 900]]]);`)).filter((c) => c.layer.name === 'Fab'), [], 'leaving the main comp is an exit, not a cut');
});

test('an edge the parent comp already hides cuts nothing anyone can see: the example tracks Card title past Card, which runs off Home', () => {
  const doc = script(`  sel('Card').opacity.keys([[0, 0], [18, 100]]);\n  sel('Card/Card title').text.tracking.keys([[0, 200], [20, 0]]);`);
  const card = doc.comps.find((c) => c.name === 'Card');
  assert.ok(card !== undefined && card.width > 400, 'tracking widened the promoted Card past the 400 px Home');
  assert.deepEqual(clippedByComp(doc).filter((c) => c.layer.name === 'Card title'), []);
});

test('tracked text reaches past the comp away from its alignment, and an opacity animator beside it changes nothing', () => {
  const doc = script(`  sel('Card/Card title').text.tracking.keys([[0, 4], [10, 0]]);\n  sel('Card/Card title').text.opacity.keys([[0, 0], [10, 100]]);`);
  assert.deepEqual(clippedByComp(doc).filter((c) => c.layer.name === 'Card title'), [], 'four px per glyph stays inside');
});

test('the sheet header, the CLI line and fidelity.md count the same rows', async () => {
  const d = scratch();
  mkdirSync(path.join(d, 'work'));
  const ir = path.join(d, 'work', 'scene.aeir.json');
  copyFileSync(FIXTURE, ir);
  const r = await run(['render', 'work/scene.aeir.json', '-o', 'out', '--frames', '0', '--sheet'], d);
  assert.equal(r.code, 0, r.stderr);
  const manifest = JSON.parse(readFileSync(path.join(d, 'out', 'manifest.json'), 'utf8')) as { sheet: { fidelity: number } };
  const md = readFileSync(path.join(d, 'out', 'fidelity.md'), 'utf8');
  const rows = md.split('\n').filter((l) => /^\| (loss|warn|error|info) \|/.test(l)).length;
  assert.ok(rows > 0, 'the fixture has a collapsed precomp, which a preview cannot show');
  assert.equal(manifest.sheet.fidelity, rows);
  assert.match(r.stdout + r.stderr, new RegExp(`${rows} thing\\(s\\) this preview cannot show`));
});

test('fidelityRows drops info except the line-break risk', () => {
  const at = (level: ReportItem['level'], code: string): ReportItem => ({ level, code, stage: 'render', message: code });
  const loss = at('loss', 'A');
  assert.deepEqual(fidelityRows([loss], [at('info', 'B'), at('info', 'TEXT_REFLOW_RISK'), at('warn', 'C')]).map((i) => i.code), ['A', 'TEXT_REFLOW_RISK', 'C']);
});

test('the UI Card entrance runs from a clean clone: a committed fixture, no warning, and the sheet lists no cut', async () => {
  const d = scratch();
  const imported = await run(['import', 'figma', path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'ui-card'), '--source', 'mcp', '-o', 'ui-card.aeir.json'], d);
  assert.equal(imported.code, 0, imported.stderr);
  const script = path.join(ROOT, 'test', 'motion', 'ui-card-entrance.js');
  const ran = await run(['motion', 'run', script, '--scene', 'ui-card.aeir.json', '-o', 'entrance.aeir.json'], d);
  assert.equal(ran.code, 0, ran.stderr);
  const items = JSON.parse(readFileSync(path.join(d, 'report.json'), 'utf8')) as ReportItem[];
  assert.deepEqual(items.filter((i) => i.stage === 'motion' && (i.level === 'warn' || i.level === 'error')), []);
  const doc = JSON.parse(readFileSync(path.join(d, 'entrance.aeir.json'), 'utf8')) as AeirProject;
  assert.deepEqual(clippedByComp(doc).map((c) => c.layer.name), []);
});
