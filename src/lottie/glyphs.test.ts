// chars[] glyph outlines against fontkit's own path (section 8 Text; the spec's test/render/glyphs.test.ts check lives
// here, beside the generator). Uses the system Helvetica, so the font tests skip on machines without it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as fontkit from 'fontkit';
import type { FontkitFont } from 'fontkit';
import type { AeirProject, FontRef, RenderFont, TextDocument, TextLayer } from '../ir/types.ts';
import { buildGlyphs, charFor, charsUsed, glyphContours, glyphs, kernsOf, lottieFontNames, openRenderFont, pairKern } from './glyphs.ts';
import { importLottie } from './import.ts';
import { project } from './project.ts';
import type { Char } from './types.ts';
import { ckFrame, helveticaBytes } from './test-util.ts';
import { GLYPH_MARKER_COMP } from './project.ts';

const HELV = helveticaBytes();
const skip = HELV ? false : 'system Helvetica not installed';
const REF: FontRef = { id: 'font:helvetica', family: 'Helvetica', style: 'Regular', weight: 400, italic: false, postScriptName: 'Helvetica' };

function rf(bytes: Uint8Array): RenderFont {
  return { id: REF.id, family: 'Helvetica', style: 'Regular', bytes };
}

// Every on-curve point and control point of fontkit's path, in Lottie space (x * s, -y * s), in path order.
function fontkitPoints(font: FontkitFont, ch: string): number[][] {
  const g = font.glyphForCodePoint(ch.codePointAt(0) as number);
  const s = 100 / font.unitsPerEm;
  const out: number[][] = [];
  for (const c of g.path.commands) {
    for (let k = 0; k + 1 < c.args.length; k += 2) out.push([(c.args[k] as number) * s, -(c.args[k + 1] as number) * s]);
  }
  return out;
}

test('glyphContours: lines, quadratics raised to cubics, closing segment merged, tangents relative', () => {
  const commands = [
    { command: 'moveTo', args: [0, 0] },
    { command: 'lineTo', args: [100, 0] },
    { command: 'quadraticCurveTo', args: [100, 100, 0, 100] },
    { command: 'lineTo', args: [0, 0] },
    { command: 'closePath', args: [] },
  ];
  const [c] = glyphContours(commands, 0.5);
  assert.ok(c);
  assert.deepEqual(c.v, [[0, -0], [50, -0], [0, -50]]);
  // The quadratic control (100, 100) -> (50, -50) in Lottie space; cubic controls at 2/3 toward it from each end.
  const out1 = c.o[1] as number[];
  const in2 = c.i[2] as number[];
  assert.ok(Math.abs((out1[0] as number) - 0) < 1e-12 && Math.abs((out1[1] as number) + 100 / 3) < 1e-12, `out tangent ${out1}`);
  assert.ok(Math.abs((in2[0] as number) - 100 / 3) < 1e-12 && Math.abs((in2[1] as number) - 0) < 1e-12, `in tangent ${in2}`);
  // The closing lineTo back to the start is merged into the first vertex, not duplicated.
  assert.equal(c.v.length, 3);
});

test('lottieFontNames: fName from the PostScript name, unique pairs for chars[] keys', () => {
  const names = lottieFontNames([REF, { ...REF, id: 'font:b' }, { ...REF, id: 'font:c', postScriptName: null, style: 'Bold' }]);
  assert.deepEqual(names.get('font:helvetica'), { fName: 'Helvetica', fFamily: 'Helvetica', fStyle: 'Regular' });
  assert.deepEqual(names.get('font:b'), { fName: 'Helvetica-2', fFamily: 'Helvetica', fStyle: 'Regular 2' });
  assert.deepEqual(names.get('font:c'), { fName: 'font:c', fFamily: 'Helvetica', fStyle: 'Bold' });
});

test('Helvetica "Hello": chars[] outlines equal fontkit\'s path at size 100, y down, baseline left', { skip }, () => {
  const font = openRenderFont(rf(HELV as Uint8Array), REF);
  assert.equal(font.postscriptName, 'Helvetica', 'the collection face named by the FontRef');
  for (const ch of new Set('Hello')) {
    const c = charFor(font, ch, { fFamily: 'Helvetica', fStyle: 'Regular' });
    assert.ok(c, ch);
    assert.equal(c.size, 100);
    assert.equal(c.style, 'Regular');
    assert.equal(c.fFamily, 'Helvetica');
    const g = font.glyphForCodePoint(ch.codePointAt(0) as number);
    assert.ok(Math.abs(c.w - (g.advanceWidth * 100) / font.unitsPerEm) <= 5e-4, `advance of ${ch}`);
    const group = c.data.shapes?.[0] as { ty: string; it: { ty: string; ks: { k: { c: boolean; v: number[][]; i: number[][]; o: number[][] } } }[] };
    assert.equal(group.ty, 'gr');
    // Absolute points of the chars[] contours (vertex, then vertex + in, vertex + out) all lie on fontkit's point set.
    const want = fontkitPoints(font, ch);
    const has = (p: number[]): boolean => want.some((q) => Math.abs((q[0] as number) - (p[0] as number)) <= 6e-4 && Math.abs((q[1] as number) - (p[1] as number)) <= 6e-4);
    let vertices = 0;
    for (const sh of group.it) {
      assert.equal(sh.ty, 'sh');
      assert.equal(sh.ks.k.c, true);
      const k = sh.ks.k;
      k.v.forEach((v, n) => {
        vertices++;
        assert.ok(has(v), `${ch}: vertex ${v} is a fontkit point`);
        const vin = [(v[0] as number) + (k.i[n]?.[0] as number), (v[1] as number) + (k.i[n]?.[1] as number)];
        const vout = [(v[0] as number) + (k.o[n]?.[0] as number), (v[1] as number) + (k.o[n]?.[1] as number)];
        // Control points of a raised quadratic are not fontkit points; a cubic's are. Lines have zero tangents.
        const isZero = (t: number[] | undefined): boolean => !t || (Math.abs(t[0] as number) < 1e-9 && Math.abs(t[1] as number) < 1e-9);
        if (!isZero(k.i[n]) && g.path.commands.every((cmd) => cmd.command !== 'quadraticCurveTo')) assert.ok(has(vin), `${ch}: in control ${vin}`);
        if (!isZero(k.o[n]) && g.path.commands.every((cmd) => cmd.command !== 'quadraticCurveTo')) assert.ok(has(vout), `${ch}: out control ${vout}`);
      });
    }
    // Every on-curve point of fontkit's path is a vertex (closing duplicates merged).
    const onCurve = new Set<string>();
    for (const cmd of g.path.commands) {
      const n = cmd.args.length;
      if (n >= 2) onCurve.add(`${Math.round((cmd.args[n - 2] as number) * 1000)},${Math.round((cmd.args[n - 1] as number) * 1000)}`);
    }
    assert.ok(vertices >= onCurve.size - group.it.length && vertices <= onCurve.size + group.it.length, `${ch}: ${vertices} vertices for ${onCurve.size} on-curve points`);
    // y down, baseline left: the ink box equals fontkit's bbox flipped.
    const xs = group.it.flatMap((sh) => sh.ks.k.v.map((v) => v[0] as number));
    const ys = group.it.flatMap((sh) => sh.ks.k.v.map((v) => v[1] as number));
    const s = 100 / font.unitsPerEm;
    const bb = g.path.bbox;
    if (ch !== 'e' && ch !== 'o') {
      // straight-sided letters: the vertex extremes are the bbox
      assert.ok(Math.abs(Math.min(...xs) - bb.minX * s) < 1e-3 && Math.abs(Math.max(...ys) + bb.minY * s) < 1e-3, `${ch} bbox`);
    }
    assert.ok(Math.min(...ys) < 0, `${ch} ink sits above the baseline (negative y)`);
  }
});

test('the space glyph has an advance and no outline', { skip }, () => {
  const font = openRenderFont(rf(HELV as Uint8Array), REF);
  const c = charFor(font, ' ', { fFamily: 'Helvetica', fStyle: 'Regular' });
  assert.ok(c);
  assert.ok(c.w > 20 && c.w < 35, `space advance ${c.w}`);
  assert.deepEqual(c.data, {});
});

function textDoc(text: string, caps?: 'ALL'): AeirProject {
  return {
    aeir: 1, id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S2C',
    meta: { name: 't', generator: 'test', created: '2026-10-28T00:00:00.000Z', pixelScale: 1, source: { kind: 'motion', script: 'x', base: 'y' } },
    folders: [], footage: [], fonts: [REF], assets: [], calibration: { file: 'calibration.json', sha256: '', assumed: [] }, plan: [], report: [],
    comps: [{
      id: 'c', name: 'c', width: 300, height: 100, fps: 30, durationFrames: 10, bgColor: [0, 0, 0], hideShyLayers: false, markers: [],
      layers: [{
        kind: 'text', id: 'cl:01JBG7QZ7V3M2X9K4N5P6R8S3A', name: 'T', role: 'content', inPoint: 0, outPoint: 10, startTime: 0,
        ae: { label: 2, shy: false, guide: false, locked: false, enabled: true }, blend: 'NORMAL',
        transform: { anchor: { k: [0, 0] }, scale: { k: [100, 100] }, rotation: { k: 0 }, position: { k: [20, 70] } }, opacity: { k: 100 },
        masks: [], effects: [], styles: [], markers: [], pivot: 'firstBaseline', animators: [],
        doc: { k: { text, font: REF.id, size: 50, fill: [0, 0, 0], tracking: 0, leading: 60, justification: 0, runs: [], ...(caps ? { caps } : {}) } },
      }],
    }],
  };
}

test('charsUsed: line breaks skipped, caps applied, astral characters kept whole', () => {
  const used = charsUsed(textDoc('ab\rc\u0003d \u{1F600}', 'ALL'));
  assert.deepEqual([...(used.get(REF.id) ?? [])].sort(), [' ', 'A', 'B', 'C', 'D', 'a', 'b', 'c', 'd', '\u{1F600}'].sort());
});

test('buildGlyphs: missing font, missing glyph and substitution are reported; glyphs() returns the chars', { skip }, () => {
  const doc = textDoc('Hi\u{1F600}');
  const none = buildGlyphs(doc, []);
  assert.deepEqual(none.noFont, [REF.id]);
  assert.equal(none.chars.length, 0);
  const g = buildGlyphs(doc, [rf(HELV as Uint8Array)]);
  assert.deepEqual(g.chars.map((c) => c.ch).sort(), ['H', 'i']);
  assert.deepEqual(g.missing.get(REF.id), ['\u{1F600}']);
  assert.deepEqual(g.substituted, []);
  assert.ok(Math.abs((g.ascent.get(REF.id) as number) - 77.0019) < 1e-3, `Helvetica hhea ascent ${g.ascent.get(REF.id)}`);
  assert.deepEqual(glyphs(doc, [rf(HELV as Uint8Array)]).map((c) => c.ch).sort(), ['H', 'i']);
  const sub = buildGlyphs(doc, [{ ...rf(HELV as Uint8Array), family: 'Inter', substituted: true } as RenderFont]);
  assert.deepEqual(sub.substituted, [REF.id]);
});

test('a font render of the same string: chars[] on CanvasKit matches CanvasKit drawing the font itself', { skip }, async () => {
  const font = openRenderFont(rf(HELV as Uint8Array), REF);
  const fName = 'Helvetica';
  const lottieWith = (chars: unknown[] | undefined, family: string): object => ({
    v: '5.12.2', fr: 30, ip: 0, op: 10, w: 400, h: 100, ddd: 0,
    assets: chars ? [{ id: GLYPH_MARKER_COMP, layers: [] }] : [],
    fonts: { list: [{ fName, fFamily: family, fStyle: 'Regular', fWeight: '400', ascent: 77, origin: 0 }] },
    ...(chars ? { chars } : {}),
    layers: [{
      ddd: 0, ind: 1, ty: 5, nm: 'T', sr: 1, ip: 0, op: 10, st: 0, bm: 0, ao: 0,
      ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [20, 70, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } },
      t: { d: { k: [{ s: { s: 50, f: fName, t: 'Hello bridge', j: 0, tr: 0, lh: 60, ls: 0, fc: [0, 0, 0] }, t: 0 }] }, p: {}, m: { g: 1, a: { a: 0, k: [0, 0] } }, a: [] },
    }],
  });
  const names = { fFamily: 'GlyphsOnly', fStyle: 'Regular' };
  const chars = [...new Set('Hello bridge')].map((ch) => charFor(font, ch, names)).filter((c) => c !== null);
  const marker = { ch: '\u0000', size: 100, style: '__aeb', fFamily: '__aeb', w: 0, t: 1, data: { ip: 0, op: 1, st: 0, sr: 1, refId: GLYPH_MARKER_COMP, ks: {} } };
  const fromChars = await ckFrame(lottieWith([...chars, marker], 'GlyphsOnly'), {}, 0);
  const fromFont = await ckFrame(lottieWith(undefined, 'Helvetica'), { Helvetica: HELV as Uint8Array }, 0);
  const a = fromChars.ink();
  const b = fromFont.ink();
  assert.ok(a.n > 1500, `chars drew ${a.n} px`);
  // Same ink box to a pixel, same ink amount within 3 percent (kerning: neither applies any to this string).
  assert.ok(Math.abs(a.minX - b.minX) <= 1 && Math.abs(a.maxX - b.maxX) <= 1 && Math.abs(a.minY - b.minY) <= 1 && Math.abs(a.maxY - b.maxY) <= 1, `chars ${JSON.stringify(a)} font ${JSON.stringify(b)}`);
  assert.ok(Math.abs(a.n - b.n) / b.n < 0.03, `ink ${a.n} vs ${b.n}`);
  // Baseline at y 70: the H at x 20 stands on it (its stem's last ink row is 69), and the g descends below it.
  let stemBottom = -1;
  for (let y = 0; y < 100; y++) if ((fromChars.px(a.minX + 1, y)[3] as number) > 128) stemBottom = y;
  assert.equal(stemBottom, 69, 'H stem ends on the baseline');
  assert.ok(a.maxY > 75, `the g descends below the baseline, max y ${a.maxY}`);
  // Without the composition glyph Skottie never uses chars[] (it resolves a native typeface first): nothing is drawn.
  const noMarker = await ckFrame(lottieWith(chars, 'GlyphsOnly'), {}, 0);
  assert.equal(noMarker.ink().n, 0, 'chars without the marker draw nothing on CanvasKit 0.42');
  assert.ok(fontkit.create, 'fontkit loaded');
});

// Kerning, against the vendored Inter 3.19, which is in the repo: "Today" is the string of the live frames.
const inter = (style: string): RenderFont => ({ id: 'font:inter', family: 'Inter', style, bytes: new Uint8Array(readFileSync(path.resolve(import.meta.dirname, '..', '..', 'fonts', 'vendor', 'inter', `Inter-${style}.otf`))) });
const INTER: FontRef = { id: 'font:inter', family: 'Inter', style: 'Bold', weight: 700, italic: false, postScriptName: 'Inter-Bold' };

function kernDoc(docs: Partial<TextDocument>[]): AeirProject {
  const doc = textDoc('');
  doc.fonts = [INTER];
  const layer = doc.comps[0]?.layers[0] as TextLayer;
  const full = docs.map((d) => ({ ...(layer.doc as { k: TextDocument }).k, font: INTER.id, size: 20, ...d }));
  layer.doc = (full.length === 1 ? { k: full[0] } : { keys: full.map((v, i) => ({ t: i * 5, v, hold: true })) }) as TextLayer['doc'];
  return doc;
}

const kernedIn = (doc: AeirProject) => {
  const { lottie } = project(doc, { fonts: [inter('Bold')] });
  const layer = lottie.layers[0] as { t: { d: { k: { s: { t: string } }[] } } };
  return { strings: layer.t.d.k.map((k) => k.s.t), chars: (lottie.chars ?? []) as (Char & { t?: number })[], lottie };
};

test('pairKern reads the GPOS pair: Inter 3.19 Bold T to o is -224 units, a to y -56, H to o nothing', () => {
  const f = openRenderFont(inter('Bold'), INTER);
  assert.equal(pairKern(f, 'T', 'o'), -224);
  assert.equal(pairKern(f, 'a', 'y'), -56);
  assert.equal(pairKern(f, 'H', 'o'), 0);
});

test('a kerned text sums to the face\'s own run: "Today" at 20 px is 59.68, not 61.67', () => {
  const { strings, chars } = kernedIn(kernDoc([{ text: 'Today' }]));
  const f = openRenderFont(inter('Bold'), INTER);
  const widths = new Map(chars.map((c) => [c.ch, c.w]));
  const total = (Array.from(strings[0] as string).reduce((s, c) => s + (widths.get(c) as number), 0) * 20) / 100;
  assert.ok(Math.abs(total - (f.layout('Today').advanceWidth * 20) / f.unitsPerEm) < 0.002, `${total}`);
  assert.ok(Math.abs(total - 59.68) < 0.005, `${total}`);
  assert.notEqual(strings[0], 'Today');
  // the kerned entry is the same outline under its own code point, and says what it draws
  const t = chars.find((c) => c.of === 'T') as Char;
  assert.ok((t.ch.codePointAt(0) as number) >= 0xe000 && (t.ch.codePointAt(0) as number) <= 0xf8ff);
  assert.deepEqual(t.data, (chars.find((c) => c.ch === 'T') as Char).data);
  assert.equal(chars.filter((c) => c.of !== undefined).length, 2, 'T and a');
});

test('a text with no kerned pair changes nothing: same string, no extra entry', () => {
  const { strings, chars, lottie } = kernedIn(kernDoc([{ text: 'Home' }]));
  assert.deepEqual(strings, ['Home']);
  assert.equal(chars.filter((c) => c.of !== undefined).length, 0);
  const f = openRenderFont(inter('Bold'), INTER);
  const names = lottieFontNames([INTER]).get(INTER.id) as { fFamily: string; fStyle: string };
  const entries = chars.filter((c) => c.t === undefined);
  assert.deepEqual(entries, ['H', 'e', 'm', 'o'].map((c) => charFor(f, c, names)));
  assert.equal(lottie.chars?.length, 5, 'and the composition marker');
});

test('a pair never crosses a line, all caps kern as the capitals they draw, small caps stay with the engines', () => {
  assert.deepEqual(kernedIn(kernDoc([{ text: 'T\no' }])).strings, ['T\ro']);
  const caps = kernedIn(kernDoc([{ text: 'to', caps: 'ALL' }]));
  assert.equal(Array.from(caps.strings[0] as string).length, 2);
  assert.equal(caps.chars.find((c) => c.of !== undefined)?.of, 'T');
  assert.deepEqual(kernedIn(kernDoc([{ text: 'To', caps: 'SMALL' }])).strings, ['To']);
  // each document of a keyed text kerns on its own, one glyph sharing one entry
  const keyed = kernedIn(kernDoc([{ text: 'To' }, { text: 'Today' }]));
  assert.equal(keyed.chars.filter((c) => c.of === 'T').length, 1);
  assert.ok(keyed.strings.every((s) => s.codePointAt(0) === keyed.strings[0]?.codePointAt(0)));
});

test('all caps are in the string, kerned or not, since lottie-web reads no ca; small caps stay as typed, and a kept Lottie reads back exactly', () => {
  const stringAndChars = (d: Partial<TextDocument>) => {
    const { lottie, strings } = kernedIn(kernDoc([d]));
    const layer = lottie.layers[0] as { t: { d: { k: { s: { ca?: number; typed?: string } }[] } } };
    const back = importLottie(JSON.parse(JSON.stringify(lottie))).comps[0]?.layers.find((l) => l.kind === 'text') as { doc: { k: TextDocument } };
    return { drawn: strings[0], s: layer.t.d.k[0]?.s, back: back.doc.k };
  };
  // H to o and o to m do not kern: this is the string the projection left in lower case before
  const plain = stringAndChars({ text: 'Home\nhome', caps: 'ALL' });
  assert.equal(plain.drawn, 'HOME\rHOME');
  assert.equal(plain.s?.ca, 1, 'Skottie reads it, on capitals it changes nothing, and the import needs it');
  assert.deepEqual([plain.back.text, plain.back.caps], ['Home\rhome', 'ALL'], 'the document as typed');
  // a kerned all-caps text: its glyphs are private-use, and the typed string comes back all the same
  const kerned = stringAndChars({ text: 'Today', caps: 'ALL' });
  assert.notEqual(kerned.drawn, 'TODAY');
  assert.deepEqual([kerned.back.text, kerned.back.caps], ['Today', 'ALL']);
  // capitals already: nothing to carry
  const typed = stringAndChars({ text: 'HOME', caps: 'ALL' });
  assert.deepEqual([typed.drawn, typed.s?.typed, typed.back.text], ['HOME', undefined, 'HOME']);
  const small = stringAndChars({ text: 'Home', caps: 'SMALL' });
  assert.deepEqual([small.drawn, small.s?.ca, small.s?.typed, small.back.text, small.back.caps], ['Home', 2, undefined, 'Home', 'SMALL']);
});

test('a space stays a space: what it kerns moves to the glyph before it', () => {
  const pairs = new Map([['a\u0000 ', 0], [' \u0000T', -50], ['T\u0000\r', 0]]);
  assert.deepEqual(kernsOf({} as FontkitFont, ['a', ' ', 'T'], pairs), [-50, 0, 0]);
  // a line that starts with the space has no glyph to carry it
  assert.deepEqual(kernsOf({} as FontkitFont, [' ', 'T'], pairs), [0, 0]);
  assert.deepEqual(kernsOf({} as FontkitFont, ['a', '\r', ' ', 'T'], pairs), [0, 0, 0, 0]);
});

test('a private-use code point the text uses keeps its meaning', () => {
  const { strings, chars } = kernedIn(kernDoc([{ text: 'To' }]));
  // Inter has no glyph at U+E000, so it is reported missing; the kerned T still takes another code point
  assert.equal(Array.from(strings[0] as string)[0], '');
  assert.equal(chars.find((c) => c.of === 'T')?.ch, '');
});

test('importLottie reads a kept preview Lottie back as the text it draws', () => {
  const { lottie } = kernedIn(kernDoc([{ text: 'Today' }]));
  const doc = importLottie(JSON.parse(JSON.stringify(lottie)));
  const layer = doc.comps[0]?.layers.find((l) => l.kind === 'text') as { doc: { k: TextDocument } };
  assert.equal(layer.doc.k.text, 'Today');
});


test('a document that fills the private-use block keeps its own code points: the pairs draw unkerned, and TEXT_KERN_LIMIT says how many', () => {
  let all = '';
  for (let cp = 0xe000; cp <= 0xf8ff; cp++) all += String.fromCodePoint(cp);
  const { report } = project(kernDoc([{ text: 'Today' }, { text: all }]), { fonts: [inter('Bold')] });
  const row = report.find((i) => i.code === 'TEXT_KERN_LIMIT');
  assert.equal(row?.level, 'warn');
  assert.ok((row?.data as { dropped: number }).dropped > 0);
});
