// What aeb motion run and the two read-only commands owe the next command and the reader of their output: images that still build
// from another folder, every warning on stdout, a line and a way out on a key past the end, and no files beside a committed scene.
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { AeirProject, Layer, ReportItem } from '../../src/ir/types.ts';
import { ROOT, run, tempDir } from '../../src/cli/test-util.ts';
import { EXAMPLE_JS, FIXTURE } from './api-util.ts';

const UI_CARD = path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', 'ui-card');
const ENTRANCE = path.join(ROOT, 'test', 'motion', 'ui-card-entrance.js');

const dirs: string[] = [];
const scratch = (): string => {
  const d = tempDir('aeb-motion-cli-');
  dirs.push(d);
  return d;
};
after(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

/** A folder with the section 7 scene and the example in it. */
function exampleDir(): string {
  const d = scratch();
  copyFileSync(FIXTURE, path.join(d, 'scene.aeir.json'));
  copyFileSync(EXAMPLE_JS, path.join(d, 'example.js'));
  return d;
}

const readDoc = (file: string): AeirProject => JSON.parse(readFileSync(file, 'utf8')) as AeirProject;
const readItems = (file: string): ReportItem[] => JSON.parse(readFileSync(file, 'utf8')) as ReportItem[];

test('aeb motion run into another folder: the UI Card image follows, and both aeb render and aeb build ae take the output', async () => {
  const d = scratch();
  const imported = await run(['import', 'figma', UI_CARD, '--source', 'mcp', '-o', 'scenes/ui-card.aeir.json'], d);
  assert.equal(imported.code, 0, imported.stderr);
  const sceneAsset = readDoc(path.join(d, 'scenes', 'ui-card.aeir.json')).assets[0]?.path as string;
  assert.ok(sceneAsset.startsWith('ui-card.assets/'), sceneAsset);

  const r = await run(['motion', 'run', ENTRANCE, '--scene', 'scenes/ui-card.aeir.json', '-o', 'out/e.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  assert.match(r.stdout, /copied the scene's images to out\/e\.assets/);
  const doc = readDoc(path.join(d, 'out', 'e.aeir.json'));
  const asset = doc.assets[0]?.path as string;
  assert.equal(asset, `e.assets/${path.basename(sceneAsset)}`, 'inside the output folder, so the build guard has nothing to refuse');
  assert.deepEqual(readFileSync(path.join(d, 'out', asset)), readFileSync(path.join(d, 'scenes', sceneAsset)));
  const unbaked = await run(['motion', 'unbake', 'out/e.aeir.json', '-o', 'back/u.aeir.json'], d);
  assert.equal(unbaked.code, 0, unbaked.stderr);
  assert.equal(readDoc(path.join(d, 'back', 'u.aeir.json')).assets[0]?.path, `u.assets/${path.basename(sceneAsset)}`, 'aeb motion unbake does the same');

  const rendered = await run(['render', 'out/e.aeir.json', '-o', 'preview', '--frames', '0', '--json'], d);
  assert.equal(rendered.code, 0, rendered.stderr);
  assert.ok(!readItems(path.join(d, 'preview', 'report.json')).some((i) => i.code === 'ASSET_MISSING'));

  const built = await run(['build', 'ae', 'out/e.aeir.json', '-o', 'handoff/e-01'], d);
  assert.equal(built.code, 0, built.stderr + built.stdout);
  assert.ok(!/ASSET_PATH_UNSAFE|ASSET_MISSING/.test(built.stdout + built.stderr));
  assert.ok(readdirSync(path.join(d, 'handoff', 'e-01', 'assets')).length > 0, 'the bundle carries the image, not a placeholder');
});

test('followAssets: beside the scene and under the output nothing is copied; one file is copied once and two of one name stay apart', async () => {
  const d = exampleDir();
  const scene = readDoc(path.join(d, 'scene.aeir.json'));
  const asset = (id: string, p: string): AeirProject['assets'][number] => ({ id, kind: 'image', path: p, sha256: '0'.repeat(64), mime: 'image/png' });
  scene.assets = [asset('a', 'one/same.png'), asset('b', 'two/same.png'), asset('c', 'one/same.png'), asset('d', 'gone/missing.png'), asset('e', 'keep/out/in.png')];
  mkdirSync(path.join(d, 'one'));
  mkdirSync(path.join(d, 'two'));
  mkdirSync(path.join(d, 'keep', 'out'), { recursive: true });
  writeFileSync(path.join(d, 'one', 'same.png'), 'first');
  writeFileSync(path.join(d, 'two', 'same.png'), 'second');
  writeFileSync(path.join(d, 'keep', 'out', 'in.png'), 'in');
  writeFileSync(path.join(d, 'scene.aeir.json'), JSON.stringify(scene));

  assert.equal((await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'beside.aeir.json'], d)).code, 0);
  assert.deepEqual(readDoc(path.join(d, 'beside.aeir.json')).assets.map((a) => a.path), scene.assets.map((a) => a.path));
  assert.equal(existsSync(path.join(d, 'beside.assets')), false);

  assert.equal((await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'keep/o.aeir.json'], d)).code, 0);
  assert.deepEqual(readDoc(path.join(d, 'keep', 'o.aeir.json')).assets.map((a) => a.path), ['o.assets/same.png', 'o.assets/same-2.png', 'o.assets/same.png', 'gone/missing.png', 'out/in.png']);
  assert.equal(readFileSync(path.join(d, 'keep', 'o.assets', 'same.png'), 'utf8'), 'first');
  assert.equal(readFileSync(path.join(d, 'keep', 'o.assets', 'same-2.png'), 'utf8'), 'second');
});

test('aeb motion run prints every warn row on stdout, code and message, and --json stays the document', async () => {
  const d = exampleDir();
  const r = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'home.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  const held = readDoc(path.join(d, 'scene.aeir.json')).report.length;
  const warns = readItems(path.join(d, 'report.json')).slice(held).filter((i) => i.level === 'warn');
  assert.ok(warns.length >= 4, JSON.stringify(warns.map((i) => i.code)));
  for (const w of warns) assert.ok(r.stdout.includes(`warn ${w.code}: ${w.message}`), w.message);
  assert.equal(r.stdout.match(/^warn PARENT_REBASE_ANIMATED: .*re-based at frame 18/gm)?.length, 4);
  const printed = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'home.aeir.json', '--json'], d);
  assert.equal((JSON.parse(printed.stdout) as AeirProject).id, readDoc(path.join(d, 'home.aeir.json')).id);
});

test('MOTION_KEY_PAST_END names the script line and the way out, stays a warn, and a shorter comp later in the script counts', async () => {
  const d = exampleDir();
  writeFileSync(path.join(d, 'past.js'), `import { motion, ease } from 'aeb/motion';
export default motion('Home', ({ comp, sel, selAll }) => {
  sel('Fab').opacity.keys([[0, 0], [70, 100]]);
  sel('Hero').position.from([0, 10], { relative: true }).to({ at: 50, dur: 30, ease: ease.outBack });
  selAll('Card/List/Item *').each((it, i) =>
    it.scale.keys([[0, [80, 80]], [61 + i, [100, 100]]]));
  sel('Menu').path(0).morphTo(sel('Close').path(0), { at: 60, dur: 12 });
  comp.duration(60);
});
`);
  const r = await run(['motion', 'run', 'past.js', '--scene', 'scene.aeir.json', '-o', 'past.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  const past = readItems(path.join(d, 'report.json')).filter((i) => i.code === 'MOTION_KEY_PAST_END');
  assert.ok(past.every((i) => i.level === 'warn'));
  const line = (name: string): number | undefined => (past.find((i) => i.message.includes(`"${name}"`))?.data as { line?: number } | undefined)?.line;
  assert.equal(line('Fab'), 3);
  assert.equal(line('Hero'), 4, 'Back on a position separates into x and y, both from one verb, or stays a joint track');
  assert.equal(line('Item 1'), 6);
  assert.equal(line('Menu'), 7);
  const fab = past.find((i) => i.message.includes('"Fab"')) as ReportItem;
  assert.equal(fab.message, '"Fab" /opacity: a key at frame 70 is past the end of comp Home: the comp ends at frame 60, lengthen it with comp.duration or end the keys there (line 3)');
  assert.ok(r.stdout.includes(`warn MOTION_KEY_PAST_END: ${fab.message}`));
  const fine = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'home.aeir.json'], d);
  assert.ok(!fine.stdout.includes('MOTION_KEY_PAST_END'), 'the example keys frame 60 of 60, which P2-21 allows');
});

test('aeb ls and aeb validate are read-only: no report beside the input, and --json keeps its payload', async () => {
  const d = exampleDir();
  const before = readdirSync(d).sort();
  for (const argv of [['ls', 'scene.aeir.json'], ['ls', 'scene.aeir.json', '--json'], ['validate', 'scene.aeir.json'], ['validate', 'scene.aeir.json', '--json']]) {
    const r = await run(argv, d);
    assert.equal(r.code, 0, r.stderr);
    assert.ok(!r.stderr.includes('report:'), r.stderr);
    if (argv.includes('--json')) assert.ok(JSON.parse(r.stdout) !== null);
  }
  assert.deepEqual(readdirSync(d).sort(), before);
  const broken = JSON.parse(readFileSync(path.join(d, 'scene.aeir.json'), 'utf8')) as Record<string, unknown>;
  delete broken['fonts'];
  writeFileSync(path.join(d, 'broken.aeir.json'), JSON.stringify(broken));
  const r = await run(['validate', 'broken.aeir.json'], d);
  assert.equal(r.code, 1, 'a failed validate still exits 1');
  assert.ok(r.stdout.length > 0, 'and prints what it found');
  assert.equal(existsSync(path.join(d, 'report.json')), false);
});

/** A scene with one image at `assetPath`, relative to work/, and a script that keys something. */
function imageScene(assetPath: string): string {
  const d = exampleDir();
  mkdirSync(path.join(d, 'work'));
  const scene = readDoc(path.join(d, 'scene.aeir.json'));
  scene.assets.push({ id: 'a', kind: 'image', path: assetPath, sha256: '0'.repeat(64), mime: 'image/png', w: 1, h: 1 });
  writeFileSync(path.join(d, 'work', 'scene.aeir.json'), JSON.stringify(scene));
  return d;
}

const IMAGE_SECRET = 'TOP SECRET not an image';

test('aeb motion run does not launder ASSET_PATH_UNSAFE: a path out of the scene, or a link out of it, never reaches the bundle', async () => {
  for (const kind of ['climb', 'link'] as const) {
    const d = imageScene(kind === 'climb' ? '../secret/id_rsa' : 'link.png');
    mkdirSync(path.join(d, 'secret'));
    writeFileSync(path.join(d, 'secret', 'id_rsa'), IMAGE_SECRET);
    if (kind === 'link') symlinkSync(path.join('..', 'secret', 'id_rsa'), path.join(d, 'work', 'link.png'));
    const r = await run(['motion', 'run', 'example.js', '--scene', 'work/scene.aeir.json', '-o', 'out/o/x.aeir.json'], d);
    assert.equal(r.code, 0, r.stderr);
    assert.equal(existsSync(path.join(d, 'out', 'o', 'x.assets')), false, kind);
    const b = await run(['build', 'ae', 'out/o/x.aeir.json', '-o', 'handoff/x-01'], d);
    assert.equal(b.code, 1, kind);
    const items = readItems(path.join(d, 'handoff', 'x-01', 'report.json'));
    assert.ok(items.some((i) => i.code === 'ASSET_PATH_UNSAFE'), kind);
    for (const f of existsSync(path.join(d, 'handoff', 'x-01', 'assets')) ? readdirSync(path.join(d, 'handoff', 'x-01', 'assets')) : []) {
      assert.doesNotMatch(readFileSync(path.join(d, 'handoff', 'x-01', 'assets', f), 'utf8'), /TOP SECRET/);
    }
  }
});

test('the asset copy cannot lose or overwrite anything: names that differ in case, a link at the destination, a folder for a file', async () => {
  const d = exampleDir();
  mkdirSync(path.join(d, 'work', 'a'), { recursive: true });
  mkdirSync(path.join(d, 'work', 'b'));
  writeFileSync(path.join(d, 'work', 'a', 'Logo.png'), 'AAAA');
  writeFileSync(path.join(d, 'work', 'b', 'logo.png'), 'BBBB');
  const scene = readDoc(path.join(d, 'scene.aeir.json'));
  const image = (id: string, p: string): AeirProject['assets'][number] => ({ id, kind: 'image', path: p, sha256: '0'.repeat(64), mime: 'image/png', w: 1, h: 1 });
  scene.assets.push(image('a', 'a/Logo.png'), image('b', 'b/logo.png'));
  writeFileSync(path.join(d, 'work', 'scene.aeir.json'), JSON.stringify(scene));
  // a link left where the first copy goes, naming something that must not change
  mkdirSync(path.join(d, 'victim'));
  writeFileSync(path.join(d, 'victim', 'notes.txt'), 'mine');
  mkdirSync(path.join(d, 'elsewhere', 'c.assets'), { recursive: true });
  symlinkSync(path.join('..', '..', 'victim', 'notes.txt'), path.join(d, 'elsewhere', 'c.assets', 'Logo.png'));
  const r = await run(['motion', 'run', 'example.js', '--scene', 'work/scene.aeir.json', '-o', 'elsewhere/c.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  const out = readDoc(path.join(d, 'elsewhere', 'c.aeir.json'));
  const paths = out.assets.map((a) => a.path);
  assert.notEqual(paths[0]?.toLowerCase(), paths[1]?.toLowerCase(), 'on APFS and NTFS these are one file');
  assert.deepEqual(paths.map((p) => readFileSync(path.join(d, 'elsewhere', p), 'utf8')), ['AAAA', 'BBBB']);
  assert.equal(readFileSync(path.join(d, 'victim', 'notes.txt'), 'utf8'), 'mine');
  assert.equal(lstatSync(path.join(d, 'elsewhere', 'c.assets', 'Logo.png')).isSymbolicLink(), false);

  const f = imageScene('folder.png');
  mkdirSync(path.join(f, 'work', 'folder.png'));
  const dir = await run(['motion', 'run', 'example.js', '--scene', 'work/scene.aeir.json', '-o', 'out/x.aeir.json'], f);
  assert.equal(dir.code, 2);
  assert.match(dir.stderr, /image asset a names folder\.png, which is not a file/);
});

test('-o cannot take the place of what the command reads: the script never, the scene only with --force', async () => {
  const d = exampleDir();
  const script = readFileSync(path.join(d, 'example.js'), 'utf8');
  const onScript = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'example.js'], d);
  assert.equal(onScript.code, 2);
  assert.match(onScript.stderr, /is the script/);
  assert.equal(readFileSync(path.join(d, 'example.js'), 'utf8'), script);
  const forced = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'example.js', '--force'], d);
  assert.equal(forced.code, 2, '--force never reaches the script');
  const before = readFileSync(path.join(d, 'scene.aeir.json'), 'utf8');
  const onScene = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', './scene.aeir.json'], d);
  assert.equal(onScene.code, 2);
  assert.match(onScene.stderr, /is the scene/);
  assert.equal(readFileSync(path.join(d, 'scene.aeir.json'), 'utf8'), before);
  assert.equal((await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'scene.aeir.json', '--force'], d)).code, 0);
  assert.notEqual(readFileSync(path.join(d, 'scene.aeir.json'), 'utf8'), before);
  const onInput = await run(['motion', 'unbake', 'scene.aeir.json', '-o', 'scene.aeir.json'], d);
  assert.equal(onInput.code, 2);
  assert.match(onInput.stderr, /is the input/);
});

test('a script run over its own output warns what it stacked, and a chain of different scripts does not', async () => {
  const d = exampleDir();
  writeFileSync(path.join(d, 'rig.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ comp }) => { comp.add.null('Rig'); });\n");
  assert.equal((await run(['motion', 'run', 'rig.js', '--scene', 'scene.aeir.json', '-o', 'a.aeir.json'], d)).code, 0);
  const again = await run(['motion', 'run', 'rig.js', '--scene', 'a.aeir.json', '-o', 'b.aeir.json'], d);
  assert.equal(again.code, 0, again.stderr);
  assert.match(again.stdout, /warn MOTION_SCENE_RERUN: --scene already holds what rig\.js wrote/);
  writeFileSync(path.join(d, 'other.js'), "import { motion } from 'aeb/motion';\nexport default motion('Spinner', ({ comp }) => { comp.add.null('n'); });\n");
  const chained = await run(['motion', 'run', 'other.js', '--scene', 'a.aeir.json', '-o', 'c.aeir.json'], d);
  assert.equal(chained.code, 0, chained.stderr);
  assert.doesNotMatch(chained.stdout, /MOTION_SCENE_RERUN/);
});

test('without -o the output name loses the script\'s extension; aeb diff writes nothing beside its inputs', async () => {
  const d = exampleDir();
  const r = await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(existsSync(path.join(d, 'work', 'example.aeir.json')), true);
  assert.equal((await run(['diff', 'scene.aeir.json', 'work/example.aeir.json'], d)).code, 0);
  assert.equal(existsSync(path.join(d, 'report.json')), false);
});

test('after aeb motion unbake: the build warns of the straight line, aeb motion bake and aeb motion run both bake it back', async () => {
  const d = exampleDir();
  assert.equal((await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'home.aeir.json'], d)).code, 0);
  assert.equal((await run(['motion', 'unbake', 'home.aeir.json', '-o', 'u.aeir.json'], d)).code, 0);
  const b = await run(['build', 'ae', 'u.aeir.json', '-o', 'handoff/u-01'], d);
  assert.equal(b.code, 0, b.stderr);
  assert.ok(readItems(path.join(d, 'handoff', 'u-01', 'report.json')).some((i) => i.code === 'TRACK_UNBAKED' && i.level === 'warn' && /aeb motion bake/.test(i.message)));
  const fab = (doc: AeirProject): { keys: unknown[]; baked?: unknown } => doc.comps[0]?.layers.find((l) => l.id === 'fig:12:40')?.transform.position as never;
  const was = fab(readDoc(path.join(d, 'home.aeir.json')));
  const baked = await run(['motion', 'bake', 'u.aeir.json', '-o', 'b.aeir.json'], d);
  assert.equal(baked.code, 0, baked.stderr);
  assert.deepEqual(fab(readDoc(path.join(d, 'b.aeir.json'))).keys.length, was.keys.length);
  assert.ok(fab(readDoc(path.join(d, 'b.aeir.json'))).baked);
  const b2 = await run(['build', 'ae', 'b.aeir.json', '-o', 'handoff/b-01'], d);
  assert.equal(b2.code, 0, b2.stderr);
  assert.equal(readItems(path.join(d, 'handoff', 'b-01', 'report.json')).some((i) => i.code === 'TRACK_UNBAKED'), false);
  writeFileSync(path.join(d, 'touch.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Hero').rotation.keys([[0, 0], [10, 5]]); });\n");
  assert.equal((await run(['motion', 'run', 'touch.js', '--scene', 'u.aeir.json', '-o', 't.aeir.json'], d)).code, 0);
  assert.equal(fab(readDoc(path.join(d, 't.aeir.json'))).keys.length, was.keys.length, 'the loop of 5.2 step 4: unbake, a script, and the rest bakes itself back');
});

/** A folder with the section 7 scene, Hero's static Position flagged separated and holding an expression (section 21 item 139). */
function separatedExpression(): string {
  const d = scratch();
  const scene = readDoc(FIXTURE);
  const hero = scene.comps[0]?.layers.find((l) => (l.figmaName ?? l.name) === 'Hero') as Layer;
  hero.ae.dimensionsSeparated = true;
  (hero.transform.position as { expression?: string }).expression = 'value + [10, 0]';
  writeFileSync(path.join(d, 's.aeir.json'), JSON.stringify(scene));
  return d;
}

test('aeb motion bake says a static Position flagged separated lost its expression, in the report and in the document it writes', async () => {
  const d = separatedExpression();
  const r = await run(['motion', 'bake', 's.aeir.json', '-o', 'b.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  const rows = readItems(path.join(d, 'report.json')).filter((i) => i.code === 'EXPRESSION_DROPPED');
  assert.equal(rows.length, 1);
  assert.equal(rows[0]?.level, 'warn');
  assert.equal(rows[0]?.stage, 'motion');
  assert.match(rows[0]?.at ?? '', /^\/comps\/0\/layers\/\d+\/transform\/position\/expression$/);
  assert.match(rows[0]?.message ?? '', /compiles to two 1D axes.*the document this bake writes does not hold it/);
  assert.match(r.stderr, /1 warn/);
  const baked = readFileSync(path.join(d, 'b.aeir.json'), 'utf8');
  assert.ok(!JSON.stringify(JSON.parse(baked).comps).includes('value + [10, 0]'), 'the loss the row is about');
  assert.equal(readDoc(path.join(d, 'b.aeir.json')).report.filter((i) => i.code === 'EXPRESSION_DROPPED').length, 1, 'and the document holds the row, as a run\'s does');
});

test('control: aeb motion unbake compiles nothing, so it keeps the expression and says nothing', async () => {
  const d = separatedExpression();
  const r = await run(['motion', 'unbake', 's.aeir.json', '-o', 'u.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(!readItems(path.join(d, 'report.json')).some((i) => i.code === 'EXPRESSION_DROPPED'));
  assert.ok(JSON.stringify(readDoc(path.join(d, 'u.aeir.json')).comps).includes('value + [10, 0]'));
});

test('control: aeb motion bake on a joint Position with an expression, or a flagged one with none, has no row to write', async () => {
  const d = separatedExpression();
  const scene = readDoc(path.join(d, 's.aeir.json'));
  const hero = scene.comps[0]?.layers.find((l) => (l.figmaName ?? l.name) === 'Hero') as Layer;
  hero.ae.dimensionsSeparated = false;
  writeFileSync(path.join(d, 'joint.aeir.json'), JSON.stringify(scene));
  hero.ae.dimensionsSeparated = true;
  delete (hero.transform.position as { expression?: string }).expression;
  writeFileSync(path.join(d, 'none.aeir.json'), JSON.stringify(scene));
  for (const name of ['joint', 'none']) {
    assert.equal((await run(['motion', 'bake', `${name}.aeir.json`, '-o', `${name}.b.aeir.json`], d)).code, 0);
    assert.ok(!readItems(path.join(d, 'report.json')).some((i) => i.code === 'EXPRESSION_DROPPED'), name);
  }
  assert.ok(JSON.stringify(readDoc(path.join(d, 'joint.b.aeir.json')).comps).includes('value + [10, 0]'), 'a joint Position takes the text');
});

test('a build that holds keys names the gate in its next line and in README-RUN; a cue at frame 0 is no warning', async () => {
  const d = exampleDir();
  assert.equal((await run(['motion', 'run', 'example.js', '--scene', 'scene.aeir.json', '-o', 'home.aeir.json'], d)).code, 0);
  const b = await run(['build', 'ae', 'home.aeir.json', '-o', 'handoff/home-01'], d);
  assert.equal(b.code, 0, b.stderr);
  assert.match(b.stdout, /then the ease gate: aeb ae run handoff\/home-01\/aeb-export\.jsx, then aeb motion verify handoff\/home-01/);
  assert.match(readFileSync(path.join(d, 'handoff', 'home-01', 'README-RUN.txt'), 'utf8'), /THE EASE GATE[\s\S]*aeb motion verify/);
  const moved = readItems(path.join(d, 'handoff', 'home-01', 'report.json')).filter((i) => i.code === 'MARKER_MOVED' && /intro/.test(i.message));
  assert.deepEqual(moved.map((i) => i.level), ['info'], 'frame 0 holds the identity marker, so section 7 own cue has nowhere else to go');
  const still = await run(['build', 'ae', 'scene.aeir.json', '-o', 'handoff/still-01'], d);
  assert.equal(still.code, 0, still.stderr);
  assert.ok(readFileSync(path.join(d, 'handoff', 'still-01', 'README-RUN.txt'), 'utf8').length > 0);
});

test('aeb ls says guide where a guide is meant, not hidden', async () => {
  const d = exampleDir();
  const r = await run(['ls', 'scene.aeir.json'], d);
  assert.equal(r.code, 0, r.stderr);
  const card = r.stdout.split('\n').find((l) => /\bCard\b/.test(l) && /group/.test(l));
  assert.match(card ?? '', /\bguide\b/);
  assert.doesNotMatch(card ?? '', /hidden/);
});

test('MOTION_CLIPPED_BY_COMP reaches the report: a slide out of a nested comp, in fidelity.md and on stdout', async () => {
  const d = exampleDir();
  // collapse off: a collapsed precomp is no window, and Spinner comes collapsed
  const scene = readDoc(path.join(d, 'scene.aeir.json'));
  for (const l of scene.comps[0]?.layers ?? []) if (l.kind === 'precomp' && l.name === 'Spinner') delete (l.ae as { collapse?: boolean }).collapse;
  writeFileSync(path.join(d, 'scene.aeir.json'), JSON.stringify(scene));
  writeFileSync(path.join(d, 'slide.js'), "import { motion } from 'aeb/motion';\nexport default motion('Home', ({ sel }) => { sel('Spinner/Spinner dot').position.keys([[0, [20, 20]], [10, [20, 90]], [20, [20, 20]]]); });\n");
  assert.equal((await run(['motion', 'run', 'slide.js', '--scene', 'scene.aeir.json', '-o', 'h.aeir.json'], d)).code, 0);
  const r = await run(['render', 'h.aeir.json', '--frames', '0', '-o', 'r'], d);
  assert.equal(r.code, 0, r.stderr);
  assert.ok(readItems(path.join(d, 'r', 'report.json')).some((i) => i.code === 'MOTION_CLIPPED_BY_COMP' && i.level === 'warn'));
  assert.match(readFileSync(path.join(d, 'r', 'fidelity.md'), 'utf8'), /Cut by a comp edge/);
});
