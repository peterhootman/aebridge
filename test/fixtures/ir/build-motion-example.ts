// Generates test/fixtures/ir/motion-example.aeir.json, the scene the section 7 example runs against (ruling P2-1 in
// docs/dev-notes/phase2-contracts.md: the Phase 0 fixture has three layers and none of the example's selectors).
//
//   node --experimental-strip-types --no-warnings test/fixtures/ir/build-motion-example.ts          writes the file
//   node --experimental-strip-types --no-warnings test/fixtures/ir/build-motion-example.ts --check  fails when it differs
//
// The scene is a hand-written REST-shaped Figma tree put through the real importFigma and the real planner, so guide
// names, helpers, plan decisions, AABB boxes and text placement are what workflow 1 produces and nothing
// here repeats them by hand. What each node is for, by the line of the example that needs it:
//   Card (12:30)         sel('Card'): a non-clipping FRAME with a fill and a stroke, so it imports as the `▽ Card` guide with
//                        `» Card bg` and `» Card stroke` helpers (card.fill(0), card.stroke(0), ruling P2-9)
//   Card/List/Item *     selAll('Card/List/Item *'): List is a plain container, four rectangles in Figma child order
//   Card title, price    selAll(':text', { within: card }): two text layers under Card
//   Hero (12:50)         sel('#12:50')
//   Fab (12:40)          sel('Fab'): an ellipse the spring moves
//   Menu, Close          the morph: one contour each, 12 vertices and 8 vertices (ruling P2-11); Close is a hidden node
//   Spinner (12:60)      sel('Spinner:precomp'): an INSTANCE that imports as a component precomp with its nested comp; its dot is
//                        keyed once round the ring (keySpinnerDot), or a time remap would have nothing to show on a frame
//   Header (12:10)       sel('Header'): a GROUP of two layers, the multi-layer group handle that fades
// Font: Inter with no resolved face, the same document on a machine with or without Inter installed (CI has none).
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { importFigma } from '../../../src/figma/import.ts';
import { finishScene, solid, stubDeps } from '../../../src/figma/test-util.ts';
import type { FNode } from '../../../src/figma/types.ts';
import { lint, validate } from '../../../src/ir/index.ts';
import type { AeirProject, Layer } from '../../../src/ir/types.ts';
import { applyPlan, planIsolation } from '../../../src/plan/index.ts';

export const FIXTURE_PATH = path.join(import.meta.dirname, 'motion-example.aeir.json');
const CREATED = '2026-10-30T00:00:00.000Z';

type Matrix = [[number, number, number], [number, number, number]];
const at = (x: number, y: number): Matrix => [[1, 0, x], [0, 1, y]];

function fnode(id: string, type: string, name: string, x: number, y: number, w: number, h: number, extra: Partial<FNode> = {}): FNode {
  return {
    id, name, type, visible: true, blendMode: 'PASS_THROUGH', relativeTransform: at(x, y), size: { x: w, y: h }, fills: [], strokes: [],
    strokeWeight: 1, strokeAlign: 'INSIDE', effects: [], children: [], ...extra,
  } as FNode;
}

const rectPath = (w: number, h: number): { path: string; windingRule: 'NONZERO' }[] => [{ path: `M0 0L${w} 0L${w} ${h}L0 ${h}L0 0Z`, windingRule: 'NONZERO' }];

function rectangle(id: string, name: string, x: number, y: number, w: number, h: number, paint: ReturnType<typeof solid>, extra: Partial<FNode> = {}): FNode {
  return fnode(id, 'RECTANGLE', name, x, y, w, h, { fills: [paint], fillGeometry: rectPath(w, h), ...extra });
}

function ellipse(id: string, name: string, x: number, y: number, d: number, extra: Partial<FNode> = {}): FNode {
  const r = d / 2;
  const k = 0.5522847498 * r;
  const p = `M${d} ${r}C${d} ${r + k} ${r + k} ${d} ${r} ${d}C${r - k} ${d} 0 ${r + k} 0 ${r}C0 ${r - k} ${r - k} 0 ${r} 0C${r + k} 0 ${d} ${r - k} ${d} ${r}Z`;
  return fnode(id, 'ELLIPSE', name, x, y, d, d, { fillGeometry: [{ path: p, windingRule: 'NONZERO' }], ...extra });
}

function text(id: string, name: string, x: number, y: number, w: number, characters: string, fontSize: number, fontStyle: 'Regular' | 'Bold'): FNode {
  const lineHeightPx = Math.round(fontSize * 1.21 * 100) / 100;
  return fnode(id, 'TEXT', name, x, y, w, lineHeightPx, {
    characters,
    fills: [solid(0.09, 0.1, 0.13)],
    fillGeometry: [],
    style: {
      fontFamily: 'Inter', fontPostScriptName: `Inter-${fontStyle}`, fontStyle, fontWeight: fontStyle === 'Bold' ? 700 : 400, fontSize, lineHeightPx,
      lineHeightUnit: 'INTRINSIC_%', letterSpacing: 0, textAutoResize: 'WIDTH_AND_HEIGHT', textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP',
    },
  } as Partial<FNode>);
}

// The hamburger as one closed contour of 12 vertices: three bars joined along x = 0 by edges of zero width, which the closing
// edge retraces, so only the bars fill. Size 24 x 18, clockwise.
const MENU_PATH = 'M0 0L24 0L24 2L0 2L0 8L24 8L24 10L0 10L0 16L24 16L24 18L0 18Z';
// The X as one closed contour of 8 vertices: four arm tips and the four notches between them, clockwise, starting at the top
// left tip. Size 24 x 24.
const CLOSE_PATH = 'M0 0L12 9.5L24 0L14.5 12L24 24L12 14.5L0 24L9.5 12Z';

export function homeScene(): FNode {
  const ink = solid(0.09, 0.1, 0.13);
  const accent = solid(0.18, 0.36, 1);
  const items = [1, 2, 3, 4].map((n, i) => rectangle(`12:${33 + n}`, `Item ${n}`, 0, i * 48, 320, 40, solid(0.91, 0.93, 0.97), { cornerRadius: 8 }));
  const list = fnode('12:33', 'FRAME', 'List', 20, 84, 320, 184, { clipsContent: false, children: items } as Partial<FNode>);
  const card = fnode('12:30', 'FRAME', 'Card', 20, 280, 360, 288, {
    fills: [solid(1, 1, 1)],
    fillGeometry: rectPath(360, 288),
    strokes: [solid(0.82, 0.85, 0.9)],
    strokeWeight: 1,
    strokeAlign: 'INSIDE',
    strokeGeometry: [],
    cornerRadius: 0,
    clipsContent: false,
    children: [list, text('12:31', 'Card title', 20, 20, 120, 'Today', 20, 'Bold'), text('12:32', 'Card price', 20, 52, 120, '$12.00', 14, 'Regular')],
  } as Partial<FNode>);
  const header = fnode('12:10', 'GROUP', 'Header', 0, 0, 400, 64, {
    children: [rectangle('12:11', 'Header bar', 0, 0, 400, 64, solid(0.13, 0.16, 0.24)), text('12:12', 'Header title', 56, 20, 120, 'Home', 20, 'Bold')],
  } as Partial<FNode>);
  (header.children?.[1] as FNode).fills = [solid(1, 1, 1)];
  const hero = rectangle('12:50', 'Hero', 20, 112, 360, 152, accent);
  const fab = ellipse('12:40', 'Fab', 320, 720, 56, { fills: [accent] });
  const menu = fnode('12:20', 'VECTOR', 'Menu', 16, 23, 24, 18, { fills: [solid(1, 1, 1)], fillGeometry: [{ path: MENU_PATH, windingRule: 'NONZERO' }] });
  const close = fnode('12:21', 'VECTOR', 'Close', 16, 20, 24, 24, { visible: false, fills: [solid(1, 1, 1)], fillGeometry: [{ path: CLOSE_PATH, windingRule: 'NONZERO' }] });
  const spinner = fnode('12:60', 'INSTANCE', 'Spinner', 180, 700, 40, 40, {
    componentId: '12:61',
    clipsContent: false,
    children: [
      ellipse('I12:60;12:62', 'Spinner ring', 0, 0, 40, { fills: [solid(0.82, 0.85, 0.9)] }),
      ellipse('I12:60;12:63', 'Spinner dot', 16, 2, 8, { fills: [accent] }),
    ],
  } as Partial<FNode>);
  // Figma child order: first child at the bottom of the stack
  return fnode('12:1', 'FRAME', 'Home', 0, 0, 400, 800, {
    fills: [solid(0.96, 0.96, 0.97)],
    fillGeometry: rectPath(400, 800),
    clipsContent: true,
    children: [hero, card, spinner, fab, header, menu, close],
  } as Partial<FNode>);
}

/**
 * One linear turn of the dot round the ring over nested frames 0 to 30, the range the example's time remap plays. The layer pivots
 * on the ring's center, so it stays where the design has it at rest. A Figma frame holds no keys, so this goes in after the import.
 */
function keySpinnerDot(doc: AeirProject): void {
  const dot = doc.comps.find((c) => c.name === 'Spinner')?.layers.find((l) => l.name === 'Spinner dot') as Layer;
  dot.transform.anchor = { k: [4, 18] };
  dot.transform.position = { k: [20, 20] };
  // a diagonal handle is a straight line: compile writes LINEAR
  dot.transform.rotation = { keys: [{ t: 0, v: 0, easeOut: { x: 0.5, y: 0.5 } }, { t: 30, v: 360, easeIn: { x: 0.5, y: 0.5 } }], owner: 'import' };
}

function pretty(doc: AeirProject): string {
  return JSON.stringify(doc, null, 2) + '\n';
}

/** Equal apart from the hash of calibration.json, which moves whenever anything in that file does. */
export function sameFixture(committed: AeirProject, built: AeirProject): boolean {
  const c = structuredClone(committed);
  c.calibration.sha256 = built.calibration.sha256;
  return pretty(c) === pretty(built);
}

export async function buildMotionExample(): Promise<AeirProject> {
  const scene = finishScene(homeScene());
  scene.fileKey = 'MOTIONEXAMPLE';
  scene.version = '1';
  scene.access = 'mcp';
  const assetDir = mkdtempSync(path.join(os.tmpdir(), 'aeb-motion-example-'));
  try {
    const doc = await importFigma(scene, { created: CREATED, assetDir, fps: 30, durationFrames: 90, pixelScale: 1, name: 'home' }, stubDeps({ planIsolation, applyPlan }));
    keySpinnerDot(doc);
    return doc;
  } finally {
    rmSync(assetDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
  const doc = await buildMotionExample();
  const schema = validate(doc);
  const items = lint(doc, 'ae');
  const errors = [...schema, ...items].filter((i) => i.level === 'error');
  if (errors.length) {
    console.error(JSON.stringify(errors.slice(0, 10), null, 2));
    process.exit(1);
  }
  const text2 = pretty(doc);
  if (process.argv.includes('--check')) {
    if (!sameFixture(JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as AeirProject, doc)) {
      console.error('motion-example.aeir.json differs from what the generator produces');
      process.exit(1);
    }
    console.log('motion-example.aeir.json is current');
  } else {
    writeFileSync(FIXTURE_PATH, text2);
    console.log(`wrote ${path.relative(process.cwd(), FIXTURE_PATH)}: ${doc.comps.map((c) => `${c.name} ${c.layers.length} layers`).join(', ')}`);
  }
}
