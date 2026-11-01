// parentTo's default frame (ruling L-23, replacing L-10's last key): an exit on the parent must not take its children off the comp
// or leave them frozen at the parent's scale on every frame, and a chain with no one landing is a question for the script.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { lint } from '../../src/ir/index.ts';
import type { Comp, Layer, Vec2 } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { runScript } from '../../src/motion/run.ts';
import { layerMatrix, toComp } from '../../src/shared/index.ts';
import { multiply } from '../../src/shared/matrix.ts';
import { EXAMPLE_JS, fixture, script } from './api-util.ts';

const CARD = "const card = sel('Card');";

function run(body: string): ReturnType<typeof runScript> {
  return runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ comp, sel, selAll }) => {
      ${CARD}
      ${body}
    });
  `), fixture(), { script: 'motion/test.js' });
}

const home = (doc: ReturnType<typeof runScript>): Comp => doc.comps.find((c) => c.name === 'Home') as Comp;
const item = (doc: ReturnType<typeof runScript>, n: number): Layer => home(doc).layers.find((l) => (l.figmaName ?? l.name) === `Item ${n}`) as Layer;
const place = (doc: ReturnType<typeof runScript>, n: number): Vec2 => toComp(doc, home(doc).id, item(doc, n).id, (item(doc, n).transform.position as { k: Vec2 }).k, 0);
const rebaseAt = (doc: ReturnType<typeof runScript>): number[] => doc.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').map((i) => (i.data as { at: number }).at);
const REPARENT = "selAll('Card/List/Item *').each((it) => it.parentTo(comp.add.null('ctrl')));";

function refused(fn: () => unknown, text: RegExp): void {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'MOTION_SCRIPT_INVALID', e.message);
    assert.match(e.message, text);
    return true;
  });
}

test('the verbatim example plus one exit line keeps its items where the design has them, on the frame the entrance lands', () => {
  const body = readFileSync(EXAMPLE_JS, 'utf8');
  const line = "  card.opacity.keys([[0, 0], [18, 100]], { ease: ease.outCubic });\n";
  assert.ok(body.includes(line));
  const out = runScript(script(body.replace(line, `${line}  card.position.to([200, 1200], { at: 48, dur: 12, ease: ease.inCubic });\n`)), fixture(), { script: 'motion/test.js' });
  assert.deepEqual(place(out, 1), [200, 384], 'L-10 left it at 200,1160 in an 800 px comp');
  assert.deepEqual(place(out, 4), [200, 528]);
  assert.deepEqual(rebaseAt(out), [18, 18, 18, 18]);
});

test('an entrance with no exit still lands on its last key, which is the design too', () => {
  const out = run(`card.position.from([0, 40], { relative: true }).to({ at: 0, dur: 18 }); ${REPARENT}`);
  assert.deepEqual(rebaseAt(out), [18, 18, 18, 18]);
  assert.deepEqual(place(out, 1), [200, 384]);
});

test('an exit alone rebases where the design holds the chain, with no { at }', () => {
  const held = run(`card.position.to([200, 1200], { at: 48, dur: 12, ease: ease.inCubic }); ${REPARENT}`);
  assert.deepEqual(rebaseAt(held), [0, 0, 0, 0]);
  assert.deepEqual(place(held, 1), [200, 384]);
  // the same exit with nothing held before it: the shape cannot tell it from a move, and the comp can
  const straight = run(`card.position.keys([[0, [200, 424]], [60, [200, 1200]]]); ${REPARENT}`);
  assert.deepEqual(rebaseAt(straight), [0, 0, 0, 0]);
  assert.deepEqual(place(straight, 4), [200, 528]);
});

test('a move that stays in the comp keeps the last key: the children land with the chain (L-10 stands)', () => {
  const out = run(`card.position.to([200, 300], { at: 0, dur: 18, ease: ease.outQuint }); ${REPARENT}`);
  assert.deepEqual(rebaseAt(out), [18, 18, 18, 18]);
  assert.deepEqual(place(out, 1), [200, 260]);
});

test('a parent scaling out leaves its static child at its own size: 0 no longer hides it for the whole comp', () => {
  const gone = run(`card.scale.keys([[30, [100, 100]], [50, [0, 0]]]); ${REPARENT}`);
  assert.deepEqual(item(gone, 1).transform.scale, { k: [100, 100] });
  assert.deepEqual(item(gone, 4).transform.scale, { k: [100, 100] });
  const half = run(`card.scale.keys([[30, [100, 100]], [50, [50, 50]]]); ${REPARENT}`);
  assert.deepEqual(item(half, 1).transform.scale, { k: [100, 100] });
  const flip = run(`card.scale.keys([[0, [100, 100]], [20, [-100, 100]]]); ${REPARENT}`);
  assert.deepEqual(item(flip, 1).transform.scale, { k: [100, 100] });
});

test('an { at } on a frame where the chain has no size refuses, naming the option, and a frozen scale or turn is said in numbers', () => {
  refused(() => run(`card.scale.keys([[30, [100, 100]], [50, [0, 0]]]); sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'), { at: 50 });`), /zero scale.*\{ at \}/);
  const half = run(`card.scale.keys([[30, [100, 100]], [50, [50, 50]]]); sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'), { at: 50 });`);
  const row = half.report.find((i) => i.code === 'PARENT_REBASE_ANIMATED');
  assert.match(row?.message ?? '', /keeps a scale of 50, 50 percent on every frame, where the chains at frame 0 read 100, 100 percent/);
  const turned = run(`card.rotation.keys([[30, 0], [50, 30]]); sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'), { at: 50 });`);
  assert.match(turned.report.find((i) => i.code === 'PARENT_REBASE_ANIMATED')?.message ?? '', /a turn of 30 degrees/);
});

test('a chain that stops twice, neither time at the design, has no landing: { at } answers it', () => {
  refused(() => run(`card.position.keys([[0, [200, 500]], [10, [200, 300]], [40, [200, 300]], [50, [200, 200]]]); sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'));`), /stop on frames 10 and 50.*\{ at \}/);
  const named = run(`card.position.keys([[0, [200, 500]], [10, [200, 300]], [40, [200, 300]], [50, [200, 200]]]); sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'), { at: 10 });`);
  assert.deepEqual(rebaseAt(named), [10]);
});

test('a landing that takes the layer off the comp, with the design nowhere on the chain, refuses', () => {
  refused(() => run(`card.position.keys([[0, [200, 430]], [60, [200, 2000]]]); sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'));`), /outside the comp on every frame.*\{ at: 0 \}/);
});

test('a spring on the chain reads as one stop: its settling samples are no hold', () => {
  const out = run(`const end = card.position.spring({ from: [200, 500], to: [200, 424], at: 0, stiffness: 120, damping: 12 }); card.position.to([200, 300], { at: end + 5, dur: 5 }); sel('Card/List/Item 1').parentTo(comp.add.null('ctrl'));`);
  assert.deepEqual(place(out, 1), [200, 384], 'the spring lands on the design, then the chain moves on');
});

test('the new parent counts: a null added at rest, entering and leaving, is read at the place it was added', () => {
  const out = run(`
    const ctrl = comp.add.null('ctrl');
    ctrl.position.from([0, 100], { relative: true }).to({ at: 0, dur: 10 });
    ctrl.position.to([200, 2000], { at: 40, dur: 10 });
    sel('Fab').parentTo(ctrl);
  `);
  const fab = home(out).layers.find((l) => l.name === 'Fab') as Layer;
  assert.deepEqual(rebaseAt(out), [10]);
  assert.deepEqual(toComp(out, home(out).id, fab.id, (fab.transform.position as { k: Vec2 }).k, 10), [348, 748]);
});

test('at the design place the Figma box still holds, so the box check stays on and can refuse a wrong rebase', () => {
  const out = run(`card.position.from([0, 40], { relative: true }).to({ at: 0, dur: 18 }); card.position.to([200, 1200], { at: 48, dur: 12 }); ${REPARENT}`);
  assert.equal(item(out, 1).origin?.figma?.boxRebased, undefined);
  assert.deepEqual(lint(out, 'ae').filter((i) => i.code === 'AABB_MISMATCH'), []);
  const moved = run(`card.position.to([200, 300], { at: 0, dur: 18 }); ${REPARENT}`);
  assert.equal(item(moved, 1).origin?.figma?.boxRebased, true, 'away from the design it is free of it, as L-10 says');
});

// a new parent that leaves: the old chain is static, so the layer reads inside the comp on every frame under it, and only a reading
// of the layer as the rebase leaves it tells the exit from the same keys played backwards
const RIG = "const rig = comp.add.null('rig'); ";
const compY = (doc: ReturnType<typeof runScript>, n: number, f: number): number => {
  const l = item(doc, n), c = home(doc);
  let m = layerMatrix(l, f, c.fps);
  for (let p = c.layers.find((x) => x.id === l.parent); p !== undefined; p = c.layers.find((x) => x.id === p?.parent)) m = multiply(layerMatrix(p, f, c.fps), m);
  return m[1][2];
};

test('an exit keyed on a new rig before parentTo plays forwards: the child is on the design until the rig leaves, whatever the line order', () => {
  const free = "const it = sel('Card/List/Item 1'); it.parentTo(null); ";
  const design = compY(run(free), 1, 0);
  const keys = `rig.position.keys([[40, [200, 400]], [55, [200, 1400]]], { ease: ease.inCubic }); `;
  const before = run(`${free}${RIG}${keys}it.parentTo(rig);`);
  assert.deepEqual(rebaseAt(before), [0], 'at the rig\'s far end the child starts 1000 px off the comp and flies in');
  assert.equal(compY(before, 1, 0), design);
  assert.equal(compY(before, 1, 40), design);
  assert.equal(compY(before, 1, 55), design + 1000);
  const after = run(`${free}${RIG}it.parentTo(rig); ${keys}`);
  assert.equal(compY(after, 1, 40), design);
  assert.equal(compY(after, 1, 55), design + 1000);
});

test('the same exit through a rig three levels up, and through to() and spring() on the rig', () => {
  const free = "const it = sel('Card/List/Item 1'); it.parentTo(null); ";
  const design = compY(run(free), 1, 0);
  const deep = run(`${free}${RIG}const mid = comp.add.null('mid', { parent: rig }); const low = comp.add.null('low', { parent: mid }); rig.position.keys([[40, [200, 400]], [55, [200, 1400]]]); it.parentTo(low);`);
  assert.deepEqual(rebaseAt(deep), [0]);
  assert.equal(compY(deep, 1, 40), design);
  assert.equal(compY(deep, 1, 55), design + 1000);
  const to = run(`${free}${RIG}rig.position.to([200, 1400], { at: 40, dur: 15 }); it.parentTo(rig);`);
  assert.deepEqual(rebaseAt(to), [0]);
  assert.equal(compY(to, 1, 0), design);
  const sprung = run(`${free}${RIG}rig.position.spring({ to: [200, 1400], at: 30, stiffness: 200, damping: 30 }); it.parentTo(rig);`);
  assert.deepEqual(rebaseAt(sprung), [0]);
  assert.equal(compY(sprung, 1, 0), design);
});

test('a rig that moves and keeps the child on the comp stays a move, and an exit on the old chain still reads as one', () => {
  const free = "const it = sel('Card/List/Item 1'); it.parentTo(null); ";
  const nudge = run(`${free}${RIG}rig.position.keys([[10, [200, 400]], [30, [230, 400]]]); it.parentTo(rig);`);
  assert.deepEqual(rebaseAt(nudge), [30], 'L-10 stands for a move');
  const held = run(`card.position.to([200, 1200], { at: 48, dur: 12, ease: ease.inCubic }); ${REPARENT}`);
  assert.deepEqual(rebaseAt(held), [0, 0, 0, 0]);
});

test('a rig that holds no design, waits and then moves once refuses: late entrance or exit is the script\'s to say', () => {
  const free = "const it = sel('Card/List/Item 1'); it.parentTo(null); ";
  const keys = "rig.position.keys([[40, [0, 0]], [55, [0, 1000]]]); ";
  refused(() => run(`${free}${RIG}${keys}it.parentTo(rig);`), /hold still to frame 40.*\{ at: 0 \}.*\{ at: 55 \}/);
  const exit = run(`${free}${RIG}${keys}it.parentTo(rig, { at: 0 });`);
  const design = compY(run(free), 1, 0);
  assert.equal(compY(exit, 1, 0), design);
  assert.equal(compY(exit, 1, 55), design + 1000);
  // L-54 takes these two as well, which L-23 read as an entrance and L-30 as no question: the same keys are the other animation
  refused(() => run(`${free}${RIG}rig.position.keys([[0, [0, 1000]], [20, [0, 0]]]); it.parentTo(rig);`), /\{ at: 0 \}.*\{ at: 20 \}/);
  refused(() => run(`${free}${RIG}rig.position.keys([[40, [0, 0]], [55, [0, 30]]]); it.parentTo(rig);`), /hold still to frame 40.*\{ at: 0 \}.*\{ at: 55 \}/);
});

test('the refusal reads the layer as the rebase leaves it: a new parent that brings it back in is not outside on every frame', () => {
  const body = `const rig = comp.add.null('rig'); rig.position.keys([[0, [0, 0]], [20, [0, 1000]]]); card.position.keys([[0, [200, 424]], [20, [200, 1424]]]); sel('Card/List/Item 1').parentTo(rig);`;
  const out = run(body);
  assert.deepEqual(rebaseAt(out), [20]);
  assert.equal(compY(out, 1, 20) - compY(out, 1, 0), 1000);
});

test('a group on an entering rig, then faded: the promoted comp takes no box from frame 0 of the rig', () => {
  const body = `const rig = comp.add.null('rig'); rig.position.keys([[0, [200, 440]], [20, [200, 400]]], { ease: ease.outCubic }); card.parentTo(rig); card.opacity.keys([[30, 100], [50, 0]]);`;
  const out = run(body);
  assert.deepEqual(rebaseAt(out), [20]);
  assert.equal(out.comps.length > 1, true, 'the fade promoted Card');
  const lintErrors = lint(out).filter((i) => i.level === 'error');
  assert.deepEqual(lintErrors.map((i) => i.code), [], 'a keyed chain says where it is at no one frame, so the box stays unchecked');
  assert.ok(lint(out).some((i) => i.code === 'AABB_UNCHECKED'));
  // the box is off only for a keyed chain: the same fade with no rig keeps it, and a wrong rebase there still refuses
  const still = run(`card.opacity.keys([[30, 100], [50, 0]]);`);
  assert.deepEqual(lint(still).filter((i) => i.level === 'error').map((i) => i.code), []);
  const promoted = still.comps.find((c) => c.layers.some((l) => (l.figmaName ?? l.name) === 'List'));
  assert.ok(promoted?.origin?.figma?.absoluteBoundingBox, 'a static chain keeps the box of the promoted comp');
});

test('a null hung on a layer that leaves, and a child on that null: a null has no box, so it reads as the point it sits on', () => {
  const free = "const it = sel('Card/List/Item 1'); it.parentTo(null); ";
  const design = compY(run(free), 1, 0);
  const out = run(`${free}card.position.keys([[40, [200, 424]], [55, [200, 1424]]]); const r = comp.add.null('r'); r.parentTo(card); it.parentTo(r);`);
  assert.deepEqual(rebaseAt(out), [0, 0, 0], 'each on the design\'s frame: the null, its child, and the child leaving Card');
  assert.equal(compY(out, 1, 0), design);
  assert.equal(compY(out, 1, 40), design);
  assert.equal(compY(out, 1, 55), design + 1000);
  // a null at the comp's corner, on the edge, is on the comp: a rig placed at the origin moves like any other
  const corner = run(`${free}const rig = comp.add.null('rig'); rig.position.keys([[0, [200, 400]], [20, [0, 0]]]); it.parentTo(rig);`);
  assert.deepEqual(rebaseAt(corner).length, 1);
});
