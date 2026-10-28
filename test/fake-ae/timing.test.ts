// Two Phase 0 variants the hand-written fixture never exercises, run end to end (buildAe, the fake, the runtime's own
// exporter, compareExports against expected.export.json):
//   1. a layer with a non-zero startTime and a stretch (section 3.1: keys are written while the layer still has
//      startTime 0 and stretch 100, then the layer is shifted; the fake raises KEY_TIME_UNVERIFIED for any key written
//      on a shifted layer, because whether AE reads that time as layer or composition time is unmeasured until P12);
//   2. a three-key track whose ae blocks come from compileAe, linear into the middle key and eased out of it (section
//      6.5: AE holds no LINEAR-on-one-side key once eased, so the IR must already say BEZIER on both sides);
//   3. a payload above runtime.evidenceMaxBytes, so run.json and the export are split into part files the way
//      lib/aeb-evidence.jsx really writes them, then reassembled by src/ae exactly as for a real bundle.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildAe } from '../../src/build/index.ts';
import { readEvidence } from '../../src/ae/index.ts';
import type { AeirProject, Keyframe, ShapeLayer } from '../../src/ir/types.ts';
import { compareExports } from './compare.ts';
import { runBundle } from './index.ts';
import { callDigest, golden, REPO } from './test-helpers.ts';
import type { ExportDoc } from './types.ts';

const FIXTURE = path.join(REPO, 'test', 'fixtures', 'ir', 'phase0.aeir.json');
const BUILD_ID = '01JBTIMING0FAKEAE000000000';

function phase0(): AeirProject {
  return JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject;
}

function card(doc: AeirProject): ShapeLayer {
  return doc.comps[0]!.layers.find((l) => l.id === 'fig:1:3') as ShapeLayer;
}

function build(doc: AeirProject): { dir: string; expected: string; tmp: string } {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-timing-'));
  const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'phase0-01'), stateDir: path.join(tmp, '.aeb'), buildId: BUILD_ID, aeTarget: '26.5' });
  return { dir: res.dir, expected: res.expected, tmp };
}

test('startTime and stretch: keys and layer markers are written before the shift and land on their composition frames', () => {
  const doc = phase0();
  const c = card(doc);
  c.startTime = 6;
  c.stretch = 150;
  c.inPoint = 6;
  c.outPoint = 60;
  // linear into the middle key, eased out of it: no ae blocks, compileAe writes them
  c.opacity = {
    keys: [
      { t: 12, v: 0 },
      { t: 24, v: 60, easeOut: { x: 0.33, y: 0 } },
      { t: 36, v: 100, easeIn: { x: 0.67, y: 1 } },
    ] as Keyframe<number>[],
  };
  c.markers = [{ t: 30, comment: 'beat' }];
  // a comp marker at a non-zero frame: ExportDoc markers are seconds (ExportMarker), the IR's are frames
  doc.comps[0]!.markers = [{ t: 45, comment: 'cue', duration: 15 }];
  const b = build(doc);
  try {
    const r = runBundle(b.dir, { appVersion: '26.5' });
    assert.deepEqual([r.calls.violations, r.calls.internalErrors, r.calls.uncaught], [[], [], []]);
    const expected = JSON.parse(readFileSync(b.expected, 'utf8')) as ExportDoc;
    assert.deepEqual(compareExports(r.export, expected), []);
    const layer = r.export.comps[0]!.layers.find((l) => l.identity.token === 'aeb:fig:1:3')!;
    assert.equal(layer.flags.startTime, 0.2);
    const cue = r.export.comps[0]!.markers.find((m) => m.comment === 'cue');
    assert.deepEqual([cue?.t, cue?.duration], [1.5, 0.5], 'comp marker time and duration in seconds');
    assert.equal(layer.flags.stretch, 150);
    // the eased-in middle key reads BEZIER on both sides, as the compiled IR says
    const xf = layer.props.children.find((g) => g.mn === 'ADBE Transform Group') as { children: { mn: string; keys?: { t: number; ae: { interpIn: string; interpOut: string } }[] }[] };
    const op = xf.children.find((p) => p.mn === 'ADBE Opacity')!;
    assert.deepEqual(op.keys!.map((k) => Math.round(k.t * 30)), [12, 24, 36]);
    assert.deepEqual([op.keys![1]!.ae.interpIn, op.keys![1]!.ae.interpOut], ['BEZIER', 'BEZIER']);
    golden('timing-26.5.calls', callDigest(r.calls));
  } finally {
    rmSync(b.tmp, { recursive: true, force: true });
  }
});

test('the old order (startTime set before the keys) is a KEY_TIME_UNVERIFIED violation in the fake', async () => {
  const { snippet } = await import('./test-helpers.ts');
  const r = snippet(
    "var c = app.project.items.addComp('t', 100, 100, 1, 2, 30); var l = c.layers.addShape(); l.startTime = 0.2;" +
      " l.property('ADBE Transform Group').property('ADBE Opacity').setValuesAtTimes([0.4], [50]);",
    { failOnViolation: false },
  );
  assert.equal(r.error, null);
  assert.equal(r.fake.log.violations[0]?.code, 'KEY_TIME_UNVERIFIED');
});

test('run.json and the export above runtime.evidenceMaxBytes are split into self-contained parts and read back', () => {
  const b = build(phase0());
  try {
    // a 600-byte part budget for the runtime (from AEB_MANIFEST) and 3000 for the exporter (from AEB_EXPORT.limits):
    // both payloads split into several parts
    const mf = readdirSync(b.dir).find((f) => f.endsWith('.manifest.jsx'))!;
    const text = readFileSync(path.join(b.dir, mf), 'latin1');
    const small = text.replace(/"evidenceMaxBytes":\d+/g, '"evidenceMaxBytes":600');
    assert.notEqual(small, text);
    writeFileSync(path.join(b.dir, mf), small, 'ascii');
    const cfgFile = path.join(b.dir, 'aeb-export.config.jsx');
    const cfg = readFileSync(cfgFile, 'latin1');
    const cfgSmall = cfg.replace(/=\s*\{/, '= {"limits":{"evidenceMaxBytes":3000},');
    assert.notEqual(cfgSmall, cfg);
    writeFileSync(cfgFile, cfgSmall, 'ascii');
    const r = runBundle(b.dir, { appVersion: '26.5', outDir: b.dir });
    const parts = r.fake._vfs.files().map((f) => path.basename(f.path)).filter((f) => /^(run|export)-01\.\d+\.aep$/.test(f));
    assert.ok(parts.filter((f) => f.startsWith('run-')).length > 1, parts.join(', '));
    assert.ok(parts.filter((f) => f.startsWith('export-')).length > 1, parts.join(', '));
    const expected = JSON.parse(readFileSync(b.expected, 'utf8')) as ExportDoc;
    assert.deepEqual(compareExports(r.export, expected), []);
    assert.equal(r.run.buildId, BUILD_ID);
    // src/ae reads the persisted part files of the real bundle folder
    const ev = readEvidence(b.dir, { frameWaitMs: 0 });
    assert.equal(ev.run?.buildId, BUILD_ID);
    assert.ok(ev.items.some((i) => i.code === 'EVIDENCE_SPLIT'));
    assert.ok(!ev.items.some((i) => i.code === 'EVIDENCE_RUN_MISSING'), JSON.stringify(ev.items.filter((i) => i.level === 'error')));
  } finally {
    rmSync(b.tmp, { recursive: true, force: true });
  }
});

test('the File shim lints every path below the bundle root (3.1): a bad name is a PATH_REJECTED violation', async () => {
  const { FakeAe } = await import('./host.ts');
  const fake = new FakeAe({ failOnViolation: false });
  fake._bundleRoot = fake._currentFolder;
  fake.run({ file: `${fake._currentFolder}/t.jsx`, text: "var a = new File(Folder.current.absoluteURI + '/EVIDENCE/run-01.aep'); var b = new File(Folder.current.absoluteURI + '/EVIDENCE/bad:name .aep');", label: 'lint' });
  assert.deepEqual(fake.log.violations.map((v) => v.code), ['PATH_REJECTED']);
  assert.match(fake.log.violations[0]?.detail ?? '', /bad:name/);
});
