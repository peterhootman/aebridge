// L-54: chains that never hold the design cannot say whether a parentTo with no `at` is an entrance or an exit. The last stop made
// sel('Hero').parentTo(ctrl), ctrl keyed [0,0] to [600,0], an exit played backwards: Hero off the comp until frame 30, one warn, gate exit 0.
// That refuses at the line and names both answers. Every chain that holds the design keeps what L-23 and L-30 give it, so half of this file
// is controls, each passing on the old tree too, and each says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AeirProject, Comp, Layer, Vec2 } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { toComp } from '../../src/shared/index.ts';
import { fixture, script } from './api-util.ts';

function run(body: string, doc: AeirProject = fixture()): AeirProject {
  return runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => {
      ${body}
    });
  `), doc, { script: 'motion/test.js' });
}

const home = (doc: AeirProject): Comp => doc.comps.find((c) => c.name === 'Home') as Comp;
const hero = (doc: AeirProject): Layer => home(doc).layers.find((l) => (l.figmaName ?? l.name) === 'Hero') as Layer;
const heroAt = (doc: AeirProject, f: number): Vec2 => toComp(doc, home(doc).id, hero(doc).id, (hero(doc).transform.position as { k: Vec2 }).k, f);
const rebases = (doc: AeirProject): number[] => doc.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').map((i) => (i.data as { at: number }).at);
const DESIGN: Vec2 = [200, 188];

function refused(fn: () => unknown, text: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'MOTION_SCRIPT_INVALID', e.message);
    assert.match(e.message, text);
    return true;
  });
}

const CTRL = "const ctrl = comp.add.null('Ctrl'); ";
const OFF = `${CTRL}ctrl.position.keys([[0, [0, 0]], [30, [600, 0]]], { ease: ease.inCubic }); `;

test('a chain that never holds the design refuses, with this script\'s frames and both answers', () => {
  refused(() => run(`${OFF}sel('Hero').parentTo(ctrl);`), /"Hero": the parent chains move to frame 30.*\{ at: 0 \}\) to keep the design at frame 0, for an exit.*\{ at: 30 \}\) to land on the design at frame 30, for an entrance \(line \d+\)/);
});

test('it refuses when the layer stays on the comp too: an offset from frame 0 is the same question', () => {
  refused(() => run(`${CTRL}ctrl.position.keys([[0, [300, 500]], [30, [300, 600]]]); sel('Hero').parentTo(ctrl);`), /\{ at: 0 \}.*\{ at: 30 \}/);
});

test('the frame it names is the script\'s landing: where a spring settles, and the last key clamped to the comp', () => {
  let message = '';
  try {
    run(`${CTRL}const end = ctrl.position.spring({ from: [0, 0], to: [100, 0], at: 0, stiffness: 200, damping: 20 }); sel('Hero').parentTo(ctrl);`);
  } catch (e) {
    message = (e as Error).message;
  }
  const named = Number(/\{ at: (\d+) \}\) to land/.exec(message)?.[1]);
  assert.ok(named > 5 && named < 90, message);
  refused(() => run(`comp.duration(30); ${CTRL}ctrl.position.keys([[0, [0, 0]], [40, [600, 0]]]); sel('Hero').parentTo(ctrl);`), /\{ at: 30 \}\) to land on the design at frame 30/);
});

test('control: each answer gives the animation it names, as an { at } always has', () => {
  const exit = run(`${OFF}sel('Hero').parentTo(ctrl, { at: 0 });`);
  assert.deepEqual(heroAt(exit, 0), DESIGN, 'the design at frame 0');
  assert.deepEqual(heroAt(exit, 30), [800, 188], 'and it leaves');
  const entrance = run(`${OFF}sel('Hero').parentTo(ctrl, { at: 30 });`);
  assert.deepEqual(heroAt(entrance, 30), DESIGN, 'the design at the landing');
  assert.deepEqual(heroAt(entrance, 0), [-400, 188], 'and it arrives');
});

test('control: a null keyed from where comp.add put it holds the design, so an exit off the comp needs no { at }', () => {
  const out = run(`${CTRL}ctrl.position.keys([[0, [200, 400]], [30, [800, 400]]]); sel('Hero').parentTo(ctrl);`);
  assert.deepEqual(rebases(out), [0]);
  assert.deepEqual(heroAt(out, 0), DESIGN);
});

test('control: the same null keyed on to where comp.add put it is an entrance', () => {
  const out = run(`${CTRL}ctrl.position.keys([[0, [-400, 400]], [30, [200, 400]]]); sel('Hero').parentTo(ctrl);`);
  assert.deepEqual(rebases(out), [30]);
  assert.deepEqual(heroAt(out, 30), DESIGN);
});

test('control: starting on the design and staying on the comp is L-23\'s move, which lands at the end and says how far frame 0 sits', () => {
  // [200, 400] is the middle of a 400 by 800 comp, so comp.add put the null there: this is the third bullet and it holds the design
  const out = run(`${CTRL}ctrl.position.keys([[0, [200, 400]], [30, [200, 500]]]); sel('Hero').parentTo(ctrl);`);
  assert.deepEqual(rebases(out), [30]);
  assert.deepEqual(heroAt(out, 30), DESIGN);
  assert.equal((out.report.find((i) => i.code === 'PARENT_REBASE_ANIMATED')?.data as { offset: number }).offset, 100);
});

test('the same shape keyed one pixel off where comp.add put it holds no design, and asks', () => {
  refused(() => run(`${CTRL}ctrl.position.keys([[0, [201, 400]], [30, [201, 500]]]); sel('Hero').parentTo(ctrl);`), /\{ at: 0 \}.*\{ at: 30 \}/);
});

test('a duplicate has a design too, where it was made: keyed from elsewhere it asks, as a null does', () => {
  const dup = "const copy = comp.add.null('Ctrl').duplicate('Copy'); ";
  refused(() => run(`${dup}copy.position.keys([[0, [0, 0]], [30, [600, 0]]]); sel('Hero').parentTo(copy);`), /\{ at: 0 \}.*\{ at: 30 \}/);
  const exit = run(`${dup}copy.position.keys([[0, [200, 400]], [30, [800, 400]]]); sel('Hero').parentTo(copy);`);
  assert.deepEqual(rebases(exit), [0], 'keyed from where it was made, and off the comp: an exit, as L-23 has it');
  assert.deepEqual(heroAt(exit, 0), DESIGN);
});

test('control: chains that do not move ask nothing, wherever they stand', () => {
  const flat = run(`${CTRL}ctrl.position.keys([[0, [50, 50]], [30, [50, 50]]]); sel('Hero').parentTo(ctrl);`);
  assert.deepEqual(heroAt(flat, 0), DESIGN);
  assert.deepEqual(heroAt(flat, 30), DESIGN);
  const placed = run(`${CTRL}ctrl.position.keys([[0, [50, 50]]]); sel('Hero').parentTo(ctrl);`);
  assert.deepEqual(heroAt(placed, 30), DESIGN);
});

test('control: two frames that write one rebase are no question: the old chain and the new one move as one', () => {
  const out = run(`const rig = comp.add.null('rig'); rig.position.keys([[0, [0, 0]], [20, [0, 1000]]]); sel('Card').position.keys([[0, [200, 424]], [20, [200, 1424]]]); sel('Card/List/Item 1').parentTo(rig);`);
  assert.deepEqual(rebases(out), [20]);
});

test('control: a frame with no rebase is no answer, so a chain that ends at no size keeps its own refusal', () => {
  refused(() => run(`${CTRL}ctrl.position.keys([[0, [0, 0]]]); ctrl.scale.keys([[0, [100, 100]], [30, [0, 0]]]); sel('Hero').parentTo(ctrl);`), /zero scale/);
});

/** Every frame a refusal names, pasted back into the same script: each has to work, or the refusal sent the script to another refusal. */
function offersWork(before: string, target: string, child = 'Hero', doc: () => AeirProject = fixture): string[] {
  let message = '';
  try {
    run(`${before}sel('${child}').parentTo(${target});`, doc());
  } catch (e) {
    message = (e as Error).message;
  }
  const offers = [...new Set([...message.matchAll(/\{ at: (\d+) \}/g)].map((m) => m[1] as string))];
  for (const at of offers) run(`${before}sel('${child}').parentTo(${target}, { at: ${at} });`, doc());
  return offers;
}

const SHRINKS = "const a = comp.add.null('A'); a.scale.keys([[0, [50, 50]], [30, [0, 0]]]); sel('Hero').parentTo(a, { at: 0 }); ";

test('an old chain that ends at no size leaves that frame no answer, so it keeps the refusal it had and offers no frame that refuses', () => {
  refused(() => run(`${SHRINKS}sel('Hero').parentTo(null);`), /at frame 30 the old parent chain has zero scale/);
  refused(() => run(`${SHRINKS}const b = comp.add.null('B'); sel('Hero').parentTo(b);`), /at frame 30 the old parent chain has zero scale/);
  assert.deepEqual(offersWork(SHRINKS, 'null'), []);
  const moved = run(`${SHRINKS}sel('Hero').parentTo(null, { at: 0 });`);
  assert.deepEqual(rebases(moved), [0, 0], 'the way out the refusal names');
});

test('an old chain that starts at no size leaves the other frame as the only answer, so nothing asks', () => {
  const grows = "const a = comp.add.null('A'); a.scale.keys([[0, [0, 0]], [30, [50, 50]]]); sel('Hero').parentTo(a, { at: 30 }); ";
  assert.deepEqual(rebases(run(`${grows}sel('Hero').parentTo(null);`)), [30, 30]);
  assert.deepEqual(offersWork(grows, 'null'), []);
});

test('a wait in chains that hold no design has the same answer: a frame with no rebase is not offered', () => {
  // both chains keyed in the scene, so nothing says where the design is, and the new one carries the layer off the comp at frame 0: L-30's question
  const scene = (shrinks: boolean): AeirProject => {
    const doc = fixture();
    const layers = (doc.comps.find((c) => c.name === 'Home') as Comp).layers;
    const named = (n: string): Layer => layers.find((l) => (l.figmaName ?? l.name) === n) as Layer;
    const end: Vec2 = shrinks ? [0, 0] : [50, 50];
    named('Card').transform.scale = { keys: [{ t: 0, v: [100, 100] }, { t: 10, v: [100, 100] }, { t: 30, v: end }], owner: 'import' } as Layer['transform']['scale'];
    const fab = named('Fab');
    const [x, y] = (fab.transform.position as { k: Vec2 }).k;
    fab.transform.position = { keys: [{ t: 0, v: [x, y + 4000] }, { t: 10, v: [x, y + 4000] }, { t: 30, v: [x, y] }], owner: 'import' } as Layer['transform']['position'];
    return doc;
  };
  refused(() => run("sel('Card/List/Item 1').parentTo(sel('Fab'));", scene(true)), /at frame 30 the old parent chain has zero scale/);
  assert.deepEqual(offersWork('', "sel('Fab')", 'Card/List/Item 1', () => scene(true)), []);
  // control: with a size at the end it is still L-30's question, and both answers work
  refused(() => run("sel('Card/List/Item 1').parentTo(sel('Fab'));", scene(false)), /hold still to frame 10 and then move once, to frame 30.*\{ at: 0 \}.*\{ at: 30 \}/);
  assert.deepEqual(offersWork('', "sel('Fab')", 'Card/List/Item 1', () => scene(false)), ['0', '30']);
});

test('control: a chain with a size on both frames offers two frames, and both work', () => {
  assert.deepEqual(offersWork(OFF, 'ctrl'), ['0', '30']);
});

test('control: where nothing says where the design is, both chains keyed in the scene, the last stop stands', () => {
  const doc = fixture();
  const layers = (doc.comps.find((c) => c.name === 'Home') as Comp).layers;
  const named = (n: string): Layer => layers.find((l) => (l.figmaName ?? l.name) === n) as Layer;
  const card = named('Card');
  const [x, y] = (card.transform.position as { k: Vec2 }).k;
  card.transform.position = { keys: [{ t: 0, v: [x, y + 40] }, { t: 18, v: [x, y] }], owner: 'import' } as Layer['transform']['position'];
  const fab = named('Fab');
  const [fx, fy] = (fab.transform.position as { k: Vec2 }).k;
  fab.transform.position = { keys: [{ t: 0, v: [fx, fy + 90] }, { t: 18, v: [fx, fy] }], owner: 'import' } as Layer['transform']['position'];
  const out = run(`sel('Card/List/Item 1').parentTo(sel('Fab'));`, doc);
  assert.deepEqual(rebases(out), [18], 'an imported entrance lands on the design, and a Figma frame shows it there');
});
