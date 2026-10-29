// main(argv): help for every command, the report contract, exit statuses, the --json envelope, and the
// commands wired in Phase 0 (validate, ls, diff, doctor, ae ingest, evidence ingest). Nothing here launches
// After Effects: aeb ae run is only exercised on a path that does not exist.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { AeirProject, ReportItem, RunJson } from '../ir/index.ts';
import { COMMANDS, commandName } from './commands.ts';
import { asciiJson, bannerLine } from '../figma/mcp.ts';
import { extractorPresent } from './figma.ts';
import { REGISTRY } from './handlers.ts';
import { channelAep, channelAepParts, fixtureDir, loadFixture, ROOT, run, tempDir, UNDICI_SKIP } from './test-util.ts';
import { layerMatchNames, targetVersionItems } from './validate.ts';

test('every command of the table is registered and prints its help with exit 0', async () => {
  const cwd = tempDir();
  for (const spec of COMMANDS) {
    const name = commandName(spec);
    assert.ok(REGISTRY[name], `${name} registered`);
    const r = await run([...spec.words, '--help'], cwd);
    assert.equal(r.code, 0, name);
    assert.ok(r.stdout.startsWith(`usage: aeb ${name}`), r.stdout);
    for (const f of spec.flags) assert.ok(r.stdout.includes(`--${f.name}`), `${name} --${f.name}`);
    assert.ok(r.stdout.includes('--json') && r.stdout.includes('-h, --help'));
    assert.ok(r.stdout.includes('status: '));
    assert.equal(r.stderr, '');
  }
  const g = await run(['--help'], cwd);
  assert.equal(g.code, 0);
  for (const spec of COMMANDS) assert.ok(g.stdout.includes(`aeb ${commandName(spec)}`), commandName(spec));
  assert.equal((await run([], cwd)).code, 2);
});

test('unknown commands, missing subcommands and bad flags are usage errors (exit 2) with a --json envelope', async () => {
  const cwd = tempDir();
  const unknown = await run(['frobnicate', '--json'], cwd);
  assert.equal(unknown.code, 2);
  assert.equal((JSON.parse(unknown.stdout) as { error: { code: string } }).error.code, 'CLI_USAGE');
  const group = await run(['import'], cwd);
  assert.equal(group.code, 2);
  assert.ok(group.stdout.includes('aeb import svg'));
  const groupHelp = await run(['import', '--help'], cwd);
  assert.equal(groupHelp.code, 0);
  const bad = await run(['validate', 'x.json', '--nope', '--json'], cwd);
  assert.equal(bad.code, 2);
  const env = JSON.parse(bad.stdout) as { error: { code: string; message: string }; report: ReportItem[] };
  assert.equal(env.error.code, 'CLI_USAGE');
  assert.equal(env.report[0]?.stage, 'validate');
  assert.match(bad.stderr, /^aeb validate: failed \| CLI_USAGE: .*--nope/);
  const count = await run(['diff', 'only-one.json'], cwd);
  assert.equal(count.code, 2);
  assert.match(count.stderr, /expects 2 positional arguments/);
});

test('commands whose module is not in this build fail with NOT_IMPLEMENTED naming the module and phase', async () => {
  const cwd = tempDir();
  for (const spec of COMMANDS) {
    const name = commandName(spec);
    const reg = REGISTRY[name];
    if (!reg || !reg.status.startsWith('not implemented')) continue;
    const args = [...spec.words];
    for (let i = 0; i < spec.positional.min; i++) args.push(`arg${i}`);
    const r = await run([...args, '--json'], cwd);
    assert.equal(r.code, 2, name);
    const env = JSON.parse(r.stdout) as { error: { code: string; message: string } };
    assert.equal(env.error.code, 'NOT_IMPLEMENTED', name);
    assert.match(env.error.message, /Phase \d/, name);
    assert.match(r.stderr, new RegExp(`^aeb ${name}: failed \\| NOT_IMPLEMENTED`));
  }
  assert.ok(!existsSync(path.join(cwd, 'report.json')), 'no report for a command that did not run');
});

test('aeb validate on the Phase 0 fixture: valid, one AABB_UNCHECKED info (the keyed card), report beside the IR', async () => {
  const dir = fixtureDir();
  const r = await run(['validate', 'phase0.aeir.json'], dir);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.stderr, 'aeb validate: ok | 1 info | report: report.md\n');
  const items = JSON.parse(readFileSync(path.join(dir, 'report.json'), 'utf8')) as ReportItem[];
  assert.deepEqual(
    items.map((i) => i.code),
    ['AABB_UNCHECKED'],
  );
  assert.ok(readFileSync(path.join(dir, 'report.md'), 'utf8').includes('## validate'));
  const j = await run(['validate', 'phase0.aeir.json', '--json', '--lottie-safe', '--target-ae', '24.0'], dir);
  assert.equal(j.code, 0);
  assert.deepEqual(JSON.parse(j.stdout), items);
});

test('aeb validate reports schema and lint errors with exit 1 and skips lint on a schema failure', async () => {
  const dir = tempDir();
  const doc = loadFixture() as unknown as Record<string, unknown>;
  delete doc.fonts;
  writeFileSync(path.join(dir, 'broken.aeir.json'), JSON.stringify(doc));
  const r = await run(['validate', 'broken.aeir.json', '--json'], dir);
  assert.equal(r.code, 1);
  const items = JSON.parse(r.stdout) as ReportItem[];
  assert.ok(items.some((i) => i.code === 'SCHEMA_INVALID'));
  assert.match(r.stderr, /^aeb validate: failed \| \d+ error.* \| not run: lint/);

  const dup = loadFixture();
  (dup.comps[0] as { layers: { id: string }[] }).layers[0]!.id = 'fig:1:3';
  writeFileSync(path.join(dir, 'dup.aeir.json'), JSON.stringify(dup));
  const d = await run(['validate', 'dup.aeir.json', '--json'], dir);
  assert.equal(d.code, 1);
  assert.ok((JSON.parse(d.stdout) as ReportItem[]).some((i) => i.code === 'IR_DUPLICATE_ID'));
  writeFileSync(path.join(dir, 'notjson.aeir.json'), '{');
  const n = await run(['validate', 'notjson.aeir.json'], dir);
  assert.equal(n.code, 2);
  assert.match(n.stderr, /INPUT_UNREADABLE/);
});

test('--target-ae flags matchNames newer than the target, through typed-map', () => {
  const doc = loadFixture();
  const card = doc.comps[0]!.layers[1]!;
  const names = layerMatchNames(card);
  for (const mn of ['ADBE Transform Group', 'ADBE Position', 'ADBE Opacity', 'ADBE Root Vectors Group', 'ADBE Vector Group', 'ADBE Vector Shape - Rect', 'ADBE Vector Rect Size', 'ADBE Vector Graphic - Stroke', 'ADBE Vector Stroke Width']) {
    assert.ok(names.has(mn), mn);
  }
  assert.deepEqual(targetVersionItems(doc, '24.0'), []);
  const old = targetVersionItems(doc, '7.5');
  assert.ok(old.length > 0);
  assert.ok(old.every((i) => i.code === 'AE_VERSION_ABOVE_TARGET' && i.level === 'warn'));
  assert.ok(old.some((i) => (i.data as { matchName: string }).matchName === 'ADBE Vector Rect Size' && i.at === '/comps/0/layers/1'));
  assert.ok(!old.some((i) => (i.data as { matchName: string }).matchName === 'ADBE Position'), 'ADBE Position dates from 7.0');
});

test('aeb diff prints Change[] and exits 0', async () => {
  const dir = fixtureDir();
  const b = loadFixture();
  b.comps[0]!.layers[1]!.name = 'Card 2';
  writeFileSync(path.join(dir, 'b.aeir.json'), JSON.stringify(b));
  const r = await run(['diff', 'phase0.aeir.json', 'b.aeir.json', '--json'], dir);
  assert.equal(r.code, 0);
  assert.deepEqual(JSON.parse(r.stdout), [{ pointer: '/comps/0/layers/1/name', kind: 'changed', before: 'Card', after: 'Card 2', tolerance: 'exact' }]);
  const h = await run(['diff', 'phase0.aeir.json', 'b.aeir.json'], dir);
  assert.equal(h.stdout, '~ /comps/0/layers/1/name: "Card" -> "Card 2" [exact]\n');
  const same = await run(['diff', 'phase0.aeir.json', 'phase0.aeir.json'], dir);
  assert.equal(same.stdout, 'no changes\n');
});

test('aeb doctor reports Node, packages, the vendored renderer, the AE install state and PREF_UNKNOWN', async () => {
  const cwd = tempDir();
  // on a Node older than the bundled undici needs (D3), --figma refuses up front and the rest of doctor still runs
  if (UNDICI_SKIP) {
    const old = await run(['doctor', '--figma', '--ae', '--json'], cwd, { FIGMA_TOKEN: 'secret-value' });
    assert.equal(old.code, 2);
    assert.match(old.stderr, /NODE_TOO_OLD/);
  }
  const r = await run(['doctor', ...(UNDICI_SKIP ? [] : ['--figma']), '--ae', '--json'], cwd, { FIGMA_TOKEN: 'secret-value' });
  assert.ok(r.code === 0 || r.code === 1, r.stderr);
  const items = JSON.parse(r.stdout) as ReportItem[];
  const codes = items.map((i) => i.code);
  for (const c of ['DOCTOR_NODE', 'DOCTOR_PACKAGES', 'DOCTOR_VENDOR', 'DOCTOR_AE', 'PREF_UNKNOWN', ...(UNDICI_SKIP ? [] : ['DOCTOR_FIGMA'])]) assert.ok(codes.includes(c), c);
  assert.equal(items.find((i) => i.code === 'DOCTOR_VENDOR')?.level, 'info', 'dist/vendor is committed');
  assert.ok(!r.stdout.includes('secret-value'), 'the token value is never printed');
  if (!UNDICI_SKIP) assert.ok(items.find((i) => i.code === 'DOCTOR_FIGMA')?.message.includes('FIGMA_TOKEN set'));
  assert.ok(existsSync(path.join(cwd, '.aeb', 'doctor', 'report.json')));
  assert.match(r.stderr, /^aeb doctor: \w+ \| .* \| report: \.aeb\/doctor\/report\.md\n$/);
});

function runJson(over: Partial<RunJson> = {}): RunJson {
  return {
    app: { version: '26.5x89', buildNumber: 89, esVersion: '4.5.6', os: 'Macintosh OS 26.5.1/64' },
    pref: { state: 'unknown', section: 'Main Pref Section', empirical: true },
    buildId: '01JPHASE0BUILD',
    calibration: 'default',
    chunks: [{ file: 'phase0.data.00.jsx', ms: 12 }],
    layers: {
      'aeb:fig:1:3': { layerId: 2, ms: 30 },
      'aeb:fig:1:4': { layerId: 1, ms: 95, failed: { step: '60-text', error: 'boom', line: 412 }, font: { name: 'Helvetica', status: 'substitute', isSubstitute: true, candidates: ['Helvetica'], chosen: 'ArialMT' } },
    },
    warnings: [{ type: 'preset', code: 'GRADIENT_PRESET_FAILED', layerName: 'Card', token: 'aeb:fig:1:3', detail: 'preset did not apply' }],
    summary: { layers: 3, built: 2, failed: 1, skipped: 0, textLayers: 1, substitutedFonts: 1, presets: 1, presetFailures: 1, ms: 400 },
    presets: [],
    easeArityAdjusted: [],
    commands: [{ id: 2004, verified: false, retriedInViewer: true }],
    color: { workingSpaceBefore: 'sRGB', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 },
    channel: 'folders',
    projectPath: '/tmp/phase0.aep',
    frames: [
      { n: 0, file: 'EVIDENCE/frame-0.png', written: true },
      { n: 15, file: 'EVIDENCE/frame-15.png', written: false },
      { n: 30, file: 'EVIDENCE/frame-30.png', written: false },
    ],
    ...over,
  };
}

test('aeb evidence ingest runs src/ae readEvidence on the file channel and reports beside EVIDENCE/', async () => {
  const dir = tempDir();
  const ev = path.join(dir, 'handoff', 'phase0-01', 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  writeFileSync(path.join(ev, 'run.json'), JSON.stringify(runJson()));
  writeFileSync(path.join(ev, 'frame-0.png'), 'png');
  writeFileSync(path.join(ev, 'frame-15.png'), 'png');
  const r = await run(['evidence', 'ingest', 'handoff/phase0-01', '--timeout', '0', '--json'], dir);
  const items = JSON.parse(r.stdout) as ReportItem[];
  assert.equal(r.code, items.some((i) => i.level === 'error') ? 1 : 0);
  const codes = items.map((i) => i.code);
  for (const c of ['EVIDENCE_CHANNEL', 'EVIDENCE_FRAME_MISSING', 'FONT_SUBSTITUTED']) assert.ok(codes.includes(c), `${c} in ${codes.join(', ')}`);
  assert.equal(r.code, 1, 'a missing frame and a failed layer are errors');
  assert.ok(existsSync(path.join(ev, 'summary.md')));
  assert.deepEqual(JSON.parse(readFileSync(path.join(ev, 'report.json'), 'utf8')), items);
  assert.match(r.stderr, /^aeb evidence ingest: failed \| .*report: handoff\/phase0-01\/EVIDENCE\/report\.md\n$/);
  const human = await run(['evidence', 'ingest', 'handoff/phase0-01', '--timeout', '0'], dir);
  assert.ok(human.stdout.startsWith('summary: handoff/phase0-01/EVIDENCE/summary.md\n'), human.stdout);
});

test('aeb evidence ingest reads run.json from a split run-<nn>.aep and reports a bundle that never ran', async () => {
  const dir = tempDir();
  const ev = path.join(dir, 'b', 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  const good = runJson({
    calibration: '26.5-mac',
    pref: { state: 'off', section: 'Main Pref Section' },
    frames: [],
    layers: {},
    warnings: [],
    commands: [],
    summary: { layers: 0, built: 0, failed: 0, skipped: 0, textLayers: 0, substitutedFonts: 0, presets: 0, presetFailures: 0, ms: 10 },
  });
  // two part files, each a complete channel (indices from 000, its own END), as lib/aeb-evidence.jsx writes them
  const [part1, part2] = channelAepParts({ run: JSON.stringify(good) }, 50, 2) as [Buffer, Buffer];
  assert.ok(part1.toString('latin1').includes('AEB:run:000:') && part2.toString('latin1').includes('AEB:run:000:'), 'each part restarts at 000');
  writeFileSync(path.join(ev, 'run-02.1.aep'), part1);
  writeFileSync(path.join(ev, 'run-02.2.aep'), part2);
  const r = await run(['evidence', 'ingest', 'b', '--timeout', '0', '--json'], dir);
  const items = JSON.parse(r.stdout) as ReportItem[];
  assert.ok(items.some((i) => i.code === 'EVIDENCE_CHANNEL'), JSON.stringify(items));
  assert.ok(!items.some((i) => i.level === 'error'), JSON.stringify(items));
  assert.equal(r.code, 0);
  assert.ok(readFileSync(path.join(ev, 'summary.md'), 'utf8').includes('01JPHASE0BUILD'));

  const never = tempDir();
  const n = await run(['evidence', 'ingest', '.', '--timeout', '0', '--json'], never);
  assert.equal(n.code, 1);
  assert.ok((JSON.parse(n.stdout) as ReportItem[]).some((i) => i.level === 'error' && /does not exist|no run/.test(i.message)));
  assert.ok(existsSync(path.join(never, 'report.json')), 'without EVIDENCE/ the report goes beside the bundle');
  const notDir = await run(['evidence', 'ingest', 'nope'], never);
  assert.equal(notDir.code, 2);
});

test('aeb ae ingest decodes the folder channel of a committed probe .aep and stops before the IR (Phase 3)', async () => {
  const dir = tempDir();
  copyFileSync(path.join(ROOT, 'probes', 'ae-26.5-macos', 'results', 'p01_channel.aep'), path.join(dir, 'p01_channel.aep'));
  const r = await run(['ae', 'ingest', 'p01_channel.aep', '-o', 'work/p01.aeir.json', '--json'], dir);
  assert.equal(r.code, 1);
  const env = JSON.parse(r.stdout) as { error: { code: string }; report: ReportItem[] };
  assert.equal(env.error.code, 'MODULE_UNAVAILABLE');
  const decoded = JSON.parse(readFileSync(path.join(dir, 'work', 'p01_channel.p01_channel.json'), 'utf8')) as { probe: string; app_version: string };
  assert.equal(decoded.probe, 'p01_channel');
  assert.equal(decoded.app_version, '26.5x89');
  assert.ok(existsSync(path.join(dir, 'work', 'report.json')));

  const exp = { aebExport: 1, app: { version: '26.5x89', os: 'mac', engine: 'ExtendScript' }, buildId: 'B1', scope: 'delta', channel: 'folders', comps: [] };
  writeFileSync(path.join(dir, 'export-01.aep'), channelAep({ export: JSON.stringify(exp) }));
  const e = await run(['ae', 'ingest', 'export-01.aep', '--json'], dir);
  const report = (JSON.parse(e.stdout) as { report: ReportItem[] }).report;
  assert.ok(report.some((i) => i.code === 'SNAPSHOT_MISSING'));
  assert.ok(existsSync(path.join(dir, 'export-01.export.json')));
});

test('aeb ae run checks its input before anything else and never reaches a launcher on a missing path', async () => {
  const r = await run(['ae', 'run', 'no/such/bundle', '--json'], tempDir());
  assert.equal(r.code, 2);
  assert.equal((JSON.parse(r.stdout) as { error: { code: string } }).error.code, 'INPUT_UNREADABLE');
});

test('aeb figma mcp: AEB_ARGS banner is ASCII; without the extractor the command says it is Phase 1', async () => {
  assert.equal(asciiJson({ name: 'caf\u00e9' }), '{"name":"caf\\u00e9"}');
  const line = bannerLine({ op: 'plan', fileKey: 'K', roots: ['1:2'], ids: [], hash: '', planHash: '', maxChars: 500000, imageMaxBytes: 2000000, rasterIds: [], rasterScale: 2, includeHidden: false, measureText: true, variables: false, extractor: 'aeb-extract 2.0' });
  assert.match(line, /^var AEB_ARGS = \{"op":"plan","fileKey":"K","roots":\["1:2"\].*"extractor":"aeb-extract 2\.0"\};$/);
  const dir = tempDir();
  const r = await run(['figma', 'mcp', 'dump', '--op', 'plan', '--file-key', 'K', '--roots', '1:2', '--json'], dir);
  if (extractorPresent()) {
    assert.equal(r.code, 0, r.stderr);
    const p = JSON.parse(r.stdout) as { op: string; text: string; chars: number };
    assert.equal(p.op, 'plan');
    assert.ok(p.text.startsWith('var AEB_ARGS = {"op":"plan"'));
    assert.equal(p.chars, p.text.length);
  } else {
    assert.equal(r.code, 2);
    assert.match((JSON.parse(r.stdout) as { error: { message: string } }).error.message, /Phase 1/);
  }
});

test('bin/aeb.js runs main through the dev path (AEB_DEV=1)', () => {
  const env = { ...process.env, AEB_DEV: '1' };
  const help = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'aeb.js'), '--help'], { env, encoding: 'utf8' });
  assert.equal(help.status, 0, help.stderr);
  assert.ok(help.stdout.includes('aeb validate <ir>'));
  const dir = fixtureDir();
  const v = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'aeb.js'), 'validate', 'phase0.aeir.json'], { env, encoding: 'utf8', cwd: dir });
  assert.equal(v.status, 0, v.stderr);
  assert.equal(v.stderr, 'aeb validate: ok | 1 info | report: report.md\n');
  const doc = JSON.parse(readFileSync(path.join(dir, 'phase0.aeir.json'), 'utf8')) as AeirProject;
  assert.equal(doc.meta.name, 'Phase0');
});

test('aeb build ae builds the Phase 0 fixture into the next handoff folder and keeps the bundle REPORT.md', async () => {
  const dir = fixtureDir();
  const r = await run(['build', 'ae', 'phase0.aeir.json', '--json'], dir);
  assert.equal(r.code, 0, r.stderr + r.stdout);
  const result = JSON.parse(r.stdout) as { dir: string; buildId: string; entry: string; snapshot: string; report: ReportItem[] };
  assert.equal(path.relative(dir, result.dir), path.join('handoff', 'Phase0-01'));
  assert.ok(existsSync(result.entry));
  assert.ok(result.snapshot.startsWith(path.join(dir, '.aeb', 'builds')));
  const bundleReport = readFileSync(path.join(result.dir, 'REPORT.md'), 'utf8');
  assert.ok(!bundleReport.startsWith('# aeb report'), 'the build module REPORT.md is untouched');
  assert.deepEqual(JSON.parse(readFileSync(path.join(result.dir, 'report.json'), 'utf8')), result.report);
  assert.ok(readFileSync(path.join(result.dir, 'aeb-report.md'), 'utf8').startsWith('# aeb report'));
  assert.match(r.stderr, /report: handoff\/Phase0-01\/aeb-report\.md\n$/);

  const second = await run(['build', 'ae', 'phase0.aeir.json'], dir);
  assert.equal(second.code, 0, second.stderr);
  assert.ok(second.stdout.startsWith('bundle handoff/Phase0-02 '), second.stdout);

  const refused = await run(['build', 'ae', 'phase0.aeir.json', '-o', 'handoff/Phase0-01', '--json'], dir);
  assert.equal(refused.code, 1);
  assert.equal((JSON.parse(refused.stdout) as { error: { code: string } }).error.code, 'BUILD_DIR_NOT_EMPTY');
  assert.ok(existsSync(path.join(dir, 'report.json')), 'a refusal reports beside the IR');

  for (const extra of [['--keyed', 'add'], ['--single-file'], ['--channel', 'pages', '--export-channel', 'file']]) {
    const x = await run(['build', 'ae', 'phase0.aeir.json', ...extra], dir);
    assert.equal(x.code, 2, extra.join(' '));
  }
  // section 6.8: --channel pages switches the exporter to the page format; the runtime option stays auto
  const pages = await run(['build', 'ae', 'phase0.aeir.json', '-o', 'handoff/Pages-01', '--channel', 'pages'], dir);
  assert.equal(pages.code, 0, pages.stderr);
  assert.match(readFileSync(path.join(dir, 'handoff', 'Pages-01', 'aeb-export.config.jsx'), 'latin1'), /"channel":"pages"/);
  assert.match(readFileSync(path.join(dir, 'handoff', 'Pages-01', 'Pages.manifest.jsx'), 'latin1'), /"channel":"auto"/);
});
