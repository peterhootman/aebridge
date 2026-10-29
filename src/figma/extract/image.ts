// The image op: one hash per call. Bytes come from figma.getImageByHash(hash).getBytesAsync(), are encoded with
// figma.base64Encode (a hand encoder stands in when the host lacks it), and the mime is sniffed from the magic
// bytes; nothing is re-encoded. Above imageMaxBytes the reply carries { omitted: 'size' } and no base64.
// use_figma loads pages lazily, and getImageByHash returns null for a hash whose page is not loaded yet (seen
// in the Phase 1 capture: a fresh call found nothing until a node on that page was fetched). A miss therefore
// loads the page of every plan root and asks once more before the reply says { omitted: 'missing' }.

import { finishWarnings, platformError } from './errors.ts';
import { EXTRACTOR, type Ctx, type FNode, type Rec } from './types.ts';
import { ensurePage, resolveRoots } from './walk.ts';

export function sniff(b: Uint8Array): string {
  const at = (i: number): number => (i < b.length ? (b[i] as number) : -1);
  if (at(0) === 0x89 && at(1) === 0x50 && at(2) === 0x4e && at(3) === 0x47) return 'image/png';
  if (at(0) === 0xff && at(1) === 0xd8 && at(2) === 0xff) return 'image/jpeg';
  if (at(0) === 0x47 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x38) return 'image/gif';
  if (at(0) === 0x52 && at(1) === 0x49 && at(2) === 0x46 && at(3) === 0x46 && at(8) === 0x57 && at(9) === 0x45 && at(10) === 0x42 && at(11) === 0x50) return 'image/webp';
  return 'application/octet-stream';
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

export function base64(b: Uint8Array): string {
  if (typeof figma !== 'undefined' && typeof figma.base64Encode === 'function') return figma.base64Encode(b);
  let s = '';
  for (let i = 0; i < b.length; i += 3) {
    const n = ((b[i] as number) << 16) | ((i + 1 < b.length ? (b[i + 1] as number) : 0) << 8) | (i + 2 < b.length ? (b[i + 2] as number) : 0);
    s += B64.charAt((n >> 18) & 63) + B64.charAt((n >> 12) & 63) + (i + 1 < b.length ? B64.charAt((n >> 6) & 63) : '=') + (i + 2 < b.length ? B64.charAt(n & 63) : '=');
  }
  return s;
}

async function bytesOf(hash: string): Promise<Uint8Array | null> {
  const img = figma.getImageByHash(hash);
  return img ? await img.getBytesAsync() : null;
}

async function loadRootPages(ctx: Ctx): Promise<void> {
  for (const root of await resolveRoots(ctx, ctx.args.roots, () => {})) {
    const page: FNode = await ensurePage(root);
    if (page && typeof page.loadAsync === 'function') await page.loadAsync();
  }
}

export async function imageOp(ctx: Ctx): Promise<Rec> {
  const a = ctx.args;
  const out: Rec = { aebDump: 1, extractor: EXTRACTOR, fileKey: a.fileKey, planHash: a.planHash, warnings: ctx.warnings, op: 'image', hash: a.hash };
  let bytes: Uint8Array | null = null;
  try {
    bytes = await bytesOf(a.hash);
    if (!bytes && a.roots.length) {
      await loadRootPages(ctx);
      bytes = await bytesOf(a.hash);
    }
  } catch (e) {
    platformError(ctx, a.hash, 'getBytesAsync', e);
  }
  if (!bytes) {
    out.mime = 'application/octet-stream';
    out.bytes = 0;
    out.omitted = 'missing';
  } else {
    out.mime = sniff(bytes);
    out.bytes = bytes.length;
    if (bytes.length > a.imageMaxBytes) out.omitted = 'size';
    else out.base64 = base64(bytes);
  }
  finishWarnings(ctx);
  return out;
}
