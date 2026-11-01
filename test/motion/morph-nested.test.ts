// 7.4: a morph ends where the target sits, through a precomp too (L-12), and what cannot be read refuses in the script's own words.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeirProject, BezierPath, Comp, Layer, ShapeGroup, Vec2 } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

/** The section 7 scene with Close moved into comp Spinner, whose precomp layer sits at 200,720 with anchor 20,20. */
function nested(): AeirProject {
  const doc = fixture();
  const home = doc.comps[0] as Comp;
  const spinner = doc.comps.find((c) => c.name === 'Spinner') as Comp;
  const close = home.layers.find((l) => l.name === 'Close') as Layer;
  home.layers.splice(home.layers.indexOf(close), 1);
  delete close.origin; // its Figma box is in Home, and the box check would rightly refuse the move
  spinner.layers.push(close);
  return doc;
}

const run = (body: string, scene: AeirProject): AeirProject => runScript(script(`
  import { motion, ease } from 'aeb/motion';
  export default motion('Home', ({ comp, sel }) => { const menu = sel('Menu'); ${body} });
`), scene, { script: 'motion/test.js' });

function endOf(doc: AeirProject): BezierPath {
  const menu = (doc.comps[0] as Comp).layers.find((l) => l.name === 'Menu') as Extract<Layer, { kind: 'shape' }>;
  const item = (menu.contents[0] as ShapeGroup).items[0] as { path: { keys: { v: BezierPath }[] } };
  return item.path.keys.at(-1)?.v as BezierPath;
}

const centre = (p: BezierPath): Vec2 => {
  const xs = p.v.map((q) => q[0]), ys = p.v.map((q) => q[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
};

function refused(fn: () => unknown, text: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'MOTION_SCRIPT_INVALID', e.message);
    assert.match(e.message, text);
    return true;
  });
}

test('a target in a nested comp lands through the precomp layer, 180, 700 from where the same morph lands in one comp', () => {
  const same = run("menu.path(0).morphTo(sel('Close').path(0), { at: 0, dur: 10 });", fixture());
  const across = run("menu.path(0).morphTo(sel('Spinner/Close').path(0), { at: 0, dur: 10 });", nested());
  const [a, b] = [centre(endOf(same)), centre(endOf(across))];
  assert.deepEqual([Math.round(b[0] - a[0]), Math.round(b[1] - a[1])], [180, 700]);
  assert.ok(across.report.some((i) => i.code === 'MORPH_TRAVELS'), 'it is a long way, and the report says so');
});

test('a comp nested twice has no one place: refused, never read as the same space', () => {
  const doc = nested();
  const home = doc.comps[0] as Comp;
  const spinner = home.layers.find((l) => l.kind === 'precomp') as Layer;
  home.layers.push({ ...structuredClone(spinner), id: 'fig:9:9', name: 'Spinner 2' });
  refused(() => run("menu.path(0).morphTo(sel('Spinner/Close').path(0), { at: 0, dur: 10 });", doc), /nested more than once/);
});

test('a keyed target in a nested comp at another rate is read at the same second', () => {
  const doc = nested();
  const spinner = doc.comps.find((c) => c.name === 'Spinner') as Comp;
  spinner.fps = 60;
  spinner.durationFrames = 180;
  const close = spinner.layers.find((l) => l.name === 'Close') as Layer;
  const at = (close.transform.position as { k: Vec2 }).k;
  close.transform.position = { keys: [{ t: 0, v: at, easeOut: { x: 0, y: 0 } }, { t: 20, v: [at[0] + 90, at[1]], easeIn: { x: 1, y: 1 } }] };
  const landed = run("menu.path(0).morphTo(sel('Spinner/Close').path(0), { at: 0, dur: 10 });", doc);
  const still = nested();
  const rest = run("menu.path(0).morphTo(sel('Spinner/Close').path(0), { at: 0, dur: 10 });", still);
  assert.equal(Math.round(centre(endOf(landed))[0] - centre(endOf(rest))[0]), 90, 'frame 10 at 30 is frame 20 at 60');
});

test('a morph on a layer scaling to 0 names the layer, the frame and the way out; inPlace needs no landing and works', () => {
  refused(() => run("menu.scale.keys([[0, [100, 100]], [12, [0, 0]]]); menu.path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12 });", fixture()), /"Menu" has no size at frame 12.*inPlace: true/);
  const out = run("menu.scale.keys([[0, [100, 100]], [12, [0, 0]]]); menu.path(0).morphTo(sel('Close').path(0), { at: 0, dur: 12, inPlace: true });", fixture());
  assert.equal(endOf(out).v.length, 12);
});

test('a chain of morphs that raises the vertex count names the rule, not the lint row', () => {
  const pts = (n: number): string => Array.from({ length: n }, (_, i) => `${i === 0 ? 'M' : 'L'}${(10 * Math.cos((i * 2 * Math.PI) / n)).toFixed(3)} ${(10 * Math.sin((i * 2 * Math.PI) / n)).toFixed(3)}`).join(' ') + ' Z';
  const body = `menu.path(0).morphTo(path(${JSON.stringify(pts(14))}), { at: 0, dur: 10 }); menu.path(0).morphTo(path(${JSON.stringify(pts(20))}), { at: 20, dur: 10 });`;
  const file = script(`import { motion, path } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { const menu = sel('Menu'); ${body} });`);
  refused(() => runScript(file, fixture(), { script: 'motion/test.js' }), /needs 20 vertices.*write the one with the most vertices first/);
});
