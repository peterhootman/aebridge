// RIFX reader for saved After Effects projects (ARCHITECTURE sections 6.8 and 11.1). Two jobs only:
//   1. the folder-name evidence channel: every Utf8 chunk whose text starts with AEB: or PROBE: is a piece
//      of ASCII JSON smuggled through a project folder name, AEB:<name>:<index>:<chunk> with a closing
//      AEB:<name>:END:<count>; readAep reassembles each name by index and verifies the END count;
//   2. gradient stop recovery: ADBE Vector Grad Colors is NO_VALUE through the API (measured p02), so the
//      stops are read from the <prop.map> XML blob that follows the property's tdmn record, with the keyed
//      layout LIST(list){ lhd3, ldat } detected and reduced to the first blob's stops. A stream joins its paint through the layer's
//      comment and the paint's place in the layer (P3-17): RIFX order is not walk order across a project, every LIST(Layr) holds the
//      comment in a cmta, and within a layer the paint tdmns stand in walk order, each stream after its paint (p45). A paint that never
//      got a preset has no stream, so a stream's ordinal is not its paint's.
// The walker and the extraction are ports of the probe suite's extract.mjs (probes/ae-26.5-macos), which
// reassembled every probe result and read 23 gradient blobs back from p02; nothing here is re-derived.
import { readFileSync } from 'node:fs';
import { commentToken } from '../ir/ids.ts';
import type { GradientStops, RGB } from '../ir/types.ts';

export type { GradientStops, RGB };

export type RifxErrorCode =
  | 'RIFX_BAD_MAGIC'
  | 'RIFX_TRUNCATED'
  | 'EVIDENCE_CHUNK_UNPARSABLE'
  | 'EVIDENCE_END_MISSING'
  | 'EVIDENCE_CHUNK_MISSING'
  | 'EVIDENCE_CHUNK_CONFLICT'
  | 'GRADIENT_BLOB_UNPARSED';

export class RifxError extends Error {
  code: RifxErrorCode;
  details: Record<string, unknown>;
  constructor(code: RifxErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'RifxError';
    this.code = code;
    this.details = details;
  }
}

export interface RifxChunk {
  /** Four-character chunk id; 'LIST' for a list, whose type is in listType. */
  id: string;
  listType?: string;
  /** Byte offset of the chunk header in the file. */
  offset: number;
  /** Payload size from the header (for a LIST this includes the four-byte list type). */
  size: number;
  /** Nesting depth; top-level chunks are 0. */
  depth: number;
  /** The enclosing LIST's type, or null at the top level. */
  parent: string | null;
  /** The payload (a view, not a copy). Empty for a LIST. */
  data: Buffer;
}

/** The four-character form type after the RIFX header: 'Egg!' for a project, 'FaFX' for a preset. */
export function rifxForm(buf: Buffer): string {
  if (buf.length < 12 || buf.toString('latin1', 0, 4) !== 'RIFX') {
    throw new RifxError('RIFX_BAD_MAGIC', 'not a RIFX file (After Effects writes big-endian RIFX)');
  }
  return buf.toString('latin1', 8, 12);
}

/** A save cut short keeps the evidence channel, which a save puts first, and loses the layers: the file's own header says how long it is. */
export function assertWhole(buf: Buffer, file: string): void {
  rifxForm(buf);
  const declared = 8 + buf.readUInt32BE(4);
  if (buf.length < declared) throw new RifxError('RIFX_TRUNCATED', `${file} holds ${buf.length} bytes and its header says ${declared}: the file was cut short, so what it says of its layers cannot be read. Copy it again, or run the exporter again`, { bytes: buf.length, declared });
}

/**
 * Flattens the RIFX tree into document order. Iterative with an explicit stack; a truncated final chunk is
 * clipped to the file end instead of throwing, as the probe walker did.
 */
export function walkRifx(buf: Buffer): RifxChunk[] {
  rifxForm(buf);
  const declared = buf.readUInt32BE(4);
  const fileEnd = Math.min(8 + declared, buf.length);
  const chunks: RifxChunk[] = [];
  const stack: { off: number; end: number; depth: number; parent: string | null }[] = [
    { off: 12, end: fileEnd, depth: 0, parent: null },
  ];
  while (stack.length > 0) {
    const frame = stack[stack.length - 1] as { off: number; end: number; depth: number; parent: string | null };
    if (frame.off + 8 > frame.end) {
      stack.pop();
      continue;
    }
    const off = frame.off;
    const id = buf.toString('latin1', off, off + 4);
    const size = buf.readUInt32BE(off + 4);
    const dataStart = off + 8;
    const dataEnd = Math.min(dataStart + size, frame.end);
    frame.off = dataStart + size + (size % 2);
    if (id === 'LIST' && dataEnd - dataStart >= 4) {
      const listType = buf.toString('latin1', dataStart, dataStart + 4);
      chunks.push({ id, listType, offset: off, size, depth: frame.depth, parent: frame.parent, data: buf.subarray(0, 0) });
      stack.push({ off: dataStart + 4, end: dataEnd, depth: frame.depth + 1, parent: listType });
    } else {
      chunks.push({ id, offset: off, size, depth: frame.depth, parent: frame.parent, data: buf.subarray(dataStart, dataEnd) });
    }
  }
  return chunks;
}

/** The chunk payload as UTF-8 text with the trailing NUL padding After Effects writes stripped. */
export function chunkText(chunk: RifxChunk): string {
  return chunk.data.toString('utf8').replace(/\0+$/, '');
}

/** The matchName held by a tdmn chunk (latin1, NUL padded to 40 bytes). */
export function chunkMatchName(chunk: RifxChunk): string {
  return chunk.data.toString('latin1').replace(/\0+$/, '');
}

const CHANNEL_RE = /^(AEB|PROBE):([A-Za-z0-9_.-]+):(\d{3,}|END):([\s\S]*)$/;

export interface ChannelPayload {
  prefix: 'AEB' | 'PROBE';
  name: string;
  /** The END count. */
  count: number;
  /** The reassembled text. */
  text: string;
}

/**
 * Reassembles every AEB: and PROBE: payload in the chunk list, keyed by name. Throws RifxError when a name
 * has no END marker, a missing or duplicated-but-different index, or an index at or beyond the END count.
 */
export function readChannel(chunks: RifxChunk[]): Record<string, ChannelPayload> {
  const groups = new Map<string, { prefix: 'AEB' | 'PROBE'; parts: Map<number, string>; count: number | null }>();
  for (const c of chunks) {
    if (c.id !== 'Utf8') continue;
    // Layer names are Utf8 chunks too (inside LIST(Layr)); the channel lives in project item names only.
    if (c.parent === 'Layr') continue;
    const s = c.data.toString('utf8');
    if (!s.startsWith('AEB:') && !s.startsWith('PROBE:')) continue;
    // An item a human named 'AEB: header card' is not channel text: anything that does not have the
    // <prefix>:<name>:<index>:<chunk> shape is skipped, so it cannot make the evidence unreadable.
    const m = CHANNEL_RE.exec(s);
    if (!m) continue;
    const prefix = m[1] as 'AEB' | 'PROBE';
    const name = m[2] as string;
    const index = m[3] as string;
    const body = m[4] as string;
    let g = groups.get(name);
    if (!g) {
      g = { prefix, parts: new Map(), count: null };
      groups.set(name, g);
    }
    if (index === 'END') {
      const n = Number.parseInt(body, 10);
      if (!Number.isInteger(n) || n < 0) {
        throw new RifxError('EVIDENCE_CHUNK_UNPARSABLE', `END marker of ${name} carries a non-integer count ${JSON.stringify(body)}`, { name, body });
      }
      if (g.count !== null && g.count !== n) {
        throw new RifxError('EVIDENCE_CHUNK_CONFLICT', `${name} has two END markers with different counts (${g.count} and ${n})`, { name, counts: [g.count, n] });
      }
      g.count = n;
      continue;
    }
    const i = Number.parseInt(index, 10);
    const existing = g.parts.get(i);
    if (existing !== undefined && existing !== body) {
      throw new RifxError('EVIDENCE_CHUNK_CONFLICT', `${name} chunk ${i} appears twice with different text`, { name, index: i });
    }
    g.parts.set(i, body);
  }

  const out: Record<string, ChannelPayload> = {};
  for (const [name, g] of groups) {
    if (g.count === null) {
      throw new RifxError('EVIDENCE_END_MISSING', `${name}: no END marker (${g.parts.size} chunk(s) found); the script did not finish writing`, {
        name,
        found: g.parts.size,
      });
    }
    const missing: number[] = [];
    for (let i = 0; i < g.count; i++) if (!g.parts.has(i)) missing.push(i);
    const extra = [...g.parts.keys()].filter((i) => i >= (g.count as number)).sort((a, b) => a - b);
    if (missing.length > 0 || extra.length > 0) {
      throw new RifxError('EVIDENCE_CHUNK_MISSING', `${name}: END says ${g.count} chunk(s), ${g.parts.size} found; missing [${missing.join(', ')}]${extra.length ? `, beyond END [${extra.join(', ')}]` : ''}`, {
        name,
        count: g.count,
        found: g.parts.size,
        missing,
        extra,
      });
    }
    const pieces: string[] = [];
    for (let i = 0; i < g.count; i++) pieces.push(g.parts.get(i) as string);
    out[name] = { prefix: g.prefix, name, count: g.count, text: pieces.join('') };
  }
  return out;
}

/**
 * A payload split across part files (`<name>-<nn>.1.aep`, `.2.aep`, ..., section 6.8): every part is a complete channel
 * of its own (indices from 000 and its own END count, which is how lib/aeb-evidence.jsx writes them), so each part is
 * read and validated separately and the texts are joined in part order. `parts` is in part order.
 */
export function readChannelParts(parts: RifxChunk[][]): Record<string, ChannelPayload> {
  const out: Record<string, ChannelPayload> = {};
  for (const chunks of parts) {
    const one = readChannel(chunks);
    for (const [name, p] of Object.entries(one)) {
      const prev = out[name];
      out[name] = prev ? { prefix: prev.prefix, name, count: prev.count + p.count, text: prev.text + p.text } : p;
    }
  }
  return out;
}

const GRAD_COLORS = 'ADBE Vector Grad Colors';

export interface GradientBlob {
  /** The enclosing layer's name, or null when the stream sits outside a layer (a .ffx preset). */
  layer: string | null;
  /** The name of the comp that holds it, or null where nothing does. */
  comp: string | null;
  /** Index of the Grad Colors property within its layer, document order, 0 for the first stream. */
  indexInLayer: number;
  /** Index of the paint within its layer, walk order, 0 for the first gradient paint, stream or no stream; -1 outside a paint. */
  paint: number;
  /** The enclosing layer's comment (the cmta chunk), or null when it has none. */
  comment: string | null;
  /** Ordinal of the enclosing LIST(Layr) in document order (0 for the first layer of the file), -1 outside a layer. */
  layerOrdinal: number;
  /** Byte offset of the tdmn chunk that owns the stream. */
  offset: number;
  /** True when the stream carries keyframe records (a human animated the gradient in AE). */
  keyed: boolean;
  /** Number of ldat records seen, 0 when static. */
  keyCount: number;
  /** Stops from the first <prop.map> blob, or null when the stream has none (the untouched AE default) or the blob could not be read. */
  stops: GradientStops | null;
  /** Why a blob could not be read: one bad blob reports and does not stop the ingest (P3-17). */
  error?: string;
}

const PAINT_GROUPS = new Set(['ADBE Vector Graphic - G-Fill', 'ADBE Vector Graphic - G-Stroke']);

/** Every ADBE Vector Grad Colors stream in document order, with its blob (if any) parsed. */
export function readGradients(chunks: RifxChunk[]): GradientBlob[] {
  const out: GradientBlob[] = [];
  const comments = new Map<number, string>();
  let lastLayer: string | null = null;
  let inLayer = false;
  let perLayer = 0;
  let paint = -1;
  let layerOrdinal = -1;
  let item: string | null = null; // the name of the Item that holds what follows: a comp, for a layer
  let named = true;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i] as RifxChunk;
    if (c.id === 'LIST' && c.listType === 'Item') named = false;
    if (c.id === 'Utf8' && c.parent === 'Item' && !named) {
      item = chunkText(c);
      named = true;
      continue;
    }
    if (c.id === 'LIST' && c.listType === 'Layr') {
      lastLayer = null;
      inLayer = true;
      perLayer = 0;
      paint = -1;
      layerOrdinal++;
      continue;
    }
    if (c.id === 'Utf8' && c.parent === 'Layr' && inLayer && lastLayer === null) {
      lastLayer = chunkText(c);
      continue;
    }
    if (c.id === 'cmta' && c.parent === 'Layr') {
      comments.set(layerOrdinal, chunkText(c));
      continue;
    }
    if (c.id !== 'tdmn') continue;
    const mn = chunkMatchName(c);
    if (PAINT_GROUPS.has(mn)) paint++;
    if (mn !== GRAD_COLORS) continue;

    // Project layout (Egg!): the property's stream is the LIST that follows its tdmn at the same depth, and
    // everything deeper than the tdmn up to the next sibling belongs to it (keyframe records, GCky blobs).
    // Preset layout (FaFX): the tdmn is the last element of a LIST(tdsp) path, inside a LIST(tdsi), and the
    // LIST(GCst) stream follows later in the same besc, so it is found by a forward search bounded by the
    // next Grad Colors tdmn.
    let streamIndex = -1;
    if (c.parent === 'tdsi') {
      for (let k = i + 1; k < chunks.length; k++) {
        const d = chunks[k] as RifxChunk;
        if (d.id === 'tdmn' && chunkMatchName(d) === GRAD_COLORS) break;
        if (d.id === 'LIST' && d.listType === 'GCst') {
          streamIndex = k;
          break;
        }
      }
    } else {
      const sibling = chunks[i + 1];
      if (sibling && sibling.depth === c.depth && sibling.id === 'LIST') streamIndex = i + 1;
    }
    let keyCount = 0;
    let blob: string | null = null;
    if (streamIndex >= 0) {
      const streamDepth = (chunks[streamIndex] as RifxChunk).depth;
      for (let j = streamIndex + 1; j < chunks.length; j++) {
        const d = chunks[j] as RifxChunk;
        if (d.depth <= streamDepth) break;
        if (d.id === 'ldat') keyCount++;
        if (d.id === 'Utf8' && blob === null) {
          const s = d.data.toString('utf8');
          if (s.startsWith('<?xml') || s.startsWith('<prop.map')) blob = s;
        }
      }
    }
    const read: GradientBlob = { layer: lastLayer, comp: item, indexInLayer: perLayer++, paint, comment: null, layerOrdinal: inLayer ? layerOrdinal : -1, offset: c.offset, keyed: keyCount > 0, keyCount, stops: null };
    try {
      if (blob !== null) read.stops = parsePropMap(blob);
    } catch (err) {
      if (!(err instanceof RifxError)) throw err;
      read.error = err.message;
    }
    out.push(read);
  }
  for (const g of out) g.comment = comments.get(g.layerOrdinal) ?? null;
  return out;
}

export interface PaintStops {
  /** The paint's place among the layer's gradient paints, walk order. */
  paint: number;
  keyed: boolean;
  stops: GradientStops | null;
  error?: string;
  /** Which layer of the file, its name and the name of the comp that holds it (P3-40): a copy keeps the token and a note takes it away, so these tell one holder's streams from another's. Absent on a corpus entry older than them. */
  layer?: number;
  comp?: string;
  name?: string;
}

/** Every stream of a project by the identity token on its layer's comment, in paint order (P3-17), and under '' those of a layer with no token, which its comp and name can still join. */
export function paintsByToken(chunks: RifxChunk[]): Record<string, PaintStops[]> {
  const out: Record<string, PaintStops[]> = {};
  for (const g of readGradients(chunks)) {
    if (g.layerOrdinal < 0) continue;
    const paint: PaintStops = { paint: g.paint, keyed: g.keyed, stops: g.stops, layer: g.layerOrdinal };
    if (g.comp !== null) paint.comp = g.comp;
    if (g.layer !== null) paint.name = g.layer;
    if (g.error !== undefined) paint.error = g.error;
    (out[commentToken(g.comment ?? '') ?? ''] ??= []).push(paint);
  }
  return out;
}

const FLOAT_RE = /<float>([-+\d.eE]+)<\/float>/g;

function stopArrays(section: string, key: string): number[][] {
  // Each stop is <key>Stop-N</key> ... <key>Stops Color</key> (or Stops Alpha) <array> ... floats ... </array>.
  const re = new RegExp(`<key>Stop-(\\d+)</key>[\\s\\S]*?<key>${key}</key>\\s*<array>\\s*<array\\.type><float/></array\\.type>((?:\\s*<float>[-+\\d.eE]+</float>)+)\\s*</array>`, 'g');
  const found: { n: number; floats: number[] }[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(section))) {
    const floats = [...(m[2] as string).matchAll(FLOAT_RE)].map((x) => Number.parseFloat(x[1] as string));
    found.push({ n: Number.parseInt(m[1] as string, 10), floats });
  }
  found.sort((a, b) => a.n - b.n);
  return found.map((f) => f.floats);
}

function declaredSize(section: string): number | null {
  const m = /<key>Stops Size<\/key>\s*<int[^>]*>(\d+)<\/int>/.exec(section);
  return m ? Number.parseInt(m[1] as string, 10) : null;
}

/**
 * Parses the Gradient Color Data <prop.map> XML (the blob AE writes after the Grad Colors tdmn, and the same
 * text the .ffx generator substitutes). Color stops are [pos, mid, r, g, b, a] floats, alpha stops
 * [pos, mid, a]; stops come back in Stop-N order, unsorted by position exactly as the blob lists them.
 */
export function parsePropMap(xml: string): GradientStops {
  const alphaStart = xml.indexOf('<key>Alpha Stops</key>');
  const colorStart = xml.indexOf('<key>Color Stops</key>');
  if (colorStart < 0) throw new RifxError('GRADIENT_BLOB_UNPARSED', 'prop.map blob has no Color Stops section');
  // The two sections are siblings; cut each at the other's start so a regex never crosses over.
  const cut = (start: number): string => {
    if (start < 0) return '';
    const other = start === alphaStart ? colorStart : alphaStart;
    return other > start ? xml.slice(start, other) : xml.slice(start);
  };
  const colorSection = cut(colorStart);
  const alphaSection = cut(alphaStart);
  const colorRows = stopArrays(colorSection, 'Stops Color');
  const alphaRows = stopArrays(alphaSection, 'Stops Alpha');
  const color = colorRows.map((f, n) => {
    if (f.length < 5) throw new RifxError('GRADIENT_BLOB_UNPARSED', `color Stop-${n} has ${f.length} floats, 6 expected`);
    return { pos: f[0] as number, mid: f[1] as number, rgb: [f[2], f[3], f[4]] as RGB };
  });
  const alpha = alphaRows.map((f, n) => {
    if (f.length < 3) throw new RifxError('GRADIENT_BLOB_UNPARSED', `alpha Stop-${n} has ${f.length} floats, 3 expected`);
    return { pos: f[0] as number, mid: f[1] as number, a: f[2] as number };
  });
  const colorSize = declaredSize(colorSection);
  if (colorSize !== null && colorSize !== color.length) {
    throw new RifxError('GRADIENT_BLOB_UNPARSED', `Color Stops declares ${colorSize} stop(s) but ${color.length} parsed`, { declared: colorSize, parsed: color.length });
  }
  const alphaSize = declaredSize(alphaSection);
  if (alphaSize !== null && alphaSize !== alpha.length) {
    throw new RifxError('GRADIENT_BLOB_UNPARSED', `Alpha Stops declares ${alphaSize} stop(s) but ${alpha.length} parsed`, { declared: alphaSize, parsed: alpha.length });
  }
  if (color.length === 0) throw new RifxError('GRADIENT_BLOB_UNPARSED', 'prop.map blob holds no color stops');
  return { color, alpha };
}

export interface AepContents {
  /** Reassembled channel text per name (run, export, or a probe name). */
  chunks: Record<string, string>;
  /** First Grad Colors stream per layer name; a static stream without a blob is the AE default (stops null). A convenience
   * view: two layers with one name, or a layer with a gradient fill and a gradient stroke, need `paints`. */
  gradients: Record<string, { keyed: boolean; stops: GradientStops | null }>;
  /** Every Grad Colors stream, keyed by `<layerOrdinal>:<indexInLayer>` (layer order in the file, paint order in the
   * layer), so no stream is lost to a name collision; the 11.1 merge maps the ordinal to the identity token. */
  paints: Record<string, { layer: string | null; keyed: boolean; stops: GradientStops | null }>;
}

/** readAep over bytes already in memory. */
export function readAepBuffer(buf: Buffer): AepContents {
  const chunkList = walkRifx(buf);
  const channel = readChannel(chunkList);
  const chunks: Record<string, string> = {};
  for (const name of Object.keys(channel)) chunks[name] = (channel[name] as ChannelPayload).text;
  const gradients: Record<string, { keyed: boolean; stops: GradientStops | null }> = {};
  const paints: AepContents['paints'] = {};
  for (const g of readGradients(chunkList)) {
    if (g.layerOrdinal >= 0) paints[`${g.layerOrdinal}:${g.indexInLayer}`] = { layer: g.layer, keyed: g.keyed, stops: g.stops };
    if (g.layer === null || g.indexInLayer !== 0 || gradients[g.layer] !== undefined) continue;
    gradients[g.layer] = { keyed: g.keyed, stops: g.stops };
  }
  return { chunks, gradients, paints };
}

/** The ae module contract (ARCHITECTURE section 4): channel payloads and gradient stops from a saved .aep. */
export function readAep(file: string): AepContents {
  return readAepBuffer(readFileSync(file));
}
