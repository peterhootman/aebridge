// The preview contract rule of section 8: for every feature fixture under test/backends/, frames at three sampled times from
// two backends must agree within threshold, or the difference must be explained by a BACKEND_CANNOT_SHOW entry the fidelity
// scan already produced; otherwise the test fails. canvaskit is the reference; skottie-native and the browser are compared
// with it where they exist, and each pair that cannot run says why.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { AeirProject } from '../../src/ir/types.ts';
import { fidelity, project, type ProjectResult } from '../../src/lottie/index.ts';
import { compare, sampleFrames, type BackendName, type LottieDoc } from '../../src/render/index.ts';
import { validate } from '../../src/ir/index.ts';
import { buildScenes, FIXTURES, sceneFile, type BackendFixture } from './fixtures.ts';
import { interFont, rendererFor, unavailable, type BackendRenderer } from './harness.ts';

const THRESHOLD = 0.1;
const MAX_WINDOW_DIFF = 28;

const renderers = new Map<BackendName, Promise<BackendRenderer>>();
const renderer = (b: BackendName): Promise<BackendRenderer> => {
  let r = renderers.get(b);
  if (!r) {
    r = rendererFor(b);
    renderers.set(b, r);
  }
  return r;
};
after(async () => {
  for (const r of renderers.values()) await (await r).close();
});

function sceneOf(f: BackendFixture): { doc: AeirProject; projected: ProjectResult; fonts: ReturnType<typeof interFont>[] } {
  const doc = JSON.parse(readFileSync(sceneFile(f.name), 'utf8')) as AeirProject;
  const fonts = f.text ? [interFont('font:inter')] : [];
  return { doc, projected: project(doc, { fonts }), fonts };
}

const rows = (projected: ProjectResult, backend: BackendName): string[] => fidelity(projected.lottie, backend).map((r) => (r.data as { feature: string }).feature);

export interface Verdict {
  pass: boolean;
  frame: number;
  windowDiff: number;
  explainedBy: string[];
}

/** One frame of two backends under the rule: agree, or differ with a row of the fidelity scan behind it. */
function verdict(frame: number, a: Uint8Array, b: Uint8Array, explaining: string[], maxWindowDiff: number): Verdict {
  const res = compare(a, b, [], [], { threshold: THRESHOLD, scale: 1, background: '#ffffff', maxWindowDiff });
  if (res.pass) return { pass: true, frame, windowDiff: res.windowDiff, explainedBy: [] };
  return { pass: explaining.length > 0, frame, windowDiff: res.windowDiff, explainedBy: explaining };
}

test('the committed scenes are what test/backends/fixtures.ts builds, and they validate', () => {
  for (const [name, text] of buildScenes()) {
    assert.equal(readFileSync(sceneFile(name), 'utf8'), text, `${name}: run node --experimental-strip-types test/backends/fixtures.ts`);
    assert.deepEqual(validate(JSON.parse(text)), [], name);
  }
});

for (const fixture of FIXTURES) {
  test(`contract ${fixture.name}: three sampled frames agree across backends, or the fidelity scan explains the difference`, async (t) => {
    const { projected, fonts } = sceneOf(fixture);
    const lottie = projected.lottie as unknown as LottieDoc;
    const frames = sampleFrames(lottie, { count: 3 });
    assert.equal(frames.length, 3);
    const reference = await (await renderer('canvaskit')).frames(lottie, frames, fonts);
    for (const other of ['skottie-native', 'browser'] as const) {
      await t.test(`canvaskit against ${other}`, async (st) => {
        const why = unavailable(other);
        if (why) {
          st.skip(why);
          return;
        }
        const listed = [...(fixture.explained?.[other] ?? []), ...(fixture.explained?.canvaskit ?? [])];
        for (const row of fixture.explained?.[other] ?? []) assert.ok(rows(projected, other).includes(row), `${other} should report ${row}, got ${rows(projected, other).join(', ')}`);
        const scanned = [...rows(projected, other), ...rows(projected, 'canvaskit')];
        const explaining = listed.filter((r) => scanned.includes(r));
        const pngs = await (await renderer(other)).frames(lottie, frames, fonts);
        frames.forEach((frame, i) => {
          const v = verdict(frame, reference[i] as Uint8Array, pngs[i] as Uint8Array, explaining, fixture.maxWindowDiff ?? MAX_WINDOW_DIFF);
          st.diagnostic(`frame ${frame}: window ${v.windowDiff}${v.explainedBy.length ? `, explained by ${v.explainedBy.join(', ')}` : ''}`);
          assert.ok(v.pass, `frame ${frame}: canvaskit and ${other} differ (worst window ${v.windowDiff} pixels) and the fidelity scan explains nothing here`);
        });
      });
    }
  });
}

test('the contract can fail: two different frames with nothing to explain them are refused', async () => {
  const fixture = FIXTURES.find((f) => f.name === 'morph') as BackendFixture;
  const { projected } = sceneOf(fixture);
  const [first, last] = await (await renderer('canvaskit')).frames(projected.lottie as unknown as LottieDoc, [0, 30]);
  assert.equal(verdict(0, first as Uint8Array, last as Uint8Array, [], MAX_WINDOW_DIFF).pass, false);
  assert.equal(verdict(0, first as Uint8Array, last as Uint8Array, ['merge-paths'], MAX_WINDOW_DIFF).pass, true);
});

test('merge paths really differ on the browser, so that fixture proves the explained path', async (t) => {
  const why = unavailable('browser');
  if (why) {
    t.skip(why);
    return;
  }
  const fixture = FIXTURES.find((f) => f.name === 'merge-paths') as BackendFixture;
  const { projected } = sceneOf(fixture);
  const lottie = projected.lottie as unknown as LottieDoc;
  const [a] = await (await renderer('canvaskit')).frames(lottie, [0]);
  const [b] = await (await renderer('browser')).frames(lottie, [0]);
  assert.equal(compare(a as Uint8Array, b as Uint8Array, [], [], { threshold: THRESHOLD, scale: 1, background: '#ffffff' }).pass, false);
});
