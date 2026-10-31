// A morph, a time remap and a text animator drawn through the real projection: the pixels each frame must have, worked out
// from the scene and not from another render, on every backend that exists here. Scenes are test/backends/<name>/.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AeirProject } from '../../src/ir/types.ts';
import { project } from '../../src/lottie/index.ts';
import { decodePng, type BackendName, type Bitmap, type LottieDoc } from '../../src/render/index.ts';
import { sceneFile } from './fixtures.ts';
import { interFont, rendererFor, unavailable, type BackendRenderer } from './harness.ts';

const BACKENDS: BackendName[] = ['canvaskit', 'skottie-native', 'browser'];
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

const scene = (name: string): AeirProject => JSON.parse(readFileSync(sceneFile(name), 'utf8')) as AeirProject;

async function framesOf(b: BackendName, doc: AeirProject, frames: number[], text = false): Promise<Bitmap[]> {
  const fonts = text ? [interFont('font:inter')] : [];
  const { lottie } = project(doc, { fonts });
  const pngs = await (await renderer(b)).frames(lottie as unknown as LottieDoc, frames, fonts);
  return pngs.map((p) => decodePng(p));
}

const at = (b: Bitmap, x: number, y: number): number[] => {
  const o = (y * b.width + x) * 4;
  return [b.data[o] as number, b.data[o + 1] as number, b.data[o + 2] as number, b.data[o + 3] as number];
};
const opaque = (b: Bitmap, x: number, y: number): boolean => (at(b, x, y)[3] as number) > 240;
const empty = (b: Bitmap, x: number, y: number): boolean => (at(b, x, y)[3] as number) < 15;

for (const backend of BACKENDS) {
  test(`morph on ${backend}: a square at frame 0, half way (the eased segment) at 15, the star at 30`, async (t) => {
    const why = unavailable(backend);
    if (why) {
      t.skip(why);
      return;
    }
    const [f0, f15, f30] = (await framesOf(backend, scene('morph'), [0, 15, 30])) as [Bitmap, Bitmap, Bitmap];
    // the square's corner pixel is inside at 0, the star's tip outside
    assert.ok(opaque(f0, 55, 55), `corner ${at(f0, 55, 55)}`);
    assert.ok(empty(f0, 100, 30), `tip ${at(f0, 100, 30)}`);
    // the ease is 0.5 at frame 15 of 30: vertex (50,50) sits at (67.5,67.5), the top mid (100,50) at (100,35)
    assert.ok(empty(f15, 60, 60), `the corner left ${at(f15, 60, 60)}`);
    assert.ok(opaque(f15, 75, 75), `inside the halfway corner ${at(f15, 75, 75)}`);
    assert.ok(opaque(f15, 100, 40), `the tip's way up ${at(f15, 100, 40)}`);
    assert.ok(empty(f15, 100, 30), `past the tip ${at(f15, 100, 30)}`);
    // the star: its tips, none of the square's corners
    assert.ok(opaque(f30, 100, 30), `tip ${at(f30, 100, 30)}`);
    assert.ok(empty(f30, 55, 55), `corner ${at(f30, 55, 55)}`);
    assert.deepEqual(at(f30, 100, 100).slice(0, 3).map((v) => Math.round(v / 10)), [3, 5, 23], 'the fill');
  });

  test(`time remap on ${backend}: the nested comp plays backwards`, async (t) => {
    const why = unavailable(backend);
    if (why) {
      t.skip(why);
      return;
    }
    // nested: a 50 px square whose x runs 0 to 150 over 30 frames; the comp shows nested frame 30 - f
    const [f0, f15, f30] = (await framesOf(backend, scene('time-remap'), [0, 15, 30])) as [Bitmap, Bitmap, Bitmap];
    assert.ok(opaque(f0, 175, 100), `frame 0 shows the end ${at(f0, 175, 100)}`);
    assert.ok(empty(f0, 25, 100), `${at(f0, 25, 100)}`);
    assert.ok(opaque(f15, 100, 100), `frame 15 shows x 75 ${at(f15, 100, 100)}`);
    assert.ok(empty(f15, 25, 100) && empty(f15, 175, 100), 'neither end');
    assert.ok(opaque(f30, 25, 100), `frame 30 shows the start ${at(f30, 25, 100)}`);
    assert.ok(empty(f30, 175, 100), `${at(f30, 175, 100)}`);
  });

  test(`text animator on ${backend}: the selection grows over the text, keyed tracking closes up`, async (t) => {
    const why = unavailable(backend);
    if (why) {
      t.skip(why);
      return;
    }
    const doc = scene('text-animator');
    const [f0, f15, f30] = (await framesOf(backend, doc, [0, 15, 30], true)) as [Bitmap, Bitmap, Bitmap];
    // Title: baseline y 110, glyphs 17 px tall, moved 40 px up by the animator wherever the selection has reached
    const ink = (b: Bitmap, x0: number, x1: number, y0: number, y1: number): number => {
      let n = 0;
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) if ((at(b, x, y)[0] as number) < 128) n++;
      return n;
    };
    const left = (b: Bitmap, band: [number, number]): number => ink(b, 20, 60, band[0], band[1]);
    const right = (b: Bitmap, band: [number, number]): number => ink(b, 80, 130, band[0], band[1]);
    const up: [number, number] = [50, 72];
    const rest: [number, number] = [90, 112];
    assert.ok(left(f0, rest) > 40 && left(f0, up) === 0, 'frame 0: an empty selection leaves the text where it is');
    assert.ok(left(f15, up) > 40 && left(f15, rest) === 0, 'frame 15: the selection covers the left half');
    assert.ok(right(f15, rest) > 40 && right(f15, up) === 0, 'frame 15: the right half is not selected yet');
    assert.ok(right(f30, up) > 40 && left(f30, up) > 40, 'frame 30: the whole text is up');
    assert.equal(ink(f30, 20, 180, 92, 112), 0, 'frame 30: nothing left at rest');
    // Tracked: 20 px per glyph at frame 0, none at 30, so the text's right edge comes in by 60 px
    const edge = (b: Bitmap): number => {
      let e = -1;
      for (let y = 140; y < 165; y++) for (let x = 0; x < b.width; x++) if ((at(b, x, y)[0] as number) < 128 && x > e) e = x;
      return e;
    };
    const closed = edge(f0) - edge(f30);
    assert.ok(Math.abs(closed - 60) <= 1, `the tracked text closed by ${closed} px (expected 60)`);
    assert.ok(edge(f15) < edge(f0) && edge(f15) > edge(f30));
  });

  test(`document tracking on ${backend}: 300 per mille of 24 px adds 7.2 px per glyph, and a keyed document swaps text and tracking`, async (t) => {
    const why = unavailable(backend);
    if (why) {
      t.skip(why);
      return;
    }
    const doc = scene('text-tracking');
    const [tracked, later] = (await framesOf(backend, doc, [0, 20], true)) as [Bitmap, Bitmap];
    const plain = structuredClone(doc);
    const l = plain.comps[0]!.layers[0] as { doc: { k: { tracking: number } } };
    l.doc.k.tracking = 0;
    const [untracked] = (await framesOf(backend, plain, [0], true)) as [Bitmap];
    const edge = (b: Bitmap, y0: number, y1: number): number => {
      let e = -1;
      for (let y = y0; y < y1; y++) for (let x = 0; x < b.width; x++) if ((at(b, x, y)[0] as number) < 128 && x > e) e = x;
      return e;
    };
    const added = edge(tracked, 60, 85) - edge(untracked, 60, 85);
    assert.ok(Math.abs(added - 5 * 7.2) <= 1.5, `five gaps added ${added} px`);
    assert.ok(edge(later, 120, 145) < edge(tracked, 120, 145), 'the second document tracks less');
  });
}
