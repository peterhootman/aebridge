import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as fontkit from 'fontkit';
import type { AeirProject, FontRef, ReportItem, RunJson } from '../ir/types.ts';
import { doctor } from './doctor.ts';
import { match } from './match.ts';
import { renderFonts } from './render.ts';
import { buildIndex } from './scan.ts';
import { vendorFontDir } from './vendor.ts';

const MAC = process.platform === 'darwin';
const VENDOR = vendorFontDir() as string;
const vendor = buildIndex({ dirs: [VENDOR], cacheFile: null, registry: false });
const roboto = { ...vendor, faces: vendor.faces.filter((f) => f.family === 'Roboto' || f.family === 'Inter Variable') };

type Doc = Pick<AeirProject, 'fonts' | 'comps'>;

function ref(id: string, family: string, style: string, weight: number, italic: boolean, postScriptName: string | null): FontRef {
  return { id, family, style, weight, italic, postScriptName };
}

function docWith(fonts: FontRef[]): Doc {
  const layers = fonts.map((f, i) => ({
    id: `fig:1-${i}`,
    kind: 'text',
    doc: { k: { text: 'Hi', font: f.id, size: 24, tracking: 0, leading: 29, justification: 0, runs: [] } },
  }));
  return { fonts, comps: [{ id: 'comp:main', layers }] } as unknown as Doc;
}

const codes = (items: ReportItem[]): string[] => items.map((i) => `${i.level} ${i.code}`);

test('doctor: one FONT_RESOLVED per resolved font, FONT_SUBSTITUTED for an unresolved one, approximate and variable notes', () => {
  const doc = docWith([
    ref('font:a', 'Roboto', 'Medium Italic', 500, true, 'Roboto-MediumItalic'),
    ref('font:b', 'Nonexistent Sans', 'Bold', 700, false, 'NonexistentSans-Bold'),
    ref('font:c', 'Roboto', 'SemiBold', 600, false, null),
    ref('font:d', 'Inter', 'Semi Bold', 600, false, null),
  ]);
  const items = doctor(doc, undefined, { index: roboto });
  assert.ok(items.every((i) => i.stage === 'fonts'));
  const byFont = (id: string): ReportItem[] => items.filter((i) => (i.data as { id?: string })?.id === id);
  assert.deepEqual(codes(byFont('font:a')), ['info FONT_RESOLVED']);
  const a = byFont('font:a')[0] as ReportItem;
  assert.equal(a.at, '/fonts/0');
  assert.deepEqual((a.data as { layers: string[] }).layers, ['fig:1-0']);
  assert.equal((a.data as { advisory: boolean }).advisory, true);
  const b = byFont('font:b');
  assert.deepEqual(codes(b), ['warn FONT_SUBSTITUTED']);
  assert.match((b[0] as ReportItem).message, /Nonexistent Sans Bold is not installed/);
  assert.match((b[0] as ReportItem).message, /Inter-Bold/, 'names the fallback face the preview draws');
  assert.equal((b[0] as ReportItem).at, '/fonts/1');
  assert.deepEqual(codes(byFont('font:c')), ['info FONT_RESOLVED', 'warn FONT_MATCH_APPROXIMATE']);
  assert.deepEqual(codes(byFont('font:d')), ['info FONT_RESOLVED', 'info FONT_VARIABLE_INSTANCE']);
  assert.match((byFont('font:d')[1] as ReportItem).message, /InterVariable-SemiBold/);
});

test('doctor: an IR resolved on another machine (missing file) is matched again; changed metrics are flagged', () => {
  const good = match({ family: 'Roboto', style: 'Bold', postScriptName: 'Roboto-Bold' }, vendor);
  const moved: FontRef = { ...ref('font:m', 'Roboto', 'Bold', 700, false, 'Roboto-Bold'), resolved: { ...good, file: '/nowhere/Roboto-Bold.ttf' } };
  const drift: FontRef = { ...ref('font:x', 'Roboto', 'Bold', 700, false, 'Roboto-Bold'), resolved: { ...good, metrics: { ...good.metrics, asc: 1800 } } };
  const kept: FontRef = { ...ref('font:k', 'Roboto', 'Bold', 700, false, 'Roboto-Bold'), resolved: good };
  const items = doctor(docWith([moved, drift, kept]), undefined, { index: vendor });
  assert.deepEqual(codes(items.filter((i) => i.at === '/fonts/0')), ['warn FONT_FILE_MISSING', 'info FONT_RESOLVED']);
  assert.match((items.find((i) => i.at === '/fonts/0' && i.code === 'FONT_RESOLVED') as ReportItem).message, /matched again/);
  assert.deepEqual(codes(items.filter((i) => i.at === '/fonts/1')), ['warn FONT_METRICS_CHANGED', 'info FONT_RESOLVED']);
  assert.deepEqual(codes(items.filter((i) => i.at === '/fonts/2')), ['info FONT_RESOLVED']);
});

test('doctor with run.json: substitutes reported by AE, a font AE found that the index did not, status unknown, project list', () => {
  const resolvedRoboto = match({ family: 'Roboto', style: 'Bold', postScriptName: 'Roboto-Bold' }, vendor);
  const unresolved = match({ family: 'Brand Sans', style: 'Regular', postScriptName: 'BrandSans-Regular' }, vendor);
  const doc = docWith([
    { ...ref('font:r', 'Roboto', 'Bold', 700, false, 'Roboto-Bold'), resolved: resolvedRoboto },
    { ...ref('font:u', 'Brand Sans', 'Regular', 400, false, 'BrandSans-Regular'), resolved: unresolved },
  ]);
  const run = {
    app: { version: '26.5', buildNumber: 1, esVersion: '4', os: 'mac' },
    layers: {
      'aeb:fig:1-0': { layerId: 3, ms: 1, font: { name: 'Roboto-Bold', status: 'substitute', isSubstitute: true, candidates: ['Roboto-Bold'] } },
      'aeb:fig:1-1': { layerId: 4, ms: 1, font: { name: 'BrandSans-Regular', status: 'found', isSubstitute: false, candidates: ['BrandSans-Regular'], chosen: 'BrandSans-Regular' } },
      'aeb:fig:1-2': { layerId: 5, ms: 1, font: { name: 'Roboto-Bold', status: 'unknown', isSubstitute: false, candidates: [] } },
    },
    fontsProject: { missingOrSubstituted: ['Roboto-Bold', 'OtherFont-Regular'], used: [] },
  } as unknown as RunJson;
  const items = doctor(doc, run, { index: vendor });
  const fromRun = items.filter((i) => (i.data as { source?: string })?.source === 'run');
  assert.deepEqual(codes(fromRun), ['warn FONT_SUBSTITUTED']);
  assert.equal((fromRun[0] as ReportItem).at, 'fig:1-0');
  assert.equal((fromRun[0] as ReportItem).evidence, 'measured');
  assert.match((fromRun[0] as ReportItem).message, /although this machine has the file/);
  const found = items.find((i) => i.code === 'FONT_FOUND_IN_AE') as ReportItem;
  assert.equal(found.at, 'fig:1-1');
  assert.ok(items.some((i) => i.code === 'FONT_STATUS_UNKNOWN'));
  const project = items.filter((i) => (i.data as { source?: string })?.source === 'project');
  assert.deepEqual(
    project.map((i) => (i.data as { name: string }).name),
    ['OtherFont-Regular'],
    'project names already reported per layer are not repeated',
  );
});

const FIX = /Figma's Inter is 3\.19, install it from rsms\/inter v3\.19 \(https:\/\/github\.com\/rsms\/inter\/releases\/tag\/v3\.19\)/;
const buildItems = (items: ReportItem[]): ReportItem[] => items.filter((i) => i.code === 'FONT_BUILD_MISMATCH');

test('doctor flags an installed Inter 4.x before any text differs, once per version, with the fix', () => {
  // the Inter 4.1 variable fixture stands in for an installed 4.x Inter: a real file with a real name ID 5 string
  const installed = { ...vendor, faces: vendor.faces.filter((f) => f.family === 'Inter Variable') };
  const doc = docWith([ref('font:r', 'Inter', 'Regular', 400, false, null), ref('font:b', 'Inter', 'Semi Bold', 600, false, null)]);
  const flags = buildItems(doctor(doc, undefined, { index: installed }));
  assert.equal(flags.length, 1, JSON.stringify(flags));
  const it = flags[0] as ReportItem;
  assert.equal(it.level, 'warn');
  assert.equal(it.stage, 'fonts');
  assert.equal(it.at, '/fonts/0');
  assert.match(it.message, /version 4\.001/);
  assert.match(it.message, FIX);
  assert.match(it.fallback ?? '', FIX);
  const data = it.data as { build: string; installed: string; version: string; fonts: string[]; file: string; releaseUrl: string; measurement: string };
  assert.deepEqual([data.build, data.installed, data.fonts], ['3.19', '4.001', ['font:r', 'font:b']]);
  assert.match(data.version, /^Version 4\.001/);
  assert.match(data.measurement, /21 text nodes/);
  assert.equal(path.basename(data.file), 'InterVariable.ttf');
});

test('doctor is silent on the build Figma uses, and on a family outside the table', () => {
  const doc = docWith([ref('font:i', 'Inter', 'Semi Bold', 600, false, null), ref('font:r', 'Roboto', 'Bold', 700, false, 'Roboto-Bold')]);
  const items = doctor(doc, undefined, { index: { ...vendor, faces: vendor.faces.filter((f) => f.family === 'Inter' || f.family === 'Roboto') } });
  assert.deepEqual(buildItems(items), []);
  assert.deepEqual(codes(items), ['info FONT_RESOLVED', 'info FONT_RESOLVED']);
});

test('doctor: Inter not installed names Figma\'s build as the fix, and a substitute is not a build mismatch', () => {
  const items = doctor(docWith([ref('font:i', 'Inter', 'Bold', 700, false, 'Inter-Bold')]), undefined, { index: { ...vendor, faces: [] } });
  assert.deepEqual(codes(items), ['warn FONT_SUBSTITUTED']);
  const it = items[0] as ReportItem;
  assert.match(it.fallback ?? '', FIX);
  assert.match(it.fallback ?? '', /Inter-Bold\.otf/, 'the vendored copy is the same build');
  const other = doctor(docWith([ref('font:n', 'Brand Sans', 'Bold', 700, false, 'BrandSans-Bold')]), undefined, { index: { ...vendor, faces: [] } });
  assert.doesNotMatch((other[0] as ReportItem).fallback ?? '', /install it from/);
});

test('doctor on the Phase 0 fixture (Helvetica) on this Mac', { skip: !MAC && 'macOS only' }, () => {
  const doc = JSON.parse(readFileSync(path.join(import.meta.dirname, '..', '..', 'test', 'fixtures', 'ir', 'phase0.aeir.json'), 'utf8')) as AeirProject;
  const items = doctor(doc, undefined, { index: buildIndex({ cacheFile: null }) });
  assert.deepEqual(codes(items), ['info FONT_RESOLVED']);
  const data = (items[0] as ReportItem).data as { stage: string; psName: string; file: string; layers: string[] };
  assert.deepEqual([data.stage, data.psName, data.file], ['ps', 'Helvetica', '/System/Library/Fonts/Helvetica.ttc']);
  assert.equal(data.layers.length, 1);
});

test('RenderFont records: one face of bytes each, fallback flagged, variable coordinates carried', () => {
  const doc = docWith([
    ref('font:a', 'Roboto', 'Medium Italic', 500, true, 'Roboto-MediumItalic'),
    ref('font:b', 'Nonexistent Sans', 'Bold Italic', 700, true, null),
    ref('font:d', 'Inter', 'Semi Bold', 600, false, null),
  ]);
  const fonts = renderFonts(doc, { index: roboto });
  assert.equal(fonts.length, 3);
  const [a, b, d] = fonts as [(typeof fonts)[number], (typeof fonts)[number], (typeof fonts)[number]];
  assert.deepEqual([a.id, a.family, a.style, a.facePsName, a.substituted, a.italic], ['font:a', 'Roboto', 'Medium Italic', 'Roboto-MediumItalic', false, true]);
  assert.ok(Math.abs(a.ascent - (100 * 1900) / 2048) < 1e-9, 'Lottie ascent = 100 * hhea ascender / upm');
  const parsed = fontkit.create(b.bytes) as fontkit.FontkitFont;
  assert.equal(parsed.postscriptName, 'Inter-BoldItalic', 'the fallback face bytes');
  assert.deepEqual([b.substituted, b.psName, b.facePsName], [true, 'NonexistentSans-BoldItalic', 'Inter-BoldItalic']);
  assert.deepEqual(d.variation, { opsz: 14, wght: 600 });
  assert.equal(d.weight, 600);
  assert.equal(d.psName, 'InterVariable-SemiBold');
  const report: ReportItem[] = [];
  const moved = renderFonts(docWith([{ ...ref('font:m', 'Roboto', 'Bold', 700, false, 'Roboto-Bold'), resolved: { ...match({ family: 'Roboto', style: 'Bold' }, vendor), file: '/gone/Roboto-Bold.ttf' } }]), { report });
  assert.equal(moved[0]?.substituted, true);
  assert.deepEqual(codes(report), ['warn FONT_FILE_MISSING']);
});

test('RenderFont from a TrueType collection face is a standalone font', { skip: !MAC && 'macOS only' }, () => {
  const ix = buildIndex({ cacheFile: null });
  const doc = docWith([ref('font:h', 'Helvetica', 'Bold', 700, false, 'Helvetica-Bold')]);
  const [h] = renderFonts(doc, { index: ix });
  assert.ok(h);
  assert.equal(h.file, '/System/Library/Fonts/Helvetica.ttc');
  assert.ok(h.faceIndex > 0);
  const f = fontkit.create(h.bytes);
  assert.ok(!('fonts' in f), 'not a collection any more');
  assert.equal((f as fontkit.FontkitFont).postscriptName, 'Helvetica-Bold');
});
