// What a report holds after a sequence of commands, read from both files. A finished run left an earlier refusal's row in five ordinary
// sequences: the dump was incomplete, I completed it, I re-ran, and the error stayed under a document that had imported cleanly. A report
// held another scene's rows when -o was reused. A refused script named a file that was not there, so its rows lasted one command. L-75 to L-79.
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ReportItem } from '../ir/index.ts';
import { blank, encodePng } from '../render/pixels.ts';
import { heldRows, writeReport } from './report.ts';
import { ROOT, run, tempDir } from './test-util.ts';

const UI_CARD = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'ui-card');
const MOTION_DUMP = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'motion');
const SCENE = path.join(ROOT, 'test', 'fixtures', 'ir', 'motion-example.aeir.json');
const REST = path.join(ROOT, 'test', 'fixtures', 'figma', 'rest', 'flutter_example_response.json');
const env = (dir: string): Record<string, string> => ({ HOME: path.join(dir, 'home'), AEB_HOME: path.join(dir, 'home', '.aeb') });
const script = (comp: string, body: string): string => `import { motion } from 'aeb/motion';\nexport default motion('${comp}', ({ sel }) => {\n  ${body}\n});\n`;
const UI_JS = script('UI Card', "sel('Banner Linear Gradient').opacity.keys([[0, 0], [10, 100]]);");
const HOME_JS = script('Home', "sel('Hero').opacity.keys([[0, 0], [10, 100]]);");
const BAD_JS = script('UI Card', "sel('No Such Layer').opacity.keys([[0, 0]]);");

const rows = (dir: string, folder = 'work'): ReportItem[] => JSON.parse(readFileSync(path.join(dir, folder, 'report.json'), 'utf8')) as ReportItem[];
const stagesOf = (list: readonly ReportItem[]): Record<string, number> => list.reduce<Record<string, number>>((o, i) => ({ ...o, [i.stage]: (o[i.stage] ?? 0) + 1 }), {});
const line3 = (dir: string, folder = 'work'): string => readFileSync(path.join(dir, folder, 'report.md'), 'utf8').split('\n')[2] ?? '';
const ownReport = (dir: string, file: string): ReportItem[] => (JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as { report: ReportItem[] }).report;

/** The rows per stage, read from report.json and from report.md's table: the two files are one answer. */
function stages(dir: string, folder = 'work'): Record<string, number> {
  const fromJson = stagesOf(rows(dir, folder));
  const table: Record<string, number> = {};
  for (const m of readFileSync(path.join(dir, folder, 'report.md'), 'utf8').matchAll(/^\| ([a-z]+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|$/gm)) table[m[1] as string] = m.slice(2).reduce((n, v) => n + Number(v), 0);
  assert.deepEqual(table, fromJson, 'report.md and report.json');
  return fromJson;
}

async function aeb(dir: string, args: string[], code = 0): Promise<{ stdout: string; stderr: string }> {
  const r = await run(args, dir, env(dir));
  assert.equal(r.code, code, `aeb ${args.join(' ')}: ${r.stdout}${r.stderr}`);
  return r;
}

/** UI Card imported to work/ui.aeir.json, and the scripts. */
async function setup(): Promise<{ dir: string; own: Record<string, number> }> {
  const dir = tempDir();
  writeFileSync(path.join(dir, 'ui.js'), UI_JS);
  writeFileSync(path.join(dir, 'home.js'), HOME_JS);
  writeFileSync(path.join(dir, 'bad.js'), BAD_JS);
  await aeb(dir, ['import', 'figma', UI_CARD, '--source', 'mcp', '-o', 'work/ui.aeir.json']);
  return { dir, own: stages(dir) };
}

const reimport = ['import', 'figma', UI_CARD, '--source', 'mcp', '-o', 'work/ui.aeir.json'];

test('r2 first sequence, L-75 and L-76: the dump was incomplete, I completed it, I re-ran, and the error is gone from the folder the import reports in', async () => {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  const reply = path.join(dir, 'saved.json');
  copyFileSync(path.join(dir, 'd', 'nodes-5.json'), reply);
  rmSync(path.join(dir, 'd', 'nodes-5.json'));
  await aeb(dir, ['import', 'figma', 'd', '--source', 'mcp'], 1);
  assert.equal(line3(dir), 'Document: `d.aeir.json`');
  assert.deepEqual(stages(dir), { figma: 1 });
  assert.equal(rows(dir)[0]?.code, 'MCP_DUMP_INCOMPLETE');
  assert.equal(existsSync(path.join(dir, 'report.md')), false, 'not in the working directory');
  await aeb(dir, ['figma', 'mcp', 'd', '--record', 'saved.json']);
  const done = await aeb(dir, ['import', 'figma', 'd', '--source', 'mcp']);
  assert.match(done.stderr, /report: work\/report\.md/);
  assert.equal(line3(dir), 'Document: `d.aeir.json`');
  assert.ok(!rows(dir).some((i) => i.level === 'error'), JSON.stringify(rows(dir).filter((i) => i.level === 'error')));
  assert.deepEqual(rows(dir).map((i) => i.code), ownReport(dir, 'work/d.aeir.json').map((i) => i.code), 'what the import wrote to the IR');
  assert.equal(existsSync(path.join(dir, 'report.md')), false);
});

test('r2 second sequence, L-76: a finished build drops the refusal beside its IR, and leaves the rest of that report', async () => {
  const { dir, own } = await setup();
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01']);
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01'], 1);
  assert.deepEqual(stages(dir), { ...own, build: 1 });
  assert.equal(rows(dir).find((i) => i.level === 'error')?.code, 'BUILD_DIR_NOT_EMPTY');
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-02']);
  assert.deepEqual(stages(dir), own);
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
  await aeb(dir, ['fonts', 'doctor', 'work/ui.aeir.json']);
  assert.ok(!rows(dir).some((i) => i.stage === 'build'));
});

test('control: a finished build leaves a report that names another document as it stands, with that document\'s refusal in it', async () => {
  const { dir } = await setup();
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01']);
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01'], 1);
  assert.equal(stages(dir)['build'], 1);
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  const before = readFileSync(path.join(dir, 'work', 'report.json'), 'utf8');
  await aeb(dir, ['build', 'ae', 'work/home.aeir.json', '-o', 'handoff/home-01']);
  assert.equal(readFileSync(path.join(dir, 'work', 'report.json'), 'utf8'), before);
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
});

test('L-76: a finished import starts its report fresh, whatever stage a refusal or another command left there', async () => {
  const cases: [string, (dir: string) => Promise<unknown>, string][] = [
    ['a refused build', (dir) => aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '--update', 'x'], 1), 'build'],
    ['a refused script on its own output', (dir) => aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'work/ui.aeir.json', '--force'], 1), 'motion'],
    ['aeb ae ingest -o', async (dir) => {
      writeFileSync(path.join(dir, 'export.json'), JSON.stringify({ aebExport: 1, comps: [] }));
      await aeb(dir, ['ae', 'ingest', 'export.json', '-o', 'work/ui.aeir.json'], 1);
    }, 'ae'],
    // the fetch stage's row of an import that stopped at a 504: no test reaches Figma, so it is planted under the line that import writes
    ['a failed --fetch', (dir) => Promise.resolve(writeReport(path.join(dir, 'work'), 'import', [{ level: 'error', code: 'BUDGET_SPLIT_REQUIRED', stage: 'fetch', message: 'stub' }], { file: path.join(dir, 'work', 'ui.aeir.json') }, [])), 'fetch'],
    ['aeb fonts doctor', (dir) => aeb(dir, ['fonts', 'doctor', 'work/ui.aeir.json']), 'fonts'],
  ];
  for (const [what, command, stage] of cases) {
    const { dir, own } = await setup();
    await command(dir);
    assert.ok((stages(dir)[stage] ?? 0) > 0, what);
    await aeb(dir, reimport);
    assert.deepEqual(stages(dir), own, what);
    await aeb(dir, reimport);
    assert.deepEqual(stages(dir), own, `${what}, twice`);
  }
});

test('control: a failed import keeps the rows of the stages it did not reach', async () => {
  const { dir, own } = await setup();
  await aeb(dir, ['fonts', 'doctor', 'work/ui.aeir.json']);
  const held = stages(dir);
  mkdirSync(path.join(dir, 'empty'));
  await aeb(dir, ['import', 'figma', 'empty', '--source', 'mcp', '-o', 'work/ui.aeir.json'], 1);
  assert.deepEqual(stages(dir), { ...held, figma: 1 });
  assert.ok((own['figma'] ?? 0) > 1, 'it replaced the figma rows, the stage it reached');
});

test('r4 finding on PLAN_FAILED, L-76: a fatal plan on an existing -o keeps the fonts rows of a stage it did not reach', async () => {
  const dir = tempDir();
  const child = (i: number): unknown => ({ id: `2:${i}`, name: `R${i}`, type: 'RECTANGLE', visible: true, absoluteBoundingBox: { x: 0, y: 0, width: 4, height: 4 }, absoluteRenderBounds: { x: 0, y: 0, width: 4, height: 4 }, relativeTransform: [[1, 0, 0], [0, 1, 0]], size: { x: 4, y: 4 }, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }], strokes: [], effects: [] });
  const document = { id: '1:2', name: 'Big', type: 'FRAME', visible: true, absoluteBoundingBox: { x: 0, y: 0, width: 40, height: 40 }, absoluteRenderBounds: { x: 0, y: 0, width: 40, height: 40 }, relativeTransform: [[1, 0, 0], [0, 1, 0]], size: { x: 40, y: 40 }, fills: [], strokes: [], effects: [], children: Array.from({ length: 1100 }, (_, i) => child(i)) };
  writeFileSync(path.join(dir, 'big.json'), JSON.stringify({ name: 'f', lastModified: '', version: '1', nodes: { '1:2': { document } } }));
  await aeb(dir, ['import', 'figma', 'big.json', '-o', 'work/b.aeir.json', '--force']);
  // this scene holds no text, so aeb fonts doctor has nothing to say: its row is written by hand, under the line it would write
  writeReport(path.join(dir, 'work'), 'fonts', [{ level: 'info', code: 'FONT_RESOLVED', stage: 'fonts', message: 'a fonts row' }], { file: path.join(dir, 'work', 'b.aeir.json') });
  await aeb(dir, ['import', 'figma', 'big.json', '-o', 'work/b.aeir.json'], 1);
  assert.equal(stages(dir)['fonts'], 1);
  assert.ok(rows(dir).some((i) => i.code === 'PLAN_FAILED'));
  assert.equal(line3(dir), 'Document: `b.aeir.json`');
});

test('r2 finding on -o reused, L-77: a finished run from another scene holds what the output holds, not the first scene\'s rows', async () => {
  const { dir } = await setup();
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  assert.ok(rows(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'the report named the scene, so it kept its rows');
  await aeb(dir, ['fonts', 'doctor', 'work/out.aeir.json']);
  await aeb(dir, ['motion', 'run', 'home.js', '--scene', 'work/home.aeir.json', '-o', 'work/out.aeir.json']);
  assert.equal(line3(dir), 'Document: `out.aeir.json`');
  assert.deepEqual(stages(dir), stagesOf(ownReport(dir, 'work/out.aeir.json')));
  assert.ok(!rows(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'a loss about a node this scene does not have');
  assert.deepEqual(rows(dir), ownReport(dir, 'work/out.aeir.json'));
});

test('r2 finding on -o reused, steps 6 to 8: an import over a script\'s output takes the validate rows with it', async () => {
  const { dir } = await setup();
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/ui.aeir.json', '--force']);
  assert.ok((stages(dir)['validate'] ?? 0) > 0);
  await aeb(dir, ['import', 'figma', MOTION_DUMP, '--source', 'mcp', '-o', 'work/ui.aeir.json']);
  assert.deepEqual(stages(dir), stagesOf(ownReport(dir, 'work/ui.aeir.json')));
});

test('control: in place, --scene X -o X, the report names the scene, so it keeps aeb fonts doctor\'s rows', async () => {
  const { dir } = await setup();
  await aeb(dir, ['fonts', 'doctor', 'work/ui.aeir.json']);
  const fonts = stages(dir)['fonts'];
  assert.ok((fonts ?? 0) > 0);
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/ui.aeir.json', '--force']);
  assert.equal(stages(dir)['fonts'], fonts);
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
});

test('L-77: a rerun to its own -o starts from what the output holds', async () => {
  const { dir } = await setup();
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  await aeb(dir, ['fonts', 'doctor', 'work/out.aeir.json']);
  assert.ok((stages(dir)['fonts'] ?? 0) > 0);
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  assert.deepEqual(rows(dir), ownReport(dir, 'work/out.aeir.json'));
});

test('r4 finding on bake and unbake, L-77: a motion command keeps the plan rows of the document it was made from, and the rows of a stage it did not run', async () => {
  for (const verb of ['bake', 'unbake']) {
    const { dir, own } = await setup();
    await aeb(dir, ['fonts', 'doctor', 'work/ui.aeir.json']);
    const held = stages(dir);
    await aeb(dir, ['motion', verb, 'work/ui.aeir.json', '-o', 'work/b.aeir.json']);
    const after = stages(dir);
    assert.equal(after['plan'], own['plan'], verb);
    assert.equal(after['fonts'], held['fonts'], verb);
    assert.equal(line3(dir), 'Document: `b.aeir.json`', verb);
  }
});

test('L-77: a bake over a report that names only its -o holds what the output holds, and the rows of the run on top', async () => {
  const { dir } = await setup();
  await aeb(dir, ['motion', 'bake', 'work/ui.aeir.json', '-o', 'work/b.aeir.json']);
  await aeb(dir, ['fonts', 'doctor', 'work/b.aeir.json']);
  assert.ok((stages(dir)['fonts'] ?? 0) > 0);
  await aeb(dir, ['motion', 'bake', 'work/ui.aeir.json', '-o', 'work/b.aeir.json']);
  const held = ownReport(dir, 'work/b.aeir.json');
  assert.deepEqual(rows(dir).slice(0, held.length), held, 'what the IR holds comes first');
  assert.ok(!rows(dir).some((i) => i.stage === 'fonts'));
});

test('r2 fourth finding, L-78: a refused script leaves line 3 on the scene, so its rows survive the next command and a second attempt', async () => {
  const { dir, own } = await setup();
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'work/ui2.aeir.json'], 1);
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
  assert.deepEqual(stages(dir), { ...own, motion: 1 });
  assert.equal(existsSync(path.join(dir, 'work/ui2.aeir.json')), false);
  await aeb(dir, ['fonts', 'doctor', 'work/ui.aeir.json']);
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
  const next = stages(dir);
  assert.equal(next['motion'], 1, 'the refusal itself is in no IR');
  assert.equal(next['plan'], own['plan']);
  await aeb(dir, reimport);
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'work/try1.aeir.json'], 1);
  assert.deepEqual(stages(dir), { ...own, motion: 1 });
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'work/try2.aeir.json'], 1);
  assert.deepEqual(stages(dir), { ...own, motion: 1 }, 'a second attempt');
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json'], 1);
  assert.deepEqual(stages(dir), { ...own, motion: 1 }, 'with no -o');
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
});

test('L-78: a refusal after a finished run to that -o reads as the scene, with the scene\'s rows, and the next finished run has them', async () => {
  const { dir } = await setup();
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json'], 1);
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
  assert.deepEqual(stages(dir), { ...stagesOf(ownReport(dir, 'work/ui.aeir.json')), motion: 1 });
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  assert.ok(rows(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'a loss of the picture does not go quiet');
  assert.ok(!rows(dir).some((i) => i.code === 'SELECTOR_NO_MATCH'), 'the refusal is over');
});

test('L-78: a bake that refuses stays on the document it read too', async () => {
  const dir = tempDir();
  const doc = JSON.parse(readFileSync(SCENE, 'utf8')) as { comps: { width: number }[] };
  (doc.comps[0] as { width: number }).width = -1;
  mkdirSync(path.join(dir, 'work'));
  writeFileSync(path.join(dir, 'work', 'neg.aeir.json'), JSON.stringify(doc));
  await aeb(dir, ['motion', 'bake', 'work/neg.aeir.json', '-o', 'work/b.aeir.json'], 1);
  assert.equal(line3(dir), 'Document: `neg.aeir.json`');
  assert.equal(existsSync(path.join(dir, 'work/b.aeir.json')), false);
});

test('r2 finding on adoption, L-79: rows of a command with no document are not filed under the next document named', async () => {
  const dir = tempDir();
  copyFileSync(SCENE, path.join(dir, 'a.aeir.json'));
  writeFileSync(path.join(dir, 'fake.txt'), 'no channel here');
  await aeb(dir, ['ae', 'ingest', 'fake.txt'], 1);
  assert.ok((stages(dir, '.')['ae'] ?? 0) > 0);
  assert.equal(line3(dir, '.').startsWith('Document:'), false);
  await aeb(dir, ['fonts', 'doctor', 'a.aeir.json']);
  assert.equal(line3(dir, '.'), 'Document: `a.aeir.json`');
  assert.equal(stages(dir, '.')['ae'], undefined);
});

test('control, L-79: a command with no document still leaves the line and merges', async () => {
  const { dir, own } = await setup();
  writeFileSync(path.join(dir, 'work', 'fake.txt'), 'no channel here');
  await aeb(dir, ['ae', 'ingest', 'work/fake.txt'], 1);
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
  assert.equal(stages(dir)['plan'], own['plan']);
});

test('L-81: a bake checks the document itself, so a check\'s old rows give way to its own and none prints twice, kept report or fresh', async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  writeFileSync(path.join(dir, 'keyed.js'), script('Home', "sel('Card').position.keys([[0, [200, 524]], [20, [200, 424]]]);"));
  await aeb(dir, ['motion', 'run', 'keyed.js', '--scene', 'work/home.aeir.json', '-o', 'work/a.aeir.json']);
  const unchecked = (): ReportItem[] => rows(dir).filter((i) => i.code === 'AABB_UNCHECKED');
  const count = unchecked().length;
  assert.ok(count > 0);
  assert.deepEqual([...new Set(unchecked().map((i) => i.stage))], ['validate']);
  await aeb(dir, ['motion', 'bake', 'work/a.aeir.json', '-o', 'work/b.aeir.json']);
  assert.equal(line3(dir), 'Document: `b.aeir.json`');
  assert.equal(unchecked().length, count);
  assert.deepEqual([...new Set(unchecked().map((i) => i.stage))], ['motion']);
  // the report names b now, not the input, so this one starts fresh
  await aeb(dir, ['motion', 'bake', 'work/a.aeir.json', '-o', 'work/b.aeir.json']);
  assert.equal(unchecked().length, count);
  assert.deepEqual([...new Set(unchecked().map((i) => i.stage))], ['motion']);
  assert.ok(stages(dir).import !== undefined, 'the rows of the stages a bake did not run stay');
});

/** Rows repeated by code, at and message. */
function repeats(dir: string, folder = 'work'): string[] {
  const seen = rows(dir, folder).map((i) => JSON.stringify([i.code, i.at, i.message]));
  return seen.filter((k, i) => seen.indexOf(k) !== i);
}

test('L-94: the first run after an import writes the rows its output holds, so the same command run twice gives one report', async () => {
  const { dir, own } = await setup();
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  const first = readFileSync(path.join(dir, 'work', 'report.json'), 'utf8');
  assert.ok((stages(dir)['plan'] ?? 0) > (own['plan'] ?? 0), 'the plan rows of the scene and this run\'s');
  assert.equal(stages(dir)['plan'], stagesOf(ownReport(dir, 'work/out.aeir.json'))['plan'], 'the plan rows the output holds');
  assert.ok(rows(dir).some((i) => i.level === 'loss' && i.code === 'STROKE_DASH_APPROX'), 'a loss of the picture does not go quiet');
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  assert.equal(readFileSync(path.join(dir, 'work', 'report.json'), 'utf8'), first);
});

test('L-94: a report the scene\'s rows left, after aeb fonts doctor or a refused build started it, has them back on the next finished run, with its other stages on top', async () => {
  const { dir, own } = await setup();
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  await aeb(dir, ['fonts', 'doctor', 'work/home.aeir.json']);
  await aeb(dir, ['fonts', 'doctor', 'work/ui.aeir.json']);
  assert.equal(stages(dir)['plan'], undefined, 'started fresh on the scene, as it should');
  const fonts = stages(dir)['fonts'];
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  assert.equal(stages(dir)['plan'], stagesOf(ownReport(dir, 'work/out.aeir.json'))['plan']);
  assert.equal(stages(dir)['fonts'], fonts, 'a stage the output does not hold stays on a report that named the scene');
  assert.ok(rows(dir).some((i) => i.code === 'STROKE_DASH_APPROX'));

  await aeb(dir, ['fonts', 'doctor', 'work/home.aeir.json']);
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '--update', 'x'], 1);
  assert.deepEqual(stages(dir), { build: 1 });
  await aeb(dir, ['motion', 'bake', 'work/ui.aeir.json', '-o', 'work/b.aeir.json']);
  assert.equal(stages(dir)['plan'], own['plan'], 'and a bake');
  assert.ok(rows(dir).some((i) => i.code === 'STROKE_DASH_APPROX'));
});

test('L-94: a refused script on a kept report holds the scene\'s plan rows beside its own', async () => {
  const { dir, own } = await setup();
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'work/x.aeir.json'], 1);
  assert.deepEqual(stages(dir), { ...own, motion: 1 });
  // a comp of width -1 gets past the box check before the script, so this refusal comes at the end, with the plan row of its run
  const doc = JSON.parse(readFileSync(path.join(dir, 'work', 'ui.aeir.json'), 'utf8')) as { comps: { width: number }[] };
  (doc.comps[0] as { width: number }).width = -1;
  writeFileSync(path.join(dir, 'work', 'ui.aeir.json'), JSON.stringify(doc));
  const refused = await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/x.aeir.json'], 1);
  assert.match(refused.stdout + refused.stderr, /MOTION_LINT_FAILED/);
  assert.ok((stages(dir)['plan'] ?? 0) > (own['plan'] ?? 0), 'the scene\'s plan rows and this run\'s');
  assert.ok(rows(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'a loss does not go quiet on a refusal either');
  assert.equal(line3(dir), 'Document: `ui.aeir.json`');
  assert.deepEqual(repeats(dir), []);
});

test('L-94: a chain of runs prints each finding once, on a fresh report and on a kept one', async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  writeFileSync(path.join(dir, 'k.js'), script('Home', "sel('Hero').opacity.keys([[0, 0], [10, 100]]);"));
  await aeb(dir, ['motion', 'run', 'k.js', '--scene', 'work/home.aeir.json', '-o', 'work/a.aeir.json']);
  await aeb(dir, ['fonts', 'doctor', 'work/home.aeir.json']);
  await aeb(dir, ['motion', 'run', 'k.js', '--scene', 'work/a.aeir.json', '-o', 'work/b.aeir.json']);
  assert.deepEqual(repeats(dir), [], 'fresh');
  assert.ok(ownReport(dir, 'work/b.aeir.json').length > rows(dir).length, 'the IR keeps its history, and the report says each once');
  await aeb(dir, ['fonts', 'doctor', 'work/home.aeir.json']);
  await aeb(dir, ['motion', 'run', 'k.js', '--scene', 'work/b.aeir.json', '-o', 'work/c.aeir.json']);
  assert.deepEqual(repeats(dir), [], 'fresh, the third');
  await aeb(dir, ['motion', 'run', 'k.js', '--scene', 'work/c.aeir.json', '-o', 'work/d.aeir.json']);
  assert.deepEqual(repeats(dir), [], 'kept');
  // a script that repeats none of it: the IR holds the rerun row twice, and only its own history says so
  writeFileSync(path.join(dir, 'other.js'), script('Home', "sel('Fab').opacity.keys([[0, 0], [10, 100]]);"));
  assert.equal(ownReport(dir, 'work/d.aeir.json').filter((i) => i.code === 'MOTION_SCENE_RERUN').length, 3);
  await aeb(dir, ['fonts', 'doctor', 'work/home.aeir.json']);
  await aeb(dir, ['motion', 'run', 'other.js', '--scene', 'work/d.aeir.json', '-o', 'work/e.aeir.json']);
  assert.deepEqual(repeats(dir), [], 'fresh, on rows no new row repeats');
  assert.equal(rows(dir).filter((i) => i.code === 'MOTION_SCENE_RERUN').length, 1);
  await aeb(dir, ['fonts', 'doctor', 'work/home.aeir.json']);
  writeFileSync(path.join(dir, 'bad.js'), script('Home', "sel('No Such Layer').opacity.keys([[0, 0]]);"));
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/d.aeir.json', '-o', 'work/e2.aeir.json'], 1);
  assert.deepEqual(repeats(dir), [], 'a refusal reads them the same way');
});

test('control, L-94: two rows of one run stay two, since each is a line of the script', () => {
  const dir = tempDir();
  const row: ReportItem = { level: 'warn', code: 'A', stage: 'motion', message: 'm', at: 'x' };
  const { items } = writeReport(dir, 'motion', [row, row], { file: path.join(dir, 'a.aeir.json'), holds: heldRows([{ ...row, code: 'B' }, { ...row, code: 'B' }]) });
  assert.deepEqual(items.map((i) => i.code), ['B', 'A', 'A']);
});

test('control, L-94: a row a new row does not repeat stays, and a repeat is read by code, at and message together', () => {
  const dir = tempDir();
  const row = (code: string, at: string | undefined, message: string, stage = 'fonts'): ReportItem => ({ level: 'info', code, stage, message, ...(at === undefined ? {} : { at }) });
  writeReport(dir, 'fonts', [row('A', 'x', 'm'), row('A', 'y', 'm'), row('A', 'x', 'n'), row('B', 'x', 'm'), row('A', undefined, 'm')], { file: path.join(dir, 'a.aeir.json') });
  const { items } = writeReport(dir, 'other', [row('A', 'x', 'm', 'other')], { file: path.join(dir, 'a.aeir.json') });
  assert.deepEqual(items.map((i) => [i.stage, i.code, i.at, i.message]), [['fonts', 'A', 'y', 'm'], ['fonts', 'A', 'x', 'n'], ['fonts', 'B', 'x', 'm'], ['fonts', 'A', undefined, 'm'], ['other', 'A', 'x', 'm']]);
});

test('L-94: a finished motion command keeps no error row from the report it was kept from', async () => {
  const { dir } = await setup();
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01']);
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01'], 1);
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/out.aeir.json']);
  assert.deepEqual(rows(dir).filter((i) => i.level === 'error'), []);
  assert.equal(line3(dir), 'Document: `out.aeir.json`');

  const held = await setup();
  await aeb(held.dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01']);
  writeReport(path.join(held.dir, 'work'), 'build', [{ level: 'warn', code: 'A_WARN', stage: 'build', message: 'not a refusal' }, { level: 'error', code: 'A_REFUSAL', stage: 'build', message: 'a refusal' }], { file: path.join(held.dir, 'work', 'ui.aeir.json') }, ['build']);
  await aeb(held.dir, ['motion', 'bake', 'work/ui.aeir.json', '-o', 'work/b.aeir.json']);
  assert.deepEqual(rows(held.dir).filter((i) => i.stage === 'build').map((i) => i.code), ['A_WARN'], 'control: only the error row goes');
});

test('control, L-94: a refusal keeps a refusal: the rows of the stages it did not reach stay until a finished run', async () => {
  const { dir } = await setup();
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01']);
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/ui-01'], 1);
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'work/x.aeir.json'], 1);
  assert.equal(rows(dir).filter((i) => i.level === 'error' && i.stage === 'build').length, 1);
});

test('control, L-94: aeb motion run replaces the validate rows of a kept report, as bake and unbake do', async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  writeFileSync(path.join(dir, 'keyed.js'), script('Home', "sel('Card').position.keys([[0, [200, 524]], [20, [200, 424]]]);"));
  writeFileSync(path.join(dir, 'plain.js'), script('Home', "sel('Hero').opacity.keys([[0, 0], [10, 100]]);"));
  await aeb(dir, ['motion', 'run', 'keyed.js', '--scene', 'work/home.aeir.json', '-o', 'work/home.aeir.json', '--force']);
  const keyed = rows(dir).filter((i) => i.stage === 'validate');
  assert.ok(keyed.some((i) => i.code === 'AABB_UNCHECKED'));
  await aeb(dir, ['motion', 'run', 'plain.js', '--scene', 'work/home.aeir.json', '-o', 'work/home.aeir.json', '--force']);
  assert.deepEqual(rows(dir).filter((i) => i.stage === 'validate'), ownReport(dir, 'work/home.aeir.json').filter((i) => i.stage === 'validate').slice(-rows(dir).filter((i) => i.stage === 'validate').length));
  assert.deepEqual(repeats(dir), []);
});

test('sweep finding, L-94: a refused run on a motion output holds no validate row of the scene beside its own check', async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  writeFileSync(path.join(dir, 'keyed.js'), script('Home', "sel('Card').position.keys([[0, [200, 524]], [20, [200, 424]]]);"));
  await aeb(dir, ['motion', 'run', 'keyed.js', '--scene', 'work/home.aeir.json', '-o', 'work/a.aeir.json']);
  const doc = JSON.parse(readFileSync(path.join(dir, 'work', 'a.aeir.json'), 'utf8')) as { comps: { layers: { name: string; transform: { position: { k: [number, number] } } }[] }[] };
  (doc.comps.flatMap((c) => c.layers).find((l) => l.name === 'Fab') as { transform: { position: { k: [number, number] } } }).transform.position.k[0] += 40;
  writeFileSync(path.join(dir, 'work', 'bad.aeir.json'), JSON.stringify(doc));
  writeFileSync(path.join(dir, 'home.js'), script('Home', "sel('Fab').opacity.keys([[0, 0], [10, 100]]);"));
  await aeb(dir, ['motion', 'run', 'home.js', '--scene', 'work/bad.aeir.json', '-o', 'o/x.aeir.json'], 1);
  assert.equal(line3(dir, 'o'), 'Document: `../work/bad.aeir.json`');
  assert.deepEqual(rows(dir, 'o').filter((i) => i.stage === 'validate').map((i) => i.code), ['AABB_MISMATCH'], 'what this run checked, with no AABB_UNCHECKED of the scene');
  assert.deepEqual(repeats(dir, 'o'), []);
});

test('reports finding on a junk row, L-94: a row that is no row reaches neither file, and the two files agree', async () => {
  for (const junk of [null, 1, 'x', { level: 'loss' }, { level: 'info', code: 'X', stage: 's', message: 'm', at: 5 }]) {
    const dir = tempDir();
    mkdirSync(path.join(dir, 'w'));
    const doc = JSON.parse(readFileSync(SCENE, 'utf8')) as { report: unknown[] };
    doc.report = [junk];
    writeFileSync(path.join(dir, 'w', 'junk.aeir.json'), JSON.stringify(doc));
    writeFileSync(path.join(dir, 'home.js'), HOME_JS);
    const r = await aeb(dir, ['motion', 'run', 'home.js', '--scene', 'w/junk.aeir.json', '-o', 'w/o.aeir.json'], 1);
    assert.doesNotMatch(r.stderr, /could not write report\.json/, JSON.stringify(junk));
    assert.equal(line3(dir, 'w'), 'Document: `junk.aeir.json`');
    assert.deepEqual(Object.keys(stages(dir, 'w')), ['motion'], JSON.stringify(junk));
    assert.ok(rows(dir, 'w').every((i) => i.code === 'SCHEMA_INVALID'), JSON.stringify(rows(dir, 'w')));
  }
});

test('reports finding on bake and unbake, L-95: a document that fails the schema is refused on the document read, where a run refuses it', async () => {
  const shapes: [string, (d: Record<string, unknown>) => void][] = [['no report', (d) => delete d['report']], ['a report that is no list', (d) => (d['report'] = 'x')], ['a null row', (d) => (d['report'] = [null])]];
  for (const verb of ['bake', 'unbake']) {
    for (const [what, change] of shapes) {
      const dir = tempDir();
      mkdirSync(path.join(dir, 'w'));
      const doc = JSON.parse(readFileSync(SCENE, 'utf8')) as Record<string, unknown>;
      change(doc);
      writeFileSync(path.join(dir, 'w', 'd.aeir.json'), JSON.stringify(doc));
      const r = await aeb(dir, ['motion', verb, 'w/d.aeir.json', '-o', 'w/b.aeir.json'], 1);
      assert.match(r.stdout, /w\/d\.aeir\.json does not match the IR schema; run aeb validate w\/d\.aeir\.json/, `${verb}, ${what}`);
      assert.equal(line3(dir, 'w'), 'Document: `d.aeir.json`');
      assert.deepEqual(stages(dir, 'w'), { motion: rows(dir, 'w').length });
      assert.ok(rows(dir, 'w').every((i) => i.code === 'SCHEMA_INVALID'));
      assert.equal(existsSync(path.join(dir, 'w', 'b.aeir.json')), false);
    }
  }
});

test('reports finding on a dry run, L-95: it takes no row of a document it did not touch, and the loss stays for the run after it', async () => {
  const { dir, own } = await setup();
  await aeb(dir, ['import', 'figma', UI_CARD, '--source', 'mcp', '-o', 'work/ui.aeir.json', '--dry-run']);
  const after = stages(dir);
  assert.equal(after['import'], own['import']);
  assert.equal(after['plan'], own['plan']);
  assert.ok(rows(dir).some((i) => i.code === 'STROKE_DASH_APPROX'));
  assert.deepEqual(rows(dir).filter((i) => i.code === 'IMPORT_DRY_RUN').map((i) => i.stage), ['figma']);
});

test('L-95: every row of a dry run files under figma, so its rows of a flag or a source take no import row either', async () => {
  const dir = tempDir();
  await aeb(dir, ['import', 'figma', REST, '--source', 'rest', '-o', 'work/r.aeir.json']);
  const own = stages(dir);
  await aeb(dir, ['import', 'figma', REST, '--source', 'mcp', '-o', 'work/r.aeir.json', '--dry-run', '--hard-wrap', '--rasters']);
  assert.equal(stages(dir)['import'], own['import']);
  assert.ok(['IMPORT_SOURCE_MISMATCH', 'HARD_WRAP_SKIPPED', 'FLAG_NOT_SUPPORTED'].every((code) => rows(dir).some((i) => i.code === code && i.stage === 'figma')));
});

test('reports finding on --candidate, L-95: a frame of the wrong size reports as it does with no --candidate, with exit 1', async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  await aeb(dir, ['render', 'work/home.aeir.json', '-o', 'p', '--frames', '0']);
  const frame = readFileSync(path.join(dir, 'p', 'frames', 'frame-0000.png'));
  writeFileSync(path.join(dir, 'small.png'), encodePng(blank(5, 7)));
  writeFileSync(path.join(dir, 'frame-0.png'), frame);
  const r = await run(['verify', 'work/home.aeir.json', '--against', 'figma', 'frame-0.png', '--candidate', 'small.png', '-o', 'v'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.match(r.stdout, /nothing was compared/);
  assert.equal(rows(dir, 'v').find((i) => i.level === 'error')?.code, 'COMPARE_SIZE_MISMATCH');
  assert.equal(line3(dir, 'v'), 'Document: `../work/home.aeir.json`');
  const fine = await run(['verify', 'work/home.aeir.json', '--against', 'figma', 'frame-0.png', '--candidate', 'frame-0.png', '-o', 'v'], dir, env(dir));
  assert.notEqual(fine.code, 2, 'control: the same frame compares');
  assert.ok(!rows(dir, 'v').some((i) => i.code === 'COMPARE_SIZE_MISMATCH'), 'and it takes the refusal back out');
});

const FOLDS_CASE = (() => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'Case'));
  return existsSync(path.join(dir, 'CASE')) ? false : 'this volume keeps letter case apart';
})();

test('reports finding on letter case, L-95: a document in another letter case is the same document', { skip: FOLDS_CASE }, async () => {
  const { dir, own } = await setup();
  await aeb(dir, ['fonts', 'doctor', 'work/UI.AEIR.JSON']);
  assert.equal(stages(dir)['plan'], own['plan'], 'the report kept its rows');
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/a']);
  await aeb(dir, ['build', 'ae', 'work/ui.aeir.json', '-o', 'handoff/a'], 1);
  assert.equal(stages(dir)['build'], 1);
  await aeb(dir, ['build', 'ae', 'work/UI.aeir.json', '-o', 'handoff/b']);
  assert.equal(stages(dir)['build'], undefined, 'a finished build took the refusal back out');
});

test('code finding on letter case, L-95: aeb motion verify -o in another letter case stays in the bundle, as it did', { skip: FOLDS_CASE }, async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  copyFileSync(SCENE, path.join(dir, 'work', 'home.aeir.json'));
  await aeb(dir, ['build', 'ae', 'work/home.aeir.json', '-o', 'handoff/b-01']);
  const before = readFileSync(path.join(dir, 'handoff', 'b-01', 'aeb-report.md'), 'utf8').split('\n')[2];
  await aeb(dir, ['motion', 'verify', 'handoff/b-01', '-o', 'HANDOFF/b-01'], 1);
  assert.equal(readFileSync(path.join(dir, 'handoff', 'b-01', 'aeb-report.md'), 'utf8').split('\n')[2], before);
  assert.ok(rows(dir, 'handoff/b-01').some((i) => i.code === 'EXPORT_MISSING'));
});

test('L-95: -o in another letter case is the input, so it refuses as the same spelling does', { skip: FOLDS_CASE }, async () => {
  const { dir } = await setup();
  const held = readFileSync(path.join(dir, 'work', 'ui.aeir.json'), 'utf8');
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'work/UI.aeir.json'], 2);
  assert.equal(readFileSync(path.join(dir, 'work', 'ui.aeir.json'), 'utf8'), held);
});

test('reports finding on a -o that was never written: a report there stays until a run lands there', async () => {
  const { dir } = await setup();
  await aeb(dir, ['motion', 'run', 'bad.js', '--scene', 'work/ui.aeir.json', '-o', 'a1/x.aeir.json'], 1);
  assert.equal(stages(dir, 'a1')['motion'], 1);
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'a2/x.aeir.json']);
  assert.equal(stages(dir, 'a1')['motion'], 1, '3.4 says so');
  await aeb(dir, ['motion', 'run', 'ui.js', '--scene', 'work/ui.aeir.json', '-o', 'a1/x.aeir.json']);
  assert.deepEqual(rows(dir, 'a1').filter((i) => i.level === 'error'), []);
});

test('L-99: an unrotated vector whose fill covers part of its box imports, validates, takes a script and builds, as it did before L-91', async () => {
  const dir = tempDir();
  copyFileSync(path.join(ROOT, 'test', 'fixtures', 'figma', 'rest', 'search-icon-open-tail.nodes.json'), path.join(dir, 'icon.json'));
  await aeb(dir, ['import', 'figma', 'icon.json', '--source', 'rest', '-o', 'work/icon.aeir.json']);
  await aeb(dir, ['validate', 'work/icon.aeir.json']);
  writeFileSync(path.join(dir, 'k.js'), script('Toolbar', "sel('Search').opacity.keys([[0, 0], [30, 100]]);"));
  await aeb(dir, ['motion', 'run', 'k.js', '--scene', 'work/icon.aeir.json', '-o', 'work/o.aeir.json']);
  await aeb(dir, ['build', 'ae', 'work/o.aeir.json', '-o', 'handoff/o-01']);
});
