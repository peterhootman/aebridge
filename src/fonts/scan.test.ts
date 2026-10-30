import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as fontkit from 'fontkit';
import { buildIndex } from './scan.ts';
import { fontDirs, parseRegistryOutput } from './dirs.ts';
import { extractFace, faceOffsets, readForIndex, sniffFormat } from './sfnt.ts';
import { vendorFontDir } from './vendor.ts';
import { facesOf } from './scan.ts';

const MAC = process.platform === 'darwin';
const HELVETICA = '/System/Library/Fonts/Helvetica.ttc';
const VENDOR = vendorFontDir() as string;

function tmp(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'aeb-fonts-'));
}

test('the vendored folder is found', () => {
  assert.ok(VENDOR, 'fonts/vendor not found');
  assert.ok(existsSync(path.join(VENDOR, 'inter', 'Inter-Regular.otf')));
  assert.ok(existsSync(path.join(VENDOR, 'roboto', 'Roboto-Regular.ttf')));
});

test('index this Mac: Helvetica, Georgia and Avenir Next are found, TTC faces and fvar instances included', { skip: !MAC && 'macOS only' }, () => {
  const dir = tmp();
  try {
    const cacheFile = path.join(dir, 'index.json');
    const ix = buildIndex({ cacheFile });
    const ps = (n: string) => ix.faces.find((f) => f.psName === n);
    assert.ok(ix.dirs.includes('/System/Library/Fonts'));
    const helv = ps('Helvetica');
    assert.ok(helv, 'Helvetica');
    assert.equal(helv.file, HELVETICA);
    assert.equal(helv.faceIndex, 0);
    assert.equal(helv.format, 'ttc');
    const bold = ps('Helvetica-Bold');
    assert.ok(bold && bold.faceIndex > 0 && bold.weight === 700 && !bold.italic, 'Helvetica-Bold is another face of the TTC');
    const georgia = ps('Georgia');
    assert.ok(georgia && georgia.file.endsWith('/Supplemental/Georgia.ttf'), 'Georgia');
    const avenir = ix.faces.filter((f) => f.family === 'Avenir Next');
    assert.ok(avenir.length >= 12, `Avenir Next faces: ${avenir.length}`);
    const demi = ps('AvenirNext-DemiBold');
    assert.ok(demi && demi.style === 'Demi Bold' && demi.weight === 600, 'typographic names (16/17) win over legacy ones');
    assert.equal(demi.legacyFamily, 'Avenir Next Demi Bold');
    const boldItalic = ps('AvenirNext-BoldItalic');
    assert.ok(boldItalic?.italic, 'italic read from the style when fsSelection says upright');
    // macOS UI faces are indexed but hidden from the matcher
    const sfns = ix.faces.find((f) => f.psName.startsWith('.SFNS'));
    if (sfns) assert.equal(sfns.hidden, true);
    const variable = ix.faces.filter((f) => f.variable && !f.hidden);
    assert.ok(variable.length > 0, 'at least one visible variable face (Skia, STIX Two Text)');
    for (const v of variable) assert.ok((v.variable?.instances.length ?? 0) > 0 && (v.variable?.axes.length ?? 0) > 0);
    assert.equal(ix.stats.cached, 0);
    // the second build parses nothing
    const again = buildIndex({ cacheFile });
    assert.equal(again.stats.parsed, 0);
    assert.equal(again.stats.cached, again.stats.files);
    assert.deepEqual(
      again.faces.map((f) => f.psName),
      ix.faces.map((f) => f.psName),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the vendored fonts index: static faces, variable instances with their fvar PostScript names', () => {
  const ix = buildIndex({ dirs: [VENDOR], cacheFile: null, registry: false });
  assert.equal(ix.errors.length, 0, JSON.stringify(ix.errors));
  const inter = ix.faces.filter((f) => f.family === 'Inter');
  assert.equal(inter.length, 18);
  assert.equal(ix.faces.filter((f) => f.family === 'Roboto').length, 12);
  const semi = ix.faces.find((f) => f.psName === 'Inter-SemiBold');
  assert.deepEqual([semi?.family, semi?.style, semi?.weight, semi?.italic, semi?.format], ['Inter', 'Semi Bold', 600, false, 'otf']);
  const v = ix.faces.find((f) => f.psName === 'InterVariable');
  assert.ok(v?.variable);
  assert.equal(v.family, 'Inter Variable');
  assert.equal(v.prefix, 'InterVariable');
  assert.deepEqual(
    v.variable.axes.map((a) => [a.tag, a.min, a.def, a.max]),
    [
      ['opsz', 14, 14, 32],
      ['wght', 100, 400, 900],
    ],
  );
  const sb = v.variable.instances.find((i) => i.name === 'SemiBold');
  assert.deepEqual(sb, { name: 'SemiBold', psName: 'InterVariable-SemiBold', coords: { opsz: 14, wght: 600 } });
  // an instance whose subfamily is nameID 2 (below 256) still gets its name
  assert.ok(v.variable.instances.some((i) => i.name === 'Regular' && i.psName === 'InterVariable'));
  const vi = ix.faces.find((f) => f.psName === 'InterVariableItalic');
  assert.equal(vi?.italic, true);
});

test('the cache is keyed by path, mtime and size', () => {
  const dir = tmp();
  try {
    const fonts = path.join(dir, 'fonts');
    const cacheFile = path.join(dir, 'cache.json');
    mkdirSync(fonts);
    copyFileSync(path.join(VENDOR, 'inter', 'Inter-Bold.otf'), path.join(fonts, 'A.otf'));
    copyFileSync(path.join(VENDOR, 'roboto', 'Roboto-Bold.ttf'), path.join(fonts, 'B.ttf'));
    writeFileSync(path.join(fonts, 'broken.ttf'), 'not a font at all');
    const first = buildIndex({ dirs: [fonts], cacheFile, registry: false });
    assert.equal(first.stats.parsed, 3);
    assert.equal(first.faces.length, 2);
    assert.equal(first.errors.length, 1, 'the broken file is reported, not fatal');
    const second = buildIndex({ dirs: [fonts], cacheFile, registry: false });
    assert.equal(second.stats.parsed, 0);
    assert.equal(second.errors.length, 1, 'cached errors are reported again');
    const t = new Date(Date.now() + 5000);
    utimesSync(path.join(fonts, 'A.otf'), t, t);
    const third = buildIndex({ dirs: [fonts], cacheFile, registry: false });
    assert.equal(third.stats.parsed, 1);
    assert.equal(third.stats.cached, 2);
    const saved = JSON.parse(readFileSync(cacheFile, 'utf8')) as { version: number; files: Record<string, unknown> };
    assert.equal(saved.version, 1);
    assert.equal(Object.keys(saved.files).length, 3);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Adobe Fonts caches: dotfiles are scanned and sniffed whatever their extension', () => {
  const dir = tmp();
  try {
    const r = path.join(dir, '.r');
    mkdirSync(r);
    // a TrueType file under Adobe's .otf name: the format comes from the bytes
    copyFileSync(path.join(VENDOR, 'roboto', 'Roboto-Medium.ttf'), path.join(r, '.41004.otf'));
    writeFileSync(path.join(r, '.41005.otf'), Buffer.from('encrypted payload'));
    const ix = buildIndex({ dirs: [{ dir: r, source: 'adobe-fonts', recursive: false, dotfiles: true }], cacheFile: null, registry: false });
    assert.deepEqual(
      ix.faces.map((f) => [f.psName, f.source, f.format]),
      [['Roboto-Medium', 'adobe-fonts', 'ttf']],
    );
    assert.equal(ix.errors.length, 1);
    // a normal folder skips dotfiles
    const plain = buildIndex({ dirs: [r], cacheFile: null, registry: false });
    assert.equal(plain.faces.length, 0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('platform folders: macOS, Windows (with Adobe Fonts and Common Files), registry output parsing', () => {
  const mac = fontDirs({ platform: 'darwin', env: {}, home: '/Users/x' }).map((d) => d.dir);
  for (const d of ['/System/Library/Fonts', '/Library/Fonts', '/Users/x/Library/Fonts', '/Network/Library/Fonts', '/Library/Application Support/Adobe/Fonts', '/Users/x/Library/Application Support/Adobe/CoreSync/plugins/livetype/.r']) {
    assert.ok(mac.includes(d), d);
  }
  const win = fontDirs({
    platform: 'win32',
    env: { WINDIR: 'C:\\Windows', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local', APPDATA: 'C:\\Users\\x\\AppData\\Roaming', CommonProgramFiles: 'C:\\Program Files\\Common Files' },
    home: 'C:\\Users\\x',
  });
  const wdirs = win.map((d) => d.dir);
  for (const d of [
    'C:\\Windows\\Fonts',
    'C:\\Users\\x\\AppData\\Local\\Microsoft\\Windows\\Fonts',
    'C:\\Users\\x\\AppData\\Roaming\\Microsoft\\Windows\\Fonts',
    'C:\\Program Files\\Common Files\\Adobe\\Fonts',
    'C:\\Users\\x\\AppData\\Roaming\\Adobe\\CoreSync\\plugins\\livetype\\r',
  ]) {
    assert.ok(wdirs.includes(d), d);
  }
  assert.ok(win.find((d) => d.source === 'adobe-fonts')?.dotfiles);
  assert.deepEqual(parseRegistryOutput('\uFEFFarial.ttf\r\nC:\\Users\\x\\AppData\\Local\\Microsoft\\Windows\\Fonts\\Söhne-Buch.otf\r\n\\\\server\\fonts\\a.ttf\r\nC:\\Users\\x\\AppData\\Local\\Microsoft\\Windows\\Fonts\\Söhne-Buch.otf\r\n'), [
    'C:\\Users\\x\\AppData\\Local\\Microsoft\\Windows\\Fonts\\Söhne-Buch.otf',
    '\\\\server\\fonts\\a.ttf',
  ]);
});

test('sniffing, sparse reads and TTC face extraction', { skip: !MAC && 'macOS only (Helvetica.ttc)' }, () => {
  const full = readFileSync(HELVETICA);
  assert.equal(sniffFormat(full.subarray(0, 4)), 'ttc');
  assert.equal(sniffFormat(Buffer.from('OTTO')), 'otf');
  assert.equal(sniffFormat(Buffer.from([0, 1, 0, 0])), 'ttf');
  assert.equal(sniffFormat(Buffer.from('wOF2')), 'woff2');
  assert.equal(sniffFormat(Buffer.alloc(0), 'x.dfont'), 'dfont');
  // a sparse read gives fontkit the same names as the full file
  const sparse = readForIndex(HELVETICA, full.length, 0);
  assert.equal(sparse.sparse, true);
  const a = facesOf(fontkit.create(sparse.bytes)).map((f) => [f.postscriptName, f.getName('fontSubfamily'), f['OS/2']?.usWeightClass]);
  const b = facesOf(fontkit.create(full)).map((f) => [f.postscriptName, f.getName('fontSubfamily'), f['OS/2']?.usWeightClass]);
  assert.deepEqual(a, b);
  const offsets = faceOffsets(full);
  assert.ok(offsets.length >= 4);
  const one = extractFace(full, 1);
  assert.equal(sniffFormat(one.subarray(0, 4)), 'ttf');
  const f = fontkit.create(one);
  assert.ok(!('fonts' in f));
  assert.equal((f as fontkit.FontkitFont).postscriptName, 'Helvetica-Bold');
  assert.ok((f as fontkit.FontkitFont).glyphForCodePoint(0x64).bbox.maxY > 0, 'glyph outlines survive extraction');
});

test('extractFace leaves a single-face font as it is', () => {
  const bytes = readFileSync(path.join(VENDOR, 'roboto', 'Roboto-Regular.ttf'));
  assert.equal(extractFace(bytes, 0), bytes);
  assert.throws(() => extractFace(bytes, 1));
});


test('the registry reader decodes the code-unit form (non-ASCII paths survive any code page)', async () => {
  const { parseRegistryOutput } = await import('./dirs.ts');
  const path = 'C:\\Users\\José\\AppData\\Local\\Microsoft\\Windows\\Fonts\\Inter.ttf';
  const line = [...path].map((c) => c.charCodeAt(0)).join(',');
  assert.deepEqual(parseRegistryOutput(`${line}\r\nInter.ttf\r\n`), [path]);
});
