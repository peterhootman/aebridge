import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { buildIndex } from './scan.ts';
import type { FontIndexEx } from './scan.ts';
import { candidatesFor, fallback, fallbackFace, match, matchDetail, toQuery, VENDORED_REFERENCE_METRICS } from './match.ts';
import { openResolved } from './metrics.ts';
import { vendorFontDir } from './vendor.ts';

const MAC = process.platform === 'darwin';
const VENDOR = vendorFontDir() as string;
const vendor = buildIndex({ dirs: [VENDOR], cacheFile: null, registry: false });
const only = (pred: (f: FontIndexEx['faces'][number]) => boolean): FontIndexEx => ({ ...vendor, faces: vendor.faces.filter(pred) });
const interStatic = only((f) => f.family === 'Inter');
const interVariable = only((f) => Boolean(f.variable));
const roboto = only((f) => f.family === 'Roboto');
const base = (file: string): string => path.basename(file);

test('stage ps: the PostScript name wins', () => {
  const r = match({ family: 'Inter', style: 'Semi Bold', postScriptName: 'Inter-SemiBold', weight: 600, italic: false }, interStatic);
  assert.equal(r.stage, 'ps');
  assert.equal(r.psName, 'Inter-SemiBold');
  assert.equal(base(r.file), 'Inter-SemiBold.otf');
  assert.deepEqual(r.metrics, VENDORED_REFERENCE_METRICS.inter, 'the vendored Inter 3.19, as the reference metrics say');
  const f = openResolved(r);
  assert.deepEqual([f.unitsPerEm, f.hhea.ascent, f.hhea.descent, f.hhea.lineGap, f.capHeight, f.xHeight], [2816, 2728, -680, 0, 2048, 1536], 'read from the file');
});

test('Semi Bold (Figma, and the Inter 3.19 file) matches exactly, another spelling at the normalized stage', () => {
  const r = match({ family: 'Inter', style: 'Semi Bold', postScriptName: null, weight: 600, italic: false }, interStatic);
  assert.equal(r.stage, 'family-style');
  assert.equal(r.psName, 'Inter-SemiBold');
  const spelled = match({ family: 'Inter', style: 'SemiBold', postScriptName: null, weight: 600, italic: false }, interStatic);
  assert.equal(spelled.stage, 'normalized');
  assert.equal(spelled.psName, 'Inter-SemiBold');
  // a Figma PostScript name that does not exist falls through to the name stages
  const r2 = match({ family: 'Inter', style: 'Semibold', postScriptName: 'Inter-Semibold' }, interStatic);
  assert.equal(r2.stage, 'normalized');
  assert.equal(r2.psName, 'Inter-SemiBold');
  assert.deepEqual(r2.candidates.slice(0, 2), ['Inter-SemiBold', 'Inter-Semibold']);
});

test('italic: exact family and style, and italic synonyms', () => {
  const r = match({ family: 'Roboto', style: 'Medium Italic' }, roboto);
  assert.equal(r.stage, 'family-style');
  assert.equal(r.psName, 'Roboto-MediumItalic');
  const o = match({ family: 'Roboto', style: 'Medium Oblique' }, roboto);
  assert.equal(o.stage, 'normalized');
  assert.equal(o.psName, 'Roboto-MediumItalic');
  const bi = match({ family: 'Inter', style: 'Bold Italic', italic: true, weight: 700 }, interStatic);
  assert.equal(bi.psName, 'Inter-BoldItalic');
});

test('Figma REST TypeStyle input, including old files without fontStyle', () => {
  const r = match({ fontFamily: 'Roboto', fontPostScriptName: null, fontWeight: 700 }, roboto);
  assert.equal(r.psName, 'Roboto-Bold');
  assert.equal(toQuery({ fontFamily: 'Roboto', fontWeight: 500, italic: true }).style, 'Medium Italic');
  const q = toQuery({ fontFamily: 'Inter', fontStyle: 'Semi Bold', fontWeight: 600, fontPostScriptName: 'Inter-SemiBold' });
  assert.deepEqual([q.family, q.style, q.postScriptName, q.weight, q.italic], ['Inter', 'Semi Bold', 'Inter-SemiBold', 600, false]);
});

test('stage weight: nearest weight in the CSS order, italic kept, reported as approximate', () => {
  const d = matchDetail({ family: 'Roboto', style: 'SemiBold', weight: 600, italic: false }, roboto);
  assert.equal(d.resolved.stage, 'weight');
  assert.equal(d.resolved.psName, 'Roboto-Bold', 'above 500 the heavier face is tried first');
  assert.deepEqual(d.approximate, { weight: 700, italic: false, remainder: '' });
  const light = matchDetail({ family: 'Roboto', style: 'ExtraLight Italic', weight: 200, italic: true }, roboto);
  assert.equal(light.resolved.psName, 'Roboto-ThinItalic', 'below 400 the lighter face is tried first');
  const book = matchDetail({ family: 'Roboto', style: 'Text', weight: 450 }, roboto);
  assert.equal(book.resolved.psName, 'Roboto-Medium', '450 tries up to 500 before going below 400');
});

test('stage variable: named instances, italic files, arbitrary instances, instance PostScript names', () => {
  const sb = matchDetail({ family: 'Inter', style: 'Semi Bold', weight: 600 }, interVariable);
  assert.equal(sb.resolved.stage, 'variable');
  assert.equal(sb.resolved.psName, 'InterVariable-SemiBold');
  assert.equal(base(sb.resolved.file), 'InterVariable.ttf');
  assert.deepEqual(sb.instance, { name: 'SemiBold', coords: { opsz: 14, wght: 600 } });
  assert.ok(sb.resolved.candidates.includes('InterVariable_600wght'), 'TN5902 arbitrary name as a later candidate');
  const it = match({ family: 'Inter', style: 'Semi Bold Italic', weight: 600, italic: true }, interVariable);
  assert.equal(it.psName, 'InterVariableItalic-SemiBold');
  assert.equal(base(it.file), 'InterVariable-Italic.ttf');
  const arb = matchDetail({ family: 'Inter', style: 'Custom', weight: 450 }, interVariable);
  assert.equal(arb.resolved.stage, 'variable');
  assert.equal(arb.resolved.psName, 'InterVariable_450wght');
  assert.deepEqual(arb.instance, { name: null, coords: { opsz: 14, wght: 450 } });
  const ps = match({ family: 'Inter', style: 'Bold', postScriptName: 'InterVariable-Bold' }, interVariable);
  assert.equal(ps.stage, 'ps');
  assert.equal(ps.psName, 'InterVariable-Bold');
  // the variable font's metrics come with the instance
  assert.equal(ps.metrics.asc, 1984);
});

test('statics beat a variable font, and an exact instance beats an approximate static', () => {
  const both = only((f) => /^Inter/.test(f.family));
  assert.equal(match({ family: 'Inter', style: 'Semi Bold' }, both).psName, 'Inter-SemiBold');
  // statics for 400 and 700 only plus the variable font: 600 comes from the variable font, not from Bold
  const sparse = only((f) => f.psName === 'Inter-Regular' || f.psName === 'Inter-Bold' || f.psName === 'InterVariable');
  const d = matchDetail({ family: 'Inter', style: 'Semi Bold', weight: 600 }, sparse);
  assert.equal(d.resolved.stage, 'variable');
  assert.equal(d.resolved.psName, 'InterVariable-SemiBold');
  // with no variable font the approximate static is used
  const noVar = only((f) => f.psName === 'Inter-Regular' || f.psName === 'Inter-Bold');
  const w = matchDetail({ family: 'Inter', style: 'Semi Bold', weight: 600 }, noVar);
  assert.equal(w.resolved.stage, 'weight');
  assert.equal(w.resolved.psName, 'Inter-Bold');
});

test('unresolved: the vendored Inter or Roboto by weight and italic, AE still asked for the original names', () => {
  const r = match({ family: 'Proxima Nova', style: 'Semibold', postScriptName: 'ProximaNova-Semibold', weight: 600, italic: false }, interStatic);
  assert.equal(r.stage, 'unresolved');
  assert.equal(base(r.file), 'Inter-SemiBold.otf');
  assert.equal(r.psName, 'ProximaNova-Semibold');
  assert.deepEqual(r.candidates, ['ProximaNova-Semibold']);
  assert.equal(r.metrics.asc, 2728);
  const rb = fallback({ family: 'Roboto Condensed', style: 'Bold Italic', weight: 700, italic: true });
  assert.equal(base(rb.file), 'Roboto-BoldItalic.ttf');
  assert.equal(rb.stage, 'unresolved');
  assert.equal(base(fallback({ family: 'Helvetica Now', style: 'Black Italic' }).file), 'Inter-BlackItalic.otf');
  assert.equal(base(fallback({ family: 'Georgia Pro', style: 'Light' }).file), 'Inter-Light.otf');
  // 600 falls to SemiBold in Inter (which has it) and to Bold in Roboto (which does not)
  assert.equal(base(fallback({ family: 'Roboto Flex', style: 'SemiBold', weight: 600 }).file), 'Roboto-Bold.ttf');
  assert.equal(fallbackFace({ family: 'Nope', style: 'Regular' })?.psName, 'Inter-Regular');
});

test('SF Pro: alias candidates for After Effects even when nothing local matches', () => {
  const r = match({ family: 'SF Pro Text', style: 'Semibold', postScriptName: 'SFProText-Semibold', weight: 600 }, interStatic);
  assert.equal(r.stage, 'unresolved');
  assert.deepEqual(r.candidates.slice(0, 3), ['SFProText-Semibold', 'SFPro-Semibold', 'SFProDisplay-Semibold']);
  const q = toQuery({ family: 'SF Pro Display', style: 'Bold' });
  assert.deepEqual(candidatesFor(q, null), ['SFProDisplay-Bold', 'SFPro-Bold', 'SFProText-Bold']);
});

test('this Mac: Helvetica TTC faces, Georgia, Avenir Next Semibold against Demi Bold', { skip: !MAC && 'macOS only' }, () => {
  const ix = buildIndex({ cacheFile: null });
  const h = match({ family: 'Helvetica', style: 'Bold' }, ix);
  assert.deepEqual([h.stage, h.psName, base(h.file), h.faceIndex > 0], ['family-style', 'Helvetica-Bold', 'Helvetica.ttc', true]);
  const g = match({ family: 'Georgia', style: 'Regular', postScriptName: 'Georgia' }, ix);
  assert.deepEqual([g.stage, g.psName], ['ps', 'Georgia']);
  const a = match({ family: 'Avenir Next', style: 'Semibold', weight: 600 }, ix);
  assert.deepEqual([a.stage, a.psName], ['normalized', 'AvenirNext-DemiBold']);
  const ai = match({ family: 'Avenir Next', style: 'SemiBold Italic', weight: 600, italic: true }, ix);
  assert.equal(ai.psName, 'AvenirNext-DemiBoldItalic');
  // legacy (nameID 1 and 2) naming from older tools
  const legacy = match({ family: 'Avenir Next Demi Bold', style: 'Italic' }, ix);
  assert.deepEqual([legacy.stage, legacy.psName], ['family-style', 'AvenirNext-DemiBoldItalic']);
  const legacyNorm = match({ family: 'AvenirNext DemiBold', style: 'Oblique' }, ix);
  assert.deepEqual([legacyNorm.stage, legacyNorm.psName], ['normalized', 'AvenirNext-DemiBoldItalic']);
  // hidden UI faces never match: the system font is not SF Pro for After Effects
  const sf = match({ family: 'System Font', style: 'Regular' }, ix);
  assert.ok(!sf.psName.startsWith('.'), sf.psName);
});
