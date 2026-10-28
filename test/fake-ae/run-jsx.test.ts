// runJsx end to end on the hand-written tiny bundle (test/fake-ae/fixtures/tiny): the build, the exporter run
// --full against the fake's own tree, run.json and the ExportDoc reassembled from the saved projects' folder
// channel, schema checks against src/ir/types.ts, the golden snapshots, the four AE versions of 12.2.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAep } from '../../src/ae/rifx.ts';
import { FakeAeError, findEntry, readSavedChannels, resolveExporter, runBundle, runJsx } from './index.ts';
import { callDigest, golden, plain, TINY, validatorFor } from './test-helpers.ts';

const VERSIONS = ['24.0', '24.6', '25.1', '26.5'] as const;

function tmpCopy(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-tiny-'));
  cpSync(TINY, dir, { recursive: true });
  return dir;
}

test('runJsx returns exactly { export, calls, run } and the run is clean', () => {
  const r = runJsx(TINY, { appVersion: '26.5' });
  assert.deepEqual(Object.keys(r).sort(), ['calls', 'export', 'run']);
  assert.deepEqual(r.calls.violations, []);
  assert.deepEqual(r.calls.internalErrors, []);
  assert.deepEqual(r.calls.uncaught, []);
  assert.deepEqual(r.calls.unmodeled, []);
  assert.equal(r.export.aebExport, 1);
  assert.equal(r.export.scope, 'full', 'the exporter ran --full although the config says delta');
  assert.equal(r.export.buildId, '01JBTINY00000000000000000A');
  assert.equal(r.run.buildId, '01JBTINY00000000000000000A');
  assert.deepEqual(r.export.comps.map((c) => [c.name, c.layers.length]), [['Tiny', 9], ['Inner comp', 1]]);
});

test('run.json validates as RunJson and the ExportDoc as ExportDoc (schemas generated from src/ir/types.ts)', () => {
  const r = runJsx(TINY, { appVersion: '26.5' });
  const runOk = validatorFor('RunJson');
  assert.ok(runOk(r.run), JSON.stringify(runOk.errors, null, 1));
  const expOk = validatorFor('ExportDoc');
  assert.ok(expOk(r.export), JSON.stringify(expOk.errors, null, 1)?.slice(0, 4000));
});

test('golden snapshots: call log digest, ExportDoc, run.json and the bundle trap outcomes at 26.5', () => {
  const r = runBundle(TINY, { appVersion: '26.5' });
  golden('tiny-26.5.calls', callDigest(r.calls));
  golden('tiny-26.5.export', plain(r.export));
  golden('tiny-26.5.run', plain(r.run));
  golden('tiny-26.5.traps', JSON.parse(r.channels['traps'] as string));
});

test('the bundle walked into every measured trap it covers and saw what AE does', () => {
  const r = runBundle(TINY, { appVersion: '26.5' });
  const t = JSON.parse(r.channels['traps'] as string) as Record<string, unknown>;
  const denied = 'ERR ReferenceError: Permission denied (is Preferences > Scripting & Expressions > Allow Scripts to Write Files and Access Network enabled?)';
  assert.deepEqual(t['env'], { json: 'undefined', map: 'undefined', keys: 'undefined', version: '26.5x89' });
  assert.equal(t['file-write-pref-off'], denied);
  assert.equal(t['stale-reference'], 'ERR ReferenceError: Object is invalid');
  assert.match(String(t['dash-hidden']), /hidden\.$/);
  assert.deepEqual(t['dash-readback'], [8, 4, 2, 4, 7]);
  assert.equal(t['command-inactive-comp'], true);
  assert.equal(t['deselect-all-clears'], true);
  assert.equal(t['layer-style-command'], true);
  assert.equal(t['ease-linear-to-bezier'], true);
  assert.deepEqual(t['key-readback'], [0, 15, 33.333]);
  assert.equal(t['position-third-element'], 3);
  assert.equal(t['spatial-negative-speed'], 0);
  assert.equal(t['roving-first-key'], false);
  assert.notEqual(t['roving-moves-key'], 1, 'the roving key kept its authored time');
  assert.equal(t['separate-discards-eases'], true);
  assert.deepEqual(t['box-text-centred'], [-100, -30]);
  assert.equal(t['newline-reads-cr'], 13);
  assert.equal(t['leading-turns-autoleading-off'], false);
  assert.equal(t['first-baseline-minimum-absolute'], 20);
  assert.equal(t['font-substitute-same-run'], true);
  assert.equal(t['text-setvalue-order'], false);
  assert.equal(t['track-matte-disables-matte'], false);
  assert.equal(t['time-remap-two-keys'], 2);
  assert.deepEqual(t['preset-nothing-selected'], [1, 2, 'Shape Layer 2']);
  assert.deepEqual(t['preset-layer-only'], [1, 2]);
  assert.match(String(t['preset-fill-leaf']), /internal verification failure/);
  assert.deepEqual(t['hide-shy-command-noop'], [true, false]);
  assert.equal(t['item-name-trim'], 'padded name');
  assert.equal(t['save-frame-async'], false);
  for (const id of ['active-item-null', 'new-layer-selected']) assert.equal(t[id], true, id);
  for (const id of ['ease-arity', 'influence-range', 'setvalue-keyed', 'value-range', 'roving-not-spatial', 'spatial-tangent-arity', 'position-hidden-when-joined', 'text-document-hold-only', 'track-matte-self', 'style-enabled-readonly', 'grad-colors-no-value', 'shape-tangent-lengths', 'file-remove-pref-off', 'folder-create-pref-off']) {
    assert.match(String(t[id]), /^ERR /, id);
  }
  // the run.json the build wrote carries the measured readbacks
  assert.equal(r.run.pref.state, 'off');
  assert.equal(r.run.pref.probeFileLeft, true);
  assert.deepEqual(r.run.commands[0], { id: 2004, verified: true, retriedInViewer: true, token: 'aeb:fig:1:3' });
  assert.deepEqual(r.run.presets[0], { token: 'aeb:fig:1:3', item: 'presets/a2.ffx', n0: 2, n1: 2, g0: 2, g1: 2, ms: r.run.presets[0]?.ms });
  assert.equal(r.run.layers['aeb:fig:1:5']?.font?.status, 'substitute');
});

test('run and export travel through saved .aep files that src/ae/rifx.ts reads like a real project', () => {
  const out = mkdtempSync(path.join(os.tmpdir(), 'fake-ae-out-'));
  try {
    const r = runBundle(TINY, { appVersion: '26.5', outDir: out });
    const runAep = readAep(path.join(out, 'EVIDENCE', 'run-01.aep'));
    assert.deepEqual(JSON.parse(runAep.chunks['run'] as string), r.run);
    const exportAep = readAep(path.join(out, 'EVIDENCE', 'export-01.aep'));
    assert.deepEqual(JSON.parse(exportAep.chunks['export'] as string), r.export);
    // the Card's gradient fill received a2.ffx; the untouched scratch paint is not serialized
    assert.deepEqual(runAep.gradients['Card']?.stops?.color.map((c) => c.pos), [0, 1]);
    assert.equal(runAep.gradients['Card']?.keyed, false);
    // the evidence folder is gone from the project the animator keeps (6.8)
    const kept = readAep(path.join(out, 'tiny.aep'));
    assert.deepEqual(Object.keys(kept.chunks), []);
    assert.deepEqual(r.calls.saves.map((s) => [s.run, s.file, s.channels.join('+')]), [
      ['build', '<bundle>/tiny.aep', ''],
      ['build', '<bundle>/EVIDENCE/run-01.aep', 'run+traps'],
      ['build', '<bundle>/tiny.aep', ''],
      ['export', '<bundle>/EVIDENCE/export-01.aep', 'export'],
      ['export', '<bundle>/tiny.aep', ''],
    ]);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});

test('deterministic: two runs give identical results (virtual clock, seeded Math.random)', () => {
  const a = runBundle(TINY, { appVersion: '26.5' });
  const b = runBundle(TINY, { appVersion: '26.5' });
  assert.deepEqual(plain(a.export), plain(b.export));
  assert.deepEqual(plain(a.run), plain(b.run));
  assert.deepEqual(callDigest(a.calls), callDigest(b.calls));
});

for (const v of VERSIONS) {
  test(`app.version ${v}: the bundle runs clean and the version gates show`, () => {
    const r = runBundle(TINY, { appVersion: v });
    assert.deepEqual([r.calls.violations, r.calls.internalErrors, r.calls.uncaught], [[], [], []]);
    const t = JSON.parse(r.channels['traps'] as string) as Record<string, unknown>;
    const num = Number(v);
    assert.equal(t['first-baseline-minimum-absolute'], num >= 24.6 ? 20 : 'n/a below 24.6');
    assert.equal(r.run.fontSync === undefined, num < 24.6);
    assert.equal(r.run.calibration, v === '26.5' ? '26.5-mac' : 'default');
    // ADBE Vector Grad Scale and Grad Rotation exist from 26.5 (matchnames.json minVersion)
    const card = r.export.comps[0]?.layers.find((l) => l.identity.name === 'Card');
    const flat = JSON.stringify(card?.props);
    assert.equal(flat.includes('ADBE Vector Grad Scale'), num >= 26.5);
    assert.ok(validatorFor('RunJson')(r.run));
    if (v !== '26.5') golden(`tiny-${v}.summary`, { traps: t, run: plain(r.run), layers: r.export.comps.map((c) => c.layers.map((l) => l.identity.name)) });
  });
}

test('write preference on: the probe file is written and removed, pref.state reads on', () => {
  const r = runBundle(TINY, { appVersion: '26.5', writePref: true });
  const t = JSON.parse(r.channels['traps'] as string) as Record<string, unknown>;
  assert.equal(t['file-write-pref-off'], 'written');
  assert.equal(t['file-remove-pref-off'], true);
  assert.equal(r.run.pref.state, 'on');
  assert.equal(r.run.pref.probeFileLeft, false);
});

test('no readable preference section: the state is settled empirically (PREF_UNKNOWN path)', () => {
  const r = runBundle(TINY, { appVersion: '26.5', prefSection: 'none' });
  assert.equal(r.run.pref.section, undefined);
  assert.equal(r.run.pref.state, 'off');
  assert.equal(r.run.pref.empirical, true);
});

test('a violation in the bundle fails runJsx with the partial result attached', () => {
  const dir = tmpCopy();
  try {
    const entry = path.join(dir, 'tiny.jsx');
    const src = readFileSync(entry, 'latin1').replace(
      "  T['ease-linear-to-bezier'] =",
      "  op.setInterpolationTypeAtKey(1, KeyframeInterpolationType.LINEAR, KeyframeInterpolationType.LINEAR);\n  T['ease-linear-to-bezier'] =",
    );
    writeFileSync(entry, src, 'latin1');
    assert.throws(() => runJsx(dir), (e: unknown) => {
      assert.ok(e instanceof FakeAeError);
      assert.equal(e.code, 'VIOLATIONS');
      assert.match(e.message, /LINEAR_REASSERT_AFTER_EASE/);
      assert.ok(e.partial.run && e.partial.export && e.partial.calls);
      return true;
    });
    // and with failOnViolation off the result comes back with the violation listed
    const r = runJsx(dir, { failOnViolation: false });
    assert.equal(r.calls.violations[0]?.code, 'LINEAR_REASSERT_AFTER_EASE');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a build that never writes run.json fails with RUN_JSON_MISSING; a parse error never runs', () => {
  const dir = tmpCopy();
  try {
    const entry = path.join(dir, 'tiny.jsx');
    const src = readFileSync(entry, 'latin1');
    writeFileSync(entry, src.replace("  TEV.save([{ 'name': 'run'", "  if (false) TEV.save([{ 'name': 'run'"), 'latin1');
    assert.throws(() => runJsx(dir), (e: unknown) => e instanceof FakeAeError && e.code === 'RUN_JSON_MISSING' && e.partial.export !== undefined);
    writeFileSync(entry, `${src}\nvar broken = { a: 1, };\n`, 'latin1');
    assert.throws(() => runJsx(dir), (e: unknown) => e instanceof FakeAeError && e.code === 'SCRIPT_PARSE_ERROR' && /tiny\.jsx/.test(e.message));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('entry and exporter discovery', () => {
  assert.equal(path.basename(findEntry(TINY)), 'tiny.jsx');
  assert.equal(resolveExporter(TINY), path.join(TINY, 'aeb-export.jsx'));
  const r = runBundle(TINY);
  assert.deepEqual(Object.keys(readSavedChannels(r.fake)).sort(), ['export', 'run', 'traps']);
});
