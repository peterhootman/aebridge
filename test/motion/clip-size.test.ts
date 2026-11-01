// MOTION_CLIPPED_BY_COMP read a transform, tracking and a path, and not a keyed rect size: a card asked to grow past its 300x82 precomp drew
// nothing new, in After Effects as in the preview, and the sheet looked like the design with no row in fidelity.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Comp, Layer, ShapeItem } from '../../src/ir/types.ts';
import { clippedByComp } from '../../src/render/motion-rects.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

function scene(): ReturnType<typeof fixture> {
  const doc = fixture();
  const spinner = doc.comps.find((c) => c.name === 'Spinner') as Comp;
  const ring = spinner.layers.find((l) => l.name === 'Spinner ring') as Layer;
  const bar = structuredClone(ring) as Extract<Layer, { kind: 'shape' }>;
  bar.id = 'fig:12:99';
  bar.name = 'Bar';
  delete bar.figmaName;
  delete bar.origin;
  bar.contents = [
    { kind: 'rect', id: 'r', name: 'Rect', enabled: true, size: { k: [20, 20] }, position: { k: [0, 0] }, roundness: { k: 0 }, direction: 1 },
    { kind: 'fill', id: 'f', name: 'Fill', enabled: true, color: { k: [1, 0, 0] }, opacity: { k: 100 }, fillRule: 1 },
  ] as ShapeItem[];
  bar.transform = { anchor: { k: [0, 0] }, position: { k: [20, 20] }, scale: { k: [100, 100] }, rotation: { k: 0 } };
  spinner.layers.unshift(bar);
  const host = doc.comps.flatMap((c) => c.layers).find((l) => l.kind === 'precomp' && l.name === 'Spinner') as Layer;
  delete (host.ae as { collapse?: boolean }).collapse;
  return doc;
}

test('a keyed rect size past the edge of a nested comp is listed, and one inside is not', () => {
  const size = (to: string): ReturnType<typeof runScript> => runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ sel }) => {
      sel('Spinner/Bar').rect(0).size.keys([[0, [20, 20]], [30, ${to}]]);
    });
  `), scene(), { script: 'motion/size.js' });
  const clips = clippedByComp(size('[100, 20]'));
  assert.deepEqual(clips.map((c) => [c.layer.name, Math.round(c.by)]), [['Bar', 30]], 'half of 100 from the middle at 20 reaches 70 in a 40 px comp');
  assert.deepEqual(clippedByComp(size('[30, 30]')).filter((c) => c.layer.name === 'Bar'), []);
});
