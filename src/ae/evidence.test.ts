import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ExportDoc, RunJson } from '../ir/types.ts';
import { ingestEvidence, readBundleManifest, readChannelParts, readEvidence, renderSummary, runJsonProblems } from './evidence.ts';
import { RifxError } from './rifx.ts';
import { channelNames, projectWithFolders } from './test-rifx.ts';

const BUILD = '01JBUILD0000000000000000AA';
const CHUNK = 'var AEB_DATA_00 = { "meta": { "name": "card" } };\n';

/** JSON with every code point above 0x7E as \uXXXX, the way aeb-stringify.jsx writes it. */
function asciiJson(v: unknown): string {
  return JSON.stringify(v).replace(/[\u007f-\uffff]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
}

function baseRun(over: Partial<RunJson> = {}): RunJson {
  return {
    app: { version: '26.5x89', buildNumber: 89, esVersion: '4.5.6', os: 'Macintosh OS 26.5.1/64' },
    pref: { state: 'off', section: 'Main Pref Section' },
    buildId: BUILD,
    calibration: '26.5-mac',
    chunks: [{ file: 'card.data.00.jsx', ms: 12 }],
    layers: {
      'aeb:fig:1:2': { layerId: 11, ms: 30 },
      'aeb:fig:1:3': { layerId: 12, ms: 40 },
      'aeb:fig:1:4': {
        layerId: 13,
        ms: 95,
        font: { name: 'Caf\u00e9 Sans', status: 'substitute', isSubstitute: true, candidates: ['CafeSans-Regular', 'Caf\u00e9 Sans Regular'], chosen: 'ArialMT' },
        composedLineCount: 1,
        baselineLocs: [0, 0, 80.5, 0],
      },
    },
    warnings: [{ type: 'text', code: 'TEXT_BASELINE_READBACK', token: 'aeb:fig:1:4', detail: 'baselineLocs[1] is 0.7 px from the anchor' }],
    summary: { layers: 3, built: 3, failed: 0, skipped: 0, textLayers: 1, substitutedFonts: 1, presets: 0, presetFailures: 0, ms: 165 },
    presets: [],
    easeArityAdjusted: [],
    commands: [{ id: 2004, verified: true, retriedInViewer: false }],
    color: { workingSpaceBefore: 'None', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 },
    channel: 'folders',
    projectPath: '/handoff/card-01/card.aep',
    frames: [
      { n: 0, file: 'EVIDENCE/frame-0.png', written: true },
      { n: 15, file: 'EVIDENCE/frame-15.png', written: true },
    ],
    ...over,
  };
}

function exportLayer(token: string, name: string): ExportDoc['comps'][number]['layers'][number] {
  return {
    identity: { token, layerId: 0, name, comment: '' },
    flags: {
      enabled: true, shy: false, guide: false, locked: false, solo: false, label: 0, blend: 'NORMAL', parent: null, matte: null,
      inPoint: 0, outPoint: 2, startTime: 0, stretch: 100, collapse: false, motionBlur: false, dimensionsSeparated: false,
    },
    props: { matchName: 'ADBE Root', props: [] } as unknown as ExportDoc['comps'][number]['layers'][number]['props'],
  };
}

function expectedDoc(layers: [string, string][] = [['aeb:fig:1:4', 'Hello'], ['aeb:fig:1:3', 'Card'], ['aeb:fig:1:2', 'BG']]): ExportDoc {
  return {
    aebExport: 1,
    app: { version: '26.5x89', os: 'mac', engine: 'node' },
    buildId: BUILD,
    scope: 'full',
    channel: 'file',
    comps: [
      {
        id: 'cl:COMP',
        name: 'Phase0',
        settings: { width: 400, height: 300, fps: 30, duration: 2, bgColor: [0, 0, 0], workArea: [0, 2], hideShyLayers: false },
        markers: [],
        layers: layers.map(([t, n]) => exportLayer(t, n)),
      },
    ],
  };
}

interface Fixture {
  root: string;
  bundle: string;
  evidence: string;
}

function makeBundle(opts: { run?: RunJson | null; expected?: ExportDoc | null; manifest?: 'json' | 'jsx' | 'none'; frames?: string[]; reverse?: boolean } = {}): Fixture {
  const root = mkdtempSync(path.join(os.tmpdir(), 'aeb-evidence-'));
  const bundle = path.join(root, 'handoff', 'card-01');
  const evidence = path.join(bundle, 'EVIDENCE');
  mkdirSync(evidence, { recursive: true });
  writeFileSync(path.join(bundle, 'card.data.00.jsx'), CHUNK);
  const sha = createHash('sha256').update(CHUNK).digest('hex');
  const manifest = { buildId: BUILD, name: 'card', aeTarget: '26.5', chunks: [{ file: 'card.data.00.jsx', bytes: Buffer.byteLength(CHUNK), sha8: sha.slice(0, 8), sha256: sha }] };
  if ((opts.manifest ?? 'json') === 'json') writeFileSync(path.join(bundle, 'manifest.json'), JSON.stringify(manifest));
  if (opts.manifest === 'jsx') {
    writeFileSync(path.join(bundle, 'card.manifest.jsx'), `var AEB_MANIFEST = { buildId: '${BUILD}', aeTarget: '26.5', mode: 'new', name: 'card', chunks: [{ file: 'card.data.00.jsx', bytes: ${Buffer.byteLength(CHUNK)}, sha8: '${sha.slice(0, 8)}' }], options: { rollback: false, channel: 'auto' }, n: -1 };\n`);
  }
  const expected = opts.expected === undefined ? expectedDoc() : opts.expected;
  if (expected) {
    const dir = path.join(root, '.aeb', 'builds', BUILD);
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, 'expected.export.json'), JSON.stringify(expected));
    // the build snapshot beside it: the one text layer, point text predicted at one line (what baseRun composes)
    const text = { id: 'fig:1:4', name: 'Hello', kind: 'text', ae: { comment: 'aeb:fig:1:4' }, doc: { k: { text: 'Hello' } }, place: { target: { baseline: [0, 0] }, predicted: { firstBaselineFromTop: 12, lineCount: 1, aeFirstBaselineFromTop: 9, lineHeightPx: 15, contentHeight: 15, boxSafetyPx: 0 }, hardWrapped: false } };
    writeFileSync(path.join(dir, 'snapshot.json'), JSON.stringify({ buildId: BUILD, doc: {}, build: { comps: [{ layers: [text] }] }, fingerprints: {} }));
  }
  const run = opts.run === undefined ? baseRun() : opts.run;
  if (run) writeFileSync(path.join(evidence, 'run-01.aep'), projectWithFolders(channelNames('run', asciiJson(run)), { reverse: opts.reverse ?? true }));
  for (const f of opts.frames ?? ['frame-0.png', 'frame-15.png']) writeFileSync(path.join(evidence, f), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  return { root, bundle, evidence };
}

const codes = (items: { code: string }[]): string[] => items.map((i) => i.code);

test('a clean run reassembles from shuffled folder chunks, reports only the font substitution and writes summary.md', () => {
  const fx = makeBundle();
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  assert.equal(res.source?.channel, 'folders');
  // the folder channel leaves no text on disk: this file is what a person reads, and no later ingest takes it for run.json
  assert.equal((JSON.parse(readFileSync(path.join(fx.evidence, 'run.decoded.json'), 'utf8')) as { buildId: string }).buildId, BUILD);
  assert.equal(existsSync(path.join(fx.evidence, 'run.json')), false);
  assert.equal(res.run?.buildId, BUILD);
  assert.equal(res.expected?.file, path.join(fx.root, '.aeb', 'builds', BUILD, 'expected.export.json'));
  assert.deepEqual(res.items.filter((i) => i.level === 'error'), []);
  // no preview and no --figma: the skipped compare is said, never silent
  assert.deepEqual(codes(res.items).sort(), ['EVIDENCE_CHANNEL', 'EVIDENCE_COMPARE_SKIPPED', 'FONT_SUBSTITUTED', 'TEXT_BASELINE_READBACK']);
  assert.match(res.summaryMd ?? '', /No frame was compared/);
  const font = res.items.find((i) => i.code === 'FONT_SUBSTITUTED');
  assert.equal(font?.at, 'aeb:fig:1:4');
  assert.match(font?.message ?? '', /Caf\u00e9 Sans is substituted, AE used ArialMT/);
  assert.deepEqual(res.layers.map((l) => [l.token, l.name, l.status]), [
    ['aeb:fig:1:2', 'BG', 'built'],
    ['aeb:fig:1:3', 'Card', 'built'],
    ['aeb:fig:1:4', 'Hello', 'built'],
  ]);
  assert.deepEqual(res.frames.map((f) => [f.n, f.exists, f.manual]), [[0, true, false], [15, true, false]]);
  const md = readFileSync(path.join(fx.evidence, 'summary.md'), 'utf8');
  assert.match(md, /## Font substitutions\n\n- Hello: Caf\u00e9 Sans is substituted, AE used ArialMT; candidates tried: CafeSans-Regular, Caf\u00e9 Sans Regular/);
  assert.match(md, /## Failures\n\nNone\./);
  assert.match(md, /After Effects 26\.5x89/);
  assert.equal(md.includes(String.fromCharCode(0x2014)), false); // no em dash in generated text
  // the contract wrapper returns the same items, and the EVIDENCE folder itself is accepted
  assert.deepEqual(codes(ingestEvidence(fx.evidence, { frameWaitMs: 0 })).sort(), codes(res.items).sort());
});

test('failures, missing and unexpected layers, preset signatures, commands, calibration and frames are all reported', () => {
  const run = baseRun({
    calibration: 'default',
    layers: {
      'aeb:fig:1:3': { layerId: 12, ms: 40, failed: { step: '50-shape', error: 'Object is invalid', line: 1234 } },
      'aeb:fig:1:4': { layerId: 13, ms: 95, font: { name: 'Gone', status: 'missing', isSubstitute: false, candidates: ['Gone-Regular'] } },
      'aeb:ae:STRAY': { layerId: 99, ms: 1 },
    },
    summary: { layers: 3, built: 1, failed: 1, skipped: 0, textLayers: 1, substitutedFonts: 0, presets: 2, presetFailures: 2, ms: 300 },
    presets: [
      { token: 'aeb:fig:1:3', item: 'presets/aa.ffx', n0: 3, n1: 4, g0: 1, g1: 1, ms: 18 },
      { token: 'aeb:fig:1:3', item: 'presets/bb.ffx', n0: 3, n1: 3, g0: 1, g1: 2, ms: 9 },
    ],
    commands: [{ id: 9000, token: 'aeb:fig:1:3', verified: false, retriedInViewer: true }],
    easeArityAdjusted: [{ token: 'aeb:fig:1:3', matchPath: 'ADBE Transform Group/ADBE Scale', from: 1, to: 3 }],
    fontSync: { frozen: true, restored: false },
    frames: [
      { n: 0, file: 'EVIDENCE/frame-0.png', written: true },
      { n: 15, file: 'EVIDENCE/frame-15.png', written: true },
      { n: 30, file: 'EVIDENCE/frame-30.png', written: false },
    ],
  });
  const fx = makeBundle({ run, frames: ['frame-0.png', 'frame-30.png', 'frame-45.png'] });
  writeFileSync(path.join(fx.bundle, 'card.data.00.jsx'), `${CHUNK}// edited\n`);
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  const got = codes(res.items);
  for (const c of [
    'CHECKSUM_MISMATCH',
    'CALIBRATION_DEFAULT',
    'EVIDENCE_LAYER_MISSING',
    'EVIDENCE_LAYER_FAILED',
    'EVIDENCE_LAYER_UNEXPECTED',
    'FONT_SUBSTITUTED',
    'EVIDENCE_SUMMARY_MISMATCH',
    'GRADIENT_PRESET_FAILED',
    'COMMAND_UNVERIFIED',
    'EASE_ARITY_ADJUSTED',
    'FONT_SYNC_FROZEN',
    'EVIDENCE_FRAME_MISSING',
    'EVIDENCE_FRAMES_MANUAL',
  ]) {
    assert.ok(got.includes(c), `${c} missing from ${got.join(', ')}`);
  }
  assert.equal(res.items.find((i) => i.code === 'EVIDENCE_LAYER_MISSING')?.at, 'aeb:fig:1:2');
  assert.match(res.items.find((i) => i.code === 'EVIDENCE_LAYER_FAILED')?.message ?? '', /"Card" failed at 50-shape: Object is invalid \(line 1234\)/);
  const presets = res.items.filter((i) => i.code === 'GRADIENT_PRESET_FAILED').map((i) => i.message);
  assert.equal(presets.length, 2);
  assert.match(presets[0] ?? '', /nothing was selected/);
  assert.match(presets[1] ?? '', /only the layer was selected/);
  assert.match(res.items.find((i) => i.code === 'EVIDENCE_SUMMARY_MISMATCH')?.message ?? '', /substitutedFonts 0, substituted text layers 1/);
  assert.equal(res.items.find((i) => i.code === 'EVIDENCE_FRAME_MISSING')?.at, 'frame-15.png');
  assert.deepEqual(res.items.filter((i) => i.code === 'EVIDENCE_FRAMES_MANUAL').map((i) => i.at), ['frame-30.png', 'frame-45.png']);
  assert.equal(res.items.find((i) => i.code === 'FONT_SYNC_FROZEN')?.level, 'warn');
  const md = readFileSync(path.join(fx.evidence, 'summary.md'), 'utf8');
  assert.match(md, /- BG \(aeb:fig:1:2\): never built \(not in run\.json\)/);
  assert.match(md, /- Card \(aeb:fig:1:3\): failed at 50-shape: Object is invalid \(line 1234\)/);
  assert.match(md, /- Hello: Gone is missing; candidates tried: Gone-Regular/);
  assert.match(md, /frame-15\.png \(frame 15\): MISSING/);
});

test('a listed frame that appears during the wait is accepted (saveFrameToPng writes asynchronously, p01)', () => {
  const fx = makeBundle({ frames: ['frame-0.png'] });
  const sleeps: number[] = [];
  const res = readEvidence(fx.bundle, {
    frameWaitMs: 30_000,
    sleep: (ms) => {
      sleeps.push(ms);
      if (sleeps.length === 3) writeFileSync(path.join(fx.evidence, 'frame-15.png'), Buffer.from([0x89]));
    },
  });
  assert.deepEqual(sleeps, [250, 250, 250]);
  assert.ok(!codes(res.items).includes('EVIDENCE_FRAME_MISSING'));
  assert.equal(res.frames.find((f) => f.n === 15)?.exists, true);
});

test('the build id must match the bundle, and the AEB_MANIFEST literal stands in for manifest.json', () => {
  const fx = makeBundle({ run: baseRun({ buildId: '01JOTHERBUILD0000000000000' }), manifest: 'jsx' });
  const m = readBundleManifest(fx.bundle);
  assert.equal(m?.manifest.buildId, BUILD);
  assert.equal(m?.manifest['n'], -1);
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  const mismatch = res.items.find((i) => i.code === 'BUILD_ID_MISMATCH');
  assert.equal(mismatch?.level, 'error');
  // the expected tree is found through the manifest's build id even though run.json names another build
  assert.ok(!codes(res.items).includes('CHECKSUM_MISMATCH'));
});

test('a split evidence project is reassembled across its parts and the newest sequence wins', () => {
  const fx = makeBundle();
  const run2 = baseRun({ projectPath: '/second/run.aep' });
  // each part is a complete channel of its own (indices from 000, its own END), as lib/aeb-evidence.jsx writes it
  const text = asciiJson(run2);
  const half = Math.floor(text.length / 2);
  writeFileSync(path.join(fx.evidence, 'run-02.1.aep'), projectWithFolders(channelNames('run', text.slice(0, half))));
  writeFileSync(path.join(fx.evidence, 'run-02.2.aep'), projectWithFolders(channelNames('run', text.slice(half))));
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  assert.equal(res.run?.projectPath, '/second/run.aep');
  assert.deepEqual(res.source?.files.map((f) => path.basename(f)), ['run-02.1.aep', 'run-02.2.aep']);
  assert.ok(codes(res.items).includes('EVIDENCE_SPLIT'));
});

test('a part gone from the middle of a split export is named, where the join would only read as bad JSON further down', () => {
  const fx = makeBundle();
  const file = (k: number): string => path.join(fx.evidence, `export-01.${k}.aep`);
  for (const k of [1, 2, 4, 5]) writeFileSync(file(k), projectWithFolders(channelNames('export', `part${k}`)));
  assert.throws(() => readChannelParts([1, 2, 4, 5].map(file), 'export'), (e: unknown) => e instanceof RifxError && e.code === 'EVIDENCE_CHUNK_MISSING' && /part 3 of the split evidence is missing/.test(e.message));
  writeFileSync(file(3), projectWithFolders(channelNames('export', 'part3')));
  assert.equal(readChannelParts([1, 2, 3, 4, 5].map(file), 'export'), 'part1part2part3part4part5');
});

test('a project with a missing chunk is EVIDENCE_RUN_MISSING naming the RIFX reason, and summary.md is still written', () => {
  const fx = makeBundle({ run: null });
  const names = channelNames('run', asciiJson(baseRun()));
  names.splice(2, 1);
  writeFileSync(path.join(fx.evidence, 'run-01.aep'), projectWithFolders(names));
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  const bad = res.items.find((i) => i.code === 'EVIDENCE_RUN_MISSING');
  assert.equal(bad?.level, 'error');
  assert.equal((bad?.data as { reason: string }).reason, 'EVIDENCE_CHUNK_MISSING');
  assert.deepEqual((bad?.data as { missing: number[] }).missing, [2]);
  assert.equal(res.run, null);
  assert.ok(existsSync(path.join(fx.evidence, 'summary.md')));
  assert.match(readFileSync(path.join(fx.evidence, 'summary.md'), 'utf8'), /No readable run\.json/);
});

test('a newer run.json written directly wins over the folder channel, and a disagreeing older copy is flagged', () => {
  const fx = makeBundle();
  const old = path.join(fx.evidence, 'run-01.aep');
  utimesSync(old, new Date(Date.now() - 60_000), new Date(Date.now() - 60_000));
  writeFileSync(path.join(fx.evidence, 'run.json'), JSON.stringify(baseRun({ channel: 'file', projectPath: '/direct.aep' })));
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  assert.equal(res.source?.channel, 'file');
  assert.equal(res.run?.projectPath, '/direct.aep');
  assert.deepEqual(res.items.filter((i) => i.code === 'EVIDENCE_CHANNEL').map((i) => i.level), ['info', 'warn']);
});

test('nothing to ingest: no EVIDENCE folder, no run evidence, no manifest, no expected tree', () => {
  const fx = makeBundle({ run: null, manifest: 'none', expected: null });
  const empty = readEvidence(fx.bundle, { frameWaitMs: 0 });
  assert.deepEqual(codes(empty.items), ['EVIDENCE_MANIFEST_MISSING', 'EVIDENCE_RUN_MISSING']);
  const noDir = mkdtempSync(path.join(os.tmpdir(), 'aeb-evidence-none-'));
  const r = readEvidence(noDir, { frameWaitMs: 0 });
  assert.ok(codes(r.items).includes('EVIDENCE_RUN_MISSING'));
  assert.equal(r.summaryFile, null);
  // run evidence without an expected tree still lists the layers
  const fx2 = makeBundle({ expected: null });
  const res = readEvidence(fx2.bundle, { frameWaitMs: 0, searchRoots: [fx2.root] });
  assert.ok(codes(res.items).includes('SNAPSHOT_MISSING'));
  assert.equal(res.layers.length, 3);
  assert.ok(res.layers.every((l) => l.status === 'built'));
});

test('a full export carried in the evidence is compared by name and order with the expected tree', () => {
  const fx = makeBundle({ run: null });
  const ae = expectedDoc([['aeb:fig:1:3', 'Card'], ['aeb:fig:1:4', 'Hello (edited)'], ['aeb:fig:1:2', 'BG'], ['aeb:ae:NEW', 'Adjustment']]);
  const names = [...channelNames('run', asciiJson(baseRun())), ...channelNames('export', asciiJson(ae))];
  writeFileSync(path.join(fx.evidence, 'run-01.aep'), projectWithFolders(names, { reverse: true }));
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  const got = res.items.filter((i) => (i.data as { source?: string } | undefined)?.source === 'export');
  assert.deepEqual(codes(got).sort(), ['EVIDENCE_LAYER_ORDER', 'EVIDENCE_LAYER_RENAMED', 'EVIDENCE_LAYER_UNEXPECTED']);
});

test('the Phase 1 compare hook receives the frames on disk and its results become compare-index.json', () => {
  const fx = makeBundle();
  let seen: number[] = [];
  const res = readEvidence(fx.bundle, {
    frameWaitMs: 0,
    preview: '/preview',
    compareFrames: (frames, ctx) => {
      seen = frames.map((f) => f.n);
      assert.equal(ctx.preview, '/preview');
      assert.equal(ctx.run.buildId, BUILD);
      return { items: [{ level: 'warn', code: 'COMPARE_LAYER_DIFF', stage: 'evidence', message: 'card differs' }], results: { frames: seen } };
    },
  });
  assert.deepEqual(seen, [0, 15]);
  assert.ok(codes(res.items).includes('COMPARE_LAYER_DIFF'));
  assert.deepEqual(JSON.parse(readFileSync(path.join(fx.evidence, 'compare-index.json'), 'utf8')), { frames: [0, 15] });
  assert.ok(!codes(res.items).includes('EVIDENCE_COMPARE_SKIPPED'));
});

test('runJsonProblems names missing or mistyped RunJson fields', () => {
  assert.deepEqual(runJsonProblems(baseRun()), []);
  assert.deepEqual(runJsonProblems([]), ['not a JSON object']);
  const partial = { ...baseRun() } as Record<string, unknown>;
  delete partial['frames'];
  partial['channel'] = 'pages';
  assert.deepEqual(runJsonProblems(partial), ['frames', 'channel']);
});

test('a run payload that is not JSON, or not a RunJson, is EVIDENCE_JSON_INVALID', () => {
  const fx = makeBundle({ run: null });
  writeFileSync(path.join(fx.evidence, 'run.json'), '{ "app": ');
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  assert.deepEqual(res.items.filter((i) => i.level === 'error').map((i) => [i.code, (i.data as { reason: string }).reason]), [['EVIDENCE_JSON_INVALID', 'JSON']]);
  writeFileSync(path.join(fx.evidence, 'run.json'), JSON.stringify({ app: {}, frames: [] }));
  const res2 = readEvidence(fx.bundle, { frameWaitMs: 0 });
  const bad = res2.items.find((i) => i.code === 'EVIDENCE_JSON_INVALID');
  assert.equal(bad?.level, 'error');
  assert.match(bad?.message ?? '', /layers/);
});

test('the layout src/build writes: expected.export.json in the bundle, snapshot path and literal frames in the manifest', () => {
  const fx = makeBundle({ expected: null });
  const sha = createHash('sha256').update(CHUNK).digest('hex');
  writeFileSync(
    path.join(fx.bundle, 'manifest.json'),
    JSON.stringify({ aebManifest: 1, buildId: BUILD, name: 'card', mode: 'new', entry: 'card.jsx', chunks: [{ file: 'card.data.00.jsx', bytes: Buffer.byteLength(CHUNK), sha8: sha.slice(0, 8), sha256: sha }], snapshot: path.join(fx.root, 'state', 'builds', BUILD, 'snapshot.json') }),
  );
  writeFileSync(path.join(fx.bundle, 'card.manifest.jsx'), `var AEB_MANIFEST = { buildId: '${BUILD}', options: { frames: [0, 15, 45] } };\n`);
  // first through the snapshot folder named by manifest.json
  mkdirSync(path.join(fx.root, 'state', 'builds', BUILD), { recursive: true });
  writeFileSync(path.join(fx.root, 'state', 'builds', BUILD, 'expected.export.json'), JSON.stringify(expectedDoc()));
  const viaSnapshot = readEvidence(fx.bundle, { frameWaitMs: 0, searchRoots: [] });
  assert.equal(viaSnapshot.expected?.file, path.join(fx.root, 'state', 'builds', BUILD, 'expected.export.json'));
  const missing = viaSnapshot.items.filter((i) => i.code === 'EVIDENCE_FRAME_MISSING');
  assert.deepEqual(missing.map((i) => [i.at, i.level]), [['frame-45.png', 'error']]);
  // then the copy the build drops beside the bundle wins
  writeFileSync(path.join(fx.bundle, 'expected.export.json'), JSON.stringify(expectedDoc()));
  assert.equal(readEvidence(fx.bundle, { frameWaitMs: 0, searchRoots: [] }).expected?.file, path.join(fx.bundle, 'expected.export.json'));
});

test('a frame left by an earlier run of the bundle is stale, not this run\'s evidence', () => {
  const fx = makeBundle();
  const old = new Date(Date.now() - 3600_000);
  utimesSync(path.join(fx.evidence, 'frame-15.png'), old, old);
  const res = readEvidence(fx.bundle, { frameWaitMs: 0 });
  const stale = res.items.find((i) => i.code === 'EVIDENCE_FRAME_STALE');
  assert.equal(stale?.level, 'warn');
  assert.equal(stale?.at, 'frame-15.png');
  assert.deepEqual(res.frames.map((f) => [f.n, f.exists]), [[0, true], [15, false]]);
});

test('a frame copied with its source\'s time is stale on every platform: the time decides, whatever wrote the file', () => {
  // Windows CopyFile keeps the source's modified time, POSIX copies stamp the copy, so fs.copyFileSync over a fixture yields a
  // fresh file on macOS and Linux and an old one on Windows. The time is set by hand here so all three run this case.
  const fx = makeBundle();
  const source = new Date(Date.now() - 300_000);
  utimesSync(path.join(fx.evidence, 'frame-15.png'), source, source);
  let seen: { stale: number[]; frames: number[] } | null = null;
  const res = readEvidence(fx.bundle, {
    frameWaitMs: 0,
    compareFrames: (frames, ctx) => {
      seen = { stale: ctx.staleFrames, frames: frames.map((f) => f.n) };
      return { items: [] };
    },
  });
  assert.deepEqual(seen, { stale: [15], frames: [0] }, 'the hook is told which frame was refused and why it is not in its list');
  assert.equal(res.frames.find((f) => f.n === 15)?.stale, true);
  assert.equal(res.frames.find((f) => f.n === 0)?.stale, undefined);
  // the same bytes written by this run count
  writeFileSync(path.join(fx.evidence, 'frame-15.png'), readFileSync(path.join(fx.evidence, 'frame-15.png')));
  assert.deepEqual(readEvidence(fx.bundle, { frameWaitMs: 0 }).frames.map((f) => [f.n, f.exists]), [[0, true], [15, true]]);
});

test('textReadbackItems: a line-count mismatch is an error, a first baseline more than 0.5 px off is a warn', async () => {
  const { textReadbackItems } = await import('./evidence.ts');
  const layer = (token: string, lineCount: number, box?: number[]) => ({
    id: token.slice(4), name: token, kind: 'text', ae: { comment: token },
    doc: { k: { text: 'x', ...(box ? { box: { size: box } } : {}) } },
    place: { target: { baseline: [0, 0] }, predicted: { firstBaselineFromTop: 12, lineCount, aeFirstBaselineFromTop: 9, lineHeightPx: 15, contentHeight: 15, boxSafetyPx: 0 }, hardWrapped: false },
  });
  const build = { comps: [{ layers: [layer('aeb:fig:1', 1, [100, 30]), layer('aeb:fig:2', 2), layer('aeb:fig:3', 1, [100, 30])] }] } as never;
  const run = {
    layers: {
      'aeb:fig:1': { composedLineCount: 2, baselineLocs: [0, -3, 90, -3] }, // 12 below the top: on the prediction
      'aeb:fig:2': { composedLineCount: 2 },
      'aeb:fig:3': { composedLineCount: 1, baselineLocs: [0, -2, 90, -2] }, // 13 below the top: 1 px off
    },
  } as never;
  const items = textReadbackItems(run, build);
  assert.deepEqual(items.map((i) => [i.code, i.level, i.at]), [
    ['TEXT_REFLOW_RISK', 'error', 'aeb:fig:1'],
    ['TEXT_BASELINE_READBACK', 'warn', 'aeb:fig:3'],
  ]);
});

test('summary.md holds its lines whatever After Effects wrote: a heading from the folder name, a layer name that opens a block, AE\'s lone \\r', () => {
  const res = {
    bundleDir: '/w/handoff/home\n## Forged heading',
    run: null,
    source: null,
    expected: null,
    manifest: null,
    frames: [],
    items: [{ level: 'error', code: 'EVIDENCE_LAYER_FAILED', stage: 'evidence', at: 'aeb:fig:1:2', message: 'Error: one.\rTwo | three' }],
    layers: [
      { token: 'aeb:fig:1:2', name: '# Hero\r| x |', status: 'failed', failed: { step: 'build', error: 'in comp ‘host’. \rError: layer named ‘nobody’', line: 3 } },
      { token: 'aeb:fig:1:3', name: '> quote', status: 'missing' },
    ],
  } as unknown as Parameters<typeof renderSummary>[0];
  const md = renderSummary(res);
  assert.doesNotMatch(md, /[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u2028\u2029]|\r/);
  const lines = md.split('\n');
  assert.equal(lines[0], '# Evidence summary: home ## Forged heading');
  assert.equal(lines.filter((l) => l.startsWith('#')).every((l) => /^(# Evidence summary|## (Failures|Font substitutions|Layers|Frames|Report items))/.test(l)), true, lines.filter((l) => l.startsWith('#')).join('\n'));
  assert.ok(lines.includes('- \\# Hero \\| x \\| (aeb:fig:1:2): failed at build: in comp ‘host’. Error: layer named ‘nobody’ (line 3)'), md);
  assert.ok(lines.includes('- \\> quote (aeb:fig:1:3): never built (not in run.json)'), md);
  assert.ok(lines.includes('- error EVIDENCE_LAYER_FAILED at aeb:fig:1:2: Error: one. Two \\| three'), md);
});
