// Low-level sfnt handling that fontkit does not cover: sniffing a file's format from its first bytes (Adobe
// Fonts caches name every file `.<id>.otf` whatever it holds), a sparse read for indexing (only the tables the
// index needs are read from disk, so a 190 MB Apple Color Emoji.ttc costs a few kilobytes of I/O), and pulling
// one face out of a TrueType collection as a standalone font for renderers that only load the first face.
import { closeSync, openSync, readFileSync, readSync } from 'node:fs';

export type FontFormat = 'ttf' | 'otf' | 'ttc' | 'dfont' | 'woff' | 'woff2' | 'unknown';

const TAG_TRUE = 0x74727565; // 'true' (old Apple TrueType)
const TAG_OTTO = 0x4f54544f; // 'OTTO' (CFF outlines)
const TAG_TTCF = 0x74746366; // 'ttcf'
const TAG_WOFF = 0x774f4646; // 'wOFF'
const TAG_WOF2 = 0x774f4632; // 'wOF2'

/** The tables the index reads: names, weight and italic bits, vertical metrics, variation axes and instances. */
export const INDEX_TABLES: readonly string[] = ['head', 'hhea', 'maxp', 'name', 'OS/2', 'fvar', 'post'];

/** Classifies a font file from its first four bytes (plus the extension for resource-fork .dfont files). */
export function sniffFormat(head: Uint8Array, fileName = ''): FontFormat {
  if (head.length >= 4) {
    const tag = ((head[0] as number) << 24 | (head[1] as number) << 16 | (head[2] as number) << 8 | (head[3] as number)) >>> 0;
    if (tag === 0x00010000 || tag === TAG_TRUE) return 'ttf';
    if (tag === TAG_OTTO) return 'otf';
    if (tag === TAG_TTCF) return 'ttc';
    if (tag === TAG_WOFF) return 'woff';
    if (tag === TAG_WOF2) return 'woff2';
  }
  if (/\.dfont$/i.test(fileName)) return 'dfont';
  return 'unknown';
}

function readAt(fd: number, buf: Buffer, offset: number, length: number): void {
  if (length <= 0 || offset < 0 || offset + length > buf.length) return;
  let done = 0;
  while (done < length) {
    const n = readSync(fd, buf, offset + done, length - done, offset + done);
    if (n <= 0) break;
    done += n;
  }
}

/**
 * Reads a font file for indexing. sfnt and TTC files above `fullBelow` bytes are read sparsely: a zero-filled
 * buffer of the file's size receives the headers, the table directories and the INDEX_TABLES of every face, so
 * fontkit sees the same offsets it would see in the full file. Anything else (dfont, small files) is read whole.
 */
export function readForIndex(file: string, size: number, fullBelow = 2 * 1024 * 1024): { bytes: Buffer; format: FontFormat; sparse: boolean } {
  const fd = openSync(file, 'r');
  try {
    const head = Buffer.alloc(Math.min(12, size));
    readAt(fd, head, 0, head.length);
    const format = sniffFormat(head, file);
    if ((format !== 'ttf' && format !== 'otf' && format !== 'ttc') || size < fullBelow) {
      closeSync(fd);
      return { bytes: readFileSync(file), format, sparse: false };
    }
    const buf = Buffer.alloc(size);
    head.copy(buf, 0);
    let faceOffsets = [0];
    if (format === 'ttc') {
      readAt(fd, buf, 0, Math.min(size, 12));
      const numFonts = buf.readUInt32BE(8);
      const n = Math.min(numFonts, 4096);
      readAt(fd, buf, 12, 4 * n + 12);
      faceOffsets = [];
      for (let i = 0; i < n; i++) faceOffsets.push(buf.readUInt32BE(12 + 4 * i));
    }
    for (const off of faceOffsets) {
      if (off + 12 > size) continue;
      readAt(fd, buf, off, 12);
      const numTables = buf.readUInt16BE(off + 4);
      readAt(fd, buf, off + 12, numTables * 16);
      for (let t = 0; t < numTables; t++) {
        const rec = off + 12 + t * 16;
        if (rec + 16 > size) break;
        const tag = buf.toString('latin1', rec, rec + 4);
        if (!INDEX_TABLES.includes(tag)) continue;
        const tOff = buf.readUInt32BE(rec + 8);
        const tLen = buf.readUInt32BE(rec + 12);
        readAt(fd, buf, tOff, tLen);
      }
    }
    closeSync(fd);
    return { bytes: buf, format, sparse: true };
  } catch (e) {
    try {
      closeSync(fd);
    } catch {
      // already closed
    }
    throw e;
  }
}

/** The face offsets of a TTC (or [0] for a single-face sfnt). */
export function faceOffsets(bytes: Uint8Array): number[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 12) return [];
  if (view.getUint32(0) !== TAG_TTCF) return [0];
  const n = view.getUint32(8);
  const out: number[] = [];
  for (let i = 0; i < n && 12 + 4 * i + 4 <= bytes.length; i++) out.push(view.getUint32(12 + 4 * i));
  return out;
}

function checksum(bytes: Uint8Array, offset: number, length: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let sum = 0;
  const end = offset + length;
  let i = offset;
  for (; i + 4 <= end; i += 4) sum = (sum + view.getUint32(i)) >>> 0;
  if (i < end) {
    let last = 0;
    for (let k = 0; k < 4; k++) last = (last << 8) | (i + k < end ? (bytes[i + k] as number) : 0);
    sum = (sum + (last >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

/**
 * Returns face `faceIndex` of a TrueType collection as a standalone sfnt (tables copied, 4-byte aligned,
 * offsets and checksums rewritten). A single-face file is returned unchanged. CanvasKit and the browser's
 * FontFace load the first face of a collection only, so a Helvetica Bold from Helvetica.ttc needs this.
 */
export function extractFace(bytes: Uint8Array, faceIndex: number): Uint8Array {
  const offsets = faceOffsets(bytes);
  if (offsets.length === 0) throw new Error('not an sfnt font');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint32(0) !== TAG_TTCF) {
    if (faceIndex !== 0) throw new Error(`face ${faceIndex} requested from a single-face font`);
    return bytes;
  }
  const off = offsets[faceIndex];
  if (off === undefined) throw new Error(`face ${faceIndex} not in a collection of ${offsets.length}`);
  const sfntVersion = view.getUint32(off);
  const numTables = view.getUint16(off + 4);
  const tables: { tag: number; offset: number; length: number }[] = [];
  for (let t = 0; t < numTables; t++) {
    const rec = off + 12 + t * 16;
    tables.push({ tag: view.getUint32(rec), offset: view.getUint32(rec + 8), length: view.getUint32(rec + 12) });
  }
  tables.sort((a, b) => a.tag - b.tag);
  const headerLen = 12 + numTables * 16;
  let total = headerLen;
  for (const t of tables) total += (t.length + 3) & ~3;
  const out = new Uint8Array(total);
  const ov = new DataView(out.buffer);
  let entrySelector = 0;
  while (1 << (entrySelector + 1) <= numTables) entrySelector++;
  const searchRange = (1 << entrySelector) * 16;
  ov.setUint32(0, sfntVersion);
  ov.setUint16(4, numTables);
  ov.setUint16(6, searchRange);
  ov.setUint16(8, entrySelector);
  ov.setUint16(10, numTables * 16 - searchRange);
  let cursor = headerLen;
  tables.forEach((t, i) => {
    out.set(bytes.subarray(t.offset, t.offset + t.length), cursor);
    const rec = 12 + i * 16;
    ov.setUint32(rec, t.tag);
    ov.setUint32(rec + 4, checksum(out, cursor, t.length));
    ov.setUint32(rec + 8, cursor);
    ov.setUint32(rec + 12, t.length);
    cursor += (t.length + 3) & ~3;
  });
  return out;
}
