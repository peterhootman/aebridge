// File names in a bundle (ARCHITECTURE.md decisions row "Ids", sections 6.1 and 15). Ids never appear in file names:
// footage files are `img_` plus the first 16 hex digits of the asset's sha256 plus the extension, presets are the
// sha256 of their stop list (with the paint kind, see ffx.ts presetKey) plus `.ffx`. The path lint rejects any emitted
// path containing `<>:"/\|?*;` inside a segment, a control character, a trailing dot or space, a `.` or `..` segment,
// an absolute prefix, a Windows device name, or more than 200 bytes; the fake AE's File shim runs the same lint.
import { createHash } from 'node:crypto';

export const MAX_PATH_BYTES = 200;

const FORBIDDEN = /[<>:"\\|?*;]/;
const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\..*)?$/i;

function sha256(bytes: Uint8Array | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Problems with a bundle-relative path ('/'-separated); an empty list means the path is safe to emit. */
export function lintPath(p: string): string[] {
  const out: string[] = [];
  if (typeof p !== 'string' || p.length === 0) return ['empty path'];
  if (Buffer.byteLength(p, 'utf8') > MAX_PATH_BYTES) out.push(`longer than ${MAX_PATH_BYTES} bytes`);
  if (p.startsWith('/') || /^[A-Za-z]:/.test(p) || p.startsWith('~')) out.push('absolute path');
  for (const seg of p.split('/')) {
    if (seg === '') {
      out.push('empty segment');
      continue;
    }
    if (seg === '.' || seg === '..') out.push(`dot segment ${JSON.stringify(seg)}`);
    const bad = FORBIDDEN.exec(seg);
    if (bad) out.push(`forbidden character ${JSON.stringify(bad[0])} in ${JSON.stringify(seg)}`);
    for (let i = 0; i < seg.length; i++) {
      const c = seg.charCodeAt(i);
      if (c < 0x20 || c === 0x7f) {
        out.push(`control character U+${c.toString(16).padStart(4, '0')} in a segment`);
        break;
      }
    }
    if (/[. ]$/.test(seg) && seg !== '.' && seg !== '..') out.push(`segment ${JSON.stringify(seg)} ends with a dot or space`);
    if (DEVICE.test(seg)) out.push(`segment ${JSON.stringify(seg)} is a Windows device name`);
  }
  return out;
}

function normExt(ext: string): string {
  const e = ext.replace(/^\./, '').toLowerCase();
  if (!/^[a-z0-9]{1,8}$/.test(e)) throw new Error(`slug: bad extension ${JSON.stringify(ext)}`);
  return e;
}

/** The file name for content whose sha256 is already known (hex, 64 digits). */
export function slugFromSha(sha: string, ext: string): string {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new Error(`slug: not a sha256 hex digest: ${JSON.stringify(sha)}`);
  const e = normExt(ext);
  const name = e === 'ffx' ? `${sha}.ffx` : `img_${sha.slice(0, 16)}.${e}`;
  const problems = lintPath(name);
  if (problems.length) throw new Error(`slug: ${name}: ${problems.join('; ')}`);
  return name;
}

/**
 * The bundle file name for an asset or preset: a content hash, never the id. `bytes` is the file content for footage
 * and the canonical stop list (ffx.ts presetKey) for presets. `id` only labels errors.
 */
export function slug(id: string, bytes: Uint8Array | string, ext: string): string {
  if (typeof id !== 'string') throw new TypeError('slug: id must be a string');
  try {
    return slugFromSha(sha256(bytes), ext);
  } catch (err) {
    throw new Error(`${(err as Error).message} (asset ${id})`);
  }
}

/** The extension for an asset: from its mime type, else from its path. */
export function assetExt(mime: string | undefined, file: string): string {
  const byMime: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/svg+xml': 'svg', 'image/tiff': 'tif', 'image/vnd.adobe.photoshop': 'psd' };
  if (mime && byMime[mime.toLowerCase()]) return byMime[mime.toLowerCase()] as string;
  const m = /\.([A-Za-z0-9]{1,8})$/.exec(file);
  return m ? (m[1] as string).toLowerCase() : 'bin';
}

/**
 * A bundle base name (`<name>` of section 6.1) from free text: ASCII letters, digits, '-', '_' and '.', diacritics folded,
 * everything else collapsed to '-', at most 64 characters, never empty ('aeb'), never a device name, never ending in a dot.
 */
export function bundleName(text: string): string {
  const folded = String(text)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 64)
    .replace(/[-.]+$/g, '');
  const name = folded.length ? folded : 'aeb';
  return DEVICE.test(name) ? `${name}-aeb` : name;
}

/** `<name>` from an output folder `handoff/<name>-<nn>`: the base name without the two-or-more-digit suffix. */
export function nameFromDir(dir: string): string | null {
  const base = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? '';
  const m = /^(.+?)-\d{2,}$/.exec(base);
  return m ? bundleName(m[1] as string) : base ? bundleName(base) : null;
}
