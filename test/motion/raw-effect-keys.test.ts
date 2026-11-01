// A raw effect's param names its own matchName, which typed-map has no row for, so its ease family comes from that row and not from
// the length of the value: the matrix's Raw Point and Raw Color rows failed on 2 and 3 eases where After Effects takes 1.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import type { AeirProject, Layer } from '../../src/ir/types.ts';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { rangeOf } from '../../src/motion/compile.ts';
import { buildAndRun } from '../fake-ae/test-helpers.ts';
import { buildEaseMatrix } from './build-ease-matrix.ts';

function layer(matchName: string, param: string, sample: number | number[]): Layer {
  return { effects: [{ kind: 'raw', matchName, params: [{ matchName: param, value: { keys: [{ t: 0, v: sample }] } }] }] } as unknown as Layer;
}

const POINTER = '/effects/0/params/0/value';

test('a raw param takes its family from the matchnames row of its own name', () => {
  assert.deepEqual(trackInfoOf(POINTER, layer('ADBE Tile', 'ADBE Tile-0001', [1, 2])), { kind: 'spatial', arity: 1, tanDims: 2 });
  assert.deepEqual(trackInfoOf(POINTER, layer('ADBE Fill', 'ADBE Fill-0002', [1, 0, 0])), { kind: 'color', arity: 1 });
  assert.deepEqual(trackInfoOf(POINTER, layer('ADBE Gaussian Blur 2', 'ADBE Gaussian Blur 2-0001', 5)), { kind: 'oneD', arity: 1 });
});

test('a param with no row falls back as it did, and a pointer into a typed effect is unchanged', () => {
  assert.equal(trackInfoOf(POINTER, layer('ADBE Nothing', 'ADBE Nothing-0001', [1, 2])), undefined);
  const typed = { effects: [{ kind: 'dropShadow' }] } as unknown as Layer;
  assert.deepEqual(trackInfoOf('/effects/0/opacity', typed), { kind: 'oneD', arity: 1 });
  assert.equal(trackInfoOf('/effects/3/params/0/value', layer('ADBE Tile', 'ADBE Tile-0001', [1, 2])), undefined);
});

test('a raw param has its range from its own row, in AE\'s units, so a baked overshoot on one stops there', () => {
  assert.deepEqual(rangeOf(POINTER, layer('ADBE Drop Shadow', 'ADBE Drop Shadow-0002', 50), []), [0, 255]);
  assert.deepEqual(rangeOf('/effects/0/opacity', { effects: [{ kind: 'dropShadow' }] } as unknown as Layer, []), [0, 1], 'the typed handle holds 0..1, the emitter scales it');
  assert.equal(rangeOf(POINTER, layer('ADBE Nothing', 'ADBE Nothing-0001', 5), []), null);
});

test('a raw Color handed as a triple passes the gate on a correct build: AE reads it back as RGBA, and the build says so', () => {
  const doc = buildEaseMatrix();
  const comp = doc.comps[0] as AeirProject['comps'][number];
  comp.layers = comp.layers.filter((l) => l.name.startsWith('Raw Color'));
  for (const l of comp.layers) {
    const v = (l.effects[0] as unknown as { params: { value: { keys: { v: number[] }[] } }[] }).params[0]?.value;
    for (const k of v?.keys ?? []) k.v = k.v.slice(0, 3);
  }
  const built = buildAndRun(doc, { buildId: '01JBEASEMATRIX000000000000' });
  try {
    const r = checkEases({ snapshot: built.snapshot, expected: built.expected, actual: channelPrecision(built.run.export), run: built.run.run });
    assert.deepEqual(r.failures.slice(0, 3), []);
    assert.ok(r.keys > 100, `${r.keys} keys`);
  } finally {
    built.cleanup();
  }
});
