// Phase 1 preview-integration fixes, each found by rendering the captured MCP frames against Figma's own export:
// linear gradients keep Figma's isolines on non-square nodes, a LINE's stroke sits on Figma's stroke centreline, a dashed
// rectangle keeps Figma's path start with a half-dash offset, a container's OPACITY track fades its children, and the
// fontkit wrap prediction warns when the resolved face breaks a line Figma did not.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lint, validate } from '../ir/index.ts';
import type { AeirProject, BezierPath, GradientFillItem, Layer, PathItem, ShapeItem, ShapeLayer, StrokeItem } from '../ir/types.ts';
import { importFigma } from './import.ts';
import { linearEnd } from './paint.ts';
import { finishScene, node, rot, solid, stubDeps } from './test-util.ts';
import type { FNode, FPaint } from './types.ts';

function flatItems(items: ShapeItem[]): ShapeItem[] {
  return items.flatMap((i) => (i.kind === 'group' ? flatItems(i.items) : [i]));
}

function layerOf(doc: AeirProject, id: string): Layer {
  for (const c of doc.comps) for (const l of c.layers) if (l.id === `fig:${id}`) return l;
  throw new Error(`no layer fig:${id}`);
}

test('linearEnd: End is the foot of h1 on the normal to the isolines, so every Figma isoline keeps its place', () => {
  // the UI Card banner: gradientTransform [[0.5, 0.5, 0], [-0.5, 0.5, 0.5]] on 360 x 140 gives handles (0,0), (1,1), (-0.5,0.5)
  const h0: [number, number] = [0, 0];
  const h1: [number, number] = [360, 140];
  const h2: [number, number] = [-180, 70];
  const e = linearEnd(h0, h1, h2);
  // End - Start is perpendicular to the isoline direction h2 - h0
  assert.ok(Math.abs(e[0] * -180 + e[1] * 70) < 1e-9);
  // the value-1 isoline still passes through h1: (h1 - End) runs along the isolines
  const cross = (h1[0] - e[0]) * 70 - (h1[1] - e[1]) * -180;
  assert.ok(Math.abs(cross) < 1e-6);
  assert.ok(e[1] > e[0], 'the gradient runs mostly downward, as Figma draws it');
  // a square node is unchanged
  assert.deepEqual(linearEnd([0, 0], [100, 100], [-50, 50]).map((v) => Math.round(v * 1e9) / 1e9), [100, 100]);
});

test('a linear gradient on a non-square rectangle is imported with the isoline-preserving End', async () => {
  const paint: FPaint = {
    type: 'GRADIENT_LINEAR',
    blendMode: 'NORMAL',
    gradientHandlePositions: [{ x: 0, y: 0 }, { x: 1, y: 1 }, { x: -0.5, y: 0.5 }],
    gradientStops: [{ position: 0, color: { r: 0, g: 0, b: 1, a: 1 } }, { position: 1, color: { r: 1, g: 0, b: 0, a: 1 } }],
  };
  const rect = node('RECTANGLE', 'Banner', 360, 140, rot(0, 0, 0), { fills: [paint] });
  const root = node('FRAME', 'Root', 360, 140, rot(0), { children: [rect], fills: [solid(1, 1, 1)] });
  const doc = await importFigma(finishScene(root), { created: '2026-10-28T00:00:00.000Z' }, stubDeps());
  const g = flatItems((layerOf(doc, rect.id) as ShapeLayer).contents).find((i) => i.kind === 'gradientFill') as GradientFillItem;
  const end = (g.end as { k: [number, number] }).k;
  assert.ok(Math.abs(end[0] - 94.59) < 0.05 && Math.abs(end[1] - 243.24) < 0.05, JSON.stringify(end));
});

test('a LINE strokes Figma\'s outline: the path is the centreline of strokeGeometry, round caps inset by half the weight', async () => {
  const line = node('LINE', 'Progress', 314, 0, rot(0, 23, 406), {
    strokes: [solid(0.4, 0.3, 1)],
    strokeWeight: 6,
    strokeAlign: 'CENTER',
    strokeCap: 'ROUND',
    strokeGeometry: [{ path: 'M3 -6 C1.34315 -6 0 -4.65685 0 -3 C0 -1.34315 1.34315 0 3 0 L311 0 C312.657 0 314 -1.34315 314 -3 C314 -4.65685 312.657 -6 311 -6 L3 -6 Z', windingRule: 'NONZERO' }],
  });
  const root = node('FRAME', 'Root', 360, 520, rot(0), { children: [line], fills: [solid(1, 1, 1)] });
  const doc = await importFigma(finishScene(root), { created: '2026-10-28T00:00:00.000Z' }, stubDeps());
  const l = layerOf(doc, line.id) as ShapeLayer;
  const p = (flatItems(l.contents).find((i) => i.kind === 'path') as PathItem).path as { k: BezierPath };
  assert.deepEqual(p.k.v, [[3, -3], [311, -3]]);
  const st = flatItems(l.contents).find((i) => i.kind === 'stroke') as StrokeItem;
  assert.equal(st.cap, 2);
  assert.deepEqual(validate(doc), []);
  assert.deepEqual(lint(doc).filter((i) => i.level === 'error'), [], 'the node box (anchor) check accepts the offset centreline');
  assert.ok(lint(doc).some((i) => i.code === 'AABB_NODE_BOX'));
});

test('a dashed rectangle keeps Figma\'s geometry (dash phase) with a half-dash Offset and STROKE_DASH_APPROX', async () => {
  const rect = node('RECTANGLE', 'Dashed', 56, 56, rot(0, 10, 10), {
    strokes: [solid(0.6, 0.6, 0.7)],
    strokeWeight: 1.5,
    strokeAlign: 'CENTER',
    cornerRadius: 14,
    strokeDashes: [6, 4],
    fillGeometry: [{ path: 'M0 14 C0 6.26801 6.26801 0 14 0 L42 0 C49.732 0 56 6.26801 56 14 L56 42 C56 49.732 49.732 56 42 56 L14 56 C6.26801 56 0 49.732 0 42 L0 14 Z', windingRule: 'NONZERO' }],
  });
  const root = node('FRAME', 'Root', 100, 100, rot(0), { children: [rect], fills: [solid(1, 1, 1)] });
  const doc = await importFigma(finishScene(root), { created: '2026-10-28T00:00:00.000Z' }, stubDeps());
  const items = flatItems((layerOf(doc, rect.id) as ShapeLayer).contents);
  assert.ok(!items.some((i) => i.kind === 'rect'), 'no parametric Rect: AE starts its dashes at another corner');
  const path = (items.find((i) => i.kind === 'path') as PathItem).path as { k: BezierPath };
  assert.deepEqual(path.k.v[0], [0, 14]);
  const st = items.find((i) => i.kind === 'stroke') as StrokeItem;
  assert.deepEqual(st.dashOffset, { k: 3 });
  assert.ok(doc.report.some((i) => i.code === 'STROKE_DASH_APPROX'));
  assert.ok(!doc.report.some((i) => i.code === 'SQUIRCLE_BAKED'));
});

test('TEXT_REFLOW_RISK warns when the resolved face wraps a line Figma kept whole', async () => {
  const text = node('TEXT', 'Body', 139, 15, rot(0, 17, 83), {
    characters: 'Every version, kept safe.',
    style: { fontFamily: 'Inter', fontStyle: 'Regular', fontSize: 12, lineHeightPx: 15, textAutoResize: 'HEIGHT', textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP' },
    fills: [solid(0.4, 0.4, 0.5)],
  } as Partial<FNode>);
  const root = node('FRAME', 'Root', 200, 120, rot(0), { children: [text], fills: [solid(1, 1, 1)] });
  const resolved = { file: '/x/Inter-Regular.ttf', faceIndex: 0, psName: 'Inter-Regular', stage: 'family-style', candidates: ['Inter-Regular'], metrics: { upm: 2048, asc: 1984, desc: 494, lineGap: 0, capHeight: 1490, xHeight: 1118 } };
  const deps = stubDeps({
    match: (() => resolved) as never,
    figmaBaselines: (() => ({ L: 15, firstBaseline: 12, lines: 1 })) as never,
    predictLines: () => ({ lines: ['Every version, kept ', 'safe.'] }),
  });
  const doc = await importFigma(finishScene(root), { created: '2026-10-28T00:00:00.000Z' }, deps);
  const warn = doc.report.find((i) => i.code === 'TEXT_REFLOW_RISK' && i.level === 'warn');
  assert.ok(warn, JSON.stringify(doc.report.filter((i) => i.code.startsWith('TEXT'))));
  assert.deepEqual((warn?.data as { predicted: number; figma: number }).predicted, 2);
});

test('a face slightly wider than Figma\'s gets the box widened (away from the justification side) until Figma\'s lines come back', async () => {
  for (const [align, just, dx] of [['LEFT', 0, 0], ['RIGHT', 1, -0.75], ['CENTER', 2, -0.375]] as const) {
    const text = node('TEXT', 'Body', 139, 15, rot(0, 17, 83), {
      characters: 'Every version, kept safe.',
      style: { fontFamily: 'Inter', fontStyle: 'Regular', fontSize: 12, lineHeightPx: 15, textAutoResize: 'HEIGHT', textAlignHorizontal: align, textAlignVertical: 'TOP' },
      fills: [solid(0.4, 0.4, 0.5)],
    } as Partial<FNode>);
    const root = node('FRAME', 'Root', 200, 120, rot(0), { children: [text], fills: [solid(1, 1, 1)] });
    const resolved = { file: '/x/Inter-Regular.ttf', faceIndex: 0, psName: 'Inter-Regular', stage: 'family-style', candidates: ['Inter-Regular'], metrics: { upm: 2048, asc: 1984, desc: 494, lineGap: 0, capHeight: 1490, xHeight: 1118 } };
    const deps = stubDeps({
      match: (() => resolved) as never,
      figmaBaselines: (() => ({ L: 15, firstBaseline: 12, lines: 1 })) as never,
      // the string needs 139.5 px of advance, half a pixel more than Figma's box
      predictLines: (_t: string, _f: unknown, _s: number, o: { width: number }) => ({ lines: o.width >= 139.5 ? ['Every version, kept safe.'] : ['Every version, kept ', 'safe.'] }),
    });
    const doc = await importFigma(finishScene(root), { created: '2026-10-28T00:00:00.000Z' }, deps);
    assert.ok(!doc.report.some((i) => i.code === 'TEXT_REFLOW_RISK' && i.level === 'warn'), align);
    const layer = doc.comps[0]?.layers.find((l) => l.kind === 'text');
    assert.ok(layer && layer.kind === 'text');
    const d = (layer.doc as { k: { box?: { size: [number, number] }; justification: number } }).k;
    assert.equal(d.justification, just);
    assert.equal(d.box?.size[0], 139.75, 'one step of headroom past the 139.5 px the prediction needs');
    assert.equal(layer.place?.predicted.boxWidenPx, 0.75);
    assert.deepEqual(layer.place?.boxTopLeft, [17 + dx, 83], align);
    assert.deepEqual(lint(doc).filter((i) => i.level === 'error'), [], `${align}: lint subtracts boxWidenPx`);
  }
});
