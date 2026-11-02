// L-82 to L-88, L-92 and L-93. What a default after an earlier line reads, what a line checks at the script's end, and what a refusal says.
// Each block opens on the review's script, and a control beside it says what stays: the picture and the exit status, in L-92's words where a
// sentence moved with it.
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

const named = (doc: AeirProject, name: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => (l.figmaName ?? l.name) === name) as Layer;
const rows = (doc: AeirProject): string[] => doc.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').map((i) => i.message);
const rebases = (doc: AeirProject): number[] => doc.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED').map((i) => (i.data as { at: number }).at);
const freed = (doc: AeirProject): string[] => doc.comps.flatMap((c) => c.layers).filter((l) => l.origin?.figma?.boxRebased === true).map((l) => l.figmaName ?? l.name);
const noErrors = (doc: AeirProject): void => assert.deepEqual(lint(doc, 'ae').filter((i) => i.level === 'error'), []);
const SCENE = fixture();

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
const coded = (fn: () => unknown, code: string): void => assert.equal((() => {
  try {
    fn();
    return 'ok';
  } catch (e) {
    return (e as MotionError).code;
  }
})(), code);

const ENTER = "const enter = comp.add.null('Enter'); enter.position.keys([[0, [200, 1400]], [30, [200, 400]]]); ";
const EXIT = "const leave = comp.add.null('Leave'); leave.position.keys([[0, [200, 400]], [30, [800, 400]]]); ";
const WORDS = /on no frame they stop on do it and the new parent both sit where the scene holds them, so nothing says whether this is an exit or an entrance/;

// L-82: the frame that holds the layer is no landing while the new chain is off its own design there, or an exit plays backwards.
test('L-82: a group on an entrance and a row on its own exit: the frame that holds the row is an answer and no landing, so the question runs', () => {
  const body = `${ENTER}${EXIT}sel('Card').parentTo(enter); `;
  const asked = message(() => run(`${body}sel('Card/List/Item 4').parentTo(leave);`));
  assert.match(asked, WORDS);
  assert.match(asked, /parentTo\(handle, \{ at: 0 \}\) to keep it where the old chain has it at frame 0, 1000 px from the design, for an exit, or parentTo\(handle, \{ at: 30 \}\) to land on the design at frame 30, for an entrance/);
  for (const at of [0, 30]) assert.equal(message(() => run(`${body}sel('Card/List/Item 4').parentTo(leave, { at: ${at} });`)), '', `{ at: ${at} } writes`);
});

test('L-82: the same on one layer, an entrance and then an exit, and the mirror, where the outside-the-comp refusal speaks first and says which frame holds it', () => {
  refused(() => run(`${ENTER}${EXIT}sel('Hero').parentTo(enter); sel('Hero').parentTo(leave);`), WORDS);
  const mirror = message(() => run(`${EXIT}${ENTER}sel('Hero').parentTo(leave); sel('Hero').parentTo(enter);`));
  assert.match(mirror, /re-based at frame 30, where the parent chains end, it would sit outside the comp on every frame the chains key, and at frame 0 it is inside: pass parentTo\(handle, \{ at: 0 \}\) to rebase where it starts, or name the frame \(frame 0 keeps the design\)/);
});

test('L-82: a frame that is neither end is a third answer, and it does what it says', () => {
  const old = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 600]], [30, [200, 300]]]); sel('Hero').parentTo(old, { at: 10 }); ";
  const rig = "const rig = comp.add.null('Rig'); rig.position.keys([[0, [260, 500]], [30, [300, 500]]]); ";
  const asked = message(() => run(`${old}${rig}sel('Hero').parentTo(rig);`));
  assert.match(asked, WORDS);
  assert.match(asked, /for an entrance, or parentTo\(handle, \{ at: 10 \}\) to keep the design at frame 10 \(line/);
  onDesign(run(`${old}${rig}sel('Hero').parentTo(rig, { at: 10 });`), 'Hero', [10]);
});

test('L-82: where frame 0 and the landing write one rebase the frame that holds the layer still makes it a question', () => {
  const chains = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 500]], [15, [200, 600]], [30, [200, 500]]]); sel('Hero').parentTo(old, { at: 15 }); const rig = comp.add.null('Rig'); rig.position.keys([[0, [260, 500]], [15, [300, 500]], [30, [260, 500]]]); ";
  const asked = message(() => run(`${chains}sel('Hero').parentTo(rig);`));
  assert.match(asked, WORDS);
  assert.match(asked, /parentTo\(handle, \{ at: 15 \}\) to keep the design at frame 15/);
});

test('L-82: an answer that cannot be written goes, and says why, with the frame that holds the layer still named', () => {
  const old = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 600]], [30, [200, 300]]]); sel('Hero').parentTo(old, { at: 10 }); ";
  const rig = "const rig = comp.add.null('Rig'); rig.position.keys([[0, [260, 500]], [30, [300, 500]]]); rig.scale.keys([[0, [0, 0]], [30, [50, 50]]]); ";
  const asked = message(() => run(`${old}${rig}sel('Hero').parentTo(rig);`));
  assert.match(asked, /: pass parentTo\(handle, \{ at: 30 \}\) .*for an entrance, or parentTo\(handle, \{ at: 10 \}\) to keep the design at frame 10\. Frame 0 cannot be: "Rig" has zero scale at frame 0/);
  assert.doesNotMatch(asked, /only one answer/);
});

test('L-82: no one landing on the new chain: L-70\'s refusal says the same and takes the frame that holds the layer', () => {
  const old = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [10, [200, 450]], [20, [200, 450]], [30, [200, 500]]]); sel('Hero').parentTo(old, { at: 0 }); ";
  const stops = "const rig = comp.add.null('Rig'); rig.position.keys([[0, [260, 500]], [10, [300, 500]], [20, [300, 500]], [30, [330, 500]]]); ";
  const asked = message(() => run(`${old}${stops}sel('Hero').parentTo(rig);`));
  assert.match(asked, /stop on frames 10 and 30 and on none of those do it and the new parent both sit where the scene holds them, so no frame is clearly the landing: pass parentTo\(handle, \{ at \}\) \(frame 0 keeps the design\)/);
});

test('L-82: where no stop can be written, the frame that holds the layer is still one that can', () => {
  const old = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 700]], [10, [200, 600]], [20, [200, 600]], [30, [200, 300]]]); sel('Hero').parentTo(old, { at: 5 }); ";
  const rig = "const rig = comp.add.null('Rig'); rig.position.keys([[0, [260, 500]], [10, [300, 500]], [20, [300, 500]], [30, [330, 500]]]); rig.scale.keys([[0, [0, 0]], [5, [50, 50]], [10, [0, 0]], [20, [0, 0]], [30, [0, 0]]]); ";
  refused(() => run(`${old}${rig}sel('Hero').parentTo(rig);`), /pass parentTo\(handle, \{ at: 5 \}\), which can be written \(frame 5 keeps the design\)/);
});

test('L-82: a new chain at no size at both ends leaves the frame that holds the layer the one answer, and it says so', () => {
  const old = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 700]], [30, [200, 300]]]); sel('Hero').parentTo(old, { at: 5 }); ";
  const rig = "const rig = comp.add.null('Rig'); rig.position.keys([[0, [260, 500]], [30, [300, 500]]]); rig.scale.keys([[0, [0, 0]], [5, [50, 50]], [30, [0, 0]]]); ";
  const asked = message(() => run(`${old}${rig}sel('Hero').parentTo(rig);`));
  assert.match(asked, /only one answer can be written: pass parentTo\(handle, \{ at: 5 \}\) to keep the design at frame 5\. Frame 0 cannot be: "Rig" has zero scale at frame 0\. Frame 30 cannot be: "Rig" has zero scale at frame 30/);
  assert.equal(message(() => run(`${old}${rig}sel('Hero').parentTo(rig, { at: 5 });`)), '');
});

test('L-82: a frame between frames is no answer, as an { at } takes none, so the last whole frame that holds the layer is the one named', () => {
  const doc = fixture();
  const fab = named(doc, 'Fab');
  const [x, y] = (fab.transform.position as { k: Vec2 }).k;
  fab.transform.position = { keys: [{ t: 0, v: [x, y] }, { t: 5, v: [x, y - 300] }, { t: 12.5, v: [x, y] }, { t: 30, v: [x, y - 600] }], owner: 'import' } as Layer['transform']['position'];
  const asked = message(() => run("sel('Hero').parentTo(sel('Fab'), { at: 0 }); const rig = comp.add.null('Rig'); rig.position.keys([[0, [260, 500]], [30, [300, 500]]]); sel('Hero').parentTo(rig);", doc));
  assert.match(asked, /stop on do it and the new parent both sit|keeps the design/);
  assert.doesNotMatch(asked, /12\.5/);
});

test('L-82 control: a new chain that stands still lands on the frame that holds the layer, on or off its own design', () => {
  const placed = "const n = comp.add.null('N'); n.position.keys([[0, [300, 500]]]); ";
  assert.deepEqual(rebases(run(`${ENTER}sel('Hero').parentTo(enter, { at: 0 }); ${placed}sel('Hero').parentTo(n);`)), [0, 0]);
  assert.deepEqual(rebases(run(`${ENTER}sel('Hero').parentTo(enter, { at: 0 }); sel('Hero').parentTo(null);`)), [0, 0]);
});

test('L-82 control: a new chain on its design on a frame that holds the layer lands there, as L-71 has it', () => {
  assert.deepEqual(rebases(run(`${ENTER}${EXIT}sel('Hero').parentTo(enter, { at: 0 }); sel('Hero').parentTo(leave);`)), [0, 0]);
});

// L-83: the frames read hold what can hold the layer by another's doing.
test('L-83: a stagger on a group\'s entrance lands where the layer\'s own keys reach the design, and the document is the one with no earlier line to read', () => {
  const body = "const rig = comp.add.null('Rig'); rig.position.keys([[0, [200, 1400]], [30, [200, 400]]]); sel('Card').parentTo(rig); const title = sel('Card/Card title'); title.position.from([0, 40], { relative: true }).to({ at: 20, dur: 20 }); title.parentTo(null);";
  const out = run(body);
  assert.deepEqual(rebases(out).at(-1), 40);
  onDesign(out, 'Card title', [40, 60, 89]);
  assert.deepEqual(freed(out).filter((n) => n === 'Card title'), []);
});

test('L-83: the frame an { at } above named holds the layer, on that layer or on one above it', () => {
  const near = "const old = comp.add.null('Old'); old.position.keys([[0, [200, 600]], [30, [200, 400]]]); ";
  const leaf = run(`${near}sel('Hero').parentTo(old, { at: 10 }); sel('Hero').parentTo(null);`);
  assert.deepEqual(rebases(leaf), [10, 10]);
  onDesign(leaf, 'Hero');
  const row = run(`${near}sel('Card').parentTo(old, { at: 10 }); sel('Card/List/Item 4').parentTo(null);`);
  assert.deepEqual(rebases(row), [10, 10]);
  onDesign(row, 'Item 4');
});

test('L-83 control: a frame named and then keyed away holds nothing, so it asks', () => {
  refused(() => run("const old = comp.add.null('Old'); old.position.keys([[0, [200, 600]], [30, [200, 400]]]); sel('Hero').parentTo(old, { at: 10 }); old.position.keys([[0, [200, 700]], [30, [200, 500]]]); sel('Hero').parentTo(null);"), /on no frame they stop on does it sit where the scene holds it/);
});

// L-84: one key places a layer for the whole comp, so it counts as a key wherever a layer's place is the question.
const ONE = "const s = comp.add.solid('S', '#ff0000', { size: [100, 100] }); const r1 = comp.add.null('R1'); const r2 = comp.add.null('R2'); r2.position.keys([[0, [200, 1400]], [30, [200, 400]]]); ";

test('L-84: a layer placed by one key is a keyed layer, so a static line above changes nothing', () => {
  const alone = run(`${ONE}s.position.keys([[0, [100, 100]]]); s.parentTo(r2);`);
  const under = run(`${ONE}s.position.keys([[0, [100, 100]]]); s.parentTo(r1); s.parentTo(r2);`);
  assert.deepEqual(rebases(under), rebases(alone));
  assert.deepEqual(rebases(under), [30]);
  assert.deepEqual(rebases(run(`${ONE}s.position.hold(0, [100, 100]); s.parentTo(r1); s.parentTo(r2);`)), [30]);
  assert.deepEqual(rebases(run("const rig = comp.add.null('Rig'); rig.position.keys([[0, [200, 400]], [30, [800, 400]]]); const wrap = comp.add.null('Wrap'); sel('Hero').position.keys([[0, [200, 300]]]); sel('Hero').parentTo(wrap); sel('Hero').parentTo(rig);")), [0]);
});

test('L-84: one key on a chain below the line gets the row and the free, as two keys do, and says to write the line below', () => {
  const one = run("const n = comp.add.null('N'); sel('Hero').parentTo(n); n.position.keys([[0, [600, 400]]]);");
  assert.match(rows(one).join(), /keyed further down: at frame 0, where they land now, it sits 400 px from the old chain\. Write parentTo below those keys/);
  assert.deepEqual(freed(one), ['Hero']);
});

test('L-84 control: one key above the line is where the chain stands, so the line reads it and nothing is left to say', () => {
  const above = run("const rig = comp.add.null('Rig'); rig.position.to([300, 500], { at: 0 }); sel('Hero').parentTo(rig);");
  assert.deepEqual(rows(above), []);
  assert.deepEqual(freed(above), [], 'the rebase held Hero on its design, so its box stays read');
  onDesign(above, 'Hero');
  noErrors(above);
});

test('L-84: a chain placed by one key carries a layer that leaves it: its box goes free, on a default and on a named frame, with no row calling it animated', () => {
  const placed = "sel('Card').position.to([300, 500], { at: 0 }); ";
  for (const line of ["sel('Card/List/Item 1').parentTo(null);", "sel('Card/List/Item 1').parentTo(null, { at: 0 });"]) {
    const out = run(`${placed}${line}`);
    assert.deepEqual(freed(out), ['Item 1']);
    assert.deepEqual(rows(out), []);
    noErrors(out);
  }
});

test('L-84 control: a chain with no key frees nothing, and two equal keys say what they said', () => {
  assert.deepEqual(freed(run("sel('Card/List/Item 1').parentTo(null);")), []);
  assert.deepEqual(freed(run("sel('Card/List/Item 1').parentTo(null, { at: 0 });")), [], 'a frame named on a chain that holds no key names nothing');
  const keys = run("sel('Card').position.keys([[0, [300, 500]], [30, [300, 500]]]); sel('Card/List/Item 1').parentTo(null);");
  assert.match(rows(keys).join(), /re-based at frame 0 while "▽ Card" in the parent chains is animated/);
  assert.ok(freed(keys).includes('Item 1'));
});

// L-86: a frame with no size shows nothing, so it never counts as inside.
const NOSIZE = "const r1 = comp.add.null('R1'); const r2 = comp.add.null('R2'); r1.position.keys([[0, [200, 400]], [30, [800, 400]]]); r2.scale.keys([[0, [0, 0]], [30, [100, 100]]]); ";

test('L-86: a chain at no size at frame 0 leaves the refusal the frames that have a picture', () => {
  const words = /re-based at frame 30, where the parent chains end, it would sit outside the comp on every frame the chains key, and at frame 0 it is inside\. A rebase cannot be written at frame 0: "R2" has zero scale at frame 0\. Name another frame with parentTo\(handle, \{ at \}\)/;
  refused(() => run(`${NOSIZE}const t = sel('Card'); t.parentTo(r1); t.parentTo(r2);`), words);
  refused(() => run(`${NOSIZE}const t = sel('Hero'); t.parentTo(r1); t.parentTo(r2);`), words);
  // no size at frame 0 under the old chain, so nothing is said of that frame but that it cannot be written
  refused(() => run(`${NOSIZE}const t = sel('Card'); t.parentTo(r1); t.parentTo(r2, { at: 30 }); t.parentTo(null);`), /it would sit outside the comp on every frame the chains key\. A rebase cannot be written at frame 0: the old parent chain has zero scale at frame 0/);
});

test('L-86: on one line too: a null scaling up from 0 that lands the layer off the comp refuses, and the frame it names writes', () => {
  const off = "sel('Card').position.keys([[0, [200, 424]], [30, [1400, 424]]]); const n = comp.add.null('N'); n.scale.keys([[0, [0, 0]], [30, [100, 100]]]); ";
  refused(() => run(`${off}sel('Card/Card title').parentTo(n);`), /outside the comp on every frame the chains key/);
  assert.equal(message(() => run(`${off}sel('Card/Card title').parentTo(n, { at: 30 });`)), '');
});

test('L-86 control: L-74\'s ordinary entrance from a null at 0 lands on the comp and writes, the warn saying the frame and how far', () => {
  const grow = "const n = comp.add.null('N'); n.scale.keys([[0, [0, 0]], [30, [100, 100]]]); ";
  const out = run(`${grow}sel('Hero').parentTo(n);`);
  assert.deepEqual(rebases(out), [30]);
  onDesign(out, 'Hero', [30, 60]);
  assert.deepEqual(rebases(run(`${grow}sel('Card').parentTo(n);`)), [30]);
});

test('L-86 control: a landing with no size is no rebase, so the refusal for that speaks and not this one', () => {
  refused(() => run("const a = comp.add.null('A'); a.scale.keys([[0, [50, 50]], [30, [0, 0]]]); sel('Hero').parentTo(a, { at: 10 }); a.scale.keys([[0, [60, 60]], [30, [0, 0]]]); const b = comp.add.null('B'); b.position.keys([[0, [2000, 400]], [30, [2100, 400]]]); sel('Hero').parentTo(b);"), /at frame 30 the old parent chain has zero scale/);
});

// L-87: a replaced line's check ends only where a later line read the layer back onto its design and the chains it read still stand.
const RIGGED = "const rig = comp.add.null('Rig'); const c = comp.add.null('C', { parent: rig }); const t = sel('Hero'); ";
const FAR = "rig.position.keys([[0, [900, 400]], [30, [1200, 400]]]); ";
const DOWN = /re-based at frame 0 as the parent chains stood at that line, and they were keyed further down: at frame 30, where they land now, it sits 1000 px from the old chain/;

test('L-87: a later line above the keys read chains that have moved since, so the first line still says what they cost', () => {
  assert.match(rows(run(`${RIGGED}t.parentTo(rig); t.parentTo(c); ${FAR}`)).join(), DOWN);
});

test('L-87: a later line that did not land on the design leaves the check above it', () => {
  assert.match(rows(run(`${RIGGED}t.parentTo(rig); ${FAR}t.parentTo(c);`)).join(), DOWN);
  assert.match(rows(run(`${RIGGED}t.parentTo(rig); ${FAR}const d = comp.add.null('D'); t.parentTo(d, { at: 0 });`)).join(), DOWN);
});

test('L-87 control: a line that read the layer back on, through another handle too, leaves one row, its own', () => {
  const keys = "rig.position.keys([[0, [200, 400]], [30, [800, 400]]]); ";
  const free = "const rig = comp.add.null('Rig'); const d = comp.add.null('D'); sel('Hero').parentTo(rig); ";
  assert.deepEqual(rows(run(`${free}${keys}sel('Rig/Hero').parentTo(d);`)).filter((r) => /keyed further down/.test(r)), []);
});

// L-88: the advice is for a line that would write something else below the keys.
const RIG = "const rig = comp.add.null('Rig'); ";
const NOADVICE = /it sits 600 px from the old chain$/;

test('L-88: an exit keyed below its line would rebase the same below them, so the row carries no advice', () => {
  const out = run(`${RIG}sel('Hero').parentTo(rig); rig.position.keys([[0, [200, 400]], [30, [800, 400]]]);`);
  assert.match(rows(out).join(), NOADVICE);
  assert.deepEqual(freed(out), ['Hero']);
});

test('L-88: a chain that lands elsewhere, or a move that would land at its end, gets the advice, since that line writes another rebase', () => {
  assert.match(rows(run(`${RIG}sel('Hero').parentTo(rig); rig.position.keys([[0, [200, 400]], [30, [500, 400]]]);`)).join(), /it sits 300 px from the old chain\. Write parentTo below those keys/);
  assert.match(rows(run(`${RIG}sel('Hero').parentTo(rig); rig.position.keys([[0, [900, 400]], [30, [1200, 400]]]);`)).join(), /Write parentTo below those keys/);
});

test('L-88: a line that could not be written below the keys is not sent there', () => {
  const row = rows(run("const n = comp.add.null('N'); sel('Card').scale.keys([[0, [50, 50]], [30, [100, 100]]]); sel('Card').parentTo(n); n.rotation.keys([[0, 20], [60, 45]]);"));
  assert.match(row.join(), /keyed further down/);
  assert.doesNotMatch(row.join(), /Write parentTo/);
  coded(() => run("const n = comp.add.null('N'); sel('Card').scale.keys([[0, [50, 50]], [30, [100, 100]]]); n.rotation.keys([[0, 20], [60, 45]]); sel('Card').parentTo(n);"), 'PARENT_REBASE_KEYED');
});

test('L-88: the distance on a line a later one replaced is read from where the layer is, and not through a rebase it no longer holds', () => {
  const out = run("const o = comp.add.null('Old'); const n = comp.add.null('New'); n.rotation.keys([[0, 0], [30, 360]]); const T = sel('Hero'); T.parentTo(o); o.scale.keys([[0, [150, 150]]]); T.parentTo(n);");
  const row = rows(out).find((r) => /keyed further down/.test(r)) as string;
  assert.match(row, /it sits 106 px from the old chain/);
});

test('L-88: a line a later one replaced has no rebase left to move, so its row says what the chains cost and advises nothing', () => {
  assert.doesNotMatch(rows(run(`${RIGGED}t.parentTo(rig); t.parentTo(c); ${FAR}`)).join(), /Write parentTo/);
});

// L-92: what a refusal says is true when run.
const TURNED = "const old = comp.add.null('Old'); old.rotation.keys([[0, 30]]); const T = sel('Fab'); T.parentTo(old); T.position.from([0, 40], { relative: true }).to({ at: 0, dur: 20 }); ";
const KEYED = /"Fab" has keyed position, rotation or scale, and the rebase turns or scales it: re-parent before keying, or parent to a layer carrying the same turn or scale/;

test('L-92: a turn the old chain holds is the rebase\'s, with no new parent to blame, and the way out it names writes', () => {
  refused(() => run(`${TURNED}T.parentTo(null);`), KEYED);
  refused(() => run(`${TURNED}const n = comp.add.null('N'); T.parentTo(n);`), KEYED);
  assert.equal(message(() => run(`${TURNED}const n = comp.add.null('N'); n.rotation.keys([[0, 30]]); T.parentTo(n);`)), '');
});

test('L-92 control: where only the new chain turns, a parent that only translates is the way out', () => {
  refused(() => run("const n = comp.add.null('N'); n.scale.keys([[0, [50, 50]], [30, [200, 200]]]); sel('Hero').rotation.keys([[0, 0], [30, 90]]); sel('Hero').parentTo(n);"), /and the rebase turns or scales it: re-parent before keying, or parent to a layer that only translates/);
});

test('L-92: a shear on a named frame says that frame cannot be written, and names one that can, which writes', () => {
  const doc = fixture();
  const hero = named(doc, 'Hero');
  hero.transform.rotation = { k: 30 };
  if (hero.origin?.figma !== undefined) delete hero.origin.figma.absoluteBoundingBox;
  const body = "const n = comp.add.null('N'); const T = sel('Hero'); T.parentTo(n); n.scale.keys([[0, [100, 100]], [30, [200, 50]]]); ";
  refused(() => run(`${body}T.parentTo(null, { at: 30 });`, structuredClone(doc)), /"Hero": the rebase would shear it by [-\d.]+ degrees, which a layer transform cannot hold: frame 30 cannot be written, and \{ at: 0 \} can/);
  assert.equal(message(() => run(`${body}T.parentTo(null, { at: 0 });`, structuredClone(doc))), '');
});

test('L-92: the rebase keeps the figures, on top of what the layer holds, where an earlier rebase can have cancelled them', () => {
  const out = run("const old = comp.add.null('Old'); old.scale.keys([[0, [100, 100]], [30, [200, 50]]]); const n = comp.add.null('New'); n.rotation.keys([[0, 0], [40, 90]]); sel('Menu').parentTo(old, { at: 30 }); sel('Menu').parentTo(n, { at: 40 });");
  assert.match(rows(out).at(-1) as string, /On top of the layer's own, the rebase keeps a scale of 200, 50 percent and a turn of -90 degrees on every frame, where the chains at frame 0 read 100, 100 percent and 0 degrees: pass \{ at \}/);
  assert.deepEqual(named(out, 'Menu').transform.scale, { k: [100, 100] }, 'the layer itself holds no such scale');
});

test('L-92: a chain at no size names the layer that has none and a frame as the way out, as the old chain\'s refusal does, and that frame writes', () => {
  const pop = "const n = comp.add.null('N'); n.scale.keys([[0, [0, 0]], [15, [50, 50]], [30, [0, 0]]]); ";
  refused(() => run(`${pop}sel('Hero').parentTo(n);`), /"Hero": at frame 30 "N" in the new parent chain has zero scale, so nothing can be re-based onto it there: pass parentTo\(handle, \{ at \}\) with a frame where it has a size/);
  assert.equal(message(() => run(`${pop}sel('Hero').parentTo(n, { at: 15 });`)), '');
  const top = "const top = comp.add.null('Top'); const old = comp.add.null('Old', { parent: top }); top.scale.keys([[0, [100, 100]], [30, [0, 0]]]); ";
  refused(() => run(`${top}sel('Hero').parentTo(old, { at: 30 });`), /at frame 30 "Top" in the new parent chain has zero scale/);
  refused(() => run(`${top}old.position.keys([[0, [60, 100]], [30, [100, 100]]]); sel('Hero').parentTo(old);`), /Frame 30 cannot be: "Top" has zero scale at frame 30/);
});

test('L-92: a frame with a size that a keyed layer cannot take is no way out, so none is named', () => {
  const said = message(() => run("const n = comp.add.null('N'); n.scale.keys([[0, [0, 0]], [15, [50, 50]], [30, [0, 0]]]); sel('Hero').rotation.keys([[0, -20], [30, 0]]); sel('Hero').parentTo(n);"));
  assert.match(said, /^MOTION_SCRIPT_INVALID: "Hero": at frame 30 "N" in the new parent chain has zero scale, so nothing can be re-based onto it there \(line/);
});

test('L-92: a chain with a size on no frame offers none, and keeps MOTION_SCRIPT_INVALID', () => {
  const none = "const c = comp.add.null('C'); c.position.keys([[0, [0, 0]], [10, [100, 0]], [20, [100, 0]], [30, [200, 0]]]); c.scale.keys([[0, [0, 0]], [30, [0, 0]]]); sel('Hero').parentTo(c);";
  const said = message(() => run(none));
  assert.match(said, /^MOTION_SCRIPT_INVALID: "Hero": at frame \d+ "C" in the new parent chain has zero scale, so nothing can be re-based onto it there \(line/);
  coded(() => run(none), 'MOTION_SCRIPT_INVALID');
});

test('L-92: "every frame" is the frames the chains key, and a null off the comp at frame 0 is not said to be inside it', () => {
  refused(() => run("sel('Card').position.keys([[0, [200, 424]], [30, [1400, 424]]]); const sweep = comp.add.null('Sweep'); sweep.position.keys([[0, [-1000, 400]], [30, [1400, 400]]]); sel('Card/Card title').parentTo(sweep);"), /outside the comp on every frame the chains key, and at frame 0 it is inside/);
  const off = message(() => run("const far = comp.add.null('Far'); far.position.hold(0, [2000, 400]); const old = comp.add.null('Old'); old.position.keys([[0, [200, 400]], [30, [201, 400]]]); far.parentTo(old, { at: 0 }); const rig = comp.add.null('Rig'); rig.position.keys([[0, [200, 400]], [30, [3000, 400]]]); old.position.keys([[0, [200, 400]], [30, [2800, 400]]]); far.parentTo(rig);"));
  if (off !== '') assert.doesNotMatch(off, /at frame 0 it is inside/);
});

// L-93: a verb that writes nothing refuses, as the verbs beside it do.
test('L-93: a from() that never reaches .to() refuses at the script\'s end with its line, and the other sentences of from().to() are true', () => {
  const said = message(() => run("sel('Hero').position.from([0, 900]);"));
  assert.match(said, /^MOTION_SCRIPT_INVALID: "Hero" position: from\(\) never reached \.to\(\), so it writes nothing: finish it with \.to\(\{ at, dur \}\) \(line \d+\)/);
  refused(() => run("sel('Hero').position.from([0, 0]).to([10, 10]);"), /from\(\)\.to\(\) takes \{ at, dur\?, ease\? \}, got \[10,10\]|from\(\)\.to\(\) takes \{ at, dur\?, ease\? \}, got \[ ?10, ?10 ?\]/);
});

test('L-93: .to(v, { space: \'comp\' }) is offered only where it writes', () => {
  const offer = /Convert with \.to\(v, \{ at, dur, space: 'comp' \}\)/;
  refused(() => run("sel('Hero').position.from([0, 0]).to([10, 10], { at: 0, dur: 10, space: 'comp' });"), offer);
  assert.equal(message(() => run("sel('Hero').position.to([10, 10], { at: 0, dur: 10, space: 'comp' });")), '');
  for (const line of ["sel('Hero').rotation.from(0).to(90, { at: 0, dur: 10, space: 'comp' });", "sel('Hero').position.from([0, 0]).to([10, 10], { at: 0, dur: 10, space: 'parent' });", "sel('Card').position.keys([[0, [200, 424]], [30, [300, 424]]]); sel('Card/Card title').position.from([0, 0]).to([10, 10], { at: 0, dur: 10, space: 'comp' });"]) {
    const said = message(() => run(line));
    assert.match(said, /from\(\)\.to\(\) takes no space: both values are in the layer's parent space/);
    assert.doesNotMatch(said, offer, line);
  }
});

test('L-93 control: a from() that reached .to(), held in a name first, writes', () => {
  assert.equal(message(() => run("const f = sel('Hero').opacity.from(0); f.to({ at: 0, dur: 10 });")), '');
});

test('control: a MotionError a script line throws keeps its own line, whatever waits for the end', () => {
  assert.throws(() => run("sel('Hero').position.from([0, 900]); sel('Nope');"), (e: unknown) => e instanceof MotionError && !/never reached/.test(e.message));
});

// L-99, the last read of that work
const HANDOFF = `const pop = comp.add.null('Pop'); const t = sel('Hero'); t.parentTo(pop); pop.scale.keys([[0, [0, 0]], [30, [100, 100]]]); pop.position.keys([[0, [200, 400]], [30, [900, 400]]]); const slide = comp.add.null('Slide'); slide.position.keys([[0, [-500, 400]], [30, [200, 400]]]);`;
const boxLeft = (doc: AeirProject, name: string, f: number): number => place(doc, name, f)[0] as number;

test('L-99: a frame only the old chain has no size on is still a frame the layer shows on, so a hand-off the baseline wrote still writes', () => {
  const plain = run(`${HANDOFF} t.parentTo(slide);`);
  const named_ = run(`${HANDOFF} t.parentTo(slide, { at: 30 });`);
  for (const f of [0, 15, 30]) assert.equal(boxLeft(plain, 'Hero', f), boxLeft(named_, 'Hero', f), `frame ${f}`);
  assert.ok(boxLeft(plain, 'Hero', 0) < 400, 'it is on the comp at frame 0');
  noErrors(plain);
});

test('L-99 control: a chain the layer is leaving at no size does not excuse a landing off the comp on every frame it shows on', () => {
  refused(() => run(`const r1 = comp.add.null('R1'); const r2 = comp.add.null('R2'); const t = sel('Card'); r1.position.keys([[0, [200, 400]], [30, [800, 400]]]); r2.scale.keys([[0, [0, 0]], [30, [100, 100]]]); t.parentTo(r1); t.parentTo(r2); t.parentTo(null);`), /outside the comp on every frame the chains key/);
});

test('L-99: a shear on a named frame offers whole frames, since { at } takes no other, and each pastes', () => {
  const scene = run(`const p = comp.add.null('P'); p.scale.keys([[0, [100, 100]], [13, [100, 50]], [30, [100, 100]]]); const q = comp.add.null('Q'); q.rotation.keys([[0, 0], [13, 30], [30, 60]]);`);
  const q = named(scene, 'Q') as Layer & { transform: { rotation: { keys: { t: number }[] } } };
  (q.transform.rotation.keys[1] as { t: number }).t = 12.5;
  const said = message(() => run(`const t = sel('Hero'); t.parentTo(sel('P'), { at: 13 }); t.parentTo(sel('Q'), { at: 30 });`, scene));
  assert.doesNotMatch(said, /\{ at: 12\.5 \}/);
  for (const [, f] of said.matchAll(/\{ at: (\d+) \}/g)) if (Number(f) !== 30) assert.equal(message(() => run(`const t = sel('Hero'); t.parentTo(sel('P'), { at: 13 }); t.parentTo(sel('Q'), { at: ${f} });`, scene)), '');
});

test('L-99: the frame a default rebased on is read as an { at } frame is, so a round trip on a keyed scene lands where the baseline wrote it', () => {
  const scene = run(`sel('Card').position.keys([[0, [200, 1024]], [30, [200, 424]]]);`);
  const doc = run(`const rig = comp.add.null('Rig'); rig.position.hold(20, [260, 500]); sel('List').parentTo(rig); sel('List').parentTo(null);`, scene);
  for (const f of [30, 60]) assert.ok(Math.abs((place(doc, 'List', f)[1] as number) - (place(scene, 'List', f)[1] as number)) < 1e-6, `frame ${f}`);
});

test('L-99: a line refused and caught leaves no row and no flag, on a line that named a frame and on a default', () => {
  const named_ = run(`const r = comp.add.null('R'); r.rotation.keys([[0, 30]]); const t = sel('Hero'); t.rotation.keys([[0, 0], [30, 10]]); try { t.parentTo(r, { at: 0 }); } catch (e) { }`);
  assert.deepEqual(freed(named_), []);
  assert.deepEqual(rows(named_), []);
  const both = run(`const t = sel('Hero'); t.position.keys([[0, [200, 188]], [30, [200, 300]]]); const r = comp.add.null('R'); r.rotation.keys([[0, 30], [30, 60]]); try { t.parentTo(r); } catch (e) { }`);
  assert.deepEqual(rows(both), []);
  assert.deepEqual(freed(both), []);
});

test('L-99 control: a line that writes still says so and still frees', () => {
  const doc = run(`const r = comp.add.null('R'); r.position.keys([[0, [200, 400]], [30, [800, 400]]]); sel('Hero').parentTo(r, { at: 0 });`);
  assert.equal(rows(doc).length, 1);
  assert.deepEqual(freed(doc), ['Hero']);
});
