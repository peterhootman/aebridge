// L-71 to L-74. After a rebase, or any re-parent, earlier in the run, the layer's place and the chains' place are no longer tied, so a default
// parentTo reads the layer. On the last tree two lines sent a group 1000 px off an 800 px comp with exit 0, because the chains stood on the
// design and the layer did not. The refusal's sentences read the layer too, a box the scene already fails is never freed, and a new chain
// that ends at no size asks. Half of this file is controls, each passing on the last tree too, and each says so.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, Comp, Layer, Vec2 } from '../../src/ir/types.ts';
import { MotionError } from '../../src/motion/errors.ts';
import { finishMotion } from '../../src/motion/finish.ts';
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

const named = (doc: AeirProject, name: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => (l.figmaName ?? l.name) === name) as Layer;
const rebases = (doc: AeirProject): number[] => doc.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').map((i) => (i.data as { at: number }).at);
const freed = (doc: AeirProject): string[] => doc.comps.flatMap((c) => c.layers).filter((l) => l.origin?.figma?.boxRebased === true).map((l) => l.figmaName ?? l.name);
const noErrors = (doc: AeirProject): void => assert.deepEqual(lint(doc, 'ae').filter((i) => i.level === 'error'), []);
const SCENE = fixture();

/** The two corners of a layer's own space in comp space at a frame, so a turn or a scale shows as well as a move. */
const place = (doc: AeirProject, name: string, f: number): number[] => {
  const layer = named(doc, name);
  const comp = doc.comps.find((c) => c.layers.includes(layer)) as Comp;
  return [[0, 0], [100, 100]].flatMap((p) => toComp(doc, comp.id, layer.id, apply(layerMatrix(layer, f, comp.fps), p as Vec2), f));
};
const fromDesign = (doc: AeirProject, name: string, f: number): number => {
  const [a, b] = [place(doc, name, f), place(SCENE, name, f)];
  return Math.max(...a.map((v, i) => Math.abs(v - (b[i] as number))));
};
const onDesign = (doc: AeirProject, name: string, frames = [0, 15, 30, 40, 89]): void => {
  for (const f of frames) assert.ok(fromDesign(doc, name, f) < 1e-6, `${name} at frame ${f} sits ${fromDesign(doc, name, f)} px off`);
};

function message(fn: () => unknown): string {
  try {
    fn();
    return '';
  } catch (e) {
    return (e as Error).message;
  }
}
const refused = (fn: () => unknown, text: RegExp): void => assert.match(message(fn), text);
const lintRefused = (fn: () => unknown, layer: string): void => {
  assert.throws(fn, (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'MOTION_LINT_FAILED', e.message);
    assert.match(e.message, new RegExp(`AABB_MISMATCH.*${layer}`));
    return true;
  });
};

const ENTERS = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 1400]], [30, [200, 400]]]); ";
const NEAR = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 600]], [30, [200, 400]]]); ";
const TURN = "const old = comp.add.null('Old'); old.rotation.keys([[0, 0], [40, 90]]); ";
const EXIT = "const ex = comp.add.null('Ex'); ex.position.keys([[0, [200, 400]], [30, [800, 400]]]); ";
const WRAP = "const wrap = comp.add.null('Wrap'); ";

test('L-71: a group held on its design at frame 0 by the line above lands there, on every frame, where the chains would have sent it off the comp', () => {
  const out = run(`${ENTERS}sel('Card').parentTo(old, { at: 0 }); sel('Card').parentTo(null);`);
  noErrors(out);
  assert.deepEqual(rebases(out), [0, 0]);
  for (const name of ['Card', 'List', 'Item 4', 'Card title']) onDesign(out, name);
});

test('L-71: a leaf went the same way with nothing to catch it: the hole open since L-10', () => {
  onDesign(run(`${ENTERS}sel('Hero').parentTo(old, { at: 0 }); sel('Hero').parentTo(null);`), 'Hero');
});

test('L-71: the line above can hold it at the far end: a quarter turn lands at frame 40', () => {
  const out = run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null);`);
  assert.deepEqual(rebases(out), [40, 40]);
  onDesign(out, 'Card');
  onDesign(out, 'Item 1');
});

test('L-71 control: a layer under a re-parented ancestor is read too, and lands where the chains said, since its chain was the one moved; a warn still says how far they go', () => {
  const out = run(`${ENTERS}sel('Card').parentTo(old, { at: 0 }); sel('Card/List/Item 1').parentTo(null);`);
  const row = out.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').at(-1);
  assert.deepEqual([(row?.data as { at: number }).at, (row?.data as { landing: number }).landing], [0, 30]);
  assert.match(row?.message as string, /At frame 30, where the chains land, it sits 1000 px from the old chain/);
  onDesign(out, 'Item 1');
});

test('L-71: on no frame the chains stop on is the layer held, so the question runs, with its own words and numbers, and each answer writes', () => {
  const body = `${NEAR}sel('Hero').parentTo(old, { at: 10 }); old.position.keys([[0, [200, 700]], [30, [200, 500]]]); `;
  const asked = message(() => run(`${body}sel('Hero').parentTo(null);`));
  assert.match(asked, /"Hero": the parent chains move to frame 30, and on no frame they stop on does it sit where the scene holds it, so nothing says whether this is an exit or an entrance/);
  assert.match(asked, /parentTo\(handle, \{ at: 0 \}\) to keep it where the old chain has it at frame 0, 166\.7 px from the design, for an exit/);
  assert.match(asked, /parentTo\(handle, \{ at: 30 \}\) to keep it where the old chain has it at frame 30, 33\.3 px from the design, for an entrance/);
  for (const at of [0, 30]) assert.equal(message(() => run(`${body}sel('Hero').parentTo(null, { at: ${at} });`)), '');
});

test('L-71: the outside-the-comp refusal runs on that path too', () => {
  const body = `${ENTERS}sel('Hero').parentTo(old, { at: 2 }); old.position.keys([[0, [200, 1500]], [30, [200, 500]]]); `;
  refused(() => run(`${body}sel('Hero').parentTo(null);`), /re-based at frame 30, where the parent chains end, it would sit outside the comp on every frame the chains key, and at frame 0 it is inside: pass parentTo\(handle, \{ at: 0 \}\)/);
});

test('L-71: two stops with the layer on neither keep L-70\'s refusal, in the layer\'s words', () => {
  const stops = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [10, [300, 400]], [20, [300, 400]], [30, [500, 400]]]); ";
  refused(() => run(`${stops}sel('Hero').parentTo(old, { at: 5 }); old.position.keys([[0, [230, 400]], [10, [330, 400]], [20, [330, 400]], [30, [530, 400]]]); sel('Hero').parentTo(null);`), /the parent chains stop on frames 10 and 30 and on none of those does it sit where the scene holds it, so no frame is clearly the landing/);
});

test('L-71: a frame that holds the layer and cannot be written holds nothing: the answer is the frame that writes, and the words say which frames they mean', () => {
  const body = "const me = sel('Hero'); me.rotation.keys([[0, 0], [30, 45]]); const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [30, [210, 400]]]); me.parentTo(old, { at: 0 }); const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [300, 500]], [30, [300, 600]]]); ctrl.scale.keys([[0, [50, 50]], [30, [100, 100]]]); ";
  refused(() => run(`${body}me.parentTo(ctrl);`), /on no frame they stop on that can be written does it sit where the scene holds it.*only one answer can be written: pass parentTo\(handle, \{ at: 30 \}\) to keep it where the old chain has it at frame 30, 10 px from the design, turned 45 degrees, for an entrance\. Frame 0 cannot be: "Hero" has keyed/);
});

test('L-71: the box check goes back on when the layer does: nothing stays free of its box', () => {
  assert.deepEqual(freed(run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null);`)), []);
  assert.deepEqual(freed(run(`${ENTERS}sel('Hero').parentTo(old, { at: 0 }); sel('Hero').parentTo(null);`)), []);
});

test('L-71 control: a frame named on the last line still frees the layer and what it carries', () => {
  const out = run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null, { at: 0 });`);
  assert.ok(freed(out).includes('Card') && freed(out).includes('List'), freed(out).join());
});

test('L-71: a flag the scene came with stays, since this run did not set it', () => {
  const doc = fixture();
  const figma = named(doc, 'Hero').origin?.figma as { boxRebased?: true };
  figma.boxRebased = true;
  const out = run(`${ENTERS}sel('Hero').parentTo(old, { at: 0 }); sel('Hero').parentTo(null);`, doc);
  onDesign(out, 'Hero');
  assert.deepEqual(freed(out), ['Hero']);
});

test('L-71: two runs agree with one where the second can read the layer, and that is a chain that holds it where it stops', () => {
  const one = run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null);`);
  const two = run("sel('Card').parentTo(null);", run(`${TURN}sel('Card').parentTo(old, { at: 40 });`));
  for (const f of [0, 40, 60]) assert.deepEqual(place(two, 'Card', f).map(Math.round), place(one, 'Card', f).map(Math.round), `frame ${f}`);
});

test('L-71 control: an exit after a static re-parent is still an exit: the frame the new chain leaves the design on, not the far end', () => {
  const out = run(`${WRAP}sel('Hero').parentTo(wrap); ${EXIT}sel('Hero').parentTo(ex);`);
  assert.deepEqual(rebases(out), [0]);
  assert.ok(fromDesign(out, 'Hero', 0) < 1e-6);
});

test('L-71 control: where two frames hold the layer the one the new chain leaves its design on wins, or the exit plays backwards', () => {
  const back = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [15, [260, 400]], [30, [200, 400]]]); sel('Hero').parentTo(old, { at: 0 }); ";
  const out = run(`${back}${EXIT}sel('Hero').parentTo(ex);`);
  assert.deepEqual(rebases(out), [0, 0]);
  assert.ok(fromDesign(out, 'Hero', 0) < 1e-6);
});

test('L-71 control: an entrance after a static re-parent is still an entrance, and a move still lands at its end', () => {
  const entrance = run(`${WRAP}sel('Hero').parentTo(wrap); const c = comp.add.null('C'); c.position.keys([[0, [-400, 400]], [30, [200, 400]]]); sel('Hero').parentTo(c);`);
  assert.deepEqual(rebases(entrance), [30]);
  assert.ok(fromDesign(entrance, 'Hero', 30) < 1e-6);
  const move = run(`${WRAP}sel('Hero').parentTo(wrap); const c = comp.add.null('C'); c.position.keys([[0, [200, 400]], [30, [200, 500]]]); sel('Hero').parentTo(c);`);
  assert.deepEqual(rebases(move), [30]);
});

test('L-71 control: a new chain that never holds the design still asks after a static re-parent, and both answers do what they say', () => {
  const body = `${WRAP}sel('Hero').parentTo(wrap); const c = comp.add.null('C'); c.position.keys([[0, [0, 0]], [30, [600, 0]]]); `;
  refused(() => run(`${body}sel('Hero').parentTo(c);`), /on no frame they stop on are they where the scene holds them.*\{ at: 0 \}\) to keep the design at frame 0, for an exit, or parentTo\(handle, \{ at: 30 \}\) to land on the design at frame 30, for an entrance/);
});

test('L-71 control: a static re-parent says nothing about a layer the script keys: the new chain decides, as it does with no such line', () => {
  const own = "const me = sel('Hero'); me.rotation.keys([[0, 0], [30, 90]]); ";
  const chain = "const c = comp.add.null('C'); c.position.keys([[0, [-400, 400]], [30, [200, 400]]]); ";
  const plain = run(`${own}${chain}me.parentTo(c);`);
  const wrapped = run(`${own}${WRAP}me.parentTo(wrap); ${chain}me.parentTo(c);`);
  assert.deepEqual(rebases(wrapped), rebases(plain));
  const never = "const me = sel('Hero'); me.position.keys([[0, [100, 100]], [30, [200, 200]]]); ";
  assert.deepEqual(rebases(run(`${never}${WRAP}me.parentTo(wrap); ${EXIT}me.parentTo(ex);`)), rebases(run(`${never}${EXIT}me.parentTo(ex);`)), 'keys that never reach the design are the script\'s too');
});

test('L-85: a layer keyed in the scene is read against what the design holds on each frame, so the line above lands it, on every frame', () => {
  const doc = fixture();
  const hero = named(doc, 'Hero');
  const [x, y] = (hero.transform.position as { k: Vec2 }).k;
  hero.transform.position = { keys: [{ t: 0, v: [x, y + 900] }, { t: 18, v: [x, y] }], owner: 'import' } as Layer['transform']['position'];
  const scene = structuredClone(doc);
  const out = run(`${ENTERS}sel('Hero').parentTo(old, { at: 0 }); sel('Hero').parentTo(null);`, doc);
  assert.deepEqual(rebases(out), [0, 0]);
  const keyed = (d: AeirProject): unknown => (named(d, 'Hero').transform.position as { keys: { t: number; v: Vec2 }[] }).keys.map((k) => [k.t, k.v]);
  assert.deepEqual(keyed(out), keyed(scene), 'where the scene has it');
  assert.equal(named(out, 'Hero').parent, undefined);
});

test('L-85: a frame past the first reads what the design holds there, and not what it holds at frame 0', () => {
  const doc = fixture();
  const hero = named(doc, 'Hero');
  const [x, y] = (hero.transform.position as { k: Vec2 }).k;
  hero.transform.position = { keys: [{ t: 0, v: [x, y + 900] }, { t: 18, v: [x, y] }], owner: 'import' } as Layer['transform']['position'];
  assert.deepEqual(rebases(run(`${ENTERS}sel('Hero').parentTo(old, { at: 30 }); sel('Hero').parentTo(null);`, doc)), [30, 30]);
});

test('L-85: a design that moves holds a place on each frame and its Figma box only one, so a layer read back onto it goes free of the box', () => {
  const doc = fixture();
  named(doc, 'Card').transform.scale = { keys: [{ t: 0, v: [100, 100] }, { t: 10, v: [100, 100] }, { t: 30, v: [50, 50] }], owner: 'import' } as Layer['transform']['scale'];
  const out = run("const old = comp.add.null('Old'); old.rotation.keys([[0, 0], [30, 45]]); const me = sel('Card/List/Item 1'); me.parentTo(old, { at: 30 }); const t = comp.add.null('T'); me.parentTo(t);", doc);
  assert.deepEqual(rebases(out).at(-1), 30);
  assert.ok(freed(out).includes('Item 1'));
  noErrors(out);
});

test('L-85 control: with no earlier line nothing is read, so a layer keyed in the scene lands with the chains and keeps its flagless document', () => {
  const doc = fixture();
  const hero = named(doc, 'Hero');
  const [x, y] = (hero.transform.position as { k: Vec2 }).k;
  hero.transform.position = { keys: [{ t: 0, v: [x, y + 900] }, { t: 18, v: [x, y] }], owner: 'import' } as Layer['transform']['position'];
  const out = run(`${ENTERS}sel('Hero').parentTo(old);`, doc);
  assert.deepEqual(rebases(out), [30]);
  assert.deepEqual(freed(out), []);
});

test('L-85 limit: over two runs the chain is keyed in the second run\'s scene, nothing cut the layer loose, and the chains still speak', () => {
  const first = run(`${ENTERS}sel('Hero').parentTo(old, { at: 0 });`);
  const out = run("sel('Hero').parentTo(null);", first);
  assert.deepEqual(rebases(out).at(-1), 30);
  assert.ok(fromDesign(out, 'Hero', 30) > 900, 'the stated limit: a leaf with the keyed chain and the flag in its scene writes at frame 30');
});

test('L-71 control: a script with one parentTo reads the chains: the same keys give what they gave', () => {
  assert.deepEqual(rebases(run(`${ENTERS}sel('Hero').parentTo(old);`)), [30]);
  assert.deepEqual(rebases(run(`${EXIT}sel('Hero').parentTo(ex);`)), [0]);
});

// L-72: L-68 read MotionState.rebased at the end of the script and freed what hung from it, so a box the scene itself fails went free
// wherever a rebase stood above it: at the design's place, a layer that joined the group after the move, through a holder that cannot change
// the number the check prints. Each of these refused on 573705b.
const wrong = (name: string): AeirProject => {
  const doc = fixture();
  const layer = named(doc, name);
  const [x, y] = (layer.transform.position as { k: Vec2 }).k;
  layer.transform.position = { k: [x + 40, y] };
  return doc;
};
const AWAY_BACK = "const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [200, 400]], [30, [800, 400]]]); sel('Card').parentTo(ctrl, { at: 0 }); sel('Card').parentTo(null, { at: 0 }); ";

test('L-89: a scene that fails its own box check refuses before the script runs, naming the layer and what to run, with no line needed', () => {
  assert.throws(() => run("sel('Fab').opacity.keys([[0, 0], [30, 100]]);", wrong('Fab')), (e: unknown) => {
    assert.ok(e instanceof MotionError, String(e));
    assert.equal(e.code, 'MOTION_LINT_FAILED');
    assert.match(e.message, /1 error\(s\) in the scene, before the script ran; first AABB_MISMATCH at \/comps\/0\/layers\/\d+: layer "Fab": .*run aeb validate <ir>/);
    assert.deepEqual(e.items.map((i) => i.code), ['AABB_MISMATCH']);
    return true;
  });
});

test('L-89: keys cannot hide a box the scene fails, and neither can a turn left on a group, nor a line that never runs', () => {
  lintRefused(() => run("sel('Fab').position.keys([[0, [100, 100]], [30, [200, 200]]]);", wrong('Fab')), 'Fab');
  lintRefused(() => run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null, { at: 0 });`, wrong('Fab')), 'Fab');
  lintRefused(() => run('', wrong('Fab')), 'Fab');
});

test('L-89 control: only an error of that code refuses: a warn on a box, and a clean scene, run as they ran', () => {
  const scene = fixture();
  const fab = named(scene, 'Fab');
  const box = fab.origin?.figma?.absoluteBoundingBox as { x: number };
  box.x += 0.2;
  assert.ok(lint(scene, 'ae').some((i) => i.code === 'AABB_MISMATCH' && i.level === 'warn'));
  assert.equal(message(() => run("sel('Fab').opacity.keys([[0, 0], [30, 100]]);", scene)), '');
  assert.equal(message(() => run("sel('Fab').opacity.keys([[0, 0], [30, 100]]);")), '');
});

test('L-72: a box the scene fails stays refused under a rebase at the design\'s place', () => {
  lintRefused(() => run(AWAY_BACK, wrong('Card title')), 'Card title');
});

test('L-72: and under a move, and on a layer that joined the moved group after it', () => {
  lintRefused(() => run("const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [200, 400]], [30, [230, 400]]]); sel('Card').parentTo(ctrl, { at: 0 }); sel('Card').parentTo(null, { at: 30 });", wrong('Card title')), 'Card title');
  lintRefused(() => run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null, { at: 40 }); sel('Fab').parentTo(sel('Card'));`, wrong('Fab')), 'Fab');
});

test('L-72: and through a precomp\'s holder', () => {
  lintRefused(() => run(`${TURN}const me = sel('Spinner:precomp'); me.parentTo(old, { at: 40 }); me.parentTo(null, { at: 40 });`, wrong('Spinner ring')), 'Spinner ring');
});

test('L-72: and on the layer parentTo moved, which L-10 frees at its line', () => {
  lintRefused(() => run(`${TURN}sel('Fab').parentTo(old, { at: 40 }); sel('Fab').parentTo(null, { at: 40 });`, wrong('Fab')), 'Fab');
});

test('L-72: the walk stops at a comp with a Figma box, as the check does, so a holder that moved cannot free a box inside one', () => {
  const finish = (doc: AeirProject): AeirProject => finishMotion(doc, [], { noSeparate: false, rebased: new Set([named(doc, 'Spinner').id]) });
  lintRefused(() => finish(wrong('Spinner ring')), 'Spinner ring');
  // control: a comp with no box of its own is read through its holder, and that walk still frees what the holder carried
  const promoted = wrong('Spinner ring');
  const inner = promoted.comps.find((c) => c.layers.includes(named(promoted, 'Spinner ring'))) as Comp;
  delete inner.origin;
  assert.deepEqual(freed(finish(promoted)), ['Spinner ring']);
});

test('L-72 control: a comp the plan made this run took the moved group\'s box as it stands, so the walk goes on through it and the carried layers write', () => {
  const out = run("const me = sel('List'); me.opacity.keys([[0, 0], [10, 100]]); const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [30, [300, 400]]]); me.parentTo(old, { at: 0 }); me.parentTo(null, { at: 30 });");
  noErrors(out);
  assert.ok(freed(out).includes('List') && freed(out).includes('Item 1'), freed(out).join());
});

test('L-72 control: a named frame still frees, on a clean scene, and what it carries goes with it', () => {
  const out = run(`${TURN}sel('Card').parentTo(old, { at: 40 }); sel('Card').parentTo(null, { at: 0 });`);
  assert.ok(freed(out).includes('Card') && freed(out).includes('Item 4'), freed(out).join());
  noErrors(out);
});

// L-73: a rebase holds the layer where the old chain has it on the frame, so "keep the design" and "land on the design" are true only where
// that is the design. The review's grid: 5,402 such sentences pasted, 2,040 ending more than 0.5 px off it at that very frame.
const OLD_FORMS = [
  "const old = comp.add.null('Old'); old.position.keys([[10, [100, 100]], [30, [0, 0]]]); old.rotation.keys([[0, -30], [40, 0]]); me.parentTo(old, { at: 20 });",
  "const old = comp.add.null('Old'); old.rotation.keys([[0, 0], [30, 45]]); me.parentTo(old, { at: 15 });",
  "const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [30, [300, 400]]]); me.parentTo(old, { at: 10 });",
  "const old = comp.add.null('Old'); old.scale.keys([[0, [50, 50]], [30, [100, 100]]]); me.parentTo(old, { at: 10 });",
];
const NEW_FORMS = [
  "const t = comp.add.null('Ctrl');",
  "const t = comp.add.null('Ctrl'); t.position.keys([[0, [0, 0]], [30, [600, 0]]]);",
  "const t = comp.add.null('Ctrl'); t.position.keys([[0, [201, 400]], [30, [201, 500]]]);",
  "const t = comp.add.null('Ctrl'); t.rotation.keys([[0, 20], [30, 90]]);",
  "const t = comp.add.null('Ctrl'); t.scale.keys([[0, [50, 50]], [30, [200, 200]]]);",
  "const t = comp.add.null('Ctrl'); t.position.keys([[0, [0, 0]], [40, [100, 0]], [60, [100, 0]], [89, [200, 0]]]);",
];
const SAYS = /\{ at: (\d+) \}\) to (?:keep the design|land on the design) at frame \d+/g;
const PLAIN = /\{ at: (\d+) \}\) to keep it where (?:the old chain has it|it stands) at frame \d+, ([\d.]+) px from the design/g;

test('L-73: on the old-chain forms no printed sentence says design where the layer ends off it, and every other prints how far', () => {
  const tally = { asked: 0, says: 0, plain: 0 };
  for (const name of ['Hero', 'Card', 'Fab', 'Item 1']) for (const old of OLD_FORMS) for (const t of NEW_FORMS) {
    const body = `const me = sel('${name}'); ${old} ${t} `;
    const asked = message(() => run(`${body}me.parentTo(t);`));
    if (!/nothing says whether this is an exit or an entrance/.test(asked)) continue;
    tally.asked++;
    for (const [, at] of asked.matchAll(SAYS)) {
      tally.says++;
      const off = fromDesign(run(`${body}me.parentTo(t, { at: ${at} });`), name, Number(at));
      assert.ok(off <= 0.5, `${name} { at: ${at} } ends ${off} px off: ${asked}`);
    }
    for (const [, at, px] of asked.matchAll(PLAIN)) {
      tally.plain++;
      assert.ok(Number(px) > 0, asked);
      assert.ok(fromDesign(run(`${body}me.parentTo(t, { at: ${at} });`), name, Number(at)) > 0.05, asked);
    }
  }
  assert.ok(tally.asked > 30 && tally.plain > 30, JSON.stringify(tally));
});

test('L-73: an old chain keyed by the script on a layer the scene put under it reads the same, with no earlier parentTo', () => {
  const card = "sel('Card').position.keys([[0, [200, 464]], [30, [200, 424]]]); ";
  const ctrl = "const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [0, 0]], [40, [100, 0]]]); ";
  const asked = message(() => run(`${card}${ctrl}sel('Card/List/Item 1').parentTo(ctrl);`));
  assert.match(asked, /\{ at: 0 \}\) to keep it where the old chain has it at frame 0, 40 px from the design, for an exit/);
  assert.match(asked, /\{ at: 40 \}\) to land on the design at frame 40, for an entrance/, 'the frame the old chain does hold it keeps its words');
});

test('L-73: an offset that is only a turn or a scale says that, and not 0 px', () => {
  const turn = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 188]]]); old.rotation.keys([[0, 0], [10, 0], [30, 90]]); ";
  const onHero = "const me = sel('Hero'); ";
  // the old chain turns about Hero's own centre, so the anchor stands still at each end and only the turn is off
  const ctrl = "const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [0, 0]], [30, [600, 0]]]); ";
  const asked = message(() => run(`${onHero}${turn}me.parentTo(old, { at: 20 }); ${ctrl}me.parentTo(ctrl);`));
  assert.match(asked, /\{ at: 0 \}\) to keep it where the old chain has it at frame 0, turned -45 degrees from the design, for an exit/);
  assert.match(asked, /\{ at: 30 \}\) to keep it where the old chain has it at frame 30, turned 45 degrees from the design, for an entrance/);
  assert.doesNotMatch(asked, /\b0 px/);
  const scale = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 188]]]); old.scale.keys([[0, [100, 100]], [30, [50, 50]]]); ";
  const shrunk = message(() => run(`${onHero}${scale}me.parentTo(old, { at: 10 }); ${ctrl}me.parentTo(ctrl);`));
  assert.match(shrunk, /at frame 0, at 120 percent of the design's scale, for an exit/);
  assert.match(shrunk, /at frame 30, at 60 percent of the design's scale, for an entrance/);
});

test('L-73: a chain keyed in the scene has a design on each frame, so the sentence reads that, though no default can', () => {
  const doc = (): AeirProject => {
    const d = fixture();
    const card = named(d, 'Card');
    const [x, y] = (card.transform.position as { k: Vec2 }).k;
    card.transform.position = { keys: [{ t: 0, v: [x, y] }, { t: 30, v: [x, y + 40] }], owner: 'import' } as Layer['transform']['position'];
    return d;
  };
  const body = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [30, [300, 400]]]); const me = sel('Card/List/Item 1'); me.parentTo(old, { at: 10 }); const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [0, 0]], [30, [600, 0]]]); ";
  const asked = message(() => run(`${body}me.parentTo(ctrl);`, doc()));
  assert.match(asked, /\{ at: 0 \}\) to keep it where the old chain has it at frame 0, [\d.]+ px from the design, for an exit/);
  assert.match(asked, /\{ at: 30 \}\) to keep it where the old chain has it at frame 30, [\d.]+ px from the design, for an entrance/);
});

test('L-92: the question reads the layer as it stands, so keys of its own show where they put it, and no sentence says design where it is not', () => {
  const own = "sel('Hero').rotation.keys([[0, 0], [30, 90]]); const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [0, 0]], [30, [600, 0]]]); ";
  refused(() => run(`${own}sel('Hero').parentTo(ctrl);`), /\{ at: 0 \}\) to keep the design at frame 0, for an exit, or parentTo\(handle, \{ at: 30 \}\) to keep it where it stands at frame 30, turned 90 degrees from the design, for an entrance/);
  const moved = "sel('Hero').position.from([0, 100], { relative: true }).to({ at: 0, dur: 20 }); const n = comp.add.null('N'); n.position.keys([[0, [100, 400]], [30, [300, 400]]]); ";
  refused(() => run(`${moved}sel('Hero').parentTo(n);`), /\{ at: 0 \}\) to keep it where it stands at frame 0, 100 px from the design, for an exit, or parentTo\(handle, \{ at: 30 \}\) to land on the design at frame 30, for an entrance/);
});

test('L-73 control: where the layer is on its design at the named frame the sentence stays word for word', () => {
  const ctrl = "const ctrl = comp.add.null('Ctrl'); ctrl.position.keys([[0, [0, 0]], [30, [600, 0]]]); ";
  refused(() => run(`${ctrl}sel('Hero').parentTo(ctrl);`), /: pass parentTo\(handle, \{ at: 0 \}\) to keep the design at frame 0, for an exit, or parentTo\(handle, \{ at: 30 \}\) to land on the design at frame 30, for an entrance \(line \d+\)$/);
});

// L-74: twoRebases answers no where a side has no size, so a new chain that ends at no size skipped the question and left a refusal that names
// neither the answer that writes nor the question.
const DIES = (position: string): string => `const n = comp.add.null('N'); n.position.keys(${position}); n.scale.keys([[0, [100, 100]], [30, [0, 0]]]); `;

test('L-74: a new chain that ends at no size names the one answer, and why the other cannot be written', () => {
  for (const keys of ['[[0, [100, 100]], [30, [100, 100]]]', '[[0, [100, 100]], [30, [150, 150]]]']) {
    refused(() => run(`${DIES(keys)}sel('Hero').parentTo(n);`), /nothing says whether this is an exit or an entrance, and only one answer can be written: pass parentTo\(handle, \{ at: 0 \}\) to keep the design at frame 0, for an exit\. Frame 30 cannot be: "N" has zero scale at frame 30 \(line \d+\)$/);
    assert.equal(message(() => run(`${DIES(keys)}sel('Hero').parentTo(n, { at: 0 });`)), '');
  }
});

test('L-74 control: a new chain that starts at no size has one answer, the landing, and keeps writing it: a null scaling up from 0 is an entrance', () => {
  const grows = "const n = comp.add.null('N'); n.position.keys([[0, [300, 500]]]); n.scale.keys([[0, [0, 0]], [20, [100, 100]]]); ";
  const out = run(`${grows}sel('Hero').parentTo(n);`);
  assert.deepEqual(rebases(out), [20]);
  assert.ok(fromDesign(out, 'Hero', 20) < 1e-6);
});

test('L-74 control: an exit from where comp.add put the null holds the design, so it asks nothing, at no size or not', () => {
  const out = run("const n = comp.add.null('N'); n.scale.keys([[0, [100, 100]], [30, [0, 0]]]); sel('Hero').parentTo(n);");
  assert.deepEqual(rebases(out), [0]);
});

test('L-87: a later line that reads the layer back onto its design ends the check above it: its warn and its free go with it', () => {
  const doc = run("const rig = comp.add.null('Rig'); sel('Card').parentTo(rig); rig.position.keys([[0, [200, 400]], [30, [800, 400]]]); const c = comp.add.null('C'); sel('Card').parentTo(c);");
  onDesign(doc, 'Card', [0]);
  assert.deepEqual(freed(doc), []);
  assert.equal(doc.report.filter((i) => /keyed further down/.test(i.message)).length, 0);
  noErrors(doc);
});

test('L-87: a { at } line reads nothing, so it ends no check above it', () => {
  const doc = run("const rig = comp.add.null('Rig'); sel('Card').parentTo(rig); rig.position.keys([[0, [200, 400]], [30, [800, 400]]]); const c = comp.add.null('C'); sel('Card').parentTo(c, { at: 0 });");
  assert.equal(doc.report.filter((i) => /keyed further down/.test(i.message)).length, 1);
});

test('L-81 control: the last line on a layer still says what a chain keyed further down cost', () => {
  const doc = run("const rig = comp.add.null('Rig'); sel('Card').parentTo(rig); rig.position.keys([[0, [200, 400]], [30, [800, 400]]]);");
  assert.equal(doc.report.filter((i) => /keyed further down/.test(i.message)).length, 1);
});
