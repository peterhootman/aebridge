// Fix round 2, the compare commands end to end through main(): a full-frame reference plate is never masked (a wrong
// reference fails), a failed compare exits 1 from render --compare and verify, verify --candidate compares an AE frame
// with the Figma export, evidence ingest --figma does the same per bundle (a built bundle, so the snapshot gives the
// layer rects), --reference-bg is parsed, and the preview payload URL is a real file URL.
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { CompareResult, ReportItem, RunJson } from '../ir/index.ts';
import { encodePng, blank, decodePng } from '../render/pixels.ts';
import { ROOT, run, tempDir } from './test-util.ts';

const SVG = path.join(ROOT, 'test', 'fixtures', 'svg', 'figma', 'lineargrad.svg');
const LOTTIE = path.join(ROOT, 'test', 'fixtures', 'lottie', 'minimal.json');
const env = (dir: string): Record<string, string> => ({ HOME: path.join(dir, 'home'), AEB_HOME: path.join(dir, 'home', '.aeb') });
const json = <T>(s: string): T => JSON.parse(s) as T;

function solid(file: string, w: number, h: number, rgba: [number, number, number, number]): void {
  writeFileSync(file, encodePng(blank(w, h, rgba)));
}

/** A preview frame written the way AE's saveFrameToPng writes one: colour composited over the comp background, alpha kept. */
function asAeFrame(src: string, dst: string, irFile: string): void {
  const bg = (json<{ comps: { bgColor: number[] }[] }>(readFileSync(irFile, 'utf8')).comps[0]?.bgColor ?? [0, 0, 0]).map((v) => Math.round(v * 255));
  const img = decodePng(new Uint8Array(readFileSync(src)));
  for (let i = 0; i < img.data.length; i += 4) {
    const a = (img.data[i + 3] as number) / 255;
    for (let k = 0; k < 3; k++) img.data[i + k] = Math.round((img.data[i + k] as number) * a + (bg[k] as number) * (1 - a));
  }
  writeFileSync(dst, encodePng(img));
}

test('a full-frame reference plate is not masked: a compare against a wrong PNG fails and exits 1', async () => {
  const dir = tempDir();
  const svg = readFileSync(SVG, 'utf8');
  const w = Number(/width="(\d+)"/.exec(svg)?.[1]);
  const h = Number(/height="(\d+)"/.exec(svg)?.[1]);
  solid(path.join(dir, 'magenta.png'), w, h, [255, 0, 255, 255]);
  const imp = await run(['import', 'svg', SVG, '--reference', 'magenta.png', '-o', 'work/x.aeir.json'], dir, env(dir));
  assert.equal(imp.code, 0, imp.stderr);
  const doc = json<{ comps: { layers: { role?: string }[] }[] }>(readFileSync(path.join(dir, 'work', 'x.aeir.json'), 'utf8'));
  assert.ok(doc.comps[0]?.layers.some((l) => l.role === 'reference'), 'the import made a plate');
  const r = await run(['render', 'work/x.aeir.json', '-o', 'p', '--compare', 'magenta.png'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const res = json<CompareResult>(readFileSync(path.join(dir, 'p', 'compare.json'), 'utf8'));
  assert.equal(res.pass, false);
  assert.ok(!res.masked.some((m) => m.code === 'REFERENCE_PLATE'), JSON.stringify(res.masked));
  assert.ok(res.layers.every((l) => l.maskedRatio === 0));
  assert.ok(json<ReportItem[]>(readFileSync(path.join(dir, 'p', 'report.json'), 'utf8')).some((i) => i.code === 'COMPARE_FAILED' && i.level === 'error'));
  // report.md leads with the worst layers, and the manifest carries the backend's support cells (section 8)
  const md = readFileSync(path.join(dir, 'p', 'report.md'), 'utf8');
  assert.ok(md.indexOf('## Worst layers') >= 0 && md.indexOf('## Worst layers') < md.indexOf('| Stage |'), md.slice(0, 400));
  const manifest = json<{ support?: { table: string; cells: Record<string, string> } }>(readFileSync(path.join(dir, 'p', 'manifest.json'), 'utf8'));
  assert.match(manifest.support?.table ?? '', /docs\/fidelity\.json/);
  // the same render against its own frame passes and exits 0
  const ok = await run(['render', 'work/x.aeir.json', '-o', 'q', '--compare', 'p/frames/frame-0000.png', '--reference-bg', '#000000'], dir, env(dir));
  assert.equal(ok.code, 0, ok.stderr);
  const bad = await run(['render', 'work/x.aeir.json', '-o', 'q', '--compare', 'p/frames/frame-0000.png', '--reference-bg', 'black'], dir, env(dir));
  assert.equal(bad.code, 2);
});

test('verify exits 1 on a failed compare, and --candidate compares an AE frame with the Figma export', async () => {
  const dir = tempDir();
  assert.equal((await run(['import', 'lottie', LOTTIE, '-o', 'work/min.aeir.json'], dir, env(dir))).code, 0);
  assert.equal((await run(['render', 'work/min.aeir.json', '-o', 'preview', '--frames', '0'], dir, env(dir))).code, 0);
  const frame = path.join(dir, 'preview', 'frames', 'frame-0000.png');
  const size = json<{ comps: { width: number; height: number }[] }>(readFileSync(path.join(dir, 'work', 'min.aeir.json'), 'utf8')).comps[0]!;
  solid(path.join(dir, 'magenta.png'), size.width, size.height, [255, 0, 255, 255]);
  const fail = await run(['verify', 'work/min.aeir.json', '--against', 'figma', 'magenta.png', '-o', 'v1'], dir, env(dir));
  assert.equal(fail.code, 1, fail.stderr);
  assert.match(fail.stderr, /aeb verify: failed/);
  // an AE frame (here the preview frame stands in for it) against the export: no re-render, no preview masks
  mkdirSync(path.join(dir, 'EVIDENCE'), { recursive: true });
  asAeFrame(frame, path.join(dir, 'EVIDENCE', 'frame-0.png'), path.join(dir, 'work', 'min.aeir.json'));
  const pass = await run(['verify', 'work/min.aeir.json', '--against', 'figma', frame, '--candidate', 'EVIDENCE/frame-0.png', '-o', 'v2', '--json'], dir, env(dir));
  assert.equal(pass.code, 0, pass.stderr);
  assert.equal(json<CompareResult>(pass.stdout).pass, true);
  assert.match((await run(['verify', 'work/min.aeir.json', '--against', 'figma', frame, '--candidate', 'EVIDENCE/frame-0.png', '-o', 'v2'], dir, env(dir))).stdout, /AE frame 0 against Figma: pass/);
  const wrong = await run(['verify', 'work/min.aeir.json', '--against', 'figma', 'magenta.png', '--candidate', 'EVIDENCE/frame-0.png', '-o', 'v3'], dir, env(dir));
  assert.equal(wrong.code, 1);
  // --candidate belongs to --against figma
  assert.equal((await run(['verify', 'work/min.aeir.json', '--against', 'ae', 'EVIDENCE', '--candidate', 'EVIDENCE/frame-0.png'], dir, env(dir))).code, 2);
});

test('evidence ingest --figma compares the AE frame with the export using the build snapshot, and writes one CompareResult per compare', async () => {
  const dir = tempDir();
  assert.equal((await run(['import', 'lottie', LOTTIE, '-o', 'work/min.aeir.json'], dir, env(dir))).code, 0);
  assert.equal((await run(['render', 'work/min.aeir.json', '-o', 'preview/min', '--frames', '0'], dir, env(dir))).code, 0);
  const b = await run(['build', 'ae', 'work/min.aeir.json', '-o', 'handoff/min-01'], dir, env(dir));
  assert.equal(b.code, 0, b.stderr);
  const manifest = json<{ buildId: string }>(readFileSync(path.join(dir, 'handoff', 'min-01', 'manifest.json'), 'utf8'));
  const ev = path.join(dir, 'handoff', 'min-01', 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  const runJson = {
    app: { version: '26.5x89', buildNumber: 89, esVersion: '4.5.6', os: 'Macintosh OS 26.5.1/64' },
    pref: { state: 'off', section: 'Main Pref Section' },
    buildId: manifest.buildId,
    calibration: '26.5-mac',
    chunks: [],
    layers: {},
    warnings: [{ type: 'layer', code: 'BUILD_FAILED_AT', detail: 'Set Matte: no source', layerName: 'x' }, { type: 'layer', code: 'LAYER_STYLE_SKIPPED', detail: 'no command id', layerName: 'y' }],
    summary: { layers: 0, built: 0, failed: 0, skipped: 0, textLayers: 0, substitutedFonts: 0, presets: 0, presetFailures: 0, ms: 10 },
    presets: [],
    easeArityAdjusted: [],
    commands: [],
    color: { workingSpaceBefore: 'sRGB', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 },
    channel: 'file',
    projectPath: '/tmp/min.aep',
    frames: [{ n: 0, file: 'EVIDENCE/frame-0.png', written: true }],
  } as unknown as RunJson;
  writeFileSync(path.join(ev, 'run.json'), JSON.stringify(runJson));
  asAeFrame(path.join(dir, 'preview', 'min', 'frames', 'frame-0000.png'), path.join(ev, 'frame-0.png'), path.join(dir, 'work', 'min.aeir.json'));
  // the default preview folder is preview/<bundle name without -NN>
  const r = await run(['evidence', 'ingest', 'handoff/min-01', '--timeout', '0', '--figma', 'preview/min/frames/frame-0000.png', '--json'], dir, env(dir));
  const items = json<ReportItem[]>(r.stdout);
  const compared = items.filter((i) => i.code === 'EVIDENCE_FRAME_COMPARED').map((i) => (i.data as { against: string; pass: boolean }));
  assert.deepEqual(compared.map((c) => [c.against, c.pass]), [['preview', true], ['figma', true]], JSON.stringify(items.map((i) => i.code)));
  assert.ok(existsSync(path.join(ev, 'verify-figma', 'compare.json')));
  assert.equal(json<CompareResult>(readFileSync(path.join(ev, 'verify-figma', 'compare.json'), 'utf8')).pass, true);
  const idx = json<{ compares: { against: string; compare: string }[] }>(readFileSync(path.join(ev, 'compare-index.json'), 'utf8'));
  assert.deepEqual(idx.compares.map((c) => [c.against, c.compare]), [['preview', 'compare-0/compare.json'], ['figma', 'verify-figma/compare.json']]);
  // run.json warnings keep their documented levels: a failed matte is an error, a skipped layer style needs a human
  assert.equal(items.find((i) => i.code === 'BUILD_FAILED_AT')?.level, 'error');
  assert.equal(items.find((i) => i.code === 'LAYER_STYLE_SKIPPED')?.level, 'needs-human');
  assert.equal(r.code, 1, 'the error makes the ingest exit 1');
  assert.match(readFileSync(path.join(ev, 'summary.md'), 'utf8'), /Verdict: \d+ error\(s\), 1 needs-human/);
  // --preview none: only the AE frame against the Figma export (the Phase 1 gate reads that compare alone)
  const only = await run(['evidence', 'ingest', 'handoff/min-01', '--timeout', '0', '--preview', 'none', '--figma', 'preview/min/frames/frame-0000.png', '--json'], dir, env(dir));
  const onlyItems = json<ReportItem[]>(only.stdout);
  assert.deepEqual(onlyItems.filter((i) => i.code === 'EVIDENCE_FRAME_COMPARED').map((i) => (i.data as { against: string }).against), ['figma']);
  assert.ok(!onlyItems.some((i) => i.code === 'EVIDENCE_PREVIEW_MISSING'));
  // a compare the caller asked for and did not get is a failed gate, whatever else the bundle holds: no such frame, or a
  // bundle moved away from its .aeb/ folder (a fresh clone is the same case)
  const noFrame = await run(['evidence', 'ingest', 'handoff/min-01', '--timeout', '0', '--preview', 'none', '--figma', 'preview/min/frames/frame-0000.png', '--compare-frame', '7', '--json'], dir, env(dir));
  assert.equal(noFrame.code, 1);
  assert.equal(json<ReportItem[]>(noFrame.stdout).find((i) => i.code === 'EVIDENCE_COMPARE_SKIPPED')?.level, 'error');
  const away = tempDir();
  cpSync(path.join(dir, 'handoff', 'min-01'), path.join(away, 'min-01'), { recursive: true });
  rmSync(path.join(away, 'min-01', 'snapshot.json')); // a bundle carries its own now (P3-3), so this is an older one
  const moved = await run(['evidence', 'ingest', 'min-01', '--timeout', '0', '--preview', 'none', '--figma', path.join(dir, 'preview', 'min', 'frames', 'frame-0000.png'), '--json'], away, env(away));
  assert.equal(moved.code, 1);
  assert.equal(json<ReportItem[]>(moved.stdout).find((i) => i.code === 'EVIDENCE_COMPARE_SKIPPED')?.level, 'error');
});

test('aeb preview hands out a file URL that survives spaces in the path', async () => {
  const dir = tempDir('aeb cli space ');
  assert.equal((await run(['import', 'lottie', LOTTIE, '-o', 'work/min.aeir.json'], dir, env(dir))).code, 0);
  const r = await run(['preview', 'work/min.aeir.json', '--json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const url = json<{ url: string }>(r.stdout).url;
  assert.match(url, /^file:\/\//);
  assert.ok(url.includes('%20'), url);
  assert.equal(new URL(url).protocol, 'file:');
});

test('a REST import with image fills read from the fetch cache builds: the images are copied into <name>.assets', async () => {
  const dir = tempDir();
  const cache = path.join(dir, '.aeb', 'cache', 'figma', 'KEY', '1');
  mkdirSync(path.join(cache, 'img'), { recursive: true });
  copyFileSync(path.join(ROOT, 'test', 'fixtures', 'figma', 'rest', 'waha3_nodes.json'), path.join(cache, 'nodes.json'));
  const refs = [...new Set([...readFileSync(path.join(cache, 'nodes.json'), 'utf8').matchAll(/"imageRef": *"([a-f0-9]+)"/g)].map((m) => m[1] as string))];
  assert.ok(refs.length >= 1);
  refs.forEach((ref, i) => solid(path.join(cache, 'img', `${ref}.png`), 8 + i, 8, [i * 40, 100, 200, 255]));
  const imp = await run(['import', 'figma', '.aeb/cache/figma/KEY/1/nodes.json', '--source', 'rest', '-o', 'work/pic.aeir.json'], dir, env(dir));
  assert.equal(imp.code, 0, imp.stderr);
  const doc = json<{ assets: { kind: string; path: string }[] }>(readFileSync(path.join(dir, 'work', 'pic.aeir.json'), 'utf8'));
  const images = doc.assets.filter((a) => a.kind === 'image');
  assert.ok(images.length >= 1);
  for (const a of images) assert.ok(!a.path.startsWith('..') && !path.isAbsolute(a.path), `asset path ${a.path} stays inside the IR folder`);
  const b = await run(['build', 'ae', 'work/pic.aeir.json', '-o', 'handoff/pic-01'], dir, env(dir));
  assert.equal(b.code, 0, `${b.stdout}${b.stderr}`);
  const report = json<ReportItem[]>(readFileSync(path.join(dir, 'handoff', 'pic-01', existsSync(path.join(dir, 'handoff', 'pic-01', 'aeb-report.json')) ? 'aeb-report.json' : 'report.json'), 'utf8'));
  assert.ok(!report.some((i) => i.code === 'ASSET_PATH_UNSAFE' || i.code === 'ASSET_MISSING'), JSON.stringify(report.filter((i) => i.level === 'error')));
  assert.ok(existsSync(path.join(dir, 'handoff', 'pic-01', 'assets')));
});

test('a missing face with no vendored fallback is FONT_FALLBACK_MISSING, never a throw (AEB_FONTS_VENDOR_DIR=none)', async () => {
  const { spawnSync } = await import('node:child_process');
  const dir = tempDir();
  mkdirSync(path.join(dir, 'home'), { recursive: true });
  const r = spawnSync(process.execPath, [path.join(ROOT, 'bin', 'aeb.js'), 'import', 'figma', path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'ui-card'), '--source', 'mcp', '-o', 'u.aeir.json'], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, HOME: path.join(dir, 'home'), AEB_HOME: path.join(dir, 'home', '.aeb'), AEB_FONTS_VENDOR_DIR: 'none', AEB_DEV: '1' },
  });
  assert.equal(r.status, 0, r.stderr);
  const report = json<ReportItem[]>(readFileSync(path.join(dir, 'report.json'), 'utf8'));
  assert.ok(report.some((i) => i.code === 'FONT_FALLBACK_MISSING'), JSON.stringify(report.map((i) => i.code)));
  assert.ok(report.some((i) => i.code === 'FONT_SUBSTITUTED'));
});

test('build refuses an asset path that climbs out of the asset root: ASSET_PATH_UNSAFE, nothing read', async () => {
  const dir = tempDir();
  assert.equal((await run(['import', 'lottie', LOTTIE, '-o', 'work/min.aeir.json'], dir, env(dir))).code, 0);
  writeFileSync(path.join(dir, 'secret.png'), encodePng(blank(2, 2, [1, 2, 3, 255])));
  const file = path.join(dir, 'work', 'min.aeir.json');
  const doc = json<{ assets: { kind: string; path: string }[] }>(readFileSync(file, 'utf8'));
  const img = doc.assets.find((a) => a.kind === 'image');
  assert.ok(img, 'the Lottie fixture has an image asset');
  img.path = '../secret.png';
  writeFileSync(file, JSON.stringify(doc));
  const b = await run(['build', 'ae', 'work/min.aeir.json', '-o', 'handoff/min-01', '--json'], dir, env(dir));
  assert.equal(b.code, 1);
  assert.match(b.stdout + b.stderr, /ASSET_PATH_UNSAFE/);
  assert.ok(!existsSync(path.join(dir, 'handoff', 'min-01', 'assets', 'secret.png')));
});

test('a see-through leaf above a background blur is masked with the blur region; an opaque one stays scored', async () => {
  const { seeThrough } = await import('./render.ts');
  const k = (v: unknown) => ({ k: v });
  const shape = (fillOpacity: number, layerOpacity = 100) => ({
    kind: 'shape', opacity: k(layerOpacity),
    contents: [{ kind: 'group', items: [{ kind: 'rect' }, { kind: 'fill', opacity: k(fillOpacity) }] }],
  }) as unknown as Parameters<typeof seeThrough>[0];
  // the Calibration frame's glass panel (55:25, white at 20%) and the UI Card chip's bg (22%): the blurred backdrop shows
  // through them, which the preview cannot draw (closeout, handoff/calibration-03)
  assert.equal(seeThrough(shape(20)), true);
  assert.equal(seeThrough(shape(100)), false);
  assert.equal(seeThrough(shape(100, 50)), true);
  assert.equal(seeThrough({ kind: 'shape', opacity: k(100), contents: [{ kind: 'fill', opacity: { keys: [] } }] } as unknown as Parameters<typeof seeThrough>[0]), false);
  assert.equal(seeThrough({ kind: 'text', opacity: k(100) } as unknown as Parameters<typeof seeThrough>[0]), false);
});
