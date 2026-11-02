// The whole of workflow 2 through the CLI, with the fake AE where After Effects would be: aeb ls, aeb motion run on the section 7
// example, aeb render, aeb build ae, the bundle and aeb-export.jsx in the fake (runBundle, the real runtime and the real exporter,
// their .aep files persisted into the bundle), aeb evidence ingest, then aeb motion verify, the exit of Phase 2 (ARCHITECTURE.md
// section 13). The same commands run the ease matrix.
//
// The fake is not After Effects. This proves the wiring and the harness; docs/dev-notes/phase2-live-cases.md lists what only a live
// run can settle, and test/fake-ae/traps.json tags what the fake assumes.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { readBundleManifest } from '../../src/ae/evidence.ts';
import type { AeirProject, CompareResult, ExportDoc, ReportItem } from '../../src/ir/types.ts';
import { referenceFit } from '../../src/cli/render.ts';
import { run, tempDir } from '../../src/cli/test-util.ts';
import type { EaseCheckResult } from '../../src/motion/check.ts';
import type { LsRow } from '../../src/motion/ls.ts';
import { runBundle } from '../fake-ae/index.ts';
import { makePng } from '../fake-ae/test-helpers.ts';
import { decodePng } from '../../src/render/pixels.ts';
import { FIXTURE, EXAMPLE_JS, EXAMPLE_TS } from './api-util.ts';
import { MATRIX_PATH } from './build-ease-matrix.ts';

const json = <T>(s: string): T => JSON.parse(s) as T;
const items = (file: string): ReportItem[] => JSON.parse(readFileSync(file, 'utf8')) as ReportItem[];
/** 7.1: a `.ts` script needs module.stripTypeScriptTypes, which Node 22.12 lacks; the same bytes run as `.js` there. */
const SCRIPT = typeof (module as unknown as { stripTypeScriptTypes?: unknown }).stripTypeScriptTypes === 'function' ? EXAMPLE_TS : EXAMPLE_JS;
const FRAMES = [0, 15, 30, 45];

let cwd: string;
const dirs: string[] = [];
const scratch = (): string => {
  const d = tempDir('aeb-exit-');
  dirs.push(d);
  return d;
};

/** A working folder holding the scene, so no report lands beside a committed fixture. */
function workdir(): string {
  const d = scratch();
  mkdirSync(path.join(d, 'work'));
  mkdirSync(path.join(d, 'motion'));
  copyFileSync(FIXTURE, path.join(d, 'work', 'scene.aeir.json'));
  copyFileSync(SCRIPT, path.join(d, 'motion', path.basename(SCRIPT)));
  return d;
}

const runScript = (d: string, out = 'work/home.aeir.json', extra: string[] = []): ReturnType<typeof run> => run(['motion', 'run', `motion/${path.basename(SCRIPT)}`, '--scene', 'work/scene.aeir.json', '-o', out, ...extra], d);

/** Everything `aeb ae run` and aeb-export.jsx would leave in the bundle, here from the fake. */
function inFake(d: string, bundle: string): void {
  const dir = path.join(d, bundle);
  runBundle(dir, { appVersion: '26.5', outDir: dir });
}

before(async () => {
  cwd = workdir();
  const r = await runScript(cwd);
  assert.equal(r.code, 0, r.stderr);
});
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test('aeb ls shows the selectors the example uses, on the scene and on the animated document', async () => {
  const scene = await run(['ls', 'work/scene.aeir.json', '--json'], cwd);
  assert.equal(scene.code, 0, scene.stderr);
  const paths = json<{ layers: LsRow[] }>(scene.stdout).layers.map((l) => l.path);
  for (const p of ['Card', 'Card/List/Item 1', 'Fab', 'Menu', 'Close', 'Spinner', 'Header']) assert.ok(paths.includes(p), `${p} in ${paths.join(', ')}`);
  const keyed = await run(['ls', 'work/home.aeir.json', '--keys', '--contents', '--json'], cwd);
  assert.equal(keyed.code, 0, keyed.stderr);
  const rows = json<{ layers: LsRow[] }>(keyed.stdout).layers;
  const fab = rows.find((l) => l.path === 'Fab');
  assert.ok(fab?.keys?.some((k) => k.pointer === '/transform/position' && k.baked && k.authored === 'spring' && k.owner === 'motion'), JSON.stringify(fab?.keys));
  assert.ok(fab?.contents?.some((c) => c.handle === 'fill(0)'), JSON.stringify(fab?.contents));
  assert.match((await run(['ls', 'work/home.aeir.json', '--keys'], cwd)).stdout, /key \/transform\/position +23 keys, frames 12\.\.34, owner motion, authored spring, baked/);
});

test('aeb motion run writes the IR and a report of this run, and a second run is the same document', async () => {
  const doc = json<AeirProject>(readFileSync(path.join(cwd, 'work', 'home.aeir.json'), 'utf8'));
  assert.deepEqual(doc.meta.source.kind === 'motion' && [doc.meta.source.script, doc.meta.source.from?.kind], [`motion/${path.basename(SCRIPT)}`, 'figma']);
  const report = items(path.join(cwd, 'work', 'report.json'));
  const codes = report.map((i) => i.code);
  // the promoted groups, the spring bakes and the cut of 5.2 step 2 are what report.md is for
  assert.equal(codes.filter((c) => c === 'ISOLATE_AUTO').length, 2, 'each promotion once: the planner\'s items are not repeated');
  for (const c of ['COMP_CUT', 'SPRING_SETTLED', 'PARENT_REBASE_ANIMATED']) assert.ok(codes.includes(c), c);
  assert.ok(!codes.some((c) => report.find((i) => i.code === c)?.level === 'error'));
  const scene = json<AeirProject>(readFileSync(FIXTURE, 'utf8'));
  assert.ok(!scene.report.some((i) => report.some((j) => j.code === i.code && j.message === i.message && j.stage === 'motion')));
  assert.equal((await runScript(cwd, 'work/again.aeir.json')).code, 0);
  assert.equal(readFileSync(path.join(cwd, 'work', 'again.aeir.json'), 'utf8'), readFileSync(path.join(cwd, 'work', 'home.aeir.json'), 'utf8'));
  const printed = await run(['motion', 'run', `motion/${path.basename(SCRIPT)}`, '--scene', 'work/scene.aeir.json', '-o', 'work/third.aeir.json', '--json'], cwd);
  assert.equal(json<AeirProject>(printed.stdout).id, doc.id, 'the --json payload is the document');
});

test('aeb render --every with --sheet and --gif: frames every n and the last one, the contact sheet, a GIF at comp time, the fidelity notes', async () => {
  const r = await run(['render', 'work/home.aeir.json', '-o', 'preview', '--every', '5', '--sheet', '--gif', '--json'], cwd);
  assert.equal(r.code, 0, r.stderr);
  const m = json<{ manifest: { frames: number[]; backend: string; fps: number } }>(r.stdout).manifest;
  assert.deepEqual(m.frames, [...Array.from({ length: 12 }, (_, i) => i * 5), 59], 'a sheet ends where the entrance lands');
  assert.equal(m.fps, 30);
  assert.match(m.backend, /^(canvaskit|skottie-native|browser)$/);
  for (const f of ['frames/frame-0000.png', 'frames/frame-0055.png', 'frames/frame-0059.png', 'contact.png', 'motion.gif', 'fidelity.md', 'manifest.json']) assert.ok(existsSync(path.join(cwd, 'preview', f)), f);
  // the frames differ: the document really moves in the preview
  assert.notDeepEqual(readFileSync(path.join(cwd, 'preview', 'frames', 'frame-0000.png')), readFileSync(path.join(cwd, 'preview', 'frames', 'frame-0020.png')));
  // the time remap on a frame: inOutSine is halfway at frame 30, nested frame 15, half a turn, so the dot has crossed the ring
  const blue = (frame: string, x: number, y: number): boolean => {
    const png = decodePng(readFileSync(path.join(cwd, 'preview', 'frames', frame)));
    const at = (y * png.width + x) * 4;
    return (png.data[at + 2] as number) > 200 && (png.data[at] as number) < 100;
  };
  assert.deepEqual([blue('frame-0000.png', 200, 706), blue('frame-0000.png', 200, 734)], [true, false], 'the dot at rest, on top of the ring');
  assert.deepEqual([blue('frame-0030.png', 200, 706), blue('frame-0030.png', 200, 734)], [false, true], 'the dot at the foot of the ring');
});

test('aeb verify --against ae judges each saved frame at its own time, and a frame from another time fails', async () => {
  assert.equal((await run(['render', 'work/home.aeir.json', '-o', 'pv', '--frames', FRAMES.join(',')], cwd)).code, 0);
  mkdirSync(path.join(cwd, 'FRAMES'), { recursive: true });
  for (const f of FRAMES) copyFileSync(path.join(cwd, 'pv', 'frames', `frame-${String(f).padStart(4, '0')}.png`), path.join(cwd, 'FRAMES', `frame-${f}.png`));
  const pass = await run(['verify', 'work/home.aeir.json', '--against', 'ae', 'FRAMES', '-o', 'va', '--json'], cwd);
  assert.equal(pass.code, 0, pass.stderr);
  const frames = json<{ frames: { frame: number; result: CompareResult }[] }>(pass.stdout).frames;
  assert.deepEqual(frames.map((x) => [x.frame, x.result.pass]), FRAMES.map((f) => [f, true]));
  for (const f of FRAMES) assert.ok(existsSync(path.join(cwd, 'va', `frame-${f}`, 'compare.json')), `frame ${f}`);
  assert.ok(existsSync(path.join(cwd, 'va', 'compare-index.json')));
  copyFileSync(path.join(cwd, 'pv', 'frames', 'frame-0030.png'), path.join(cwd, 'FRAMES', 'frame-0.png'));
  const wrong = await run(['verify', 'work/home.aeir.json', '--against', 'ae', 'FRAMES', '-o', 'vb', '--json'], cwd);
  const read = json<{ frames: { frame: number; result: CompareResult }[] }>(wrong.stdout).frames;
  assert.equal(read.find((x) => x.frame === 0)?.result.pass, false, 'frame 30 is not frame 0');
  assert.equal(read.find((x) => x.frame === 30)?.result.pass, true);
});

test('the exit: aeb build ae, the bundle and the exporter in the fake, aeb evidence ingest, aeb motion verify', async () => {
  const b = await run(['build', 'ae', 'work/home.aeir.json', '-o', 'handoff/home-01', '--frames', FRAMES.join(',')], cwd);
  assert.equal(b.code, 0, b.stderr);
  assert.deepEqual(readBundleManifest(path.join(cwd, 'handoff/home-01'))?.manifest.options?.frames, FRAMES, '--frames reaches the runtime');

  const none = await run(['motion', 'verify', 'handoff/home-01', '--json'], cwd);
  assert.equal(none.code, 1, 'no export yet: the gate did not run, so it did not pass');
  assert.equal(json<{ error: { code: string } }>(none.stdout).error.code, 'EXPORT_MISSING');

  inFake(cwd, 'handoff/home-01');
  const evidence = readdirSync(path.join(cwd, 'handoff/home-01/EVIDENCE'));
  assert.ok(evidence.includes('run-01.aep') && evidence.some((f) => /^export-01(\.1)?\.aep$/.test(f)), evidence.join(', '));
  for (const f of FRAMES) assert.ok(evidence.includes(`frame-${f}.png`), `frame ${f} of ${evidence.join(', ')}`);

  const ingest = await run(['evidence', 'ingest', 'handoff/home-01', '--preview', 'none', '--json'], cwd);
  assert.equal(ingest.code, 0, ingest.stdout);
  assert.deepEqual(json<ReportItem[]>(ingest.stdout).filter((i) => i.level === 'error'), []);

  const v = await run(['motion', 'verify', 'handoff/home-01', '--json'], cwd);
  assert.equal(v.code, 0, v.stderr);
  const r = json<EaseCheckResult>(v.stdout);
  assert.equal(r.pass, true);
  assert.deepEqual(r.failures, []);
  assert.ok(r.tracks >= 15 && r.keys >= 150, `${r.tracks} tracks, ${r.keys} keys`);
  assert.ok(r.byTier.bit > 0 && r.byTier.handle > 0 && r.byTier.exact > 0 && r.byTier.readback > 0, JSON.stringify(r.byTier));
  const written = json<EaseCheckResult & { buildId: string; export: string[] }>(readFileSync(path.join(cwd, 'handoff/home-01/EVIDENCE/ease-check.json'), 'utf8'));
  assert.equal(written.compared, r.compared);
  assert.match(written.export[0] as string, /handoff\/home-01\/EVIDENCE\/export-01(\.1)?\.aep$/);
  const reported = items(path.join(cwd, 'handoff/home-01/EVIDENCE/report.json'));
  assert.equal(reported.filter((i) => i.code === 'EASE_ROUNDTRIP_OK').length, 1);
});

/** The export of the example's bundle, as the JSON aeb ae ingest would write, with one thing changed. */
async function tampered(edit: (e: ExportDoc) => void): Promise<{ code: number; result: EaseCheckResult | null; report: ReportItem[] }> {
  const ingest = await run(['ae', 'ingest', evidenceExport(), '-o', 'tamper/out.aeir.json'], cwd);
  assert.equal(ingest.code, 1, 'typing the export into an IR is Phase 3');
  const name = readdirSync(path.join(cwd, 'tamper')).find((f) => f.endsWith('.export.json')) as string;
  const doc = json<ExportDoc>(readFileSync(path.join(cwd, 'tamper', name), 'utf8'));
  edit(doc);
  writeFileSync(path.join(cwd, 'tamper', 'edited.json'), JSON.stringify(doc));
  const r = await run(['motion', 'verify', 'handoff/home-01', '--export', 'tamper/edited.json', '-o', 'tamper/check', '--json'], cwd);
  return { code: r.code, result: r.code === 0 || existsSync(path.join(cwd, 'tamper/check/ease-check.json')) ? json<EaseCheckResult>(readFileSync(path.join(cwd, 'tamper/check/ease-check.json'), 'utf8')) : null, report: items(path.join(cwd, 'tamper/check/report.json')) };
}

test('an export that names no build is refused: nothing ties it to this one, and any build\'s numbers would be judged', async () => {
  const r = await tampered((e) => {
    (e as { buildId: unknown }).buildId = null;
  });
  assert.equal(r.code, 1);
  assert.ok(r.report.some((i) => i.code === 'BUILD_ID_MISMATCH' && /names no build/.test(i.message)));
});

test('a malformed export is a failing row or EVIDENCE_JSON_INVALID, never a raw TypeError', async () => {
  const leaf = (e: ExportDoc): { keys: { ae?: unknown }[] } => {
    const stack: unknown[] = [e.comps];
    while (stack.length > 0) {
      const v = stack.pop() as { keys?: { ae?: { interpOut?: string } }[] } | unknown[];
      if (Array.isArray(v)) stack.push(...v);
      else if (v && typeof v === 'object') {
        if (v.keys?.some((k) => k.ae?.interpOut === 'BEZIER')) return v as { keys: { ae?: unknown }[] };
        stack.push(...Object.values(v));
      }
    }
    throw new Error('no eased track');
  };
  const noAe = await tampered((e) => {
    for (const k of leaf(e).keys) delete k.ae;
  });
  assert.equal(noAe.code, 1, 'exit 2 is a command that fell over');
  assert.ok(noAe.report.some((i) => i.code === 'EASE_ROUNDTRIP_FAILED'));
  const noComps = await tampered((e) => {
    delete (e as { comps?: unknown }).comps;
  });
  assert.equal(noComps.code, 1);
  assert.ok(noComps.report.some((i) => i.code === 'EVIDENCE_JSON_INVALID'));
});

function evidenceExport(): string {
  const dir = path.join(cwd, 'handoff/home-01/EVIDENCE');
  return `handoff/home-01/EVIDENCE/${readdirSync(dir).filter((f) => /^export-\d{2}(\.\d+)?\.aep$/.test(f)).sort()[0] as string}`;
}

interface Walked {
  keys?: { t: number; ae?: { interpOut: string; easeOut: { speed: number; influence: number }[] } }[];
}

/** The first BEZIER side in the export with a speed and an influence worth changing (document order). */
function easedSide(doc: ExportDoc): { speed: number; influence: number } {
  const stack: unknown[] = [doc.comps];
  while (stack.length > 0) {
    const v = stack.pop() as Walked | unknown[];
    if (Array.isArray(v)) stack.push(...[...v].reverse());
    else if (v && typeof v === 'object') {
      const keys = (v as Walked).keys ?? [];
      const side = keys.slice(0, -1).find((k) => k.ae?.interpOut === 'BEZIER' && (k.ae.easeOut[0]?.speed ?? 0) > 1)?.ae?.easeOut[0];
      if (side) return side;
      stack.push(...Object.values(v));
    }
  }
  throw new Error('the export holds no eased key');
}

test('aeb motion verify fails on a changed speed and on a changed influence, and through --export it passes untouched', async () => {
  const clean = await tampered(() => {});
  assert.equal(clean.code, 0, JSON.stringify(clean.report.filter((i) => i.level === 'error').slice(0, 3)));
  assert.equal(clean.result?.pass, true);

  const speed = await tampered((e) => {
    easedSide(e).speed += 1;
  });
  assert.equal(speed.code, 1);
  assert.equal(speed.result?.pass, false);
  assert.ok((speed.result?.failures ?? []).some((f) => /^speedOut\[0\]/.test(f.field) && f.tier === 'bit'), JSON.stringify(speed.result?.failures.slice(0, 3)));
  assert.ok(speed.report.some((i) => i.code === 'EASE_ROUNDTRIP_FAILED' && i.level === 'error'));

  const influence = await tampered((e) => {
    easedSide(e).influence += 0.5;
  });
  assert.equal(influence.code, 1);
  assert.ok((influence.result?.failures ?? []).some((f) => /^influenceOut\[0\]/.test(f.field)), JSON.stringify(influence.result?.failures.slice(0, 3)));

  const other = await tampered((e) => {
    e.buildId = '01JBOTHERBUILD000000000000';
  });
  assert.equal(other.code, 1);
  assert.ok(other.report.some((i) => i.code === 'BUILD_ID_MISMATCH'));
});

test('failing rows are capped in the report and all kept in ease-check.json', async () => {
  const dir = scratch();
  cpSync(path.join(cwd, 'handoff'), path.join(dir, 'handoff'), { recursive: true });
  cpSync(path.join(cwd, '.aeb'), path.join(dir, '.aeb'), { recursive: true });
  // every key time of the build moves, so the export disagrees on far more than 50 rows
  const file = path.join(dir, 'handoff/home-01/expected.export.json');
  const doc = json<ExportDoc>(readFileSync(file, 'utf8'));
  const stack: unknown[] = [doc.comps];
  while (stack.length > 0) {
    const v = stack.pop();
    if (Array.isArray(v)) stack.push(...v);
    else if (v && typeof v === 'object') {
      for (const k of (v as Walked).keys ?? []) k.t += 0.5;
      stack.push(...Object.values(v));
    }
  }
  writeFileSync(file, JSON.stringify(doc));
  const r = await run(['motion', 'verify', 'handoff/home-01', '-o', 'check'], dir);
  assert.equal(r.code, 1);
  assert.match(r.stdout, /ease round trip: FAIL/);
  assert.match(r.stdout, /^read the first row in report\.md: .*run a new aeb build ae <ir> and its bundle untouched.*do not hand this bundle off$/m, 'a step a person can take');
  const report = items(path.join(dir, 'check', 'report.json')).filter((i) => i.code === 'EASE_ROUNDTRIP_FAILED');
  const all = json<EaseCheckResult>(readFileSync(path.join(dir, 'check', 'ease-check.json'), 'utf8')).failures;
  assert.ok(all.length > 50, `${all.length} rows`);
  assert.equal(report.length, 51);
  assert.match((report[50] as ReportItem).message, new RegExp(`and ${all.length - 50} more`));
});

test('the ease matrix: built, run in the fake with float32 key times, exported and checked through the CLI', async () => {
  const d = scratch();
  mkdirSync(path.join(d, 'work'));
  copyFileSync(MATRIX_PATH, path.join(d, 'work', 'matrix.aeir.json'));
  assert.equal((await run(['validate', 'work/matrix.aeir.json'], d)).code, 0);
  const b = await run(['build', 'ae', 'work/matrix.aeir.json', '-o', 'handoff/matrix-01'], d);
  assert.equal(b.code, 0, b.stderr);
  inFake(d, 'handoff/matrix-01');
  const parts = readdirSync(path.join(d, 'handoff/matrix-01/EVIDENCE')).filter((f) => f.startsWith('export-'));
  assert.ok(parts.length > 1, `the matrix export splits across part files, read ${parts.join(', ')}`);
  const v = await run(['motion', 'verify', 'handoff/matrix-01', '--json'], d);
  assert.equal(v.code, 0, v.stderr);
  const r = json<EaseCheckResult>(v.stdout);
  assert.equal(r.pass, true);
  assert.ok(r.tracks > 380 && r.keys > 3000 && r.byTier.bit > 7000 && r.byTier.handle > 1000, `${r.tracks} tracks, ${r.keys} keys, ${JSON.stringify(r.byTier)}`);
  // the roving key's time is judged against run.json: without the run that one comparison goes, and the report says so
  for (const f of readdirSync(path.join(d, 'handoff/matrix-01/EVIDENCE'))) if (f.startsWith('run-')) rmSync(path.join(d, 'handoff/matrix-01/EVIDENCE', f));
  const norun = await run(['motion', 'verify', 'handoff/matrix-01', '-o', 'norun'], d);
  assert.equal(norun.code, 0, norun.stderr);
  assert.equal(json<EaseCheckResult>(readFileSync(path.join(d, 'norun', 'ease-check.json'), 'utf8')).compared, r.compared - 1);
  assert.ok(items(path.join(d, 'norun', 'report.json')).some((i) => i.code === 'EVIDENCE_RUN_MISSING' && i.level === 'warn'));
});

test('aeb motion unbake restores the authored keys; the result builds, runs and passes the same gate', async () => {
  const d = cwd;
  const u = await run(['motion', 'unbake', 'work/home.aeir.json', '-o', 'work/unbaked.aeir.json'], d);
  assert.equal(u.code, 0, u.stderr);
  const baked = json<AeirProject>(readFileSync(path.join(d, 'work/home.aeir.json'), 'utf8'));
  const back = json<AeirProject>(readFileSync(path.join(d, 'work/unbaked.aeir.json'), 'utf8'));
  const fab = (doc: AeirProject): { keys: unknown[]; baked?: unknown; authored?: { kind: string } } => doc.comps[0]?.layers.find((l) => l.id === 'fig:12:40')?.transform.position as never;
  assert.equal(fab(baked).keys.length, 23);
  assert.ok(fab(baked).baked);
  assert.equal(fab(back).keys.length, 2);
  assert.equal(fab(back).baked, undefined);
  assert.equal(fab(back).authored?.kind, 'spring');
  assert.equal((await run(['validate', 'work/unbaked.aeir.json'], d)).code, 0);
  assert.equal((await run(['build', 'ae', 'work/unbaked.aeir.json', '-o', 'handoff/unbaked-01'], d)).code, 0);
  inFake(d, 'handoff/unbaked-01');
  const v = await run(['motion', 'verify', 'handoff/unbaked-01', '--json'], d);
  assert.equal(v.code, 0, v.stderr);
  assert.equal(json<EaseCheckResult>(v.stdout).pass, true);
});

test('a build with no keyed track does not pass the ease gate', async () => {
  const d = workdir();
  const scene = json<AeirProject>(readFileSync(path.join(d, 'work/scene.aeir.json'), 'utf8'));
  const dot = scene.comps.flatMap((c) => c.layers).find((l) => l.name === 'Spinner dot');
  assert.ok(dot !== undefined && 'keys' in dot.transform.rotation, 'the one keyed track of the scene');
  dot.transform.rotation = { k: 0 };
  writeFileSync(path.join(d, 'work/scene.aeir.json'), JSON.stringify(scene));
  assert.equal((await run(['build', 'ae', 'work/scene.aeir.json', '-o', 'handoff/still-01'], d)).code, 0);
  inFake(d, 'handoff/still-01');
  const v = await run(['motion', 'verify', 'handoff/still-01'], d);
  assert.equal(v.code, 1);
  assert.match(v.stdout, /ease round trip: FAIL \(0 track/);
  assert.ok(items(path.join(d, 'handoff/still-01/EVIDENCE/report.json')).some((i) => i.code === 'EASE_ROUNDTRIP_FAILED' && /nothing was compared/.test(i.message)));
});

test('a refused script writes nothing and exits 1 with its code; a usage error exits 2', async () => {
  const d = workdir();
  writeFileSync(path.join(d, 'motion', 'bad.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Nobody').opacity.to(0, { at: 0, dur: 10 }); });\n");
  const r = await run(['motion', 'run', 'motion/bad.js', '--scene', 'work/scene.aeir.json', '-o', 'out/bad.aeir.json', '--json'], d);
  assert.equal(r.code, 1);
  assert.equal(json<{ error: { code: string } }>(r.stdout).error.code, 'SELECTOR_NO_MATCH');
  assert.ok(!existsSync(path.join(d, 'out', 'bad.aeir.json')));
  assert.ok(items(path.join(d, 'out', 'report.json')).some((i) => i.code === 'SELECTOR_NO_MATCH' && i.level === 'error'));
  writeFileSync(path.join(d, 'motion', 'lost.js'), "import { motion } from 'aeb/motion';\nexport default motion('Nowhere', () => {});\n");
  const lost = await run(['motion', 'run', 'motion/lost.js', '--scene', 'work/scene.aeir.json', '-o', 'out/lost.aeir.json', '--json'], d);
  assert.equal(json<{ error: { code: string; message: string } }>(lost.stdout).error.code, 'MOTION_COMP_NOT_FOUND');
  // a finished document that fails lint is refused too, and each finding is in the report once
  writeFileSync(path.join(d, 'motion', 'range.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Fab').opacity.to(150, { at: 0, dur: 10 }); });\n");
  const range = await run(['motion', 'run', 'motion/range.js', '--scene', 'work/scene.aeir.json', '-o', 'lint/x.aeir.json'], d);
  assert.equal(range.code, 1);
  assert.ok(!existsSync(path.join(d, 'lint', 'x.aeir.json')));
  const found = items(path.join(d, 'lint', 'report.json')).map((i) => i.code);
  assert.equal(found.filter((c) => c === 'IR_VALUE_RANGE').length, 1, found.join(', '));
  assert.equal(found.filter((c) => c === 'MOTION_LINT_FAILED').length, 1);
  assert.equal((await run(['motion', 'run', 'motion/bad.js', '-o', 'x.aeir.json'], d)).code, 2, '--scene is required');
  assert.equal((await run(['motion', 'run', 'motion/none.js', '--scene', 'work/scene.aeir.json'], d)).code, 2);
  assert.equal((await run(['motion', 'verify', 'nowhere'], d)).code, 2);
  assert.equal((await run(['build', 'ae', 'work/scene.aeir.json', '-o', 'h', '--frames', 'x'], d)).code, 2);
  assert.match((await run(['build', 'ae', 'work/scene.aeir.json', '-o', 'h', '--frames', '0,90'], d)).stderr, /--frames: 90 past the last frame 89/);
});

test('a scene that fails the schema is refused before the script runs', async () => {
  const d = workdir();
  const scene = json<AeirProject>(readFileSync(path.join(d, 'work', 'scene.aeir.json'), 'utf8'));
  (scene.comps[0] as unknown as { width: string }).width = 'wide';
  writeFileSync(path.join(d, 'work', 'scene.aeir.json'), JSON.stringify(scene));
  const r = await runScript(d, 'out/x.aeir.json');
  assert.equal(r.code, 1);
  assert.ok(!existsSync(path.join(d, 'out', 'x.aeir.json')));
});

test('relative asset paths follow the IR into another folder, on motion run and on unbake', async () => {
  const d = workdir();
  const scene = json<AeirProject>(readFileSync(path.join(d, 'work', 'scene.aeir.json'), 'utf8'));
  mkdirSync(path.join(d, 'work', 'scene.assets'));
  writeFileSync(path.join(d, 'work', 'scene.assets', 'a.png'), 'x');
  scene.assets.push({ id: 'a', kind: 'image', path: 'scene.assets/a.png', sha256: '0'.repeat(64), mime: 'image/png', w: 1, h: 1 });
  writeFileSync(path.join(d, 'work', 'scene.aeir.json'), JSON.stringify(scene));
  assert.equal((await runScript(d, 'elsewhere/deep/home.aeir.json')).code, 0);
  const moved = json<AeirProject>(readFileSync(path.join(d, 'elsewhere/deep/home.aeir.json'), 'utf8'));
  // the image is copied beside the output (section 21 item 44): a path that climbs out of the output's folder is what the build refuses
  assert.equal(moved.assets[0]?.path, 'home.assets/a.png');
  assert.equal(readFileSync(path.join(d, 'elsewhere/deep', moved.assets[0]?.path as string), 'utf8'), 'x');
  assert.equal((await run(['motion', 'unbake', 'elsewhere/deep/home.aeir.json', '-o', 'third/home.aeir.json'], d)).code, 0);
  const again = json<AeirProject>(readFileSync(path.join(d, 'third/home.aeir.json'), 'utf8'));
  assert.equal(again.assets[0]?.path, 'home.assets/a.png');
  assert.equal(readFileSync(path.join(d, 'third', again.assets[0]?.path as string), 'utf8'), 'x');
});

test('--no-separate bakes the overshoot a joint Position would otherwise separate for; --no-rescale refuses comp.fps', async () => {
  const d = workdir();
  writeFileSync(path.join(d, 'motion', 'back.js'), "import { motion, ease } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Fab').position.to([100, 100], { at: 0, dur: 20, ease: ease.outBack }); });\n");
  const position = async (extra: string[]): Promise<unknown> => {
    assert.equal((await run(['motion', 'run', 'motion/back.js', '--scene', 'work/scene.aeir.json', '-o', 'out/back.aeir.json', ...extra], d)).code, 0);
    const doc = json<AeirProject>(readFileSync(path.join(d, 'out', 'back.aeir.json'), 'utf8'));
    return doc.comps[0]?.layers.find((l) => l.id === 'fig:12:40')?.transform.position;
  };
  assert.ok('separated' in (await position([]) as object), 'by default an overshooting Position separates');
  const baked = await position(['--no-separate']) as { baked?: { kind: string }; keys: unknown[] };
  assert.equal(baked.baked?.kind, 'overshoot');
  assert.ok(baked.keys.length > 2);
  writeFileSync(path.join(d, 'motion', 'fps.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ comp, sel }) => { sel('Fab').opacity.to(0, { at: 0, dur: 10 }); comp.fps(60); });\n");
  assert.equal((await run(['motion', 'run', 'motion/fps.js', '--scene', 'work/scene.aeir.json', '-o', 'out/fps.aeir.json'], d)).code, 0);
  const refused = await run(['motion', 'run', 'motion/fps.js', '--scene', 'work/scene.aeir.json', '-o', 'out/fps2.aeir.json', '--no-rescale', '--json'], d);
  assert.equal(refused.code, 1);
  assert.equal(json<{ error: { code: string } }>(refused.stdout).error.code, 'MOTION_RESCALE_REFUSED');
  assert.ok(!existsSync(path.join(d, 'out', 'fps2.aeir.json')));
});

test('a motion document still finds the render bounds of the Figma scene under it (P2-22)', () => {
  const figma = json<AeirProject>(readFileSync(FIXTURE, 'utf8'));
  if (figma.meta.source.kind !== 'figma') throw new Error('the fixture is a Figma import');
  // a 1x export padded by a shadow: the frame sits 20 px in, the comp is 400 x 800
  figma.meta.source.renderBounds = { x: -20, y: -20, width: 440, height: 840 };
  const motion: AeirProject = { ...figma, meta: { ...figma.meta, source: { kind: 'motion', script: 'motion/a.ts', base: figma.id, from: figma.meta.source } } };
  const ref = new Uint8Array(makePng(440, 840, 6));
  assert.deepEqual(referenceFit(ref, motion, 400, 800), referenceFit(ref, figma, 400, 800));
  assert.deepEqual(referenceFit(ref, motion, 400, 800).crop, { x: 20, y: 20, width: 400, height: 800 });
});
