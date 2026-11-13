import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import type { AeirProject, Snapshot } from '../ir/types.ts';
import { canonicalProp, canonicalValue, fingerprint } from './fingerprint.ts';
import { updatePlan } from './update.ts';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex');

test('the canonical string follows section 3.2: path|type|value, numbers to 3 decimals absolute', () => {
  assert.equal(canonicalProp({ matchPath: ['ADBE Transform Group', 'ADBE Position'], type: 'ThreeDSpatial', value: [200.00049, 150, 0] }), 'ADBE Transform Group/ADBE Position|ThreeDSpatial|200,150,0');
  assert.equal(canonicalProp({ matchPath: ['ADBE Transform Group', 'ADBE Opacity'], type: 'OneD', value: -0.0004 }), 'ADBE Transform Group/ADBE Opacity|OneD|0');
  assert.equal(canonicalValue({ closed: true, v: [[1, 2]], i: [[0, 0]], o: [[0.12345, 0]] }), '{closed=true;i=0,0;o=0.123,0;v=1,2}');
  assert.equal(canonicalValue({ text: 'Hé', size: 36, runs: [] }), '{runs=;size=36;text="Hé"}');
  assert.equal(canonicalValue(null), '');
});

test('keyed properties: times to 4 decimals of seconds, eases as speed,influence pairs, tangents', () => {
  const prop = {
    matchPath: ['ADBE Transform Group', 'ADBE Position'],
    type: 'ThreeDSpatial',
    keys: [
      { t: 0, v: [200, 170, 0], ae: { interpIn: 'BEZIER' as const, interpOut: 'BEZIER' as const, easeIn: [{ speed: 0, influence: 33.33 }], easeOut: [{ speed: 0, influence: 33.33 }], tanIn: [0, 0, 0], tanOut: [0, 0, 0] } },
      { t: 0.5000004, v: [200, 150, 0], ae: { interpIn: 'LINEAR' as const, interpOut: 'HOLD' as const, easeIn: [{ speed: 40.0004, influence: 16.6667 }], easeOut: [] } },
    ],
  };
  const want = [
    'ADBE Transform Group/ADBE Position|ThreeDSpatial|0|200,170,0|BEZIER|BEZIER|0,33.33|0,33.33|0,0,0|0,0,0',
    '0.5|200,150,0|LINEAR|HOLD|40,16.667|||',
  ].join('\n');
  assert.equal(canonicalProp(prop), want);
  assert.equal(fingerprint(prop), sha(want));
});

test('fingerprints are stable under readback noise and change with the value', () => {
  const a = { matchPath: ['ADBE Transform Group', 'ADBE Opacity'], type: 'OneD', value: 50 };
  assert.equal(fingerprint(a), fingerprint({ ...a, value: 50.0004 }));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, value: 50.001 }));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, type: 'TwoD' }));
  assert.notEqual(fingerprint(a), fingerprint({ ...a, matchPath: ['ADBE Transform Group', 'ADBE Rotate Z'] }));
  assert.match(fingerprint(a), /^[0-9a-f]{64}$/);
  assert.throws(() => fingerprint({ matchPath: [], type: 'OneD', value: 1 }), TypeError);
  assert.throws(() => fingerprint({ matchPath: ['x'], type: 'OneD', value: NaN }), RangeError);
});

test('updatePlan refuses a document no merge made, naming both build ids (P3-11)', () => {
  const merged = { meta: { buildId: 'NEW' }, comps: [] } as unknown as AeirProject;
  const base = { buildId: 'OLD' } as unknown as Snapshot;
  const plan = updatePlan(base, merged, { build: { comps: [], defs: {} } as never, expected: { comps: [] } as never, newBuildId: 'NEW', exportA: { comps: [] } as never });
  assert.equal(plan.buildId, 'OLD');
  assert.equal(plan.newBuildId, 'NEW');
  assert.deepEqual(plan.ops, []);
  assert.deepEqual(plan.report.map((r) => [r.level, r.code]), [['error', 'MERGE_REQUIRED']]);
});

test('test/fixtures/fingerprint-vectors.json: twenty pinned inputs keep their canonical strings and hashes', async () => {
  const { readFileSync } = await import('node:fs');
  const path = await import('node:path');
  const file = path.join(import.meta.dirname, '..', '..', 'test', 'fixtures', 'fingerprint-vectors.json');
  const fx = JSON.parse(readFileSync(file, 'utf8')) as { vectors: { name: string; input: Parameters<typeof fingerprint>[0]; canonical: string; sha256: string }[] };
  assert.equal(fx.vectors.length, 20);
  for (const v of fx.vectors) {
    assert.equal(canonicalProp(v.input), v.canonical, v.name);
    assert.equal(fingerprint(v.input), v.sha256, v.name);
    assert.equal(sha(v.canonical), v.sha256, v.name);
  }
  // the rounding edges the vectors pin
  const byName = new Map(fx.vectors.map((v) => [v.name, v.canonical]));
  assert.ok(byName.get('static -0')?.endsWith('|0'));
  assert.ok(byName.get('static OneD rounding up at 0.0005')?.endsWith('|50.001'));
  assert.ok(byName.get('static OneD rounding down below 0.0005')?.endsWith('|50'));
});
