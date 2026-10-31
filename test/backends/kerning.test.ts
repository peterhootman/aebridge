// Kerning in the preview: Inter 3.19 sets "Today" narrower than its advances and After Effects draws it so, on the live frames of
// the section 7 example (phase2-requests-live.md, from live-exit item 1). Every backend draws from chars[], so the projection
// carries the kerned advance. The positions here are worked out from the face, not from another render.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AeirProject, TextDocument, TextLayer } from '../../src/ir/types.ts';
import { openRenderFont, project } from '../../src/lottie/index.ts';
import { pairKern } from '../../src/lottie/glyphs.ts';
import { decodePng, type BackendName, type Bitmap, type LottieDoc } from '../../src/render/index.ts';
import { sceneFile } from './fixtures.ts';
import { interFont, rendererFor, unavailable, type BackendRenderer } from './harness.ts';

const BACKENDS: BackendName[] = ['canvaskit', 'skottie-native', 'browser'];
const open = new Map<BackendName, BackendRenderer>();
after(async () => {
  for (const r of open.values()) await r.close();
});
async function renderer(b: BackendName): Promise<BackendRenderer> {
  let r = open.get(b);
  if (!r) {
    r = await rendererFor(b);
    open.set(b, r);
  }
  return r;
}

const SIZE = 40;
const AT = 20;
const TRACK = 12;
const TEXT = 'Today';

/** One line of `text` at [AT, 110] whose tracking is keyed linearly from TRACK to 0 over 30 frames. */
function scene(text: string): AeirProject {
  const doc = JSON.parse(readFileSync(sceneFile('text-animator'), 'utf8')) as AeirProject;
  const comp = doc.comps[0]!;
  const layers = comp.layers as TextLayer[];
  const title = layers[0]!;
  const tracked = layers[1]!;
  const d = (tracked.doc as { k: TextDocument }).k;
  d.text = text;
  d.size = SIZE;
  tracked.transform.position = { k: [AT, 110] };
  const sel = tracked.animators[0]!.selectors[0]!;
  tracked.animators = [{ name: 'aeb', selectors: [sel], props: { tracking: { keys: [{ t: 0, v: TRACK }, { t: 30, v: 0 }] } } }];
  comp.layers = comp.layers.filter((l) => l !== title);
  return doc;
}

const font = (): ReturnType<typeof openRenderFont> => openRenderFont(interFont('font:inter'));

/** The left edge of each glyph's ink, in px from AT: advance by advance, kerned or not, with `track` px after every glyph. */
function inkLefts(text: string, track: number, kerned: boolean): number[] {
  const f = font();
  const k = SIZE / f.unitsPerEm;
  const cps = Array.from(text);
  let pen = 0;
  return cps.map((c, i) => {
    const g = f.glyphForCodePoint(c.codePointAt(0) as number);
    const left = pen + g.bbox.minX * k;
    pen += (g.advanceWidth + (kerned && i + 1 < cps.length ? pairKern(f, c, cps[i + 1] as string) : 0)) * k + track;
    return left;
  });
}

/** Where ink starts, per run of inked columns. */
function runs(b: Bitmap): number[] {
  const out: number[] = [];
  let was = false;
  for (let x = 0; x < b.width; x++) {
    let ink = false;
    for (let y = 70; y < 125 && !ink; y++) ink = (b.data[(y * b.width + x) * 4] as number) < 128;
    if (ink && !was) out.push(x);
    was = ink;
  }
  return out;
}

test('"Today" kerns in Inter Regular, so these frames can tell', () => {
  const f = font();
  assert.ok(pairKern(f, 'T', 'o') < 0);
  const close = inkLefts(TEXT, 0, true);
  const wide = inkLefts(TEXT, 0, false);
  assert.ok((wide[4] as number) - (close[4] as number) > 1.5, `${wide} against ${close}`);
});

for (const backend of BACKENDS) {
  test(`kerning on ${backend}: every glyph where the face puts it, while tracking animates`, async (t) => {
    const why = unavailable(backend);
    if (why) {
      t.skip(why);
      return;
    }
    const fonts = [interFont('font:inter')];
    const { lottie } = project(scene(TEXT), { fonts });
    const frames = [0, 6, 15];
    const pngs = await (await renderer(backend)).frames(lottie as unknown as LottieDoc, frames, fonts);
    pngs.forEach((png, n) => {
      const frame = frames[n] as number;
      const track = TRACK * (1 - frame / 30);
      const got = runs(decodePng(png));
      const want = inkLefts(TEXT, track, true).map((x) => x + AT);
      const wrong = inkLefts(TEXT, track, false).map((x) => x + AT);
      assert.equal(got.length, want.length, `frame ${frame}: ink runs ${got} against ${want}`);
      got.forEach((x, i) => {
        // the column a glyph's ink starts in, as the 0.75 px of TEXT_GATES.shift reads it: anti-aliasing adds up to a pixel
        assert.ok(Math.abs(x - (want[i] as number)) <= 1.25, `frame ${frame} glyph ${i}: ink at ${x}, the face says ${want[i]}`);
      });
      assert.ok(Math.abs((got[4] as number) - (wrong[4] as number)) > 1, `frame ${frame}: the last glyph sits where no kerning would put it (${got[4]})`);
    });
  });
}

for (const backend of BACKENDS) {
  test(`all caps on ${backend}: the capitals After Effects draws, whether or not the text kerns`, async (t) => {
    const why = unavailable(backend);
    if (why) {
      t.skip(why);
      return;
    }
    const fonts = [interFont('font:inter')];
    const f = font();
    const typed = (text: string, caps?: 'ALL'): AeirProject => {
      const doc = scene(text);
      const layer = doc.comps[0]?.layers[0] as TextLayer;
      const d = (layer.doc as { k: TextDocument }).k;
      if (caps) d.caps = caps;
      layer.animators = [];
      return doc;
    };
    // HOME has no kerned pair and TODAY has: the first is what lottie-web drew in lower case
    assert.ok(Array.from('HOM').every((c, i) => pairKern(f, c, 'OME'[i] as string) === 0));
    assert.ok(pairKern(f, 'T', 'O') !== 0);
    for (const [low, up] of [['home', 'HOME'], ['today', 'TODAY']] as const) {
      const [got] = await (await renderer(backend)).frames(project(typed(low, 'ALL'), { fonts }).lottie as unknown as LottieDoc, [0], fonts);
      const [want] = await (await renderer(backend)).frames(project(typed(up), { fonts }).lottie as unknown as LottieDoc, [0], fonts);
      assert.deepEqual(runs(decodePng(got as Uint8Array)), runs(decodePng(want as Uint8Array)), `${low} as all caps against ${up} as typed`);
    }
  });
}
