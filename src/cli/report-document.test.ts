// What a report holds and where it lands. Every document lands in work/, and reports merge by stage, so a motion run on one scene left
// report.md holding another scene's import rows: a loss that scene does not have. A report on a document says which one, and one on another
// document starts fresh. A failed aeb figma mcp --next on a folder that is not there left report.json and report.md in the working directory.
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ReportItem } from '../ir/index.ts';
import { writeReport } from './report.ts';
import { ROOT, run, tempDir } from './test-util.ts';

const UI_CARD = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'ui-card');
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
  assert.ok(!items(dir).some((i) => i.stage === 'import'));
  assert.match(md(dir), /^# aeb report\n\nDocument: `example\.aeir\.json`\n/);
  assert.doesNotMatch(md(dir), /fig:6:40/);
});

test('a refused motion run reports on its own document too: its error is not filed under the last import', async () => {
  const dir = await setup();
  writeFileSync(path.join(dir, 'bad.js'), readFileSync(EXAMPLE, 'utf8').replace("sel('Card')", "sel('No Such Layer')"));
  const r = await run(['motion', 'run', 'bad.js', '--scene', 'scene.aeir.json', '-o', 'work/bad.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1);
  assert.match(md(dir), /Document: `bad\.aeir\.json`/);
  assert.ok(!items(dir).some((i) => i.stage === 'import'));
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

test('control: a report.md from before the line merges as it did: nothing says it is another document', () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'work'));
  const row: ReportItem = { level: 'info', code: 'IMPORT_DRY_RUN', stage: 'import', message: 'old' };
  writeReport(path.join(dir, 'work'), 'import', [row]);
  const w = writeReport(path.join(dir, 'work'), 'motion', [], { file: path.join(dir, 'work', 'x.aeir.json') });
  assert.deepEqual(w.items, [row]);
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
