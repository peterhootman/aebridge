// AE's own first-baseline hang for box text (ARCHITECTURE 10.13 and section 4: the "d" yMax rule must reproduce
// the p03 numbers or this test fails and says which face). The p03 values are box top to first baseline read on
// After Effects 26.5 (probes/ae-26.5-macos/REPORT.md section 3: baselineLocs[1] - boxTextPos[1], 300 x 150 box,
// rounded by AE to 0.01 px). Paradoximus's table (AE 26.2, size 100, NOTES.md section 2) is checked for the four of
// his eleven faces this Mac ships (the other seven are Windows or third-party fonts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { aeFirstBaseline } from './metrics.ts';
import { buildIndex } from './scan.ts';
import { match } from './match.ts';
import { vendorFontDir } from './vendor.ts';

const MAC = process.platform === 'darwin';

// [PostScript name, file, size, measured px]
const P03: [string, string, number, number][] = [
  ['Helvetica', '/System/Library/Fonts/Helvetica.ttc', 24, 17.26],
  ['Helvetica', '/System/Library/Fonts/Helvetica.ttc', 64, 46.02],
  ['Georgia', '/System/Library/Fonts/Supplemental/Georgia.ttf', 24, 18.14],
  ['Georgia', '/System/Library/Fonts/Supplemental/Georgia.ttf', 64, 48.38],
  ['Zapfino', '/System/Library/Fonts/Supplemental/Zapfino.ttf', 24, 40.56],
  ['Zapfino', '/System/Library/Fonts/Supplemental/Zapfino.ttf', 64, 108.16],
];

// [PostScript name, file, AE 26.2 at size 100, his glyph "d" column at size 100]
const PARADOXIMUS: [string, string, number, number][] = [
  ['ArialMT', '/System/Library/Fonts/Supplemental/Arial.ttf', 71.599, 71.582],
  ['TimesNewRomanPSMT', '/System/Library/Fonts/Supplemental/Times New Roman.ttf', 69.499, 69.434],
  ['Georgia', '/System/Library/Fonts/Supplemental/Georgia.ttf', 75.6, 75.586],
  ['Verdana', '/System/Library/Fonts/Supplemental/Verdana.ttf', 75.999, 75.977],
];

// AE reports two decimals; Helvetica's "d" (1474 / 2048) sits 0.04 px above AE's number at 64 px, the largest gap
const TOL_P03 = 0.05;
// Paradoximus's AE column against the "d" rule: Times New Roman is 0.065 px off at 100 px
const TOL_AE100 = 0.07;

const index = MAC ? buildIndex({ cacheFile: null }) : null;
function resolve(ps: string, file: string) {
  const r = match({ family: ps, style: 'Regular', postScriptName: ps }, index ?? undefined);
  assert.equal(r.stage, 'ps', `${ps} resolves by PostScript name`);
  assert.equal(r.file, file);
  return r;
}

test('p03 (AE 26.5): Helvetica 0.719 em, Georgia 0.756 em, Zapfino 1.69 em from the "d" rule', { skip: !MAC && 'macOS only (the p03 faces)' }, () => {
  const misses: string[] = [];
  for (const [ps, file, size, measured] of P03) {
    if (!existsSync(file)) {
      misses.push(`${ps}: ${file} missing`);
      continue;
    }
    const p = aeFirstBaseline(resolve(ps, file), size);
    assert.equal(p.glyph, 'd');
    assert.equal(p.substitute, undefined);
    if (Math.abs(p.fromBoxTop - measured) > TOL_P03) misses.push(`${ps} at ${size} px: predicted ${p.fromBoxTop.toFixed(3)}, p03 measured ${measured} (yMax ${p.yMax} / upm ${p.upm})`);
  }
  assert.deepEqual(misses, [], `faces where the "d" rule and p03 disagree (p03 wins, section 10.13): ${misses.join('; ')}`);
  // the em fractions quoted in the spec
  const em = (ps: string, file: string): number => aeFirstBaseline(resolve(ps, file), 1).fromBoxTop;
  assert.ok(Math.abs(em('Helvetica', '/System/Library/Fonts/Helvetica.ttc') - 0.719) < 0.001);
  assert.ok(Math.abs(em('Georgia', '/System/Library/Fonts/Supplemental/Georgia.ttf') - 0.756) < 0.001);
  assert.ok(Math.abs(em('Zapfino', '/System/Library/Fonts/Supplemental/Zapfino.ttf') - 1.69) < 0.001);
});

test('Paradoximus (AE 26.2, size 100): his "d" column exactly, his AE column within 0.07 px', { skip: !MAC && 'macOS only' }, () => {
  for (const [ps, file, ae, d] of PARADOXIMUS) {
    if (!existsSync(file)) continue;
    const p = aeFirstBaseline(resolve(ps, file), 100);
    assert.ok(Math.abs(p.fromBoxTop - d) < 0.001, `${ps}: d rule ${p.fromBoxTop} vs his glyph column ${d}`);
    assert.ok(Math.abs(p.fromBoxTop - ae) < TOL_AE100, `${ps}: d rule ${p.fromBoxTop} vs AE 26.2 ${ae}`);
  }
});

test('independent of everything but size: linear in size, the instance of a variable font, the vendored faces', () => {
  const vendor = buildIndex({ dirs: [vendorFontDir() as string], cacheFile: null, registry: false });
  const inter = match({ family: 'Inter', style: 'Regular', postScriptName: 'Inter-Regular' }, vendor);
  const a = aeFirstBaseline(inter, 100);
  // the vendored Inter 3.19: "d" tops out at 2048 of 2816 units, 72.727 px at 100 px, Figma's own measured glyph top
  assert.deepEqual([a.yMax, a.upm, a.glyph], [2048, 2816, 'd']);
  assert.ok(Math.abs(a.fromBoxTop - 72.727) < 0.001);
  assert.ok(Math.abs(aeFirstBaseline(inter, 37).fromBoxTop - (37 * 2048) / 2816) < 1e-9);
  const roboto = match({ family: 'Roboto', style: 'Bold', postScriptName: 'Roboto-Bold' }, vendor);
  assert.equal(aeFirstBaseline(roboto, 100).fromBoxTop, 75);
  const variable = match({ family: 'Inter', style: 'Black', postScriptName: 'InterVariable-Black' }, vendor);
  assert.equal(variable.stage, 'ps');
  assert.equal(aeFirstBaseline(variable, 100).yMax, 1490, 'the variable font fixture is Inter 4.1');
  // an unresolved font predicts from the fallback face the preview draws (After Effects will substitute anyway)
  const missing = match({ family: 'Nonexistent Sans', style: 'Bold', weight: 700 }, vendor);
  assert.equal(missing.stage, 'unresolved');
  assert.equal(aeFirstBaseline(missing, 100).yMax, 2048);
});

test('a face without a "d" glyph falls back to capHeight, then the hhea ascender', { skip: !(MAC && existsSync('/System/Library/Fonts/ZapfDingbats.ttf')) && 'macOS ZapfDingbats only' }, () => {
  const p = aeFirstBaseline({ file: '/System/Library/Fonts/ZapfDingbats.ttf', faceIndex: 0, psName: 'ZapfDingbatsITC' }, 100);
  assert.equal(p.substitute, 'ascent');
  assert.equal(p.yMax, 1667);
});
