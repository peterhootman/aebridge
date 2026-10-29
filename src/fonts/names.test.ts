import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeFamily,
  normalizeStyle,
  psStyleSuffix,
  sfProCandidates,
  styleKey,
  styleTokens,
  tn5902Arbitrary,
  tn5902Named,
} from './names.ts';

test('the same weight spelled three ways normalizes to one key (followup-4: Figma Inter, Google Fonts, Apple)', () => {
  for (const s of ['Semi Bold', 'SemiBold', 'Semibold', 'Demi Bold', 'DemiBold', 'Demibold', 'semi-bold', 'Semi_Bold']) {
    assert.equal(normalizeStyle(s), 'semibold', s);
  }
  assert.equal(normalizeStyle('Extra Light'), normalizeStyle('UltraLight'));
  assert.equal(normalizeStyle('ExtraBold'), normalizeStyle('Ultra Bold'));
  assert.equal(normalizeStyle('Heavy'), normalizeStyle('Black'));
  assert.equal(normalizeStyle('Condensed'), normalizeStyle('Narrow'));
  assert.equal(normalizeStyle('Extended'), normalizeStyle('Wide'));
});

test('regular words drop out and italic synonyms fold into italic', () => {
  for (const s of ['Regular', 'Normal', 'Book', 'Roman', 'Plain', '']) assert.equal(normalizeStyle(s), '', s);
  for (const s of ['Italic', 'Oblique', 'Regular Italic', 'It', 'Slanted']) assert.equal(normalizeStyle(s), 'italic', s);
  assert.equal(normalizeStyle('Bold Italic'), normalizeStyle('BoldOblique'));
  assert.equal(normalizeStyle('SemiBold Italic'), normalizeStyle('Demi Bold Italic'));
  assert.equal(normalizeStyle('Medium It'), 'italic medium');
});

test('unknown words survive normalization', () => {
  assert.deepEqual(styleTokens('Display Bold'), ['bold', 'display']);
  assert.notEqual(normalizeStyle('Caption'), normalizeStyle('Regular'));
});

test('styleKey: penpot weight table, italic and width', () => {
  assert.deepEqual(styleKey('Thin'), { weight: 100, italic: false });
  assert.deepEqual(styleKey('ExtraLight Italic'), { weight: 200, italic: true });
  assert.deepEqual(styleKey('Light'), { weight: 300, italic: false });
  assert.deepEqual(styleKey('Regular'), { weight: 400, italic: false });
  assert.deepEqual(styleKey('Medium'), { weight: 500, italic: false });
  assert.deepEqual(styleKey('Semi Bold'), { weight: 600, italic: false });
  assert.deepEqual(styleKey('Bold'), { weight: 700, italic: false });
  assert.deepEqual(styleKey('Extra Bold'), { weight: 800, italic: false });
  assert.deepEqual(styleKey('Black Italic'), { weight: 900, italic: true });
  assert.deepEqual(styleKey('Condensed Bold'), { weight: 700, italic: false, width: 'condensed' });
  // compound names first: 'extrabold' is never read as 'bold'
  assert.equal(styleKey('ExtraBold').weight, 800);
  assert.equal(styleKey('Display Semibold').weight, 600);
});

test('family keys: case, separators, optical size suffix, Variable, the SF Pro alias', () => {
  assert.equal(normalizeFamily('Inter'), 'inter');
  assert.equal(normalizeFamily('Inter 18pt'), 'inter');
  assert.equal(normalizeFamily('Inter Variable'), 'inter');
  assert.equal(normalizeFamily('Open_Sans'), normalizeFamily('Open Sans'));
  assert.equal(normalizeFamily('SF Pro Text'), normalizeFamily('SF Pro Display'));
  assert.equal(normalizeFamily('SF Pro'), 'sfpro');
  assert.notEqual(normalizeFamily('Roboto'), normalizeFamily('Roboto Condensed'));
});

test('TN5902 instance names: named and arbitrary', () => {
  assert.equal(tn5902Named('Inter Variable', 'Semi Bold'), 'InterVariable-SemiBold');
  assert.equal(tn5902Named('InterVariableItalic', 'SemiBold Italic'), 'InterVariableItalic-SemiBoldItalic');
  const axes = [
    { tag: 'opsz', def: 14 },
    { tag: 'wght', def: 400 },
  ];
  assert.equal(tn5902Arbitrary('InterVariable', axes, { opsz: 14, wght: 450 }), 'InterVariable_450wght');
  assert.equal(tn5902Arbitrary('InterVariable', axes, { opsz: 20.5, wght: 612.34567 }), 'InterVariable_20.5opsz_612.346wght');
  assert.equal(tn5902Arbitrary('InterVariable', axes, { opsz: 14, wght: 400 }), 'InterVariable');
});

test('PostScript style suffixes and the SF Pro alias stage (scottlaren)', () => {
  assert.equal(psStyleSuffix('Semi Bold'), 'SemiBold');
  assert.equal(psStyleSuffix('Bold Italic'), 'BoldItalic');
  assert.equal(psStyleSuffix('Regular Italic'), 'Italic');
  assert.equal(psStyleSuffix('Book'), 'Regular');
  assert.deepEqual(sfProCandidates('SF Pro Text', 'Semibold'), ['SFProText-Semibold', 'SFPro-Semibold', 'SFProDisplay-Semibold']);
  assert.deepEqual(sfProCandidates('SF Pro Display', 'Bold Italic'), ['SFProDisplay-BoldItalic', 'SFPro-BoldItalic', 'SFProText-BoldItalic']);
  assert.deepEqual(sfProCandidates('SF Pro', 'Italic'), ['SFProText-Italic', 'SFPro-Italic', 'SFProDisplay-Italic']);
});
