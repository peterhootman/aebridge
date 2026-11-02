// A Figma frame with an entrance shows the design at its end, so workflow 1's default frame 0 fails a right build on the Motion fixture,
// and COMPARE_FAILED named no way out. When the document holds keys that are not at rest on the compared frame it says the frame may not be
// the design and names --compare-frame last, through aeb render --compare and through aeb evidence ingest --figma. It says "may" because an
// exit holds the same keys with frame 0 as its design, and a layer that is switched off and that nothing reads draws nothing (L-60).
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { AeirProject, ReportItem, RunJson } from '../ir/index.ts';
import { notTheDesign } from './render.ts';
import { ROOT, loadFixture, run, tempDir } from './test-util.ts';

const MOTION = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'motion');
const SCREEN = path.join(ROOT, 'test', 'fixtures', 'figma', 'screens', 'motion@1x.png');
const env = (dir: string): Record<string, string> => ({ HOME: path.join(dir, 'home'), AEB_HOME: path.join(dir, 'home', '.aeb') });
const json = <T>(s: string): T => JSON.parse(s) as T;
const HINT = /not at rest on frame 0 \(".*"Motion Card" transform\/position.*this frame may not be the design.*--compare-frame last/;

async function imported(): Promise<string> {
  const dir = tempDir();
  const r = await run(['import', 'figma', MOTION, '--source', 'mcp', '-o', 'work/motion.aeir.json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  return dir;
}

test('aeb render --compare on frame 0 of an entrance says so, in the report and on the terminal', async () => {
  const dir = await imported();
  const r = await run(['render', 'work/motion.aeir.json', '-o', 'p', '--frames', '0', '--compare', SCREEN], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const failed = json<ReportItem[]>(readFileSync(path.join(dir, 'p', 'report.json'), 'utf8')).find((i) => i.code === 'COMPARE_FAILED');
  assert.match(failed?.message ?? '', HINT);
  assert.match(failed?.message ?? '', /diff\.png shows where the images differ/);
  assert.match(r.stdout, /compare frame 0: FAIL/);
  assert.match(r.stdout, /^The document holds keys .*--compare-frame last$/m);
});

test('aeb verify --against figma says it on the terminal too: the diff.png path and the same sentence, under the FAIL line', async () => {
  const dir = await imported();
  const r = await run(['verify', 'work/motion.aeir.json', '--against', 'figma', SCREEN, '-o', 'v'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const lines = r.stdout.trim().split('\n');
  assert.match(lines[0] as string, /^frame 0: FAIL/);
  assert.equal(lines[1], 'read v/diff.png: it shows where the images differ');
  assert.match(lines[2] as string, /^The document holds keys .*--compare-frame last$/);
  assert.ok(existsSync(path.join(dir, 'v', 'diff.png')));
  const rendered = await run(['render', 'work/motion.aeir.json', '-o', 'p', '--frames', '0', '--compare', SCREEN], dir, env(dir));
  assert.ok(rendered.stdout.split('\n').includes(lines[2] as string), 'the sentence aeb render prints');
});

test('aeb verify --candidate says the same under its FAIL line, and a pass prints neither', async () => {
  const dir = await imported();
  assert.equal((await run(['render', 'work/motion.aeir.json', '-o', 'p', '--frames', '0'], dir, env(dir))).code, 0);
  const failing = await run(['verify', 'work/motion.aeir.json', '--against', 'figma', SCREEN, '--candidate', 'p/frames/frame-0000.png', '-o', 'v'], dir, env(dir));
  assert.equal(failing.code, 1, failing.stderr);
  assert.match(failing.stdout, /^AE frame 0 against Figma: FAIL.*\nread v\/diff\.png: it shows where the images differ\nThe document holds keys /);
  const same = await run(['verify', 'work/motion.aeir.json', '--against', 'figma', 'p/frames/frame-0000.png', '-o', 'w'], dir, env(dir));
  assert.equal(same.code, 0, same.stderr);
  assert.doesNotMatch(same.stdout, /diff\.png|compare-frame last/, 'control');
});

test('aeb verify --against ae prints the diff.png path under a FAIL line and no such sentence, since that compare is not with the design', async () => {
  const dir = await imported();
  mkdirSync(path.join(dir, 'ev'));
  copyFileSync(SCREEN, path.join(dir, 'ev', 'frame-0.png'));
  const r = await run(['verify', 'work/motion.aeir.json', '--against', 'ae', 'ev', '-o', 'v'], dir, env(dir));
  assert.equal(r.code, 1, r.stdout + r.stderr);
  assert.match(r.stdout, /^frame 0: FAIL.*\nread v\/diff\.png: it shows where the images differ$/m);
  assert.doesNotMatch(r.stdout, /--compare-frame last/);
});

test('control: on the last frame there is no hint, whatever the compare says', async () => {
  const dir = await imported();
  const r = await run(['render', 'work/motion.aeir.json', '-o', 'p', '--compare-frame', 'last', '--compare', SCREEN], dir, env(dir));
  const failed = json<ReportItem[]>(readFileSync(path.join(dir, 'p', 'report.json'), 'utf8')).find((i) => i.code === 'COMPARE_FAILED');
  assert.doesNotMatch(failed?.message ?? '', /--compare-frame last/);
  assert.doesNotMatch(r.stdout, /--compare-frame last/);
});

test('aeb evidence ingest --figma says the same on the AE frame', async () => {
  const dir = await imported();
  assert.equal((await run(['render', 'work/motion.aeir.json', '-o', 'preview/motion', '--frames', '0'], dir, env(dir))).code, 0);
  const b = await run(['build', 'ae', 'work/motion.aeir.json', '-o', 'handoff/motion-01'], dir, env(dir));
  assert.equal(b.code, 0, b.stderr);
  const manifest = json<{ buildId: string }>(readFileSync(path.join(dir, 'handoff', 'motion-01', 'manifest.json'), 'utf8'));
  const ev = path.join(dir, 'handoff', 'motion-01', 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  const runJson = {
    app: { version: '26.5x89', buildNumber: 89, esVersion: '4.5.6', os: 'Macintosh OS 26.5.1/64' }, pref: { state: 'off', section: 'Main Pref Section' },
    buildId: manifest.buildId, calibration: '26.5-mac', chunks: [], layers: {}, warnings: [],
    summary: { layers: 0, built: 0, failed: 0, skipped: 0, textLayers: 0, substitutedFonts: 0, presets: 0, presetFailures: 0, ms: 10 },
    presets: [], easeArityAdjusted: [], commands: [], color: { workingSpaceBefore: 'sRGB', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 },
    channel: 'file', projectPath: '/tmp/motion.aep', frames: [{ n: 0, file: 'EVIDENCE/frame-0.png', written: true }],
  } as unknown as RunJson;
  writeFileSync(path.join(ev, 'run.json'), JSON.stringify(runJson));
  copyFileSync(path.join(dir, 'preview', 'motion', 'frames', 'frame-0000.png'), path.join(ev, 'frame-0.png'));
  const r = await run(['evidence', 'ingest', 'handoff/motion-01', '--timeout', '0', '--preview', 'none', '--figma', SCREEN], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stdout, /error COMPARE_FAILED: frame 0 against Figma: .*not at rest on frame 0.*--compare-frame last/);
});

test('control: the hint reads the frame, so a document with no keys, or keys at rest there, has none', () => {
  const still = loadFixture();
  for (const layer of still.comps[0]?.layers ?? []) {
    const keyed = JSON.stringify(layer).includes('"keys"');
    if (keyed) still.comps[0]?.layers.splice(still.comps[0].layers.indexOf(layer), 1);
  }
  assert.equal(notTheDesign(stillOf(still), 0), '');
  const doc = stillOf(loadFixture());
  const layer = doc.comps[0]?.layers[0] as AeirProject['comps'][number]['layers'][number];
  layer.opacity = { keys: [{ t: 0, v: 0 }, { t: 10, v: 100 }] } as typeof layer.opacity;
  assert.match(notTheDesign(doc, 0), /not at rest on frame 0/);
  assert.equal(notTheDesign(doc, 10), '', 'at rest from frame 10');
  layer.opacity = { keys: [{ t: 0, v: 100 }, { t: 10, v: 100 }] } as typeof layer.opacity;
  assert.equal(notTheDesign(doc, 0), '', 'keys that go nowhere');
});

test('the hint says the frame may not be the design: on an exit frame 0 is the design, and keys cannot tell the two apart', () => {
  const doc = stillOf(loadFixture());
  const layer = doc.comps[0]?.layers[0] as AeirProject['comps'][number]['layers'][number];
  layer.opacity = { keys: [{ t: 0, v: 100 }, { t: 10, v: 0 }] } as typeof layer.opacity;
  assert.match(notTheDesign(doc, 0), /so this frame may not be the design\. A Figma frame with an entrance shows the design at its end/);
  assert.doesNotMatch(notTheDesign(doc, 0), /this frame is not the design/);
});

test('a layer that is switched off and that nothing reads draws nothing, so its keys say nothing about the frame', () => {
  const doc = stillOf(loadFixture());
  const [hidden, other] = doc.comps[0]?.layers as [AeirProject['comps'][number]['layers'][number], AeirProject['comps'][number]['layers'][number]];
  hidden.opacity = { keys: [{ t: 0, v: 0 }, { t: 10, v: 100 }] } as typeof hidden.opacity;
  assert.match(notTheDesign(doc, 0), /not at rest on frame 0/, 'control: on, it counts');
  hidden.ae.enabled = false;
  assert.equal(notTheDesign(doc, 0), '');
  other.parent = hidden.id;
  assert.match(notTheDesign(doc, 0), /not at rest on frame 0/, 'control: a parent that is switched off still moves its children');
  delete other.parent;
  other.matte = { source: hidden.id, type: 'ALPHA' };
  assert.match(notTheDesign(doc, 0), /not at rest on frame 0/, 'control: a matte is switched off and still cuts what it mattes');
});

/** The document with every keyed track flattened to its first value, so a test says for itself what moves. */
function stillOf(doc: AeirProject): AeirProject {
  const text = JSON.stringify(doc, (_, v: unknown) => (v !== null && typeof v === 'object' && 'keys' in v && Array.isArray((v as { keys: unknown[] }).keys) ? { k: ((v as { keys: { v: unknown }[] }).keys[0] as { v: unknown }).v } : v));
  return JSON.parse(text) as AeirProject;
}
