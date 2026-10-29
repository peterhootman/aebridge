// Figma node ids at the boundary (section 9.1): hyphen URL ids become colons, instance-qualified ids (I12:3;4:5) stay
// intact, every id is validated against ^I?\d+:\d+(;\d+:\d+)*$ before it reaches a URL built with URLSearchParams. Also
// the instance id grammar (penpot's transformIds.ts, read for the grammar only) and the deterministic ids the importer
// mints for helper layers, folders, footage and fonts, so two imports of the same scene produce the same document.
import { createHash } from 'node:crypto';
import { FigmaError, item } from './errors.ts';

const NODE_ID_RE = /^I?\d+:\d+(;\d+:\d+)*$/;
const FILE_KEY_RE = /^[A-Za-z0-9]{8,128}$/;

/** '12-34' (URL form) to '12:34'; 'I12-3;4-5' and percent-encoded ';' are handled too. Throws on anything else. */
export function normalizeNodeId(raw: string): string {
  let id = String(raw).trim();
  try {
    id = decodeURIComponent(id);
  } catch {
    // keep the raw text; validation below rejects it
  }
  // URL ids use '-' between the two numbers of each segment
  id = id
    .split(';')
    .map((seg) => (/^I?\d+-\d+$/.test(seg) ? seg.replace('-', ':') : seg))
    .join(';');
  if (!NODE_ID_RE.test(id)) {
    throw new FigmaError('FIGMA_NODE_ID_INVALID', `not a Figma node id: ${JSON.stringify(raw)} (expected 12:34, 12-34 or I12:3;4:5)`);
  }
  return id;
}

export function isNodeId(id: string): boolean {
  return NODE_ID_RE.test(id);
}

/** The node ids of a comma-separated list or an array, normalized, deduplicated, in first-seen order. */
export function normalizeNodeIds(list: string | string[]): string[] {
  const parts = Array.isArray(list) ? list : String(list).split(',');
  const out: string[] = [];
  for (const p of parts) {
    if (p.trim() === '') continue;
    const id = normalizeNodeId(p);
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

/** A file key from a bare key or a figma.com URL (/file/, /design/, /proto/, /board/), plus the node-id query when present. */
export function parseFigmaRef(ref: string): { fileKey: string; nodeIds: string[] } {
  const text = String(ref).trim();
  let fileKey = text;
  const nodeIds: string[] = [];
  if (/^https?:\/\//i.test(text)) {
    let url: URL;
    try {
      url = new URL(text);
    } catch {
      throw new FigmaError('FIGMA_FILE_KEY_INVALID', `not a Figma URL: ${text}`);
    }
    const m = /\/(?:file|design|proto|board|make)\/([A-Za-z0-9]+)/.exec(url.pathname);
    if (!m) throw new FigmaError('FIGMA_FILE_KEY_INVALID', `no file key in ${url.pathname}`);
    fileKey = m[1] as string;
    const node = url.searchParams.get('node-id');
    if (node) nodeIds.push(...normalizeNodeIds(node));
  }
  if (!FILE_KEY_RE.test(fileKey)) throw new FigmaError('FIGMA_FILE_KEY_INVALID', `not a Figma file key: ${JSON.stringify(fileKey)}`);
  return { fileKey, nodeIds };
}

export function isFileKey(key: string): boolean {
  return FILE_KEY_RE.test(key);
}

/** The figma.com link of a node (node-id uses '-' in URLs). */
export function figmaUrl(fileKey: string, nodeId: string): string {
  return `https://www.figma.com/design/${fileKey}?node-id=${encodeURIComponent(nodeId.replace(/:/g, '-'))}`;
}

// ------------------------------------------------------------------------------------------------ instance ids

/** 'I12:3;4:5;6:7' to { instance: '12:3', path: ['4:5', '6:7'] }; a plain id has instance null and an empty path. */
export function parseInstanceId(id: string): { instance: string | null; path: string[] } {
  if (!id.startsWith('I')) return { instance: null, path: [] };
  const segs = id.slice(1).split(';');
  return { instance: segs[0] ?? null, path: segs.slice(1) };
}

/** The id Figma gives a node inside an instance: 'I' + instance id + ';' + the id inside the component. */
export function instanceChildId(instanceId: string, innerId: string): string {
  const inner = innerId.startsWith('I') ? innerId.slice(1) : innerId;
  const outer = instanceId.startsWith('I') ? instanceId.slice(1) : instanceId;
  return `I${outer};${inner}`;
}

/**
 * Swap detection (penpot transformIds.ts): a child of an INSTANCE whose id does not carry the instance's own id as its
 * qualifier was swapped in from another component (or the instance was detached), so its overrides cannot be matched to
 * the main component by id. Returns the ids of such children.
 */
export function swappedChildren(instanceId: string, childIds: string[]): string[] {
  const outer = instanceId.startsWith('I') ? instanceId.slice(1) : instanceId;
  return childIds.filter((c) => {
    const p = parseInstanceId(c);
    if (p.instance === null) return true;
    const full = [p.instance, ...p.path].join(';');
    return !full.startsWith(outer + ';');
  });
}

// ------------------------------------------------------------------------------------------------ deterministic ids

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * A deterministic `cl:` id: 26 Crockford base-32 characters of sha256(seed), the ULID alphabet, first character '0' so the
 * time component stays valid. Helper layers and the project id use it so a re-import yields the same document.
 */
export function detClId(seed: string): string {
  const digest = createHash('sha256').update(seed).digest();
  let out = '0';
  let acc = 0;
  let bits = 0;
  for (const byte of digest) {
    acc = (acc << 8) | byte;
    bits += 8;
    while (bits >= 5 && out.length < 26) {
      bits -= 5;
      out += CROCKFORD[(acc >> bits) & 31];
    }
    acc &= (1 << bits) - 1;
    if (out.length >= 26) break;
  }
  return 'cl:' + out;
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash('sha256').update(data).digest('hex');
}

/** A short font id from the face's names: 'font:' + PostScript name, or family and style, lowercased and slugged. */
export function fontId(family: string, style: string, ps: string | null): string {
  const base = ps && ps.trim() !== '' ? ps : `${family}-${style}`;
  return 'font:' + base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

/** report helper for callers that validate a list without throwing */
export function invalidIdItem(raw: string): ReturnType<typeof item> {
  return item('error', 'FIGMA_NODE_ID_INVALID', `not a Figma node id: ${JSON.stringify(raw)}`);
}
