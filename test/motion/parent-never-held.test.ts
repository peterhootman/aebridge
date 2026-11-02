// L-54: chains that never hold the design cannot say whether a parentTo with no `at` is an entrance or an exit. The last stop made
// sel('Hero').parentTo(ctrl), ctrl keyed [0,0] to [600,0], an exit played backwards: Hero off the comp until frame 30, one warn, gate exit 0.
// That refuses at the line and names both answers. Every chain that holds the design keeps what L-23 and L-30 give it, so half of this file
// is controls, each passing on the old tree too, and each says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, Comp, Layer, Vec2 } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { layerMatrix, toComp } from '../../src/shared/index.ts';
import { apply } from '../../src/shared/matrix.ts';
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
  const offers = namedFrames(message);
  for (const at of offers) run(`${before}sel('${child}').parentTo(${target}, { at: ${at} });`, doc());
  return offers;
}

/** Every number a message offers as an { at }, whatever it looks like: a frame that is not an integer has to be seen, to refuse. */
const namedFrames = (message: string): string[] => [...new Set([...message.matchAll(/\{ at: ([^ }]+) \}/g)].map((m) => m[1] as string))];

const shrinks = (at: number): string => `const a = comp.add.null('A'); a.scale.keys([[0, [50, 50]], [30, [0, 0]]]); sel('Hero').parentTo(a, { at: ${at} }); `;

test('an old chain that ends at no size leaves that frame no answer, so it keeps the refusal it had and offers no frame that refuses', () => {
  // keys written below the { at } leave Hero on its design on no frame read (L-71, L-83), and the chains' end speaks
  const rekeyed = `${shrinks(10)}sel('A').scale.keys([[0, [60, 60]], [30, [0, 0]]]); `;
  refused(() => run(`${rekeyed}sel('Hero').parentTo(null);`), /at frame 30 the old parent chain has zero scale/);
  refused(() => run(`${rekeyed}const b = comp.add.null('B'); sel('Hero').parentTo(b);`), /at frame 30 the old parent chain has zero scale/);
  assert.deepEqual(offersWork(rekeyed, 'null'), []);
  const moved = run(`${rekeyed}sel('Hero').parentTo(null, { at: 0 });`);
  assert.deepEqual(rebases(moved), [10, 0], 'the way out the refusal names');
});

test('L-83: the frame the line above named holds the layer, so the landing is there, whatever the chain does after it', () => {
  const out = run(`${shrinks(10)}sel('Hero').parentTo(null);`);
  assert.deepEqual(rebases(out), [10, 10]);
  assert.deepEqual(heroAt(out, 30).map(Math.round), DESIGN);
  assert.equal(hero(out).origin?.figma?.boxRebased, undefined);
});

test('L-71: a layer held on its design at frame 0 lands there, though the old chain ends at no size: nothing is left to refuse', () => {
  const out = run(`${shrinks(0)}sel('Hero').parentTo(null);`);
  assert.deepEqual(rebases(out), [0, 0]);
  assert.deepEqual(heroAt(out, 30), DESIGN);
  assert.equal(hero(out).origin?.figma?.boxRebased, undefined);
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

// L-62: a refusal asks only about what can be written. It offered frame 0 and the landing whenever each had a rebase, so of 248 offers on
// 140 plain scripts 106 refused when pasted: a keyed layer takes a translation and nothing else, a static one no shear, and a key of a
// Lottie at 12.5 printed { at: 12.5 }, which is no frame.
const code = (fn: () => unknown): string => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return (e as MotionError).code;
  }
};

const KEYED = "sel('Hero').rotation.keys([[0, 0], [30, 90]]); ";

test('neither frame writes: the refusal below speaks, which names the way out, and nothing is asked', () => {
  const body = `${CTRL}ctrl.scale.keys([[0, [50, 50]], [30, [200, 200]]]); ${KEYED}sel('Hero').parentTo(ctrl);`;
  assert.throws(() => run(body), (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'PARENT_REBASE_KEYED');
    assert.match(e.message, /has keyed position, rotation or scale, and the rebase turns or scales it: re-parent before keying, or parent to a layer that only translates/);
    return true;
  });
  assert.deepEqual(offersWork(`${CTRL}ctrl.scale.keys([[0, [50, 50]], [30, [200, 200]]]); ${KEYED}`, 'ctrl'), []);
});

test('one frame writes: the refusal names that one, says why the other cannot be written, and the one it names works', () => {
  const landing = `${CTRL}ctrl.position.keys([[0, [300, 500]], [30, [300, 600]]]); ctrl.scale.keys([[0, [100, 100]], [30, [200, 200]]]); ${KEYED}`;
  refused(() => run(`${landing}sel('Hero').parentTo(ctrl);`), /nothing says whether this is an exit or an entrance, and only one answer can be written: pass parentTo\(handle, \{ at: 0 \}\) to keep the design at frame 0, for an exit\. Frame 30 cannot be: "Hero" has keyed position, rotation or scale/);
  assert.deepEqual(offersWork(landing, 'ctrl'), ['0']);
  const start = `${CTRL}ctrl.position.keys([[0, [300, 500]], [30, [300, 600]]]); ctrl.scale.keys([[0, [200, 200]], [30, [100, 100]]]); ${KEYED}`;
  refused(() => run(`${start}sel('Hero').parentTo(ctrl);`), /only one answer can be written: pass parentTo\(handle, \{ at: 30 \}\) to keep it where it stands at frame 30, turned 90 degrees from the design, for an entrance\. Frame 0 cannot be: "Hero" has keyed/);
  assert.deepEqual(offersWork(start, 'ctrl'), ['30']);
});

test('a keyed layer whose chains only translate keeps both answers: the refusal stays as it was', () => {
  assert.deepEqual(offersWork(`${OFF}${KEYED}`, 'ctrl'), ['0', '30']);
});

/** The section 7 fixture with Hero turned, static, so a chain that scales one axis shears it. */
const turned = (): AeirProject => {
  const doc = fixture();
  hero(doc).transform.rotation = { k: 30 };
  delete (hero(doc) as { origin?: unknown }).origin;
  return doc;
};
const SHEARS = "const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [300, 500]], [30, [300, 600]]]); ";

test('a shear is no answer either, on a static layer: one frame that shears is named, and two go to the refusal below', () => {
  const one = `${SHEARS}ctrl.scale.keys([[0, [100, 100]], [30, [200, 100]]]); `;
  refused(() => run(`${one}sel('Hero').parentTo(ctrl);`, turned()), /only one answer can be written: pass parentTo\(handle, \{ at: 0 \}\).*Frame 30 cannot be: "Hero": the rebase would shear it by [\d.]+ degrees, which a layer transform cannot hold/);
  assert.deepEqual(offersWork(one, 'ctrl', 'Hero', turned), ['0']);
  const two = `${SHEARS}ctrl.scale.keys([[0, [110, 100]], [30, [200, 100]]]); `;
  assert.equal(code(() => run(`${two}sel('Hero').parentTo(ctrl);`, turned())), 'PARENT_REBASE_KEYED');
  assert.throws(() => run(`${two}sel('Hero').parentTo(ctrl);`, turned()), /would shear it by .*parent to a layer that only translates/);
  assert.deepEqual(offersWork(two, 'ctrl', 'Hero', turned), []);
});

/** Item 1 of Home rides Card, keyed in the scene on the frame a Lottie put it. */
const between = (t: number): AeirProject => {
  const doc = fixture();
  const card = home(doc).layers.find((l) => (l.figmaName ?? l.name) === 'Card') as Layer;
  const [x, y] = (card.transform.position as { k: Vec2 }).k;
  card.transform.position = { keys: [{ t: 0, v: [x, y] }, { t, v: [x + 200, y] }], owner: 'import' } as Layer['transform']['position'];
  return doc;
};

test('a landing between frames prints the first whole frame past it, and that frame works', () => {
  const body = "const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [10, 10]], [8, [20, 20]]]); ";
  const doc = (): AeirProject => between(12.5);
  refused(() => run(`${body}sel('Card/List/Item 1').parentTo(ctrl);`, doc()), /move to frame 12\.5, .*\{ at: 13 \}\) to land on the design at frame 13, for an entrance/);
  assert.deepEqual(offersWork(body, 'ctrl', 'Card/List/Item 1', doc), ['0', '13']);
  const out = run(`${body}sel('Card/List/Item 1').parentTo(ctrl, { at: 13 });`, doc());
  assert.equal((out.report.find((i) => i.code === 'PARENT_REBASE_ANIMATED')?.data as { at: number }).at, 13);
});

test('control: a landing on a whole frame prints that frame, and a key between frames that is not a question stays where it was', () => {
  const body = "const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [10, 10]], [8, [20, 20]]]); ";
  assert.deepEqual(offersWork(body, 'ctrl', 'Card/List/Item 1', () => between(12)), ['0', '12']);
  const entrance = between(12.5);
  const card = home(entrance).layers.find((l) => (l.figmaName ?? l.name) === 'Card') as Layer;
  const keys = (card.transform.position as unknown as { keys: { v: Vec2 }[] }).keys;
  [(keys[0] as { v: Vec2 }).v, (keys[1] as { v: Vec2 }).v] = [(keys[1] as { v: Vec2 }).v, (keys[0] as { v: Vec2 }).v];
  const asked = run("const ctrl = comp.add.null('Ctrl'); sel('Card/List/Item 1').parentTo(ctrl);", entrance);
  assert.deepEqual(rebases(asked), [12.5], 'a chain that ends on the design asks nothing, so nothing prints this frame');
});

// L-70: a chain that moved, held and moved again has no one landing, and its refusal said pass { at } with no test of any frame, so a keyed
// layer under a chain that scales was told to pass what every frame refuses. Frame 0 and each stop go through noRebase, as L-62's question does.
const stopsOf = (scales: [number, number, number, number]): string => {
  const keys = scales.map((s, i) => `[${i * 10}, [${s}, ${s}]]`).join(', ');
  return `const c = comp.add.null('C'); c.position.keys([[0, [300, 500]], [30, [300, 500]]]); c.scale.keys([${keys}]); `;
};
const NO_LANDING = /so no frame is clearly the landing: pass parentTo\(handle, \{ at \}\) \(line \d+\)$/;

test('L-70: two stops where frame 0 and every stop refuse: the refusal below speaks, and no frame is offered', () => {
  const body = `${KEYED}${stopsOf([50, 80, 80, 200])}`;
  assert.throws(() => run(`${body}sel('Hero').parentTo(c);`), (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'PARENT_REBASE_KEYED', e.message);
    assert.match(e.message, /has keyed position, rotation or scale, and the rebase turns or scales it: re-parent before keying, or parent to a layer that only translates/);
    return true;
  });
  for (const at of [0, 5, 10, 15, 20, 25, 30]) assert.equal(code(() => run(`${body}sel('Hero').parentTo(c, { at: ${at} });`)), 'PARENT_REBASE_KEYED', `{ at: ${at} }`);
});

test('L-70: a stop at no size is no frame to speak from: the refusal is the one with the way out, not a { at } to a frame with a size', () => {
  const body = `${KEYED}${stopsOf([50, 80, 80, 0])}`;
  assert.equal(code(() => run(`${body}sel('Hero').parentTo(c);`)), 'PARENT_REBASE_KEYED');
  const shrinks = `${KEYED}${stopsOf([0, 80, 80, 200])}`;
  assert.equal(code(() => run(`${shrinks}sel('Hero').parentTo(c);`)), 'PARENT_REBASE_KEYED');
});

test('L-70: a shear blocks a static layer the same way, and that refusal names its way out', () => {
  const body = "const c = comp.add.null('C'); c.position.keys([[0, [300, 500]], [30, [300, 500]]]); c.scale.keys([[0, [100, 50]], [10, [50, 100]], [20, [50, 100]], [30, [200, 100]]]); ";
  assert.throws(() => run(`${body}sel('Hero').parentTo(c);`, turned()), (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'PARENT_REBASE_KEYED', e.message);
    assert.match(e.message, /would shear it by .*: parent to a layer that only translates/);
    return true;
  });
});

test('L-70: where some frames write it still says pass { at }, names those, and each one works', () => {
  const body = `${KEYED}${stopsOf([50, 100, 100, 200])}`;
  refused(() => run(`${body}sel('Hero').parentTo(c);`), /the parent chains stop on frames 10 and 30 and none of those is where the scene holds them, so no frame is clearly the landing: pass parentTo\(handle, \{ at: 10 \}\), which can be written \(line \d+\)$/);
  assert.deepEqual(offersWork(body, 'c'), ['10']);
  assert.equal(code(() => run(`${body}sel('Hero').parentTo(c, { at: 0 });`)), 'PARENT_REBASE_KEYED', 'the frame it left out');
  const two = `${KEYED}${stopsOf([100, 50, 50, 100])}`;
  refused(() => run(`${two}sel('Hero').parentTo(c);`), /pass parentTo\(handle, \{ at: 0 \}\) or \{ at: 30 \}, which can be written \(line \d+\)$/);
  assert.deepEqual(offersWork(two, 'c'), ['0', '30']);
});

test('L-70 control: where frame 0 and every stop write, the refusal stays word for word', () => {
  refused(() => run(`${stopsOf([50, 80, 80, 200])}sel('Hero').parentTo(c);`), NO_LANDING);
  const moves = "const c = comp.add.null('C'); c.position.keys([[0, [0, 0]], [10, [100, 0]], [20, [100, 0]], [30, [300, 0]]]); ";
  refused(() => run(`${moves}${KEYED}sel('Hero').parentTo(c);`), NO_LANDING);
  assert.equal(code(() => run(`${moves}${KEYED}sel('Hero').parentTo(c, { at: 10 });`)), 'ok');
});

test('L-70: a stop between frames is named and tested as the first whole frame past it', () => {
  // a Lottie's keys sit between frames, and toFrames takes none of those, so the scene holds them
  const doc = (): AeirProject => {
    const out = fixture();
    const card = home(out).layers.find((l) => (l.figmaName ?? l.name) === 'Card') as Layer;
    card.transform.scale = { keys: [{ t: 0, v: [50, 50] }, { t: 10.5, v: [100, 100] }, { t: 20, v: [100, 100] }, { t: 30, v: [200, 200] }], owner: 'import' } as Layer['transform']['scale'];
    return out;
  };
  const body = "sel('Card/List/Item 1').rotation.keys([[0, 0], [30, 90]]); const c = comp.add.null('C'); c.position.keys([[0, [300, 500]], [30, [300, 500]]]); ";
  refused(() => run(`${body}sel('Card/List/Item 1').parentTo(c);`, doc()), /stop on frames 10\.5 and 30 .*pass parentTo\(handle, \{ at: 11 \}\), which can be written/);
  assert.deepEqual(offersWork(body, 'c', 'Card/List/Item 1', doc), ['11']);
});

test('L-70: on a grid of two-stop chains a frame is named exactly when it writes, and PARENT_REBASE_KEYED only where none does', () => {
  const sizes = [50, 100, 200];
  const seen = { keyed: 0, named: 0, plain: 0 };
  for (const a of sizes) for (const b of sizes) for (const d of sizes) for (const head of ['', KEYED]) {
    if (a === b || b === d) continue;
    const body = `${head}${stopsOf([a, b, b, d])}`;
    const writes = [0, 10, 30].filter((at) => code(() => run(`${body}sel('Hero').parentTo(c, { at: ${at} });`)) === 'ok').map(String);
    let error: MotionError | null = null;
    try {
      run(`${body}sel('Hero').parentTo(c);`);
    } catch (e) {
      error = e as MotionError;
    }
    const message = error?.message ?? '';
    if (writes.length === 0) {
      assert.equal(error?.code, 'PARENT_REBASE_KEYED', message);
      seen.keyed++;
    } else if (writes.length === 3) {
      assert.match(message, NO_LANDING);
      seen.plain++;
    } else {
      assert.equal(error?.code, 'MOTION_SCRIPT_INVALID', message);
      assert.deepEqual(namedFrames(message), writes, message);
      seen.named++;
    }
  }
  assert.ok(seen.keyed > 0 && seen.named > 0 && seen.plain > 0, JSON.stringify(seen));
});

const outside = (at: number): string => `const old = comp.add.null('Old'); old.position.keys([[0, [210, 410]], [30, [2000, 410]]]); sel('Hero').parentTo(old, { at: ${at} }); const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [-500, -500]], [30, [200, 400]]]); `;

test('the outside-the-comp refusal offers frame 0 only where frame 0 writes, and refuses all the same where it does not', () => {
  // Hero is on its design at frame 0 under the old chain, but no rebase can be written there, so that frame holds nothing (L-71)
  const zero = `${outside(0)}ctrl.scale.keys([[0, [0, 0]], [30, [100, 100]]]); `;
  refused(() => run(`${zero}sel('Hero').parentTo(ctrl);`), /outside the comp on every frame the chains key, and at frame 0 it is inside\. A rebase cannot be written at frame 0: "Ctrl" has zero scale at frame 0\. Name another frame with parentTo\(handle, \{ at \}\)/);
  assert.deepEqual(offersWork(zero, 'ctrl'), []);
  assert.equal(code(() => run(`${zero}sel('Hero').parentTo(ctrl, { at: 30 });`)), 'ok', 'the frame the message leaves to the script');
});

test('control: where frame 0 writes, the outside-the-comp refusal stays as it was', () => {
  // keys written below the { at } leave Hero on its design on no frame read (L-71, L-83), and the chains' end is what would leave it outside
  const held = `${outside(1)}sel('Old').position.keys([[0, [230, 410]], [30, [2000, 410]]]); ctrl.scale.keys([[0, [100, 100]], [30, [100, 100]]]); `;
  refused(() => run(`${held}sel('Hero').parentTo(ctrl);`), /outside the comp on every frame the chains key, and at frame 0 it is inside: pass parentTo\(handle, \{ at: 0 \}\) to rebase where it starts, or name the frame \(line/);
  assert.deepEqual(offersWork(held, 'ctrl'), ['0']);
});

test('a matte that goes with its layer is held to the same test', () => {
  const doc = (): AeirProject => {
    const d = fixture();
    const comp = home(d);
    const layer = hero(d);
    const matte = structuredClone(layer);
    matte.id = 'matte:hero';
    matte.name = 'Hero matte';
    matte.helperOf = layer.id;
    matte.role = 'matte';
    delete (matte as { origin?: unknown }).origin;
    matte.transform.rotation = { keys: [{ t: 0, v: 0 }, { t: 30, v: 10 }], owner: 'import' } as Layer['transform']['rotation'];
    comp.layers.splice(comp.layers.indexOf(layer), 0, matte);
    return d;
  };
  const body = `${CTRL}ctrl.position.keys([[0, [300, 500]], [30, [300, 600]]]); ctrl.scale.keys([[0, [100, 100]], [30, [200, 200]]]); `;
  refused(() => run(`${body}sel('Hero').parentTo(ctrl);`, doc()), /only one answer can be written: pass parentTo\(handle, \{ at: 0 \}\).*Frame 30 cannot be: "Hero matte" has keyed/);
  assert.deepEqual(offersWork(body, 'ctrl', 'Hero', doc), ['0']);
});

/** A grid of plain scripts, every refusal that names a frame pasted back: the verifier's, with the two scenes it found the other shapes on. */
function grid(scene: () => AeirProject, layers: [string, string][]): { refusals: number; offers: number; one: number; none: number } {
  const scales = ['', 'ctrl.scale.keys([[0, [50, 50]], [30, [200, 200]]]);', 'ctrl.scale.keys([[0, [80, 80]], [30, [120, 120]]]);', 'ctrl.scale.keys([[0, [100, 100]], [30, [200, 200]]]);', 'ctrl.scale.keys([[0, [50, 50]], [30, [100, 100]]]);', 'ctrl.scale.keys([[0, [110, 100]], [30, [200, 100]]]);'];
  const positions = ['', 'ctrl.position.keys([[0, [150, 300]], [30, [250, 500]]]);', 'ctrl.position.keys([[0, [-300, 400]], [30, [150, 400]]]);'];
  const rotations = ['', 'ctrl.rotation.keys([[0, 0], [30, 45]]);'];
  const tally = { refusals: 0, offers: 0, one: 0, none: 0 };
  for (const a of scales) for (const b of positions) for (const c of rotations) for (const [, d] of layers) {
    if (a === '' && b === '' && c === '') continue;
    const head = `${CTRL}${b} ${a} ${c} ${d} `;
    let message = '';
    try {
      run(`${head}sel('Hero').parentTo(ctrl);`, scene());
      continue;
    } catch (e) {
      message = (e as Error).message;
      if ((e as MotionError).code === 'PARENT_REBASE_KEYED') tally.none++;
    }
    const offers = namedFrames(message);
    if (offers.length === 0) continue;
    tally.refusals++;
    if (offers.length === 1) tally.one++;
    for (const at of offers) {
      tally.offers++;
      assert.equal(code(() => run(`${head}sel('Hero').parentTo(ctrl, { at: ${at} });`, scene())), 'ok', `{ at: ${at} } on ${head}\n${message}`);
    }
  }
  return tally;
}

test('on a grid of plain scripts every frame a refusal names works when pasted', () => {
  const layers: [string, string][] = [['static', ''], ['opacity', "sel('Hero').opacity.keys([[0, 0], [20, 100]]);"], ['rotation', KEYED], ['position', "sel('Hero').position.keys([[0, [200, 188]], [30, [200, 300]]]);"]];
  const plain = grid(fixture, layers);
  assert.ok(plain.refusals > 50 && plain.one > 10 && plain.none > 10, JSON.stringify(plain));
  const shears = grid(turned, layers.slice(0, 2));
  assert.ok(shears.refusals > 10, JSON.stringify(shears));
});

// L-63: a duplicate recorded a clone of itself, so a copy made after its source was keyed held those keys, designChain read it as "nothing
// says", and the exit L-54 refuses played backwards with one warn. Its design place is its source's, read from the scene or from the add.
const fab = (doc: AeirProject): Layer => home(doc).layers.find((l) => (l.figmaName ?? l.name) === 'Fab') as Layer;
const fabAt = (doc: AeirProject, f: number): Vec2 => toComp(doc, home(doc).id, fab(doc).id, (fab(doc).transform.position as { k: Vec2 }).k, f);
const LATE = "const ctrl = comp.add.null('Ctrl'); ";

test('a copy made after its source was keyed asks, as the source does and as a copy made before the keys does', () => {
  const keys = 'ctrl.position.keys([[0, [0, 0]], [30, [600, 0]]]); ';
  refused(() => run(`${LATE}${keys}sel('Hero').parentTo(ctrl);`), /\{ at: 0 \}.*\{ at: 30 \}/);
  refused(() => run(`${LATE}${keys}sel('Hero').parentTo(ctrl.duplicate('Rig B'));`), /\{ at: 0 \}.*\{ at: 30 \}/);
  refused(() => run(`${LATE}const b = ctrl.duplicate('Rig B'); ${keys}b.position.keys([[0, [0, 0]], [30, [600, 0]]]); sel('Hero').parentTo(b);`), /\{ at: 0 \}.*\{ at: 30 \}/);
});

test('a copy of a rig that holds the design is an exit, as the rig is: the design at frame 0', () => {
  const keys = 'ctrl.position.keys([[0, [200, 400]], [30, [800, 400]]]); ';
  const out = run(`${LATE}${keys}sel('Hero').parentTo(ctrl.duplicate('Rig B'));`);
  assert.deepEqual(rebases(out), [0]);
  assert.deepEqual(heroAt(out, 0), DESIGN);
  assert.deepEqual(heroAt(out, 30), [800, 188]);
});

test('the copy of a scene layer the script keyed reads the scene', () => {
  const card = "const card = sel('Card'); card.position.keys([[0, [200, 424]], [30, [200, 1424]]]); ";
  const out = run(`${card}sel('Hero').parentTo(card.duplicate('Card B'));`);
  assert.deepEqual(rebases(out), [0]);
  assert.deepEqual(heroAt(out, 0), DESIGN);
});

test('one rig used twice, once through a copy, moves both layers the same way', () => {
  const out = run(`${LATE}ctrl.position.keys([[0, [200, 400]], [30, [800, 400]]]); sel('Hero').parentTo(ctrl); sel('Fab').parentTo(ctrl.duplicate('Rig B'));`);
  assert.deepEqual(rebases(out), [0, 0]);
  const fabDesign = fabAt(run(''), 0);
  assert.deepEqual(fabAt(out, 0), fabDesign);
  assert.deepEqual(fabAt(out, 30), [fabDesign[0] + 600, fabDesign[1]]);
});

test('the line a duplicate is written on does not change the answer: d0 and d1, one line apart', () => {
  const keyed = "ctrl.position.keys([[0, [200, 400]], [30, [800, 400]]]); ";
  const late = "late.position.keys([[10, [200, 400]], [40, [800, 400]]]); ";
  const parent = "sel('Hero').parentTo(ctrl); sel('Fab').parentTo(late);";
  const before = run(`${LATE}const late = ctrl.duplicate('Rig B'); ${keyed}${late}${parent}`);
  const after = run(`${LATE}${keyed}const late = ctrl.duplicate('Rig B'); ${late}${parent}`);
  assert.deepEqual(rebases(before), [0, 0]);
  assert.deepEqual(rebases(after), [0, 0]);
  for (const f of [0, 15, 30, 89]) assert.deepEqual(fabAt(after, f), fabAt(before, f), `frame ${f}`);
});

test('control: a copy of a layer keyed in the scene stays unreadable, as L-54 rules, so the last stop stands', () => {
  const doc = fixture();
  const card = home(doc).layers.find((l) => (l.figmaName ?? l.name) === 'Card') as Layer;
  const [x, y] = (card.transform.position as { k: Vec2 }).k;
  card.transform.position = { keys: [{ t: 0, v: [x, y + 40] }, { t: 18, v: [x, y] }], owner: 'import' } as Layer['transform']['position'];
  const fabDoc = home(doc).layers.find((l) => (l.figmaName ?? l.name) === 'Fab') as Layer;
  const [fx, fy] = (fabDoc.transform.position as { k: Vec2 }).k;
  fabDoc.transform.position = { keys: [{ t: 0, v: [fx, fy + 90] }, { t: 18, v: [fx, fy] }], owner: 'import' } as Layer['transform']['position'];
  const out = run("const copy = sel('Fab').duplicate('Fab B'); sel('Card/List/Item 1').parentTo(copy);", doc);
  assert.deepEqual(rebases(out), [18], 'nothing says, so an imported entrance lands where it did');
});

test('control: a copy made before its keys reads as it did: from where it was made is the design, one pixel off is a question', () => {
  const dup = "const copy = comp.add.null('Ctrl').duplicate('Copy'); ";
  assert.deepEqual(rebases(run(`${dup}copy.position.keys([[0, [200, 400]], [30, [800, 400]]]); sel('Hero').parentTo(copy);`)), [0]);
  refused(() => run(`${dup}copy.position.keys([[0, [201, 400]], [30, [801, 400]]]); sel('Hero').parentTo(copy);`), /\{ at: 0 \}.*\{ at: 30 \}/);
});

const figmaBox = (doc: AeirProject, name: string): true | undefined => doc.comps.flatMap((c) => c.layers).find((l) => (l.figmaName ?? l.name) === name)?.origin?.figma?.boxRebased;
const noErrors = (doc: AeirProject): void => assert.deepEqual(lint(doc, 'ae').filter((i) => i.level === 'error'), [], 'aeb validate and aeb build read the document this run wrote');
const placeOf = (doc: AeirProject, name: string, f: number): number[] => {
  const layer = home(doc).layers.find((l) => (l.figmaName ?? l.name) === name) as Layer;
  return [[0, 0], [100, 100]].flatMap((p) => toComp(doc, home(doc).id, layer.id, apply(layerMatrix(layer, f, home(doc).fps), p as Vec2), f)).map((v) => Math.round(v * 1000) / 1000);
};
const TURN = "const old = comp.add.null('Old'); old.rotation.keys([[0, 0], [40, 90]]); ";

test('L-68: a frame the refusal prints on a group with children writes: its children go with it, and the box check reads them as it reads the group', () => {
  // keys written below the { at } leave Card on its design on no frame read, so the refusal asks (L-71, L-83)
  const body = "const me = sel('Card'); const old = comp.add.null('Old'); old.position.keys([[10, [100, 100]], [30, [0, 0]]]); old.rotation.keys([[0, -30], [40, 0]]); me.parentTo(old, { at: 20 }); old.position.keys([[10, [120, 100]], [30, [20, 0]]]); const ctrl = comp.add.null('Ctrl'); ";
  let message = '';
  try {
    run(`${body}me.parentTo(ctrl);`);
  } catch (e) {
    message = (e as Error).message;
  }
  assert.match(message, /\{ at: 0 \}.*\{ at: 40 \}/);
  for (const at of [0, 40]) noErrors(run(`${body}me.parentTo(ctrl, { at: ${at} });`));
});

test('L-68: a group re-based through a turn and detached with a frame named writes, and its children are the layers set free', () => {
  const out = run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null, { at: 0 });`);
  noErrors(out);
  assert.equal(figmaBox(out, 'Item 4'), true);
  assert.equal(figmaBox(out, 'List'), true);
});

test('L-71: detached with no { at } it lands on the design, the frame the layer is read there, and nothing goes free', () => {
  const out = run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null);`);
  noErrors(out);
  assert.deepEqual(rebases(out), [40, 40]);
  const scene = run('');
  for (const f of [0, 40, 60]) assert.deepEqual(placeOf(out, 'Card', f), placeOf(scene, 'Card', f), `Card at frame ${f}`);
  for (const name of ['Card', 'List', 'Item 4']) assert.equal(figmaBox(out, name), undefined, name);
});

test('L-68: a translation carries children as a turn does: the rule is the rebase and not the turn', () => {
  noErrors(run("const old = comp.add.null('Old'); old.position.keys([[0, [0, 0]], [40, [100, 50]]]); sel('Card').parentTo(old, { at: 0 }); sel('Card').parentTo(null, { at: 40 });"));
});

test('L-68: a group that is a child, and one with a single child, go the same way', () => {
  noErrors(run(`${TURN}sel('List').parentTo(old, { at: 40 }); sel('List').parentTo(null, { at: 0 });`));
  noErrors(run(`${TURN}sel('Header').parentTo(old, { at: 40 }); sel('Header').parentTo(null, { at: 0 });`));
});

test('L-68: an added null has no box to free, so the Figma layers under it are the ones set free', () => {
  const nul = "const nul = comp.add.null('N'); sel('Card').parentTo(nul); ";
  const out = run(`${nul}${TURN}nul.parentTo(old, { at: 40 }); nul.parentTo(null, { at: 0 });`);
  noErrors(out);
  assert.equal(figmaBox(out, 'Card'), true);
  noErrors(run(`${nul}const old = comp.add.null('Old'); old.position.keys([[0, [0, 0]], [40, [100, 50]]]); nul.parentTo(old, { at: 0 }); nul.parentTo(null, { at: 40 });`));
});

test('L-68: a layer that leaves a moved group keeps the place the group carried it to, so it is free of its box too', () => {
  noErrors(run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null, { at: 0 }); sel('List').parentTo(null);`));
});

test('L-68: a group the plan promoted carries the layers of its precomp, which the box check reads through the layer that holds them', () => {
  noErrors(run(`${TURN}sel('Card').opacity.keys([[0, 0], [10, 100]]); sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null, { at: 0 });`));
});

test('control: a document that passes takes no new field: under a keyed chain the box check reads nothing, so nothing is freed', () => {
  const out = run(`${TURN}sel('Card').parentTo(old, { at: 40 });`);
  assert.equal(figmaBox(out, 'Card'), true, 'the layer rebased, as L-10 says');
  assert.equal(figmaBox(out, 'Item 4'), undefined);
  assert.equal(figmaBox(out, 'List'), undefined);
});

test('control: a rebase at the design\'s place frees nothing, and its children stay checked', () => {
  const out = run("const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [200, 400]], [30, [800, 400]]]); sel('Card').parentTo(ctrl);");
  assert.equal(figmaBox(out, 'Card'), undefined);
  assert.equal(figmaBox(out, 'Item 4'), undefined);
});

test('control: a box that is wrong for another reason still refuses: only what hangs from a moved layer goes free', () => {
  const broken = (): AeirProject => {
    const doc = fixture();
    const title = home(doc).layers.find((l) => (l.figmaName ?? l.name) === 'Card title') as Layer;
    const [x, y] = (title.transform.position as { k: Vec2 }).k;
    title.transform.position = { k: [x + 40, y] };
    return doc;
  };
  const lintFailed = (e: unknown): boolean => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'MOTION_LINT_FAILED', e.message);
    assert.match(e.message, /AABB_MISMATCH.*Card title/);
    return true;
  };
  assert.throws(() => run("sel('Fab').opacity.keys([[0, 0], [10, 100]]);", broken()), lintFailed);
  assert.throws(() => run(`${TURN}sel('Hero').parentTo(old, { at: 40 }); sel('Hero').parentTo(null);`, broken()), lintFailed);
});
