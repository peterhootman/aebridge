// Runtime tests: the hand-written ES3 builder and exporter executed in node:vm against runtime/test/mock-ae.ts.
// Run: node --experimental-strip-types --test runtime/test/*.test.ts (after node scripts/build-runtime.mjs,
// because the tests load runtime/dist/).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { MockAE } from './mock-ae.ts';
import { decodeChannel, installBundle, loadFixture, runBuild } from './bundle.ts';

type AnyRec = Record<string, any>;

function build(opts: { mutate?: (ir: AnyRec) => void; version?: string; prefOn?: boolean; options?: AnyRec; prepare?: (ae: MockAE) => void } = {}) {
  const ae = new MockAE({ ...(opts.version ? { version: opts.version } : {}), prefOn: opts.prefOn === true });
  opts.prepare?.(ae);
  const ir = loadFixture() as AnyRec;
  opts.mutate?.(ir);
  const b = installBundle(ae, ir, opts.options ? { options: opts.options } : {});
  const run = runBuild(ae, b) as AnyRec;
  return { ae, b, run, ir };
}

// Values from inside the vm context have that realm's prototypes; compare them as plain JSON.
function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

function codes(run: AnyRec): string[] {
  return Array.from(run['warnings'] as ArrayLike<AnyRec>, (w) => String(w['code']));
}

function callIndex(ae: MockAE, prefix: string, from = 0): number {
  for (let i = from; i < ae.calls.length; i++) if (ae.calls[i]!.startsWith(prefix)) return i;
  return -1;
}

test('the mock context is ExtendScript-like: no JSON, no array extras, no Object.keys', () => {
  const ae = new MockAE();
  assert.equal(ae.run('typeof JSON'), 'undefined');
  assert.equal(ae.run('typeof Array.prototype.map'), 'undefined');
  assert.equal(ae.run('typeof Object.keys'), 'undefined');
});

test('aeb-stringify: ASCII output that JSON.parse reads back exactly', () => {
  const { ae, b } = build();
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  const value = {
    s: 'quote " backslash \\ tab \t cr \r lf \n e-acute \u00e9 ideographs \u4e2d\u6587 emoji \ud83d\ude00 ls \u2028 ps \u2029 ctl \u0001',
    n: [0, -0, 1.5, -2e-7, 1e21, 123456789],
    nested: { a: [[1, [2, [3]]], { b: null, c: true, d: false }] },
    empty: { o: {}, a: [] },
  };
  ae.context['__in'] = value;
  const out = ae.run('AEB.stringify(__in)') as string;
  assert.ok(/^[\x20-\x7e]*$/.test(out), 'pure printable ASCII');
  assert.ok(!out.includes('\u2028') && out.includes('\\u2028'), 'U+2028 escaped');
  const back = JSON.parse(out);
  assert.deepEqual(back, { ...value, n: [0, 0, 1.5, -2e-7, 1e21, 123456789] });
  ae.context['__in'] = { a: Number.NaN, b: Number.POSITIVE_INFINITY, c: undefined, d: () => 1, e: [undefined, () => 1, Number.NaN] };
  assert.equal(ae.run('AEB.stringify(__in)'), '{"a":null,"b":null,"e":[null,null,null]}');
});

test('aeb-stringify: 5000 levels of nesting without recursion, and the depth cap', () => {
  const { ae, b } = build();
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  const text = ae.run('(function () { var root = { v: 0 }, cur = root, i; for (i = 1; i < 5000; i++) { cur.c = [{ v: i }]; cur = cur.c[0]; } return AEB.stringify(root); }())') as string;
  let depth = 0;
  let node = JSON.parse(text);
  while (node.c) { node = node.c[0]; depth++; }
  assert.equal(depth, 4999);
  assert.throws(() => ae.run('AEB.stringify([[[[1]]]], 3)'), /AEB_STRINGIFY_DEPTH/);
});

test('aeb-stringify: the same text as JSON.stringify across its flush, and no array in it grows with the document', () => {
  const { ae, b } = build();
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  const long = `${'q"\\'.repeat(3000)}\u00e9`;
  const doc = { a: [1, -2.5, null, true, 'x'], long, keys: Array.from({ length: 3000 }, (_, i) => ({ t: i / 30, v: [i, i * 0.25], name: `key ${i}`, on: i % 2 === 0, empty: [], none: {} })) };
  (ae as unknown as { run(s: string): unknown }).run(`var __d = ${JSON.stringify(doc).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)}; 0`);
  const text = ae.run(`(function () {
    var P = Array.prototype, push = P.push, top = 0, out;
    P.push = function () { var n = push.apply(this, arguments); if (n > top) { top = n; } return n; };
    try { out = AEB.stringify(__d); } finally { P.push = push; }
    return out + '#' + top;
  }())`) as string;
  const cut = text.lastIndexOf('#');
  assert.ok(text.length > 100000);
  assert.deepEqual(JSON.parse(text.slice(0, cut)), doc);
  const plain = JSON.stringify(doc).replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);
  assert.equal(text.slice(0, cut), plain, 'byte for byte');
  assert.ok(Number(text.slice(cut + 1)) <= 3000 / 5, `the longest array stringify pushed to held ${text.slice(cut + 1)} members`);
});

test('aeb-stringify: AEB.rawJson goes through as it is, inside arrays and objects', () => {
  const { ae, b } = build();
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  assert.equal(ae.run(`AEB.stringify({ a: [AEB.rawJson('{"x":1}'), 2], b: AEB.rawJson('[3]') })`), '{"a":[{"x":1},2],"b":[3]}');
});

test('aeb-stringify: crc32 matches zlib', () => {
  const { ae, b } = build();
  ae.runFile(`${b.dir}/lib/aeb-stringify.jsx`);
  for (const s of ['', 'a', '{"aebExport":1}', 'x'.repeat(1000)]) {
    ae.context['__s'] = s;
    assert.equal(ae.run('AEB.crc32(__s)'), zlib.crc32(Buffer.from(s, 'latin1')).toString(16).padStart(8, '0'));
  }
});

test('aeb-evidence: chunks of at most 200 characters, never next to a space, joined back exactly', () => {
  const { ae, b } = build();
  ae.runFile(`${b.dir}/lib/aeb-evidence.jsx`);
  const pieces: string[] = [];
  for (let i = 0; i < 400; i++) pieces.push(`"k${i}":"value with spaces ${i}   and more"`);
  const text = '{' + pieces.join(',') + '}';
  ae.context['__t'] = text;
  const chunks = Array.from(ae.run('AEB.evidence.chunk(__t, 200)') as ArrayLike<string>);
  assert.equal(chunks.join(''), text);
  for (const c of chunks) {
    assert.ok(c.length <= 200 && c.length > 0);
    assert.notEqual(c[0], ' ');
    assert.notEqual(c[c.length - 1], ' ');
  }
  // a run of spaces longer than the window: the spaces are rewritten as the JSON escape, same parsed value
  const spaced = JSON.stringify({ s: 'a' + ' '.repeat(450) + 'b' });
  ae.context['__t'] = spaced;
  const c2 = Array.from(ae.run('AEB.evidence.chunk(__t, 200)') as ArrayLike<string>);
  assert.deepEqual(JSON.parse(c2.join('')), JSON.parse(spaced));
  for (const c of c2) assert.ok(c.length <= 200 && c[0] !== ' ' && c[c.length - 1] !== ' ');
  ae.context['__t'] = text;
  const parts = Array.from(ae.run('AEB.evidence.parts(__t, 5000)') as ArrayLike<string>);
  assert.ok(parts.length > 2);
  assert.equal(parts.join(''), text);
});

test('a spatial key that reads what its block asks is left alone, and one that reads otherwise is written (ruling L-29, p34)', () => {
  const asMeasured = build().ae.calls.filter((c) => /^setSpatial\w+AtKey ADBE Position/.test(c));
  assert.ok(asMeasured.length > 0);
  assert.ok(asMeasured.every((c) => c.startsWith('setSpatialContinuousAtKey')), 'a new key reads continuous true, zero tangents, auto-Bezier false');
  const { ae } = build({
    prepare: (mock) => {
      mock.afterKeyCall = (mn, keys) => {
        if (mn !== 'ADBE Position') return;
        for (const k of keys) Object.assign(k, { tin: [5, 5, 0], tout: [5, 5, 0], sauto: true, scont: false });
      };
    },
  });
  assert.ok(ae.calls.includes('setSpatialTangentsAtKey ADBE Position 1 [0,0,0] [0,0,0]'), 'an AE whose new keys read otherwise still gets the block');
  assert.ok(ae.calls.includes('setSpatialAutoBezierAtKey ADBE Position 1 false'));
  assert.equal(ae.calls.filter((c) => c.startsWith('setSpatialContinuousAtKey ADBE Position')).length, 0, 'continuous already reads false');
  // a tangent that differs in one element alone is a tangent that differs
  const yOnly = build({
    prepare: (mock) => {
      mock.afterKeyCall = (mn, keys) => {
        if (mn !== 'ADBE Position') return;
        for (const k of keys) Object.assign(k, { tin: [0, 5, 0], tout: [0, 0, 5] });
      };
    },
  });
  assert.ok(yOnly.ae.calls.includes('setSpatialTangentsAtKey ADBE Position 1 [0,0,0] [0,0,0]'), 'the first element reads right and the rest do not');
});

test('Phase 0 fixture: builds 3 layers, closed comp, measured key order, run.json through the folder channel', () => {
  const { ae, b, run } = build();
  assert.deepEqual(ae.violations, []);
  assert.deepEqual(ae.alerts, [], 'no modal alert');
  assert.equal(ae.undoDepth, 0, 'undo groups balanced');
  const s = run['summary'] as AnyRec;
  assert.equal(s['layers'], 3);
  assert.equal(s['built'], 3);
  assert.equal(s['failed'], 0);
  assert.equal(s['textLayers'], 1);
  assert.deepEqual(codes(run), ['FONT_SYNC_FROZEN']);
  assert.equal(run['calibration'], '26.5-mac');
  assert.equal((run['pref'] as AnyRec)['state'], 'off');
  assert.equal(run['channel'], 'folders');
  assert.equal(run['projectPath'], `${b.dir}/Phase0.aep`);

  // layers built bottom-up so the IR order is the AE order; the viewer opens once, at the end
  const added = ae.calls.filter((c) => c.startsWith('addLayer '));
  assert.deepEqual(added, ['addLayer shape', 'addLayer shape', 'addLayer text']);
  const comp = ae.comps()[0]!;
  assert.deepEqual(comp.layerList.map((l) => l.name), ['Hello bridge', 'Card', '\u25a0 BG']);
  assert.ok(callIndex(ae, 'openInViewer') > callIndex(ae, 'endUndoGroup'));

  // opacity: all keys at once, then eases, never a LINEAR re-assert
  const sv = callIndex(ae, 'setValuesAtTimes ADBE Opacity');
  assert.ok(sv > 0);
  assert.equal(ae.calls[sv], 'setValuesAtTimes ADBE Opacity [0,0.5] [0,100]');
  assert.ok(callIndex(ae, 'setTemporalEaseAtKey ADBE Opacity 1', sv) > sv);
  assert.equal(ae.calls.filter((c) => /setInterpolationTypeAtKey .* LINEAR LINEAR/.test(c)).length, 0);
  // Position is ThreeD_SPATIAL: 3-element values and 3-element tangents
  assert.ok(ae.calls.includes('setValuesAtTimes ADBE Position [0,0.5] [[200,170,0],[200,150,0]]'));
  assert.ok(ae.calls.includes('setValue ADBE Scale [100,100,100]'));
  assert.ok(ae.calls.includes('setValue ADBE Vector Fill Color [1,0,0,1]'));

  // text: point text by addText, explicit leading, font found in the same run
  assert.ok(ae.calls.includes('addText "Hello bridge"'));
  const textRec = (run['layers'] as AnyRec)['aeb:fig:1:4'];
  assert.equal(textRec['font']['status'], 'found');
  assert.equal(textRec['composedLineCount'], 1);
  assert.deepEqual(plain(textRec['baselineLocs']).slice(0, 2), [0, 0]);

  // identity and markers
  assert.deepEqual(comp.layerList.map((l) => l.comment), ['aeb:fig:1:4', 'aeb:fig:1:3', 'aeb:cl:01JBG7QZ7V3M2X9K4N5P6R8SBG']);
  const marker = comp.markerNode.keys[0]!.v as AnyRec;
  assert.equal(marker['comment'], 'aeb');
  assert.equal((marker['getParameters']() as AnyRec)['buildId'], '01JBUILD0000000000000PHASE');
  assert.equal(comp.layerList[2]!.locked, true);
  assert.ok(callIndex(ae, 'locked') > callIndex(ae, 'setValueAtTime ADBE Marker', callIndex(ae, 'addText')));

  // frames at 8 bpc after openInViewer, first and last frame
  assert.deepEqual(ae.frames.map((f) => [f.path, f.bpc, f.afterViewer]), [
    [`${b.dir}/EVIDENCE/frame-0.png`, 8, true],
    [`${b.dir}/EVIDENCE/frame-59.png`, 8, true],
  ]);
  assert.deepEqual(plain(run['frames']), [{ n: 0, file: 'EVIDENCE/frame-0.png', written: true }, { n: 59, file: 'EVIDENCE/frame-59.png', written: true }]);

  // evidence: run-01.aep carries the channel, the working project does not
  assert.deepEqual(ae.saves.map((x) => x.path), [`${b.dir}/EVIDENCE/run-01.aep`, `${b.dir}/Phase0.aep`]);
  const evidence = ae.saves[0]!;
  assert.ok(evidence.folders.includes('AEB evidence (safe to delete)'));
  for (const f of evidence.folders.filter((n) => n.startsWith('AEB:'))) {
    const chunk = f.split(':').slice(3).join(':');
    assert.ok(chunk.length <= 200 && chunk[0] !== ' ' && chunk[chunk.length - 1] !== ' ', f);
  }
  assert.ok(!ae.saves[1]!.folders.some((n) => n.startsWith('AEB')), 'channel folders removed before the working save');
  const parsed = JSON.parse(decodeChannel(evidence.folders, 'run'));
  assert.deepEqual(parsed, JSON.parse(JSON.stringify(run)));
  assert.equal(parsed['buildId'], '01JBUILD0000000000000PHASE');
  assert.equal(parsed['chunks'].length, 2);
  // the report palette shows the JSON and a checksum line
  const report = ae.windows.find((w) => w.title.startsWith('aebridge report'))!;
  assert.ok(report.texts.some((t) => t.includes('#aeb-crc32 ')));
});

test('exporter: ExportDoc of the Phase 0 build through the folder channel', () => {
  const { ae, b } = build();
  const before = ae.saves.length;
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.deepEqual(ae.saves.slice(before).map((x) => x.path), [`${b.dir}/EVIDENCE/export-01.aep`, `${b.dir}/Phase0.aep`]);
  const doc = JSON.parse(decodeChannel(ae.saves[before]!.folders, 'export')) as AnyRec;
  assert.equal(doc['aebExport'], 1);
  assert.equal(doc['buildId'], '01JBUILD0000000000000PHASE');
  assert.equal(doc['scope'], 'full');
  assert.equal(doc['channel'], 'folders');
  const comp = doc['comps'][0];
  assert.equal(comp['id'], 'fig:1:1');
  assert.deepEqual(comp['settings'], { width: 400, height: 300, fps: 30, duration: 2, bgColor: [0.941, 0.941, 0.941], workArea: [0, 2], hideShyLayers: true });
  assert.deepEqual(comp['layers'].map((l: AnyRec) => l['identity']['token']), ['aeb:fig:1:4', 'aeb:fig:1:3', 'aeb:cl:01JBG7QZ7V3M2X9K4N5P6R8SBG']);
  const card = comp['layers'][1];
  assert.equal(card['source']['kind'], 'shape');
  assert.equal(card['flags']['label'], 8);
  const xf = card['props']['children'].find((c: AnyRec) => c['mn'] === 'ADBE Transform Group');
  const opacity = xf['children'].find((c: AnyRec) => c['mn'] === 'ADBE Opacity');
  assert.deepEqual(opacity['keys'].map((k: AnyRec) => [k['t'], k['v'], k['ae']['interpOut'], k['ae']['easeOut'][0]['influence']]), [[0, 0, 'BEZIER', 33.33], [0.5, 100, 'BEZIER', 33.33]]);
  const position = xf['children'].find((c: AnyRec) => c['mn'] === 'ADBE Position');
  assert.deepEqual(position['keys'][0]['ae']['tanOut'], [0, 0, 0]);
  assert.ok(!xf['children'].some((c: AnyRec) => c['mn'] === 'ADBE Orientation'), '3D-only transform members are not exported');
  const group = card['props']['children'].find((c: AnyRec) => c['mn'] === 'ADBE Root Vectors Group')['children'][0];
  const items = group['children'].find((c: AnyRec) => c['mn'] === 'ADBE Vectors Group')['children'];
  assert.deepEqual(items.map((i: AnyRec) => i['mn']), ['ADBE Vector Shape - Rect', 'ADBE Vector Graphic - Stroke', 'ADBE Vector Graphic - Fill']);
  assert.deepEqual(items[0]['children'].find((c: AnyRec) => c['mn'] === 'ADBE Vector Rect Size')['value'], [200, 120]);
  const text = comp['layers'][0]['props']['children'].find((c: AnyRec) => c['mn'] === 'ADBE Text Properties')['children'][0]['value'];
  // the IR's TextDocument field names with AE's values (the native form of src/build/leaves.ts), AE extras in `ae`
  assert.equal(text['text'], 'Hello bridge');
  assert.equal(text['font'], 'Helvetica');
  assert.equal(text['size'], 36);
  assert.deepEqual(text['fill'], [1, 1, 1]);
  assert.equal(text['tracking'], 0);
  assert.equal(text['leading'], 43.2);
  assert.equal(text['justification'], 0);
  assert.deepEqual(text['runs'], []);
  assert.equal(text['box'], undefined);
  assert.equal(text['ae']['autoLeading'], false);
  assert.equal(text['ae']['justification'], 'LEFT_JUSTIFY');
  assert.equal(text['ae']['composedLineCount'], 1);
  // layer markers are the 'ADBE Marker' leaf, seconds
  const markers = comp['layers'][0]['props']['children'][0];
  assert.deepEqual(markers, { mn: 'ADBE Marker', type: 'Custom', value: [{ t: 0, comment: 'aeb', params: { id: 'fig:1:4', nodeId: '1:4', fileKey: 'PHASE0FIXTURE', url: '' }, protected: true }] });
  assert.equal(comp['layers'][0]['props']['enabled'], true);
  assert.equal(doc['app']['engine'], 'ExtendScript');
  // a second export takes the next number
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.ok(ae.saves.some((x) => x.path === `${b.dir}/EVIDENCE/export-02.aep`));
});

test('exporter: a layer without a token goes out as it stands, and nothing is written to it (P3-28)', () => {
  const { ae, b } = build();
  const comp = ae.comps()[0]!;
  comp.layerList[1]!.comment = 'a note by the animator';
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.equal(comp.layerList[1]!.comment, 'a note by the animator');
  const doc = JSON.parse(decodeChannel(ae.saves[ae.saves.length - 2]!.folders, 'export')) as AnyRec;
  const ident = doc['comps'][0]['layers'][1]['identity'];
  assert.equal(ident['token'], '');
  assert.equal(ident['comment'], 'a note by the animator');
});

test('dashes: addProperty before setValue, Dash n and Gap n from (j - 1) % 2, offset added', () => {
  const { ae, run } = build({
    mutate: (ir) => {
      const stroke = ir['comps'][0]['layers'][1]['contents'][0]['items'][1];
      stroke['dashes'] = [{ dash: { k: 8 }, gap: { k: 4 } }, { dash: { k: 2 }, gap: { k: 4 } }];
      stroke['dashOffset'] = { k: 3 };
      const bg = ir['comps'][0]['layers'][2]['contents'][0]['items'];
      bg.push({ kind: 'stroke', id: 'bgstroke', name: 'Stroke 2', enabled: true, color: { k: [0, 0, 0] }, opacity: { k: 100 }, width: { k: 1 }, cap: 1, join: 1, miterLimit: 4,
        dashes: [{ dash: { k: 5 }, gap: { k: 1 } }, { dash: { k: 6 }, gap: null }] });
    },
  });
  assert.equal((run['summary'] as AnyRec)['failed'], 0, JSON.stringify(run['warnings']));
  const seq = ae.calls.filter((c) => /Stroke (Dash|Gap|Offset)/.test(c));
  assert.deepEqual(seq, [
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Dash 1', 'setValue ADBE Vector Stroke Dash 1 5',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Gap 1', 'setValue ADBE Vector Stroke Gap 1 1',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Dash 2', 'setValue ADBE Vector Stroke Dash 2 6',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Offset', 'setValue ADBE Vector Stroke Offset 0',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Dash 1', 'setValue ADBE Vector Stroke Dash 1 8',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Gap 1', 'setValue ADBE Vector Stroke Gap 1 4',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Dash 2', 'setValue ADBE Vector Stroke Dash 2 2',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Gap 2', 'setValue ADBE Vector Stroke Gap 2 4',
    'addProperty ADBE Vector Stroke Dashes ADBE Vector Stroke Offset', 'setValue ADBE Vector Stroke Offset 3',
  ]);
});

test('keys: HOLD, BEZIER plus HOLD, LINEAR untouched, Scale arity padded, roving, separated position', () => {
  const ease = (i: number) => [{ speed: 0, influence: i }];
  const { ae, run } = build({
    mutate: (ir) => {
      const card = ir['comps'][0]['layers'][1];
      card['transform']['rotation'] = { keys: [
        { t: 0, v: 0, ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease(16.667), easeOut: ease(16.667) } },
        { t: 10, v: 45, ae: { interpIn: 'HOLD', interpOut: 'HOLD', easeIn: [], easeOut: [] } },
        { t: 20, v: 90, ae: { interpIn: 'BEZIER', interpOut: 'HOLD', easeIn: ease(50), easeOut: ease(50) } },
      ] };
      card['transform']['scale'] = { keys: [
        { t: 0, v: [100, 100], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(40), easeOut: ease(40) } },
        { t: 30, v: [50, 50], ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(40), easeOut: ease(40) } },
      ] };
      const tan = { tanIn: [0, 0, 0], tanOut: [0, 0, 0] };
      card['transform']['position'] = { keys: [
        { t: 0, v: [0, 0], ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease(16.667), easeOut: ease(16.667), ...tan } },
        { t: 15, v: [50, 0], ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease(16.667), easeOut: ease(16.667), roving: true, ...tan } },
        { t: 30, v: [100, 0], ae: { interpIn: 'LINEAR', interpOut: 'LINEAR', easeIn: ease(16.667), easeOut: ease(16.667), ...tan } },
      ] };
      const text = ir['comps'][0]['layers'][0];
      text['transform']['position'] = { separated: true, x: { keys: [
        { t: 0, v: 100, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(33.33), easeOut: ease(33.33) } },
        { t: 10, v: 120, ae: { interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(33.33), easeOut: ease(33.33) } },
      ] }, y: { k: 160 } };
    },
  });
  assert.deepEqual(ae.violations, []);
  assert.equal((run['summary'] as AnyRec)['failed'], 0, JSON.stringify(run['warnings']));
  // rotation: key 1 LINEAR untouched, key 2 HOLD by setInterpolationTypeAtKey, key 3 ease then HOLD out
  const rot = ae.calls.filter((c) => c.includes('ADBE Rotate Z') && !c.startsWith('setValue '));
  assert.deepEqual(rot.map((c) => c.split(' [')[0]), [
    'setValuesAtTimes ADBE Rotate Z',
    'setInterpolationTypeAtKey ADBE Rotate Z 2 HOLD HOLD',
    'setTemporalEaseAtKey ADBE Rotate Z 3',
    'setInterpolationTypeAtKey ADBE Rotate Z 3 BEZIER HOLD',
  ]);
  // Scale is ThreeD: one ease in the block, three in the call, EASE_ARITY_ADJUSTED once
  assert.ok(ae.calls.some((c) => c.startsWith('setTemporalEaseAtKey ADBE Scale 1 [{"speed":0,"influence":40},{"speed":0,"influence":40},{"speed":0,"influence":40}]')));
  assert.deepEqual(Array.from(run['easeArityAdjusted'] as ArrayLike<AnyRec>, (e) => [e['matchPath'], e['from'], e['to']]), [['ADBE Transform Group/ADBE Scale', 1, 3]]);
  assert.equal(codes(run).filter((c) => c === 'EASE_ARITY_ADJUSTED').length, 1);
  // roving: AE moves the middle key; its time is recorded
  const rec = (run['layers'] as AnyRec)['aeb:fig:1:3'];
  assert.equal(rec['rovingTimes']['ADBE Transform Group/ADBE Position'].length, 1);
  // separated: switched on before any key on Position_0
  const sep = callIndex(ae, 'dimensionsSeparated ADBE Position true');
  assert.ok(sep > 0 && sep < callIndex(ae, 'setValuesAtTimes ADBE Position_0'));
  assert.ok(ae.calls.includes('setValue ADBE Position_1 160'));
});

test('box text: two-argument addBoxText, pinned first baseline on 26.5, readback solve below 24.6', () => {
  const box = (ir: AnyRec) => {
    const t = ir['comps'][0]['layers'][0];
    t['doc']['k']['box'] = { size: [200, 100], vAlign: 'TOP' };
    t['transform']['position'] = { k: [220, 160] };
  };
  const pinned = build({ mutate: box });
  assert.ok(pinned.ae.calls.includes('addBoxText [200,100] "Hello bridge"'));
  // anchor [-w/2, -h/2 + predicted.firstBaselineFromTop] = [-100, -50 + 25.884]
  assert.ok(pinned.ae.calls.includes('setValue ADBE Anchor Point [-100,-24.116,0]'), pinned.ae.calls.filter((c) => c.includes('Anchor')).join('\n'));
  const pinnedLayer = pinned.ae.comps()[0]!.layerList[0]!;
  const pinnedDoc = (pinnedLayer.root.children.find((c) => c.mn === 'ADBE Text Properties') as unknown as { children: { value: AnyRec }[] }).children[0]!.value;
  assert.equal(pinnedDoc['boxFirstBaselineAlignmentMinimum'], 25.884);
  assert.equal(pinnedDoc['autoLeading'], false);
  assert.equal(pinnedDoc['leading'], 43.2);
  assert.equal(codes(pinned.run).includes('TEXT_BASELINE_READBACK'), false);
  // 24.0 has no pin: the anchor is seeded from aeFirstBaselineFromTop (20 here), then its y is moved onto
  // baselineLocs[1] (the mock hangs the first baseline 0.719 em below the box top)
  const old = build({
    mutate: (ir) => {
      box(ir);
      ir['comps'][0]['layers'][0]['place']['predicted']['aeFirstBaselineFromTop'] = 20;
    },
    version: '24.0x10',
  });
  const anchorCalls = old.ae.calls.filter((c) => c.startsWith('setValue ADBE Anchor Point'));
  const y = -50 + 0.719 * 36;
  // the BG and Card anchors come first (layers are built bottom-up); the text layer's two writes are last
  assert.deepEqual(anchorCalls.slice(-2), ['setValue ADBE Anchor Point [-100,-30,0]', `setValue ADBE Anchor Point [-100,${y},0]`]);
  assert.ok(codes(old.run).includes('TEXT_BASELINE_READBACK'));
  assert.equal(old.run['calibration'], 'default');
  assert.ok(codes(old.run).includes('CALIBRATION_DEFAULT'));
});

test('containment: a failing layer gets a FAILED AT marker and is disabled, the rest still builds', () => {
  const { ae, run } = build({
    mutate: (ir) => {
      ir['comps'][0]['layers'][1]['contents'][0]['items'].unshift({ kind: 'path', id: 'badpath', name: 'Path 1', enabled: true, direction: 1, path: { k: { ref: 'nope' } } });
    },
  });
  const s = run['summary'] as AnyRec;
  assert.equal(s['failed'], 1);
  assert.equal(s['built'], 2);
  const rec = (run['layers'] as AnyRec)['aeb:fig:1:3'];
  assert.match(rec['failed']['error'], /PATH_REF_MISSING/);
  const comp = ae.comps()[0]!;
  const notes = comp.markerNode.keys.map((k) => [k.t, (k.v as AnyRec)['comment']]);
  assert.deepEqual(notes[1], [1 / 30, 'AEB FAILED AT fig:1:3/shape badpath ADBE Vector Shape']);
  assert.equal(comp.layerList.find((l) => l.name === 'Card')!.enabled, false);
  assert.ok(ae.saves.length === 2, 'evidence still saved');
});

test('stopOnError stops after the first failure', () => {
  const { run } = build({
    options: { stopOnError: true },
    mutate: (ir) => {
      ir['comps'][0]['layers'][2]['contents'][0]['items'].unshift({ kind: 'path', id: 'badpath', name: 'Path 1', enabled: true, direction: 1, path: { k: { ref: 'nope' } } });
    },
  });
  const s = run['summary'] as AnyRec;
  assert.equal(s['failed'], 1);
  assert.equal(s['built'], 0);
  assert.equal(s['layers'], 1);
});

test('an open project with unsaved changes is refused and left untouched', () => {
  const ae = new MockAE();
  const ir = loadFixture() as AnyRec;
  const b = installBundle(ae, ir);
  (ae.project['items'] as AnyRec)['addFolder']('my work');
  ae.project['dirty'] = true;
  const run = runBuild(ae, b) as AnyRec;
  assert.match(run['fatal']['error'], /PROJECT_NOT_SAVED/);
  assert.deepEqual(ae.saves, []);
  assert.deepEqual(ae.folderNames(), ['my work']);
  const report = ae.windows.find((w) => w.title.startsWith('aebridge report'))!;
  assert.ok(report.texts.some((t) => t.includes('STOPPED at project')));
});

test('with the write preference on: EVIDENCE/run.json is written too, and channel file skips the folders', () => {
  const auto = build({ prefOn: true });
  assert.ok(auto.ae.vfs.files.has(`${auto.b.dir}/EVIDENCE/run.json`));
  assert.equal(JSON.parse(auto.ae.vfs.files.get(`${auto.b.dir}/EVIDENCE/run.json`)!)['buildId'], '01JBUILD0000000000000PHASE');
  assert.equal(auto.ae.saves.length, 2);
  const file = build({ prefOn: true, options: { channel: 'file' } });
  assert.equal(file.run['channel'], 'file');
  assert.deepEqual(file.ae.saves.map((s) => s.path), [`${file.b.dir}/Phase0.aep`]);
});

test('styled runs: applied through characterRange on 24.3+ and read back as runs by the exporter', () => {
  const { ae, b, run } = build({
    mutate: (ir) => {
      ir['comps'][0]['layers'][0]['doc']['k']['runs'] = [{ start: 0, end: 5, size: 48, fill: [1, 0, 0] }];
    },
  });
  assert.equal((run['summary'] as AnyRec)['failed'], 0, JSON.stringify(run['warnings']));
  const before = ae.saves.length;
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  const doc = JSON.parse(decodeChannel(ae.saves[before]!.folders, 'export')) as AnyRec;
  const text = doc['comps'][0]['layers'][0]['props']['children'].find((c: AnyRec) => c['mn'] === 'ADBE Text Properties')['children'][0]['value'];
  assert.deepEqual(text['runs'], [
    { start: 0, end: 5, font: 'Helvetica', size: 48, fill: [1, 0, 0], tracking: 0 },
    { start: 5, end: 12, font: 'Helvetica', size: 36, fill: [1, 1, 1], tracking: 0 },
  ]);
  const old = build({
    version: '24.0x10',
    mutate: (ir) => {
      ir['comps'][0]['layers'][0]['doc']['k']['runs'] = [{ start: 0, end: 5, size: 48 }];
    },
  });
  assert.ok(codes(old.run).includes('TEXT_RUNS_SKIPPED'));
});

/** The text document the exporter sends for the Phase 0 build's first text, built with `text` and `runs` on `version`. */
function exportedText(text: string, runs: AnyRec[], version?: string): AnyRec {
  const { ae, b, run } = build({
    ...(version !== undefined ? { version } : {}),
    mutate: (ir) => {
      const k = ir['comps'][0]['layers'][0]['doc']['k'];
      k['text'] = text;
      k['runs'] = runs;
    },
  });
  assert.equal((run['summary'] as AnyRec)['failed'], 0, JSON.stringify(run['warnings']));
  const before = ae.saves.length;
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  const doc = JSON.parse(decodeChannel(ae.saves[before]!.folders, 'export')) as AnyRec;
  return doc['comps'][0]['layers'][0]['props']['children'].find((c: AnyRec) => c['mn'] === 'ADBE Text Properties')['children'][0]['value'] as AnyRec;
}

/** Every other character from the second sized 48 over a text of `n` characters: a run boundary at every character. */
const alternating = (n: number): AnyRec[] => Array.from({ length: Math.floor(n / 2) }, (_, i) => ({ start: 2 * i + 1, end: 2 * i + 2, size: 48 }));
const spans = (t: AnyRec): number[][] => (t['runs'] as AnyRec[]).map((r) => [r['start'] as number, r['end'] as number]);

test('styled runs: the scan reads a text of 2,000 alternating characters whole, and on one character more it says the runs went unread, never runs [] (F-run-scan-limit-drift)', () => {
  // 2,000 alternating characters take 3,999 pops of the halving scan and 2,001 take 4,001: the two sides of RUN_SCAN_LIMIT 4000, which bounds a list near 2,000 runs, far under the 10,000 member rule
  const whole = exportedText('a'.repeat(2000), alternating(2000));
  assert.equal((whole['runs'] as AnyRec[]).length, 2000);
  assert.deepEqual(spans(whole).slice(-2), [[1998, 1999], [1999, 2000]]);
  assert.deepEqual([(whole['runs'] as AnyRec[])[1]?.['size'], (whole['runs'] as AnyRec[])[0]?.['size']], [48, 36]);
  assert.equal(whole['ae']['runsUnread'], undefined);
  const past = exportedText('a'.repeat(2001), alternating(2001));
  assert.ok(!('runs' in past), 'no runs list, which would read as one style');
  assert.match(String(past['ae']['runsUnread']), /^scan limit/);
});

test('styled runs: AE 24.3 and later read the runs, 24.2 says they went unread (F-characterrange-gate-24-4)', () => {
  for (const version of ['24.3x55', '24.4x1', '25.0x1', '26.5x89']) {
    const t = exportedText('Hello world', [{ start: 6, end: 11, size: 48 }], version);
    assert.deepEqual(spans(t), [[0, 6], [6, 11]], version);
    assert.equal((t['runs'] as AnyRec[])[1]?.['size'], 48, version);
    assert.equal(t['ae']['runsUnread'], undefined, version);
  }
  const old = exportedText('Hello world', [], '24.2x10');
  assert.ok(!('runs' in old), 'a version with no characterRange cannot say the text has one style');
  assert.match(String(old['ae']['runsUnread']), /24\.3/);
});

test('styled runs: a text that ends in a paragraph break scans to the character before it, and one that does not scans to its end (F-final-cr-guard-newline)', () => {
  // the mock refuses a range over the final carriage return, as the scan's guard says AE does (mock-ae.ts characterRange)
  const title = exportedText('Title\r', [{ start: 0, end: 2, size: 48 }]);
  assert.deepEqual(spans(title), [[0, 2], [2, 5]]);
  assert.equal(title['ae']['runsUnread'], undefined);
  const two = exportedText('a\rb\r', [{ start: 2, end: 3, size: 48 }]);
  assert.deepEqual(spans(two), [[0, 2], [2, 3]]);
  const last = exportedText('Hello world', [{ start: 10, end: 11, size: 48 }]);
  assert.deepEqual(spans(last), [[0, 10], [10, 11]], 'the last character of a text with no final break is scanned too');
});

test('exporter pages channel: one-line JSON pages with a crc32 trailer, nothing saved', () => {
  const ae = new MockAE();
  const b = installBundle(ae, loadFixture() as AnyRec, { exportConfig: { buildId: null, scope: 'full', full: true, channel: 'pages' } });
  runBuild(ae, b);
  const before = ae.saves.length;
  ae.runFile(`${b.dir}/aeb-export.jsx`);
  assert.equal(ae.saves.length, before, 'the pages channel saves nothing');
  const pages = ae.windows.find((w) => w.title === 'aebridge export pages')!;
  const shown = pages.texts.filter((t) => t.includes('#aeb-page '));
  assert.equal(shown.length, 1);
  const [line, trailer] = shown[0]!.split('\r') as [string, string];
  const m = /^#aeb-page 1\/1 ([0-9a-f]{8})$/.exec(trailer);
  assert.ok(m, trailer);
  assert.equal(m![1], zlib.crc32(Buffer.from(line, 'latin1')).toString(16).padStart(8, '0'));
  assert.equal(JSON.parse(line)['channel'], 'pages');
});

test('rollback: a failed build removes every item and layer it created and still reports', () => {
  const { ae, run } = build({
    options: { rollback: true },
    mutate: (ir) => {
      ir['comps'][0]['layers'][1]['contents'][0]['items'].unshift({ kind: 'path', id: 'badpath', name: 'Path 1', enabled: true, direction: 1, path: { k: { ref: 'nope' } } });
    },
  });
  assert.ok(codes(run).includes('ROLLBACK_BY_DELETE'));
  assert.deepEqual(ae.comps(), []);
  assert.deepEqual(ae.frames, [], 'no frames of a removed comp');
  assert.equal(ae.saves.length, 2, 'the evidence and the (now empty) working project are still saved');
  assert.equal(JSON.parse(decodeChannel(ae.saves[0]!.folders, 'run'))['summary']['failed'], 1);
  assert.deepEqual(ae.saves[1]!.folders, []);
});
