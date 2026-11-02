// The Phase 1 commands through main(): import svg | lottie | png | figma, fonts doctor, render, preview, verify, figma mcp,
// figma ledger, figma fetch, and the frame compare evidence ingest runs when a preview folder exists. Every run happens in a
// temp directory (fixtures are copied in, so no report.json lands in test/fixtures); HOME points into the temp directory
// so the ledger and token lookups never touch the real ~/.aeb; no network and no After Effects.
import assert from 'node:assert/strict';
import { cpSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { validate, type AeirProject, type CompareResult, type ReportItem, type RunJson } from '../ir/index.ts';
import { parseDuration, frameList } from './files.ts';
import { extractorPresent } from './figma.ts';
import { pngSize } from './import.ts';
import { ROOT, run, tempDir, UNDICI_SKIP } from './test-util.ts';

const SVG = path.join(ROOT, 'test', 'fixtures', 'svg', 'figma', 'lineargrad.svg');
const LOTTIE = path.join(ROOT, 'test', 'fixtures', 'lottie', 'minimal.json');
const REST = path.join(ROOT, 'test', 'fixtures', 'figma', 'rest', 'fluid_canvas.json');
const MCP_ROOT = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'root');
const MCP_GRID_PLAN = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'feature-grid', 'plan.json');

// USERPROFILE too: on Windows aebHome reads USERPROFILE, not HOME, and the ledger would land in the runner's real profile
const env = (dir: string): Record<string, string> => ({ HOME: path.join(dir, 'home'), USERPROFILE: path.join(dir, 'home') });
const json = <T>(s: string): T => JSON.parse(s) as T;
const readItems = (file: string): ReportItem[] => json<ReportItem[]>(readFileSync(file, 'utf8'));

/** A temp dir with minimal.json imported to work/min.aeir.json. */
async function lottieWork(): Promise<string> {
  const dir = tempDir();
  const r = await run(['import', 'lottie', LOTTIE, '-o', 'work/min.aeir.json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  return dir;
}

test('flag parsers: durations and frame lists', () => {
  assert.equal(parseDuration('60', 30), 60);
  assert.equal(parseDuration('2s', 30), 60);
  assert.equal(parseDuration('500ms', 30), 15);
  assert.throws(() => parseDuration('soon', 30), /--duration/);
  assert.deepEqual(frameList('30,0,15,0'), [0, 15, 30]);
  assert.deepEqual(frameList('0-3'), [0, 1, 2, 3]);
  assert.throws(() => frameList('a,b'), /--frames/);
  const png = readFileSync(path.join(ROOT, 'probes', 'ae-26.5-macos', 'results', 'p02_A2.png'));
  assert.ok(pngSize(new Uint8Array(png)), 'a committed probe frame is a PNG');
  assert.equal(pngSize(new Uint8Array([1, 2, 3])), null);
});

test('aeb import svg: a Figma SVG fixture becomes a valid IR with report.json beside it', async () => {
  const dir = tempDir();
  const r = await run(['import', 'svg', SVG, '-o', 'work/grad.aeir.json', '--fps', '25', '--duration', '2s', '--json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const doc = json<AeirProject>(r.stdout);
  assert.equal(doc.aeir, 1);
  assert.equal(doc.comps[0]?.fps, 25);
  assert.equal(doc.comps[0]?.durationFrames, 50);
  assert.deepEqual(validate(doc), []);
  assert.deepEqual(json<AeirProject>(readFileSync(path.join(dir, 'work', 'grad.aeir.json'), 'utf8')), doc);
  const report = readItems(path.join(dir, 'work', 'report.json'));
  assert.ok(report.every((i) => i.stage === 'svg' || i.stage === 'plan' || i.stage === 'import'), JSON.stringify(report.map((i) => i.stage)));
  assert.match(r.stderr, /^aeb import svg: (ok|degraded) \| .*report: work\/report\.md\n$/);
  // the default output is work/<stem>.aeir.json
  const d = await run(['import', 'svg', SVG], dir, env(dir));
  assert.equal(d.code, 0, d.stderr);
  assert.ok(existsSync(path.join(dir, 'work', 'lineargrad.aeir.json')));
});

test('aeb import svg: usage errors exit 2, unreadable or non-SVG input is reported', async () => {
  const dir = tempDir();
  const bad = await run(['import', 'svg', SVG, '--scale', '4', '--json'], dir, env(dir));
  assert.equal(bad.code, 2);
  assert.equal(json<{ error: { code: string } }>(bad.stdout).error.code, 'CLI_USAGE');
  assert.equal((await run(['import', 'svg', SVG, '--duration', 'soon'], dir, env(dir))).code, 2);
  const missing = await run(['import', 'svg', 'nope.svg', '--json'], dir, env(dir));
  assert.equal(missing.code, 2);
  assert.equal(json<{ error: { code: string } }>(missing.stdout).error.code, 'INPUT_UNREADABLE');
  writeFileSync(path.join(dir, 'not.svg'), '<html><body>hi</body></html>');
  const notSvg = await run(['import', 'svg', 'not.svg', '-o', 'work/x.aeir.json', '--json'], dir, env(dir));
  assert.equal(notSvg.code, 1);
  const env1 = json<{ error: { code: string }; report: ReportItem[] }>(notSvg.stdout);
  assert.match(env1.error.code, /^SVG_/);
  assert.ok(existsSync(path.join(dir, 'work', 'report.json')));
  assert.ok(!existsSync(path.join(dir, 'work', 'x.aeir.json')));
});

test('aeb import lottie writes embedded images beside the IR with paths relative to it', async () => {
  const dir = await lottieWork();
  const doc = json<AeirProject>(readFileSync(path.join(dir, 'work', 'min.aeir.json'), 'utf8'));
  assert.deepEqual(validate(doc), []);
  assert.equal(doc.assets.length, 1);
  const asset = doc.assets[0] as AeirProject['assets'][number];
  assert.ok(!path.isAbsolute(asset.path) && asset.path.startsWith('min.assets/'), asset.path);
  assert.ok(existsSync(path.join(dir, 'work', asset.path)));
  writeFileSync(path.join(dir, 'broken.json'), '{"v":');
  const broken = await run(['import', 'lottie', 'broken.json', '--json'], dir, env(dir));
  assert.equal(broken.code, 1);
  assert.equal(json<{ error: { code: string } }>(broken.stdout).error.code, 'LOTTIE_INVALID');
});

test('aeb render on minimal.json: frames, manifest, fidelity.md, contact sheet, GIF and a self-compare that passes', async () => {
  const dir = await lottieWork();
  const r = await run(['render', 'work/min.aeir.json', '-o', 'preview', '--frames', '0,15,30', '--sheet', '--gif', '--keep-lottie', '--json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const payload = json<{ manifest: { backend: string; frames: number[]; size: [number, number]; fps: number }; compare?: unknown }>(r.stdout);
  assert.deepEqual(payload.manifest.frames, [0, 15, 30]);
  assert.deepEqual(payload.manifest.size, [400, 300]);
  assert.match(payload.manifest.backend, /^(canvaskit|skottie-native)$/, 'auto is Skottie: the native build when the optional package is installed');
  assert.equal(payload.compare, undefined);
  for (const f of ['frames/frame-0000.png', 'frames/frame-0015.png', 'frames/frame-0030.png', 'manifest.json', 'fidelity.md', 'contact.png', 'motion.gif', 'min.lottie.json', 'report.json']) {
    assert.ok(existsSync(path.join(dir, 'preview', f)), f);
  }
  assert.ok(pngSize(new Uint8Array(readFileSync(path.join(dir, 'preview', 'frames', 'frame-0000.png')))));
  copyFileSync(path.join(dir, 'preview', 'frames', 'frame-0000.png'), path.join(dir, 'ref.png'));
  const c = await run(['render', 'work/min.aeir.json', '-o', 'cmp', '--compare', 'ref.png', '--ignore', '0,0,10,10', '--json'], dir, env(dir));
  assert.equal(c.code, 0, c.stderr);
  const cp = json<{ compare: CompareResult }>(c.stdout);
  assert.equal(cp.compare.pass, true);
  assert.equal(cp.compare.windowDiff, 0);
  assert.ok(cp.compare.layers.length > 0, 'layer rects come from shared.bounds');
  assert.ok(cp.compare.masked.some((m) => m.code === 'COMPARE_IGNORED'));
  assert.ok(existsSync(path.join(dir, 'cmp', 'compare.json')) && existsSync(path.join(dir, 'cmp', 'diff.png')));
});

test('aeb render: usage errors and the unimplemented --tint-substituted', async () => {
  const dir = await lottieWork();
  for (const args of [
    ['--frames', '0', '--every', '5'],
    ['--backend', 'gpu'],
    ['--frames', 'x'],
    ['--every', '0'],
    ['--diff-engine', 'magick'],
    ['--ignore', '1,2,3'],
  ]) {
    const r = await run(['render', 'work/min.aeir.json', ...args, '--json'], dir, env(dir));
    assert.equal(r.code, 2, args.join(' '));
    assert.equal(json<{ error: { code: string } }>(r.stdout).error.code, 'CLI_USAGE', args.join(' '));
  }
  const t = await run(['render', 'work/min.aeir.json', '-o', 'p', '--tint-substituted'], dir, env(dir));
  assert.equal(t.code, 0, t.stderr);
  assert.ok(readItems(path.join(dir, 'p', 'report.json')).some((i) => i.code === 'FLAG_NOT_SUPPORTED'));
  const notIr = await run(['render', LOTTIE, '--json'], dir, env(dir));
  assert.equal(notIr.code, 2);
  assert.equal(json<{ error: { code: string } }>(notIr.stdout).error.code, 'INPUT_UNREADABLE');
});

test('aeb verify against a Figma PNG and against AE evidence frames', async () => {
  const dir = await lottieWork();
  const r = await run(['render', 'work/min.aeir.json', '-o', 'preview', '--frames', '0,15'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const f = await run(['verify', 'work/min.aeir.json', '--against', 'figma', 'preview/frames/frame-0000.png', '-o', 'v', '--json'], dir, env(dir));
  assert.equal(f.code, 0, f.stderr);
  const res = json<CompareResult>(f.stdout);
  assert.equal(res.pass, true);
  assert.equal(res.engine, 'pixelmatch');
  assert.ok(Array.isArray(res.layers) && Array.isArray(res.worst));
  assert.ok(existsSync(path.join(dir, 'v', 'compare.json')));
  // a different frame fails the gate and names the layers
  const off = await run(['verify', 'work/min.aeir.json', '--against', 'figma', 'preview/frames/frame-0015.png', '-o', 'v2', '--json'], dir, env(dir));
  assert.equal(json<CompareResult>(off.stdout).pass, false);
  assert.ok(readItems(path.join(dir, 'v2', 'report.json')).some((i) => i.code === 'COMPARE_LAYER_DIFF'));
  // AE evidence frames: frame-<n>.png by number
  mkdirSync(path.join(dir, 'EVIDENCE'));
  copyFileSync(path.join(dir, 'preview', 'frames', 'frame-0000.png'), path.join(dir, 'EVIDENCE', 'frame-0.png'));
  copyFileSync(path.join(dir, 'preview', 'frames', 'frame-0015.png'), path.join(dir, 'EVIDENCE', 'frame-15.png'));
  const ae = await run(['verify', 'work/min.aeir.json', '--against', 'ae', 'EVIDENCE', '-o', 'va', '--json'], dir, env(dir));
  assert.equal(ae.code, 0, ae.stderr);
  const frames = json<{ frames: { frame: number; result: CompareResult }[] }>(ae.stdout).frames;
  assert.deepEqual(
    frames.map((x) => [x.frame, x.result.pass]),
    [
      [0, true],
      [15, true],
    ],
  );
  for (const args of [[], ['--against', 'sketch', 'x.png'], ['--against', 'figma'], ['--against', 'ae', 'preview/frames/frame-0000.png']]) {
    const u = await run(['verify', 'work/min.aeir.json', ...args, '--json'], dir, env(dir));
    assert.equal(u.code, 2, args.join(' '));
  }
});

test('aeb preview writes preview.html and a single-file artifact; --serve answers on 127.0.0.1', async () => {
  const dir = await lottieWork();
  const r = await run(['preview', 'work/min.aeir.json', '--artifact', 'out/min.html', '--embed-fonts', '--json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const p = json<{ url: string; file: string; artifact: string }>(r.stdout);
  assert.equal(p.file, path.join(dir, 'preview', 'preview.html'));
  assert.ok(p.url.startsWith('file://'));
  const html = readFileSync(p.artifact, 'utf8');
  assert.equal(html, readFileSync(p.file, 'utf8'));
  assert.ok(html.includes('<script') && html.includes('Minimal'));
  const s = await run(['preview', 'work/min.aeir.json', '--serve', '--json'], dir, { ...env(dir), AEB_SERVE_ONCE: '1' });
  assert.equal(s.code, 0, s.stderr);
  assert.match(json<{ url: string }>(s.stdout).url, /^http:\/\/127\.0\.0\.1:\d+\/preview\.html$/);
  assert.equal((await run(['preview', 'work/min.aeir.json', '--port', '4310'], dir, env(dir))).code, 2, '--port needs --serve');
});

test('aeb import png: one footage layer plus the locked guide reference plate at the PNG size', async () => {
  const dir = await lottieWork();
  assert.equal((await run(['render', 'work/min.aeir.json', '-o', 'preview'], dir, env(dir))).code, 0);
  copyFileSync(path.join(dir, 'preview', 'frames', 'frame-0000.png'), path.join(dir, 'shot.png'));
  const r = await run(['import', 'png', 'shot.png', '--scale', '2', '--json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const doc = json<AeirProject>(r.stdout);
  assert.deepEqual(validate(doc), []);
  const comp = doc.comps[0] as AeirProject['comps'][number];
  assert.deepEqual([comp.width, comp.height, doc.meta.pixelScale], [400, 300, 2]);
  assert.deepEqual(
    comp.layers.map((l) => [l.kind, l.role, l.ae.guide]),
    [
      ['footage', 'content', false],
      ['footage', 'reference', true],
    ],
  );
  assert.equal(doc.meta.source.kind, 'svg');
  assert.ok(existsSync(path.join(dir, 'work', 'shot.aeir.json')));
  writeFileSync(path.join(dir, 'fake.png'), 'not a png');
  const bad = await run(['import', 'png', 'fake.png', '--json'], dir, env(dir));
  assert.equal(bad.code, 2);
  assert.equal(json<{ error: { code: string } }>(bad.stdout).error.code, 'INPUT_UNREADABLE');
  // the imported plate renders back to the same pixels
  const c = await run(['render', 'work/shot.aeir.json', '-o', 'p2', '--compare', 'shot.png', '--json'], dir, env(dir));
  assert.equal(c.code, 0, c.stderr);
  assert.equal(json<{ compare: CompareResult }>(c.stdout).compare.pass, true);
  // Asset.path is relative to the IR's folder, and aeb build ae finds the file from another working directory
  const b = await run(['build', 'ae', 'work/shot.aeir.json', '-o', 'handoff/shot-01'], dir, env(dir));
  assert.equal(b.code, 0, b.stderr);
  assert.ok(readdirSync(path.join(dir, 'handoff', 'shot-01', 'assets')).some((f) => f.endsWith('.png')));
});

test('aeb fonts doctor reports every face at stage fonts beside the IR and reads --run', async () => {
  const dir = await lottieWork();
  const r = await run(['fonts', 'doctor', 'work/min.aeir.json', '--json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const items = json<ReportItem[]>(r.stdout);
  assert.ok(items.length > 0 && items.every((i) => i.stage === 'fonts'), JSON.stringify(items));
  assert.ok(items.every((i) => i.level === 'info' || i.level === 'warn'));
  const report = readItems(path.join(dir, 'work', 'report.json'));
  assert.ok(report.some((i) => i.stage === 'fonts') && report.some((i) => i.stage === 'lottie' || i.stage === 'import' || i.stage === 'fonts'));
  const run1: Partial<RunJson> = { layers: {}, warnings: [], frames: [] };
  writeFileSync(path.join(dir, 'run.json'), JSON.stringify(run1));
  assert.equal((await run(['fonts', 'doctor', 'work/min.aeir.json', '--run', 'run.json'], dir, env(dir))).code, 0);
  assert.equal((await run(['fonts', 'doctor', 'work/min.aeir.json', '--run', 'nope.json'], dir, env(dir))).code, 2);
});

test('aeb import figma: a REST nodes file, --dry-run, a missing cache and an MCP dump directory', async () => {
  const dir = tempDir();
  copyFileSync(REST, path.join(dir, 'fluid.json'));
  const r = await run(['import', 'figma', 'fluid.json', '--source', 'rest', '-o', 'work/fluid.aeir.json', '--scale', '2', '--json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const doc = json<AeirProject>(r.stdout);
  assert.deepEqual(validate(doc), []);
  assert.equal(doc.meta.pixelScale, 2);
  assert.equal(doc.meta.source.kind, 'figma');
  assert.ok(existsSync(path.join(dir, 'work', 'report.json')));

  const dry = await run(['import', 'figma', 'fluid.json', '--dry-run', '--json'], dir, env(dir));
  assert.equal(dry.code, 0, dry.stderr);
  const banner = json<{ counts: { layers: number; texts: number; depth: number; bytes: number }; thresholds: { layers: number }; over: string[] }>(dry.stdout);
  assert.ok(banner.counts.layers > 0 && banner.counts.texts > 0 && banner.counts.bytes > 0);
  assert.equal(banner.thresholds.layers, 500);
  assert.deepEqual(banner.over, []);
  assert.ok(readItems(path.join(dir, 'work', 'report.json')).some((i) => i.code === 'IMPORT_DRY_RUN'));

  const url = await run(['import', 'figma', 'https://www.figma.com/design/AbCdEfGhIjKlMnOp/x?node-id=1-2', '--json'], dir, env(dir));
  assert.equal(url.code, 1);
  assert.equal(json<{ error: { code: string } }>(url.stdout).error.code, 'BUDGET_BLOCKED');
  assert.equal((await run(['import', 'figma', 'fluid.json', '--source', 'svg'], dir, env(dir))).code, 2);
  assert.equal((await run(['import', 'figma', 'fluid.json', '--components', 'some'], dir, env(dir))).code, 2);

  cpSync(MCP_ROOT, path.join(dir, 'dump'), { recursive: true });
  assert.equal((await run(['import', 'figma', 'dump', '--source', 'rest'], dir, env(dir))).code, 2, 'a directory is an MCP dump');
  const m = await run(['import', 'figma', 'dump', '--source', 'mcp', '-o', 'work/root.aeir.json', '--json'], dir, env(dir));
  assert.equal(m.code, 0, m.stderr);
  const mdoc = json<AeirProject>(m.stdout);
  assert.deepEqual(validate(mdoc), []);
  assert.equal((mdoc.meta.source as { access: string }).access, 'mcp');
  writeFileSync(path.join(dir, 'odd.json'), JSON.stringify({ hello: 1 }));
  const odd = await run(['import', 'figma', 'odd.json', '--json'], dir, env(dir));
  assert.equal(odd.code, 1);
  assert.equal(json<{ error: { code: string } }>(odd.stdout).error.code, 'MCP_DUMP_UNKNOWN');
});

test('aeb figma mcp: explicit ops, the --next loop with --record, and its errors', { skip: !extractorPresent() && 'src/figma/extract.plugin.js is not built' }, async () => {
  const dir = tempDir();
  const plan = await run(['figma', 'mcp', 'dump', '--op', 'plan', '--file-key', 'K', '--roots', '1:2', '--json'], dir, env(dir));
  assert.equal(plan.code, 0, plan.stderr);
  const p = json<{ op: string; text: string; chars: number; save: string }>(plan.stdout);
  assert.equal(p.op, 'plan');
  assert.ok(p.text.startsWith('var AEB_ARGS = {"op":"plan","fileKey":"K","roots":["1:2"]'));
  assert.ok(p.text.includes('"includeHidden":true'), 'hidden nodes are dumped by default (9.2)');
  assert.equal(p.chars, p.text.length);
  assert.equal(p.save, path.join(dir, 'dump', 'plan.json'));
  const skip = await run(['figma', 'mcp', 'dump', '--op', 'plan', '--file-key', 'K', '--roots', '1:2', '--skip-hidden', '--json'], dir, env(dir));
  assert.ok(json<{ text: string }>(skip.stdout).text.includes('"includeHidden":false'));

  // --next without a plan: the error names the plan op; with --file-key and --roots it prints the plan op
  const none = await run(['figma', 'mcp', 'loop', '--next', '--json'], dir, env(dir));
  assert.equal(none.code, 1);
  assert.equal(json<{ error: { code: string } }>(none.stdout).error.code, 'MCP_DUMP_INCOMPLETE');
  const first = await run(['figma', 'mcp', 'loop', '--next', '--file-key', 'K', '--roots', '1:2', '--json'], dir, env(dir));
  assert.equal(json<{ op: string }>(first.stdout).op, 'plan');

  // --record saves the reply under its protocol name and prints the next step
  const rec = await run(['figma', 'mcp', 'loop', '--record', MCP_GRID_PLAN, '--json'], dir, env(dir));
  assert.equal(rec.code, 0, rec.stderr);
  const step = json<{ op: string; ids: string[]; save: string; remaining: { nodes: string[]; images: string[] }; recorded: { kind: string } }>(rec.stdout);
  assert.equal(step.recorded.kind, 'plan');
  assert.equal(step.op, 'nodes');
  assert.equal(step.ids.length, 1);
  assert.equal(step.save, path.join(dir, 'loop', 'nodes-1.json'));
  assert.ok(step.remaining.nodes.includes(step.ids[0] as string));
  assert.match(rec.stderr, /save the JSON reply verbatim as loop\/nodes-1\.json/);
  assert.ok(existsSync(path.join(dir, 'loop', 'plan.json')));
  // an explicit nodes op reads planHash from plan.json
  const nodes = await run(['figma', 'mcp', 'loop', '--op', 'nodes', '--ids', '7:5', '--json'], dir, env(dir));
  assert.equal(nodes.code, 0, nodes.stderr);
  assert.match(json<{ text: string }>(nodes.stdout).text, /"op":"nodes","fileKey":"[^"]+","roots":\[[^\]]*\],"ids":\["7:5"\]/);

  // a reply that is not a dump is refused with MCP_DUMP_UNKNOWN; a complete dump says so
  writeFileSync(path.join(dir, 'junk.json'), '{"error":"rate limited"}');
  const junk = await run(['figma', 'mcp', 'loop', '--record', 'junk.json', '--json'], dir, env(dir));
  assert.equal(junk.code, 1);
  assert.equal(json<{ error: { code: string } }>(junk.stdout).error.code, 'MCP_DUMP_UNKNOWN');
  cpSync(MCP_ROOT, path.join(dir, 'root'), { recursive: true });
  const complete = await run(['figma', 'mcp', 'root', '--next', '--json'], dir, env(dir));
  assert.equal(complete.code, 0, complete.stderr);
  assert.equal(json<{ op: string }>(complete.stdout).op, 'complete');

  for (const args of [
    ['--op', 'plan', '--next'],
    ['--op', 'frames', '--file-key', 'K'],
    ['--op', 'plan', '--file-key', 'K'],
    ['--op', 'nodes', '--file-key', 'K', '--ids', '1:2'],
    ['--op', 'plan', '--file-key', 'K', '--roots', '1:2', '--raster-scale', '5'],
    ['--op', 'plan', '--file-key', 'K', '--roots', '1:2', '--include-hidden', '--skip-hidden'],
  ]) {
    const u = await run(['figma', 'mcp', 'fresh', ...args, '--json'], dir, env(dir));
    assert.equal(u.code, 2, args.join(' '));
    assert.equal(json<{ error: { code: string } }>(u.stdout).error.code, 'CLI_USAGE', args.join(' '));
  }
  assert.ok(!existsSync(path.join(dir, 'fresh')), 'a refused invocation writes nothing');
});

test('aeb figma ledger records MCP calls and prints the month; aeb figma fetch needs a token', async () => {
  const dir = tempDir();
  const add = await run(['figma', 'ledger', '--mcp', '+2', '--json'], dir, env(dir));
  assert.equal(add.code, 0, add.stderr);
  const st = json<{ rest: { spent: number; cap: number | null }; mcp: { spent: number; cap: number | null }; month: string }>(add.stdout);
  assert.equal(st.mcp.spent, 2);
  assert.equal(st.mcp.cap, 20);
  assert.equal(st.rest.cap, 6);
  assert.ok(existsSync(path.join(dir, 'home', '.aeb', 'figma-ledger.json')));
  const show = await run(['figma', 'ledger', '--mcp'], dir, env(dir));
  assert.equal(show.code, 0);
  assert.match(show.stdout, /MCP: 2 of 20 spent, 18 left/);
  writeFileSync(path.join(dir, 'whoami.json'), JSON.stringify({ user: { plan: { tier: 'Organization' }, seat: 'Dev' } }));
  const paid = await run(['figma', 'ledger', '--plan-info', 'whoami.json', '--json'], dir, env(dir));
  assert.equal(json<{ rest: { cap: number | null } }>(paid.stdout).rest.cap, null);
  const old = await run(['figma', 'ledger', '--month', '2020-01', '--json'], dir, env(dir));
  assert.equal(json<{ mcp: { spent: number }; month: string }>(old.stdout).mcp.spent, 0);
  for (const args of [['--mcp', '+0'], ['--mcp', 'lots'], ['--month', '2026-13'], ['--mcp', '+1', '--month', '2026-01']]) {
    assert.equal((await run(['figma', 'ledger', ...args], dir, env(dir))).code, 2, args.join(' '));
  }

  const f = await run(['figma', 'fetch', 'AbCdEfGhIjKlMnOp', '--nodes', '1:2', '--json'], dir, env(dir));
  if (UNDICI_SKIP) {
    // decision D3: below Node 22.19 the REST commands refuse before reading the token
    assert.equal(f.code, 2);
    assert.match(f.stderr, /NODE_TOO_OLD/);
    return;
  }
  assert.equal(f.code, 1);
  assert.equal(json<{ error: { code: string } }>(f.stdout).error.code, 'FIGMA_TOKEN');
  const dry = await run(['figma', 'fetch', 'AbCdEfGhIjKlMnOp', '--nodes', '1:2', '--dry-run', '--json'], dir, env(dir));
  assert.equal(dry.code, 0, dry.stderr);
  const res = json<{ nodesPath: string; version: string; spent: { tier1: number } }>(dry.stdout);
  assert.equal(res.spent.tier1, 0);
  assert.ok(res.nodesPath.includes(path.join('.aeb', 'cache', 'figma', 'AbCdEfGhIjKlMnOp')));
  assert.equal((await run(['figma', 'fetch', 'AbCdEfGhIjKlMnOp', '--nodes', '1:2', '--seat', 'admin'], dir, env(dir))).code, 2);
  const nokey = await run(['figma', 'fetch', 'not a key', '--nodes', '1:2', '--dry-run', '--json'], dir, env(dir));
  assert.equal(nokey.code, 1);
  assert.equal(json<{ error: { code: string } }>(nokey.stdout).error.code, 'FIGMA_FILE_KEY_INVALID');
});

test('aeb evidence ingest compares AE frames with the preview frames of the same number', async () => {
  const dir = await lottieWork();
  assert.equal((await run(['render', 'work/min.aeir.json', '-o', 'preview', '--frames', '0'], dir, env(dir))).code, 0);
  const ev = path.join(dir, 'handoff', 'min-01', 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  const runJson: RunJson = {
    app: { version: '26.5x89', buildNumber: 89, esVersion: '4.5.6', os: 'Macintosh OS 26.5.1/64' },
    pref: { state: 'off', section: 'Main Pref Section' },
    buildId: '01JMINBUILD',
    calibration: '26.5-mac',
    chunks: [],
    layers: {},
    warnings: [],
    summary: { layers: 0, built: 0, failed: 0, skipped: 0, textLayers: 0, substitutedFonts: 0, presets: 0, presetFailures: 0, ms: 10 },
    presets: [],
    easeArityAdjusted: [],
    commands: [],
    color: { workingSpaceBefore: 'sRGB', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 },
    channel: 'file',
    projectPath: '/tmp/min.aep',
    frames: [{ n: 0, file: 'EVIDENCE/frame-0.png', written: true }],
  } as RunJson;
  writeFileSync(path.join(ev, 'run.json'), JSON.stringify(runJson));
  copyFileSync(path.join(dir, 'preview', 'frames', 'frame-0000.png'), path.join(ev, 'frame-0.png'));
  const r = await run(['evidence', 'ingest', 'handoff/min-01', '--timeout', '0', '--json'], dir, env(dir));
  const items = json<ReportItem[]>(r.stdout);
  const compared = items.find((i) => i.code === 'EVIDENCE_FRAME_COMPARED');
  assert.ok(compared, JSON.stringify(items.map((i) => i.code)));
  assert.equal((compared.data as { pass: boolean }).pass, true);
  // compare.json is one CompareResult per frame folder; the index has its own name and relative paths
  const idx = json<{ preview: string; compares: { frame: number; against: string; pass: boolean; compare: string }[] }>(readFileSync(path.join(ev, 'compare-index.json'), 'utf8'));
  assert.equal(idx.preview, '../../../preview');
  assert.deepEqual(idx.compares.map((c) => [c.frame, c.against, c.pass, c.compare]), [[0, 'preview', true, 'compare-0/compare.json']]);
  assert.equal(json<CompareResult>(readFileSync(path.join(ev, 'compare-0', 'compare.json'), 'utf8')).pass, true);
  assert.ok(!readFileSync(path.join(ev, 'compare-index.json'), 'utf8').includes(dir), 'no absolute paths in what travels with the handoff');
  assert.doesNotMatch(r.stderr, /not run: frame compare/);
  // a preview without that frame is reported, not failed
  const r2 = await run(['evidence', 'ingest', 'handoff/min-01', '--timeout', '0', '--preview', 'nowhere', '--json'], dir, env(dir));
  assert.ok(json<ReportItem[]>(r2.stdout).some((i) => i.code === 'EVIDENCE_PREVIEW_MISSING'));
  const spaced = await run(['evidence', 'ingest', 'handoff/min-01', '--timeout', '0', '--preview', 'no where', '--json'], dir, env(dir));
  assert.match(json<ReportItem[]>(spaced.stdout).find((i) => i.code === 'EVIDENCE_PREVIEW_MISSING')?.message ?? '', /render it with aeb render <ir> -o ".*no where" --frames 0$/);
  assert.ok(readdirSync(ev).includes('summary.md'));
});

test('aeb import lottie never reads an image path that climbs out of the Lottie folder, and build never copies one', async () => {
  const dir = tempDir('aeb-lottie-poc-');
  mkdirSync(path.join(dir, 'poc', 'inner'), { recursive: true });
  writeFileSync(path.join(dir, 'poc', 'secret.png'), 'secret');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a35a9c2a0000000049454e44ae426082', 'hex');
  writeFileSync(path.join(dir, 'poc', 'inner', 'ok.png'), png);
  const anim = {
    v: '5.7.0', fr: 30, ip: 0, op: 30, w: 100, h: 100, ddd: 0,
    assets: [
      { id: 'img_0', w: 1, h: 1, u: '../', p: 'secret.png', e: 0 },
      { id: 'img_1', w: 1, h: 1, u: '', p: 'ok.png', e: 0 },
    ],
    layers: [
      { ddd: 0, ind: 1, ty: 2, nm: 'Evil', refId: 'img_0', ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, ip: 0, op: 30, st: 0, bm: 0 },
      { ddd: 0, ind: 2, ty: 2, nm: 'Ok', refId: 'img_1', ks: { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } }, ip: 0, op: 30, st: 0, bm: 0 },
    ],
  };
  writeFileSync(path.join(dir, 'poc', 'inner', 'anim.json'), JSON.stringify(anim));
  const imp = await run(['import', 'lottie', 'poc/inner/anim.json', '-o', 'work/poc.aeir.json', '--json'], dir);
  const report = readFileSync(path.join(dir, 'work', 'report.json'), 'utf8');
  assert.match(report, /LOTTIE_ASSET_UNREAD/, imp.stdout + imp.stderr);
  const doc = JSON.parse(readFileSync(path.join(dir, 'work', 'poc.aeir.json'), 'utf8')) as AeirProject;
  // the image inside the folder was copied beside the IR; nothing points at secret.png's bytes
  assert.ok(doc.assets.some((a) => a.path.startsWith('poc.assets/')), JSON.stringify(doc.assets));
  await run(['build', 'ae', 'work/poc.aeir.json', '-o', 'handoff/poc-01'], dir);
  const copied = existsSync(path.join(dir, 'handoff', 'poc-01', 'assets')) ? readdirSync(path.join(dir, 'handoff', 'poc-01', 'assets')) : [];
  for (const f of copied) assert.notEqual(readFileSync(path.join(dir, 'handoff', 'poc-01', 'assets', f), 'utf8'), 'secret', `${f} carries the secret`);
});

test('aeb figma mcp --next and aeb figma ledger --dump refuse with MCP_CALL_BUDGET when the month is nearly spent', { skip: !extractorPresent() && 'src/figma/extract.plugin.js is not built' }, async () => {
  const dir = tempDir();
  // a copy of a captured dump without its last reply, so one call remains
  const src = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'feature-grid');
  cpSync(src, path.join(dir, 'fg'), { recursive: true });
  const nodes = readdirSync(path.join(dir, 'fg')).filter((f) => /^nodes-\d+\.json$/.test(f)).sort((a, b) => Number(/\d+/.exec(b)?.[0]) - Number(/\d+/.exec(a)?.[0]));
  const { rmSync } = await import('node:fs');
  for (const f of nodes.slice(0, 2)) rmSync(path.join(dir, 'fg', f));
  const e = { ...env(dir), AEB_HOME: dir };
  // 20 calls is the low-seat month (MCP_LOW_CAP); spend all of them
  const spend = await run(['figma', 'ledger', '--mcp', '+20', '--json'], dir, e);
  assert.equal(spend.code, 0, spend.stdout + spend.stderr);
  const next = await run(['figma', 'mcp', 'fg', '--next', '--json'], dir, e);
  assert.equal(next.code, 1, next.stdout);
  assert.equal(json<{ error: { code: string } }>(next.stdout).error.code, 'MCP_CALL_BUDGET');
  const ledger = await run(['figma', 'ledger', '--dump', 'fg', '--json'], dir, e);
  assert.equal(ledger.code, 1, ledger.stdout);
  assert.equal(json<{ error: { code: string } }>(ledger.stdout).error.code, 'MCP_CALL_BUDGET');
});
