// The identity token of a layer from `aeb import svg` or `aeb import lottie`. src/ir/ids.ts mints svg: and lt: ids and toToken writes
// them, while the runtime's two TOKEN_REs knew fig, cl and ae, so the exporter read such a layer as tokenless and minted aeb:ae:<ulid>
// over it: a legal build, then EVIDENCE_LAYER_MISSING and `aeb motion verify` exit 1 with 0 comparisons on a correct document.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import type { AeirProject, Layer } from '../../src/ir/types.ts';
import { importLottie } from '../../src/lottie/import.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { runScript } from '../../src/motion/run.ts';
import { importSvg } from '../../src/svg/import.ts';
import { buildAndRun, type BuiltRun } from '../fake-ae/test-helpers.ts';
import { script } from './api-util.ts';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect x="20" y="20" width="100" height="60" fill="#f00"/></svg>';

const LOTTIE = {
  v: '5.12.2', fr: 30, ip: 0, op: 60, w: 400, h: 400, nm: 'lot', ddd: 0, assets: [],
  layers: [{
    ddd: 0, ind: 1, ty: 4, nm: 'Box', sr: 1, st: 0, ip: 0, op: 60, ao: 0, bm: 0,
    ks: {
      o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] },
      p: { a: 1, k: [{ t: 0, s: [50, 200, 0], to: [0, 0, 0], ti: [0, 0, 0], o: { x: [0.16], y: [1] }, i: { x: [0.3], y: [1] } }, { t: 30, s: [350, 200, 0] }] },
    },
    shapes: [{ ty: 'gr', nm: 'g', it: [
      { ty: 'rc', d: 1, nm: 'r', s: { a: 0, k: [40, 40] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 0 } },
      { ty: 'fl', nm: 'f', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 }, r: 1 },
      { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } },
    ] }],
  }],
};

const runs: BuiltRun[] = [];
after(() => runs.forEach((r) => r.cleanup()));

function exported(doc: AeirProject, prefix: string): void {
  const built = buildAndRun(doc);
  runs.push(built);
  const ids = doc.comps.flatMap((c) => c.layers).map((l: Layer) => l.id).filter((id) => id.startsWith(`${prefix}:`));
  assert.ok(ids.length > 0, `no ${prefix}: layer in this document`);
  const tokens = built.run.export.comps.flatMap((c) => c.layers).map((l) => l.identity.token);
  for (const id of ids) assert.ok(tokens.includes(`aeb:${id}`), `${id} came back as ${tokens.join()}`);
  assert.equal(tokens.some((t) => t.startsWith('aeb:ae:')), false, `the exporter minted over a build's token: ${tokens.join()}`);
  const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run });
  assert.deepEqual(r.failures.slice(0, 3), []);
  assert.equal(r.pass, true);
}

test('a layer from aeb import svg keeps its token through the exporter, and the gate reads it', () => {
  const scene = importSvg(SVG, { name: 'a' });
  const name = (scene.comps[0] as AeirProject['comps'][number]).name;
  // a still has no key for the gate to read, and a gate that compares nothing fails
  exported(runScript(script(`
    import { motion } from 'aeb/motion';
    export default motion(${JSON.stringify(name)}, ({ sel }) => {
      sel('Rectangle').opacity.keys([[0, 0], [20, 100]]);
    });
  `), scene, { script: 'motion/svg.js' }), 'svg');
});

test('a layer from aeb import lottie keeps its token through the exporter, and the gate compares its keys', () => {
  exported(importLottie(LOTTIE), 'lt');
});
