// Writes the documents of the live cases (docs/dev-notes/phase2-live-cases.md) under work/live/, one per case, from fixtures the repo
// already holds, so the case stays what the tests build:
//   node --experimental-strip-types --no-warnings probes/ae-26.5-macos/scripts/gen_live_cases.ts [name ...]
// REPORT.md section 18 holds what each one answered.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Comp, Keyframe, Layer, PrecompLayer, RangeSelector, ShapeLayer, TextAnimator, TextDocument, TextLayer, Vec2 } from '../../../src/ir/types.ts';
import { walkTracks } from '../../../src/shared/compile.ts';
import { stressDoc, MOTION_FIXTURE } from '../../../src/build/fixture-motion.ts';
import { MATRIX_PATH } from '../../../test/motion/build-ease-matrix.ts';

const REPO = path.resolve(import.meta.dirname, '..', '..', '..');
const OUT = path.join(REPO, 'work', 'live');
const read = (file: string): AeirProject => JSON.parse(readFileSync(file, 'utf8')) as AeirProject;
const named = (comp: Comp, name: string): Layer => {
  const l = comp.layers.find((x) => x.name === name);
  if (!l) throw new Error(`no layer ${name} in ${comp.name}`);
  return l;
};

/** The 29.97 subset of test/motion/ease-matrix.test.ts: the same filter, the speeds compiled again at the new rate. */
function m2997(): AeirProject {
  const doc = read(MATRIX_PATH);
  const comp = doc.comps[0]!;
  comp.fps = 29.97;
  comp.layers = comp.layers.filter((l) => /(cubic (inSine|outCirc)|custom|back inBack|Roving|Asymmetric)/.test(l.name));
  for (const l of comp.layers) {
    if (/Roving|Asymmetric/.test(l.name)) continue;
    walkTracks(l, (t) => {
      for (const k of t.keys) delete k.ae;
    });
  }
  return doc;
}

/** Two keyed layers of the section 7 scene in one comp: Fab shifted by 12 frames, Hero at stretch 50. */
function timing(): AeirProject {
  const doc = read(MOTION_FIXTURE);
  const comp = doc.comps[0] as Comp;
  comp.durationFrames = 120;
  comp.workArea = [0, 120];
  const keyed = (a: Vec2, b: Vec2, t0: number, t1: number): { keys: Keyframe<Vec2>[]; owner: 'motion' } => ({
    keys: [{ t: t0, v: a, easeOut: { x: 0.65, y: 0 } }, { t: t1, v: b, easeIn: { x: 0.35, y: 1 } }],
    owner: 'motion',
  });
  const shifted = named(comp, 'Fab') as Layer;
  shifted.startTime = 12;
  shifted.outPoint = 120;
  shifted.transform.position = keyed([60, 120], [300, 200], 18, 42);
  const stretched = named(comp, 'Hero') as Layer;
  stretched.stretch = 50;
  stretched.outPoint = 120;
  stretched.transform.position = keyed([120, 300], [280, 500], 6, 36);
  return doc;
}

/** The section 7 scene with its Spinner comp at 24 fps: the remap's seconds stay, the IR's values and frames follow the new rate. */
function nested24(): AeirProject {
  const doc = read(path.join(OUT, 'nested30.aeir.json'));
  const spinner = doc.comps.find((c) => c.name === 'Spinner') as Comp;
  const scale = 24 / spinner.fps;
  spinner.fps = 24;
  spinner.durationFrames = Math.ceil(spinner.durationFrames * scale);
  spinner.workArea = [0, spinner.durationFrames];
  for (const l of spinner.layers) {
    l.outPoint = spinner.durationFrames;
    walkTracks(l, (t) => {
      for (const k of t.keys) {
        k.t *= scale;
        delete k.ae;
      }
    });
  }
  for (const c of doc.comps) {
    for (const l of c.layers) {
      if (l.kind !== 'precomp' || l.comp !== spinner.id) continue;
      const remap = (l as PrecompLayer).timeRemap;
      if (remap && 'keys' in remap) {
        for (const k of remap.keys as Keyframe<number>[]) {
          k.v *= scale;
          delete k.ae;
        }
      }
    }
  }
  return doc;
}

/** What a selector draws: one text per row of 8 equal glyphs in a size that lets a glyph be read alone, on the text-animator scene. */
function textcases(): AeirProject {
  const doc = read(path.join(REPO, 'test/backends/text-animator/scene.aeir.json'));
  const comp = doc.comps[0]!;
  const [title, , white] = comp.layers as [TextLayer, Layer, Layer];
  comp.width = 900;
  comp.height = 1500;
  const size = 64;
  const full = (over: Partial<RangeSelector>): RangeSelector => ({ start: { k: 0 }, end: { k: 100 }, offset: { k: 0 }, units: 1, basedOn: 1, shape: 1, mode: 1, ...over });
  const row = (i: number, name: string, text: string, sel: Partial<RangeSelector> | null, props: TextAnimator['props']): TextLayer => {
    const l = structuredClone(title);
    l.id = `cl:01JBG7QZ7V3M2X9K4N5P6R${String(1000 + i)}`;
    l.name = name;
    l.transform.position = { k: [20, 80 + i * 90] };
    const d = (l.doc as { k: TextDocument }).k;
    d.text = text;
    d.size = size;
    d.leading = 80;
    l.animators = sel === null ? [] : [{ name: 'aeb', selectors: [full(sel)], props }];
    return l;
  };
  const zero = { opacity: { k: 0 } };
  const E = 'HHHHHHHH';
  const rows: TextLayer[] = [
    row(0, 'ref', E, null, {}),
    row(1, 'edge half', E, { end: { k: 56.25 } }, zero),
    row(2, 'opacity 50 edge half', E, { end: { k: 56.25 } }, { opacity: { k: 50 } }),
    row(3, 'round', E, { shape: 5 }, zero),
    row(4, 'smooth', E, { shape: 6 }, zero),
    row(5, 'ramp up', E, { shape: 2 }, zero),
    row(6, 'ramp down', E, { shape: 3 }, zero),
    row(7, 'triangle', E, { shape: 4 }, zero),
    row(8, 'offset past', E, { end: { k: 25 }, offset: { k: 100 } }, zero),
    row(9, 'start past end', E, { start: { k: 75 }, end: { k: 25 } }, zero),
    row(10, 'tracking last four', E, { start: { k: 50 } }, { tracking: { k: 20 } }),
    row(11, 'tracking 2 of 4', 'HHHH', { end: { k: 50 } }, { tracking: { k: 20 } }),
    row(12, 'position edge half', E, { end: { k: 56.25 } }, { position: { k: [0, -20] } }),
    row(13, 'line break', 'HH\rHH', { start: { k: 60 } }, zero),
  ];
  comp.layers = [...rows, white];
  return doc;
}

/**
 * UI Card with a hard edge under the glass chip: black to the left of the chip's middle, white to the right, above the banner. The plate
 * blurs what is below it, so a blur that fades with the plate's opacity shows on this edge, where the banner's gradient hid it. The
 * scene sits beside work/ui-card.assets, so this one writes itself to work/ and the motion script runs on it.
 */
function plateScene(): AeirProject {
  const doc = read(path.join(REPO, 'work/ui-card.aeir.json'));
  const comp = doc.comps[0]!;
  const white = read(path.join(REPO, 'test/backends/text-animator/scene.aeir.json')).comps[0]!.layers[2] as ShapeLayer;
  const block = (i: number, name: string, x: number, color: number[]): ShapeLayer => {
    const l = structuredClone(white);
    l.id = `cl:01JBG7QZ7V3M2X9K4N5P6R${2000 + i}`;
    l.name = name;
    l.outPoint = comp.durationFrames;
    l.transform.position = { k: [x, 110] };
    const g = l.contents[0] as unknown as { id: string; items: { id: string; kind: string; size?: unknown; position?: unknown; color?: unknown }[] };
    g.id = `cl:01JBG7QZ7V3M2X9K4N5P6R${2100 + i}`;
    for (const [n, it] of g.items.entries()) {
      it.id = `cl:01JBG7QZ7V3M2X9K4N5P6R${2200 + i * 10 + n}`;
      if (it.kind === 'rect') {
        it.size = { k: [120, 120] };
        it.position = { k: [0, 0] };
      }
      if (it.kind === 'fill') it.color = { k: color };
    }
    return l;
  };
  const at = comp.layers.findIndex((l) => l.name === 'Back Arrow Flipped H');
  comp.layers.splice(at, 0, block(0, 'Edge black', 221, [0, 0, 0]), block(1, 'Edge white', 341, [1, 1, 1]));
  return doc;
}

const CASES: Record<string, () => AeirProject> = {
  m2997,
  textcases,
  timing,
  nested24,
  longbake: () => stressDoc(1, 2000),
  plateScene,
  stress20: () => stressDoc(20, 300),
  stress60: () => stressDoc(60, 300),
  stress200: () => stressDoc(200, 300),
};

mkdirSync(OUT, { recursive: true });
for (const name of process.argv.length > 2 ? process.argv.slice(2) : Object.keys(CASES)) {
  const make = CASES[name];
  if (!make) throw new Error(`no case ${name}`);
  const file = path.join(name === 'plateScene' ? path.dirname(OUT) : OUT, `${name}.aeir.json`);
  writeFileSync(file, JSON.stringify(make()));
  console.log(file);
}
