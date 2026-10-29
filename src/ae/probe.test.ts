// Probe runner and ingest. No test launches After Effects: probe() is driven through an injected runner that
// plays AE's part by dropping the committed p01_channel.aep (real AE 26.5 bytes) where the staged evidence.jsx
// would have saved it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { gateScript } from './gate.ts';
import { LaunchError, type RunOptions, type RunResult } from './launch.ts';
import { CALIBRATION_CHECKS, ingest, parseMatchnameTables, probe, repoRoot, resolveProbe, resultTargets, rewriteEvidence, stageProbe } from './probe.ts';
import { channelNames, projectWithFolders } from './test-rifx.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const SUITE = path.join(ROOT, 'probes', 'ae-26.5-macos');
const RESULTS = path.join(SUITE, 'results');

function tmp(): string {
  return mkdtempSync(path.join(os.tmpdir(), 'aeb-probe-test-'));
}

function okRun(script: string): RunResult {
  return { exit: 0, ms: 5, path: 'applescript', script, stdout: '', stderr: '', signal: null, warnings: [], status: null, app: { by: 'bundle-id', name: null } };
}

/** Where the staged evidence.jsx tells AE to save: the PROBE.outDir literal, decoded. */
function stagedOutDir(script: string): string {
  const text = readFileSync(path.join(path.dirname(script), 'evidence.jsx'), 'latin1');
  const m = /outDir:\s*("(?:[^"\\]|\\.)*")/.exec(text);
  assert.ok(m, 'outDir literal');
  return JSON.parse(m[1] as string) as string;
}

test('repoRoot finds the repository', () => {
  assert.equal(repoRoot(), ROOT);
});

test('probe names resolve to exact scripts or prefix families, skipping the 20 and 50 MB variants by default', () => {
  assert.deepEqual(resolveProbe('p01').map((p) => path.basename(p)), ['p01_channel.jsx']);
  assert.deepEqual(resolveProbe('p12_misc').map((p) => path.basename(p)), ['p12_misc.jsx']);
  const p08 = resolveProbe('p08').map((p) => path.basename(p));
  assert.equal(p08.length, 11);
  assert.ok(p08.every((f) => !/_(20|50)mb/.test(f)));
  assert.equal(resolveProbe('p08', { includeSkipped: true }).length, 17);
  assert.throws(() => resolveProbe('evidence'), /no probe named evidence/);
  assert.throws(() => resolveProbe('p99'), /no probe named p99/);
});

test('the staged evidence.jsx points at the staging folder through an ASCII literal and still passes the gate', () => {
  const src = readFileSync(path.join(SUITE, 'scripts', 'evidence.jsx'), 'latin1');
  const odd = '/tmp/a "b" \\c \u00fc';
  const out = rewriteEvidence(src, odd, '/data');
  assert.match(out, /outDir: "\/tmp\/a \\"b\\" \\\\c \\u00fc",/);
  assert.match(out, /dataDir: "\/data",/);
  assert.equal(out.split('\n').length, src.split('\n').length);
  assert.throws(() => rewriteEvidence('var PROBE = {};', '/a', '/b'), /could not find/);

  const dir = tmp();
  const staged = stageProbe(path.join(SUITE, 'scripts', 'p08_inc_none.jsx'), SUITE, dir);
  assert.equal(staged.resultsDir, path.join(dir, 'results'));
  assert.equal(stagedOutDir(staged.script), staged.resultsDir);
  assert.ok(lstatSync(path.join(dir, 'data')).isSymbolicLink());
  const gate = gateScript(staged.script, { reserved: 'es3' });
  assert.equal(gate.ok, true, JSON.stringify(gate.problems));
  assert.deepEqual(gate.files.map((f) => path.basename(f)), ['p08_inc_none.jsx', 'evidence.jsx']);
});

test('probe() runs through the launcher in the measured lint mode and files the read-back payload under <version>-<os>', async () => {
  const outRoot = tmp();
  const calls: { entry: string; opts: RunOptions }[] = [];
  const res = await probe('p01', {
    outRoot,
    timeout: 600,
    runner: async (entry, opts) => {
      calls.push({ entry, opts });
      const dir = stagedOutDir(entry);
      copyFileSync(path.join(RESULTS, 'p01_channel.aep'), path.join(dir, 'p01_channel.aep'));
      writeFileSync(path.join(dir, 'write_test.txt'), '');
      return okRun(entry);
    },
  });
  assert.equal(res.ok, true, JSON.stringify(res.report));
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.opts.reserved, 'es3');
  assert.equal(calls[0]?.opts.timeout, 600);
  const run = res.scripts[0];
  assert.equal(run?.target, '26.5-mac');
  const outDir = path.join(outRoot, '26.5-mac');
  assert.equal(run?.outDir, outDir);
  const written = JSON.parse(readFileSync(path.join(outDir, 'p01_channel.json'), 'utf8')) as unknown;
  assert.deepEqual(written, JSON.parse(readFileSync(path.join(RESULTS, 'p01_channel.json'), 'utf8')));
  assert.ok(existsSync(path.join(outDir, 'p01_channel.aep')));
  assert.ok(existsSync(path.join(outDir, 'write_test.txt')));
  assert.equal(existsSync(path.dirname(path.dirname(run?.staged ?? ''))), false, 'staging removed after success');
});

test('probe() stops at the first failure and turns launcher refusals into report items', async () => {
  const outRoot = tmp();
  const seen: string[] = [];
  const res = await probe('p08_eval', {
    outRoot,
    runner: async (entry) => {
      seen.push(path.basename(entry));
      throw new LaunchError('LAUNCH_BUSY', 'another script is running', { pids: [1] });
    },
  });
  assert.equal(res.ok, false);
  assert.deepEqual(seen, ['p08_eval_1mb.jsx']);
  const busy = res.report.find((r) => r.code === 'LAUNCH_BUSY');
  assert.equal(busy?.stage, 'probe');
  assert.match(res.report[res.report.length - 1]?.message ?? '', /2 later script\(s\) not launched/);

  const none = await probe('p05', { outRoot, runner: async (entry) => okRun(entry) });
  assert.equal(none.ok, false);
  assert.match(none.report.find((r) => r.code === 'PROBE_FAILED')?.message ?? '', /no p05_groupopacity\.aep was saved/);
});

test('a synthetic PROBE: project with a gradient-free payload is filed with its own app_version', async () => {
  const outRoot = tmp();
  const payload = { probe: 'p05_groupopacity', app_version: '25.1x12', elapsed_ms: 1 };
  const res = await probe('p05', {
    outRoot,
    // the target's os suffix comes from the platform the probe ran on; pinned so the test reads the same on CI
    deps: { platform: 'darwin' },
    runner: async (entry) => {
      writeFileSync(path.join(stagedOutDir(entry), 'p05_groupopacity.aep'), projectWithFolders(channelNames('p05_groupopacity', JSON.stringify(payload), { prefix: 'PROBE' })));
      return okRun(entry);
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.scripts[0]?.target, '25.1-mac');
  assert.deepEqual(JSON.parse(readFileSync(path.join(outRoot, '25.1-mac', 'p05_groupopacity.json'), 'utf8')), payload);
});

test('matchname-tables.md parses into table rows, heading groups and misc listings', () => {
  const rows = parseMatchnameTables(readFileSync(path.join(RESULTS, 'matchname-tables.md'), 'utf8'));
  const op = rows.find((r) => r.mn === 'ADBE Drop Shadow-0002');
  assert.deepEqual(op, { section: 'ADBE Drop Shadow', mn: 'ADBE Drop Shadow-0002', group: false, name: 'Opacity', type: 'OneD', default: 127.5, min: 0, max: 255 });
  assert.equal(rows.find((r) => r.mn === 'ADBE Mask Shape')?.default, 'custom');
  assert.equal(rows.find((r) => r.mn === 'ADBE Text Tracking Type')?.canAdd, false);
  assert.ok(rows.some((r) => r.mn === 'ADBE Transform Group' && r.group));
  assert.ok(rows.some((r) => r.mn === 'ADBE Root Vectors Group' && r.section.startsWith('Misc listings')));
  assert.ok(rows.filter((r) => !r.group).length > 250);
});

test('ingest --dry-run confirms the committed tables without touching them and writes ingest-report.json', () => {
  const hash = (f: string): string => createHash('sha256').update(readFileSync(f)).digest('hex');
  const before = [hash(path.join(ROOT, 'calibration.json')), hash(path.join(ROOT, 'src', 'ae', 'matchnames.json'))];
  const out = path.join(tmp(), 'ingest-report.json');
  const { report, items, file } = ingest({ out, dryRun: true });
  assert.equal(file, out);
  assert.deepEqual([hash(path.join(ROOT, 'calibration.json')), hash(path.join(ROOT, 'src', 'ae', 'matchnames.json'))], before);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), JSON.parse(JSON.stringify(report)));
  assert.equal(report.target, '26.5-mac');
  assert.equal(report.aeVersion, '26.5x89');
  // 52 from the original suite plus the 7 P10 entries of p13 and p15 (filed under probes/results/26.5-mac, unchecked here)
  assert.equal(report.calibration.checked, 59);
  const status = (k: string): string | undefined => report.calibration.entries.find((e) => e.key === `${k}@26.5-mac`)?.status;
  for (const k of ['runtime.recursionCeiling', 'runtime.msPerShapeLayer', 'runtime.msPerTextLayer', 'runtime.msPerPreset', 'runtime.msPerPayloadMB', 'commands.deselectAll', 'commands.hideShyLayers', 'commands.layerStyles.dropShadow', 'commands.layerStyles.frameFX', 'commands.layerStyles.none', 'effects.dropShadowOpacityScale', 'effects.fillOpacityScale', 'gradients.presetResortsStops', 'gradients.presetFailureNothingSelected', 'gradients.presetFailureLayerOnly', 'text.boxFirstBaselineMinimumIsAbsolutePx', 'evidence.projectSaveWithPrefOff']) {
    assert.equal(status(k), 'confirmed', k);
  }
  assert.equal(status('runtime.maxDepth'), 'consistent');
  assert.equal(status('runtime.evidenceMaxBytes'), 'unconfirmed');
  // the committed p02 timings span 4..18 ms, not the 5..23 ms REPORT.md states
  assert.equal(status('gradients.applyPresetMs'), 'contradicted');
  assert.deepEqual(report.calibration.entries.find((e) => e.key === 'gradients.applyPresetMs@26.5-mac')?.derived, [4, 18]);
  assert.equal(status('gradients.keyedStreamLdatBytes'), 'unchecked');
  for (const k of ['effects.blurMultiplier', 'effects.aeBlurSigmaFactor', 'effects.bgBlurMultiplier', 'effects.shadowSoftnessMultiplier', 'styles.shadowOpacityScale']) assert.equal(status(k), 'unchecked', k);
  assert.equal(report.matchnames.checked, 364);
  assert.equal(report.matchnames.counts.contradicted, 0);
  assert.ok(report.matchnames.counts.confirmed >= 350);
  assert.deepEqual(report.matchnames.notConfirmed.filter((c) => c.status === 'unconfirmed').map((c) => c.mn).sort(), ['ADBE Text Animator', 'ADBE Text Properties', 'ADBE Text Tracking Type']);
  assert.equal(items[0]?.code, 'PROBE_INGEST');
  assert.deepEqual(items.filter((i) => i.code === 'PROBE_ROW_CONTRADICTED').map((i) => i.at), ['gradients.applyPresetMs@26.5-mac']);
  assert.ok(Object.keys(CALIBRATION_CHECKS).length >= 52);
});

test('ingest flags a doctored calibration entry and a doctored matchName row', () => {
  const dir = tmp();
  const cal = JSON.parse(readFileSync(path.join(ROOT, 'calibration.json'), 'utf8')) as { entries: Record<string, { value: unknown }> };
  (cal.entries['runtime.recursionCeiling@26.5-mac'] as { value: unknown }).value = 500;
  (cal.entries['commands.layerStyles.innerGlow@26.5-mac'] as { value: unknown }).value = 9002;
  const mn = JSON.parse(readFileSync(path.join(ROOT, 'src', 'ae', 'matchnames.json'), 'utf8')) as { rows: { mn: string; default: unknown; type: string | null }[] };
  const row = mn.rows.find((r) => r.mn === 'ADBE Drop Shadow-0002') as { default: unknown };
  row.default = 100;
  const rect = mn.rows.find((r) => r.mn === 'ADBE Vector Rect Size') as { type: string | null };
  rect.type = 'OneD';
  writeFileSync(path.join(dir, 'calibration.json'), JSON.stringify(cal));
  writeFileSync(path.join(dir, 'matchnames.json'), JSON.stringify(mn));
  const { items, report } = ingest({ calibrationFile: path.join(dir, 'calibration.json'), matchnamesFile: path.join(dir, 'matchnames.json'), out: null });
  const at = items.filter((i) => i.code === 'PROBE_ROW_CONTRADICTED').map((i) => i.at).sort();
  assert.deepEqual(at, ['ADBE Drop Shadow-0002', 'ADBE Vector Rect Size', 'commands.layerStyles.innerGlow@26.5-mac', 'gradients.applyPresetMs@26.5-mac', 'runtime.recursionCeiling@26.5-mac']);
  assert.match(report.matchnames.notConfirmed.find((c) => c.mn === 'ADBE Drop Shadow-0002')?.note ?? '', /default 127\.5 vs 100/);
});

test('ingest of a new target writes its measured calibration entries and leaves the existing ones alone', () => {
  const dir = tmp();
  const results = path.join(dir, 'probes', 'results', '27.0-mac');
  mkdirSync(results, { recursive: true });
  const legacy = path.join(ROOT, 'probes', 'ae-26.5-macos', 'results');
  for (const f of readdirSync(legacy)) if (f.endsWith('.json') || f.endsWith('.md')) copyFileSync(path.join(legacy, f), path.join(results, f));
  const calFile = path.join(dir, 'calibration.json');
  const mnFile = path.join(dir, 'matchnames.json');
  copyFileSync(path.join(ROOT, 'calibration.json'), calFile);
  copyFileSync(path.join(ROOT, 'src', 'ae', 'matchnames.json'), mnFile);
  const before = readFileSync(calFile, 'utf8');
  const dry = ingest({ root: ROOT, target: '27.0-mac', resultsDir: results, calibrationFile: calFile, matchnamesFile: mnFile, out: null, dryRun: true });
  assert.equal(readFileSync(calFile, 'utf8'), before, '--dry-run writes nothing');
  assert.ok(Object.keys(dry.report.writes.calibration).length > 20);
  const r = ingest({ root: ROOT, target: '27.0-mac', resultsDir: results, calibrationFile: calFile, matchnamesFile: mnFile, out: null });
  assert.equal(r.report.writes.applied, true);
  const cal = JSON.parse(readFileSync(calFile, 'utf8')) as { entries: Record<string, { value: unknown; tag: string; basis?: string; source?: string }> };
  assert.deepEqual(cal.entries['commands.deselectAll@27.0-mac']?.value, 2004);
  assert.equal(cal.entries['commands.deselectAll@27.0-mac']?.tag, 'measured');
  assert.match(cal.entries['commands.deselectAll@27.0-mac']?.source ?? '', /27\.0-mac/);
  // every 26.5-mac entry is still there, unchanged
  const orig = JSON.parse(before) as { entries: Record<string, unknown> };
  for (const [k, v] of Object.entries(orig.entries)) assert.deepEqual(cal.entries[k], v, k);
  // a second ingest proposes nothing for the names it just wrote
  const again = ingest({ root: ROOT, target: '27.0-mac', resultsDir: results, calibrationFile: calFile, matchnamesFile: mnFile, out: null, dryRun: true });
  assert.deepEqual(Object.keys(again.report.writes.calibration), []);
});

test('resultTargets finds probes/results/<target>/ folders holding probe results, and the original 26.5 suite', () => {
  const t = resultTargets(ROOT);
  assert.ok(t.some((x) => x.target === '26.5-mac'));
});
