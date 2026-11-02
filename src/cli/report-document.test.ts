// What a report holds and where it lands. Every document lands in work/, and reports merge by stage, so a motion run on one scene left
// report.md holding another scene's import rows: a loss that scene does not have. A report on a document says which one, and one on another
// document starts fresh. A failed aeb figma mcp --next on a folder that is not there left report.json and report.md in the working directory.
// L-65: that held for import, fonts doctor and the motion commands alone, so a refused build was filed under the last document named beside it.
import assert from 'node:assert/strict';
import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ReportItem } from '../ir/index.ts';
import { mergeReport, writeReport } from './report.ts';
import { ROOT, run, tempDir, UNDICI_SKIP } from './test-util.ts';

const UI_CARD = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'ui-card');
const MOTION_DUMP = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'motion');
const SCENE = path.join(ROOT, 'test', 'fixtures', 'ir', 'motion-example.aeir.json');
const EXAMPLE = path.join(ROOT, 'test', 'motion', 'example.js');
const env = (dir: string): Record<string, string> => ({ HOME: path.join(dir, 'home'), AEB_HOME: path.join(dir, 'home', '.aeb') });
const items = (dir: string, file = 'work/report.json'): ReportItem[] => JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as ReportItem[];
const md = (dir: string, file = 'work/report.md'): string => readFileSync(path.join(dir, file), 'utf8');

async function setup(): Promise<string> {
  const dir = tempDir();
  copyFileSync(EXAMPLE, path.join(dir, 'example.js'));
  copyFileSync(SCENE, path.join(dir, 'scene.aeir.json'));
  const imported = await run(['import', 'figma', UI_CARD, '--source', 'mcp', '-o', 'work/ui-card.aeir.json'], dir, env(dir));
  assert.equal(imported.code, 0, imported.stderr);
  return dir;
}

test('a motion run on another document starts the report fresh, and report.md names what it reports', async () => {
  const dir = await setup();
  assert.ok(items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'UI Card\'s own row, from its import');
  assert.match(md(dir), /^# aeb report\n\nDocument: `ui-card\.aeir\.json`\n/);
  const r = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'work/example.aeir.json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'a row about fig:6:40, a node this scene does not have');
  assert.deepEqual(items(dir), (JSON.parse(readFileSync(path.join(dir, 'work/example.aeir.json'), 'utf8')) as { report: ReportItem[] }).report, 'L-77: what the output holds, and nothing else');
  assert.match(md(dir), /^# aeb report\n\nDocument: `example\.aeir\.json`\n/);
  assert.doesNotMatch(md(dir), /fig:6:40/);
});

test('a refused motion run reports on the scene it read: its error is not filed under the last import', async () => {
  const dir = await setup();
  writeFileSync(path.join(dir, 'bad.js'), readFileSync(EXAMPLE, 'utf8').replace("sel('Card')", "sel('No Such Layer')"));
  const r = await run(['motion', 'run', 'bad.js', '--scene', 'scene.aeir.json', '-o', 'work/bad.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1);
  assert.match(md(dir), /Document: `\.\.\/scene\.aeir\.json`/);
  assert.ok(!items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'UI Card\'s row');
  assert.ok(items(dir).some((i) => i.code === 'SELECTOR_NO_MATCH'));
});

test('a failed import reports on the document it was asked for, not the one before it', async () => {
  const dir = await setup();
  writeFileSync(path.join(dir, 'bad.svg'), 'this is not an svg');
  const r = await run(['import', 'svg', 'bad.svg', '-o', 'work/bad.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.match(md(dir), /Document: `bad\.aeir\.json`/);
  assert.ok(!items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'));
});

test('control: the commands on one document still merge by stage', async () => {
  const dir = await setup();
  const before = items(dir).filter((i) => i.stage === 'import').length;
  const doctor = await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir));
  assert.equal(doctor.code, 0, doctor.stderr);
  assert.equal(items(dir).filter((i) => i.stage === 'import').length, before, 'aeb fonts doctor keeps the import rows of its own document');
  assert.ok(items(dir).some((i) => i.stage === 'fonts'));
});

test('control: a motion run keeps the rows of the scene it ran on, and a rerun of one output keeps its own', async () => {
  const dir = await setup();
  writeFileSync(path.join(dir, 'empty.js'), "import { motion } from 'aeb/motion';\nexport default motion('UI Card', ({ sel }) => {\n  sel('Banner Linear Gradient').opacity.keys([[0, 0], [10, 100]]);\n});\n");
  const r = await run(['motion', 'run', 'empty.js', '--scene', 'work/ui-card.aeir.json', '-o', 'work/ui-card-entrance.aeir.json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  assert.ok(items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'the scene\'s own import row is about this picture');
  const again = await run(['motion', 'run', 'empty.js', '--scene', 'work/ui-card.aeir.json', '-o', 'work/ui-card-entrance.aeir.json', '--force'], dir, env(dir));
  assert.equal(again.code, 0, again.stderr);
  assert.ok(items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'));
});

test('report.md says its document, the last command\'s, and a command with no document of its own leaves the line where it stands', async () => {
  const dir = await setup();
  assert.equal((await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir))).code, 0);
  assert.match(md(dir), /Document: `ui-card\.aeir\.json`/);
  assert.match(readFileSync(writeReport(path.join(dir, 'work'), 'render', []).md, 'utf8'), /Document: `ui-card\.aeir\.json`/);
  const out = writeReport(path.join(dir, 'work'), 'motion', [], { file: path.join(dir, 'work', 'x.aeir.json'), from: path.join(dir, 'work', 'ui-card.aeir.json') });
  assert.ok(out.items.some((i) => i.stage === 'fonts'), 'it was made from that document');
  assert.match(md(dir), /Document: `x\.aeir\.json`/);
});

test('L-79: a report with no document line is no document\'s, so the first command with a document starts it fresh, and one with no document still merges', () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  const row: ReportItem = { level: 'info', code: 'IMPORT_DRY_RUN', stage: 'import', message: 'old' };
  writeReport(path.join(dir, 'work'), 'import', [row]);
  assert.deepEqual(writeReport(path.join(dir, 'work'), 'evidence', []).items, [row], 'control: no document either way');
  assert.deepEqual(writeReport(path.join(dir, 'work'), 'motion', [], { file: path.join(dir, 'work', 'x.aeir.json') }).items, []);
});

test('a failed aeb figma mcp --next on a folder that is not there writes nothing, and still says why', async () => {
  const dir = tempDir();
  const r = await run(['figma', 'mcp', 'no-such-dump', '--next'], dir, env(dir));
  assert.equal(r.code, 1);
  assert.match(r.stdout, /no-such-dump|plan\.json|file-key/);
  assert.match(r.stderr, /aeb figma mcp: failed/);
  assert.doesNotMatch(r.stderr, /report:/);
  assert.deepEqual(readdirSync(dir).filter((f) => f.startsWith('report')), []);
  assert.equal(existsSync(path.join(dir, 'no-such-dump')), false);
});

const EXAMPLE_IR = 'work/example.aeir.json';

async function withExample(edit?: (doc: { comps: { width: unknown }[] }) => void): Promise<string> {
  const dir = await setup();
  const doc = JSON.parse(readFileSync(SCENE, 'utf8')) as { comps: { width: unknown }[] };
  edit?.(doc);
  writeFileSync(path.join(dir, EXAMPLE_IR), JSON.stringify(doc));
  return dir;
}

const stages = (list: ReportItem[]): Record<string, number> => list.reduce<Record<string, number>>((o, i) => ({ ...o, [i.stage]: (o[i.stage] ?? 0) + 1 }), {});

test('a refused build names its own document, not the last one named beside it, and the next command on that one is not left with its error', async () => {
  const dir = await withExample();
  assert.equal((await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir))).code, 0);
  const again = await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir));
  assert.equal(again.code, 1, again.stderr);
  assert.match(md(dir), /^# aeb report\n\nDocument: `example\.aeir\.json`\n/);
  assert.doesNotMatch(md(dir), /ui-card\.aeir\.json|fig:6:40/);
  assert.deepEqual(stages(items(dir)), { build: 1 });
  assert.equal(items(dir)[0]?.code, 'BUILD_DIR_NOT_EMPTY');
  assert.equal((await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir))).code, 0);
  assert.ok(!items(dir).some((i) => i.code === 'BUILD_DIR_NOT_EMPTY'), 'an error about another document');
  assert.match(md(dir), /Document: `ui-card\.aeir\.json`/);
});

test('a refusal with a pointer into the document goes under that document', async () => {
  const dir = await withExample((doc) => {
    (doc.comps[0] as { width: unknown }).width = '1920';
  });
  const r = await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.match(md(dir), /Document: `example\.aeir\.json`/);
  assert.ok(items(dir).some((i) => i.code === 'SCHEMA_INVALID' && i.at === '/comps/0/width'));
});

test('a refused build on the document the folder names leaves that document\'s rows, its plan rows too: it planned nothing', async () => {
  const dir = await setup();
  const before = stages(items(dir));
  assert.ok((before['plan'] ?? 0) > 0, JSON.stringify(before));
  assert.equal((await run(['build', 'ae', 'work/ui-card.aeir.json', '-o', 'handoff/card-01'], dir, env(dir))).code, 0);
  const again = await run(['build', 'ae', 'work/ui-card.aeir.json', '-o', 'handoff/card-01'], dir, env(dir));
  assert.equal(again.code, 1, again.stderr);
  assert.deepEqual(stages(items(dir)), { ...before, build: 1 });
  assert.match(md(dir), /Document: `ui-card\.aeir\.json`/);
});

test('a bundle\'s report names the document it was built from', async () => {
  const dir = await withExample();
  assert.equal((await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir))).code, 0);
  assert.match(md(dir, 'handoff/example-01/aeb-report.md'), /^# aeb report\n\nDocument: `\.\.\/\.\.\/work\/example\.aeir\.json`\n/);
});

test('aeb render names its document, and one on another document in that folder starts fresh', async () => {
  const dir = await withExample();
  assert.equal((await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir))).code, 0);
  const r = await run(['render', EXAMPLE_IR, '-o', 'work', '--frames', '0'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  assert.match(md(dir), /Document: `example\.aeir\.json`/);
  assert.ok(!items(dir).some((i) => i.stage === 'fonts' || i.stage === 'import'), JSON.stringify(stages(items(dir))));
});

test('aeb render and aeb preview share preview/, and the second one is about its own document', async () => {
  const dir = await withExample();
  assert.equal((await run(['render', 'work/ui-card.aeir.json', '--frames', '0'], dir, env(dir))).code, 0);
  assert.match(md(dir, 'preview/report.md'), /Document: `\.\.\/work\/ui-card\.aeir\.json`/);
  assert.equal((await run(['preview', EXAMPLE_IR], dir, env(dir))).code, 0);
  assert.match(md(dir, 'preview/report.md'), /Document: `\.\.\/work\/example\.aeir\.json`/);
  assert.ok(!items(dir, 'preview/report.json').some((i) => i.stage === 'render'));
});

test('aeb verify names its document', async () => {
  const dir = await withExample();
  assert.equal((await run(['render', EXAMPLE_IR, '-o', 'ref', '--frames', '0'], dir, env(dir))).code, 0);
  assert.equal((await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir))).code, 0);
  const r = await run(['verify', EXAMPLE_IR, '--against', 'figma', 'ref/frames/frame-0000.png', '-o', 'work'], dir, env(dir));
  assert.match(md(dir), /Document: `example\.aeir\.json`/, r.stderr);
  assert.ok(!items(dir).some((i) => i.stage === 'fonts'));
});

test('control: a render of the document the folder names keeps its rows', async () => {
  const dir = await setup();
  assert.equal((await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir))).code, 0);
  const before = items(dir).filter((i) => i.stage === 'import').length;
  assert.equal((await run(['render', 'work/ui-card.aeir.json', '-o', 'work', '--frames', '0'], dir, env(dir))).code, 0);
  assert.equal(items(dir).filter((i) => i.stage === 'import').length, before);
  assert.ok(items(dir).some((i) => i.stage === 'fonts'));
  assert.ok(items(dir).some((i) => i.stage === 'render'));
});

test('a command on a bundle has a document only where -o takes it out of the bundle', async () => {
  const dir = await withExample();
  assert.equal((await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir))).code, 0);
  const named = await run(['motion', 'verify', 'handoff/example-01', '-o', 'work'], dir, env(dir));
  assert.equal(named.code, 1, 'no export yet');
  assert.match(md(dir), /Document: `\.\.\/handoff\/example-01`/);
  assert.deepEqual(stages(items(dir)), { motion: 1 }, 'not filed under UI Card');
  assert.equal((await run(['motion', 'verify', 'handoff/example-01'], dir, env(dir))).code, 1);
  // with no -o it reports in the bundle's own folder, EVIDENCE/, which is a folder of that one bundle (a case-insensitive disk would open the build's REPORT.md for report.md)
  assert.doesNotMatch(readFileSync(path.join(dir, 'handoff/example-01/EVIDENCE/report.md'), 'utf8').split('\n')[2] ?? '', /Document/);
});

test('aeb motion verify -o on the bundle, or on a folder in it, is the bundle\'s own folder: no Document line of nothing, and none of ..', async () => {
  const dir = await withExample();
  assert.equal((await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir))).code, 0);
  const third = (file: string): string => md(dir, file).split('\n')[2] ?? '';
  const held = third('handoff/example-01/aeb-report.md');
  assert.equal(held, 'Document: `../../work/example.aeir.json`', 'the build\'s own line');
  const rowsBefore = items(dir, 'handoff/example-01/report.json').length;
  assert.equal((await run(['motion', 'verify', 'handoff/example-01', '-o', 'handoff/example-01'], dir, env(dir))).code, 1, 'no export yet');
  assert.equal(third('handoff/example-01/aeb-report.md'), held, 'the line stands, as with no -o');
  assert.ok(items(dir, 'handoff/example-01/report.json').length >= rowsBefore, 'and the rows stay');
  assert.equal((await run(['motion', 'verify', 'handoff/example-01', '-o', 'handoff/example-01/not-yet/there'], dir, env(dir))).code, 1);
  assert.doesNotMatch(md(dir, 'handoff/example-01/not-yet/there/report.md'), /Document:/);
  mkdirSync(path.join(dir, 'handoff/example-01/there'));
  assert.equal((await run(['motion', 'verify', 'handoff/example-01', '-o', 'handoff/example-01/there'], dir, env(dir))).code, 1);
  assert.doesNotMatch(md(dir, 'handoff/example-01/there/report.md'), /Document:/);
});

test('control: aeb motion verify -o in a folder beside the bundle still names it, and a name that only starts the same is beside it', async () => {
  const dir = await withExample();
  assert.equal((await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir))).code, 0);
  assert.equal((await run(['motion', 'verify', 'handoff/example-01', '-o', 'handoff/example-01-checks'], dir, env(dir))).code, 1);
  assert.match(md(dir, 'handoff/example-01-checks/report.md'), /Document: `\.\.\/example-01`/);
});

test('aeb ae ingest names the document -o gives it, and with none it writes beside its export under nothing', async () => {
  const dir = await setup();
  writeFileSync(path.join(dir, 'export.json'), JSON.stringify({ aebExport: 1, comps: [] }));
  assert.equal((await run(['ae', 'ingest', 'export.json', '-o', 'work/typed.aeir.json'], dir, env(dir))).code, 1);
  assert.match(md(dir), /Document: `typed\.aeir\.json`/);
  assert.equal((await run(['ae', 'ingest', 'export.json'], dir, env(dir))).code, 1);
  assert.doesNotMatch(readFileSync(path.join(dir, 'report.md'), 'utf8').split('\n')[2] ?? '', /Document/);
});

test('a dry run names the document -o names, and an import that fails at the dump does too', async () => {
  const dir = await setup();
  const dry = await run(['import', 'figma', UI_CARD, '--source', 'mcp', '--dry-run', '-o', 'work/dry.aeir.json'], dir, env(dir));
  assert.equal(dry.code, 0, dry.stderr);
  assert.match(md(dir), /Document: `dry\.aeir\.json`/);
  mkdirSync(path.join(dir, 'empty'));
  assert.equal((await run(['import', 'figma', 'empty', '--source', 'mcp', '-o', 'work/none.aeir.json'], dir, env(dir))).code, 1);
  assert.match(md(dir), /Document: `none\.aeir\.json`/);
});

/** A folder whose report is UI Card's, written beside an IR in the working directory, and a dump that stops at its input. */
async function besideIr(): Promise<string> {
  const dir = tempDir();
  assert.equal((await run(['import', 'figma', UI_CARD, '--source', 'mcp', '-o', 'ui.aeir.json'], dir, env(dir))).code, 0);
  cpSync(MOTION_DUMP, path.join(dir, 'broken'), { recursive: true });
  rmSync(path.join(dir, 'broken', 'nodes-5.json'));
  return dir;
}

const third = (dir: string): string => md(dir).split('\n')[2] ?? '';

test('L-75: an import that fails at its input with no -o reports beside what it would have written: another dump\'s error is not filed under UI Card', async () => {
  const dir = await besideIr();
  const before = readFileSync(path.join(dir, 'report.json'), 'utf8');
  const r = await run(['import', 'figma', 'broken', '--source', 'mcp'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.equal(third(dir), 'Document: `broken.aeir.json`');
  assert.deepEqual(stages(items(dir)), { figma: 1 });
  assert.equal(existsSync(path.join(dir, 'work/broken.aeir.json')), false, 'nothing was written but the report');
  assert.equal(readFileSync(path.join(dir, 'report.json'), 'utf8'), before, 'UI Card\'s report stays where it was');
});

test('L-75: a dry run with no -o reports beside what it would have written, and writes no IR', async () => {
  const dir = await besideIr();
  cpSync(MOTION_DUMP, path.join(dir, 'whole'), { recursive: true });
  const r = await run(['import', 'figma', 'whole', '--source', 'mcp', '--dry-run'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  assert.equal(third(dir), 'Document: `whole.aeir.json`');
  assert.ok(items(dir).some((i) => i.code === 'IMPORT_DRY_RUN'));
  assert.equal(existsSync(path.join(dir, 'work/whole.aeir.json')), false);
});

test('L-75: an import of a URL that stops before any file reports beside the document that URL would have made', async () => {
  const dir = await besideIr();
  const r = await run(['import', 'figma', 'https://www.figma.com/design/AbCdEfGhIjKlMnOp/x?node-id=1-2'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.match(third(dir), /^Document: `.+\.aeir\.json`$/);
  assert.doesNotMatch(third(dir), /ui\.aeir\.json/);
  assert.ok(items(dir).some((i) => i.code === 'BUDGET_BLOCKED'));
});

test('L-69: a fetch that fails, or a dry run, has no document and no output, so it reports in .aeb/fetch and the folder keeps its document', { skip: UNDICI_SKIP }, async () => {
  const dir = await besideIr();
  const before = readFileSync(path.join(dir, 'report.json'), 'utf8');
  const failed = await run(['figma', 'fetch', 'AbCdEfGhIjKlMnOp', '--nodes', '1:2'], dir, { ...env(dir), FIGMA_TOKEN: '' });
  assert.equal(failed.code, 1, failed.stderr);
  assert.equal(readFileSync(path.join(dir, 'report.json'), 'utf8'), before, 'a Figma error is not about UI Card');
  assert.match(failed.stderr, /report: \.aeb\/fetch\/report\.md/);
  assert.ok(items(dir, '.aeb/fetch/report.json').some((i) => i.code === 'FIGMA_TOKEN'));
  const dry = await run(['figma', 'fetch', 'AbCdEfGhIjKlMnOp', '--nodes', '1:2', '--dry-run'], dir, { ...env(dir), FIGMA_TOKEN: '' });
  assert.equal(dry.code, 0, dry.stderr);
  assert.equal(readFileSync(path.join(dir, 'report.json'), 'utf8'), before);
});

test('L-69: a refused motion run keeps the rows of the document it was made from: a script that stops at its first line planned nothing', async () => {
  const dir = await setup();
  const before = stages(items(dir));
  assert.ok((before['plan'] ?? 0) > 0, JSON.stringify(before));
  writeFileSync(path.join(dir, 'bad.js'), "import { motion } from 'aeb/motion';\nexport default motion('UI Card', ({ sel }) => {\n  sel('No Such Layer').opacity.keys([[0, 0]]);\n});\n");
  const r = await run(['motion', 'run', 'bad.js', '--scene', 'work/ui-card.aeir.json', '-o', 'work/ui2.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.deepEqual(stages(items(dir)), { ...before, motion: 1 });
  assert.equal(existsSync(path.join(dir, 'work/ui2.aeir.json')), false);
  assert.match(md(dir), /Document: `ui-card\.aeir\.json`/, 'L-78: not a file that is not there');
});

test('L-69: a refused import keeps the rows of the stages it did not reach, and the IR on disk is the one they are about', async () => {
  const dir = await setup();
  const before = stages(items(dir));
  const held = readFileSync(path.join(dir, 'work/ui-card.aeir.json'), 'utf8');
  cpSync(MOTION_DUMP, path.join(dir, 'broken'), { recursive: true });
  rmSync(path.join(dir, 'broken', 'nodes-5.json'));
  const r = await run(['import', 'figma', 'broken', '--source', 'mcp', '-o', 'work/ui-card.aeir.json', '--force'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  assert.deepEqual(stages(items(dir)), { ...before, figma: 1 }, 'it got as far as reading the dump');
  assert.equal(readFileSync(path.join(dir, 'work/ui-card.aeir.json'), 'utf8'), held);
});

test('L-69 and L-95: a dry run on the document -o names keeps what it did not reach, and files its own rows under the one stage it did', async () => {
  const dir = await setup();
  const before = stages(items(dir));
  const r = await run(['import', 'figma', UI_CARD, '--source', 'mcp', '--dry-run', '-o', 'work/ui-card.aeir.json'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const after = stages(items(dir));
  assert.equal(after['plan'], before['plan'], 'a dry run plans nothing');
  assert.equal(after['import'], before['import'], 'a dry run imports nothing');
  assert.ok(items(dir).some((i) => i.code === 'IMPORT_DRY_RUN' && i.stage === 'figma'));
});

test('L-69: a refused aeb motion verify leaves the rows of the stages it did not reach in the bundle\'s EVIDENCE', async () => {
  const dir = await setup();
  assert.equal((await run(['build', 'ae', 'work/ui-card.aeir.json', '-o', 'handoff/card-01'], dir, env(dir))).code, 0);
  const { json } = writeReport(path.join(dir, 'handoff/card-01/EVIDENCE'), 'evidence', [{ level: 'info', code: 'PLAN_APPLIED', stage: 'plan', message: 'a plan row' }]);
  assert.equal((await run(['motion', 'verify', 'handoff/card-01'], dir, env(dir))).code, 1, 'no export yet');
  assert.deepEqual(stages(items(dir, path.relative(dir, json))), { plan: 1, motion: 1 });
});

test('L-69: aeb ae ingest -o refuses, and the rows of what it did not reach stay', async () => {
  const dir = await setup();
  writeFileSync(path.join(dir, 'export.json'), JSON.stringify({ aebExport: 1, comps: [] }));
  const typed = path.join(dir, 'work', 'typed.aeir.json');
  writeReport(path.join(dir, 'work'), 'probe', [{ level: 'info', code: 'X', stage: 'launch', message: 'a launch row' }], { file: typed });
  assert.equal((await run(['ae', 'ingest', 'export.json', '-o', 'work/typed.aeir.json'], dir, env(dir))).code, 1);
  assert.ok(items(dir).some((i) => i.stage === 'launch'));
});

test('L-69: reached replaces the stage table, and the command\'s own stage is one it can have stopped short of', () => {
  const row = (stage: string, code = 'X'): ReportItem => ({ level: 'info', code, stage, message: stage });
  const old = [row('figma'), row('import'), row('plan'), row('fonts')];
  const error: ReportItem = { level: 'error', code: 'Y', stage: 'figma', message: 'dump' };
  assert.deepEqual(mergeReport(old, 'import', [error], ['figma']).map((i) => i.stage), ['import', 'plan', 'fonts', 'figma']);
  assert.deepEqual(mergeReport(old, 'import', [error], []).map((i) => i.stage), ['import', 'plan', 'fonts', 'figma'], 'the stage of a row is reached by that row');
  assert.deepEqual(mergeReport(old, 'import', [row('import', 'Z')], []).map((i) => i.code), ['X', 'X', 'X', 'Z']);
});

test('control: a run that finishes owns its stages as the table says', () => {
  const row = (stage: string): ReportItem => ({ level: 'info', code: 'X', stage, message: stage });
  assert.deepEqual(mergeReport([row('figma'), row('import'), row('plan'), row('validate')], 'import', []).map((i) => i.stage), ['validate']);
  assert.deepEqual(mergeReport([row('plan'), row('validate'), row('fonts')], 'motion', [row('motion')]).map((i) => i.stage), ['plan', 'fonts', 'motion'], 'L-94: a run\'s plan rows come with what it holds, so the table does not name them');
});

test('L-69: a report on another document drops the rows of the last one from report.md: an import\'s stay in that IR\'s own report, and aeb fonts doctor\'s come back by running it', async () => {
  const dir = await withExample();
  assert.ok(items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'));
  assert.equal((await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir))).code, 0);
  const doctored = stages(items(dir));
  assert.ok((doctored['fonts'] ?? 0) > 0, JSON.stringify(doctored));
  assert.equal((await run(['fonts', 'doctor', EXAMPLE_IR], dir, env(dir))).code, 0);
  assert.ok(!items(dir).some((i) => i.code === 'STROKE_DASH_APPROX'), 'a report names one document');
  const held = JSON.parse(readFileSync(path.join(dir, 'work/ui-card.aeir.json'), 'utf8')) as { report: ReportItem[] };
  assert.ok(held.report.some((i) => i.code === 'STROKE_DASH_APPROX'));
  assert.ok(!held.report.some((i) => i.stage === 'fonts'), 'nothing writes aeb fonts doctor\'s rows into the IR');
  assert.equal((await run(['fonts', 'doctor', 'work/ui-card.aeir.json'], dir, env(dir))).code, 0);
  assert.equal(stages(items(dir))['fonts'], doctored['fonts'], 'they come back by running it');
});

test('report.json stays a list of ReportItem: the document is on report.md\'s third line and nowhere else', async () => {
  const dir = await withExample();
  await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir));
  await run(['build', 'ae', EXAMPLE_IR, '-o', 'handoff/example-01'], dir, env(dir));
  const parsed = JSON.parse(readFileSync(path.join(dir, 'work/report.json'), 'utf8')) as ReportItem[];
  assert.ok(Array.isArray(parsed));
  for (const i of parsed) assert.deepEqual(Object.keys(i).filter((k) => !['level', 'code', 'stage', 'message', 'at', 'data', 'fallback', 'evidence', 'calibration'].includes(k)), []);
});
