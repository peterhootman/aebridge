// Phase 1 runtime tests: the full static builder of ARCHITECTURE 6.2 and the conventions of section 10, executed in
// node:vm against test/runtime/mock-ae.ts (after node scripts/build-runtime.mjs), on the fixture of phase1-fixture.ts.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MockAE } from './mock-ae.ts';
import { decodeChannel, installBundle, runBuild, type BundleOptions } from './bundle.ts';
import { phase1Fixture, SHA_GONE, SHA_HERO } from './phase1-fixture.ts';

type AnyRec = Record<string, any>;

const k = <T>(v: T): { k: T } => ({ k: v });

function build(opts: { mutate?: (ir: AnyRec) => void; version?: string; bundle?: BundleOptions; setup?: (ae: MockAE) => void } = {}) {
  const ae = new MockAE({ ...(opts.version ? { version: opts.version } : {}), fonts: ['Helvetica', 'Georgia'] });
  opts.setup?.(ae);
  const ir = phase1Fixture();
  opts.mutate?.(ir);
  const b = installBundle(ae, ir, opts.bundle ?? { omit: ['assets/img_' + SHA_GONE.slice(0, 16) + '.png'] });
  const run = runBuild(ae, b) as AnyRec;
  return { ae, b, run, ir };
}

// arrays made inside the vm context have no ES5 extras (deleted, like ExtendScript): copy them out first
const warns = (run: AnyRec): AnyRec[] => Array.from(run['warnings'] as ArrayLike<AnyRec>);
const codes = (run: AnyRec): string[] => Array.from(run['warnings'] as ArrayLike<AnyRec>, (w) => String(w['code']));
const plain = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const idx = (ae: MockAE, prefix: string, from = 0): number => ae.calls.findIndex((c, i) => i >= from && c.startsWith(prefix));
const markers = (comp: AnyRec): string[] => (comp['markerNode']['keys'] as AnyRec[]).map((x) => String(x['v']['comment']));

function node(root: AnyRec, path: (string | number)[]): AnyRec {
  let n = root;
  for (const p of path) {
    const kids = n['children'] as AnyRec[];
    n = typeof p === 'number' ? kids[p - 1]! : kids.find((c) => c['mn'] === p || c['name'] === p)!;
    assert.ok(n, `no ${String(p)} under ${String(root['mn'])}`);
  }
  return n;
}

test('Phase 1 fixture: every layer kind builds, nothing fails, the evidence channel carries run.json', () => {
  const { ae, b, run } = build();
  assert.deepEqual(ae.violations, []);
  assert.equal(ae.undoDepth, 0);
  const s = run['summary'];
  assert.equal(s['layers'], 16, JSON.stringify(run['warnings'], null, 1));
  assert.equal(s['failed'], 0, JSON.stringify(run['warnings'], null, 1));
  assert.equal(s['built'], 16);
  assert.equal(s['skipped'], 0);
  assert.equal(s['presets'], 2);
  assert.equal(s['presetFailures'], 0);
  const main = ae.comps().find((c) => c.name === 'Card frame')!;
  assert.deepEqual(main.layerList.map((l) => l.name), ['Title', '▨ Mask', 'Masked A', 'Masked B', '» hero crop', 'hero', 'gone', 'cropped by mask',
    'Card solid', 'Background blur', 'Shapes', 'Badge', 'Null 1', '▽ Group', '■ BG']);
  const parsed = JSON.parse(decodeChannel(ae.saves[0]!.folders, 'run'));
  assert.deepEqual(parsed['summary'], plain(s));
  assert.equal(ae.saves[1]!.path, `${b.dir}/Phase1.aep`);
});

test('gradient presets: Type, Start and End before the apply, only the paint selected, the rest after, both comps', () => {
  const { ae, b, run } = build();
  const presets = run['presets'] as AnyRec[];
  assert.deepEqual(plain(presets).map((p: AnyRec) => [p.token, p.item, p.n1 - p.n0, p.g1 - p.g0]), [['aeb:fig:1:60', 'gf1', 0, 0], ['aeb:fig:1:71', 'gs1', 0, 0]]);
  assert.deepEqual(ae.presetLog.map((p) => p.landed), ['paint', 'paint']);
  const apply = idx(ae, 'applyPreset ');
  assert.ok(apply > 0);
  assert.ok(ae.calls[apply]!.startsWith(`applyPreset ${b.dir}/presets/`));
  // the preset's own Type, Start and End are written before it, the highlight and opacity after it
  assert.ok(idx(ae, 'setValue ADBE Vector Grad Type 2') < apply);
  assert.ok(idx(ae, 'setValue ADBE Vector Grad End Pt [50,0]') < apply);
  assert.ok(idx(ae, 'setValue ADBE Vector Grad HiLite Length 10') > apply);
  assert.ok(idx(ae, 'setValue ADBE Vector Fill Opacity 80') > apply);
  // the closed comp ignores Deselect All: the readback fails once, the comp opens in the viewer, the retry works
  const cmds = plain(run['commands']) as AnyRec[];
  assert.deepEqual(cmds[0], { id: 2004, verified: true, retriedInViewer: true, token: 'aeb:fig:1:60' });
  assert.ok(cmds.every((c) => c['verified'] === true));
  assert.ok(idx(ae, 'openInViewer Card frame') < apply);
  // the precomp's G-Stroke: its own comp is opened for its commands
  assert.ok(idx(ae, 'openInViewer Badge') > apply);
  assert.equal(codes(run).filter((c) => c === 'GRADIENT_PRESET_FAILED').length, 0);
});

for (const [kase, landed] of [['newLayer', 'a new shape layer'], ['newGroup', 'a new group']] as const) {
  test(`gradient preset failure (${kase}): the stray is removed, the paint disabled, a first-stop stand-in added, a needs-human marker`, () => {
    const { ae, run } = build({ setup: (m) => { m.forcePresetCase = kase; } });
    assert.equal(run['summary']['presetFailures'], 2);
    assert.equal(run['summary']['failed'], 0, JSON.stringify(run['warnings'], null, 1));
    const fails = warns(run).filter((w) => w['code'] === 'GRADIENT_PRESET_FAILED');
    assert.equal(fails.length, 2);
    assert.ok(String(fails[0]!['detail']).includes(landed), String(fails[0]!['detail']));
    const main = ae.comps().find((c) => c.name === 'Card frame')!;
    assert.equal(main.layerList.length, 15, 'the stray layer was removed');
    const shapes = main.layerList.find((l) => l.name === 'Shapes')!;
    const root = shapes.root.children.find((c) => c.mn === 'ADBE Root Vectors Group') as unknown as AnyRec;
    assert.equal(root['children'].length, 1, 'the stray group was removed');
    const items = node(root, [1, 'ADBE Vectors Group'])['children'] as AnyRec[];
    // the IR items keep their indexes; the stand-in comes after them
    assert.equal(items.length, 12);
    const gf = items[10] as AnyRec, standIn = items[11] as AnyRec;
    assert.equal(gf['mn'], 'ADBE Vector Graphic - G-Fill');
    assert.equal(gf['enabled'], false);
    assert.equal(standIn['mn'], 'ADBE Vector Graphic - Fill');
    assert.equal(standIn['name'], 'Gradient Fill 1 (first stop)');
    // first stop by position: pos 0 is the orange one; opacity 80 x the first alpha stop 0.5
    assert.deepEqual(node(standIn, ['ADBE Vector Fill Color'])['value'], [1, 0.5, 0, 1]);
    assert.equal(node(standIn, ['ADBE Vector Fill Opacity'])['value'], 40);
    assert.ok(markers(main as unknown as AnyRec).some((m) => /^needs-human: apply presets\/.*\.ffx to Shapes \/ Gradient Fill 1/.test(m)));
    const badge = ae.comps().find((c) => c.name === 'Badge')!;
    const ring = badge.layerList[0]!.root.children.find((c) => c.mn === 'ADBE Root Vectors Group') as unknown as AnyRec;
    const ringItems = node(ring, [1, 'ADBE Vectors Group'])['children'] as AnyRec[];
    const ringStandIn = ringItems[ringItems.length - 1] as AnyRec;
    assert.equal(ringStandIn['mn'], 'ADBE Vector Graphic - Stroke', 'a G-Stroke gets a solid stroke stand-in');
    assert.equal(node(ringStandIn, ['ADBE Vector Stroke Width'])['value'], 4);
  });
}

test('gradient preset file missing from the bundle: no apply for that paint, the fallback runs', () => {
  const ae = new MockAE({ fonts: ['Helvetica'] });
  const b = installBundle(ae, phase1Fixture(), { omit: ['assets/img_' + SHA_GONE.slice(0, 16) + '.png'] });
  const preset = (b.doc['presets'] as AnyRec[])[0]!['file'] as string;
  ae.vfs.files.delete(`${b.dir}/${preset}`);
  const run = runBuild(ae, b) as AnyRec;
  assert.ok(warns(run).some((w) => w['code'] === 'ASSET_MISSING' && String(w['detail']).includes(preset)));
  assert.ok(warns(run).some((w) => w['code'] === 'GRADIENT_PRESET_FAILED' && String(w['detail']).includes(`${preset} is missing from the handoff folder`)));
  assert.equal(ae.presetLog.length, 1, 'only the paint whose file exists was applied');
  assert.equal(run['summary']['presetFailures'], 1);
  assert.equal(run['summary']['failed'], 0);
});

test('Deselect All that never takes effect: the deselect loop, COMMAND_UNVERIFIED, the preset still lands', () => {
  const { ae, run } = build({ setup: (m) => { m.commandsWork = false; } });
  assert.ok(codes(run).includes('COMMAND_UNVERIFIED'));
  const cmds = plain(run['commands']) as AnyRec[];
  assert.ok(cmds.some((c) => c['id'] === 2004 && c['verified'] === false && c['retriedInViewer'] === true));
  assert.deepEqual(ae.presetLog.map((p) => p.landed), ['paint', 'paint']);
  // the styles need their command: both are skipped with a marker
  assert.equal(codes(run).filter((c) => c === 'LAYER_STYLE_SKIPPED').length, 2);
});

test('layer styles: executeCommand(9000 + n) with one layer selected, readback, values by matchName, opacity scaled', () => {
  const { ae, run } = build();
  assert.ok(ae.calls.includes('executeCommand 9000'));
  assert.ok(ae.calls.includes('executeCommand 9001'));
  const shapes = ae.comps().find((c) => c.name === 'Card frame')!.layerList.find((l) => l.name === 'Shapes')!;
  const styles = shapes.root.children.find((c) => c.mn === 'ADBE Layer Styles') as unknown as AnyRec;
  const ds = node(styles, ['dropShadow/enabled']);
  assert.equal(ds['enabled'], true);
  // the test bundle's calibration entry carries styleShadowOpacityScale 1
  assert.equal(node(ds, ['dropShadow/opacity'])['value'], 0.3);
  assert.equal(node(ds, ['dropShadow/localLightingAngle'])['value'], 120);
  assert.equal(node(ds, ['dropShadow/useGlobalAngle'])['value'], 0);
  assert.equal(node(ds, ['dropShadow/blur'])['value'], 10);
  assert.deepEqual(node(ds, ['dropShadow/color'])['value'], [0, 0, 0, 1]);
  assert.equal(node(styles, ['innerShadow/enabled', 'innerShadow/chokeMatte'])['value'], 0);
  const styleCmds = (plain(run['commands']) as AnyRec[]).filter((c) => c['id'] >= 9000);
  assert.deepEqual(styleCmds.map((c) => [c['id'], c['verified'], c['token']]), [[9000, true, 'aeb:fig:1:60'], [9001, true, 'aeb:fig:1:60']]);
  assert.equal(codes(run).includes('LAYER_STYLE_SKIPPED'), false);
});

test('layer styles on an unmeasured target: skipped with LAYER_STYLE_SKIPPED and a needs-human marker, no command', () => {
  const { ae, run } = build({ version: '25.1x10' });
  assert.equal(run['calibration'], 'default');
  assert.equal(codes(run).filter((c) => c === 'LAYER_STYLE_SKIPPED').length, 2);
  assert.ok(!ae.calls.some((c) => /^executeCommand 900\d$/.test(c)));
  const main = ae.comps().find((c) => c.name === 'Card frame')! as unknown as AnyRec;
  assert.ok(markers(main).includes('needs-human: add the dropShadow layer style to Shapes'));
  // assumeDefaults silences the marker, the warning stays
  const quiet = build({ version: '25.1x10', bundle: { omit: ['assets/img_' + SHA_GONE.slice(0, 16) + '.png'], options: { assumeDefaults: true } } });
  assert.equal(codes(quiet.run).filter((c) => c === 'LAYER_STYLE_SKIPPED').length, 2);
  assert.ok(!markers(quiet.ae.comps().find((c) => c.name === 'Card frame')! as unknown as AnyRec).some((m) => m.includes('layer style')));
});

test('effects: Drop Shadow raw 0..255 opacity, Gaussian Blur, Motion Tile, Set Matte source index after the stack, raw effect', () => {
  const { ae, run } = build();
  assert.ok(ae.calls.includes('setValue ADBE Drop Shadow-0002 63.75'));
  assert.ok(ae.calls.includes('setValue ADBE Gaussian Blur 2-0003 1'));
  assert.ok(ae.calls.includes('setValue ADBE Tile-0001 [100,100]'));
  assert.ok(ae.calls.includes('setValue ADBE Tile-0004 200'));
  assert.ok(ae.calls.includes('setValue ADBE Set Matte3-0003 1'));
  assert.ok(ae.calls.includes('setValue ADBE 4ColorGradient-0002 [1,0,0,1]'));
  // Masked A is layer 3 once the stack is final; the index is written after the last layer exists
  const sm = idx(ae, 'setValue ADBE Set Matte3-0001');
  assert.equal(ae.calls[sm], 'setValue ADBE Set Matte3-0001 3');
  assert.ok(sm > idx(ae, 'addLayer text'));
  assert.equal(codes(run).includes('EFFECT_SKIPPED'), false);
});

test('track mattes: one matte shared by two consumers, the crop matte of an image, the matte switched off by AE', () => {
  const { ae } = build();
  const main = ae.comps().find((c) => c.name === 'Card frame')!;
  const by = (n: string) => main.layerList.find((l) => l.name === n)!;
  assert.equal(by('Masked A').trackMatteLayer, by('▨ Mask'));
  assert.equal(by('Masked B').trackMatteLayer, by('▨ Mask'));
  assert.equal(by('hero').trackMatteLayer, by('» hero crop'), 'crop.matteLayer used when L.matte is absent');
  assert.equal(by('▨ Mask').enabled, false);
  assert.ok(!ae.calls.some((c) => c.startsWith('setTrackMatte hero') && !c.endsWith('crop')));
});

test('footage: imported once, straight alpha, filed and named, IR scale written as given, a missing file is a placeholder', () => {
  const { ae, b, run } = build();
  const items = ae.footage();
  const hero = items.find((f) => f.name === 'hero.png')!;
  assert.equal(hero.kind, 'file');
  assert.equal(hero.mainSource['alphaMode'], ae.run('AlphaMode.STRAIGHT'));
  assert.equal(String((hero['parentFolder'] as AnyRec)['name']), 'Footage');
  assert.equal(hero.comment, 'aeb:ftg:hero');
  const crop = items.find((f) => f.name === 'crop.png')!;
  assert.equal(crop.mainSource['alphaMode'], ae.run('AlphaMode.PREMULTIPLIED'));
  const gone = items.find((f) => f.name === 'gone.png')!;
  assert.equal(gone.kind, 'placeholder');
  assert.ok(ae.calls.includes('importPlaceholder gone.png 64x64'));
  assert.equal(ae.calls.filter((c) => c.startsWith('importFile ')).length, 2);
  assert.ok(ae.calls.some((c) => c === `importFile ${b.dir}/assets/img_${SHA_HERO.slice(0, 16)}.png ${ae.run('ImportAsType.FOOTAGE')}`));
  assert.ok(warns(run).some((w) => w['code'] === 'ASSET_MISSING' && String(w['detail']).includes('gone.png')));
  const main = ae.comps().find((c) => c.name === 'Card frame')! as unknown as AnyRec;
  assert.ok(markers(main).some((m) => m.startsWith('needs-human: replace the placeholder under gone with gone.png')));
  // Scale = the IR's (the importer folded 100 * pixelScale / exportScale into it), never inferred from pixels
  assert.ok(ae.calls.includes('setValue ADBE Scale [50,50,100]'));
  assert.equal(codes(run).includes('FOOTAGE_SIZE_MISMATCH'), false);
  // the mask-cropped image: its own mask first, then the crop mask (ADD, footage pixel space)
  const masked = (main['layerList'] as AnyRec[]).find((l) => l['name'] === 'cropped by mask')!;
  const parade = (masked['root']['children'] as AnyRec[]).find((c) => c['mn'] === 'ADBE Mask Parade')!;
  assert.deepEqual(parade['children'].map((m: AnyRec) => [m['name'], m['extra']['inverted']]), [['Mask 1', true], ['crop', false]]);
  assert.equal(parade['children'][0]['extra']['maskMode'], ae.run('MaskMode.SUBTRACT'));
});

test('footage whose pixels differ from the IR reports FOOTAGE_SIZE_MISMATCH', () => {
  const { run } = build({ bundle: { omit: ['assets/img_' + SHA_GONE.slice(0, 16) + '.png'], assetText: (a) => (a.path.includes(SHA_HERO.slice(0, 16)) ? 'PNG 200 150 alpha' : `PNG ${a.w} ${a.h}`) } });
  const w = warns(run).filter((x) => x['code'] === 'FOOTAGE_SIZE_MISMATCH');
  assert.equal(w.length, 1);
  assert.match(String(w[0]!['detail']), /hero\.png imported at 200x150 px; the IR measured 400x300/);
});

test('solids: one item for the solid and the adjustment layer, filed into Solids, AE\'s own folder removed', () => {
  const { ae } = build();
  const solids = ae.footage().filter((f) => f.kind === 'solid');
  assert.equal(solids.length, 1);
  assert.equal(solids[0]!.name, 'Card solid');
  assert.deepEqual(solids[0]!.mainSource['color'], [0.2, 0.4, 0.6]);
  const folder = solids[0]!['parentFolder'] as AnyRec;
  assert.equal(folder['name'], 'Solids');
  assert.equal(String((folder['parentFolder'] as AnyRec)['name']), 'Card frame', 'the frame\'s Solids folder, not AE\'s');
  assert.ok(ae.calls.includes('removeFolder Solids'));
  const main = ae.comps().find((c) => c.name === 'Card frame')!;
  const adj = main.layerList.find((l) => l.name === 'Background blur')!;
  assert.equal(adj.adjustmentLayer, true);
  assert.equal(adj.source, solids[0]);
  assert.equal(main.layerList.find((l) => l.name === 'Card solid')!.source, solids[0]);
});

test('precomps, guide group handles and parents: the comp is added as a layer, setParentWithJump, flags', () => {
  const { ae } = build();
  const main = ae.comps().find((c) => c.name === 'Card frame')!;
  const badge = ae.comps().find((c) => c.name === 'Badge')!;
  const by = (n: string) => main.layerList.find((l) => l.name === n)!;
  assert.equal(by('Badge').source, badge);
  assert.equal(String((badge['parentFolder'] as AnyRec)['name']), 'Precomps');
  assert.equal(by('Shapes').parent, by('▽ Group'));
  assert.ok(ae.calls.includes('setParentWithJump Shapes ▽ Group'));
  const handle = by('▽ Group');
  assert.deepEqual([handle.guideLayer, handle.shy, handle.enabled, handle.label], [true, true, false, 5]);
  assert.equal(by('■ BG').locked, true);
  assert.equal(main.hideShyLayers, true);
  assert.equal(badge.hideShyLayers, true);
  assert.equal(by('Null 1').nullLayer, true);
  // CT is off on clip and isolation precomps (10.8), written only when the IR asks for it
  assert.equal(by('Badge')['collapseTransformation'], undefined);
  const ct = build({ mutate: (ir) => { ir['comps'][0]['layers'][11]['ae']['collapse'] = true; } });
  assert.equal(ct.ae.comps().find((c) => c.name === 'Card frame')!.layerList.find((l) => l.name === 'Badge')!['collapseTransformation'], true);
});

test('shape contents: every generator and operator, atomic group opacity, the IR order', () => {
  const { ae } = build();
  const shapes = ae.comps().find((c) => c.name === 'Card frame')!.layerList.find((l) => l.name === 'Shapes')!;
  const root = shapes.root.children.find((c) => c.mn === 'ADBE Root Vectors Group') as unknown as AnyRec;
  const g = node(root, [1]);
  assert.equal(node(g, ['ADBE Vector Transform Group', 'ADBE Vector Group Opacity'])['value'], 60);
  assert.deepEqual((node(g, ['ADBE Vectors Group'])['children'] as AnyRec[]).map((c) => c['mn']), [
    'ADBE Vector Shape - Rect', 'ADBE Vector Shape - Ellipse', 'ADBE Vector Shape - Star', 'ADBE Vector Shape - Group', 'ADBE Vector Filter - Merge',
    'ADBE Vector Filter - Trim', 'ADBE Vector Filter - RC', 'ADBE Vector Filter - Offset', 'ADBE Vector Filter - Repeater',
    'ADBE Vector Graphic - Stroke', 'ADBE Vector Graphic - G-Fill',
  ]);
  assert.ok(ae.calls.includes('setValue ADBE Vector Star Type 1'));
  assert.ok(ae.calls.includes('setValue ADBE Vector Merge Type 2'));
  assert.ok(ae.calls.includes('setValue ADBE Vector Repeater Opacity 2 50'));
  assert.ok(ae.calls.includes('setValue ADBE Vector RoundCorner Radius 8'));
});

test('text: a missing face keeps its PostScript name and reports FONT_SUBSTITUTED, run fonts too', () => {
  const { ae, run } = build();
  const rec = (run['layers'] as AnyRec)['aeb:fig:1:20'];
  assert.equal(rec['font']['status'], 'missing');
  assert.equal(rec['font']['isSubstitute'], true);
  assert.equal(rec['font']['name'], 'Inter-Regular');
  const subs = warns(run).filter((w) => w['code'] === 'FONT_SUBSTITUTED');
  assert.equal(subs.length, 2);
  assert.ok(String(subs[1]!['detail']).startsWith('run font Inter-Bold (characters 0 to 5) is missing'));
  assert.equal(run['summary']['substitutedFonts'], 1, 'counted once per layer');
  const title = ae.comps().find((c) => c.name === 'Card frame')!.layerList.find((l) => l.name === 'Title')!;
  const doc = ((title.root.children.find((c) => c.mn === 'ADBE Text Properties') as unknown as AnyRec)['children'][0]['value']) as AnyRec;
  assert.equal(doc['font'], 'Inter-Regular');
  assert.equal(doc['chars'][0]['font'], 'Inter-Bold');
});

test('conservative mode: box text is placed by the readback solve, the alignment members are not written', () => {
  const box = (ir: AnyRec) => {
    const t = ir['comps'][0]['layers'][0];
    t['doc']['k']['box'] = { size: [200, 60], vAlign: 'TOP', firstBaselineFromTop: 22 };
    t['place'] = { target: { baseline: [40, 60] }, predicted: { firstBaselineFromTop: 22, lineCount: 1, aeFirstBaselineFromTop: 18, lineHeightPx: 30, contentHeight: 30, boxSafetyPx: 0 }, hardWrapped: false };
  };
  const cons = build({ version: '25.1x10', mutate: box });
  const title = cons.ae.comps().find((c) => c.name === 'Card frame')!.layerList.find((l) => l.name === 'Title')!;
  const doc = ((title.root.children.find((c) => c.mn === 'ADBE Text Properties') as unknown as AnyRec)['children'][0]['value']) as AnyRec;
  assert.equal(doc['boxFirstBaselineAlignmentMinimum'], 0, 'no pin on an unmeasured target');
  assert.ok(codes(cons.run).includes('TEXT_BASELINE_READBACK'));
  assert.ok(cons.ae.calls.includes('setValue ADBE Anchor Point [-100,-12,0]'), 'seeded from aeFirstBaselineFromTop');
  const measured = build({ mutate: box });
  const t2 = measured.ae.comps().find((c) => c.name === 'Card frame')!.layerList.find((l) => l.name === 'Title')!;
  const d2 = ((t2.root.children.find((c) => c.mn === 'ADBE Text Properties') as unknown as AnyRec)['children'][0]['value']) as AnyRec;
  assert.equal(d2['boxFirstBaselineAlignmentMinimum'], 22, 'pinned on 26.5-mac');
});

test('extra trees: an effect the typed model does not cover is added in order and its values set', () => {
  const { ae, run } = build({
    mutate: (ir) => {
      ir['comps'][0]['layers'][1]['extra'] = [{
        mn: 'ADBE Effect Parade',
        children: [{ mn: 'ADBE Tint', name: 'Extra tint', children: [{ mn: 'ADBE Tint-0003', type: 'OneD', value: 42 }, { mn: 'ADBE Tint-0004', type: 'NoValue' }] }],
      }];
    },
  });
  assert.equal(run['summary']['failed'], 0, JSON.stringify(run['warnings'], null, 1));
  const matte = ae.comps().find((c) => c.name === 'Card frame')!.layerList.find((l) => l.name === '▨ Mask')!;
  const fx = node(matte.root as unknown as AnyRec, ['ADBE Effect Parade', 1]);
  assert.equal(fx['name'], 'Extra tint');
  assert.equal(node(fx, ['ADBE Tint-0003'])['value'], 42);
});

test('anyProject: an existing folder of the same name is reused, not duplicated', () => {
  const ae = new MockAE({ fonts: ['Helvetica'] });
  const items = ae.project['items'] as AnyRec;
  items['addFolder']('Card frame');
  ae.project['dirty'] = true;
  const b = installBundle(ae, phase1Fixture(), { omit: ['assets/img_' + SHA_GONE.slice(0, 16) + '.png'], options: { anyProject: true } });
  const run = runBuild(ae, b) as AnyRec;
  assert.equal(run['summary']['failed'], 0);
  assert.equal(ae.folderItems().filter((f) => f.name === 'Card frame').length, 1);
});

test('exporter: reads back footage, solids, precomps, mattes, Set Matte tokens, layer styles and mask attributes', () => {
  const { ae, b } = build({ bundle: { omit: ['assets/img_' + SHA_GONE.slice(0, 16) + '.png'], exportConfig: { buildId: null, scope: 'full', full: true, channel: 'folders', groupAttrs: true } } });
  const before = ae.saves.length;
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  const doc = JSON.parse(decodeChannel(ae.saves[before]!.folders, 'export')) as AnyRec;
  assert.deepEqual(doc['comps'].map((c: AnyRec) => c['id']), ['fig:1:1', 'fig:1:70c']);
  const layers = doc['comps'][0]['layers'] as AnyRec[];
  const by = (t: string) => layers.find((l) => l['identity']['token'] === t)!;
  assert.deepEqual(by('aeb:fig:1:40')['source'], { kind: 'footage', name: 'hero.png', width: 400, height: 300 });
  assert.deepEqual(by('aeb:fig:1:40')['flags']['matte'], { source: 'aeb:fig:1:41', type: 'ALPHA' });
  assert.deepEqual(by('aeb:fig:1:50')['source'], { kind: 'solid', color: [0.2, 0.4, 0.6], width: 100, height: 50 });
  assert.equal(by('aeb:fig:1:51')['source']['kind'], 'adjustment');
  assert.deepEqual(by('aeb:fig:1:70')['source'], { kind: 'precomp', comp: 'fig:1:70c' });
  assert.equal(by('aeb:fig:1:80')['source']['kind'], 'null');
  assert.equal(by('aeb:fig:1:60')['flags']['parent'], 'aeb:fig:1:81');
  const props = by('aeb:fig:1:60')['props'];
  const sm = node(props, ['ADBE Effect Parade', 3]);
  assert.equal(sm['mn'], 'ADBE Set Matte3');
  assert.equal(node(sm, ['ADBE Set Matte3-0001'])['value'], 'aeb:fig:1:31', 'the Set Matte source as a token');
  const styles = node(props, ['ADBE Layer Styles']);
  assert.deepEqual(styles['children'].map((c: AnyRec) => c['mn']), ['dropShadow/enabled', 'innerShadow/enabled']);
  assert.equal(node(styles, ['dropShadow/enabled', 'dropShadow/distance'])['value'], 6);
  const atom = node(by('aeb:fig:1:43')['props'], ['ADBE Mask Parade', 1]);
  assert.deepEqual(atom['attrs'], { maskMode: 'SUBTRACT', inverted: true, locked: false });
  const gfill = node(props, ['ADBE Root Vectors Group', 1, 'ADBE Vectors Group', 11]);
  assert.equal(gfill['mn'], 'ADBE Vector Graphic - G-Fill');
  assert.equal(node(gfill, ['ADBE Vector Grad Type'])['value'], 2);
  assert.deepEqual(node(gfill, ['ADBE Vector Grad Colors']), { mn: 'ADBE Vector Grad Colors', type: 'NoValue', value: null }, 'stops: null (11.1)');
  // a config can leave them out, and they are on by default (P3-17)
  const plainDoc = (() => {
    const r = build({ bundle: { exportConfig: { buildId: null, scope: 'full', full: true, channel: 'folders', groupAttrs: false } } });
    const n = r.ae.saves.length;
    r.ae.runFile(`${r.b.dir}/aeb-export.jsx`);
    return JSON.parse(decodeChannel(r.ae.saves[n]!.folders, 'export')) as AnyRec;
  })();
  const atom2 = node(plainDoc['comps'][0]['layers'].find((l: AnyRec) => l['identity']['token'] === 'aeb:fig:1:43')['props'], ['ADBE Mask Parade', 1]);
  assert.equal(atom2['attrs'], undefined);
  const unsaid = (() => {
    const r = build();
    const n = r.ae.saves.length;
    r.ae.runFile(`${r.b.dir}/aeb-export.jsx`);
    return JSON.parse(decodeChannel(r.ae.saves[n]!.folders, 'export')) as AnyRec;
  })();
  const atom3 = node(unsaid['comps'][0]['layers'].find((l: AnyRec) => l['identity']['token'] === 'aeb:fig:1:43')['props'], ['ADBE Mask Parade', 1]);
  assert.deepEqual(atom3['attrs'], { maskMode: 'SUBTRACT', inverted: true, locked: false }, 'a config that says nothing sends them');
});

test('rollback after a failure removes footage and solid items too', () => {
  const { ae, run } = build({
    bundle: { omit: ['assets/img_' + SHA_GONE.slice(0, 16) + '.png'], options: { rollback: true } },
    mutate: (ir) => { ir['comps'][0]['layers'][2]['contents'][0]['items'].unshift({ kind: 'path', id: 'bad', name: 'Path 1', enabled: true, direction: 1, path: k({ ref: 'nope' }) }); },
  });
  assert.ok(codes(run).includes('ROLLBACK_BY_DELETE'));
  assert.deepEqual(ae.footage(), []);
  assert.deepEqual(ae.comps(), []);
});
