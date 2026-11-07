// Phase 2 runtime tests: every keyed track the IR can hold, through the real compileAe and toBuildDoc, into the ES3 builder
// running in node:vm against the mock (test/runtime/mock-ae.ts; run node scripts/build-runtime.mjs first). The mock is no
// proof of AE: what p04 and p06 did not measure is in docs/dev-notes/phase2-live-cases.md.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { trackInfoOf } from '../../src/ae/track-info.ts';
import { MATCHNAMES } from '../../src/ae/matchnames.ts';
import { buildAe } from '../../src/build/index.ts';
import { layerLeaves, type Leaf } from '../../src/build/leaves.ts';
import { compileAe } from '../../src/shared/index.ts';
import type { AeirProject, BezierPath, FontRef, Layer } from '../../src/ir/types.ts';
import { compareExports, runBundle } from '../fake-ae/index.ts';
import type { ExportDoc } from '../fake-ae/types.ts';
import { decodeChannel, installBundle, runBuild } from './bundle.ts';
import { everyTrack, flaggedSpatial, selector, track } from './keys-fixture.ts';
import { ENUMS, MockAE, ShapeM, TextDocumentM, type Key } from './mock-ae.ts';

type AnyRec = Record<string, any>;

const k = <T>(v: T): { k: T } => ({ k: v });
const KIT = ENUMS['KeyframeInterpolationType']!;
const interpOf = (n: number): string => Object.keys(KIT).find((name) => KIT[name] === n)!;

function compile(doc: AnyRec): AnyRec {
  return compileAe(doc as unknown as AeirProject, { kindOf: (p, l) => trackInfoOf(p, l) }) as unknown as AnyRec;
}

function build(doc: AnyRec, setup?: (ae: MockAE) => void, opts: { version?: string; omit?: string[] } = {}) {
  const ae = new MockAE({ fonts: ['Inter-Regular', 'Inter-Bold'], ...(opts.version ? { version: opts.version } : {}) });
  setup?.(ae);
  const b = installBundle(ae, doc, opts.omit ? { omit: opts.omit } : {});
  const run = runBuild(ae, b) as AnyRec;
  return { ae, b, run };
}

const warnings = (run: AnyRec): AnyRec[] => Array.from(run['warnings'] as ArrayLike<AnyRec>);
const codes = (run: AnyRec): string[] => warnings(run).map((w) => String(w['code']));
const layerOf = (ae: MockAE, name: string) => ae.comps().flatMap((c) => c.layerList).find((l) => l.name === name)!;

function nodeAt(layer: { root: unknown }, matchPath: string[]): AnyRec {
  let g = layer.root as AnyRec;
  for (const el of matchPath) {
    const m = /^(.*):(\d+)$/.exec(el);
    const next = m ? g['children'][Number(m[2]) - 1] : g['children'].find((c: AnyRec) => c['mn'] === el);
    assert.ok(next && (!m || next['mn'] === m[1]), `no ${el} under ${String(g['mn'])}: ${(g['children'] as AnyRec[]).map((c) => c['mn']).join(', ')}`);
    g = next;
  }
  return g;
}

function shapeOf(s: ShapeM): BezierPath {
  return { closed: s.closed, v: s.vertices as never, i: s.inTangents as never, o: s.outTangents as never };
}

// Comparing through JSON also walks past the vm realm's array prototype.
const same = (a: unknown, b: unknown, what: string): void => assert.deepEqual(JSON.parse(JSON.stringify(a)), JSON.parse(JSON.stringify(b)), what);

function keysOn(ae: MockAE, mn: string): string[] {
  return ae.calls.filter((c) => c.split(' ').slice(1).join(' ').startsWith(mn + ' ') && /^(setValuesAtTimes|setInterpolationTypeAtKey|setTemporal|setSpatial|setRoving)/.test(c)).map((c) => c.slice(0, c.indexOf(' ') < 0 ? undefined : (/ [[{]/.exec(c)?.index ?? undefined)));
}

function leavesOf(doc: AnyRec, layer: AnyRec, comp: AnyRec): Leaf[] {
  const fonts = new Map<string, FontRef>((doc['fonts'] as FontRef[]).map((f) => [f.id, f]));
  const scale = (key: string): number => (key === 'effects.dropShadowOpacityScale' ? 255 : 1);
  return layerLeaves(layer as unknown as Layer, { fps: comp['fps'], defs: doc['defs'], tokens: new Map(), fonts, scale }).leaves;
}

// The whole key on the mock's property against the block the build carried (seconds, scaled, padded: leaves.ts is the
// form the exporter must read back), both types, and each BEZIER side.
function assertTrack(node: AnyRec, leaf: Leaf): void {
  const where = leaf.matchPath.join('/');
  const keys = node['keys'] as Key[];
  const want = leaf.keys!;
  assert.equal(keys.length, want.length, `${where}: key count`);
  want.forEach((w, i) => {
    const got = keys[i]!;
    const at = `${where} key ${i + 1}`;
    assert.ok(Math.abs(got.t - w.t) < 1e-9, `${at}: time ${got.t}, expected ${w.t}`);
    if (got.v instanceof ShapeM) same(shapeOf(got.v), w.v, `${at}: path`);
    else if (got.v instanceof TextDocumentM) assert.equal(got.v.text, (w.v as AnyRec)['text'], at);
    else same(got.v, w.v, `${at}: value`);
    const ae = w.ae!;
    if (leaf.type === 'TextDocument') {
      assert.equal(interpOf(got.outI), 'HOLD', at);
      return;
    }
    assert.equal(interpOf(got.inI), ae.interpIn, `${at}: interpIn`);
    assert.equal(interpOf(got.outI), ae.interpOut, `${at}: interpOut`);
    if (ae.interpIn === 'BEZIER') same(got.inE.map((e) => [e.speed, e.influence]), ae.easeIn.map((e) => [e.speed, e.influence]), `${at}: easeIn`);
    if (ae.interpOut === 'BEZIER') same(got.outE.map((e) => [e.speed, e.influence]), ae.easeOut.map((e) => [e.speed, e.influence]), `${at}: easeOut`);
    if (ae.tanOut) same(got.tout, ae.tanOut, `${at}: tanOut`);
    if (ae.tanIn) same(got.tin, ae.tanIn, `${at}: tanIn`);
    if (typeof ae.spatialContinuous === 'boolean') assert.equal(got.scont, ae.spatialContinuous, `${at}: spatialContinuous`);
  });
}

// IR fields AE can key that the IR types as plain values, so no track can exist (their rows are keyable, the IR is not).
const NO_TRACK = new Map<string, string>([
  ['ADBE Marker', 'markers are written by writeMarkers, tested below'],
  ['ADBE Drop Shadow-0006', 'shadowOnly is a boolean in the IR'],
  ['ADBE Gaussian Blur 2-0002', 'dimensions is a number in the IR'],
  ['ADBE Gaussian Blur 2-0003', 'repeatEdge is a boolean in the IR'],
  ['ADBE Set Matte3-0002', 'channel is a number in the IR'],
  ['ADBE Set Matte3-0003', 'invert is a boolean in the IR'],
]);

test('every track the IR can hold is emitted in the measured call order and reads back as the build says', () => {
  const doc = compile(everyTrack());
  const { ae, b, run } = build(doc);
  assert.deepEqual(ae.violations, []);
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  assert.equal(run['summary']['built'], 5);
  assert.deepEqual(codes(run).filter((c) => /ANIMATOR|READBACK|ARITY|BUILD_FAILED/.test(c)), []);
  const hit = new Set<string>();
  let tracks = 0;
  for (const comp of b.doc['comps'] as AnyRec[]) {
    for (const layer of comp['layers'] as AnyRec[]) {
      const mock = layerOf(ae, layer['name']);
      for (const leaf of leavesOf(b.doc, layer, comp)) {
        if (!leaf.keys) continue;
        assertTrack(nodeAt(mock, leaf.matchPath), leaf);
        hit.add(leaf.mn);
        tracks++;
      }
    }
  }
  assert.ok(tracks >= 90, `only ${tracks} keyed tracks`);
  // the table is the list of what can be keyed; styles hold no keys in the IR (P2-12)
  const required = MATCHNAMES.rows.filter((r) => r.ir && r.kind === 'property' && r.keyable && !r.ir.startsWith('/styles/') && !NO_TRACK.has(r.mn));
  assert.deepEqual(required.map((r) => r.mn).filter((mn) => !hit.has(mn)), [], 'keyable rows the fixture never reached');
});

test('the same document through the real build, the fake AE and the exporter: no violation, no export diff', () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'aeb-keys-'));
  try {
    const out = path.join(base, 'handoff', 'keys-01');
    const r = buildAe(everyTrack() as unknown as AeirProject, { out, stateDir: path.join(base, '.aeb'), buildId: '01JBKEYS000000000000000000', aeTarget: '26.5', assetRoot: base });
    const fr = runBundle(out, { appVersion: '26.5x89' });
    assert.deepEqual(Object.entries(fr.run.layers).filter(([, l]) => l.failed).map(([t]) => t), []);
    assert.deepEqual([fr.calls.violations, fr.calls.internalErrors, fr.calls.uncaught], [[], [], []]);
    assert.equal(fr.run.summary.built, 5);
    const expected = JSON.parse(readFileSync(r.expected, 'utf8')) as ExportDoc;
    assert.deepEqual(compareExports(fr.export, expected), []);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('F-spatial-continuous-from-temporal: spatial keys continuous in time and not in space, and the reverse, go through the real build, the fake AE and the exporter with no export diff', () => {
  const base = mkdtempSync(path.join(os.tmpdir(), 'aeb-keys-'));
  try {
    const out = path.join(base, 'handoff', 'keys-01');
    const r = buildAe(flaggedSpatial() as unknown as AeirProject, { out, stateDir: path.join(base, '.aeb'), buildId: '01JBKEYS000000000000000000', aeTarget: '26.5', assetRoot: base });
    const fr = runBundle(out, { appVersion: '26.5x89' });
    assert.deepEqual([fr.calls.violations, fr.calls.internalErrors, fr.calls.uncaught], [[], [], []]);
    const expected = JSON.parse(readFileSync(r.expected, 'utf8')) as ExportDoc;
    assert.deepEqual(compareExports(fr.export, expected), []);
    const flags = (e: ExportDoc): unknown[] => {
      const l = e.comps.flatMap((c) => c.layers).find((x) => x.identity.token === 'aeb:fig:2:5');
      const pos = JSON.parse(JSON.stringify(l?.props)).children.find((c: { mn: string }) => c.mn === 'ADBE Transform Group').children.find((c: { mn: string }) => c.mn === 'ADBE Position');
      return pos.keys.map((k: { ae: { temporalContinuous: boolean; spatialContinuous: boolean } }) => [k.ae.temporalContinuous, k.ae.spatialContinuous]);
    };
    assert.deepEqual(flags(fr.export), [[false, false], [true, false], [false, true], [false, false]], 'what the export reads, flag by flag');
    assert.deepEqual(flags(expected), flags(fr.export));
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test('each value type: the calls of 6.5 in order, nothing else, and no LINEAR re-assert', () => {
  const doc = compile(everyTrack());
  const { ae } = build(doc);
  assert.equal(ae.calls.filter((c) => /setInterpolationTypeAtKey .* LINEAR LINEAR/.test(c)).length, 0);
  // OneD: keys at once; the eased key; the key with a BEZIER in and a HOLD out; the key after the hold
  assert.deepEqual(keysOn(ae, 'ADBE Rotate Z'), [
    'setValuesAtTimes ADBE Rotate Z',
    'setInterpolationTypeAtKey ADBE Rotate Z 3 HOLD LINEAR',
    'setTemporalEaseAtKey ADBE Rotate Z 1',
    'setTemporalContinuousAtKey ADBE Rotate Z 1 false',
    'setTemporalEaseAtKey ADBE Rotate Z 2',
    'setTemporalContinuousAtKey ADBE Rotate Z 2 false',
    'setInterpolationTypeAtKey ADBE Rotate Z 2 BEZIER HOLD',
  ]);
  // ThreeD_SPATIAL: 3-element values with a third 0, one ease, 3-element tangents, then the flags, per key
  const pos = ae.calls.find((c) => c.startsWith('setValuesAtTimes ADBE Position '))!;
  assert.equal(pos, 'setValuesAtTimes ADBE Position [0,0.5,1] [[0,0,0],[50,0,0],[50,50,0]]');
  assert.ok(ae.calls.includes('setSpatialTangentsAtKey ADBE Position 1 [0,0,0] [10,0,0]'));
  assert.ok(ae.calls.includes('setSpatialTangentsAtKey ADBE Position 2 [-10,0,0] [0,0,0]'));
  // TwoD_SPATIAL: 2-element tangents; TwoD: two eases per side; ThreeD: three; COLOR four elements and one ease
  assert.ok(ae.calls.includes('setSpatialTangentsAtKey ADBE Vector Position 1 [0,0] [1,2]'));
  assert.equal(JSON.parse(ae.calls.find((c) => c.startsWith('setTemporalEaseAtKey ADBE Vector Rect Size 1 '))!.split(' ').pop()!).length, 2);
  assert.equal(ae.calls.find((c) => c.startsWith('setValuesAtTimes ADBE Scale '))!, 'setValuesAtTimes ADBE Scale [0,0.5,1] [[100,100,100],[50,100,100],[50,50,100]]');
  assert.equal(ae.calls.find((c) => c.startsWith('setValuesAtTimes ADBE Vector Fill Color '))!, 'setValuesAtTimes ADBE Vector Fill Color [0,0.5,1] [[1,0,0,1],[0,1,0,1],[0,0,1,1]]');
  // SHAPE: Shape objects for a path and for a mask
  assert.ok(ae.calls.includes('setValuesAtTimes ADBE Vector Shape [0,0.5,1] ["shape","shape","shape"]'));
  assert.ok(ae.calls.includes('setValuesAtTimes ADBE Mask Shape [0,0.5,1] ["shape","shape","shape"]'));
  // TEXT_DOCUMENT: the keys alone, HOLD by nature
  assert.deepEqual(keysOn(ae, 'ADBE Text Document'), ['setValuesAtTimes ADBE Text Document']);
  // scaled tracks: values and speeds move together, seconds on time remap and 255 on shadow opacity
  const remap = compile(everyTrack())['comps'][0]['layers'][3]['timeRemap']['keys'][0]['ae']['easeOut'][0]['speed'] as number;
  assert.ok(ae.calls.some((c) => c.startsWith('setTemporalEaseAtKey ADBE Time Remapping 1 ') && c.includes(`"speed":${remap / 30}`)), 'time remap speed in seconds per second');
  assert.ok(ae.calls.includes('setValuesAtTimes ADBE Drop Shadow-0002 [0,0.5,1] [63.75,127.5,191.25]'));
});

test('Position with separated dimensions is switched before any key of the transform', () => {
  const { ae } = build(compile(everyTrack()));
  const sep = ae.calls.indexOf('dimensionsSeparated ADBE Position true');
  assert.ok(sep > 0);
  // layers build bottom-up, so the first keyed anchor is the Separated layer's own
  assert.ok(ae.calls.findIndex((c) => c.startsWith('setValuesAtTimes ADBE Anchor Point')) > sep);
  assert.ok(ae.calls.findIndex((c) => c.startsWith('setValuesAtTimes ADBE Position_0')) > sep);
});

test('one-sided HOLD: the ease first, then the HOLD side; a lost ease fails that layer, never silently', () => {
  const doc = compile(everyTrack());
  const good = build(doc);
  const rot = nodeAt(layerOf(good.ae, 'Every shape track'), ['ADBE Transform Group', 'ADBE Rotate Z'])['keys'] as Key[];
  assert.deepEqual([interpOf(rot[1]!.inI), interpOf(rot[1]!.outI)], ['BEZIER', 'HOLD']);
  assert.deepEqual([interpOf(rot[2]!.inI), interpOf(rot[2]!.outI)], ['HOLD', 'LINEAR']);
  const ease = good.ae.calls.indexOf(good.ae.calls.find((c) => c.startsWith('setTemporalEaseAtKey ADBE Rotate Z 2'))!);
  assert.ok(ease < good.ae.calls.indexOf('setInterpolationTypeAtKey ADBE Rotate Z 2 BEZIER HOLD'));
  // p16 c, the other answer: naming BEZIER again discards the ease
  const bad = build(doc, (ae) => { ae.bezierReassertDiscardsEase = true; });
  assert.ok(bad.run['summary']['failed'] > 0);
  assert.match(bad.run['layers']['aeb:fig:2:1']['failed']['error'], /KEY_READBACK.*key 2 in influence reads/);
  assert.equal(layerOf(bad.ae, 'Every shape track').enabled, false);
});

test('HOLD in, BEZIER out and LINEAR beside BEZIER', () => {
  const ease = (i: number) => [{ speed: 10, influence: i }];
  const doc = everyTrack();
  doc['comps'][0]['layers'][1]['transform']['rotation'] = { keys: [
    { t: 0, v: 0, ae: { interpIn: 'LINEAR', interpOut: 'HOLD', easeIn: ease(16.667), easeOut: ease(16.667) } },
    { t: 10, v: 10, ae: { interpIn: 'HOLD', interpOut: 'BEZIER', easeIn: ease(16.667), easeOut: ease(40) } },
    { t: 20, v: 20, ae: { interpIn: 'BEZIER', interpOut: 'LINEAR', easeIn: ease(30), easeOut: ease(16.667) } },
    { t: 30, v: 30, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease(16.667), easeOut: ease(16.667) } },
  ] };
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  const keys = nodeAt(layerOf(ae, 'Every shape track'), ['ADBE Transform Group', 'ADBE Rotate Z'])['keys'] as Key[];
  assert.deepEqual(keys.map((x) => `${interpOf(x.inI)} ${interpOf(x.outI)}`), ['LINEAR HOLD', 'HOLD BEZIER', 'BEZIER BEZIER', 'LINEAR LINEAR']);
  assert.equal(keys[1]!.outE[0]!.influence, 40);
  assert.equal(keys[2]!.inE[0]!.influence, 30);
  assert.deepEqual(keysOn(ae, 'ADBE Rotate Z'), [
    'setValuesAtTimes ADBE Rotate Z',
    'setInterpolationTypeAtKey ADBE Rotate Z 1 LINEAR HOLD',
    'setTemporalEaseAtKey ADBE Rotate Z 2',
    'setInterpolationTypeAtKey ADBE Rotate Z 2 HOLD BEZIER',
    'setTemporalEaseAtKey ADBE Rotate Z 3',
  ]);
});

test('arity: a short list is padded with the first ease, a long one trimmed, EASE_ARITY_ADJUSTED once per property', () => {
  const list = (n: number, inf: number) => Array.from({ length: n }, (_, i) => ({ speed: i, influence: inf + i }));
  const bez = (t: number, v: unknown, n: number) => ({ t, v, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: list(n, 30), easeOut: list(n, 30) } });
  const doc = everyTrack();
  const shape = doc['comps'][0]['layers'][1];
  shape['transform']['scale'] = { keys: [bez(0, [100, 100], 1), bez(30, [50, 50], 1)] };
  shape['transform']['rotation'] = { keys: [bez(0, 0, 3), bez(30, 90, 3)] };
  shape['contents'][0]['items'][1]['size'] = { keys: [bez(0, [1, 1], 1), bez(30, [2, 2], 1)] };
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  const adj = Array.from(run['easeArityAdjusted'] as ArrayLike<AnyRec>, (e) => `${String(e['matchPath']).split('/').pop()} ${e['from']} ${e['to']}`);
  assert.deepEqual(adj.sort(), ['ADBE Rotate Z 3 1', 'ADBE Scale 1 3', 'ADBE Vector Rect Size 1 2']);
  assert.equal(codes(run).filter((c) => c === 'EASE_ARITY_ADJUSTED').length, 3);
  const mock = layerOf(ae, 'Every shape track');
  assert.deepEqual((nodeAt(mock, ['ADBE Transform Group', 'ADBE Scale'])['keys'] as Key[])[0]!.inE, [{ speed: 0, influence: 30 }, { speed: 0, influence: 30 }, { speed: 0, influence: 30 }]);
  assert.deepEqual((nodeAt(mock, ['ADBE Transform Group', 'ADBE Rotate Z'])['keys'] as Key[])[0]!.outE, [{ speed: 0, influence: 30 }]);
});

test('roving: tangents, then the keys rove, the time reaches rovingTimes, and the sides beside it are compared (p16 h)', () => {
  const ease = (i: number) => [{ speed: 100, influence: i }];
  const tan = { tanIn: [0, 0, 0], tanOut: [0, 0, 0] };
  const doc = everyTrack();
  doc['comps'][0]['layers'][1]['transform']['position'] = { keys: [
    { t: 0, v: [0, 0], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(33), easeOut: ease(100), ...tan } },
    { t: 15, v: [50, 0], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(33), easeOut: ease(33), roving: true, ...tan } },
    { t: 30, v: [100, 0], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(40), easeOut: ease(33), ...tan } },
  ] };
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  assert.equal(codes(run).includes('EASE_SPEED_READBACK'), false);
  const mock = nodeAt(layerOf(ae, 'Every shape track'), ['ADBE Transform Group', 'ADBE Position']);
  const keys = mock['keys'] as Key[];
  assert.equal(keys[1]!.roving, true);
  assert.equal(run['layers']['aeb:fig:2:1']['rovingTimes']['ADBE Transform Group/ADBE Position'][0], keys[1]!.t);
  assert.ok(ae.calls.indexOf('setRovingAtKey ADBE Position 2 true') > ae.calls.indexOf('setSpatialTangentsAtKey ADBE Position 3 [0,0,0] [0,0,0]'));
  // roving on leaves the neighbours alone; p04's 19.637 came from turning it off again (p16 h)
  assert.equal(keys[0]!.outE[0]!.influence, 100);
  const moved = build(compile(doc), (m) => { m.afterKeyCall = (mn, ks) => { if (mn === 'ADBE Position' && ks[1]?.roving && ks[0]) ks[0].outE[0]!.influence = 19.637; }; });
  assert.match(moved.run['layers']['aeb:fig:2:1']['failed']['error'], /KEY_READBACK.*key 1 out influence reads 19\.637/);
  // a key that does not rove when asked is a failure, and the mock keeps the other layers
  const stuck = build(compile(doc), (m) => { m.afterKeyCall = (mn, ks) => { if (mn === 'ADBE Position' && ks[1]) ks[1].roving = false; }; });
  assert.match(stuck.run['layers']['aeb:fig:2:1']['failed']['error'], /KEY_READBACK.*key 2 is not roving/);
  assert.equal(stuck.run['summary']['built'], 4);
});

test('rovingTimes names a roving key by the typed-map match path, on a shape group and on a text animator', () => {
  const ease = [{ speed: 10, influence: 33 }];
  const key = (t: number, v: number[], roving = false) => ({ t, v, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease, easeOut: ease, tanIn: v.map(() => 0), tanOut: v.map(() => 0), ...(roving ? { roving: true } : {}) } });
  const doc = everyTrack();
  doc['comps'][0]['layers'][1]['contents'][0]['transform']['position'] = { keys: [key(0, [0, 0]), key(15, [5, 5], true), key(30, [9, 9])] };
  doc['comps'][0]['layers'][0]['animators'][0]['props']['position'] = { keys: [key(0, [0, 0, 0]), key(15, [5, 5, 0], true), key(30, [9, 9, 0])] };
  const { run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  assert.deepEqual(Object.keys(run['layers']['aeb:fig:2:1']['rovingTimes']), ['ADBE Root Vectors Group/ADBE Vector Group:1/ADBE Vector Transform Group/ADBE Vector Position']);
  assert.deepEqual(Object.keys(run['layers']['aeb:fig:2:3']['rovingTimes']), ['ADBE Text Properties/ADBE Text Animators/ADBE Text Animator:1/ADBE Text Animator Properties/ADBE Text Position 3D']);
});

test('readback: a wrong count, time, type or influence fails that layer; the others are built, the marker says where', () => {
  const doc = compile(everyTrack());
  const cases: [RegExp, (mn: string, keys: Key[]) => void][] = [
    [/KEY_READBACK.*2 keys after setValuesAtTimes, expected 3/, (mn, ks) => { if (mn === 'ADBE Rotate Z' && ks.length === 3) ks.pop(); }],
    [/KEY_READBACK.*key 2 reads frame/, (mn, ks) => { if (mn === 'ADBE Rotate Z' && ks[1]) ks[1].t = 0.6; }],
    [/KEY_READBACK.*key 2 does not read BEZIER in, HOLD out/, (mn, ks) => { if (mn === 'ADBE Rotate Z' && ks[1]) ks[1].outI = KIT['LINEAR']!; }],
    [/KEY_READBACK.*key 1 out influence reads 50, set 30/, (mn, ks) => { if (mn === 'ADBE Rotate Z' && ks[0]) ks[0].outE = [{ speed: ks[0].outE[0]!.speed, influence: 50 }]; }],
  ];
  for (const [re, tamper] of cases) {
    const { ae, run } = build(doc, (m) => { m.afterKeyCall = tamper; });
    const rec = run['layers']['aeb:fig:2:1'];
    assert.match(rec['failed']['error'], re);
    assert.equal(run['summary']['failed'], 1);
    assert.equal(run['summary']['built'], 4);
    assert.equal(layerOf(ae, 'Every shape track').enabled, false);
    assert.ok(codes(run).includes('BUILD_FAILED_AT'));
    assert.ok(ae.comps()[0]!.markerNode.keys.some((x) => String((x.v as AnyRec)['comment']).startsWith('AEB FAILED AT fig:2:1/')));
  }
});

test('readback: how AE reports the HOLD in side after a hold cannot fail a layer', () => {
  const { run } = build(compile(everyTrack()), (m) => { m.afterKeyCall = (mn, ks) => { if (mn === 'ADBE Rotate Z' && ks[2]) ks[2].inI = KIT['LINEAR']!; }; });
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
});

test('readback: a speed AE did not store is a warning, once per property, and the layer stands', () => {
  const ease = (speed: number) => [{ speed, influence: 33 }];
  const tan = { tanIn: [0, 0, 0], tanOut: [0, 0, 0] };
  const doc = everyTrack();
  doc['comps'][0]['layers'][1]['transform']['position'] = { keys: [
    { t: 0, v: [0, 0], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(0), easeOut: ease(-50), ...tan } },
    { t: 30, v: [100, 0], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(-50), easeOut: ease(0), ...tan } },
  ] };
  const { run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0);
  const w = warnings(run).filter((x) => x['code'] === 'EASE_SPEED_READBACK');
  assert.equal(w.length, 1);
  assert.match(w[0]!['detail'], /ADBE Position: key 1 out speed reads 0, set -50/);
});

test('continuous true is written with the ease standing, auto-Bezier last, and AE owns an auto-Bezier ease', () => {
  const doc = everyTrack();
  const eases = (a: number, b: number) => ({ easeIn: [{ speed: a, influence: 40 }], easeOut: [{ speed: b, influence: 60 }] });
  doc['comps'][0]['layers'][1]['transform']['rotation'] = { keys: [
    { t: 0, v: 0, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', ...eases(1, 2), temporalContinuous: true, temporalAutoBezier: false } },
    { t: 10, v: 10, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', ...eases(3, 4), temporalContinuous: true, temporalAutoBezier: true } },
    { t: 20, v: 20, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', ...eases(5, 6), temporalContinuous: false, temporalAutoBezier: false } },
  ] };
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  assert.equal(codes(run).includes('EASE_SPEED_READBACK'), false);
  const keys = nodeAt(layerOf(ae, 'Every shape track'), ['ADBE Transform Group', 'ADBE Rotate Z'])['keys'] as Key[];
  // the mock's continuous flag equalizes the speeds (pessimistic); the second ease restores them
  assert.deepEqual([keys[0]!.inE, keys[0]!.outE, keys[0]!.tcont], [[{ speed: 1, influence: 40 }], [{ speed: 2, influence: 60 }], true]);
  assert.equal(keys[1]!.tauto, true);
  assert.equal(keys[1]!.outE[0]!.speed, 16.667);
  assert.equal(keys[2]!.tcont, false);
  assert.deepEqual(keysOn(ae, 'ADBE Rotate Z').slice(1, 7), [
    'setTemporalEaseAtKey ADBE Rotate Z 1', 'setTemporalContinuousAtKey ADBE Rotate Z 1 true', 'setTemporalEaseAtKey ADBE Rotate Z 1',
    'setTemporalEaseAtKey ADBE Rotate Z 2', 'setTemporalContinuousAtKey ADBE Rotate Z 2 true', 'setTemporalEaseAtKey ADBE Rotate Z 2',
  ]);
  assert.equal(keysOn(ae, 'ADBE Rotate Z')[7], 'setTemporalAutoBezierAtKey ADBE Rotate Z 2 true');
  // a key that does not hold the flag fails the layer
  const refused = build(compile(doc), (m) => { m.afterKeyCall = (mn, ks) => { if (mn === 'ADBE Rotate Z') ks[1]!.tauto = false; }; });
  assert.match(refused.run['layers']['aeb:fig:2:1']['failed']['error'], /KEY_READBACK.*key 2 is not auto-Bezier/);
});

test('time remap: enabled, one key parked past the new ones so remapping stays on (p16 e), seconds, then the transform', () => {
  const { ae } = build(compile(everyTrack()));
  const on = ae.calls.indexOf('timeRemapEnabled true');
  assert.ok(on > 0);
  assert.deepEqual(ae.calls.slice(on + 1, on + 6).map((c) => c.split(' [')[0]), [
    'removeKey ADBE Time Remapping 2', 'setValueAtTime ADBE Time Remapping 2', 'removeKey ADBE Time Remapping 1', 'setValuesAtTimes ADBE Time Remapping', 'removeKey ADBE Time Remapping 4',
  ]);
  assert.ok(ae.calls[on + 4]!.endsWith('[0,0.5,1] [0,0.5,1.5]'), ae.calls[on + 4]!);
  const keys = nodeAt(layerOf(ae, 'Remapped'), ['ADBE Time Remapping'])['keys'] as Key[];
  assert.deepEqual(keys.map((x) => x.t), [0, 0.5, 1]);
  assert.ok(ae.calls.indexOf('setValuesAtTimes ADBE Time Remapping [0,0.5,1] [0,0.5,1.5]') < ae.calls.findIndex((c, i) => i > on && c.startsWith('setValue ADBE Scale')));
});

test('time remap: a static value is one key holding it, since a keyed property refuses setValue; a shifted layer keys at layer time, its values untouched', () => {
  const doc = everyTrack();
  doc['comps'][0]['layers'][3]['timeRemap'] = k(30);
  const fixed = build(compile(doc));
  assert.equal(fixed.run['summary']['failed'], 0, JSON.stringify(warnings(fixed.run)));
  const p = nodeAt(layerOf(fixed.ae, 'Remapped'), ['ADBE Time Remapping']);
  assert.deepEqual((p['keys'] as Key[]).map((x) => x.v), [1]);
  assert.ok(fixed.ae.calls.includes('setValueAtKey ADBE Time Remapping 1'));
  const shifted = everyTrack();
  const layer = shifted['comps'][0]['layers'][3];
  layer['startTime'] = 6;
  layer['timeRemap'] = track(0, 15, 45);
  layer['timeRemap']['keys'].forEach((key: AnyRec) => { key['t'] += 6; });
  const s = build(compile(shifted));
  assert.equal(s.run['summary']['failed'], 0, JSON.stringify(warnings(s.run)));
  assert.deepEqual((nodeAt(layerOf(s.ae, 'Remapped'), ['ADBE Time Remapping'])['keys'] as Key[]).map((x) => [x.t, x.v]), [[0, 0], [0.5, 0.5], [1, 1.5]]);
  assert.ok(s.ae.calls.includes('setValuesAtTimes ADBE Time Remapping [0,0.5,1] [0,0.5,1.5]'));
  assert.equal(layerOf(s.ae, 'Remapped').startTime, 0.2);
});

test('keyed text documents: all keys at once as TextDocuments, the first document placed, HOLD only', () => {
  const { ae, run } = build(compile(everyTrack()));
  assert.equal(run['summary']['failed'], 0);
  assert.ok(ae.calls.includes('addText "one"'));
  assert.ok(ae.calls.includes('setValuesAtTimes ADBE Text Document [0,0.5,1] ["doc","doc","doc"]'));
  const keys = nodeAt(layerOf(ae, 'Animated text'), ['ADBE Text Properties', 'ADBE Text Document'])['keys'] as Key[];
  assert.deepEqual(keys.map((x) => (x.v as TextDocumentM).text), ['one', 'two', 'three']);
  assert.ok(keys.every((x) => interpOf(x.outI) === 'HOLD'));
  assert.equal(run['layers']['aeb:fig:2:3']['composedLineCount'], 1);
});

test('text animators: created after the placement, named, one range selector, the measured matchNames, in the tree the exporter reads', () => {
  const { ae, b, run } = build(compile(everyTrack()));
  const animators = nodeAt(layerOf(ae, 'Animated text'), ['ADBE Text Properties', 'ADBE Text Animators']);
  assert.deepEqual(animators['children'].map((c: AnyRec) => c['name']), ['aeb', 'by index']);
  const props = nodeAt(layerOf(ae, 'Animated text'), ['ADBE Text Properties', 'ADBE Text Animators', 'ADBE Text Animator:1', 'ADBE Text Animator Properties']);
  assert.deepEqual(props['children'].map((c: AnyRec) => c['mn']), ['ADBE Text Position 3D', 'ADBE Text Scale 3D', 'ADBE Text Rotation', 'ADBE Text Opacity', 'ADBE Text Fill Color',
    'ADBE Text Stroke Width', 'ADBE Text Track Type', 'ADBE Text Tracking Amount', 'ADBE Text Line Spacing']);
  const placement = ae.calls.findIndex((c) => c.startsWith('setValue ADBE Anchor Point') || c.startsWith('setValue ADBE Scale'));
  assert.ok(ae.calls.indexOf('addProperty ADBE Text Animators ADBE Text Animator') > placement);
  assert.ok(ae.calls.indexOf('addProperty ADBE Text Animators ADBE Text Animator') > ae.calls.indexOf('setValuesAtTimes ADBE Text Document [0,0.5,1] ["doc","doc","doc"]'));
  assert.deepEqual(ae.calls.filter((c) => c.startsWith('addProperty ADBE Text Animators') || c.startsWith('addProperty ADBE Text Selectors')), [
    'addProperty ADBE Text Animators ADBE Text Animator', 'addProperty ADBE Text Selectors ADBE Text Selector',
    'addProperty ADBE Text Animators ADBE Text Animator', 'addProperty ADBE Text Selectors ADBE Text Selector',
  ]);
  assert.deepEqual(codes(run).filter((c) => c === 'TEXT_ANIMATOR_FAILED'), []);
  // the real exporter walks what was built
  const before = ae.saves.length;
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  const exp = JSON.parse(decodeChannel(ae.saves[before]!.folders, 'export')) as AnyRec;
  const text = exp['comps'][0]['layers'].find((l: AnyRec) => l['identity']['token'] === 'aeb:fig:2:3');
  const tree = text['props']['children'].find((c: AnyRec) => c['mn'] === 'ADBE Text Properties')['children'].find((c: AnyRec) => c['mn'] === 'ADBE Text Animators');
  assert.equal(tree['children'][0]['name'], 'aeb');
  const tracking = tree['children'][0]['children'].find((c: AnyRec) => c['mn'] === 'ADBE Text Animator Properties')['children'].find((c: AnyRec) => c['mn'] === 'ADBE Text Tracking Amount');
  assert.deepEqual(tracking['keys'].map((x: AnyRec) => [x['t'], x['v'], x['ae']['interpOut']]), [[0, 200, 'BEZIER'], [0.5, 100, 'HOLD'], [1, 0, 'LINEAR']]);
});

test('range selector: Units before the triple, only the triple Units names, Advanced values by matchName', () => {
  const { ae, run } = build(compile(everyTrack()));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  const sel = (n: number) => nodeAt(layerOf(ae, 'Animated text'), ['ADBE Text Properties', 'ADBE Text Animators', `ADBE Text Animator:${n}`, 'ADBE Text Selectors', 'ADBE Text Selector:1']);
  const leaf = (g: AnyRec, mn: string): AnyRec => g['children'].find((c: AnyRec) => c['mn'] === mn);
  const adv = leaf(sel(2), 'ADBE Text Range Advanced');
  assert.deepEqual(['ADBE Text Range Units', 'ADBE Text Range Type2', 'ADBE Text Selector Mode', 'ADBE Text Range Shape'].map((mn) => leaf(adv, mn)['value']), [2, 3, 2, 2]);
  const units = ae.calls.indexOf('setValue ADBE Text Range Units 2');
  assert.ok(units > 0 && units < ae.calls.findIndex((c) => c.startsWith('setValuesAtTimes ADBE Text Index Start')));
  assert.equal(leaf(sel(2), 'ADBE Text Index Start')['keys'].length, 3);
  for (const mn of ['ADBE Text Percent Start', 'ADBE Text Percent End', 'ADBE Text Percent Offset']) {
    assert.equal(leaf(sel(2), mn)['keys'].length, 0, `${mn} stays untouched under Units 2`);
    assert.equal(leaf(sel(1), mn)['keys'].length, 3);
  }
  for (const mn of ['ADBE Text Index Start', 'ADBE Text Index End', 'ADBE Text Index Offset']) assert.equal(leaf(sel(1), mn)['keys'].length, 0);
});

test('the full-range selector of P2-25 writes nothing but its own addProperty', () => {
  const doc = everyTrack();
  doc['comps'][0]['layers'][0]['animators'] = [{ name: 'aeb', selectors: [selector()], props: { tracking: track(200, 100, 0) } }];
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  assert.deepEqual(ae.calls.filter((c) => / ADBE Text (Range|Selector|Percent|Index)/.test(c)), ['addProperty ADBE Text Selectors ADBE Text Selector']);
});

test('a text animator failure is TEXT_ANIMATOR_FAILED and layers[token].failed, and the other layers are built', () => {
  const doc = compile(everyTrack());
  const { ae, run } = build(doc, (m) => { m.afterKeyCall = (mn, ks) => { if (mn === 'ADBE Text Tracking Amount') ks.pop(); }; });
  const rec = run['layers']['aeb:fig:2:3'];
  assert.equal(rec['failed']['step'], 'text animator ADBE Text Tracking Amount');
  assert.match(rec['failed']['error'], /KEY_READBACK/);
  const w = warnings(run).filter((x) => x['code'] === 'TEXT_ANIMATOR_FAILED');
  assert.equal(w.length, 1);
  assert.equal(w[0]!['token'], 'aeb:fig:2:3');
  assert.equal(run['summary']['failed'], 1);
  assert.equal(run['summary']['built'], 4);
  assert.equal(layerOf(ae, 'Animated text').enabled, false);
});

test('gradient paints: static Type, Start and End before the preset, keyed Start and End after it, also when the preset fails', () => {
  const doc = compile(everyTrack());
  const { ae, run } = build(doc);
  assert.equal(run['summary']['presetFailures'], 0);
  const apply = ae.calls.findIndex((c) => c.startsWith('applyPreset'));
  assert.ok(ae.calls.findIndex((c) => c.startsWith('setValue ADBE Vector Grad Type')) < apply);
  assert.ok(ae.calls.findIndex((c) => c.startsWith('setValuesAtTimes ADBE Vector Grad Start Pt')) > apply);
  assert.ok(ae.calls.findIndex((c) => c.startsWith('setValuesAtTimes ADBE Vector Grad End Pt')) > apply);
  const fixed = everyTrack();
  fixed['comps'][0]['layers'][1]['contents'][0]['items'][10]['start'] = k([1, 2]);
  const st = build(compile(fixed));
  assert.ok(st.ae.calls.findIndex((c) => c.startsWith('setValue ADBE Vector Grad Start Pt')) < st.ae.calls.findIndex((c) => c.startsWith('applyPreset')));
  // the preset file is gone: the paint is disabled and its keys still stand, the Figma stops left to the human
  const failed = build(doc, undefined, { omit: (build(doc).b.doc['presets'] as AnyRec[]).map((p) => p['file']) });
  assert.equal(failed.run['summary']['failed'], 0);
  assert.equal(failed.run['summary']['presetFailures'], 2);
  assert.equal(failed.ae.calls.filter((c) => c.startsWith('setValuesAtTimes ADBE Vector Grad Start Pt')).length, 2);
});

test('keyed dashes: addProperty first, all three pairs and the offset keyed through the returned objects', () => {
  const { ae } = build(compile(everyTrack()));
  const dash = ae.calls.filter((c) => /(addProperty ADBE Vector Stroke Dashes|setValuesAtTimes ADBE Vector Stroke (Dash|Gap|Offset))/.test(c)).map((c) => c.split(' [')[0]);
  assert.deepEqual(dash.slice(0, 4), ['addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Dash 1', 'setValuesAtTimes ADBE Vector Stroke Dash 1', 'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Gap 1', 'setValuesAtTimes ADBE Vector Stroke Gap 1']);
  assert.ok(dash.includes('setValuesAtTimes ADBE Vector Stroke Gap 3'));
  assert.ok(dash.includes('setValuesAtTimes ADBE Vector Stroke Offset'));
});

test('comp markers keep their duration and label; a spring marker names its parameters at its frame on a shifted layer', () => {
  const doc = everyTrack();
  const layer = doc['comps'][0]['layers'][2];
  layer['markers'] = [{ t: 12, comment: 'spring k=220 c=18 m=1 v=0 settle=47' }];
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  const comp = ae.comps()[0]!;
  const cue = comp.markerNode.keys.find((x) => (x.v as AnyRec)['comment'] === 'intro')!;
  assert.deepEqual([cue.t, (cue.v as AnyRec)['duration'], (cue.v as AnyRec)['label']], [0.4, 0.6, 3]);
  const marks = (nodeAt(layerOf(ae, 'Separated'), ['ADBE Marker'])['keys'] as Key[]).map((x) => [x.t, (x.v as AnyRec)['comment']]);
  assert.ok(marks.some(([t, c]) => t === 0.4 && c === 'spring k=220 c=18 m=1 v=0 settle=47'), JSON.stringify(marks));
  const moved = everyTrack();
  moved['comps'][0]['layers'][2]['startTime'] = 6;
  moved['comps'][0]['layers'][2]['markers'] = [{ t: 18, comment: 'spring k=1 c=2 m=1 v=0 settle=9' }];
  const s = build(compile(moved));
  const shifted = (nodeAt(layerOf(s.ae, 'Separated'), ['ADBE Marker'])['keys'] as Key[]).find((x) => String((x.v as AnyRec)['comment']).startsWith('spring'))!;
  assert.equal(shifted.t, 0.4, 'written at layer time 12 frames, so frame 18 once the layer moves by 6');
});

test('raw effect parameters and extra trees carry keys in the same order; a refused one is a warning', () => {
  const doc = everyTrack();
  const shape = doc['comps'][0]['layers'][1];
  const raw = (v: AnyRec) => ({ kind: 'raw', matchName: 'ADBE Gaussian Blur 2', params: [{ matchName: 'ADBE Gaussian Blur 2-0001', value: v }] });
  shape['effects'] = [raw(track(0, 4, 8))];
  const ease = [{ speed: 1, influence: 30 }];
  shape['extra'] = [{ mn: 'ADBE Layer Styles', children: [{ mn: 'dropShadow/enabled', children: [{ mn: 'dropShadow/distance', type: 'OneD', keys: [
    { t: 0, v: 1, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease, easeOut: ease } }, { t: 30, v: 5, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease, easeOut: ease } },
  ] }] }] }];
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  assert.ok(ae.calls.includes('setValuesAtTimes ADBE Gaussian Blur 2-0001 [0,0.5,1] [0,4,8]'));
  assert.ok(ae.calls.includes('setValuesAtTimes dropShadow/distance [0,1] [1,5]'));
  assert.ok(ae.calls.some((c) => c.startsWith('setTemporalEaseAtKey dropShadow/distance 1')));
});

test('a dense bake: one setValuesAtTimes for the whole set, no per-key ease or type call, per-layer containment holds', () => {
  const N = 20000;
  const linear = [{ speed: 1, influence: 16.667 }];
  const dense = (make: (i: number) => unknown, spatial = false) => ({ keys: Array.from({ length: N }, (_, i) => ({ t: i, v: make(i), ae: {
    interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: linear, easeOut: linear, ...(spatial ? { tanIn: [0, 0, 0], tanOut: [0, 0, 0], spatialContinuous: false, spatialAutoBezier: false } : {}),
  } })) });
  const doc = everyTrack();
  doc['comps'][0]['durationFrames'] = N;
  const shape = doc['comps'][0]['layers'][1];
  shape['outPoint'] = N;
  shape['transform']['rotation'] = dense((i) => i % 360);
  shape['transform']['position'] = dense((i) => [i % 400, 0], true);
  const cpu0 = process.cpuUsage();
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  // CPU time, not wall time: the claim is the build's cost, and a loaded machine stretched this to 336 s of wall time
  const cpu = process.cpuUsage(cpu0);
  assert.ok((cpu.user + cpu.system) / 1e6 < 30, 'the mock build stays quick');
  assert.deepEqual(keysOn(ae, 'ADBE Rotate Z'), ['setValuesAtTimes ADBE Rotate Z']);
  assert.equal(ae.calls.filter((c) => /^setValueAtTime ADBE (Rotate Z|Position)/.test(c)).length, 0);
  assert.equal(ae.calls.filter((c) => c.startsWith('setValuesAtTimes ADBE Position ')).length, 1);
  assert.equal(ae.calls.filter((c) => /^(setTemporalEaseAtKey|setInterpolationTypeAtKey) ADBE Position /.test(c)).length, 0);
  assert.equal((nodeAt(layerOf(ae, 'Every shape track'), ['ADBE Transform Group', 'ADBE Rotate Z'])['keys'] as Key[]).length, N);
  // the same track failing leaves the rest of the comp standing
  const bad = build(compile(doc), (m) => { m.afterKeyCall = (mn, ks) => { if (mn === 'ADBE Rotate Z' && ks.length === N) ks.pop(); }; });
  assert.equal(bad.run['summary']['failed'], 1);
  assert.equal(bad.run['summary']['built'], 4);
  assert.match(bad.run['layers']['aeb:fig:2:1']['failed']['error'], /KEY_READBACK/);
});

test('sub-frame keys are compared at 1e-4 s; a key at the comp end is written', () => {
  const doc = everyTrack();
  const linear = [{ speed: 0, influence: 16.667 }];
  const plain = { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: linear, easeOut: linear };
  doc['comps'][0]['layers'][1]['transform']['rotation'] = { keys: [{ t: 0, v: 0, ae: plain }, { t: 7.5, v: 9, ae: plain }, { t: 60, v: 90, ae: plain }] };
  const { ae, run } = build(compile(doc));
  assert.equal(run['summary']['failed'], 0, JSON.stringify(warnings(run)));
  assert.ok(ae.calls.includes('setValuesAtTimes ADBE Rotate Z [0,0.25,2] [0,9,90]'));
});
