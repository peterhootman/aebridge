// What the exporter left, as an ExportDoc and the gradient streams of its project: a saved .aep through src/ae/rifx.ts, a JSON file, or pasted
// pages. Pages (11.1) are minified JSON, each followed by `#aeb-page <n>/<N> <crc32>`, the crc32 8 hex characters over that page's characters only. A paste
// may carry a BOM, CR, LF or surrounding whitespace, which go before anything is verified, and page after page leaves a trailer and the next page on one
// line, so a page ends at its trailer and the text after it is the next page. Only a trailer that closes what came before it counts: the words may stand in a
// layer's name inside the JSON, where the checksum says what they are.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { assertWhole, paintsByToken, readChannelParts, walkRifx, type PaintStops } from '../ae/rifx.ts';

export interface ChannelRead {
  /** Reassembled text per channel name (run, export, or a probe name). */
  payloads: Record<string, string>;
  /** The .aep files read, in part order. */
  files: string[];
  /** The gradient streams of the saved project, by layer token and paint (P3-17). */
  gradients: Record<string, PaintStops[]>;
}

/** A page that failed its checksum or the set that is not whole, named so it can be pasted again. */
export class PageError extends Error {
  readonly page: number;
  constructor(page: number, message: string) {
    super(message);
    this.name = 'PageError';
    this.page = page;
  }
}

const TRAILER = /#aeb-page (\d+)\/(\d+) ([0-9a-fA-F]{8})/g;

const crcOf = (text: string): string => crc32(text).toString(16).padStart(8, '0');

/** A page's text from all that came since the last one: a page can end on a space inside a string, so a paste's whitespace goes only where the checksum says it was none of the page's, as much of it as that takes at either end. */
function pageOf(body: string, want: string): string | undefined {
  const head = body.length - body.trimStart().length, tail = body.length - body.trimEnd().length;
  for (let i = 0; i <= head; i++) {
    for (let j = 0; j <= tail; j++) {
      const text = body.slice(i, body.length - j);
      if (crcOf(text) === want) return text;
    }
  }
  return undefined;
}

/** The JSON text of pasted pages. Throws PageError naming the first page that does not check out. */
export function readPages(paste: string): string {
  const clean = paste.replace(/^\ufeff/, '').replace(/[\r\n]+/g, '');
  const pages = new Map<number, string>();
  let total = 0;
  let from = 0;
  let failed: { n: number; total: number; want: string; body: string } | null = null;
  for (const m of clean.matchAll(TRAILER)) {
    const body = clean.slice(from, m.index);
    const want = (m[3] as string).toLowerCase();
    const page = pageOf(body, want);
    if (page === undefined) {
      // text inside a page that reads like a trailer fails here and is passed over: the real one closes the same body
      failed ??= { n: Number(m[1]), total: Number(m[2]), want, body };
      continue;
    }
    failed = null;
    from = (m.index as number) + m[0].length;
    total = Number(m[2]);
    pages.set(Number(m[1]), page);
  }
  if (failed !== null) throw new PageError(failed.n, `page ${failed.n} of ${failed.total} fails its checksum: ${crcOf(failed.body)} against ${failed.want}`);
  if (total === 0) throw new PageError(0, 'no #aeb-page line in the paste');
  const parts: string[] = [];
  for (let n = 1; n <= total; n++) {
    const page = pages.get(n);
    if (page === undefined) throw new PageError(n, `page ${n} of ${total} is missing from the paste`);
    parts.push(page);
  }
  return parts.join('');
}

/** Part files of one evidence save: run-01.aep alone, or run-01.1.aep, run-01.2.aep, ... in part order. */
export function partFiles(file: string): string[] {
  const dir = path.dirname(file);
  const base = path.basename(file);
  const m = /^(.*?-\d{2})(?:\.(\d+))?\.aep$/i.exec(base);
  if (!m || !existsSync(dir)) return [file];
  const stem = m[1] as string;
  const parts = readdirSync(dir)
    .map((f) => ({ f, m: new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.(\\d+)\\.aep$`, 'i').exec(f) }))
    .filter((x) => x.m !== null)
    .sort((a, b) => Number((a.m as RegExpExecArray)[1]) - Number((b.m as RegExpExecArray)[1]))
    .map((x) => path.join(dir, x.f));
  return parts.length > 0 ? parts : [file];
}

/**
 * The channel payloads of an .aep and its sibling parts. Each part is a complete channel, so the parts are read one by one and joined, and each
 * is a copy of the whole project, so the streams come from the first alone.
 */
export function readAepChannel(file: string): ChannelRead {
  const files = partFiles(file);
  const perPart = files.map((f) => {
    const bytes = readFileSync(f);
    assertWhole(bytes, f);
    return walkRifx(bytes);
  });
  const payloads: Record<string, string> = {};
  for (const [name, p] of Object.entries(readChannelParts(perPart))) payloads[name] = p.text;
  return { payloads, files, gradients: paintsByToken(perPart[0] ?? []) };
}
