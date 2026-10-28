import { test } from 'node:test';
import assert from 'node:assert/strict';
import enums from './enums.json' with { type: 'json' };

test('justification rows are the seven AE ParagraphJustification names indexed 0..6 with matching Lottie j', () => {
  assert.deepEqual(
    enums.justification.map((row) => row.index),
    [0, 1, 2, 3, 4, 5, 6],
  );
  assert.deepEqual(
    enums.justification.map((row) => row.ae),
    ['LEFT_JUSTIFY', 'RIGHT_JUSTIFY', 'CENTER_JUSTIFY', 'FULL_JUSTIFY_LASTLINE_LEFT', 'FULL_JUSTIFY_LASTLINE_RIGHT', 'FULL_JUSTIFY_LASTLINE_CENTER', 'FULL_JUSTIFY_LASTLINE_FULL'],
  );
  for (const row of enums.justification) assert.equal(row.lottie, row.index);
});

test('every Figma blend mode maps to an AE BlendingMode name that the full enum lists, with consistent Lottie and vector values', () => {
  const byAe = new Map(enums.blendingMode.map((row) => [row.ae, row]));
  assert.equal(enums.blendingMode.length, 38);
  assert.equal(new Set(enums.blendingMode.map((row) => row.ae)).size, 38);
  const figmaNames = enums.blend.map((row) => row.figma);
  assert.equal(new Set(figmaNames).size, figmaNames.length);
  assert.ok(figmaNames.includes('PASS_THROUGH') && figmaNames.includes('LUMINOSITY'));
  for (const row of enums.blend) {
    const ae = byAe.get(row.ae);
    assert.ok(ae !== undefined, `${row.figma} maps to unknown AE name ${row.ae}`);
    assert.equal(row.lottie, ae.lottie, `${row.figma}: Lottie bm differs between tables`);
    assert.equal(row.vector, ae.vector, `${row.figma}: ADBE Vector Blend Mode value differs between tables`);
  }
  // The AEUX and Bodymovin vector integers are unique where present and within the 1..29 range AE accepts (measured p05 tables).
  const vectors = enums.blendingMode.map((row) => row.vector).filter((v): v is number => v !== null);
  assert.equal(new Set(vectors).size, vectors.length);
  assert.ok(vectors.every((v) => v >= 1 && v <= 29));
  // Lottie bm values are unique except 16 (Add), which both ADD and LINEAR_DODGE project to.
  const lotties = enums.blendingMode.map((row) => row.lottie).filter((v): v is number => v !== null);
  assert.equal(new Set(lotties).size, lotties.length - 1);
  assert.deepEqual(enums.blendingMode.filter((row) => row.lottie === 16).map((row) => row.ae), ['ADD', 'LINEAR_DODGE']);
  assert.ok(lotties.every((v) => v >= 0 && v <= 17));
});

test('boolean, cap, join, fill rule, mask mode, matte and label tables carry the documented values', () => {
  assert.deepEqual(
    enums.boolean.map((row) => [row.figma, row.mode]),
    [
      [null, 1],
      ['UNION', 2],
      ['SUBTRACT', 3],
      ['INTERSECT', 4],
      ['EXCLUDE', 5],
    ],
  );
  assert.deepEqual(enums.strokeCap.map((row) => row.value), [1, 2, 3]);
  assert.deepEqual(enums.strokeJoin.map((row) => row.value), [1, 2, 3]);
  assert.deepEqual(enums.fillRule.map((row) => row.value), [1, 2]);
  assert.deepEqual(enums.maskMode.map((row) => row.ae), ['NONE', 'ADD', 'SUBTRACT', 'INTERSECT', 'LIGHTEN', 'DARKEN', 'DIFFERENCE']);
  assert.deepEqual(enums.trackMatte.map((row) => row.lottie), [1, 2, 3, 4]);
  assert.deepEqual(enums.label.map((row) => row.index), Array.from({ length: 17 }, (_, i) => i));
  const byRole = new Map<string, number>();
  for (const row of enums.label) for (const role of row.roles ?? []) byRole.set(role, row.index);
  // Section 10.4: shapes Blue 8, text Yellow 2, footage Pink 4, groups Lavender 5, precomps Sandstone 15, mattes Aqua 3, helpers Peach 6, BG Dark Green 16, removed Red 1.
  assert.deepEqual(
    ['shape', 'text', 'footage', 'group', 'precomp', 'matte', 'helper', 'bg', 'removed'].map((role) => byRole.get(role)),
    [8, 2, 4, 5, 15, 3, 6, 16, 1],
  );
});
