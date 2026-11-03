// Phase 2 build tests (docs/dev-notes/phase2-contracts.md, module build-motion): every keyed track of the IR reaches the
// BuildDoc with its `ae` block and expected.export.json holds it; a track the run could not write fails loudly; the spring
// marker, the source chain and motion-created layers; a bundle of the section 7 end state passes both gates; chunks hold
// on a dense stress document. The fixtures write IR by hand, so none of this needs the motion API (src/build/fixture-motion.ts).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AeKeyData, AeirProject, Animated, BakeInfo, BezierPath, Comp, ExportDoc, ExportLayer, Footage, Keyframe, Layer, Marker, PrecompLayer, PropertyGroup, RawProperty, ReportItem, ShapeGroup, ShapeLayer, SolidLayer, SourceInfo, TextDocument, TextLayer, Vec2 } from '../ir/types.ts';
import { lint } from '../ir/index.ts';
import { compileAe } from '../shared/index.ts';
import { walkTracks } from '../shared/compile.ts';
import { trackInfoOf } from '../ae/track-info.ts';
import { lookup } from '../ae/matchnames.ts';
import { qualifyPointer, toMatchPath } from '../ae/typed-map.ts';
import { compareExports, flattenProps, runBundle } from '../../test/fake-ae/index.ts';
import { astGate, BuildError, buildAe, chunk, resolveIncludes, toBuildDoc, unchunk } from './index.ts';
import { figmaSource, roundPath, springMarkers } from './build-doc.ts';
import { expectedExport, keyIssues } from './expected.ts';
import { textAnchor } from './leaves.ts';
import { phase1Fixture } from './fixture-phase1.ts';
import { trackSpeedUnit } from '../ae/track-info.ts';
import { bakedSpring, fullAnimator, keyEveryStatic, motionExampleDoc, stressDoc } from './fixture-motion.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const BUILD_ID = '01JBPH2B00000000000000000M';
const APP = '26.5x89';
const noPlan = { planIsolation: (): never[] => [], applyPlan: (d: AeirProject): AeirProject => d };
const compiled = (doc: AeirProject): AeirProject => compileAe(doc, { kindOf: trackInfoOf });
const sha = (x: unknown): string => createHash('sha256').update(JSON.stringify(x)).digest('hex');

type Track = { keys: (Keyframe<unknown> & { ae: AeKeyData })[]; authored?: unknown; baked?: unknown };

function tracksOf(layer: Layer): Map<string, Track> {
  const out = new Map<string, Track>();
  walkTracks(layer, (t, pointer) => out.set(pointer, t as unknown as Track));
  return out;
}

const layerNamed = (comp: Comp, name: string): Layer => {
  const l = comp.layers.find((x) => x.figmaName === name || x.name === name);
  assert.ok(l, `no layer ${name}`);
  return l;
};

/** A layer anywhere in the document: isolation moves a promoted group's children into its precomp. */
const anyLayer = (doc: { comps: Comp[] }, name: string): Layer => {
  const l = doc.comps.flatMap((c) => c.layers).find((x) => x.figmaName === name || x.name === name);
  assert.ok(l, `no layer ${name}`);
  return l;
};

function buildIn(doc: AeirProject, opts: Partial<Parameters<typeof buildAe>[1]> = {}, files: Record<string, Uint8Array> = {}): { out: string; result: ReturnType<typeof buildAe>; expected: ExportDoc } {
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-bm-'));
  const assetRoot = path.join(base, 'src');
  for (const [rel, bytes] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(assetRoot, rel)), { recursive: true });
    writeFileSync(path.join(assetRoot, rel), bytes);
  }
  mkdirSync(assetRoot, { recursive: true });
  const out = path.join(base, 'handoff', 'home-01');
  const result = buildAe(doc, { out, stateDir: path.join(base, '.aeb'), assetRoot, aeTarget: '26.5', buildId: BUILD_ID, ...opts });
  return { out, result, expected: JSON.parse(readFileSync(result.expected, 'utf8')) as ExportDoc };
}

/** One document with a key on every property the IR can hold: the Phase 1 fixture with every static field keyed. */
function everyKind(): { doc: AeirProject; files: Record<string, Uint8Array> } {
  const { doc, files } = phase1Fixture();
  const texts = doc.comps.flatMap((c) => c.layers).filter((l): l is TextLayer => l.kind === 'text');
  assert.ok(texts.length >= 2);
  (texts[0] as TextLayer).animators = [fullAnimator('percent', 1)];
  (texts[1] as TextLayer).animators = [fullAnimator('index', 2)];
  keyEveryStatic(doc);
  return { doc, files };
}

function keyedLeaves(props: PropertyGroup): Map<string, RawProperty> {
  const out = new Map<string, RawProperty>();
  for (const [p, { leaf }] of flattenProps(props)) if (leaf.keys) out.set(p, leaf);
  return out;
}

// ---------------------------------------------------------------- the source chain (P2-22)

test('figmaSource follows `from` through motion passes and stops at anything else', () => {
  const figma: SourceInfo = { kind: 'figma', fileKey: 'K', version: '7', nodeIds: [], access: 'mcp', transformSpace: 'parent' };
  const once: SourceInfo = { kind: 'motion', script: 'a.ts', base: 'd', from: figma };
  assert.equal(figmaSource(figma), figma);
  assert.equal(figmaSource(once), figma);
  assert.equal(figmaSource({ kind: 'motion', script: 'b.ts', base: 'd', from: once }), figma);
  assert.equal(figmaSource({ kind: 'motion', script: 'c.ts', base: 'd' }), null);
  assert.equal(figmaSource({ kind: 'motion', script: 'c.ts', base: 'd', from: { kind: 'svg', file: 'a.svg', sha256: 'x' } }), null);
});

test('a motion document keeps the Figma file key and version on the comp marker and on every layer marker', () => {
  const build = toBuildDoc(compiled(motionExampleDoc()), { buildId: BUILD_ID });
  const comp = build.comps[0] as Comp;
  assert.deepEqual(comp.markers[0]?.params, { fileKey: 'MOTIONEXAMPLE', version: '1', buildId: BUILD_ID });
  assert.equal(layerNamed(comp, 'List ctrl').markers[0]?.params?.['fileKey'], 'MOTIONEXAMPLE');
  assert.equal(layerNamed(comp, 'Hero').markers[0]?.params?.['nodeId'], '12:50');
});

test('an absolute script path stays out of the chunks; a relative one and the IR are left as they are', () => {
  const doc = motionExampleDoc();
  const figma = doc.meta.source.kind === 'motion' ? doc.meta.source.from : undefined;
  doc.meta.source = { kind: 'motion', script: '/Users/someone/work/motion/intro.ts', base: doc.id, from: { kind: 'motion', script: 'C:\\work\\first.ts', base: doc.id, ...(figma ? { from: figma } : {}) } };
  const made = doc.comps.flatMap((c) => c.layers).find((l) => l.createdBy) as Layer;
  (made.createdBy as { script: string }).script = '/Users/someone/work/motion/intro.ts';
  const relative = doc.comps.flatMap((c) => c.layers).filter((l) => l.createdBy)[1] as Layer;
  const work = compiled(doc);
  const build = toBuildDoc(work, { buildId: BUILD_ID });
  assert.ok(!JSON.stringify(build).includes('/Users/someone'), 'no builder path in the payload');
  assert.ok(!JSON.stringify(build).includes('C:\\\\work'), 'no builder path in the payload');
  const source = build.meta.source as Extract<SourceInfo, { kind: 'motion' }>;
  assert.equal(source.script, 'intro.ts');
  assert.equal((source.from as Extract<SourceInfo, { kind: 'motion' }>).script, 'first.ts');
  assert.equal(figmaSource(source)?.fileKey, 'MOTIONEXAMPLE');
  assert.equal(anyLayer(build, relative.name).createdBy?.script, 'test/motion/example.ts');
  assert.ok(JSON.stringify(work).includes('/Users/someone'), 'the IR, and so the snapshot, keeps it');
});

// ---------------------------------------------------------------- the spring marker (5.2 step 5, P2-23)

test('springMarkers names the parameters at baked.from, from authored, and only for a track still baked', () => {
  const layer = structuredClone(layerNamed(motionExampleDoc().comps[0] as Comp, 'Fab'));
  assert.deepEqual(springMarkers(layer), [{ t: 12, comment: `spring k=220 c=18 m=1 v=0 settle=${(layer.transform.position as { baked: { to: number } }).baked.to}` }]);
  const unbaked = layer.transform.position as { baked?: unknown };
  delete unbaked.baked;
  assert.deepEqual(springMarkers(layer), [], 'unbake keeps authored, drops baked and the dense keys');
  const other = bakedSpring([0, 0], [10, 10], 5, 100, 10) as { authored?: unknown; baked: unknown };
  other.authored = { kind: 'penner', name: 'outElastic' };
  layer.transform.scale = other as Animated<Vec2>;
  assert.deepEqual(springMarkers(layer), [], 'a bake that is not a spring has no spring parameters');
});

test('separated Position shares one spring between its axes and gives one marker; two springs give two, in frame order', () => {
  const layer = structuredClone(layerNamed(motionExampleDoc().comps[0] as Comp, 'Fab'));
  const spring = layer.transform.position as unknown as Animated<number>;
  layer.transform.position = { separated: true, x: spring, y: structuredClone(spring) };
  assert.equal(springMarkers(layer).length, 1);
  layer.transform.scale = bakedSpring([80, 80], [100, 100], 2, 300, 20);
  assert.deepEqual(springMarkers(layer).map((m) => m.t), [2, 12]);
});

test('two spring runs on one track give one marker each, from the runs; `unbaked` stays out of the BuildDoc', () => {
  const doc = motionExampleDoc();
  const layer = layerNamed(doc.comps[0] as Comp, 'Fab');
  const a = { kind: 'spring', mass: 1, stiffness: 220, damping: 18, velocity: 0, from: [0, 0], to: [1, 1], at: 12, settleFrame: 20 } as const;
  const b = { ...a, stiffness: 90, at: 30, settleFrame: 44 };
  const track = layer.transform.position as { baked: BakeInfo; authored: unknown };
  track.authored = a;
  track.baked = { kind: 'spring', from: 12, to: 44, everyFrame: 1, smooth: false, source: { keys: [], runs: [{ kind: 'spring', from: 12, to: 20, authored: a }, { kind: 'elastic', from: 22, to: 28, authored: { kind: 'penner', name: 'outElastic' } }, { kind: 'spring', from: 30, to: 44, authored: b }] } };
  assert.deepEqual(springMarkers(layer), [{ t: 12, comment: 'spring k=220 c=18 m=1 v=0 settle=20' }, { t: 30, comment: 'spring k=90 c=18 m=1 v=0 settle=44' }]);
  (track as { unbaked?: BakeInfo }).unbaked = track.baked;
  assert.ok(!JSON.stringify(toBuildDoc(doc)).includes('"unbaked"'));
});

test('the spring marker lands in Layer.markers and in expected, survives the strip of authored and stays out of the IR', () => {
  const doc = motionExampleDoc();
  const work = compiled(doc);
  const before = sha(work);
  const notes: ReportItem[] = [];
  const build = toBuildDoc(work, { buildId: BUILD_ID, notes });
  assert.equal(sha(work), before, 'toBuildDoc leaves its input alone');
  const fab = layerNamed(build.comps[0] as Comp, 'Fab');
  const marker = fab.markers.find((m) => m.comment.startsWith('spring '));
  assert.equal(marker?.t, 12);
  assert.match(marker?.comment ?? '', /^spring k=220 c=18 m=1 v=0 settle=\d+$/);
  assert.equal(tracksOf(fab).get('/transform/position')?.authored, undefined);
  assert.equal(layerNamed(work.comps[0] as Comp, 'Fab').markers.length, 0, 'the IR keeps no derived marker');
  const exported = expectedExport(build).comps[0]?.layers.find((l) => l.identity.name === 'Fab') as ExportLayer;
  const leaf = exported.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty;
  assert.ok((leaf.value as Marker[]).some((m) => m.comment === marker?.comment && m.t === 12 / 30));
});

test('a spring from frame 0 moves off the identity marker, an info note, not a warning; a human marker keeps its frame', () => {
  const doc = compiled(motionExampleDoc());
  const item = anyLayer(doc, 'Item 1');
  const spring = springMarkers(item)[0] as Marker;
  assert.equal(spring.t, 0);
  item.markers = [{ t: 1, comment: 'cut here' }];
  const notes: ReportItem[] = [];
  const build = toBuildDoc(doc, { buildId: BUILD_ID, notes });
  const markers = anyLayer(build, 'Item 1').markers;
  assert.deepEqual(markers.map((m) => [m.t, m.comment.split(' ')[0]]), [[0, 'aeb'], [1, 'cut'], [2, 'spring']]);
  const moved = notes.filter((n) => n.code === 'MARKER_MOVED' && n.at === item.id);
  assert.deepEqual(moved.map((n) => n.level), ['info']);
});

test('a marker in the IR with the same comment stands in for the derived one, so a rebuild never doubles it', () => {
  const doc = compiled(motionExampleDoc());
  const fab = layerNamed(doc.comps[0] as Comp, 'Fab');
  fab.markers = springMarkers(fab);
  const build = toBuildDoc(doc, { buildId: BUILD_ID });
  assert.equal(layerNamed(build.comps[0] as Comp, 'Fab').markers.filter((m) => m.comment.startsWith('spring ')).length, 1);
});

// ---------------------------------------------------------------- the section 7 end state

test('a bundle from the motion example IR passes scripts/es3-gate.mjs and the AST gate on every file and the resolved entry', () => {
  const { out, result } = buildIn(motionExampleDoc());
  assert.deepEqual(result.report.filter((i) => i.level === 'error'), []);
  const gate = spawnSync(process.execPath, [path.join(ROOT, 'scripts/es3-gate.mjs'), out], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(gate.status, 0, `${gate.stdout}${gate.stderr}`);
  assert.match(gate.stdout + gate.stderr, /0 problem\(s\)/);
  const jsx: string[] = [];
  const stack = [out];
  while (stack.length) {
    const d = stack.pop() as string;
    for (const f of readdirSync(d)) {
      const p = path.join(d, f);
      if (statSync(p).isDirectory()) stack.push(p);
      else if (f.endsWith('.jsx')) jsx.push(p);
    }
  }
  assert.ok(jsx.length >= 7, `${jsx.length} jsx files`);
  for (const f of jsx) assert.deepEqual(astGate(path.relative(out, f), { text: readFileSync(f, 'latin1') }).issues, [], f);
  const resolved = resolveIncludes(result.entry, (abs) => readFileSync(abs, 'latin1'));
  assert.deepEqual(astGate('home.jsx (resolved)', { text: resolved, kind: 'lib', maxBytes: 16 * 1024 * 1024 }).issues, []);
});

test('the motion example reaches the fake AE: no failed layer, no trap, the export equals expected.export.json', () => {
  const { out, expected, result } = buildIn(motionExampleDoc());
  const r = runBundle(out, { appVersion: APP });
  assert.deepEqual(Object.entries(r.run.layers).filter(([, l]) => l.failed), []);
  assert.deepEqual(r.calls.violations, []);
  assert.deepEqual(r.calls.internalErrors, []);
  assert.deepEqual(compareExports(r.export, expected), []);
  // every spring is on the timeline as dense LINEAR keys with its marker
  const comp = r.export.comps[0];
  const fab = comp?.layers.find((l) => l.identity.name === 'Fab') as ExportLayer;
  const pos = [...keyedLeaves(fab.props).values()].find((l) => l.mn === 'ADBE Position') as RawProperty;
  assert.ok((pos.keys as unknown[]).length > 10);
  const markers = (fab.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty).value as Marker[];
  assert.ok(markers.some((m) => m.comment.startsWith('spring k=220')), JSON.stringify(markers));
  assert.ok(existsSync(result.snapshot));
});

test('layers made by motion get their token, marker, label and comment from the id at build time; a solid is filed under Solids', () => {
  const { out, expected } = buildIn(motionExampleDoc());
  const comp = expected.comps[0] as ExportDoc['comps'][number];
  const ctrl = comp.layers.find((l) => l.identity.name === 'List ctrl') as ExportLayer;
  const dim = comp.layers.find((l) => l.identity.name === 'Dim') as ExportLayer;
  for (const [l, id] of [[ctrl, 'cl:01JBPH2C7R0000000000000000'], [dim, 'cl:01JBPH2C7R0000000000000001']] as const) {
    assert.equal(l.identity.token, `aeb:${id}`);
    assert.equal(l.flags.label, 6);
    const markers = (l.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty).value as Marker[];
    assert.deepEqual(markers[0]?.params, { id, nodeId: '', fileKey: 'MOTIONEXAMPLE', url: '' });
    assert.equal(markers[0]?.t, 0);
    assert.equal(markers[0]?.protected, true);
  }
  assert.deepEqual(ctrl.source, { kind: 'null' });
  assert.deepEqual(dim.source, { kind: 'solid', color: [0, 0, 0], width: 400, height: 800 });
  const r = runBundle(out, { appVersion: APP });
  const item = r.fake.project._items.find((i) => i.name === 'Dim');
  assert.ok(item, 'the solid exists');
  assert.equal(item.parentFolder.name, 'Solids');
  assert.equal(item.parentFolder.parentFolder.name, 'Home');
});

// ---------------------------------------------------------------- every key kind

test('every key kind reaches the BuildDoc byte-exact, and the chunks reassemble to the same bytes', () => {
  const { doc } = everyKind();
  const work = compiled(doc);
  const build = toBuildDoc(work, { buildId: BUILD_ID });
  const types = new Set<string>();
  let tracks = 0;
  for (const comp of work.comps) {
    const bc = build.comps.find((c) => c.id === comp.id) as Comp;
    comp.layers.forEach((layer, li) => {
      const want = tracksOf(layer);
      const got = tracksOf(bc.layers[li] as Layer);
      assert.deepEqual([...got.keys()], [...want.keys()], `tracks of ${layer.name}`);
      for (const [pointer, track] of want) {
        tracks++;
        const out = got.get(pointer) as Track;
        assert.equal(out.keys.length, track.keys.length, pointer);
        assert.equal(out.authored, undefined);
        assert.equal(out.baked, undefined);
        const row = /^\/(extra|effects\/\d+\/params)/.test(pointer) ? undefined : lookup((toMatchPath(qualifyPointer(layer as never, pointer)).at(-1) as string).replace(/:\d+$/, ''));
        if (row?.type) types.add(row.type);
        track.keys.forEach((k, i) => {
          const o = out.keys[i] as Track['keys'][number];
          assert.ok(k.ae, `${pointer} key ${i} has an ae block`);
          // the one thing that moves: a speed on an effect's Point param on a shape or text layer, in the unit AE draws it in (L-38)
          const unit = trackSpeedUnit(pointer, layer, comp.height);
          const ae = unit === 1 ? k.ae : { ...k.ae, easeIn: k.ae.easeIn.map((e) => ({ ...e, speed: e.speed / unit })), easeOut: k.ae.easeOut.map((e) => ({ ...e, speed: e.speed / unit })) };
          assert.equal(JSON.stringify(o.ae), JSON.stringify(ae), `${pointer} key ${i} ae`);
          assert.equal(o.t, k.t);
          assert.equal(o.hold, k.hold);
          const v = k.v && typeof k.v === 'object' && 'closed' in k.v ? roundPath(k.v as BezierPath) : k.v;
          assert.equal(JSON.stringify(o.v), JSON.stringify(v), `${pointer} key ${i} v`);
          for (const dropped of ['easeIn', 'easeOut', 'to', 'ti']) assert.equal(dropped in o, false, `${pointer} key ${i} ${dropped}`);
        });
      }
    });
  }
  assert.ok(tracks > 400, `${tracks} tracks`);
  assert.deepEqual([...types].sort(), ['Color', 'OneD', 'Shape', 'TextDocument', 'ThreeD', 'ThreeDSpatial', 'TwoD', 'TwoDSpatial']);
  const back = unchunk(chunk(build, { name: 'home' }));
  assert.equal(JSON.stringify(back.comps), JSON.stringify(build.comps));
  assert.deepEqual(keyIssues(build), []);
});

test('expected.export.json holds every keyed track of every comp, in AE-native units, eases included', () => {
  const { doc } = everyKind();
  const build = toBuildDoc(compiled(doc), { buildId: BUILD_ID });
  const expected = expectedExport(build);
  const comps = build.comps;
  assert.equal(expected.comps.length, comps.length);
  comps.forEach((comp, ci) => {
    comp.layers.forEach((layer, li) => {
      const keyed = keyedLeaves((expected.comps[ci] as ExportDoc['comps'][number]).layers[li]?.props as PropertyGroup);
      const tracks = tracksOf(layer);
      assert.equal(keyed.size, tracks.size, `${layer.name}: ${[...keyed.keys()].join(' ')} vs ${[...tracks.keys()].join(' ')}`);
      for (const [pointer, track] of tracks) {
        if (/^\/(extra|effects\/\d+\/params)/.test(pointer)) continue;
        const path_ = toMatchPath(qualifyPointer(layer as never, pointer)).join('/');
        const leaf = keyed.get(path_) as RawProperty;
        assert.ok(leaf, `${pointer} is ${path_}`);
        const fps = comp.fps;
        const scale = /Time Remapping/.test(path_) ? 1 / fps : /Drop Shadow-0002/.test(path_) ? 255 : 1;
        (leaf.keys as { t: number; ae: AeKeyData }[]).forEach((k, i) => {
          const ir = track.keys[i] as Track['keys'][number];
          assert.equal(k.t, ir.t / fps, `${pointer} t`);
          assert.equal(k.ae.interpIn, ir.ae.interpIn);
          assert.equal(k.ae.interpOut, ir.ae.interpOut);
          assert.deepEqual(k.ae.easeOut.map((e) => e.speed), ir.ae.easeOut.map((e) => e.speed * scale), `${pointer} speed`);
          assert.deepEqual(k.ae.easeIn.map((e) => e.influence), ir.ae.easeIn.map((e) => e.influence));
        });
      }
    });
  });
});

test('every key kind runs through the real runtime in the fake AE: no failed layer, no trap, no diff', () => {
  const { doc, files } = everyKind();
  const { out, expected, result } = buildIn(doc, { planner: noPlan }, files);
  assert.deepEqual(result.report.filter((i) => i.level === 'error'), []);
  const r = runBundle(out, { appVersion: APP });
  assert.deepEqual(Object.entries(r.run.layers).filter(([, l]) => l.failed), []);
  assert.deepEqual(r.calls.violations, []);
  assert.deepEqual(r.calls.internalErrors, []);
  assert.deepEqual(compareExports(r.export, expected), []);
  const count = (d: ExportDoc): number => d.comps.flatMap((c) => c.layers).reduce((n, l) => n + keyedLeaves(l.props).size, 0);
  assert.ok(count(expected) > 400, `${count(expected)} keyed leaves expected`);
  assert.equal(count(r.export), count(expected), 'the export holds no keyed property the build did not ask for');
});

test('text animators with Percent and Index selectors: every property and all three selector values are keyed leaves', () => {
  const { doc } = everyKind();
  const build = toBuildDoc(compiled(doc), { buildId: BUILD_ID });
  const layers = expectedExport(build).comps.flatMap((c) => c.layers);
  const animated = layers.flatMap((l) => [...keyedLeaves(l.props).keys()]).filter((p) => p.includes('ADBE Text Animator'));
  const names = new Set(animated.map((p) => (p.split('/').at(-1) as string)));
  for (const mn of ['ADBE Text Opacity', 'ADBE Text Position 3D', 'ADBE Text Scale 3D', 'ADBE Text Rotation', 'ADBE Text Tracking Amount', 'ADBE Text Fill Color', 'ADBE Text Stroke Width', 'ADBE Text Line Spacing', 'ADBE Text Percent Start', 'ADBE Text Percent End', 'ADBE Text Percent Offset', 'ADBE Text Index Start', 'ADBE Text Index End', 'ADBE Text Index Offset']) {
    assert.ok(names.has(mn), `${mn} in ${[...names].join(', ')}`);
  }
});

test('keyed text documents: a HOLD key per document, native values, and a box anchor computed from the first key', () => {
  const { doc, files } = phase1Fixture();
  const layer = doc.comps.flatMap((c) => c.layers).find((l): l is TextLayer => l.kind === 'text' && 'k' in l.doc && l.doc.k.box !== undefined && l.place !== undefined);
  assert.ok(layer);
  const first = (layer.doc as { k: TextDocument }).k;
  layer.doc = { keys: [{ t: 0, v: first }, { t: 15, v: { ...first, text: 'Second', runs: [] } }], owner: 'motion' };
  // a stale static anchor: the runtime computes a box anchor (10.13) and never reads this one, so expected must not either
  layer.transform.anchor = { k: [1, 1] };
  const { out, expected } = buildIn(doc, { planner: noPlan }, files);
  const fps = (doc.comps.find((c) => c.layers.includes(layer)) as Comp).fps;
  const exported = expected.comps.flatMap((c) => c.layers).find((l) => l.identity.name === layer.name) as ExportLayer;
  const text = (exported.props.children.find((c) => c.mn === 'ADBE Text Properties') as PropertyGroup).children.find((c) => c.mn === 'ADBE Text Document') as RawProperty;
  assert.deepEqual((text.keys as { t: number }[]).map((k) => k.t), [0, 15 / fps]);
  for (const k of text.keys as { ae: AeKeyData; v: { text: string } }[]) {
    assert.deepEqual(k.ae, { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] });
    assert.equal(typeof k.v.text, 'string');
  }
  const pinned = textAnchor(first, layer.place, { version: 26.5, boxMembers: true }) as Vec2;
  assert.notDeepEqual(pinned, [1, 1]);
  const anchor = (exported.props.children.find((c) => c.mn === 'ADBE Transform Group') as PropertyGroup).children.find((c) => c.mn === 'ADBE Anchor Point') as RawProperty;
  assert.deepEqual(anchor.value, [pinned[0], pinned[1], 0]);
  const r = runBundle(out, { appVersion: APP });
  assert.deepEqual(Object.entries(r.run.layers).filter(([, l]) => l.failed), []);
  assert.deepEqual(compareExports(r.export, expected), [], 'the runtime reads the same document the expected anchor came from');
});

// ---------------------------------------------------------------- time remap (7.6)

test('time remap: the BuildDoc holds frames (the runtime converts), expected holds seconds with the speeds scaled alike', () => {
  const doc = compiled(motionExampleDoc());
  const build = toBuildDoc(doc, { buildId: BUILD_ID });
  const irTrack = (layerNamed(doc.comps[0] as Comp, 'Spinner') as PrecompLayer).timeRemap as Track;
  const built = (layerNamed(build.comps[0] as Comp, 'Spinner') as PrecompLayer).timeRemap as Track;
  assert.equal(JSON.stringify(built.keys.map((k) => [k.t, k.v, k.ae])), JSON.stringify(irTrack.keys.map((k) => [k.t, k.v, k.ae])));
  const leaf = expectedExport(build).comps[0]?.layers.find((l) => l.identity.name === 'Spinner')?.props.children.find((c) => c.mn === 'ADBE Time Remapping') as RawProperty;
  assert.deepEqual((leaf.keys as { t: number; v: number }[]).map((k) => [k.t, k.v]), [[0, 0], [2, 1]]);
  const fps = 30;
  assert.deepEqual((leaf.keys as { ae: AeKeyData }[])[0]?.ae.easeOut, irTrack.keys[0]?.ae.easeOut.map((e) => ({ ...e, speed: e.speed / fps })));
});

test('time remap on a nested comp at another rate reads seconds of the nested comp, however the host runs', () => {
  const doc = motionExampleDoc();
  const host = doc.comps[0] as Comp;
  const spinner = layerNamed(host, 'Spinner') as PrecompLayer;
  const nested = doc.comps.find((c) => c.id === spinner.comp) as Comp;
  nested.fps = 15;
  const work = compiled(doc);
  const irSpeed = ((layerNamed(work.comps[0] as Comp, 'Spinner') as PrecompLayer).timeRemap as Track).keys[0]?.ae.easeOut[0]?.speed as number;
  const build = toBuildDoc(work, { buildId: BUILD_ID });
  const leaf = expectedExport(build).comps[0]?.layers.find((l) => l.identity.name === 'Spinner')?.props.children.find((c) => c.mn === 'ADBE Time Remapping') as RawProperty;
  // the track runs 0 to 30 nested frames: at 15 fps that is 2 seconds of the nested comp, not 1
  assert.deepEqual((leaf.keys as { v: number }[]).map((k) => k.v), [0, 2]);
  assert.equal((leaf.keys as { ae: AeKeyData }[])[0]?.ae.easeOut[0]?.speed, (irSpeed * 2) / 30);
  const { out, expected } = buildIn(doc);
  assert.deepEqual(compareExports(runBundle(out, { appVersion: APP }).export, expected), []);
});

// ---------------------------------------------------------------- a track the run could not write fails loudly

function hero(doc: AeirProject): ShapeLayer {
  return layerNamed(doc.comps[0] as Comp, 'Hero') as ShapeLayer;
}

const issuesOf = (doc: AeirProject): ReportItem[] => keyIssues(toBuildDoc(doc, { buildId: BUILD_ID }));

test('a clean document has no key issues: the section 7 end state and the Phase 1 fixture', () => {
  assert.deepEqual(issuesOf(compiled(motionExampleDoc())), []);
  assert.deepEqual(issuesOf(compiled(phase1Fixture().doc)), []);
});

/** The codes buildAe refuses a document with, whichever stage saw it first. */
function refusal(doc: AeirProject): { code: string; report: string[] } {
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-bm-'));
  const out = path.join(base, 'handoff', 'home-01');
  try {
    buildAe(doc, { out, stateDir: path.join(base, '.aeb'), assetRoot: base, aeTarget: '26.5', buildId: BUILD_ID });
  } catch (e) {
    assert.ok(e instanceof BuildError, String(e));
    assert.equal(existsSync(out), false, 'nothing is written');
    return { code: e.code, report: e.report.filter((i) => i.level === 'error').map((i) => i.code) };
  }
  return assert.fail('buildAe built the document');
}

test('a track the IR holds but AE cannot take never reaches the bundle: buildAe refuses it with a code, whoever sees it first', () => {
  const empty = motionExampleDoc();
  hero(empty).opacity = { keys: [] };
  assert.deepEqual(refusal(empty), { code: 'IR_INVALID', report: ['IR_KEY_EMPTY'] });

  const unmapped = phase1Fixture().doc;
  const items = unmapped.comps.flatMap((c) => c.layers).flatMap((l) => (l.kind === 'shape' ? l.contents : [])).flatMap((c) => (c.kind === 'group' ? c.items : []));
  const repeater = items.find((x) => x.kind === 'repeater');
  assert.ok(repeater?.kind === 'repeater');
  repeater.transform.skew = { keys: [{ t: 0, v: 0 }, { t: 9, v: 5 }] };
  assert.ok(refusal(unmapped).report.includes('IR_TRACK_UNMAPPED'));

  const misplaced = motionExampleDoc();
  (hero(misplaced) as unknown as { timeRemap: unknown }).timeRemap = { keys: [{ t: 0, v: 0 }, { t: 9, v: 5 }] };
  assert.equal(refusal(misplaced).code, 'IR_INVALID');

  const unkeyable = compiled(motionExampleDoc());
  const selector = (anyLayer(unkeyable, 'Card title') as TextLayer).animators[0]?.selectors[0] as unknown as { mode: unknown };
  selector.mode = { keys: [{ t: 0, v: 1 }, { t: 9, v: 2 }] };
  assert.deepEqual(lint(compiled(unkeyable), 'ae').filter((i) => i.level === 'error').map((i) => i.code), ['IR_TRACK_NOT_KEYABLE']);
});

test('a value the property cannot hold is KEY_INCOMPLETE, counted per track: lint and the schema allow any vector on an animator', () => {
  const doc = motionExampleDoc();
  const layer = anyLayer(doc, 'Card title') as TextLayer;
  const tracking = (layer.animators[0] as TextLayer['animators'][number]).props.tracking as Track;
  (tracking.keys[0] as { v: unknown }).v = [1, 2];
  (tracking.keys[1] as { v: unknown }).v = [3, 4];
  const issues = issuesOf(compiled(doc));
  assert.deepEqual(issues.map((i) => i.code), ['KEY_INCOMPLETE']);
  assert.match(issues[0]?.message ?? '', /Card title.*\/animators\/0\/props\/tracking: key 0 holds \[1,2\], not a number \(and 1 more\)/);
  assert.deepEqual(refusal(doc), { code: 'KEY_INCOMPLETE', report: ['KEY_INCOMPLETE'] });
  const wide = motionExampleDoc();
  const w = (anyLayer(wide, 'Card price') as TextLayer).animators[0] as TextLayer['animators'][number];
  w.props.lineSpacing = { keys: [{ t: 0, v: [1, 2, 3] }, { t: 9, v: [1, 2, 3] }] };
  assert.match(issuesOf(compiled(wide))[0]?.message ?? '', /key 0 holds \[1,2,3\], not 2 numbers/);
});

test('a text document key that is not HOLD is KEY_INCOMPLETE: 6.5 says the property takes nothing else', () => {
  const { doc } = phase1Fixture();
  const layer = doc.comps.flatMap((c) => c.layers).find((l): l is TextLayer => l.kind === 'text') as TextLayer;
  const d = (layer.doc as { k: TextDocument }).k;
  const ae: AeKeyData = { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: [{ speed: 0, influence: 33 }], easeOut: [{ speed: 0, influence: 33 }] };
  layer.doc = { keys: [{ t: 0, v: d, ae }, { t: 9, v: d, ae }] };
  assert.match(issuesOf(compiled(doc))[0]?.message ?? '', /a text document key is HOLD on both sides/);
});

test('a raw track has no arity for lint to judge: BEZIER with no ease is KEY_INCOMPLETE, a missing ae block too', () => {
  const raw = (keys: unknown): AeirProject => {
    const doc = compiled(motionExampleDoc());
    hero(doc).extra = [{ mn: 'ADBE Transform Group', children: [{ mn: 'ADBE Position_2', type: 'OneD', keys: keys as never }] }];
    return doc;
  };
  const bezier = { interpIn: 'BEZIER', interpOut: 'LINEAR', easeIn: [], easeOut: [] };
  assert.match(issuesOf(raw([{ t: 0, v: 1, ae: bezier }]))[0]?.message ?? '', /key 0 is BEZIER with an empty easeIn, which the runtime would write as speed 0/);
  assert.match(issuesOf(raw([{ t: 0, v: 1 }]))[0]?.message ?? '', /key 0 has no ae block/);
  const fine = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [], easeOut: [] };
  assert.deepEqual(issuesOf(raw([{ t: 0, v: 1, ae: fine }])), [], 'a LINEAR side needs no ease: AE derives it');
});

test('a keyed extra the runtime skips, and a track no leaf covers, are TRACK_NOT_EMITTED: neither would ever show in expected', () => {
  const raw = compiled(motionExampleDoc());
  hero(raw).extra = [{ mn: 'ADBE Effect Parade', children: [{ mn: 'X', type: 'Custom', keys: [{ t: 0, v: null, ae: { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] } }] }] }];
  const a = issuesOf(raw);
  assert.deepEqual(a.map((i) => i.code), ['TRACK_NOT_EMITTED']);
  assert.match(a[0]?.message ?? '', /does not write a keyed Custom extra property/);
  // the schema refuses this one first; the guard is for a field a later stage adds that leaves.ts does not walk
  const stray = compiled(motionExampleDoc());
  (hero(stray) as unknown as { animators: unknown }).animators = [{ name: 'x', selectors: [], props: { tracking: { keys: [{ t: 0, v: 1, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: [], easeOut: [] } }] } } }];
  const b = issuesOf(stray);
  assert.deepEqual(b.map((i) => i.code), ['TRACK_NOT_EMITTED']);
  assert.match(b[0]?.message ?? '', /no property leaf covers this track/);
});

test('with force, buildAe writes the bundle and the report still names the track', () => {
  const doc = motionExampleDoc();
  const tracking = ((anyLayer(doc, 'Card title') as TextLayer).animators[0] as TextLayer['animators'][number]).props.tracking as Track;
  (tracking.keys[0] as { v: unknown }).v = [1, 2];
  const { result } = buildIn(doc, { force: true });
  assert.deepEqual(result.report.filter((i) => i.code === 'KEY_INCOMPLETE').map((i) => i.level), ['error']);
});

// ---------------------------------------------------------------- chunks

test('chunk limits hold on 200 layers of 300 keys: no chunk or line over the limit, every chunk gates, no key set is split', () => {
  const doc = compiled(stressDoc(200, 300));
  const build = toBuildDoc(doc, { buildId: BUILD_ID });
  const files = chunk(build, { name: 'stress' });
  assert.ok(files.length > 50, `${files.length} chunks`);
  assert.ok(files.some((f) => f.file.endsWith('.data.100.jsx')), 'a third digit in the chunk number is a name the runtime and the gate read');
  for (const f of files) {
    assert.ok(f.text.length <= 262144, `${f.file}: ${f.text.length}`);
    assert.ok(f.text.split('\n').every((l) => l.length <= 2000), `${f.file}: a line over 2000`);
    assert.deepEqual(astGate(f.file, { text: f.text }).issues, [], f.file);
  }
  const back = unchunk(files);
  // a split comp's header writes `layers` last, so the comps are compared by value and the layers by their bytes
  assert.equal(back.comps.length, build.comps.length);
  build.comps.forEach((comp, i) => {
    const { layers, ...header } = comp;
    const { layers: got, ...gotHeader } = back.comps[i] as Comp;
    assert.deepEqual(gotHeader, JSON.parse(JSON.stringify(header)));
    assert.equal(sha(got), sha(layers), comp.name);
  });
  const dense = (back.comps[0] as Comp).layers.filter((l) => l.name.startsWith('Dense '));
  assert.equal(dense.length, 200);
  for (const l of dense) assert.equal((l.transform.position as Track).keys.length, 300, l.name);
  // a key set is whole in one chunk: every Dense layer's closing key sits in the chunk that opens its first key
  for (const name of ['Dense 0', 'Dense 99', 'Dense 199']) {
    const holders = files.filter((f) => f.text.includes(`"name":"${name}"`));
    assert.equal(holders.length, 1, name);
  }
});

test('buildAe on the stress document reports no oversize chunk and spends one spring marker per layer', () => {
  const { result, expected } = buildIn(stressDoc(200, 300));
  assert.deepEqual(result.report.filter((i) => i.code === 'CHUNK_OVERSIZE'), []);
  const dense = (expected.comps[0] as ExportDoc['comps'][number]).layers.filter((l) => l.identity.name.startsWith('Dense '));
  assert.equal(dense.length, 200);
  for (const l of dense) {
    const markers = (l.props.children.find((c) => c.mn === 'ADBE Marker') as RawProperty).value as Marker[];
    assert.equal(markers.filter((m) => m.comment.startsWith('spring ')).length, 1);
  }
});

test('the real runtime reassembles a comp split across chunks: layer ranges, keys and eases all arrive', () => {
  const { out, expected, result } = buildIn(stressDoc(40, 100), { chunkBytes: 64 * 1024 });
  assert.deepEqual(result.report.filter((i) => i.code === 'CHUNK_OVERSIZE'), []);
  const chunks = readdirSync(out).filter((f) => /\.data\.\d+\.jsx$/.test(f));
  assert.ok(chunks.length > 4, `${chunks.length} chunks`);
  assert.ok(chunks.some((f) => readFileSync(path.join(out, f), 'latin1').includes('"layerFrom":')), 'a continuation chunk exists');
  const r = runBundle(out, { appVersion: APP });
  assert.deepEqual(Object.entries(r.run.layers).filter(([, l]) => l.failed), []);
  assert.deepEqual(compareExports(r.export, expected), []);
});

test('one layer above the budget keeps its key sets whole in a chunk of its own, and CHUNK_OVERSIZE says so', () => {
  const doc = stressDoc(1, 1200);
  const { out, result, expected } = buildIn(doc);
  const oversize = result.report.filter((i) => i.code === 'CHUNK_OVERSIZE');
  assert.equal(oversize.length, 1);
  assert.equal(oversize[0]?.level, 'warn');
  assert.match(oversize[0]?.message ?? '', /one layer .* alone exceeds the budget/);
  const r = runBundle(out, { appVersion: APP });
  assert.deepEqual(compareExports(r.export, expected), []);
  const layer = r.export.comps[0]?.layers.find((l) => l.identity.name === 'Dense 0') as ExportLayer;
  assert.equal([...keyedLeaves(layer.props).values()].find((l) => l.mn === 'ADBE Position')?.keys?.length, 1200);
});

test('one layer past the 1 MB gate is refused by name as CHUNK_OVERSIZE, an error, and nothing is written', () => {
  const base = mkdtempSync(path.join(tmpdir(), 'aeb-bm-'));
  const out = path.join(base, 'handoff', 'home-01');
  assert.throws(
    () => buildAe(stressDoc(1, 4000), { out, stateDir: path.join(base, '.aeb'), assetRoot: base, aeTarget: '26.5', buildId: BUILD_ID }),
    (e: unknown) => {
      assert.ok(e instanceof BuildError);
      assert.equal(e.code, 'CHUNK_OVERSIZE');
      assert.match(e.message, /above the 1048576 the ES3 gate takes.*layer "Dense 0" holds about 4000 keys/);
      assert.equal(e.report[0]?.level, 'error');
      return true;
    },
  );
  assert.equal(existsSync(out), false);
});

test('a motion solid reaches the BuildDoc with its Solids folder; a comp marker on frame 0 keeps its duration when it moves', () => {
  const doc = motionExampleDoc();
  const build = toBuildDoc(compiled(doc), { buildId: BUILD_ID });
  const solid = layerNamed(build.comps[0] as Comp, 'Dim') as SolidLayer;
  const footage = build.footage.find((f) => f.id === solid.footage) as Footage;
  assert.equal(build.folders.find((f) => f.id === footage.folder)?.name, 'Solids');
  assert.deepEqual(build.comps[0]?.markers.find((m) => m.comment === 'intro'), { t: 1, comment: 'intro', duration: 30 });
});

test('P3-7: toBuildDoc finds a stale aeb marker by its comment, wherever a slide left it, so the next build adds no second one', () => {
  const { doc } = everyKind();
  const layer = doc.comps[0]?.layers[0] as Layer;
  layer.markers = [{ t: 15, comment: 'aeb', params: {} }, { t: 20, comment: 'kept' }];
  const built = toBuildDoc(compiled(doc), { buildId: BUILD_ID }).comps.flatMap((c) => c.layers).find((l) => l.id === layer.id) as Layer;
  assert.deepEqual(built.markers.map((m) => [m.t, m.comment]), [[0, 'aeb'], [20, 'kept']]);
});

test('P3-4: a document read from an export keeps the source it came from, so a build finds its file key through ae as through motion', () => {
  const fig: SourceInfo = { kind: 'figma', fileKey: 'KEY', version: '7', nodeIds: [], access: 'mcp', transformSpace: 'parent' };
  const through: SourceInfo = { kind: 'ae', appVersion: '26.5', exportedAt: '', from: { kind: 'motion', script: '/abs/intro.js', base: 'x', from: fig } };
  assert.deepEqual(figmaSource(through), fig);
  assert.equal(figmaSource({ kind: 'ae', appVersion: '26.5', exportedAt: '' }), null);
});
