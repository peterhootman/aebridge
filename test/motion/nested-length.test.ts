// L-15 and L-25: a longer comp takes what it nests along, with what a stretch plays of it, and never ends short of the host.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lint } from '../../src/ir/index.ts';
import type { AeirProject, Comp, PrecompLayer } from '../../src/ir/types.ts';
import { runScript } from '../../src/motion/run.ts';
import { fixture, script } from './api-util.ts';

const named = (d: AeirProject, name: string): Comp => d.comps.find((c) => c.name === name) as Comp;
const spinnerLayer = (d: AeirProject): PrecompLayer => named(d, 'Home').layers.find((l) => l.kind === 'precomp') as PrecompLayer;

function scene(edit: (home: Comp, spinner: Comp, layer: PrecompLayer) => void): AeirProject {
  const doc = fixture();
  const layer = spinnerLayer(doc);
  delete (layer as Partial<PrecompLayer>).timeRemap;
  edit(named(doc, 'Home'), named(doc, 'Spinner'), layer);
  return doc;
}

const lengthen = (doc: AeirProject, to: number | string, more = ''): AeirProject => runScript(script(`
  import { motion } from 'aeb/motion';
  export default motion('Home', ({ comp, sel }) => { ${more} comp.duration(${JSON.stringify(to)}); });
`), doc, { script: 'motion/test.js' });

test('a stretched precomp lengthens by what the stretch plays, so no frame of the host goes blank', () => {
  const out = lengthen(scene((home, spinner, layer) => {
    layer.stretch = 200;
    spinner.durationFrames = home.durationFrames / 2;
    layer.outPoint = home.durationFrames;
  }), '4s');
  assert.equal(named(out, 'Spinner').durationFrames, 60, '120 host frames at stretch 200');
  assert.deepEqual(out.report.filter((i) => i.code === 'PRECOMP_RUNS_OUT'), []);
  assert.equal(out.report.filter((i) => i.code === 'COMP_NESTED_LENGTHENED').length, 1);
});

test('PRECOMP_RUNS_OUT reads a stretch: 45 frames at 200 last 90, and a layer to 120 runs out at 90', () => {
  const doc = scene((home, spinner, layer) => {
    layer.stretch = 200;
    spinner.durationFrames = 45;
    home.durationFrames = 120;
    layer.outPoint = 120;
  });
  const row = lint(doc, 'ae').find((i) => i.code === 'PRECOMP_RUNS_OUT');
  assert.match(row?.message ?? '', /ends at frame 90 of it/);
  const fine = scene((home, spinner, layer) => {
    layer.stretch = 200;
    spinner.durationFrames = 60;
    home.durationFrames = 120;
    layer.outPoint = 120;
  });
  assert.deepEqual(lint(fine, 'ae').filter((i) => i.code === 'PRECOMP_RUNS_OUT'), []);
});

test('a reversed precomp stays out of it: it plays its comp from the end', () => {
  const doc = scene((_home, _spinner, layer) => { layer.stretch = -100; });
  assert.deepEqual(lint(doc, 'ae').filter((i) => i.code === 'PRECOMP_RUNS_OUT'), []);
});

test('a nested comp at a low rate lengthens up, so it never ends short of the host', () => {
  const twelve = scene((home, spinner, layer) => {
    home.fps = 60;
    home.durationFrames = 60;
    spinner.fps = 12;
    spinner.durationFrames = 12;
    layer.outPoint = 60;
  });
  const out = lengthen(twelve, 62);
  assert.equal(named(out, 'Spinner').durationFrames, 13, '12.4 nested frames take 13');
  assert.deepEqual(out.report.filter((i) => i.code === 'PRECOMP_RUNS_OUT'), []);
  const rate = scene((home, spinner, layer) => {
    home.durationFrames = 90;
    spinner.fps = 24;
    spinner.durationFrames = 72;
    layer.outPoint = 90;
  });
  const longer = lengthen(rate, 93);
  assert.equal(named(longer, 'Spinner').durationFrames, 75);
  assert.deepEqual(longer.report.filter((i) => i.code === 'PRECOMP_RUNS_OUT'), []);
});

test('the rate and the start time both count, and a whole number of frames takes no extra one', () => {
  const late = scene((home, spinner, layer) => {
    home.durationFrames = 90;
    spinner.durationFrames = 60;
    layer.startTime = 30;
    layer.outPoint = 90;
  });
  assert.equal(named(lengthen(late, 120), 'Spinner').durationFrames, 90);
  const rate = scene((home, spinner, layer) => {
    home.durationFrames = 90;
    spinner.fps = 24;
    spinner.durationFrames = 72;
    layer.outPoint = 90;
  });
  assert.equal(named(lengthen(rate, 120), 'Spinner').durationFrames, 96, '120 frames at 30 are 96 at 24, not 97');
});

test('a layer that ended early does not take its comp along', () => {
  const early = scene((home, _spinner, layer) => {
    home.durationFrames = 90;
    layer.outPoint = 60;
  });
  assert.equal(named(lengthen(early, 120), 'Spinner').durationFrames, named(early, 'Spinner').durationFrames);
});

test('a spring the comp end cut says so when the comp grows past it, naming the frame', () => {
  const out = lengthen(fixture(), 120, "comp.duration(60); sel('Fab').position.spring({ to: [320, 640], at: 50, stiffness: 60, damping: 6 });");
  const row = out.report.find((i) => i.code === 'SPRING_CLIPPED' && i.level === 'warn');
  assert.match(row?.message ?? '', /stopped at frame 60 by the comp end, and comp Home now runs on to frame 120/);
  const above = runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ comp, sel }) => { comp.duration(120); sel('Fab').position.spring({ to: [320, 640], at: 50, stiffness: 60, damping: 6 }); });
  `), fixture(), { script: 'motion/test.js' });
  assert.equal(above.report.filter((i) => i.code === 'SPRING_CLIPPED' && i.level === 'warn').length, 0);
});

const remapped = (keys: string, duration = ''): AeirProject => runScript(script(`
  import { motion } from 'aeb/motion';
  export default motion('Home', ({ comp, sel }) => { sel('Spinner:precomp').timeRemap.keys(${keys}); ${duration} });
`), fixture(), { script: 'motion/test.js' });

const runsOut = (doc: AeirProject) => lint(doc, 'ae').filter((i) => i.code === 'PRECOMP_RUNS_OUT').map((i) => (i.data as { frame?: number } | undefined)?.frame);

test('a time remap that reaches its comp\'s end warns, naming the frame the picture goes: AE and the preview draw nothing there', () => {
  // the fixture's Spinner runs 90 frames in a 90 frame host
  assert.deepEqual(runsOut(remapped('[[0, 0], [30, 90]]')), [30], 'fast-forward: frame 90 of 90 has no picture, on AE too (handoff/lc-remap-01)');
  assert.deepEqual(runsOut(remapped('[[0, 0], [90, 90]]', "comp.duration('4s');")), [90], 'keyed before the host grew, and a remap is not lengthened (L-15)');
  assert.deepEqual(runsOut(remapped('[[0, 90]]')), [0], 'one key on the end holds there from the start');
});

test('a remap value outside its comp refuses: After Effects fails the layer in the run with "Value 4 out of range 0 to 2" (L-37)', () => {
  const refused = (keys: string, frame: number): void => {
    assert.throws(() => remapped(keys), (e: Error & { code?: string; items?: { code: string; message: string; data?: { range?: number[] } }[] }) => {
      assert.equal(e.code, 'MOTION_LINT_FAILED');
      const row = e.items?.find((i) => i.code === 'IR_VALUE_RANGE');
      assert.ok(row, 'IR_VALUE_RANGE names the key');
      assert.match(row.message, new RegExp(`holds frame ${frame} of comp Spinner, outside the 0 to 90`));
      assert.deepEqual(row.data?.range, [0, 90]);
      return true;
    });
  };
  refused('[[0, 0], [30, 180]]', 180);
  refused('[[0, 120]]', 120);
  refused('[[0, -10], [30, 30]]', -10);
});

test('a spring on a remap stops at the comp\'s end as it stops at any range, so the build has a value AE takes (L-37)', () => {
  const out = runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion('Home', ({ sel }) => { sel('Spinner:precomp').timeRemap.spring({ from: 0, to: 88, at: 0, stiffness: 120, damping: 6 }); });
  `), fixture(), { script: 'motion/test.js' });
  const keys = (spinnerLayer(out).timeRemap as { keys: { v: number }[] }).keys;
  assert.equal(Math.max(...keys.map((k) => k.v)), 90);
  assert.ok(out.report.some((i) => i.code === 'BAKE_VALUE_CLAMPED'));
  assert.deepEqual(lint(out, 'ae').filter((i) => i.code === 'IR_VALUE_RANGE'), []);
});

test('a remap that stays inside its comp says nothing: the last usable value is the end less a frame, and a key at the end past the layer draws no blank', () => {
  assert.deepEqual(runsOut(remapped('[[0, 0], [90, 45]]')), []);
  assert.deepEqual(runsOut(remapped('[[0, 0], [89, 89]]')), []);
  assert.deepEqual(runsOut(remapped('[[0, 0], [90, 90]]')), [], 'frame 89 asks for frame 89, and the layer ends there');
});
