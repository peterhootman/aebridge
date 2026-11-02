// Clauses of L-12 to L-17 that held only because nobody broke them: each of these ran 577 tests green with the clause mutated out.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeirProject, BezierPath, Comp, Layer, ShapeGroup } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

const run = (body: string, scene: AeirProject = fixture()): AeirProject => runScript(script(`
  import { motion, ease, spring } from 'aeb/motion';
  export default motion('Home', ({ comp, sel }) => { ${body} });
`), scene, { script: 'motion/test.js' });

const fab = (d: AeirProject): Layer => (d.comps[0] as Comp).layers.find((l) => l.name === 'Fab') as Layer;

function refused(fn: () => unknown, code: string, text: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, code, e.message);
    assert.match(e.message, text);
    return true;
  });
}

test('L-17, through the verb: a spring at frame 10 of a 0 to 100 track starts at 50, where the layer is', () => {
  const out = run("const r = sel('Fab').rotation; r.keys([[0, 0], [20, 100]]); r.spring({ to: 200, at: 10, stiffness: 180, damping: 14 });");
  const track = fab(out).transform.rotation as { keys: { t: number; v: number }[]; authored?: { from: number } };
  assert.equal(track.keys.find((k) => k.t === 10)?.v, 50);
  assert.equal(track.authored?.from ?? (track as unknown as { baked: { source: { runs: { authored: { from: number } }[] } } }).baked.source.runs[0]?.authored.from, 50);
});

test('L-13: no warn on the third element of Scale, which the IR does not hold', () => {
  const out = run("sel('Fab').scale.keys([[0, [100, 100]], [10, [150, 150]]], { ease: ease.ae(0, 33, 300, 50) });");
  assert.deepEqual(out.report.filter((i) => i.code === 'EASE_AE_FLAT_DIMENSION'), []);
});

test('L-12: a keyed group inside the source is read at the landing too', () => {
  const keyed = fixture();
  const stat = fixture();
  const group = (d: AeirProject): ShapeGroup => ((d.comps[0] as Comp).layers.find((l) => l.name === 'Menu') as Extract<Layer, { kind: 'shape' }>).contents[0] as ShapeGroup;
  group(keyed).transform.position = { keys: [{ t: 0, v: [0, 0], easeOut: { x: 0, y: 0 } }, { t: 10, v: [50, 0], easeIn: { x: 1, y: 1 } }] };
  group(stat).transform.position = { k: [50, 0] };
  // a scene that fails its own box check refuses before the script runs (L-89), and this Menu is no longer the one Figma boxed
  delete (stat.comps[0] as Comp).layers.find((l) => l.name === 'Menu')?.origin?.figma?.absoluteBoundingBox;
  const end = (d: AeirProject): BezierPath => (group(d).items[0] as unknown as { path: { keys: { v: BezierPath }[] } }).path.keys.at(-1)?.v as BezierPath;
  const line = "sel('Menu').path(0).morphTo(sel('Close').path(0), { at: 0, dur: 10 });";
  assert.deepEqual(end(run(line, keyed)).v, end(run(line, stat)).v);
});

test('L-16: every is checked on keys, and reaches a spring written through from().to()', () => {
  refused(() => run("sel('Fab').rotation.keys([[0, 0], [10, 90]], { every: 3 });"), 'MOTION_SCRIPT_INVALID', /every is 1 or 2, got 3/);
  const out = run("sel('Fab').rotation.from(0).to(90, { at: 0, ease: spring({ stiffness: 100, damping: 10 }), every: 2 });");
  const frames = (fab(out).transform.rotation as { keys: { t: number }[] }).keys.map((k) => k.t);
  assert.deepEqual(frames.slice(0, 4), [0, 2, 4, 6]);
});

test('L-16: an option argument that is no object refuses, on keys as on to', () => {
  refused(() => run("sel('Fab').rotation.keys([[0, 0], [10, 90]], 5);"), 'MOTION_SCRIPT_INVALID', /takes an options object, got 5/);
  refused(() => run("sel('Fab').position.from([0, 0], 'relative');"), 'MOTION_SCRIPT_INVALID', /takes an options object, got "relative"/);
  // undefined is no option at all, and passes
  const out = run("sel('Fab').rotation.keys([[0, 0], [10, 90]], undefined);");
  assert.equal((fab(out).transform.rotation as { keys: { t: number }[] }).keys.length, 2);
});
