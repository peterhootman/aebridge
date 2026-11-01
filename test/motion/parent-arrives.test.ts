// L-43: a plate added at its off-comp start and keyed in, with a title added where it lands and parented to it. L-23 takes a layer as
// comp.add made it for the design, so the chain read as starting at the design and leaving once; L-30's test found the title off the comp
// on one of its frames and called that an exit, rebasing at frame 0. The title sat 455 px off the comp for the whole comp, with the one
// warn saying 0 px. The same script with no `at` on the add gave the right picture. A parent that starts off the comp is not leaving.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Comp, Layer, Vec2 } from '../../src/ir/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { toComp } from '../../src/shared/index.ts';
import { fixture, script } from './api-util.ts';

function run(body: string): ReturnType<typeof runScript> {
  return runScript(script(`
    import { motion, ease } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => {
      ${body}
    });
  `), fixture(), { script: 'motion/test.js' });
}

const home = (doc: ReturnType<typeof runScript>): Comp => doc.comps.find((c) => c.name === 'Home') as Comp;
const layer = (doc: ReturnType<typeof runScript>, name: string): Layer => home(doc).layers.find((l) => (l.figmaName ?? l.name) === name) as Layer;
const at = (doc: ReturnType<typeof runScript>, name: string, frame: number): Vec2 => toComp(doc, home(doc).id, layer(doc, name).id, (layer(doc, name).transform.position as { k: Vec2 }).k, frame);
const rows = (doc: ReturnType<typeof runScript>): { message: string; data: { at: number; landing: number | null } }[] => doc.report.filter((i) => i.code === 'PARENT_REBASE_ANIMATED') as never;

// Home is 400 wide: 900 is off it
const PLATE = `const next = comp.add.squircle('Next', { size: [300, 120], radii: 22, smoothing: 0.6, fill: '#6C4DFF', at: [900, 400] });
      next.position.keys([[10, [900, 400]], [40, [200, 400]]], { ease: ease.outQuint });`;

test('a title added where it lands stays there, whichever way the plate was placed', () => {
  for (const placed of [PLATE, PLATE.replace(", at: [900, 400] }", ' }')]) {
    const out = run(`${placed}
      const title = comp.add.text('Next title', { text: 'Your week' }, { at: [200, 408] });
      title.parentTo(next);`);
    assert.deepEqual(at(out, 'Next title', 40), [200, 408]);
    assert.deepEqual(rows(out).map((r) => r.data.at), [40]);
  }
});

test('a child placed beside the plate at its start rides in with it: that one does read frame 0', () => {
  const out = run(`${PLATE}
    const badge = comp.add.text('Badge', { text: 'New' }, { at: [900, 350] });
    badge.parentTo(next);`);
  assert.deepEqual(at(out, 'Badge', 0), [900, 350]);
  assert.deepEqual(at(out, 'Badge', 40), [200, 350]);
});

test('through a null under the plate the chain is the same chain: the title lands with it', () => {
  const out = run(`${PLATE}
    const rig = comp.add.null('Rig', { parent: next });
    const title = comp.add.text('Next title', { text: 'Your week' }, { at: [200, 408] });
    title.parentTo(rig);`);
  assert.deepEqual(at(out, 'Next title', 40), [200, 408]);
});

test('an exit on the same plate placed on the comp is still an exit, and its warn now says where the chains end', () => {
  const out = run(`const plate = comp.add.squircle('Plate', { size: [300, 120], radii: 22, smoothing: 0.6, at: [200, 150] });
    plate.position.keys([[10, [200, 150]], [40, [900, 150]]], { ease: ease.inCubic });
    const title = comp.add.text('Title', { text: 'Bye' }, { at: [200, 158] });
    title.parentTo(plate);`);
  assert.deepEqual(at(out, 'Title', 0), [200, 158]);
  assert.deepEqual(rows(out).map((r) => [r.data.at, r.data.landing]), [[0, 40]]);
  assert.match(rows(out)[0]?.message ?? '', /At frame 40, where the chains land, it sits 700 px from the old chain/);
});
