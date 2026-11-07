// A hint the tools print is pasted as it stands. `aeb figma mcp --next`, printed by an import and by two FLAG_NOT_SUPPORTED rows, has no
// dump directory and exits 2, and the raster hint needed a key and roots it never named. `aeb figma fetch --rasters` calls nothing.
// A path a shell would take apart prints quoted, so a folder with a space pastes too: those tests go through interactive zsh and bash,
// where history expansion and the word rules run, which /bin/sh -c does neither of.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import type { ReportItem } from '../ir/index.ts';
import { blank, decodePng, encodePng } from '../render/pixels.ts';
import { formatProblems } from '../ae/gate.ts';
import { LaunchError } from '../ae/launch.ts';
import { printable } from '../shared/lines.ts';
import { flagArg, PLAN_COMMAND, shellArg } from '../shared/shell.ts';
import { launchText, nextStep } from './ae.ts';
import { renderCommandsDoc, tableRows } from './docs.ts';
import { commandHelp, globalHelp } from './main.ts';
import { COMMANDS, type CommandSpec } from './commands.ts';
import { display } from './paths.ts';
import { nodeTooOldForFigma } from './system-ca.ts';
import { ROOT, run, tempDir, UNDICI_SKIP } from './test-util.ts';

const MOTION_DUMP = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'motion');
const REST = path.join(ROOT, 'test', 'fixtures', 'figma', 'rest', 'flutter_example_response.json');
const EXAMPLE = path.join(ROOT, 'test', 'fixtures', 'ir', 'motion-example.aeir.json');
const env = (dir: string): Record<string, string> => ({ HOME: path.join(dir, 'home'), AEB_HOME: path.join(dir, 'home', '.aeb') });
const rows = (dir: string, file: string): ReportItem[] => JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as ReportItem[];

/** Pastes a printed command: the words after `aeb`, placeholders filled in. */
const paste = (command: string, fill: Record<string, string> = {}): string[] => Object.entries(fill).reduce((c, [from, to]) => c.replaceAll(from, to), command).split(' ').slice(1);

/** A built bundle with a hand-written run.json and two frames from a preview, as phase1.test.ts does: nothing launches After Effects. */
async function fakeRun(): Promise<{ dir: string; ev: string }> {
  const dir = tempDir();
  cpSync(EXAMPLE, path.join(dir, 'y.aeir.json'));
  assert.equal((await run(['build', 'ae', 'y.aeir.json', '-o', 'handoff/y-01'], dir, env(dir))).code, 0);
  assert.equal((await run(['render', 'y.aeir.json', '-o', 'preview', '--frames', '0,5'], dir, env(dir))).code, 0);
  const manifest = JSON.parse(readFileSync(path.join(dir, 'handoff', 'y-01', 'manifest.json'), 'utf8')) as { buildId: string };
  const ev = path.join(dir, 'handoff', 'y-01', 'EVIDENCE');
  mkdirSync(ev, { recursive: true });
  const runJson = { app: { version: '26.5x89', buildNumber: 89, esVersion: '4.5.6', os: 'Macintosh OS 26.5.1/64' }, pref: { state: 'off', section: 'Main Pref Section' }, buildId: manifest.buildId, calibration: '26.5-mac', chunks: [], layers: {}, warnings: [], summary: { layers: 0, built: 0, failed: 0, skipped: 0, textLayers: 0, substitutedFonts: 0, presets: 0, presetFailures: 0, ms: 10 }, presets: [], easeArityAdjusted: [], commands: [], color: { workingSpaceBefore: 'sRGB', linearizeBefore: false, linearBlendingBefore: false, bpcBefore: 8 }, channel: 'file', projectPath: '/tmp/y.aep', frames: [{ n: 0, file: 'EVIDENCE/frame-0.png', written: true }, { n: 5, file: 'EVIDENCE/frame-5.png', written: true }] };
  writeFileSync(path.join(ev, 'run.json'), JSON.stringify(runJson));
  cpSync(path.join(dir, 'preview', 'frames', 'frame-0000.png'), path.join(ev, 'frame-0.png'));
  cpSync(path.join(dir, 'preview', 'frames', 'frame-0005.png'), path.join(ev, 'frame-5.png'));
  rmSync(path.join(dir, 'preview', 'frames', 'frame-0005.png'));
  return { dir, ev };
}

function halfDump(name = 'd'): string {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, name), { recursive: true });
  rmSync(path.join(dir, name, 'nodes-5.json'));
  return dir;
}

/** The shells a hint is pasted into. */
const SHELLS = [['/bin/zsh', '-f', '-i'], ['/bin/bash', '--norc', '--noprofile', '-i']].filter(([shell]) => existsSync(shell as string)) as [string, ...string[]][];
const NO_SHELL = process.platform === 'win32' || SHELLS.length === 0 ? 'no POSIX shell to split the words with' : false;

/** A REST nodes file over the layer budget of 10.18. */
function overBudget(dir: string, layers = 1100, paint: Record<string, unknown> = {}): void {
  const child = (i: number): unknown => ({ id: `2:${i}`, name: `R${i}`, type: 'RECTANGLE', visible: true, absoluteBoundingBox: { x: i % 40, y: 0, width: 4, height: 4 }, absoluteRenderBounds: { x: i % 40, y: 0, width: 4, height: 4 }, relativeTransform: [[1, 0, i % 40], [0, 1, 0]], size: { x: 4, y: 4 }, fills: [{ type: 'SOLID', color: { r: 1, g: 0, b: 0, a: 1 } }], strokes: [], effects: [] });
  const document = { id: '1:2', name: 'Big', type: 'FRAME', visible: true, absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 400 }, absoluteRenderBounds: { x: 0, y: 0, width: 400, height: 400 }, relativeTransform: [[1, 0, 0], [0, 1, 0]], size: { x: 400, y: 400 }, fills: [], strokes: [], effects: [], ...paint, children: Array.from({ length: layers }, (_, i) => child(i)) };
  writeFileSync(path.join(dir, 'big scene.json'), JSON.stringify({ name: 'f', lastModified: '', version: '1', nodes: { '1:2': { document } } }));
}

/** The words a real interactive shell makes of a printed command: what someone who pastes it runs. Each shell has to make the same ones. */
function shellWords(command: string): string[] {
  const made = SHELLS.map(([shell, ...args]) => {
    const home = tempDir('aeb-shell-');
    const file = path.join(home, 'words');
    const r = spawnSync(shell, args, { input: `printf '%s\\0' ${command} > ${file}\nexit\n`, encoding: 'utf8', env: { PATH: process.env['PATH'], HOME: home, HISTFILE: '/dev/null' } });
    assert.ok(existsSync(file), `${shell} would not run: ${command}\n${r.stderr}`);
    return readFileSync(file, 'utf8').split('\0').slice(0, -1);
  });
  for (const words of made.slice(1)) assert.deepEqual(words, made[0], command);
  return made[0] as string[];
}

test('an import of an unfinished dump prints a command that works when pasted, with the folder it was given', async () => {
  const dir = halfDump();
  const r = await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'work/x.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const command = /run (aeb figma mcp d --next) until it prints complete/.exec(r.stdout)?.[1];
  assert.ok(command !== undefined, r.stdout);
  const pasted = await run(paste(command), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.match(pasted.stderr, /save the JSON reply verbatim as d\/nodes-5\.json/);
});

test('a plain path prints as it stands, and one a shell would take apart prints in double quotes', () => {
  for (const plain of ['.', 'd', 'work/dump', '../a/b-01_c.d', '/private/var/folders/x/T/aeb-cli-1/d', 'a~1/b#2', 'a=b,c+d:e@f%g', 'Caf\u00e9/\u00dcn\u00ef']) assert.equal(shellArg(plain), plain);
  assert.equal(shellArg('my dump'), '"my dump"');
  assert.equal(shellArg('a;b'), '"a;b"');
  assert.equal(shellArg("it's"), '"it\'s"');
  assert.equal(shellArg('~a'), '"~a"');
  assert.equal(shellArg('a$b'), '"a\\$b"');
  assert.equal(shellArg('a`b'), '"a\\`b"');
  assert.equal(shellArg('a"b'), '"a\\"b"');
  assert.equal(shellArg('I1:2;3:4'), '"I1:2;3:4"', 'a Figma instance id is not a path, and a shell reads it the same way');
  // POSIX shells read ! inside double quotes, and cmd and PowerShell read no single quotes, so Windows keeps double ones
  assert.equal(shellArg('a!b'), path.sep === '/' ? "'a!b'" : '"a!b"', 'an interactive shell reads ! inside double quotes');
  assert.equal(shellArg("it's!"), path.sep === '/' ? "'it'\\''s!'" : '"it\'s!"');
  assert.equal(shellArg('=d'), '"=d"', 'zsh runs a command lookup on a word that starts with =');
  assert.equal(shellArg('a=~'), '"a=~"', 'bash expands ~ after =');
  assert.equal(shellArg('a:~b'), '"a:~b"', 'bash expands ~ after :');
  assert.equal(shellArg('a=b~c'), 'a=b~c', 'control: only right after');
  assert.equal(shellArg(''), '""', 'a word that is not there shifts the next one');
  assert.equal(shellArg('a\nb'), path.sep === '/' ? "$'a\\nb'" : '"a\nb"', 'a line ending goes out as ANSI-C quoting, not raw inside quotes');
  assert.equal(flagArg('keep', '-x'), '--keep=-x');
  assert.equal(flagArg('keep', ''), '--keep ""');
  assert.equal(flagArg('keep', 'a b'), '--keep "a b"');
  assert.equal(flagArg('keep', '-a b'), '--keep="-a b"');
});

test('a value holding a control character prints as $\'...\': one word that zsh and bash read back as the same bytes, and nothing printing folds', { skip: NO_SHELL }, () => {
  const values = ['a\nb', 'work/x\nnext: aeb ae clear-lock', 'a\rb', 'a\tb', 'esc\u001b[2K', 'sep\u2028x', "it's\n!", 'back\\slash\n', 'c1\u0085', '$HOME\n`x`'];
  for (const v of values) {
    const printed = shellArg(v);
    assert.equal(printable(printed), printed, `${JSON.stringify(v)}: printing changes nothing in it`);
    assert.doesNotMatch(printed, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
    assert.deepEqual(shellWords(`x ${printed}`), ['x', v], JSON.stringify(v));
  }
});

test('a launch refusal prints on one line, but a parse error keeps one line per problem, each folded', () => {
  const problems = [
    { file: 'b\rad.jsx', line: 1, column: 10, rule: 'non-ascii' as const, message: 'byte 0x01\r| forged' },
    { file: 'b\rad.jsx', line: 2, column: 0, rule: 'parse' as const, message: 'not ES3: Unexpected\ncharacter' },
  ];
  const parse = new LaunchError('SCRIPT_PARSE_ERROR', `refused before launch, nothing was sent to After Effects:\n${formatProblems(problems)}`);
  assert.deepEqual(launchText(parse).split('\n'), ['refused before launch, nothing was sent to After Effects:', 'b ad.jsx:1:10 non-ascii: byte 0x01 | forged', 'b ad.jsx:2:0 parse: not ES3: Unexpected character']);
  assert.equal(launchText(new LaunchError('LAUNCH_FAILED', 'the pin /x/Adobe After Effects\n2026.app is gone')), 'the pin /x/Adobe After Effects 2026.app is gone');
});

test('a relative path that starts with a dash keeps ./ wherever it prints, so it pastes as a path', () => {
  assert.equal(display('/w/-x.aeir.json', '/w'), './-x.aeir.json');
  assert.equal(display('/w/a/-x.aeir.json', '/w'), 'a/-x.aeir.json', 'control: a dash inside the path is no flag');
  assert.equal(display('/w/x.aeir.json', '/w'), 'x.aeir.json');
});

test('a dump folder a shell would take apart: the hint keeps it one word through a real shell, and it works', { skip: NO_SHELL }, async () => {
  // no tab: a line editor takes one as a keystroke, whatever quotes it sits in, so no printed word survives a paste of it
  const names = ['my dump', 'two  spaces', 'a$b', '$HOME', 'a`b', 'a"b', "it's", 'a\\b', 'a&b', 'a|b', 'a;b', 'a<b', 'a>b', 'a(b)', 'a*b', 'a?b', 'a[b]', 'a{b,c}', '#a', '~a', 'a!b', "it's!", '=d', 'a=~', 'a:~', 'a^b'];
  for (const name of names) {
    const dir = halfDump(name);
    const r = await run(['import', 'figma', name, '--source', 'mcp', '-o', 'work/x.aeir.json'], dir, env(dir));
    assert.equal(r.code, 1, r.stderr);
    const command = /run (aeb figma mcp .+ --next) until it prints complete/s.exec(r.stdout)?.[1] as string;
    assert.ok(command !== undefined, r.stdout);
    const words = shellWords(command);
    assert.deepEqual(words, ['aeb', 'figma', 'mcp', name, '--next']);
    const pasted = await run(words.slice(1), dir, env(dir));
    assert.equal(pasted.code, 0, `${name}: ${pasted.stderr}`);
    assert.ok(pasted.stderr.includes(`save the JSON reply verbatim as ${name}/nodes-5.json`), pasted.stderr);
  }
});

test('a dump folder that starts with a dash prints ./ in the hint, and the hint exits 0', { skip: NO_SHELL }, async () => {
  const dir = halfDump('-d');
  const r = await run(['import', 'figma', './-d', '--source', 'mcp', '-o', 'work/x.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const command = /run (aeb figma mcp .+ --next) until it prints complete/.exec(r.stdout)?.[1] as string;
  assert.equal(command, 'aeb figma mcp ./-d --next');
  const pasted = await run(shellWords(command).slice(1), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
});

test('next lines print ./ for an output that starts with a dash, and those paste', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  const imported = await run(['import', 'figma', 'd', '--source', 'mcp', '-o', './-x.aeir.json'], dir, env(dir));
  assert.equal(imported.code, 0, imported.stderr);
  const next = /next: (.+)$/m.exec(imported.stdout)?.[1] as string;
  assert.ok(next.startsWith('aeb fonts doctor ./-x.aeir.json && aeb validate ./-x.aeir.json'), next);
  for (const command of next.split(' && ').slice(0, 2)) assert.equal((await run(shellWords(command).slice(1), dir, env(dir))).code, 0, command);
  const built = await run(['build', 'ae', './-x.aeir.json', '-o', './-bundle'], dir, env(dir));
  assert.equal(built.code, 0, built.stderr);
  assert.ok(built.stdout.includes('then aeb evidence ingest ./-bundle'), built.stdout);
  const verified = await run(['motion', 'verify', ...shellWords('./-bundle')], dir, env(dir));
  assert.equal(verified.code, 1, `a bundle with no export yet, not CLI_USAGE: ${verified.stderr}`);
});

test('control: a plain dump folder prints no quotes, so every hint on one stays as it was', async () => {
  const dir = halfDump();
  const r = await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'work/x.aeir.json'], dir, env(dir));
  assert.match(r.stdout, /run aeb figma mcp d --next until it prints complete/);
});

test('the next lines of aeb figma mcp keep a folder with a space one word, and the last of them pastes', { skip: NO_SHELL }, async () => {
  const half = halfDump('my dump');
  const step = await run(['figma', 'mcp', 'my dump', '--next'], half, env(half));
  assert.equal(step.code, 0, step.stderr);
  assert.ok(step.stderr.includes('(or pass it to aeb figma mcp "my dump" --record <reply.json>)'), step.stderr);
  assert.ok(step.stderr.includes('then aeb figma mcp "my dump" --next;'), step.stderr);

  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'my dump'), { recursive: true });
  const done = await run(['figma', 'mcp', 'my dump', '--next'], dir, env(dir));
  assert.equal(done.code, 0, done.stderr);
  const command = /next: (aeb import figma .+ -o work\/<name>\.aeir\.json)/.exec(done.stdout)?.[1] as string;
  assert.ok(command !== undefined, done.stdout);
  const pasted = await run(shellWords(command.replace('<name>', 'x')).slice(1), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
});

test('a dump with no plan names its folder as one word in the plan command, and that command pastes', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'no plan'));
  const r = await run(['figma', 'mcp', path.join(dir, 'no plan'), '--next'], dir, env(dir));
  const command = /start with the plan op \((aeb figma mcp .+ --op plan --file-key <key> --roots <ids>)\)/.exec(r.stdout + r.stderr)?.[1] as string;
  assert.ok(command !== undefined, r.stdout + r.stderr);
  const pasted = await run(shellWords(command.replace('<key>', 'k').replace('<ids>', '1:2')).slice(1), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.match(pasted.stdout, /var AEB_ARGS = /);
});

test('import, motion run and build each print their next commands with an output folder that has a space, and those paste', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  const imported = await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'my work/x.aeir.json'], dir, env(dir));
  assert.equal(imported.code, 0, imported.stderr);
  const next = /next: (.+)$/m.exec(imported.stdout)?.[1] as string;
  const [doctor, validate, render] = next.split(' && ').map(shellWords);
  assert.deepEqual(doctor, ['aeb', 'fonts', 'doctor', 'my work/x.aeir.json']);
  assert.deepEqual(validate, ['aeb', 'validate', 'my work/x.aeir.json']);
  assert.deepEqual(render, ['aeb', 'render', 'my work/x.aeir.json', '-o', 'preview/', '--frames', '0']);
  assert.equal((await run((doctor as string[]).slice(1), dir, env(dir))).code, 0);
  assert.equal((await run((validate as string[]).slice(1), dir, env(dir))).code, 0);

  cpSync(EXAMPLE, path.join(dir, 'my work', 'scene.aeir.json'));
  writeFileSync(path.join(dir, 'm.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Hero').opacity.keys([[0, 0], [10, 100]]); });\n");
  const moved = await run(['motion', 'run', 'm.js', '--scene', 'my work/scene.aeir.json', '-o', 'my work/y.aeir.json'], dir, env(dir));
  assert.equal(moved.code, 0, moved.stderr);
  assert.ok(moved.stdout.includes('next: aeb render "my work/y.aeir.json" --every 5 --sheet --gif, read contact.png with fidelity.md, then aeb build ae "my work/y.aeir.json"'), moved.stdout);
  const built = await run(['build', 'ae', 'my work/y.aeir.json', '-o', 'hand off/y-01'], dir, env(dir));
  assert.equal(built.code, 0, built.stderr);
  assert.ok(built.stdout.includes('or aeb ae run "hand off/y-01", then aeb evidence ingest "hand off/y-01"'), built.stdout);
  // these are split and read, and never run: nothing here starts After Effects
  assert.deepEqual(shellWords(/ or (aeb ae run .+), then aeb evidence ingest/.exec(built.stdout)?.[1] as string), ['aeb', 'ae', 'run', 'hand off/y-01']);
});

test('the bundle a build made with keys and the verify of it name the bundle as one word', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  cpSync(EXAMPLE, path.join(dir, 'scene.aeir.json'));
  writeFileSync(path.join(dir, 'm.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Hero').opacity.keys([[0, 0], [10, 100]]); });\n");
  assert.equal((await run(['motion', 'run', 'm.js', '--scene', 'scene.aeir.json', '-o', 'y.aeir.json'], dir, env(dir))).code, 0);
  const built = await run(['build', 'ae', 'y.aeir.json', '-o', 'hand off/y-01'], dir, env(dir));
  assert.equal(built.code, 0, built.stderr);
  assert.ok(built.stdout.includes('then the ease gate: aeb ae run "hand off/y-01/aeb-export.jsx", then aeb motion verify "hand off/y-01"'), built.stdout);
  const command = /then aeb motion verify (.+)$/m.exec(built.stdout)?.[1] as string;
  const verified = await run(['motion', 'verify', ...shellWords(command)], dir, env(dir));
  assert.equal(verified.code, 1, 'no export yet');
  const hint = /\((aeb ae run .+)\)/.exec(verified.stdout + verified.stderr)?.[1] as string;
  assert.deepEqual(shellWords(hint), ['aeb', 'ae', 'run', 'hand off/y-01/aeb-export.jsx'], 'split and read, and never run');
});

test('the raster hint of an import keeps an instance id one word: a semicolon would end the printed command', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  const nodes = JSON.parse(readFileSync(REST, 'utf8')) as { document: { id: string } };
  nodes.document.id = 'I1:2;3:4';
  writeFileSync(path.join(dir, 'nodes.json'), JSON.stringify(nodes));
  const r = await run(['import', 'figma', 'nodes.json', '--source', 'rest', '-o', 'work/r.aeir.json', '--rasters'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const message = rows(dir, 'work/report.json').find((i) => i.code === 'FLAG_NOT_SUPPORTED')?.message ?? '';
  const command = /(aeb figma mcp <new-dump-dir> --op plan .+ --raster-ids <ids>),/.exec(message)?.[1] as string;
  assert.ok(command !== undefined, message);
  const words = shellWords(command.replace('<new-dump-dir>', 'd2').replace('<key>', 'k').replace('<ids>', '1:2'));
  assert.equal(words[words.indexOf('--roots') + 1], 'I1:2;3:4', command);
});

test('--rasters on a dump names what a new plan needs: the file key and the roots are this dump\'s, and the two things left are said', async () => {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  const r = await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'work/x.aeir.json', '--rasters'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const message = rows(dir, 'work/report.json').find((i) => i.code === 'FLAG_NOT_SUPPORTED')?.message ?? '';
  assert.doesNotMatch(message, /aeb figma fetch/);
  assert.match(message, /^--rasters: reference rasters are named when a dump is planned, in a new folder, since a saved reply belongs to its plan: /);
  assert.match(message, /, with the ids of the nodes to raster; the import reads whatever the dump holds; the flag changed nothing$/);
  const command = /(aeb figma mcp <new-dump-dir> --op plan --file-key \S+ --roots \S+ --raster-ids <ids>),/.exec(message)?.[1] as string;
  assert.ok(command !== undefined, message);
  const pasted = await run(paste(command, { '<new-dump-dir>': 'd2', '<ids>': '1:2' }), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.match(pasted.stdout, /var AEB_ARGS = .*"rasterIds":\["1:2"\]/);
});

test('--rasters and --fallback svg on a REST response have no dump to name, so they say <dump-dir>, and that form works once one is there', async () => {
  const dir = tempDir();
  const r = await run(['import', 'figma', REST, '--source', 'rest', '-o', 'work/r.aeir.json', '--fallback', 'svg', '--rasters'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const flagged = rows(dir, 'work/report.json').filter((i) => i.code === 'FLAG_NOT_SUPPORTED').map((i) => i.message);
  const fallback = flagged.find((m) => m.startsWith('--fallback svg')) as string;
  assert.match(fallback, /\(aeb figma mcp <dump-dir> --next --fallback svg\); the flag changed nothing$/);
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  const command = /\((aeb figma mcp <dump-dir> --next --fallback svg)\)/.exec(fallback)?.[1] as string;
  const pasted = await run(paste(command, { '<dump-dir>': 'd' }), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.ok(flagged.some((m) => /^--rasters: .*aeb figma mcp <new-dump-dir> --op plan/.test(m)), flagged.join('\n'));
});

test('aeb figma fetch --rasters is marked not built, in the table and the help, and nothing sends a reader to it', async () => {
  const row = tableRows(renderCommandsDoc()).find((l) => l.startsWith('| `aeb figma fetch`')) as string;
  assert.ok(row.includes('`--rasters` (not built)'), row);
  const help = await run(['figma', 'fetch', '--help'], tempDir(), {});
  assert.match(help.stdout, /--rasters\s+would also call GET \/v1\/images .* \[not built\]/);
});

test('the raster hint of a fetch on a URL pastes: the URL form printed the URL as the key and an empty --roots, which exits 2', { skip: UNDICI_SKIP }, async () => {
  const dir = tempDir();
  const key = 'CJPPf3LE3pSL703NxzaEV0';
  const r = await run(['figma', 'fetch', `https://www.figma.com/design/${key}/x?node-id=1-2`, '--rasters', '--dry-run'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const message = rows(dir, path.join('.aeb', 'fetch', 'report.json')).find((i) => i.code === 'FIGMA_RASTERS_DEFERRED')?.message ?? '';
  const command = /(aeb figma mcp <dump-dir> --op plan .+ --raster-ids <ids>)/.exec(message)?.[1] as string;
  assert.ok(command !== undefined, message);
  assert.ok(command.includes(`--file-key ${key} --roots 1:2`), command);
  const pasted = await run(paste(command, { '<dump-dir>': 'd', '<ids>': '1:2' }), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.match(pasted.stdout, /var AEB_ARGS = .*"rasterIds":\["1:2"\]/);
});

test('aeb ae run prints its next line with a bundle as one word, for the gate and for the evidence, and those paste', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  cpSync(EXAMPLE, path.join(dir, 'y.aeir.json'));
  assert.equal((await run(['build', 'ae', 'y.aeir.json', '-o', 'hand off/y-01'], dir, env(dir))).code, 0);
  const bundle = path.join(dir, 'hand off', 'y-01');
  const [gate, edited] = (nextStep(path.join(bundle, 'aeb-export.jsx'), bundle, dir) as string).split('\n') as [string, string];
  assert.equal(gate, 'next, on a bundle nobody touched: aeb motion verify "hand off/y-01"');
  assert.equal(edited, 'next, on a bundle a human edited: aeb ae ingest "hand off/y-01/EVIDENCE"/export-<nn>.aep -o work/y.ae.aeir.json', 'no export yet, so the number is a placeholder, outside the quotes');
  const pasted = await run(shellWords(gate.slice(gate.indexOf('aeb '))).slice(1), dir, env(dir));
  assert.equal(pasted.code, 1, `a bundle with no export yet, not CLI_USAGE: ${pasted.stderr}`);
  assert.match(pasted.stdout + pasted.stderr, /EXPORT_MISSING|no export-<nn>/);
  const evidence = nextStep(path.join(bundle, 'y.jsx'), bundle, dir) as string;
  assert.equal(evidence, 'next: aeb evidence ingest "hand off/y-01"');
  assert.deepEqual(shellWords(evidence.slice('next: '.length)), ['aeb', 'evidence', 'ingest', 'hand off/y-01']);
  assert.equal((await run(['build', 'ae', 'y.aeir.json', '-o', 'b-01'], dir, env(dir))).code, 0);
  assert.equal(nextStep(path.join(dir, 'b-01', 'b.jsx'), path.join(dir, 'b-01'), dir), 'next: aeb evidence ingest b-01', 'control: a plain folder prints as it stands');
  assert.equal(nextStep(path.join(dir, 'loose.jsx'), dir, dir), null, 'a loose script owes nothing');
});

test('a build made with --no-evidence-aep prints no aeb evidence ingest: it owes none, and its own row says the ingest will find none', async () => {
  const dir = tempDir();
  cpSync(EXAMPLE, path.join(dir, 'y.aeir.json'));
  const built = await run(['build', 'ae', 'y.aeir.json', '-o', 'noev-01', '--no-evidence-aep'], dir, env(dir));
  assert.equal(built.code, 0, built.stderr);
  assert.ok(built.stdout.includes('or aeb ae run noev-01\n'), built.stdout);
  assert.doesNotMatch(built.stdout, /aeb evidence ingest/);
  assert.equal(nextStep(path.join(dir, 'noev-01', 'noev.jsx'), path.join(dir, 'noev-01'), dir), null);
  assert.equal(nextStep(path.join(dir, 'noev-01', 'aeb-export.jsx'), path.join(dir, 'noev-01'), dir), 'next, on a bundle nobody touched: aeb motion verify noev-01\nnext, on a bundle a human edited: aeb ae ingest noev-01/EVIDENCE/export-<nn>.aep -o work/noev.ae.aeir.json', 'control: the exporter still owes its gate');
});

test('BUDGET_BLOCKED prints the two ways to those nodes filled in, and both parse when pasted', { skip: UNDICI_SKIP }, async () => {
  const dir = tempDir();
  const r = await run(['import', 'figma', 'https://www.figma.com/design/AbCdEfGhIjKlMnOp/x?node-id=1-2'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const message = rows(dir, path.join('work', 'report.json')).find((i) => i.code === 'BUDGET_BLOCKED')?.message ?? '';
  const fetchIt = /so run (aeb figma fetch \S+ --nodes \S+) or pass --fetch/.exec(message)?.[1] as string;
  assert.equal(fetchIt, 'aeb figma fetch AbCdEfGhIjKlMnOp --nodes 1:2', message);
  const planIt = /the MCP dump, (aeb figma mcp <dump-dir> --op plan --file-key \S+ --roots \S+)\)/.exec(message)?.[1] as string;
  assert.equal(planIt, 'aeb figma mcp <dump-dir> --op plan --file-key AbCdEfGhIjKlMnOp --roots 1:2', message);
  const fetched = await run(paste(fetchIt), dir, env(dir));
  assert.equal(fetched.code, 1, 'no token here, and that is the only thing wrong with it');
  assert.match(fetched.stdout + fetched.stderr, /FIGMA_TOKEN/);
  const planned = await run(paste(planIt, { '<dump-dir>': 'd2' }), dir, env(dir));
  assert.equal(planned.code, 0, planned.stderr);
  assert.match(planned.stdout, /var AEB_ARGS = /);
});

/** A dump with one node of a type the importer cannot build, for the svg fallback. */
function unbuildableDump(name = 'd'): { dir: string; id: string } {
  const dir = tempDir();
  const dump = path.join(dir, name);
  cpSync(MOTION_DUMP, dump, { recursive: true });
  for (const f of readdirSync(dump).filter((n) => n.startsWith('nodes-')).sort()) {
    const reply = JSON.parse(readFileSync(path.join(dump, f), 'utf8')) as { nodes?: { id: string; type: string }[] };
    const node = (reply.nodes ?? []).find((x) => x.type === 'RECTANGLE' || x.type === 'VECTOR' || x.type === 'ELLIPSE');
    if (node === undefined) continue;
    node.type = 'TABLE';
    writeFileSync(path.join(dump, f), JSON.stringify(reply));
    return { dir, id: node.id };
  }
  throw new Error('no leaf to change');
}

test('printed commands finding, L-98: a walk with --fallback svg prints that flag in both forms and in the next: import, and each asks what the first did', { skip: NO_SHELL }, async () => {
  const { dir, id } = unbuildableDump('my dump');
  const step = await run(['figma', 'mcp', 'my dump', '--next', '--fallback', 'svg'], dir, env(dir));
  assert.equal(step.code, 0, step.stderr);
  assert.ok(step.stderr.includes('(or pass it to aeb figma mcp "my dump" --record <reply.json> --fallback svg)'), step.stderr);
  assert.ok(step.stderr.includes('then aeb figma mcp "my dump" --next --fallback svg;'), step.stderr);
  const command = /then (aeb figma mcp .+ --next --fallback svg);/.exec(step.stderr)?.[1] as string;
  const pasted = await run(shellWords(command).slice(1), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.equal((pasted.stdout.split('\n')[0] ?? '').includes('"op":"svg"'), true, 'the printed step goes on asking for the svg');
  const plan = JSON.parse(readFileSync(path.join(dir, 'my dump', 'plan.json'), 'utf8')) as { fileKey: string; planHash: string; extractor: string };
  const reply = { aebDump: 1, extractor: plan.extractor, fileKey: plan.fileKey, planHash: plan.planHash, warnings: [], op: 'svg', ids: [id], svgs: [{ id, svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#ff0000"/></svg>' }] };
  writeFileSync(path.join(dir, 'reply.json'), JSON.stringify(reply));
  const done = await run(['figma', 'mcp', 'my dump', '--record', 'reply.json', '--fallback', 'svg'], dir, env(dir));
  assert.equal(done.code, 0, done.stderr);
  const next = /next: (aeb import figma .+)$/m.exec(done.stdout)?.[1] as string;
  assert.equal(next, 'aeb import figma "my dump" --source mcp -o work/<name>.aeir.json --fallback svg');
  const imported = await run(shellWords(next.replace('<name>', 'x')).slice(1), dir, env(dir));
  assert.equal(imported.code, 0, imported.stderr);
  assert.ok(!rows(dir, path.join('work', 'report.json')).some((i) => i.code === 'UNKNOWN_NODE_TYPE'), 'the node came in by its svg, as it was asked to');
});

test('printed commands finding, L-98: --variables and --plan-info stay on the step that printed them, a path with a space or a dash included', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  rmSync(path.join(dir, 'd', 'nodes-5.json'));
  writeFileSync(path.join(dir, 'who am i.json'), JSON.stringify({ plan: 'org', seat: 'full' }));
  const step = await run(['figma', 'mcp', 'd', '--next', '--variables', '--plan-info', 'who am i.json'], dir, env(dir));
  assert.equal(step.code, 0, step.stderr);
  assert.ok(step.stderr.includes('--record <reply.json> --variables --plan-info "who am i.json")'), step.stderr);
  const command = /then (aeb figma mcp d --next .+);/.exec(step.stderr)?.[1] as string;
  assert.equal(command, 'aeb figma mcp d --next --variables --plan-info "who am i.json"');
  const pasted = await run(shellWords(command).slice(1), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.match(pasted.stdout, /"variables":true/);
  writeFileSync(path.join(dir, '-who.json'), JSON.stringify({ plan: 'org', seat: 'full' }));
  const dashed = await run(['figma', 'mcp', 'd', '--next', '--plan-info=-who.json'], dir, env(dir));
  assert.equal(dashed.code, 0, dashed.stderr);
  assert.ok(dashed.stderr.includes('then aeb figma mcp d --next --plan-info=-who.json;'), dashed.stderr);
});

test('control: a walk with no such flag prints the two forms and the import as they were', async () => {
  const dir = halfDump();
  const step = await run(['figma', 'mcp', 'd', '--next'], dir, env(dir));
  assert.ok(step.stderr.includes('(or pass it to aeb figma mcp d --record <reply.json>), run aeb figma ledger --mcp +1, then aeb figma mcp d --next;'), step.stderr);
  const whole = tempDir();
  cpSync(MOTION_DUMP, path.join(whole, 'd'), { recursive: true });
  const done = await run(['figma', 'mcp', 'd', '--next'], whole, env(whole));
  assert.match(done.stdout, /next: aeb import figma d --source mcp -o work\/<name>\.aeir\.json$/m);
});

test('printed commands finding, L-98: the raster hint prints <key> for the stand-in, and the row stops asking for a key no flag takes', async () => {
  const dir = tempDir();
  const r = await run(['import', 'figma', REST, '--source', 'rest', '-o', 'work/r.aeir.json', '--rasters'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const held = rows(dir, 'work/report.json');
  const hint = held.find((i) => i.code === 'FLAG_NOT_SUPPORTED')?.message ?? '';
  assert.ok(hint.includes('--op plan --file-key <key> --roots 0:0 --raster-ids <ids>'), hint);
  const assumed = held.find((i) => i.code === 'FIGMA_FILE_KEY_ASSUMED')?.message ?? '';
  assert.doesNotMatch(assumed, /pass the key/);
  assert.match(assumed, /\.aeb\/cache\/figma\/<key>\//);
  const cached = path.join(dir, '.aeb', 'cache', 'figma', 'ABCDEFGHIJ', '123');
  mkdirSync(cached, { recursive: true });
  cpSync(REST, path.join(cached, 'nodes.json'));
  const known = await run(['import', 'figma', path.join(cached, 'nodes.json'), '--source', 'rest', '-o', 'c/r.aeir.json', '--rasters'], dir, env(dir));
  assert.equal(known.code, 0, known.stderr);
  const message = rows(dir, 'c/report.json').find((i) => i.code === 'FLAG_NOT_SUPPORTED')?.message ?? '';
  assert.ok(message.includes('--file-key ABCDEFGHIJ --roots 0:0'), `control: a key the file holds prints: ${message}`);
});

test('printed commands finding, L-98: aeb ls on a document with no meta answers the hint every sibling prints', async () => {
  const dir = tempDir();
  writeFileSync(path.join(dir, 'nometa.json'), JSON.stringify({ comps: [] }));
  const r = await run(['ls', 'nometa.json'], dir, env(dir));
  assert.equal(r.code, 2);
  assert.match(r.stderr, /INPUT_UNREADABLE: .*nometa\.json is not an aeir document; run aeb validate /);
  const fine = await run(['ls', EXAMPLE], dir, env(dir));
  assert.equal(fine.code, 0, 'control');
});

test('printed commands finding, L-98: NODE_TOO_OLD fills in the key and the ids argv holds, and keeps the placeholders where it holds none', () => {
  const said = (args: string[]): string => nodeTooOldForFigma(args, '20.11.0') as string;
  assert.ok(said(['figma', 'fetch', 'K123456789', '--nodes', '1:2']).includes('aeb figma mcp <dump-dir> --op plan --file-key K123456789 --roots 1:2)'));
  assert.ok(said(['figma', 'fetch', '--nodes=1-2,3:4', 'K123456789']).includes('--file-key K123456789 --roots 1:2,3:4)'));
  assert.ok(said(['import', 'figma', 'https://www.figma.com/design/K123456789/x?node-id=5-6', '--fetch']).includes('--file-key K123456789 --roots 5:6)'));
  assert.ok(said(['figma', 'fetch', 'K123456789']).includes(PLAN_COMMAND), 'no ids');
  assert.ok(said(['doctor', '--figma']).includes(PLAN_COMMAND), 'no key');
  assert.ok(said(['figma', 'fetch', 'K123456789', '--nodes', 'nonsense']).includes(PLAN_COMMAND), 'ids that do not parse');
});

test('printed commands finding, L-98: the banner of an ingest with no preview names the frames the row names', async () => {
  const { dir, ev } = await fakeRun();
  renameSync(path.join(dir, 'preview'), path.join(dir, 'elsewhere'));
  const r = await run(['evidence', 'ingest', 'handoff/y-01', '--timeout', '0'], dir, env(dir));
  assert.match(r.stderr, /aeb render <ir> -o preview\/<name> --frames 0,5 first/);
  assert.ok(existsSync(path.join(ev, 'report.json')));
});

test('printed commands finding, L-98: aeb evidence ingest takes no --resample, so it names what works instead, and those paste', { skip: NO_SHELL }, async () => {
  const { dir, ev } = await fakeRun();
  const frame = decodePng(new Uint8Array(readFileSync(path.join(ev, 'frame-0.png'))));
  const twice = blank(frame.width * 2, frame.height * 2);
  for (let y = 0; y < twice.height; y++) for (let x = 0; x < twice.width; x++) for (let c = 0; c < 4; c++) twice.data[(y * twice.width + x) * 4 + c] = frame.data[((y >> 1) * frame.width + (x >> 1)) * 4 + c] as number;
  writeFileSync(path.join(dir, 'ref 2x.png'), encodePng(twice));
  const r = await run(['evidence', 'ingest', 'handoff/y-01', '--timeout', '0', '--preview', 'none', '--figma', 'ref 2x.png'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const message = rows(dir, path.join('handoff', 'y-01', 'EVIDENCE', 'report.json')).find((i) => i.message.includes('the Figma reference is 2x'))?.message ?? '';
  assert.doesNotMatch(message, /, or --resample|or pass --resample/);
  const command = /(aeb verify <ir> --against figma .+ --resample)/.exec(message)?.[1] as string;
  assert.ok(command !== undefined, message);
  const words = shellWords(command.replace('<ir>', 'y.aeir.json'));
  const pasted = await run([...words.slice(1), '-o', 'v'], dir, env(dir));
  assert.notEqual(pasted.code, 2, pasted.stderr);
  assert.ok(existsSync(path.join(dir, 'v', 'compare.json')), `${pasted.stdout}${pasted.stderr}`);

  writeFileSync(path.join(dir, 'odd.png'), encodePng(blank(123, 77)));
  const odd = await run(['evidence', 'ingest', 'handoff/y-01', '--timeout', '0', '--preview', 'none', '--figma', 'odd.png'], dir, env(dir));
  assert.equal(odd.code, 1, odd.stderr);
  const offSize = rows(dir, path.join('handoff', 'y-01', 'EVIDENCE', 'report.json')).find((i) => i.code === 'COMPARE_SIZE_MISMATCH')?.message ?? '';
  assert.doesNotMatch(offSize, /or pass --resample/);
  assert.match(offSize, /aeb verify <ir> --against figma .*odd\.png --candidate .*frame-0\.png --resample/);

  writeFileSync(path.join(ev, 'frame-0.png'), encodePng(blank(40, 30)));
  const again = await run(['evidence', 'ingest', 'handoff/y-01', '--timeout', '0', '--preview', 'preview'], dir, env(dir));
  assert.equal(again.code, 1, again.stderr);
  const size = rows(dir, path.join('handoff', 'y-01', 'EVIDENCE', 'report.json')).find((i) => i.code === 'COMPARE_SIZE_MISMATCH')?.message ?? '';
  assert.doesNotMatch(size, /--resample/);
  assert.match(size, /render the preview again at the frame's size \(aeb render <ir> -o .+preview --frames 0\)/);
});

test('control: aeb verify --candidate keeps --resample in both messages, since it takes the flag', async () => {
  const { dir } = await fakeRun();
  writeFileSync(path.join(dir, 'small.png'), encodePng(blank(40, 30)));
  await run(['verify', 'y.aeir.json', '--against', 'figma', 'small.png', '--candidate', 'preview/frames/frame-0000.png', '-o', 'v'], dir, env(dir));
  assert.match(rows(dir, 'v/report.json').find((i) => i.code === 'COMPARE_SIZE_MISMATCH')?.message ?? '', /or pass --resample$/);
});

test('PLAN_FAILED names the input in a command that goes past the budget when pasted, a folder with a space included', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  overBudget(dir);
  const r = await run(['import', 'figma', 'big scene.json', '--source', 'rest', '--fps', '60', '--skip-hidden', '--json', '-o', 'my work/many.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const failed = rows(dir, path.join('my work', 'report.json')).find((i) => i.code === 'PLAN_FAILED')?.message ?? '';
  // the flags of the run go with it (L-81), since a paste with fewer imports with other values, and --json is how it prints, not what it imports
  assert.ok(failed.includes('(aeb import figma "big scene.json" -o "my work/many.aeir.json" --source rest --fps 60 --skip-hidden --force)'), failed);
  const command = /\((aeb import figma .+ --force)\)/.exec(failed)?.[1] as string;
  const pasted = await run(shellWords(command).slice(1), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  assert.ok(existsSync(path.join(dir, 'my work', 'many.aeir.json')));
  assert.equal((JSON.parse(readFileSync(path.join(dir, 'my work', 'many.aeir.json'), 'utf8')) as { comps: { fps: number }[] }).comps[0]?.fps, 60);
  // the paste has to reach After Effects: a document past the budget that no build takes is the loop L-96 closes
  const built = await run(['build', 'ae', 'my work/many.aeir.json', '-o', 'handoff/many-01'], dir, env(dir));
  assert.equal(built.code, 0, built.stdout + built.stderr);
  assert.ok(existsSync(path.join(dir, 'handoff', 'many-01', 'manifest.json')));
});

test('L-96: an import that went past the budget says so on the document, a motion pass keeps it, and no other document changes a byte', async () => {
  const dir = tempDir();
  overBudget(dir);
  const meta = (file: string): Record<string, unknown> => (JSON.parse(readFileSync(path.join(dir, file), 'utf8')) as { meta: Record<string, unknown> }).meta;
  assert.equal((await run(['import', 'figma', 'big scene.json', '--source', 'rest', '-o', 'work/x.aeir.json', '--force'], dir, env(dir))).code, 0);
  assert.equal(meta('work/x.aeir.json')['layerBudgetForced'], true);
  assert.equal((await run(['validate', 'work/x.aeir.json'], dir, env(dir))).code, 0, 'the schema takes it');
  writeFileSync(path.join(dir, 'm.js'), "import { motion } from 'aeb/motion';\nexport default motion('Big', ({ sel }) => { sel('R1').opacity.keys([[0, 0], [10, 100]]); });\n");
  assert.equal((await run(['motion', 'run', 'm.js', '--scene', 'work/x.aeir.json', '-o', 'work/y.aeir.json'], dir, env(dir))).code, 0);
  assert.equal(meta('work/y.aeir.json')['layerBudgetForced'], true);
  const built = await run(['build', 'ae', 'work/y.aeir.json', '-o', 'handoff/y-01'], dir, env(dir));
  assert.equal(built.code, 0, built.stdout + built.stderr);
  const output = JSON.parse(readFileSync(path.join(dir, 'work', 'y.aeir.json'), 'utf8')) as { meta: Record<string, unknown> };
  delete output.meta['layerBudgetForced'];
  writeFileSync(path.join(dir, 'work', 'unforced.aeir.json'), JSON.stringify(output));
  const refused = await run(['build', 'ae', 'work/unforced.aeir.json', '-o', 'handoff/u-01'], dir, env(dir));
  assert.equal(refused.code, 1, 'control: nothing forced this one');
  assert.match(refused.stdout, /above the refuse budget of 1000; split the document, or take layers out of the script \(re-import with --force takes a comp only where the import itself put it past the budget\)/, 'a motion pass keeps the source the flag belongs to, and says what the flag can reach');
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  assert.equal((await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'work/small.aeir.json', '--force'], dir, env(dir))).code, 0);
  assert.equal(meta('work/small.aeir.json')['layerBudgetForced'], undefined, 'control: --force under the budget is no force');
  assert.equal((await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'work/plain.aeir.json'], dir, env(dir))).code, 0);
  assert.equal(meta('work/plain.aeir.json')['layerBudgetForced'], undefined, 'control');
});

test('L-96: the force is the import\'s to record: a plan that went past the budget by itself is no force, and the refusal\'s --force then reaches the build', async () => {
  const dir = tempDir();
  const white = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1, a: 1 } }];
  overBudget(dir, 999, { fills: white, strokes: white, strokeWeight: 2, strokeAlign: 'INSIDE' });
  const plain = await run(['import', 'figma', 'big scene.json', '--source', 'rest', '-o', 'work/x.aeir.json'], dir, env(dir));
  assert.equal(plain.code, 0, plain.stderr);
  const doc = JSON.parse(readFileSync(path.join(dir, 'work', 'x.aeir.json'), 'utf8')) as { meta: Record<string, unknown>; comps: { layers: unknown[] }[] };
  assert.ok((doc.comps[0]?.layers.length ?? 0) > 1000, 'the frame\'s stroke became a layer of its own, past where the budget is judged');
  assert.equal(doc.meta['layerBudgetForced'], undefined);
  const refused = await run(['build', 'ae', 'work/x.aeir.json', '-o', 'handoff/x-01'], dir, env(dir));
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stdout, /or re-import with --force/);
  assert.equal((await run(['import', 'figma', 'big scene.json', '--source', 'rest', '-o', 'work/x.aeir.json', '--force'], dir, env(dir))).code, 0);
  const built = await run(['build', 'ae', 'work/x.aeir.json', '-o', 'handoff/x-01'], dir, env(dir));
  assert.equal(built.code, 0, built.stdout + built.stderr);
});

/** 1100 layers in each form. */
function bigSvg(dir: string): void {
  writeFileSync(path.join(dir, 'big.svg'), `<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100">${Array.from({ length: 1100 }, (_, i) => `<rect id="r${i}" x="${i % 50}" width="3" height="3" fill="#f00"/>`).join('')}</svg>`);
}

function bigLottie(dir: string): void {
  const ks = { o: { a: 0, k: 100 }, r: { a: 0, k: 0 }, p: { a: 0, k: [50, 50, 0] }, a: { a: 0, k: [0, 0, 0] }, s: { a: 0, k: [100, 100, 100] } };
  const shape = { ty: 'gr', it: [{ ty: 'rc', d: 1, s: { a: 0, k: [10, 10] }, p: { a: 0, k: [0, 0] }, r: { a: 0, k: 0 } }, { ty: 'fl', c: { a: 0, k: [1, 0, 0, 1] }, o: { a: 0, k: 100 } }, { ty: 'tr', p: { a: 0, k: [0, 0] }, a: { a: 0, k: [0, 0] }, s: { a: 0, k: [100, 100] }, r: { a: 0, k: 0 }, o: { a: 0, k: 100 } }] };
  writeFileSync(path.join(dir, 'big.json'), JSON.stringify({ v: '5.7.0', fr: 30, ip: 0, op: 30, w: 100, h: 100, ddd: 0, assets: [], layers: Array.from({ length: 1100 }, (_, i) => ({ ddd: 0, ind: i + 1, ty: 4, nm: `L${i}`, sr: 1, ks, ao: 0, shapes: [shape] })) }));
}

test('L-96: aeb import svg --force builds, and with no force the refusal names the flag the source has', async () => {
  const dir = tempDir();
  bigSvg(dir);
  assert.equal((await run(['import', 'svg', 'big.svg', '-o', 'sv/x.aeir.json', '--force'], dir, env(dir))).code, 0);
  const built = await run(['build', 'ae', 'sv/x.aeir.json', '-o', 'sv-01'], dir, env(dir));
  assert.equal(built.code, 0, built.stdout + built.stderr);
  const doc = JSON.parse(readFileSync(path.join(dir, 'sv', 'x.aeir.json'), 'utf8')) as { meta: Record<string, unknown> };
  delete doc.meta['layerBudgetForced'];
  writeFileSync(path.join(dir, 'sv', 'y.aeir.json'), JSON.stringify(doc));
  const refused = await run(['build', 'ae', 'sv/y.aeir.json', '-o', 'sv-02'], dir, env(dir));
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stdout, /above the refuse budget of 1000; split the document, or re-import with --force/);
});

test('L-96: aeb import lottie has no --force, so a build past the budget says split and names no flag, through a motion pass too', async () => {
  const dir = tempDir();
  bigLottie(dir);
  assert.equal((await run(['import', 'lottie', 'big.json', '-o', 'lo/x.aeir.json'], dir, env(dir))).code, 0);
  const refused = await run(['build', 'ae', 'lo/x.aeir.json', '-o', 'lo-01'], dir, env(dir));
  assert.equal(refused.code, 1, refused.stderr);
  assert.match(refused.stdout, /above the refuse budget of 1000; split the document$/m);
  const name = (JSON.parse(readFileSync(path.join(dir, 'lo', 'x.aeir.json'), 'utf8')) as { comps: { name: string; layers: { name: string }[] }[] }).comps[0] as { name: string; layers: { name: string }[] };
  writeFileSync(path.join(dir, 'm.js'), `import { motion } from 'aeb/motion';\nexport default motion(${JSON.stringify(name.name)}, ({ sel }) => { sel('L1').opacity.keys([[0, 0], [10, 100]]); });\n`);
  assert.equal((await run(['motion', 'run', 'm.js', '--scene', 'lo/x.aeir.json', '-o', 'lo/y.aeir.json'], dir, env(dir))).code, 0);
  const again = await run(['build', 'ae', 'lo/y.aeir.json', '-o', 'lo-02'], dir, env(dir));
  assert.equal(again.code, 1, again.stderr);
  assert.match(again.stdout, /above the refuse budget of 1000; split the document, or take layers out of the script$/m);
});

test('L-81, shell words: the flags of the run print as typed when a value starts with a dash or is empty, and go past the budget when pasted', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  overBudget(dir);
  const r = await run(['import', 'figma', 'big scene.json', '--source', 'rest', '--keep=-x', '-o', 'w/x.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const failed = rows(dir, path.join('w', 'report.json')).find((i) => i.code === 'PLAN_FAILED')?.message ?? '';
  assert.ok(failed.includes('--keep=-x --force)'), failed);
  assert.equal((await run(shellWords(/\((aeb import figma .+ --force)\)/.exec(failed)?.[1] as string).slice(1), dir, env(dir))).code, 0);
  const empty = await run(['import', 'figma', 'big scene.json', '--source', 'rest', '--keep', '', '-o', 'w2/x.aeir.json'], dir, env(dir));
  assert.equal(empty.code, 1, empty.stderr);
  const blank = rows(dir, path.join('w2', 'report.json')).find((i) => i.code === 'PLAN_FAILED')?.message ?? '';
  assert.ok(blank.includes('--keep "" --force)'), blank);
  assert.equal((await run(shellWords(/\((aeb import figma .+ --force)\)/.exec(blank)?.[1] as string).slice(1), dir, env(dir))).code, 0);
  const banged = await run(['import', 'figma', 'big scene.json', '--source', 'rest', '--keep', 'a!b', '-o', 'w3/x.aeir.json'], dir, env(dir));
  assert.equal(banged.code, 1, banged.stderr);
  const bang = rows(dir, path.join('w3', 'report.json')).find((i) => i.code === 'PLAN_FAILED')?.message ?? '';
  assert.ok(bang.includes("--keep 'a!b' --force)"), bang);
  assert.equal((await run(shellWords(/\((aeb import figma .+ --force)\)/.exec(bang)?.[1] as string).slice(1), dir, env(dir))).code, 0);
  renameSync(path.join(dir, 'big scene.json'), path.join(dir, '-big.json'));
  const dashed = await run(['import', 'figma', '--source', 'rest', '-o', 'w4/x.aeir.json', '--', '-big.json'], dir, env(dir));
  assert.equal(dashed.code, 1, dashed.stderr);
  const input = rows(dir, path.join('w4', 'report.json')).find((i) => i.code === 'PLAN_FAILED')?.message ?? '';
  assert.ok(input.includes('(aeb import figma ./-big.json -o w4/x.aeir.json'), input);
  assert.equal((await run(shellWords(/\((aeb import figma .+ --force)\)/.exec(input)?.[1] as string).slice(1), dir, env(dir))).code, 0);
});

test('L-89: a scene that fails its box check refuses with aeb validate on that scene, a space included, and the paste prints the row', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'my work'));
  const scene = JSON.parse(readFileSync(EXAMPLE, 'utf8')) as { comps: { layers: { name: string; transform: { position: { k: [number, number] } } }[] }[] };
  const fab = scene.comps.flatMap((c) => c.layers).find((l) => l.name === 'Fab') as { transform: { position: { k: [number, number] } } };
  fab.transform.position.k[0] += 40;
  writeFileSync(path.join(dir, 'my work', 'x.aeir.json'), JSON.stringify(scene));
  writeFileSync(path.join(dir, 's.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Fab').opacity.keys([[0, 0], [30, 100]]); });\n");
  const r = await run(['motion', 'run', 's.js', '--scene', 'my work/x.aeir.json', '-o', 'out/o.aeir.json'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const said = `${r.stdout}\n${r.stderr}`;
  assert.match(said, /MOTION_LINT_FAILED: 1 error\(s\) in the scene, before the script ran; first AABB_MISMATCH at .*: layer "Fab": comp-space box differs from Figma by 40\.000 px/);
  const command = /run (aeb validate .+)$/m.exec(said)?.[1] as string;
  assert.equal(command, 'aeb validate "my work/x.aeir.json"', said);
  assert.equal(existsSync(path.join(dir, 'out', 'o.aeir.json')), false);
  assert.ok(!rows(dir, 'out/report.json').some((i) => i.message.includes('<ir>')));
  const pasted = await run(shellWords(command).slice(1), dir, env(dir));
  assert.equal(pasted.code, 1, pasted.stderr);
  assert.match(`${pasted.stdout}${pasted.stderr}`, /AABB_MISMATCH/);
});

test('IR_INVALID names the document in aeb validate, a space included, and that exits on what it found, not on usage', { skip: NO_SHELL }, async () => {
  const dir = tempDir();
  const doc = JSON.parse(readFileSync(EXAMPLE, 'utf8')) as { comps: { height: number }[] };
  (doc.comps[0] as { height: number }).height = 0;
  mkdirSync(path.join(dir, 'my work'));
  writeFileSync(path.join(dir, 'my work', 'x.aeir.json'), JSON.stringify(doc));
  const r = await run(['build', 'ae', 'my work/x.aeir.json', '-o', 'handoff/x-01'], dir, env(dir));
  assert.equal(r.code, 1, r.stderr);
  const command = /run (aeb validate .+)$/m.exec(r.stdout)?.[1] as string;
  assert.equal(command, 'aeb validate "my work/x.aeir.json"', r.stdout);
  const pasted = await run(shellWords(command).slice(1), dir, env(dir));
  assert.equal(pasted.code, 1, pasted.stderr);
  assert.match(pasted.stdout, /IR_VALUE_RANGE \/comps\/0\/height/);
});

test('TRACK_UNBAKED names the document to bake and leaves -o to fill in, since one path twice is what -o refuses', async () => {
  const dir = tempDir();
  cpSync(EXAMPLE, path.join(dir, 'scene.aeir.json'));
  writeFileSync(path.join(dir, 'm.js'), "import { motion, spring } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Hero').position.spring({ from: [200, 400], to: [200, 188], at: 0, stiffness: 120, damping: 12 }); });\n");
  const moved = await run(['motion', 'run', 'm.js', '--scene', 'scene.aeir.json', '-o', 'a.aeir.json'], dir, env(dir));
  assert.equal(moved.code, 0, moved.stdout + moved.stderr);
  assert.equal((await run(['motion', 'unbake', 'a.aeir.json', '-o', 'u.aeir.json'], dir, env(dir))).code, 0);
  const unbaked = rows(dir, 'report.json').find((i) => i.code === 'TRACK_UNBAKED')?.message ?? '';
  const command = /run (aeb motion bake .+)$/.exec(unbaked)?.[1] as string;
  assert.equal(command, 'aeb motion bake u.aeir.json -o <ir>', unbaked);
  const pasted = await run(paste(command, { '<ir>': 'b.aeir.json' }), dir, env(dir));
  assert.equal(pasted.code, 0, pasted.stderr);
  const validated = await run(['validate', 'u.aeir.json'], dir, env(dir));
  assert.match(validated.stdout, /run aeb motion bake u\.aeir\.json -o <ir>/);
  const built = await run(['build', 'ae', 'u.aeir.json', '-o', 'handoff/u-01', '--json'], dir, env(dir));
  assert.equal(built.code, 0, built.stderr);
  assert.match(JSON.stringify((JSON.parse(built.stdout) as { report: ReportItem[] }).report), /run aeb motion bake u\.aeir\.json -o <ir>/);
});

test('no message tells a person to paste a bare aeb command that needs an argument', () => {
  const sources = readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const text = sources.map((f) => readFileSync(path.join(ROOT, 'src', f), 'utf8')).join('\n');
  for (const stale of ['aeb import figma --force', 'aeb import figma;', 'run aeb validate on it', 'run aeb validate`', 'aeb help mcp', 'or run aeb figma fetch)', 'MCP dump (aeb figma mcp)', 'dump, aeb figma mcp)', 'aeb figma fetch ... --ca-file', 'aeb import svg)', 'aeb fonts doctor)', 'run aeb motion bake`']) assert.ok(!text.includes(stale), stale);
});

test('a flag marked not built warns on a dry run too: the import\'s flag rows reach it', async () => {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  const r = await run(['import', 'figma', 'd', '--source', 'mcp', '--dry-run', '--rasters', '--outline-missing', '--hard-wrap'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  const held = rows(dir, path.join('work', 'report.json'));
  assert.deepEqual(held.filter((i) => i.level === 'warn').map((i) => [i.code, (i.data as { flag?: string } | undefined)?.flag]).sort(), [['FLAG_NOT_SUPPORTED', 'outline-missing'], ['FLAG_NOT_SUPPORTED', 'rasters'], ['HARD_WRAP_SKIPPED', undefined]].sort());
  assert.match(r.stderr, /3 warn/);
  const plain = await run(['import', 'figma', 'd', '--source', 'mcp', '--dry-run', '-o', 'c/x.aeir.json'], dir, env(dir));
  assert.equal(plain.code, 0, plain.stderr);
  assert.deepEqual(rows(dir, path.join('c', 'report.json')).filter((i) => i.level === 'warn' && /FLAG_NOT_SUPPORTED|HARD_WRAP_SKIPPED/.test(i.code)), [], 'control: no flag, no row');
});

test('aeb figma fetch --rasters warns on a dry run too, and with no token it sends nothing', { skip: UNDICI_SKIP }, async () => {
  const dir = tempDir();
  const r = await run(['figma', 'fetch', 'AbCdEfGhIjKlMnOp', '--nodes', '1:2', '--rasters', '--dry-run'], dir, env(dir));
  assert.equal(r.code, 0, r.stderr);
  assert.deepEqual(rows(dir, path.join('.aeb', 'fetch', 'report.json')).map((i) => i.code), ['FIGMA_DRY_RUN', 'FIGMA_RASTERS_DEFERRED']);
  assert.match(r.stdout, /spent: tier 1 0, tier 2 0, tier 3 0/);
});

test('the help says what a dry run sends and what --keep takes, and a selector of 7.2 is not what it names', () => {
  const help = (words: string): string => commandHelp(COMMANDS.find((c) => c.words.join(' ') === words) as CommandSpec);
  assert.match(help('figma fetch'), /--dry-run\s+print the requests and the budget they would spend; it sends the Tier 3 \/meta version check when a token is present and no --version pins it, and nothing else/);
  assert.match(help('import figma'), /--fetch\s+allow a REST fetch when the cache misses \[under --dry-run too: the fetch runs, spends its budget and writes the cache\]/);
  assert.match(help('import figma'), /--keep <names>\s+layer names or ids exempt from the no-paint skip \[comma-separated layer names, #<nodeId> or fig:<nodeId> ids exempt from the 10\.21 skip; no globs or role filters\]/);
  assert.match(help('figma mcp'), /writes: --record: the reply under its protocol name; --next and --record: report\.\*; otherwise nothing/);
});

test('the preamble says what a mark means, for a flag and for a row, and which commands write no report', () => {
  const doc = renderCommandsDoc();
  assert.doesNotMatch(doc, /does nothing yet/);
  assert.match(doc, /A row marked not built refuses the command, so its `--json` column gives the error envelope\. A flag marked not built either warns and changes nothing \(.*\) or refuses the command \(.*\)\./);
  assert.match(doc, /`aeb ae clear-lock`, `aeb ae pin`, `aeb figma mcp` without `--next` or `--record` or with `--next` on a folder that does not exist yet, and the not built command `aeb import figma-motion` have no output and write no report/);
  assert.match(globalHelp(), /aeb ae clear-lock, aeb ae pin, aeb figma mcp without --next or --record or with --next on a folder that does not exist yet, and the not built aeb import figma-motion have none, so they write no report/);
});

test('a not built row\'s --json is what --json prints', async () => {
  const dir = tempDir();
  const r = await run(['import', 'figma-motion', 'motion.json', '--json'], dir, env(dir));
  assert.equal(r.code, 2);
  assert.equal((JSON.parse(r.stdout) as { error: { code: string } }).error.code, 'NOT_IMPLEMENTED');
  assert.deepEqual(readdirSync(dir), []);
});

test('aeb figma mcp with no --next or --record writes no report, in a folder that is there as in one that is not', async () => {
  const dir = tempDir();
  mkdirSync(path.join(dir, 'there'));
  assert.equal((await run(['figma', 'mcp', 'there', '--file-key', 'k', '--roots', '1:2'], dir, env(dir))).code, 0);
  assert.deepEqual(readdirSync(path.join(dir, 'there')), []);
  assert.equal((await run(['figma', 'mcp', 'gone', '--file-key', 'k', '--roots', '1:2'], dir, env(dir))).code, 0);
  assert.equal(existsSync(path.join(dir, 'gone')), false);
});

test('control: --next walks the folder and reports in it', async () => {
  const dir = halfDump();
  writeFileSync(path.join(dir, 'd', 'report.md'), '');
  assert.equal((await run(['figma', 'mcp', 'd', '--next'], dir, env(dir))).code, 0);
  assert.ok(existsSync(path.join(dir, 'd', 'report.json')));
});

test('L-99: a dump hint keeps --fallback svg, a key is read from the first word and a cache folder, and a script path keeps no ./ in the document', async () => {
  const dir = tempDir();
  cpSync(MOTION_DUMP, path.join(dir, 'd'), { recursive: true });
  rmSync(path.join(dir, 'd', 'nodes-5.json'));
  const failed = await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'work/x.aeir.json', '--fallback', 'svg'], dir, env(dir));
  assert.equal(failed.code, 1);
  assert.match(failed.stdout + failed.stderr, /run aeb figma mcp d --next --fallback svg until it prints complete/);
  const plain = await run(['import', 'figma', 'd', '--source', 'mcp', '-o', 'work/x.aeir.json'], dir, env(dir));
  assert.match(plain.stdout + plain.stderr, /run aeb figma mcp d --next until it prints complete/, 'control: a run with no flag prints none');
  assert.match(nodeTooOldForFigma(['figma', 'fetch', '--seat', 'full', '--plan', 'professional', 'AbCdEf123456', '--nodes', '1:2'], '20.11.0') ?? '', /--file-key <key> --roots <ids>/);
  assert.match(nodeTooOldForFigma(['figma', 'fetch', 'AbCdEf123456', '--nodes', '1:2'], '20.11.0') ?? '', /--file-key AbCdEf123456 --roots 1:2/, 'control: the key in its place fills in');
  writeFileSync(path.join(dir, '-s.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Hero').opacity.keys([[0, 0], [10, 100]]); });\n");
  cpSync(path.join(ROOT, 'test', 'fixtures', 'ir', 'motion-example.aeir.json'), path.join(dir, 'home.aeir.json'));
  assert.equal((await run(['motion', 'run', './-s.js', '--scene', 'home.aeir.json', '-o', 'o.aeir.json'], dir, env(dir))).code, 0);
  assert.equal((JSON.parse(readFileSync(path.join(dir, 'o.aeir.json'), 'utf8')) as { meta: { source: { script: string } } }).meta.source.script, '-s.js');
});
