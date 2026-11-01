// The compare across several frames of an animated comp: which layers exist at a frame, what a nested comp shows, and text
// gates that read the real moving ink. What passes must be right and what cannot be judged must say so: a moved glyph fails,
// an active animator keeps its gates on the real ink, motion blur is measured and not gated.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AeirProject, Layer, TextDocument, TextLayer } from '../../src/ir/types.ts';
import { project } from '../../src/lottie/index.ts';
import { activeAt, compare, compareReport, decodePng, documentAt, encodePng, growRect, leafAtFrame, movesAt, nestedFrame, textAtFrame, type BackendName, type LottieDoc } from '../../src/render/index.ts';
import { bounds } from '../../src/shared/index.ts';
import { run, tempDir } from '../../src/cli/test-util.ts';
import { sceneFile } from './fixtures.ts';
import { interFont, rendererFor, unavailable, type BackendRenderer } from './harness.ts';

const scene = (name: string): AeirProject => JSON.parse(readFileSync(sceneFile(name), 'utf8')) as AeirProject;
const open = new Map<BackendName, BackendRenderer>();
async function renderer(b: BackendName): Promise<BackendRenderer> {
  let r = open.get(b);
  if (!r) {
    r = await rendererFor(b);
    open.set(b, r);
  }
  return r;
}
after(async () => {
  for (const r of open.values()) await r.close();
});

const rendered = async (b: BackendName, doc: AeirProject, frames: number[]): Promise<Uint8Array[]> => {
  const fonts = [interFont('font:inter')];
  return (await renderer(b)).frames(project(doc, { fonts }).lottie as unknown as LottieDoc, frames, fonts);
};
const textOf = (doc: AeirProject, name: string): TextLayer => doc.comps[0]!.layers.find((l) => l.name === name) as TextLayer;

/** A candidate frame moved `dx` px to the right, comp sized: the defect a text gate exists for. */
function shifted(png: Uint8Array, dx: number, region: { y0: number; y1: number }): Uint8Array {
  const b = decodePng(png);
  const data = new Uint8Array(b.data);
  for (let y = region.y0; y < region.y1; y++) {
    for (let x = b.width - 1; x >= 0; x--) {
      for (let c = 0; c < 4; c++) data[(y * b.width + x) * 4 + c] = (x >= dx ? b.data[(y * b.width + x - dx) * 4 + c] : b.data[(y * b.width) * 4 + c]) as number;
    }
  }
  return encodePng({ width: b.width, height: b.height, data });
}

test('activeAt: in point inclusive, out point exclusive', () => {
  const l = { inPoint: 10, outPoint: 20 };
  assert.deepEqual([9, 10, 19, 20].map((f) => activeAt(l, f)), [false, true, true, false]);
});

test('nestedFrame: time remap, else start time and stretch', () => {
  assert.equal(nestedFrame({ timeRemap: { keys: [{ t: 0, v: 30 }, { t: 30, v: 0 }] }, startTime: 0 }, 10, 30), 20);
  assert.equal(nestedFrame({ startTime: 12 }, 20, 30), 8);
  assert.equal(nestedFrame({ startTime: 0, stretch: 200 }, 20, 30), 10);
});

test('documentAt and textAtFrame read a keyed document at the frame, not the first key', () => {
  const doc = scene('text-tracking');
  const keyed = textOf(doc, 'Keyed');
  assert.equal(documentAt(keyed, 14).text, 'HIXO');
  assert.equal(documentAt(keyed, 15).text, 'OXIH');
  const second = (keyed.doc as { keys: { v: TextDocument }[] }).keys[1]!.v;
  second.fill = [1, 0, 0];
  second.size = 30;
  assert.deepEqual(textAtFrame(keyed, 20, 30).fills, [[1, 0, 0]]);
  assert.equal(textAtFrame(keyed, 20, 30).em, 30);
  assert.deepEqual(textAtFrame(keyed, 0, 30).fills, [[0, 0, 0]]);
});

test('an animator counts only where it acts: an empty selection or a neutral value leaves the text gated as it is', () => {
  const doc = scene('text-animator');
  const title = textOf(doc, 'Title');
  assert.deepEqual(textAtFrame(title, 0, 30), { fills: [[0, 0, 0]], em: 24, growX: 0, growY: 0, gate: true, active: [] }, 'selection end 0 at frame 0');
  const at15 = textAtFrame(title, 15, 30);
  assert.deepEqual(at15.active, ['position']);
  assert.deepEqual([at15.growX, at15.growY], [0, 40], 'the text may be 40 px above its box');
  const tracked = textOf(doc, 'Tracked');
  assert.deepEqual([textAtFrame(tracked, 0, 30).growX, textAtFrame(tracked, 0, 30).growY], [20 * 4, 0], 'tracking 20 over four glyphs, along the line');
  assert.deepEqual(textAtFrame(tracked, 30, 30).active, [], 'tracking keyed back to 0');
});

test('an Offset that carries the range off the text leaves it unselected, in either direction, and a finished reveal has no animator acting', () => {
  const doc = scene('text-animator');
  const title = textOf(doc, 'Title');
  title.animators = [{ name: 'aeb', selectors: [{ start: { k: 0 }, end: { k: 50 }, offset: { keys: [{ t: 0, v: -50 }, { t: 30, v: 100 }] }, units: 1, basedOn: 1, shape: 1, mode: 1 }], props: { position: { k: [0, 10] } } }];
  assert.deepEqual([0, 15, 30].map((f) => textAtFrame(title, f, 30).growY), [0, 10, 0]);
  title.animators = [{ name: 'aeb', selectors: [{ start: { keys: [{ t: 0, v: 0 }, { t: 30, v: 100 }] }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 }], props: { opacity: { k: 0 } } }];
  assert.deepEqual([0, 15, 30].map((f) => textAtFrame(title, f, 30).active), [['opacity'], ['opacity'], []]);
});

test('a fill animator replaces the colour the coverage reads', () => {
  const doc = scene('text-animator');
  const l = textOf(doc, 'Tracked');
  l.animators[0]!.props.fillColor = { k: [1, 0, 0] };
  assert.deepEqual(textAtFrame(l, 30, 30).fills, [[0, 0, 0], [1, 0, 0]]);
});

test('motion blur on a moving layer takes the gate away and says why; still frames keep it', () => {
  const doc = scene('spatial-position');
  const dot = doc.comps[0]!.layers[0] as Layer;
  dot.ae.motionBlur = true;
  assert.equal(movesAt(dot, 15), true);
  const moving = leafAtFrame(dot, 15);
  assert.equal(moving.gate, false);
  assert.match(moving.note as string, /motion blur/);
  const still = { ...dot, transform: { ...dot.transform, position: { k: [10, 10] as [number, number] } } } as Layer;
  assert.deepEqual(leafAtFrame(still, 15), { gate: true });
  // a still layer under a keyed parent is moving all the same
  const child = { ...still, id: 'cl:01JBG7QZ7V3M2X9K4N5P6RCHLD', parent: dot.id } as Layer;
  assert.equal(leafAtFrame(child, 15).gate, true, 'without its siblings the parent is not known');
  assert.equal(leafAtFrame(child, 15, [dot, child]).gate, false);
});

test('moving text through the D1 gates: the grown rect reads the real ink, a 3 px error still fails', async (t) => {
  const why = unavailable('skottie-native') ?? unavailable('browser');
  if (why) {
    t.skip(why);
    return;
  }
  const doc = scene('text-animator');
  const comp = doc.comps[0]!;
  const frame = 15;
  const [a] = await rendered('skottie-native', doc, [frame]);
  const [b] = await rendered('browser', doc, [frame]);
  const title = textOf(doc, 'Title');
  const motion = textAtFrame(title, frame, 30);
  const rect = growRect(bounds(doc, comp.id, title.id, { space: 'comp', at: frame }), motion.growX, motion.growY);
  const leaf = { id: title.id, rect, text: true, fills: motion.fills, em: motion.em };
  const same = compare(a as Uint8Array, b as Uint8Array, [], [], { threshold: 0.1, scale: 1, background: '#ffffff', leaves: [leaf], textIdentity: false });
  assert.equal(same.text?.layers[0]?.pass, true, JSON.stringify(same.text?.layers[0]));
  const moved = compare(a as Uint8Array, shifted(b as Uint8Array, 3, { y0: 40, y1: 125 }), [], [], { threshold: 0.1, scale: 1, background: '#ffffff', leaves: [leaf], textIdentity: false });
  assert.equal(moved.text?.layers[0]?.pass, false, JSON.stringify(moved.text?.layers[0]));
  assert.equal(moved.pass, false);
  // measured and not gated: a null verdict listed by COMPARE_UNCHECKED, never a pass
  const ungated = compare(a as Uint8Array, shifted(b as Uint8Array, 3, { y0: 40, y1: 125 }), [], [], { threshold: 0.1, scale: 1, background: '#ffffff', leaves: [{ ...leaf, gate: false, gateNote: 'moving at frame 15 with motion blur on' }], textIdentity: false, maxWindowDiff: 100000 });
  assert.equal(ungated.text?.layers[0]?.pass, null);
  assert.match(ungated.text?.layers[0]?.note as string, /motion blur/);
  assert.ok(compareReport(ungated).some((i) => i.code === 'COMPARE_UNCHECKED'));
});

test('a reveal through the D1 gates: blank, half and finished frames read the same on two engines, and a moved text still fails', async (t) => {
  const why = unavailable('skottie-native') ?? unavailable('browser');
  if (why) {
    t.skip(why);
    return;
  }
  const doc = scene('text-animator');
  const comp = doc.comps[0]!;
  const title = textOf(doc, 'Title');
  title.animators = [{ name: 'aeb', selectors: [{ start: { keys: [{ t: 0, v: 0 }, { t: 30, v: 100 }] }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1 }], props: { opacity: { k: 0 } } }];
  const frames = [0, 15, 29];
  const a = await rendered('skottie-native', doc, frames);
  const b = await rendered('browser', doc, frames);
  const verdicts = frames.map((frame, i) => {
    const m = textAtFrame(title, frame, 30);
    const rect = growRect(bounds(doc, comp.id, title.id, { space: 'comp', at: frame }), m.growX, m.growY);
    const leaf = { id: title.id, rect, text: true, fills: m.fills, em: m.em };
    return { leaf, r: compare(a[i] as Uint8Array, b[i] as Uint8Array, [], [], { threshold: 0.1, scale: 1, background: '#ffffff', leaves: [leaf], textIdentity: false }) };
  });
  const rows = verdicts.map((v) => v.r.text?.layers[0]);
  assert.notEqual(rows[0]?.pass, false, JSON.stringify(rows[0]));
  assert.equal(rows[1]?.pass, true, JSON.stringify(rows[1]));
  assert.equal(rows[2]?.pass, true, JSON.stringify(rows[2]));
  const moved = compare(a[1] as Uint8Array, shifted(b[1] as Uint8Array, 3, { y0: 40, y1: 125 }), [], [], { threshold: 0.1, scale: 1, background: '#ffffff', leaves: [verdicts[1]!.leaf], textIdentity: false });
  assert.equal(moved.text?.layers[0]?.pass, false, JSON.stringify(moved.text?.layers[0]));
});

test('verify --against ae across several frames: one compare per frame, an index, and a wrong frame fails it', async () => {
  const dir = tempDir('aeb-verify-animated-');
  try {
    const doc = scene('spatial-position');
    const ir = path.join(dir, 'scene.aeir.json');
    writeFileSync(ir, JSON.stringify(doc));
    const ev = path.join(dir, 'EVIDENCE');
    mkdirSync(ev);
    const list = [0, 15, 30];
    const pngs = await rendered('canvaskit', doc, list);
    list.forEach((f, i) => writeFileSync(path.join(ev, `frame-${f}.png`), pngs[i] as Uint8Array));
    const good = await run(['verify', 'scene.aeir.json', '--against', 'ae', 'EVIDENCE', '--backend', 'canvaskit', '-o', 'v', '--json'], dir);
    assert.equal(good.code, 0, good.stdout);
    const index = JSON.parse(readFileSync(path.join(dir, 'v', 'compare-index.json'), 'utf8')) as { frames: { frame: number; pass: boolean; compare: string }[] };
    assert.deepEqual(index.frames.map((f) => [f.frame, f.pass]), [[0, true], [15, true], [30, true]]);
    for (const f of index.frames) assert.equal((JSON.parse(readFileSync(path.join(dir, 'v', f.compare), 'utf8')) as { pass: boolean }).pass, true);
    // the AE frame of frame 30 saved under frame 15: the moving layers are in another place, and that frame alone fails
    writeFileSync(path.join(ev, 'frame-15.png'), pngs[2] as Uint8Array);
    const bad = await run(['verify', 'scene.aeir.json', '--against', 'ae', 'EVIDENCE', '--backend', 'canvaskit', '-o', 'w', '--json'], dir);
    assert.equal(bad.code, 1, bad.stdout);
    const failed = JSON.parse(readFileSync(path.join(dir, 'w', 'compare-index.json'), 'utf8')) as { frames: { frame: number; pass: boolean }[] };
    assert.deepEqual(failed.frames.map((f) => [f.frame, f.pass]), [[0, true], [15, false], [30, true]]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('aeb render --every at 24 and 29.97 fps: the frame files are comp frames and hold those frames', async () => {
  for (const fps of [24, 30000 / 1001]) {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-every-'));
    try {
      const doc = scene('spatial-position');
      doc.comps[0]!.fps = fps;
      writeFileSync(path.join(dir, 'scene.aeir.json'), JSON.stringify(doc));
      const r = await run(['render', 'scene.aeir.json', '-o', 'p', '--every', '10', '--sheet', '--gif', '--backend', 'canvaskit'], dir);
      assert.equal(r.code, 0, r.stdout);
      const manifest = JSON.parse(readFileSync(path.join(dir, 'p', 'manifest.json'), 'utf8')) as { frames: number[]; fps: number; reason: string };
      assert.deepEqual(manifest.frames, [0, 10, 20, 30]);
      assert.equal(manifest.fps, fps);
      assert.match(manifest.reason, /requested: --backend canvaskit/);
      const direct = await rendered('canvaskit', doc, manifest.frames);
      manifest.frames.forEach((f, i) => {
        const file = readFileSync(path.join(dir, 'p', 'frames', `frame-${String(f).padStart(4, '0')}.png`));
        assert.deepEqual(decodePng(new Uint8Array(file)).data, decodePng(direct[i] as Uint8Array).data, `frame ${f} at ${fps} fps`);
      });
      for (const f of ['contact.png', 'motion.gif']) assert.ok(readFileSync(path.join(dir, 'p', f)).length > 100);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
});
