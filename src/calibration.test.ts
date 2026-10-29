import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CALIBRATION, CalibrationError, calibrationRef, get, keys, normalizeOs, normalizeVersion, resolveAll, tableDigest, targetKey, targets } from './calibration.ts';

const ROOT = new URL('../', import.meta.url);

test('every entry is <name>@<target>, tagged, and every target name has a default (or is a 26.5-only fact)', () => {
  const text = readFileSync(new URL('calibration.json', ROOT), 'utf8');
  assert.equal(text.includes(String.fromCharCode(0x2014)), false, 'no em dash');
  for (const [key, e] of Object.entries(CALIBRATION.entries)) {
    assert.match(key, /^[a-zA-Z0-9.]+@(default|\d+\.\d+-(mac|win))$/, key);
    assert.ok(['measured', 'default'].includes(e.tag), key);
    if (e.tag === 'measured') {
      assert.ok(e.basis && ['run', 'lookup', 'inferred', 'bound', 'tuned'].includes(e.basis), `${key} needs a basis`);
      assert.ok(e.probe && e.source, `${key} needs probe and source`);
      assert.ok(!key.endsWith('@default'), `${key}: a default entry cannot be measured`);
    } else {
      assert.ok(key.endsWith('@default'), `${key}: a target entry must be measured`);
    }
  }
  assert.deepEqual(targets(), ['26.5-mac']);
});

test('the measured 26.5-mac entries hold the probe numbers', () => {
  const m = (k: string) => {
    const r = get(k, '26.5x89', 'Macintosh OS 26.5.1/64');
    assert.equal(r.measured, true, k);
    assert.equal(r.entry, '26.5-mac', k);
    return r.value;
  };
  // inferred and bound entries keep the target's value but read as unmeasured (3.3, 6.7)
  const inferred = (k: string) => {
    const r = get(k, '26.5x89', 'Macintosh OS 26.5.1/64');
    assert.equal(r.measured, false, k);
    assert.equal(r.entry, '26.5-mac', k);
    assert.ok(r.basis === 'inferred' || r.basis === 'bound', k);
    return r.value;
  };
  assert.equal(inferred('runtime.chunkBytes'), 262144);
  assert.equal(inferred('runtime.lineChars'), 2000);
  assert.equal(m('runtime.recursionCeiling'), 479);
  assert.equal(inferred('runtime.maxDepth'), 400);
  assert.equal(m('runtime.folderChunkChars'), 200);
  assert.equal(inferred('runtime.evidenceMaxBytes'), 524288);
  assert.equal(m('runtime.msPerShapeLayer'), 25);
  assert.equal(m('runtime.msPerShapeLayerClosed'), 5.9);
  assert.equal(m('runtime.msPerTextLayer'), 95);
  assert.equal(m('runtime.msPerPreset'), 264);
  assert.equal(inferred('runtime.msPerPresetCommand'), 60);
  assert.equal(m('runtime.msPerPayloadMB'), 1500);
  assert.equal(m('commands.deselectAll'), 2004);
  assert.equal(m('commands.convertExpressionToKeyframes'), 2639);
  assert.equal(m('commands.roveAcrossTime'), 3153);
  assert.equal(m('commands.createShapesFromVectorLayer'), 3973);
  assert.equal(m('commands.createShapesFromText'), 3781);
  assert.equal(m('commands.convertToBezierPath'), 4162);
  assert.equal(m('commands.easyEase'), 2509);
  assert.equal(m('commands.selectAll'), 23);
  assert.equal(m('commands.keyframeInterpolation'), 2227);
  assert.equal(m('commands.separateDimensions'), 3764);
  assert.equal(m('commands.fitToComp'), 2156);
  assert.equal(m('commands.autoOrient'), 2165);
  assert.equal(m('commands.hideShyLayers'), null);
  const styles = ['dropShadow', 'innerShadow', 'outerGlow', 'innerGlow', 'bevelEmboss', 'chromeFX', 'solidFill', 'gradientFill', 'frameFX'];
  styles.forEach((s, i) => assert.equal(m(`commands.layerStyles.${s}`), 9000 + i, s));
  assert.equal(m('commands.layerStyles.none'), null);
  assert.equal(m('effects.dropShadowOpacityScale'), 255);
  assert.equal(m('effects.fillOpacityScale'), 1);
  assert.equal(m('gradients.gradColorsSetValue'), false);
  assert.equal(m('gradients.gradColorsAddKey'), true);
  assert.equal(m('gradients.keyedStreamLdatBytes'), 64);
  assert.equal(m('gradients.untouchedStreamSerialized'), false);
  assert.equal(m('gradients.presetSelectionRule'), 'selected');
  assert.deepEqual(m('gradients.applyPresetMs'), [5, 23]);
  assert.equal(m('evidence.saveFrameToPngWithPrefOff'), true);
  // the basis column says which measured numbers were run as such and which are inferred from measured bounds
  assert.equal(get('runtime.recursionCeiling', '26.5', 'mac').basis, 'run');
  assert.equal(get('runtime.chunkBytes', '26.5', 'mac').basis, 'inferred');
  assert.equal(get('runtime.msPerPresetCommand', '26.5', 'mac').basis, 'inferred');
  assert.equal(get('runtime.evidenceMaxBytes', '26.5', 'mac').basis, 'bound');
  assert.equal(get('commands.easyEase', '26.5', 'mac').basis, 'lookup');
});

test('AEUX defaults are tagged default and never measured; P10 measured the 26.5-mac entries', () => {
  for (const [k, v] of [['effects.blurMultiplier', 4], ['effects.bgBlurMultiplier', 2], ['effects.shadowSoftnessMultiplier', 1], ['styles.shadowOpacityScale', 100]] as const) {
    const r = get(k, '25.1', 'win');
    assert.equal(r.value, v, k);
    assert.equal(r.measured, false, k);
    assert.equal(r.entry, 'default', k);
  }
  // probe p13_blur_shadow and p15_bgblur_kernel (probes/ae-26.5-macos/REPORT.md section 13 and 14)
  for (const [k, v] of [['effects.blurMultiplier', 1.53], ['effects.aeBlurSigmaFactor', 0.2805], ['effects.bgBlurMultiplier', 1.03], ['effects.shadowSoftnessMultiplier', 2.15], ['styles.shadowOpacityScale', 100], ['styles.innerShadowSizeMultiplier', 1], ['styles.dropShadowSizeMultiplier', 0.99]] as const) {
    const r = get(k, '26.5', 'mac');
    assert.equal(r.value, v, k);
    assert.equal(r.measured, true, k);
    // the softness is tuned by live builds within p13's per-radius range, not a probe reading (its note says how)
    assert.equal(r.basis, k === 'effects.shadowSoftnessMultiplier' ? 'tuned' : 'run', k);
  }
  for (const preset of ['GENTLE', 'QUICK', 'BOUNCY', 'SLOW']) {
    const r = get(`springs.${preset}`, '26.5', 'mac');
    assert.equal(r.measured, false, preset);
    assert.deepEqual(Object.keys(r.value as object).sort(), ['damping', 'mass', 'stiffness', 'velocity']);
  }
});

test('fallback: an unmeasured target reads the default entry with measured false, unknown names throw', () => {
  const r = get('commands.deselectAll', '24.0', 'win');
  assert.equal(r.value, null);
  assert.equal(r.measured, false);
  assert.equal(r.entry, 'default');
  const w = get('runtime.chunkBytes', '26.5', 'Windows/64');
  assert.equal(w.value, 262144);
  assert.equal(w.measured, false);
  const older = get('runtime.msPerTextLayer', 25.1, 'darwin');
  assert.equal(older.value, 95);
  assert.equal(older.measured, false);
  assert.throws(() => get('runtime.nope', '26.5', 'mac'), (e: unknown) => e instanceof CalibrationError && /no entry named/.test((e as Error).message));
  // 26.5-only facts without a default: a lookup from another target names the missing default instead of guessing
  assert.throws(() => get('gradients.keyedStreamLdatBytes', '24.0', 'mac'), /no gradients\.keyedStreamLdatBytes@default/);
  assert.equal(get('gradients.keyedStreamLdatBytes', '26.5', 'mac').value, 64);
});

test('version and os normalization', () => {
  assert.equal(normalizeVersion('26.5x89'), '26.5');
  assert.equal(normalizeVersion('24.6.1'), '24.6');
  assert.equal(normalizeVersion(25.1), '25.1');
  assert.equal(normalizeVersion('26'), '26.0');
  assert.throws(() => normalizeVersion('x'), CalibrationError);
  assert.equal(normalizeOs('Macintosh OS 26.5.1/64'), 'mac');
  assert.equal(normalizeOs('darwin'), 'mac');
  assert.equal(normalizeOs('Windows/64'), 'win');
  assert.equal(normalizeOs('win32'), 'win');
  assert.equal(targetKey('26.5x89', 'Macintosh OS 26.5.1/64'), '26.5-mac');
});

test('resolveAll covers every name and the digest is stable', () => {
  const all = resolveAll('26.5', 'mac');
  assert.deepEqual(Object.keys(all).sort(), keys());
  assert.equal(all['commands.deselectAll']?.measured, true);
  assert.equal(all['effects.blurMultiplier']?.measured, true);
  assert.equal(all['runtime.pageChars']?.measured, false);
  const win = resolveAll('26.5', 'win');
  assert.equal(Object.values(win).some((r) => r.measured), false, 'no windows run yet');
  assert.equal(win['gradients.keyedStreamLdatBytes']?.value, null);
  assert.match(tableDigest(), /^[0-9a-f]{64}$/);
  assert.equal(tableDigest(), tableDigest());
  const ref = calibrationRef(['effects.blurMultiplier', 'effects.blurMultiplier', 'effects.bgBlurMultiplier']);
  assert.deepEqual(ref, { file: 'calibration.json', sha256: tableDigest(), assumed: ['effects.bgBlurMultiplier', 'effects.blurMultiplier'] });
});

test('the P10 entries agree with the probe evidence they cite (probes/results/26.5-mac/p13_fit.json)', () => {
  const fit = JSON.parse(readFileSync(new URL('probes/results/26.5-mac/p13_fit.json', ROOT), 'utf8')) as {
    multipliers: Record<string, { value: number; per?: { multiplier: number }[] }>;
    curves: Record<string, { sigmaPerValue: number }>;
  };
  const val = (k: string): number => get(k, '26.5', 'mac').value as number;
  // within 1% of the fitter's value (rounded to two or four places in calibration.json)
  for (const k of ['effects.blurMultiplier', 'effects.aeBlurSigmaFactor', 'styles.dropShadowSizeMultiplier']) {
    const want = fit.multipliers[k]?.value as number;
    assert.ok(Math.abs(val(k) - want) <= 0.01 * want, `${k}: calibration ${val(k)}, p13 ${want}`);
  }
  assert.ok(Math.abs(val('effects.aeBlurSigmaFactor') - (fit.curves.gaussianBlur?.sigmaPerValue as number)) < 1e-9);
  // the inner shadow: Figma r8 maps to size 8.02 (1.0023)
  assert.ok(Math.abs(val('styles.innerShadowSizeMultiplier') - (fit.multipliers['styles.innerShadowSizeMultiplier']?.value as number)) <= 0.01);
  // the tuned softness lies within the probe's per-radius multipliers, stretched by the 3% the r24 gate needed past the
  // largest of them (2.10); it is a stated exception, not a probe reading
  const per = (fit.multipliers['effects.shadowSoftnessMultiplier']?.per ?? []).map((p) => p.multiplier);
  assert.ok(per.length >= 4);
  assert.ok(val('effects.shadowSoftnessMultiplier') >= Math.min(...per) && val('effects.shadowSoftnessMultiplier') <= 1.03 * Math.max(...per), `softness ${val('effects.shadowSoftnessMultiplier')} against ${per.join(', ')}`);
  // the background blur is Gaussian Blur (Legacy), measured by p15 (REPORT.md section 14), not by p13's retired Gaussian
  // Blur 2 group: its entry must cite p15
  assert.match(String(CALIBRATION.entries['effects.bgBlurMultiplier@26.5-mac']?.probe ?? ''), /p15/);
});
