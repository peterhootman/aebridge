// The measured call order is a gate only if breaking it fails. Each case edits the built bundle's runtime or exporter the way a
// plausible bug would, runs it in the fake and names how it must fail: a violation (the fake fails the run), a failed layer (the
// AE error the probes measured, or the runtime's own readback), or a row of the exit harness.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { channelPrecision, checkEases } from '../../src/motion/check.ts';
import { buildEaseMatrix } from '../motion/build-ease-matrix.ts';
import { buildAndRun, type BuiltRun } from './test-helpers.ts';
import { FakeAeError } from './types.ts';

const CELLS = [
  '1D Rotation custom', '1D Opacity hold', 'Scale custom', '2D Rect Size custom', 'Spatial Position custom', 'Time Remap custom', 'TEXT_DOCUMENT hold', 'Separated Position custom',
  'Roving extra', 'Selector Index Start extra', 'Hold one side, BEZIER in extra',
];

function small(): ReturnType<typeof buildEaseMatrix> {
  const doc = buildEaseMatrix();
  doc.comps[0]!.layers = doc.comps[0]!.layers.filter((l) => CELLS.includes(l.name));
  return doc;
}

function patchFile(file: string, from: string | RegExp, to: string): void {
  const text = readFileSync(file, 'latin1');
  const next = text.replace(from, to);
  assert.notEqual(next, text, `the anchor ${String(from)} is gone from ${path.basename(file)}: update this test`);
  writeFileSync(file, next, 'latin1');
}

const runtime = (from: string | RegExp, to: string) => (dir: string): void => patchFile(path.join(dir, 'lib', 'aeb-runtime.jsx'), from, to);
const exporter = (from: string | RegExp, to: string) => (dir: string): void => patchFile(path.join(dir, 'aeb-export.jsx'), from, to);

function failedLayers(b: BuiltRun): string[] {
  return Object.values(b.run.run.layers).flatMap((l) => (l.failed ? [JSON.stringify(l.failed)] : []));
}

function withBroken(patch: (dir: string) => void, check: (b: BuiltRun) => void): void {
  const b = buildAndRun(small(), { patch });
  try {
    check(b);
  } finally {
    b.cleanup();
  }
}

const harness = (b: BuiltRun): ReturnType<typeof checkEases> => checkEases({ snapshot: b.snapshot, expected: b.expected, actual: channelPrecision(b.run.export), run: b.run.run });

test('the untouched bundle is clean, so every failure below comes from its own edit', () => {
  withBroken(() => undefined, (b) => {
    assert.deepEqual(failedLayers(b), []);
    assert.deepEqual(harness(b).failures, []);
  });
});

test('a LINEAR re-assert after an ease fails the run (6.5 step 6)', () => {
  assert.throws(
    () => buildAndRun(small(), { patch: runtime(/p\.setTemporalEaseAtKey\(k, setIn\[i\], setOut\[i\]\);/, "p.setTemporalEaseAtKey(k, setIn[i], setOut[i]); p.setInterpolationTypeAtKey(k, AEB.interp('LINEAR'), AEB.interp('LINEAR'));") }),
    (e: unknown) => e instanceof FakeAeError && e.code === 'VIOLATIONS' && /LINEAR_REASSERT_AFTER_EASE/.test(e.message),
  );
});

test('the wrong ease arity for a ThreeD or TwoD property is the measured AE error and fails the layer', () => {
  withBroken(runtime(/AEB\.easeArity = function \(pvtName\) \{/, 'AEB.easeArity = function (pvtName) { return 1;'), (b) => {
    const failed = failedLayers(b);
    assert.equal(failed.length, 2, failed.join('\n'));
    assert.match(failed[0] as string, /Value array does not have [23] elements/);
    assert.ok(b.run.calls.traps['ease-arity']);
  });
});

test('time remap keys not replaced: AE\'s two default keys stay and the readback fails the layer (6.5 step 1)', () => {
  withBroken(runtime(/keepOne: true,\s*scale: 1 \/ fps/, 'scale: 1 / fps'), (b) => {
    assert.ok(b.run.calls.traps['time-remap-two-keys']);
    assert.match(failedLayers(b).join(), /KEY_READBACK/);
  });
});

test('time remap cleared to no keys, what 6.5 step 1 used to say: remapping goes off and the layer fails (measured p16 e)', () => {
  withBroken(runtime(/AEB\.parkKey\(p, times\);/, 'AEB.clearKeys(p);'), (b) => {
    assert.ok(b.run.calls.traps['time-remap-last-key']);
    assert.match(failedLayers(b).join(), /hidden/);
  });
});

test('writing Position_0 without separating first is the hidden-property error (6.5 step 2)', () => {
  withBroken(runtime(/\.dimensionsSeparated = true;/, '.dimensionsSeparated = false;'), (b) => {
    assert.match(failedLayers(b).join(), /hidden/);
  });
});

test('separating a Position that has eased keys is the measured loss, and the fake records it (6.5 step 2)', () => {
  withBroken(runtime(/AEB\.readbackKeys\(ctx, getProp, keys, info, setIn, setOut, times, ord\);/, "if (mn === 'ADBE Rotate Z') { getProp().propertyGroup(1).property('ADBE Position').setValuesAtTimes([0, 1], [[0, 0], [1, 1]]); getProp().propertyGroup(1).property('ADBE Position').setTemporalEaseAtKey(1, [new KeyframeEase(0, 50)], [new KeyframeEase(0, 50)]); getProp().propertyGroup(1).property('ADBE Position').dimensionsSeparated = true; } AEB.readbackKeys(ctx, getProp, keys, info, setIn, setOut, times, ord);"), (b) => {
    assert.ok(b.run.calls.traps['separate-discards-eases']);
  });
});

test('2-element tangents on ThreeD_SPATIAL Position are the measured AE error (6.5 step 7)', () => {
  withBroken(runtime(/if \(pvtName === 'ThreeD_SPATIAL'\) \{\s*return 3;/, "if (pvtName === 'ThreeD_SPATIAL') {\n    return 2;"), (b) => {
    assert.match(failedLayers(b).join(), /Value array does not have 3 elements/);
    assert.ok(b.run.calls.traps['spatial-tangent-arity']);
  });
});

test('the HOLD side of a one-sided key not written after the ease: the readback fails the layer (6.5 step 5)', () => {
  withBroken(runtime(/if \(ae\.interpIn === 'HOLD' \|\| ae\.interpOut === 'HOLD'\) \{\s*p\.setInterpolationTypeAtKey\(k,/, "if (false) {\n      p.setInterpolationTypeAtKey(k,"), (b) => {
    assert.match(failedLayers(b).join(), /KEY_READBACK/);
  });
});

test('the selector triple before Units is refused (pessimistic, P2-25): the animator fails and the layer records it', () => {
  withBroken(runtime(/AEB\.SELECTOR_ADVANCED, sp\.concat\(\[AEB\.RANGE_ADVANCED\]\), mp\.concat\(\[AEB\.RANGE_ADVANCED\]\), info\);\s*AEB\.writeSelectorRows\(ctx, layer, sel, sel\.units === 2 \? AEB\.SELECTOR_INDEX : AEB\.SELECTOR_PERCENT, sp, mp, info\);/, "sel.units === 2 ? AEB.SELECTOR_INDEX : AEB.SELECTOR_PERCENT, sp, mp, info);\n  AEB.writeSelectorRows(ctx, layer, sel, AEB.SELECTOR_ADVANCED, sp.concat([AEB.RANGE_ADVANCED]), mp.concat([AEB.RANGE_ADVANCED]), info);"), (b) => {
    assert.match(failedLayers(b).join(), /hidden/);
    assert.ok(b.run.calls.traps['selector-hidden-triple']);
  });
});

test('an exporter that rounds eases fails the bit tier and passes readback, as a print with 3 decimals would', () => {
  withBroken(exporter('out.push({ speed: AEB.exact(list[i].speed), influence: AEB.exact(list[i].influence) });', 'out.push({ speed: Math.round(list[i].speed * 1000) / 1000, influence: Math.round(list[i].influence * 1000) / 1000 });'), (b) => {
    const c = harness(b);
    assert.equal(c.pass, false);
    assert.deepEqual([...new Set(c.failures.map((f) => f.tier))], ['bit']);
  });
});

test('an exporter that loses a field fails on that field: tangents, flags, the separated followers, animators', () => {
  withBroken(exporter(/ae\.tanOut = AEB\.X\.copy\(p\.keyOutSpatialTangent\(k\)\);/, ''), (b) => {
    assert.ok(harness(b).failures.some((f) => f.field === 'tanOut[0]'));
  });
  withBroken(exporter(/ae\.roving = p\.keyRoving\(k\) === true;/, ''), (b) => {
    assert.ok(harness(b).failures.some((f) => f.field === 'roving'));
  });
  withBroken(exporter(/if \(mn === 'ADBE Position_0' \|\| mn === 'ADBE Position_1'\) \{\s*return separated \? null : '';/, "if (mn === 'ADBE Position_0' || mn === 'ADBE Position_1') {\n      return '';"), (b) => {
    assert.ok(harness(b).failures.some((f) => f.pointer === '/transform/position/x' && f.actual === 'leaf missing'));
  });
  withBroken(exporter("AEB.X.TEXT_KEEP = { 'ADBE Text Document': 1, 'ADBE Text Animators': 1 };", "AEB.X.TEXT_KEEP = { 'ADBE Text Document': 1 };"), (b) => {
    assert.ok(harness(b).failures.some((f) => f.pointer.startsWith('/animators/') && f.actual === 'leaf missing'));
  });
});

test('animators go on after the text placement, so keyed tracking cannot disturb the baseline readback (P2-25)', () => {
  const doc = buildEaseMatrix();
  doc.comps[0]!.layers = doc.comps[0]!.layers.filter((l) => l.name === 'Animator Tracking custom');
  assert.equal(doc.comps[0]!.layers.length, 1);
  const mark = (name: string): string => `app.project.items.addFolder('order-${name}');`;
  const patch = (dir: string): void => {
    runtime(/AEB\.textReadback = function \(ctx, layer, L, info, anchor\) \{/, `$&\n  ${mark('placement')}`)(dir);
    runtime(/AEB\.writeAnimators = function \(ctx, layer, L, info\) \{/, `$&\n  ${mark('animators')}`)(dir);
  };
  const b = buildAndRun(doc, { patch });
  try {
    const made = b.run.calls.entries.filter((e) => e.kind === 'call' && e.member === 'addFolder').map((e) => String(e.args?.[0] ?? '')).filter((n) => n.startsWith('order-'));
    assert.deepEqual(made, ['order-placement', 'order-animators']);
  } finally {
    b.cleanup();
  }
});
