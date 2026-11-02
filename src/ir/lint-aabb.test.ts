// The lint AABB cross-check cases the Phase 1 preview integration found on correct Figma imports: Merge Paths (a SUBTRACT
// cutter that reaches outside the base), a fixed text box carrying the 10.13 safety extension, baked geometry whose node
// box is right (AABB_NODE_BOX), and a curved outline drawn inside the box Figma reports, turned or not (L-91, withdrawn).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { lint } from './lint.ts';
import type { AeirProject, BezierPath, Layer, ReportItem, ShapeGroup, TextDocument, Vec2 } from './types.ts';
import { bgLayer, loadPhase0, textLayer } from './test-util.ts';

function only(items: ReportItem[], code: string): ReportItem[] {
  return items.filter((item) => item.code === code);
}

const rectPath = (x: number, y: number, w: number, h: number): BezierPath => ({
  closed: true,
  v: [[x, y], [x + w, y], [x + w, y + h], [x, y + h]],
  i: [[0, 0], [0, 0], [0, 0], [0, 0]],
  o: [[0, 0], [0, 0], [0, 0], [0, 0]],
});

function bgGroup(doc: ReturnType<typeof loadPhase0>): ShapeGroup {
  return bgLayer(doc).contents[0] as ShapeGroup;
}

test('Merge Paths: a SUBTRACT keeps the first path\'s box, so a cutter reaching outside the base is no mismatch', () => {
  const doc = loadPhase0();
  const g = bgGroup(doc);
  g.items = [
    { kind: 'path', id: 'p0', name: 'Base', enabled: true, path: { k: rectPath(0, 0, 400, 300) }, direction: 1 },
    { kind: 'path', id: 'p1', name: 'Cutter', enabled: true, path: { k: rectPath(380, -20, 60, 60) }, direction: 1 },
    { kind: 'merge', id: 'm', name: 'Merge Paths', enabled: true, mode: 3 },
    ...g.items.filter((i) => i.kind === 'fill'),
  ];
  assert.deepEqual(only(lint(doc), 'AABB_MISMATCH'), []);
  assert.deepEqual(only(lint(doc), 'AABB_NODE_BOX'), [], 'the merged geometry itself matches the box');
  // the same paths merged as a union do reach outside Figma's box: a plain path is checked strictly, so that is an error
  // (only geometry the importer marked as baked may fall back to the node box)
  (g.items[2] as { mode: number }).mode = 2;
  assert.equal(only(lint(doc), 'AABB_MISMATCH')[0]?.level, 'error');
  assert.equal(only(lint(doc), 'AABB_NODE_BOX').length, 0);
});

test('a fixed text box: the safety extension of 10.13 is not part of Figma\'s box', () => {
  const doc = loadPhase0();
  const t = textLayer(doc);
  const td = (t.doc as { k: TextDocument }).k;
  td.box = { size: [196, 43.2 + 6], vAlign: 'TOP', firstBaselineFromTop: 25.884, autoFit: 'NONE' };
  t.place!.predicted.boxSafetyPx = 6;
  assert.deepEqual(only(lint(doc), 'AABB_MISMATCH'), []);
  t.place!.predicted.boxSafetyPx = 0;
  assert.equal(only(lint(doc), 'AABB_MISMATCH')[0]?.level, 'error');
});

test('AABB_NODE_BOX: baked geometry off Figma\'s box is accepted when the node box (anchor) lands on it', () => {
  const doc = loadPhase0();
  const g = bgGroup(doc);
  // a star-like outline inset from the 400 x 300 box; the anchor stays the box centre
  g.items = [{ kind: 'path', id: 'p0', name: 'Star', enabled: true, path: { k: rectPath(20, 10, 360, 270) }, direction: 1 }, ...g.items.filter((i) => i.kind === 'fill')];
  // unmarked geometry is checked strictly: the inset outline is a mismatch
  assert.equal(only(lint(doc), 'AABB_MISMATCH')[0]?.level, 'error');
  // marked as baked from a STAR's fillGeometry, the node box is checked instead
  const fig = bgLayer(doc).origin!.figma!;
  fig.type = 'STAR';
  fig.geometryBaked = 'polystar';
  const items = lint(doc);
  assert.deepEqual(only(items, 'AABB_MISMATCH'), []);
  const info = only(items, 'AABB_NODE_BOX');
  assert.equal(info.length, 1);
  assert.equal(info[0]?.level, 'info');
  // a misplaced layer still fails: the node box moves with it
  (bgLayer(doc).transform.position as { k: Vec2 }).k = [203, 150];
  assert.equal(only(lint(doc), 'AABB_MISMATCH')[0]?.level, 'error');
});

test('a RECTANGLE whose rect item is shifted under a correct transform is AABB_MISMATCH, never the node-box fallback', () => {
  const doc = loadPhase0();
  const g = bgGroup(doc);
  g.items = [{ kind: 'rect', id: 'r', name: 'Rectangle Path 1', enabled: true, size: { k: [400, 300] }, position: { k: [240, 175] }, roundness: { k: 0 }, direction: 1 }, ...g.items.filter((i) => i.kind === 'fill')];
  const mm = only(lint(doc), 'AABB_MISMATCH');
  assert.equal(mm[0]?.level, 'error', JSON.stringify(only(lint(doc), 'AABB_NODE_BOX')));
  assert.ok(((mm[0]?.data as { delta: number }).delta ?? 0) >= 39.9);
});

const motionScene = (): AeirProject => JSON.parse(readFileSync(new URL('../../test/fixtures/ir/motion-example.aeir.json', import.meta.url), 'utf8')) as AeirProject;
const layerOf = (doc: AeirProject, name: string): Layer => doc.comps.flatMap((c) => c.layers).find((l) => (l.figmaName ?? l.name) === name) as Layer;

/** Fab, an ELLIPSE, at 40 percent and centred on its box: the outline lies inside the box, 16.8 px in on each side. */
function shrunkFab(): AeirProject {
  const doc = motionScene();
  const fab = layerOf(doc, 'Fab');
  fab.transform.scale = { k: [40, 40] };
  fab.transform.position = { k: [335, 735] };
  return doc;
}

test('L-91 withdrawn: a curved outline inside its box passes with nothing turned, since a vector with an open tail draws that on a real import, and a hand edit that shrinks one goes unseen', () => {
  const items = lint(shrunkFab());
  assert.deepEqual(only(items, 'AABB_MISMATCH'), []);
  assert.match(only(items, 'AABB_NODE_BOX')[0]?.message ?? '', /the drawn outline lies inside Figma's box/);
});

test('control: under a turn the outline is inside the rotated box Figma reports, and the row stays', () => {
  const doc = shrunkFab();
  layerOf(doc, 'Fab').transform.rotation = { k: 45 };
  const items = lint(doc);
  assert.deepEqual(only(items, 'AABB_MISMATCH'), []);
  assert.match(only(items, 'AABB_NODE_BOX')[0]?.message ?? '', /the drawn outline lies inside Figma's box/);
});

