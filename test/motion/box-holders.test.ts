// L-90. A comp with no Figma box of its own is anchored through the one precomp layer that holds it, and a duplicate of that layer has no
// origin, so one `duplicate` turned the check off for everything inside the comp, with no parentTo, no key and no rebase in the script.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { figmaHolders, lint } from '../../src/ir/index.ts';
import type { AeirProject, Comp, Layer, ReportItem, Vec2 } from '../../src/ir/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

function run(body: string, doc: AeirProject): AeirProject {
  return runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => {
      ${body}
    });
  `), doc, { script: 'motion/test.js' });
}

const named = (doc: AeirProject, name: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => (l.figmaName ?? l.name) === name) as Layer;
const nested = (doc: AeirProject): Comp => doc.comps.find((c) => c.layers.some((l) => l.name === 'Spinner ring')) as Comp;
const NOBOX = /no single holder precomp layer anchors it/;

/** The fixture with the nested comp's own Figma box gone, so the check reads through its holder, as on a comp the planner made. */
function scene(): AeirProject {
  const doc = fixture();
  delete nested(doc).origin?.figma?.absoluteBoundingBox;
  return doc;
}

const unchecked = (doc: AeirProject): ReportItem[] => lint(doc, 'ae').filter((i) => i.code === 'AABB_UNCHECKED' && NOBOX.test(i.message));
const moved = (doc: AeirProject): AeirProject => {
  const ring = named(doc, 'Spinner ring');
  const [x, y] = (ring.transform.position as { k: Vec2 }).k;
  ring.transform.position = { k: [x + 40, y] };
  return doc;
};

test('L-90: a duplicate of the holder leaves the comp anchored, so a box inside it is still read, and still refused', () => {
  const out = run("sel('Spinner:precomp').duplicate('Spinner 2');", scene());
  assert.deepEqual(unchecked(out), []);
  assert.deepEqual(lint(moved(out), 'ae').filter((i) => i.level === 'error').map((i) => i.code), ['AABB_MISMATCH']);
});

test('L-90: the walk of finishMotion reads the same holder, so what a moved holder carries still goes free beside a duplicate', () => {
  const out = run("const rig = comp.add.null('Rig'); rig.position.keys([[0, [200, 400]], [30, [260, 400]]]); const h = sel('Spinner:precomp'); h.duplicate('Spinner 2'); h.parentTo(rig, { at: 30 }); h.parentTo(null, { at: 0 });", scene());
  assert.ok(named(out, 'Spinner ring').origin?.figma?.boxRebased === true, 'carried with its holder, and the check would refuse it');
});

test('L-90 control: two holders Figma made are a shared comp, which no one holder anchors', () => {
  const doc = scene();
  const holder = doc.comps.flatMap((c) => c.layers).find((l) => l.kind === 'precomp' && l.comp === nested(doc).id) as Layer;
  const home = doc.comps.find((c) => c.layers.includes(holder)) as Comp;
  home.layers.push({ ...structuredClone(holder), id: `${holder.id}-b`, name: 'Spinner b' });
  assert.equal(figmaHolders(doc, nested(doc).id).length, 2);
  assert.ok(unchecked(doc).length > 0);
});

test('L-90 control: a lone holder with no Figma origin, a layer a script added, is still the holder', () => {
  const doc = scene();
  const holder = doc.comps.flatMap((c) => c.layers).find((l) => l.kind === 'precomp' && l.comp === nested(doc).id) as Layer;
  delete holder.origin;
  assert.deepEqual(figmaHolders(doc, nested(doc).id).map((h) => h.layer.id), [holder.id]);
  assert.deepEqual(unchecked(doc), []);
});
