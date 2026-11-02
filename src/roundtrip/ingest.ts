// What the exporter left, as an ExportDoc and the gradient streams of its project: a saved .aep through src/ae/rifx.ts, a JSON file, or pasted
// pages. Pages (11.1) are one physical line of minified JSON each, followed by `#aeb-page <n>/<N> <crc32>`; a paste may carry a BOM, CR, LF or
// surrounding whitespace, which go before anything is verified, and the crc32 covers that page's characters only.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { crc32 } from 'node:zlib';
import { paintsByToken, readChannelParts, walkRifx, type PaintStops } from '../ae/rifx.ts';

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

const TRAILER = /#aeb-page (\d+)\/(\d+) ([0-9a-fA-F]+)/;

/** The JSON text of pasted pages. Throws PageError naming the first page that does not check out. */
export function readPages(paste: string): string {
  const clean = paste.replace(/^\ufeff/, '').replace(/[\r\n]+/g, '\n');
  const pages = new Map<number, string>();
  let total = 0;
  let body = '';
  for (const line of clean.split('\n')) {
    const m = TRAILER.exec(line);
    if (m === null) {
      body += line;
      continue;
    }
    body += line.slice(0, m.index);
    const n = Number(m[1]);
    total = Number(m[2]);
    const want = (m[3] as string).toLowerCase();
    // a page can end on a space inside a string, so a paste's whitespace goes only where the checksum says it was none of the page's
    const page = [body, body.trim()].find((text) => crc32(text).toString(16).padStart(8, '0') === want);
    if (page === undefined) throw new PageError(n, `page ${n} of ${total} fails its checksum: ${crc32(body).toString(16).padStart(8, '0')} against ${want}`);
    pages.set(n, page);
    body = '';
  }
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
  const perPart = files.map((f) => walkRifx(readFileSync(f)));
  const payloads: Record<string, string> = {};
  for (const [name, p] of Object.entries(readChannelParts(perPart))) payloads[name] = p.text;
  return { payloads, files, gradients: paintsByToken(perPart[0] ?? []) };
}
