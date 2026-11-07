import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import {
  assertWhole,
  chunkMatchName,
  chunkText,
  paintsByToken,
  parsePropMap,
  readAep,
  readAepBuffer,
  readChannel,
  readChannelParts,
  readGradients,
  rifxForm,
  RifxError,
  walkRifx,
} from './rifx.ts';

const PROBE_DIR = path.resolve(import.meta.dirname, '..', '..', 'probes', 'ae-26.5-macos');
const result = (name: string): string => path.join(PROBE_DIR, 'results', name);
const ffx = (name: string): string => path.join(PROBE_DIR, 'data', name);

// A tiny RIFX writer so the tests can build .aep-shaped files for the cases the committed fixtures lack.
function chunk(id: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 4, 'latin1');
  header.writeUInt32BE(payload.length, 4);
  const pad = payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0);
  return Buffer.concat([header, payload, pad]);
}
function list(type: string, children: Buffer[]): Buffer {
  return chunk('LIST', Buffer.concat([Buffer.from(type, 'latin1'), ...children]));
}
function rifx(form: string, children: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from(form, 'latin1'), ...children]);
  const header = Buffer.alloc(8);
  header.write('RIFX', 0, 4, 'latin1');
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}
const utf8 = (s: string): Buffer => chunk('Utf8', Buffer.from(s, 'utf8'));
const tdmn = (name: string): Buffer => {
  const b = Buffer.alloc(40);
  b.write(name, 0, 'latin1');
  return chunk('tdmn', b);
};
const folder = (name: string): Buffer => list('Item', [chunk('idta', Buffer.alloc(16)), utf8(name)]);
const layer = (name: string, ...body: Buffer[]) => list('Layr', [chunk('ldta', Buffer.alloc(8)), utf8(name), ...body]);

function gradientXml(stops: [number, number, number, number, number, number][], alphas: [number, number, number][]): string {
  const floats = (f: number[]): string => f.map((v) => `<float>${v.toFixed(8)}</float>`).join('\n');
  const stopList = (key: string, rows: number[][]): string => rows
    .map((row, n) => `<prop.pair>\n<key>Stop-${n}</key>\n<prop.list>\n<prop.pair>\n<key>${key}</key>\n<array>\n<array.type><float/></array.type>\n${floats(row)}\n</array>\n</prop.pair>\n</prop.list>\n</prop.pair>`)
    .join('\n');
  return `<?xml version='1.0'?>\n<prop.map version='4'>\n<prop.list>\n<prop.pair>\n<key>Gradient Color Data</key>\n<prop.list>\n<prop.pair>\n<key>Alpha Stops</key>\n<prop.list>\n<prop.pair>\n<key>Stops List</key>\n<prop.list>\n${stopList('Stops Alpha', alphas)}\n</prop.list>\n</prop.pair>\n<prop.pair>\n<key>Stops Size</key>\n<int type='unsigned' size='32'>${alphas.length}</int>\n</prop.pair>\n</prop.list>\n</prop.pair>\n<prop.pair>\n<key>Color Stops</key>\n<prop.list>\n<prop.pair>\n<key>Stops List</key>\n<prop.list>\n${stopList('Stops Color', stops)}\n</prop.list>\n</prop.pair>\n<prop.pair>\n<key>Stops Size</key>\n<int type='unsigned' size='32'>${stops.length}</int>\n</prop.pair>\n</prop.list>\n</prop.pair>\n</prop.list>\n</prop.pair>\n<prop.pair>\n<key>Gradient Colors</key>\n<string>1.0</string>\n</prop.pair>\n</prop.list>\n</prop.map>`;
}

// The measured stream layout (p02, section 11.1): tdmn, then LIST(GCst){ LIST(tdbs){...[, LIST(list){lhd3, ldat per key}]}, LIST(GCky){ Utf8 blob per key } }.
function gradStream(blobs: string[], keyCount: number): Buffer[] {
  const tdbs: Buffer[] = [chunk('tdsb', Buffer.alloc(4)), chunk('tdsn', Buffer.from('Colors\0', 'latin1')), chunk('tdb4', Buffer.alloc(124)), chunk('cdat', Buffer.alloc(4))];
  if (keyCount > 0) {
    const keys: Buffer[] = [chunk('lhd3', Buffer.alloc(52))];
    for (let i = 0; i < keyCount; i++) keys.push(chunk('ldat', Buffer.alloc(64)));
    tdbs.push(list('list', keys));
  }
  return [tdmn('ADBE Vector Grad Colors'), list('GCst', [list('tdbs', tdbs), list('GCky', blobs.map((b) => utf8(b)))])];
}

function chunkify(name: string, text: string, size: number, prefix = 'AEB'): string[] {
  // Mirrors the runtime chunker: at most `size` chars, never cut next to a space.
  const out: string[] = [];
  let i = 0;
  while (i < text.length) {
    let end = Math.min(i + size, text.length);
    if (end < text.length) {
      while (end > i + 1 && (text[end] === ' ' || text[end - 1] === ' ')) end--;
    }
    out.push(`${prefix}:${name}:${String(out.length).padStart(3, '0')}:${text.slice(i, end)}`);
    i = end;
  }
  out.push(`${prefix}:${name}:END:${out.length}`);
  return out;
}

test('p01_channel.aep reassembles to results/p01_channel.json', { skip: !existsSync(result('p01_channel.aep')) }, () => {
  const buf = readFileSync(result('p01_channel.aep'));
  assert.equal(rifxForm(buf), 'Egg!');
  const chunks = walkRifx(buf);
  const probe = chunks.filter((c) => c.id === 'Utf8' && c.data.toString('utf8').startsWith('PROBE:'));
  assert.equal(probe.length, 9, 'eight chunks plus END');
  const channel = readChannel(chunks);
  assert.deepEqual(Object.keys(channel), ['p01_channel']);
  assert.equal(channel.p01_channel?.count, 8);
  assert.equal(channel.p01_channel?.prefix, 'PROBE');
  const aep = readAep(result('p01_channel.aep'));
  assert.deepEqual(Object.keys(aep.chunks), ['p01_channel']);
  const text = aep.chunks.p01_channel as string;
  assert.equal(text.length, 1451, 'the probe report counted 1451 chars');
  const expected = JSON.parse(readFileSync(result('p01_channel.json'), 'utf8'));
  assert.deepEqual(JSON.parse(text), expected);
  assert.equal(JSON.parse(text).unicode_roundtrip, 'caf' + String.fromCodePoint(0xe9, 0x20, 0x2014, 0x20, 0x65e5, 0x672c, 0x20, 0x1f600), 'e-acute, the dash, two CJK ideographs and an emoji');
  assert.deepEqual(aep.gradients, {});
});

test('p12_meta_roundtrip.aep: marker strings are Utf8 chunks, comments are cmta chunks, no channel payload', { skip: !existsSync(result('p12_meta_roundtrip.aep')) }, () => {
  const buf = readFileSync(result('p12_meta_roundtrip.aep'));
  const chunks = walkRifx(buf);
  const strings = new Set(chunks.filter((c) => c.id === 'Utf8').map(chunkText));
  for (const s of ['marker comment', 'comp marker', 'figmaId', '12:34', 'kind', 'frame', 'n', '42', 'a', '1', 'e_meta']) {
    assert.ok(strings.has(s), `Utf8 string ${JSON.stringify(s)} present`);
  }
  const comments = chunks.filter((c) => c.id === 'cmta').map((c) => ({ parent: c.parent, text: chunkText(c) }));
  assert.deepEqual(comments, [
    { parent: 'Item', text: 'item comment ' + String.fromCharCode(0xe9) + ' <xml> & "quotes"' },
    { parent: 'Layr', text: 'layer comment line1\rline2' },
  ]);
  const aep = readAepBuffer(buf);
  assert.deepEqual(aep.chunks, {});
  assert.deepEqual(aep.gradients, {});
});

test('p02_gradients.aep: 23 blobs match results/p02_gradients.gradients.json', { skip: !existsSync(result('p02_gradients.aep')) && 'p02_gradients.aep is not committed (gitignored, 8.7 MB class); the blob parser is covered by the .ffx and synthetic cases below' }, () => {
  const expected = JSON.parse(readFileSync(result('p02_gradients.gradients.json'), 'utf8')) as {
    layer: string;
    colorStops: { pos: number; mid: number; rgb: number[]; a: number }[];
    alphaStops: { pos: number; mid: number; a: number }[];
  }[];
  const blobs = readGradients(walkRifx(readFileSync(result('p02_gradients.aep'))));
  const withStops = blobs.filter((b) => b.stops !== null);
  assert.equal(withStops.length, expected.length);
  for (let i = 0; i < expected.length; i++) {
    const got = withStops[i];
    const want = expected[i];
    assert.ok(got && want);
    assert.equal(got.layer, want.layer);
    assert.equal(got.keyed, false);
    assert.equal(got.stops?.color.length, want.colorStops.length);
    for (let k = 0; k < want.colorStops.length; k++) {
      const g: { pos: number; mid: number; rgb: number[] } | undefined = got.stops?.color[k];
      const w: { pos: number; mid: number; rgb: number[]; a: number } | undefined = want.colorStops[k];
      assert.ok(g !== undefined && w !== undefined);
      assert.ok(Math.abs(g.pos - w.pos) < 1e-4 && Math.abs(g.mid - w.mid) < 1e-4);
      for (let c = 0; c < 3; c++) assert.ok(Math.abs((g.rgb[c] as number) - (w.rgb[c] as number)) < 1e-4);
    }
  }
  const aep = readAepBuffer(readFileSync(result('p02_gradients.aep')));
  assert.equal(aep.gradients.L_F0?.stops ?? null, null, 'F0 never had a blob: the AE default');
});

test('.ffx presets from the probe suite: a2, a7 (7 stops), d2 (G-Stroke) and l2 (unsorted) blobs', { skip: !existsSync(ffx('a2.ffx')) }, () => {
  const a2 = readFileSync(ffx('a2.ffx'));
  assert.equal(rifxForm(a2), 'FaFX');
  const blobs = readGradients(walkRifx(a2));
  assert.equal(blobs.length, 1);
  const b = blobs[0];
  assert.ok(b);
  assert.equal(b.layer, null, 'a preset has no layer');
  assert.equal(b.keyed, false);
  assert.deepEqual(b.stops, {
    color: [
      { pos: 0, mid: 0.5, rgb: [0.05, 0, 0] },
      { pos: 1, mid: 0.5, rgb: [0, 0.05, 1] },
    ],
    alpha: [
      { pos: 0, mid: 0.5, a: 1 },
      { pos: 1, mid: 0.5, a: 0.5 },
    ],
  });

  const a7 = readGradients(walkRifx(readFileSync(ffx('a7.ffx'))))[0]?.stops;
  assert.ok(a7);
  assert.equal(a7.color.length, 7);
  assert.equal(a7.alpha.length, 7);
  const positions = a7.color.map((s) => Math.round(s.pos * 1e4) / 1e4);
  assert.deepEqual(positions, [0, 0.1667, 0.3333, 0.5, 0.6667, 0.8333, 1]);
  assert.deepEqual(a7.alpha.map((s) => s.a), [1, 0.5, 1, 0.5, 1, 0.5, 1]);
  assert.ok(Math.abs((a7.color[0]?.rgb[0] as number) - 0.1) < 1e-9, 'stop 0 red channel is the case marker k/20');

  const d2 = readGradients(walkRifx(readFileSync(ffx('d2.ffx'))))[0]?.stops;
  assert.ok(d2);
  assert.ok(Math.abs((d2.color[0]?.rgb[0] as number) - 0.35) < 1e-9);

  const l2 = readGradients(walkRifx(readFileSync(ffx('l2_unsorted.ffx'))))[0]?.stops;
  assert.ok(l2);
  assert.equal(l2.color[0]?.pos, 1, 'the blob lists pos 1 first and the reader keeps document order');
  assert.equal(l2.color[1]?.pos, 0);
});

test('synthetic project: out-of-order chunks, 3+ digit indices, two names, whitespace-safe joins', () => {
  const run = JSON.stringify({ app: { version: '26.5x89' }, note: 'spaces  and\ttabs are kept exactly', frames: [0, 15, 30], text: '\\u00e9\\u2192' });
  const exp = JSON.stringify({ scope: 'comp', layers: [{ id: 'cl:01', name: 'Rect' }] });
  const runNames = chunkify('run', run, 40);
  const expNames = chunkify('export', exp, 25).map((s) => s.replace(/:(\d{3}):/, ':0$1:')); // four-digit indices
  const shuffled = [...runNames].reverse();
  const buf = rifx('Egg!', [
    list('Fold', [chunk('fdta', Buffer.alloc(14)), utf8('AEB evidence (safe to delete)'), ...shuffled.map(folder), ...expNames.map(folder)]),
    layer('Unrelated', utf8('AEB evidence (safe to delete)')),
  ]);
  const aep = readAepBuffer(buf);
  assert.deepEqual(Object.keys(aep.chunks).sort(), ['export', 'run']);
  assert.equal(aep.chunks.run, run);
  assert.equal(aep.chunks.export, exp);
  assert.deepEqual(JSON.parse(aep.chunks.run as string).frames, [0, 15, 30]);
  assert.ok(runNames.length > 3, 'the fixture really was split');
});

test('synthetic project: END-count check fails loudly on a missing chunk, a missing END and a conflicting duplicate', () => {
  const names = chunkify('run', 'x'.repeat(500), 100);
  const withoutTwo = names.filter((n) => !n.startsWith('AEB:run:002:'));
  assert.throws(
    () => readAepBuffer(rifx('Egg!', [list('Fold', withoutTwo.map(folder))])),
    (e: unknown) => e instanceof RifxError && e.code === 'EVIDENCE_CHUNK_MISSING' && JSON.stringify(e.details.missing) === '[2]' && e.details.count === 5,
  );
  const withoutEnd = names.filter((n) => !n.includes(':END:'));
  assert.throws(
    () => readAepBuffer(rifx('Egg!', [list('Fold', withoutEnd.map(folder))])),
    (e: unknown) => e instanceof RifxError && e.code === 'EVIDENCE_END_MISSING',
  );
  const conflicting = [...names, 'AEB:run:001:different text'];
  assert.throws(
    () => readAepBuffer(rifx('Egg!', [list('Fold', conflicting.map(folder))])),
    (e: unknown) => e instanceof RifxError && e.code === 'EVIDENCE_CHUNK_CONFLICT',
  );
  const beyond = [...names, 'AEB:run:009:late'];
  assert.throws(
    () => readAepBuffer(rifx('Egg!', [list('Fold', beyond.map(folder))])),
    (e: unknown) => e instanceof RifxError && e.code === 'EVIDENCE_CHUNK_MISSING' && JSON.stringify(e.details.extra) === '[9]',
  );
  // An identical duplicate (the same folder saved twice) is harmless.
  const dup = [...names, names[1] as string];
  assert.equal(readAepBuffer(rifx('Egg!', [list('Fold', dup.map(folder))])).chunks.run, 'x'.repeat(500));
});

test('synthetic project: static blob, AE-default stream without a blob, keyed stream, second paint per layer', () => {
  const blobA = gradientXml([[0, 0.5, 0.05, 0, 0, 1], [1, 0.5, 0, 0.05, 1, 1]], [[0, 0.5, 1], [1, 0.5, 0.5]]);
  const blobK1 = gradientXml([[0, 0.5, 1, 0, 0, 1], [1, 0.5, 0, 1, 0, 1]], [[0, 0.5, 1], [1, 0.5, 1]]);
  const blobK2 = gradientXml([[0, 0.5, 0, 0, 1, 1], [1, 0.5, 1, 1, 0, 1]], [[0, 0.5, 1], [1, 0.5, 1]]);
  const blobSecond = gradientXml([[0, 0.5, 0.2, 0.2, 0.2, 1], [1, 0.5, 0.8, 0.8, 0.8, 1]], [[0, 0.5, 1], [1, 0.5, 1]]);
  const fill = (...stream: Buffer[]) => [
    tdmn('ADBE Vector Graphic - G-Fill'),
    list('tdgp', [
      chunk('tdsb', Buffer.alloc(4)),
      chunk('tdsn', Buffer.from('Gradient Fill 1\0', 'latin1')),
      tdmn('ADBE Vector Blend Mode'),
      list('tdbs', [chunk('tdsb', Buffer.alloc(4)), chunk('cdat', Buffer.alloc(8))]),
      ...stream,
      tdmn('ADBE Vector Fill Opacity'),
      list('tdbs', [chunk('tdsb', Buffer.alloc(4)), chunk('cdat', Buffer.alloc(8)), chunk('Utf8', Buffer.from('<not a blob>', 'utf8'))]),
      tdmn('ADBE Group End'),
    ]),
  ];
  const buf = rifx('Egg!', [
    list('Item', [
      chunk('idta', Buffer.alloc(16)),
      utf8('Comp 1'),
      layer('L_static', list('tdgp', [tdmn('ADBE Root Vectors Group'), list('tdgp', fill(...gradStream([blobA], 0)))])),
      // The untouched default: the tdmn is there, nothing follows it but the next property.
      layer('L_default', list('tdgp', [tdmn('ADBE Root Vectors Group'), list('tdgp', fill(tdmn('ADBE Vector Grad Colors')))])),
      layer('L_keyed', list('tdgp', [tdmn('ADBE Root Vectors Group'), list('tdgp', fill(...gradStream([blobK1, blobK2], 2)))])),
      layer('L_two_paints', list('tdgp', [tdmn('ADBE Root Vectors Group'), list('tdgp', [...fill(...gradStream([blobA], 0)), ...fill(...gradStream([blobSecond], 0))])])),
      layer('L_plain'),
    ]),
  ]);
  const chunks = walkRifx(buf);
  assert.equal(chunks.filter((c) => c.id === 'tdmn' && chunkMatchName(c) === 'ADBE Vector Grad Colors').length, 5);
  const blobs = readGradients(chunks);
  assert.deepEqual(blobs.map((b) => [b.layer, b.indexInLayer, b.keyed, b.keyCount, b.stops === null]), [
    ['L_static', 0, false, 0, false],
    ['L_default', 0, false, 0, true],
    ['L_keyed', 0, true, 2, false],
    ['L_two_paints', 0, false, 0, false],
    ['L_two_paints', 1, false, 0, false],
  ]);
  assert.deepEqual(blobs[2]?.stops?.color[0]?.rgb, [1, 0, 0], 'a keyed stream reduces to the first blob');
  assert.deepEqual(blobs[4]?.stops?.color[0]?.rgb, [0.2, 0.2, 0.2]);

  const aep = readAepBuffer(buf);
  assert.deepEqual(Object.keys(aep.gradients), ['L_static', 'L_default', 'L_keyed', 'L_two_paints']);
  assert.deepEqual(aep.gradients.L_static, {
    keyed: false,
    stops: { color: [{ pos: 0, mid: 0.5, rgb: [0.05, 0, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0.05, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 0.5 }] },
  });
  assert.deepEqual(aep.gradients.L_default, { keyed: false, stops: null });
  assert.equal(aep.gradients.L_keyed?.keyed, true);
  assert.deepEqual(aep.gradients.L_keyed?.stops?.color.map((s) => s.rgb), [[1, 0, 0], [0, 1, 0]]);
  assert.deepEqual(aep.gradients.L_two_paints?.stops?.color[0]?.rgb, [0.05, 0, 0], 'the first paint wins the per-layer record');
  assert.deepEqual(aep.chunks, {});
});

test('parsePropMap rejects blobs whose Stops Size disagrees or that lack Color Stops', () => {
  const good = gradientXml([[0, 0.5, 0, 0, 0, 1], [1, 0.5, 1, 1, 1, 1]], [[0, 0.5, 1], [1, 0.5, 1]]);
  assert.equal(parsePropMap(good).color.length, 2);
  assert.throws(() => parsePropMap(good.replace("<int type='unsigned' size='32'>2</int>\n</prop.pair>\n</prop.list>\n</prop.pair>\n</prop.list>", "<int type='unsigned' size='32'>3</int>\n</prop.pair>\n</prop.list>\n</prop.pair>\n</prop.list>")), (e: unknown) => e instanceof RifxError && e.code === 'GRADIENT_BLOB_UNPARSED');
  assert.throws(() => parsePropMap('<prop.map></prop.map>'), (e: unknown) => e instanceof RifxError && e.code === 'GRADIENT_BLOB_UNPARSED');
  assert.throws(() => walkRifx(Buffer.from('RIFF\0\0\0\0WAVE')), (e: unknown) => e instanceof RifxError && e.code === 'RIFX_BAD_MAGIC');
});

test('walkRifx: odd-sized chunks are padded, a truncated tail is clipped, depth and parent are right', () => {
  const buf = rifx('Egg!', [chunk('odd1', Buffer.from([1, 2, 3])), list('Fold', [utf8('x'), list('Item', [utf8('inner')])]), utf8('tail')]);
  const chunks = walkRifx(buf);
  assert.deepEqual(chunks.map((c) => [c.id === 'LIST' ? `LIST(${c.listType})` : c.id, c.depth, c.parent]), [
    ['odd1', 0, null],
    ['LIST(Fold)', 0, null],
    ['Utf8', 1, 'Fold'],
    ['LIST(Item)', 1, 'Fold'],
    ['Utf8', 2, 'Item'],
    ['Utf8', 0, null],
  ]);
  assert.equal(chunkText(chunks[5] as never), 'tail');
  const clipped = walkRifx(buf.subarray(0, buf.length - 2));
  assert.equal(clipped.length, 6);
  assert.equal(chunkText(clipped[5] as never), 'ta');
});

test('hostile item and layer names that start with AEB: are skipped, not fatal', () => {
  const names = [...chunkify('run', 'x'.repeat(450), 200), 'AEB: header card', 'AEB:run:not-an-index', 'PROBE:'];
  const buf = rifx('Egg!', [chunk('head', Buffer.alloc(20)), list('Fold', names.map(item)), list('Layr', [chunk('Utf8', Buffer.from('AEB:run:000:layer named like a chunk', 'utf8'))])]);
  const channel = readChannel(walkRifx(buf));
  assert.equal(channel.run?.text, 'x'.repeat(450), 'the layer name inside LIST(Layr) is not channel text');
});

test('readChannelParts reads each part as its own channel and joins the texts in part order', () => {
  const a = rifx('Egg!', [list('Fold', chunkify('run', 'first half,', 200).map(item))]);
  const b = rifx('Egg!', [list('Fold', chunkify('run', ' second half', 200).map(item))]);
  const joined = readChannelParts([walkRifx(a), walkRifx(b)]);
  assert.equal(joined.run?.text, 'first half, second half');
  assert.equal(joined.run?.count, 2);
  // concatenating the parts into one list is exactly what used to break: both parts carry chunk 000
  assert.throws(() => readChannel([...walkRifx(a), ...walkRifx(b)]), (e: unknown) => e instanceof RifxError && e.code === 'EVIDENCE_CHUNK_CONFLICT');
});

function item(name: string): Buffer {
  return list('Item', [chunk('Utf8', Buffer.from(name, 'utf8'))]);
}

test('P3-17: a stream joins its paint by the layer\'s cmta and the paint tdmn it follows, and a bad blob reports and does not stop the read', () => {
  const blob = gradientXml([[0, 0.5, 1, 0, 0, 1], [1, 0.5, 0, 0, 1, 1]], [[0, 0.5, 1], [1, 0.5, 1]]);
  const fill = 'ADBE Vector Graphic - G-Fill', stroke = 'ADBE Vector Graphic - G-Stroke';
  const buf = rifx('Egg!', [
    layer('L', chunk('cmta', Buffer.from('aeb:fig:1:2\rsecond line', 'utf8')), tdmn(fill), tdmn(fill), ...gradStream([blob], 0), tdmn(stroke), ...gradStream(['<prop.map></prop.map>'], 0)),
    layer('Other', chunk('cmta', Buffer.from('plain note', 'utf8')), tdmn(fill), ...gradStream([blob], 0)),
  ]);
  const chunks = walkRifx(buf);
  const paints = paintsByToken(chunks);
  assert.deepEqual(Object.keys(paints), ['aeb:fig:1:2', ''], 'a layer with no token files under none');
  assert.deepEqual(paints['']?.map((p) => [p.name, p.layer, p.paint]), [['Other', 1, 0]], 'with its name and ordinal, which is what can join it (P3-40)');
  assert.deepEqual(paints['aeb:fig:1:2']?.map((p) => p.paint), [1, 2], 'the first paint has no stream, so a stream ordinal is no paint ordinal');
  assert.ok(paints['aeb:fig:1:2']?.[0]?.stops);
  assert.equal(paints['aeb:fig:1:2']?.[1]?.stops, null);
  assert.match(paints['aeb:fig:1:2']?.[1]?.error as string, /no Color Stops/);
  assert.equal(readGradients(chunks)[0]?.comment, 'aeb:fig:1:2\rsecond line');
});

// Group F of the second attack: the reader's three survivors, each held on the general case.

const RED = (r: number): string => gradientXml([[0, 0.5, r, 0, 0, 1], [1, 0.5, 0, 0, 1, 1]], [[0, 0.5, 1], [1, 0.5, 1]]);
const G_FILL = 'ADBE Vector Graphic - G-Fill', G_STROKE = 'ADBE Vector Graphic - G-Stroke';
const comp = (name: string, ...layers: Buffer[]): Buffer => list('Item', [chunk('idta', Buffer.alloc(16)), utf8(name), ...layers]);
const cmta = (text: string): Buffer => chunk('cmta', Buffer.from(text, 'utf8'));
/** A property of a paint as AE saves one inside a tdgp, keyed `n` times or static. */
const prop = (mn: string, n: number): Buffer[] => {
  const tdbs: Buffer[] = [chunk('tdsb', Buffer.alloc(4)), chunk('cdat', Buffer.alloc(8))];
  if (n > 0) tdbs.push(list('list', [chunk('lhd3', Buffer.alloc(52)), ...Array.from({ length: n }, () => chunk('ldat', Buffer.alloc(64)))]));
  return [tdmn(mn), list('tdbs', tdbs)];
};

test('F-rifx-comp-is-layer-name: a stream names the comp that holds its layer, two comps of one layer name apart, a folder between them', () => {
  const buf = rifx('Egg!', [
    comp('Comp A', layer('L', cmta('aeb:fig:1:2'), tdmn(G_FILL), ...gradStream([RED(0.25)], 0))),
    list('Item', [chunk('idta', Buffer.alloc(16)), utf8('Solids')]),
    comp('Comp B', layer('L', cmta('aeb:fig:1:3'), tdmn(G_FILL), ...gradStream([RED(0.75)], 0))),
  ]);
  const stops = (r: number): unknown => ({ color: [{ pos: 0, mid: 0.5, rgb: [r, 0, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }] });
  assert.deepEqual(paintsByToken(walkRifx(buf)), {
    'aeb:fig:1:2': [{ paint: 0, keyed: false, stops: stops(0.25), layer: 0, comp: 'Comp A', name: 'L' }],
    'aeb:fig:1:3': [{ paint: 0, keyed: false, stops: stops(0.75), layer: 1, comp: 'Comp B', name: 'L' }],
  });
});

test('F-rifx-stream-scan-past-siblings: a stream reads only its own LIST, a keyed sibling after a static one or before it, on the flat layout and on AE\'s tdgp layout', () => {
  const read = (...layers: Buffer[]): unknown[] => readGradients(walkRifx(rifx('Egg!', [comp('C', ...layers)]))).map((g) => [g.keyed, g.keyCount, g.stops?.color[0]?.rgb[0] ?? null]);
  // the fake's save: every child of the layer at one depth
  assert.deepEqual(read(layer('L', tdmn(G_FILL), ...gradStream([RED(0.25)], 0), tdmn(G_STROKE), ...gradStream([RED(0.75)], 2))), [[false, 0, 0.25], [true, 2, 0.75]]);
  assert.deepEqual(read(layer('L', tdmn(G_FILL), ...gradStream([RED(0.75)], 2), tdmn(G_STROKE), ...gradStream([RED(0.25)], 0))), [[true, 2, 0.75], [false, 0, 0.25]]);
  assert.deepEqual(read(layer('L', tdmn(G_FILL), ...gradStream([], 1), tdmn(G_STROKE), ...gradStream([RED(0.75)], 0))), [[true, 1, null], [false, 0, 0.75]], 'a stream with no blob takes none of the next one\'s');
  assert.deepEqual(read(layer('L', tdmn(G_FILL), ...gradStream([RED(0.25)], 0), tdmn(G_STROKE), ...gradStream([], 1))), [[false, 0, 0.25], [true, 1, null]]);
  // AE's save: the paint's properties in a tdgp, Colors among them
  const paint = (colors: Buffer[], opacityKeys: number): Buffer => list('tdgp', [tdmn('ADBE Root Vectors Group'), list('tdgp', [tdmn(G_FILL), list('tdgp', [...prop('ADBE Vector Blend Mode', 0), ...colors, ...prop('ADBE Vector Fill Opacity', opacityKeys), tdmn('ADBE Group End')])])]);
  assert.deepEqual(read(layer('L', paint(gradStream([RED(0.25)], 0), 3))), [[false, 0, 0.25]], 'a static stream followed by a keyed Opacity is static');
  assert.deepEqual(read(layer('L', paint(gradStream([RED(0.25)], 2), 0))), [[true, 2, 0.25]], 'a keyed stream counts its own keys');
  assert.deepEqual(read(layer('L', paint(gradStream([RED(0.25)], 2), 3))), [[true, 2, 0.25]], 'and none of its sibling\'s');
});

test('F-rifx-truncation-ignores-header: a project cut short by any number of bytes is refused, the whole file and one with bytes past its end are read', () => {
  const whole = rifx('Egg!', [comp('C', layer('L', tdmn(G_FILL), ...gradStream([RED(0.5)], 0)))]);
  assert.equal(whole.readUInt32BE(4) + 8, whole.length);
  for (const cut of [1, 2, 7, 8, 9, 64]) {
    const short = whole.subarray(0, whole.length - cut);
    assert.throws(() => assertWhole(short, 'short.aep'), (e: unknown) => {
      assert.ok(e instanceof RifxError);
      assert.equal(e.code, 'RIFX_TRUNCATED');
      assert.deepEqual(e.details, { bytes: whole.length - cut, declared: whole.length }, `cut by ${cut}`);
      return true;
    });
  }
  assertWhole(whole, 'whole.aep');
  assertWhole(Buffer.concat([whole, Buffer.alloc(16)]), 'longer.aep');
});
