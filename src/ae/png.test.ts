import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { decodePng, isPng, PngError, PNG_SIGNATURE } from './png.ts';

const RESULTS = path.resolve(import.meta.dirname, '..', '..', 'probes', 'ae-26.5-macos', 'results');
const result = (name: string): string => path.join(RESULTS, name);

// Minimal PNG encoder for the synthetic cases: one filter type for every row, chosen by the test, so each
// filter's decode path is exercised deterministically (pngjs picks filters adaptively).
function crc32(buf: Buffer): number {
  let c = ~0;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i] as number;
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return ~c >>> 0;
}
function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}
function paeth(a: number, b: number, c: number): number {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  return pb <= pc ? b : c;
}
function encodePng(width: number, height: number, depth: 8 | 16, colorType: 0 | 2 | 4 | 6, samples: Buffer, filter: number): Buffer {
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  const bpp = channels * (depth / 8);
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (stride + 1));
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = filter;
    for (let x = 0; x < stride; x++) {
      const cur = samples[y * stride + x] as number;
      const a = x >= bpp ? (samples[y * stride + x - bpp] as number) : 0;
      const b = y > 0 ? (samples[(y - 1) * stride + x] as number) : 0;
      const c = y > 0 && x >= bpp ? (samples[(y - 1) * stride + x - bpp] as number) : 0;
      let v = cur;
      if (filter === 1) v = cur - a;
      else if (filter === 2) v = cur - b;
      else if (filter === 3) v = cur - ((a + b) >> 1);
      else if (filter === 4) v = cur - paeth(a, b, c);
      raw[y * (stride + 1) + 1 + x] = v & 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = depth;
  ihdr[9] = colorType;
  return Buffer.concat([Buffer.from(PNG_SIGNATURE), pngChunk('IHDR', ihdr), pngChunk('IDAT', deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}
function pattern(width: number, height: number, channels: number, bytesPerSample: number): Buffer {
  // A pattern with gradients in every direction so each filter produces non-trivial deltas.
  const out = Buffer.alloc(width * height * channels * bytesPerSample);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let k = 0; k < channels; k++) {
        const v16 = ((x * 7919 + y * 104729 + k * 31337) * 977) & 0xffff;
        const i = ((y * width + x) * channels + k) * bytesPerSample;
        if (bytesPerSample === 1) out[i] = v16 >> 8;
        else out.writeUInt16BE(v16, i);
      }
    }
  }
  return out;
}

test('p12_d_8bpc.png: 8 bpc frame decodes to the measured 128 grey and 51,153,230 colour', { skip: !existsSync(result('p12_d_8bpc.png')) }, () => {
  const img = decodePng(readFileSync(result('p12_d_8bpc.png')));
  assert.equal(img.width, 60);
  assert.equal(img.height, 40);
  assert.equal(img.depth, 8);
  assert.equal(img.colorType, 6);
  assert.equal(img.channels, 4);
  assert.deepEqual(img.px(5, 5), [128, 128, 128, 255]);
  assert.deepEqual(img.px(30, 20), [51, 153, 230, 255]);
  assert.deepEqual(img.px8(55, 35), [51, 153, 230, 255]);
  const rgba = img.rgba8();
  assert.equal(rgba.length, 60 * 40 * 4);
  assert.deepEqual([...rgba.subarray((20 * 60 + 30) * 4, (20 * 60 + 30) * 4 + 4)], [51, 153, 230, 255]);
});

test('p12_d_16bpc.png: 16 bpc frame decodes to 32767 grey and 13107/39321/58981 colour', { skip: !existsSync(result('p12_d_16bpc.png')) }, () => {
  const img = decodePng(readFileSync(result('p12_d_16bpc.png')));
  assert.equal(img.depth, 16);
  assert.equal(img.channels, 4);
  assert.deepEqual(img.px(5, 5), [32767, 32767, 32767, 65535]);
  assert.deepEqual(img.px(30, 20), [13107, 39321, 58981, 65535]);
  assert.deepEqual(img.px8(5, 5), [127, 127, 127, 255]);
  assert.deepEqual(img.px8(30, 20), [51, 153, 229, 255]);
  assert.deepEqual([...img.rgba8().subarray((5 * 60 + 5) * 4, (5 * 60 + 5) * 4 + 4)], [127, 127, 127, 255]);
});

test('p12_d_32bpc.png: the far-too-dark 32 bpc frame reads back as the report says', { skip: !existsSync(result('p12_d_32bpc.png')) }, () => {
  const img = decodePng(readFileSync(result('p12_d_32bpc.png')));
  assert.equal(img.depth, 16);
  assert.deepEqual(img.px(30, 20), [1309, 3931, 5897, 65535]);
});

test('p05 group opacity frames: the measured overlap pixels', { skip: !existsSync(result('p05_A_group50.png')) }, () => {
  const a = decodePng(readFileSync(result('p05_A_group50.png')));
  assert.equal(a.width, 300);
  assert.equal(a.height, 200);
  assert.deepEqual(a.px(90, 100), [255, 127, 127, 255]);
  assert.deepEqual(a.px(150, 100), [255, 127, 127, 255]);
  assert.deepEqual(a.px(210, 100), [127, 127, 255, 255]);
  const c = decodePng(readFileSync(result('p05_C_twoGroups50.png')));
  assert.deepEqual(c.px(150, 100), [191, 63, 127, 255]);
});

test('p12_a_inside.png: the inside-stroke row at y=100', { skip: !existsSync(result('p12_a_inside.png')) }, () => {
  const img = decodePng(readFileSync(result('p12_a_inside.png')));
  assert.equal(img.width, 400);
  assert.deepEqual(img.px(237, 100), [255, 255, 255, 255]);
  assert.deepEqual(img.px(245, 100), [0, 0, 255, 255]);
  assert.deepEqual(img.px(255, 100), [204, 204, 204, 255]);
  assert.deepEqual(img.px(300, 100), [204, 204, 204, 255]);
  assert.deepEqual(img.px(355, 100), [0, 0, 255, 255]);
  assert.deepEqual(img.px(363, 100), [255, 255, 255, 255]);
});

test('every filter type round-trips for RGB 8, RGBA 8, gray 16 and gray+alpha 16', () => {
  const cases: { depth: 8 | 16; colorType: 0 | 2 | 4 | 6; channels: number }[] = [
    { depth: 8, colorType: 2, channels: 3 },
    { depth: 8, colorType: 6, channels: 4 },
    { depth: 16, colorType: 0, channels: 1 },
    { depth: 16, colorType: 4, channels: 2 },
    { depth: 8, colorType: 0, channels: 1 },
  ];
  for (const c of cases) {
    const w = 13;
    const h = 7;
    const src = pattern(w, h, c.channels, c.depth / 8);
    for (let filter = 0; filter <= 4; filter++) {
      const img = decodePng(encodePng(w, h, c.depth, c.colorType, src, filter));
      assert.equal(img.width, w);
      assert.equal(img.height, h);
      assert.equal(img.depth, c.depth);
      assert.equal(img.channels, c.channels);
      assert.ok(img.data.equals(src), `filter ${filter} on color type ${c.colorType} depth ${c.depth}`);
    }
  }
});

test('rgba8 expands gray, gray+alpha and RGB to RGBA and scales 16-bit samples', () => {
  const gray = decodePng(encodePng(2, 1, 8, 0, Buffer.from([10, 200]), 0));
  assert.deepEqual([...gray.rgba8()], [10, 10, 10, 255, 200, 200, 200, 255]);
  const ga = decodePng(encodePng(1, 1, 8, 4, Buffer.from([10, 20]), 0));
  assert.deepEqual([...ga.rgba8()], [10, 10, 10, 20]);
  const rgb = decodePng(encodePng(1, 1, 8, 2, Buffer.from([1, 2, 3]), 0));
  assert.deepEqual([...rgb.rgba8()], [1, 2, 3, 255]);
  const s16 = Buffer.alloc(6);
  s16.writeUInt16BE(13107, 0);
  s16.writeUInt16BE(39321, 2);
  s16.writeUInt16BE(65535, 4);
  const rgb16 = decodePng(encodePng(1, 1, 16, 2, s16, 1));
  assert.deepEqual(rgb16.px(0, 0), [13107, 39321, 65535]);
  assert.deepEqual([...rgb16.rgba8()], [51, 153, 255, 255]);
});

test('palette PNG expands through PLTE and tRNS', () => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8;
  ihdr[9] = 3;
  const raw = Buffer.from([0, 1, 0]); // filter 0, indices 1 then 0
  const png = Buffer.concat([
    Buffer.from(PNG_SIGNATURE),
    pngChunk('IHDR', ihdr),
    pngChunk('PLTE', Buffer.from([255, 0, 0, 0, 0, 255])),
    pngChunk('tRNS', Buffer.from([128])),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
  const img = decodePng(png);
  assert.equal(img.colorType, 3);
  assert.equal(img.channels, 4);
  assert.deepEqual(img.px(0, 0), [0, 0, 255, 255]);
  assert.deepEqual(img.px(1, 0), [255, 0, 0, 128]);
});

test('rejects non-PNG bytes, interlaced images and truncated data with coded errors', () => {
  assert.equal(isPng(Buffer.from('RIFX....')), false);
  assert.throws(() => decodePng(Buffer.from('not a png at all')), (e: unknown) => e instanceof PngError && e.code === 'PNG_NOT_PNG');
  const ok = encodePng(2, 2, 8, 2, Buffer.alloc(12, 7), 0);
  const interlaced = Buffer.from(ok);
  interlaced[8 + 8 + 12] = 1; // IHDR interlace byte
  assert.throws(() => decodePng(interlaced), (e: unknown) => e instanceof PngError && e.code === 'PNG_UNSUPPORTED');
  const cut = ok.subarray(0, ok.length - 20);
  assert.throws(() => decodePng(cut), (e: unknown) => e instanceof PngError && (e.code === 'PNG_TRUNCATED' || e.code === 'PNG_CORRUPT'));
  const img = decodePng(ok);
  assert.throws(() => img.px(2, 0), RangeError);
});
