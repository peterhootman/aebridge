// compareExports, the Phase 1 rules: runtime notes among the comp markers, and styled text runs compared per character.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ExportDoc, ExportLayer, ExportMarker } from '../../src/ir/types.ts';
import { compareExports } from './compare.ts';

function textLayer(doc: Record<string, unknown>): ExportLayer {
  return {
    identity: { token: 'aeb:fig:1:2', layerId: 0, name: 'Title', comment: '' },
    flags: {
      enabled: true, shy: false, guide: false, locked: false, solo: false, label: 2, blend: 'NORMAL', parent: null, matte: null,
      inPoint: 0, outPoint: 2, startTime: 0, stretch: 100, collapse: false, motionBlur: false, dimensionsSeparated: false,
    },
    props: { mn: 'ADBE Text Layer', children: [{ mn: 'ADBE Text Properties', children: [{ mn: 'ADBE Text Document', type: 'TextDocument', value: doc }] }] },
  };
}

function exportDoc(markers: ExportMarker[], doc: Record<string, unknown>): ExportDoc {
  return {
    aebExport: 1,
    app: { version: '26.5x89', os: 'Macintosh OS 26.5.1/64', engine: 'ExtendScript' },
    buildId: 'B1',
    scope: 'full',
    channel: 'folders',
    comps: [{
      id: 'c1', name: 'Frame',
      settings: { width: 400, height: 300, fps: 30, duration: 2, bgColor: [1, 1, 1], workArea: [0, 2], hideShyLayers: true },
      markers,
      layers: [textLayer(doc)],
    }],
  };
}

const AEB: ExportMarker = { t: 0, comment: 'aeb', duration: 0, params: { buildId: 'B1' }, protected: true };
const DOC = { text: 'Hello bold world', font: 'Helvetica', size: 24, fill: [1, 1, 1], tracking: 0 };

test('runtime notes (needs-human:, AEB FAILED AT) among the comp markers are not build output; expected ones still count', () => {
  const expected = exportDoc([AEB], { ...DOC, runs: [] });
  const actual = exportDoc([AEB, { t: 0, comment: 'needs-human: apply presets/ab.ffx' }, { t: 1, comment: 'AEB FAILED AT fig:1:2/footage' }], { ...DOC, runs: [] });
  assert.deepEqual(compareExports(actual, expected), []);
  // a needs-human marker the build itself wrote must be there
  const wants = exportDoc([AEB, { t: 0, comment: 'needs-human: POLYSTAR_BAKED' }], { ...DOC, runs: [] });
  assert.equal(compareExports(exportDoc([AEB], { ...DOC, runs: [] }), wants).length, 1);
  // any other extra marker is still a difference
  assert.equal(compareExports(exportDoc([AEB, { t: 1, comment: 'human cue' }], { ...DOC, runs: [] }), expected).length, 1);
});

test('text runs compare per character: sparse IR overrides equal the exporter full partition; a wrong run is named by character', () => {
  const sparse = exportDoc([AEB], { ...DOC, runs: [{ start: 6, end: 10, font: 'Helvetica-Bold', fill: [1, 0, 0] }] });
  const full = exportDoc([AEB], {
    ...DOC,
    runs: [
      { start: 0, end: 6, font: 'Helvetica', size: 24, fill: [1, 1, 1], tracking: 0 },
      { start: 6, end: 10, font: 'Helvetica-Bold', size: 24, fill: [1, 0, 0], tracking: 0 },
      { start: 10, end: 16, font: 'Helvetica', size: 24, fill: [1, 1, 1], tracking: 0 },
    ],
  });
  assert.deepEqual(compareExports(full, sparse), []);
  const off = exportDoc([AEB], { ...DOC, runs: [{ start: 0, end: 7, font: 'Helvetica-Bold', size: 24, fill: [1, 0, 0], tracking: 0 }, { start: 7, end: 16, font: 'Helvetica', size: 24, fill: [1, 1, 1], tracking: 0 }] });
  const diffs = compareExports(off, sparse).map((d) => d.why);
  assert.deepEqual(diffs, [
    'value.runs[char 0].font: "Helvetica-Bold" vs "Helvetica"',
    'value.runs[char 0].fill[1]: 0 vs 1',
  ]);
  // a document-level difference outside the runs is still reported
  assert.equal(compareExports(exportDoc([AEB], { ...DOC, size: 30, runs: [] }), exportDoc([AEB], { ...DOC, runs: [] })).length >= 1, true);
});

test('ExportLayer.source is compared when expected lists it: kind, footage name and pixel size', () => {
  const withSource = (source: ExportLayer['source']): ExportDoc => {
    const d = exportDoc([AEB], { ...DOC, runs: [] });
    const layer = d.comps[0]!.layers[0]!;
    if (source !== undefined) layer.source = source;
    return d;
  };
  const expected = withSource({ kind: 'footage', name: 'photo.jpg', width: 64, height: 48 });
  assert.deepEqual(compareExports(withSource({ kind: 'footage', name: 'photo.jpg', width: 64, height: 48 }), expected), []);
  const diffs = compareExports(withSource({ kind: 'footage', name: 'photo.jpg', width: 100, height: 100 }), expected).map((d) => d.why);
  assert.deepEqual(diffs, ['source.width: 100 vs 64', 'source.height: 100 vs 48']);
  assert.equal(compareExports(withSource(undefined), expected).length, 1, 'an export without a source differs');
  assert.deepEqual(compareExports(withSource(undefined), withSource(undefined)), [], 'nothing to compare when expected has no source');
});
