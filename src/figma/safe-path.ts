// Section 15: dump chunks and REST responses are untrusted, and image hashes (MCP replies) and imageRefs (REST) become
// file names. A name is used only when it is one plain path segment of safe characters, and the joined path must stay
// inside its folder; anything else throws FIGMA_UNSAFE_NAME before a byte is written.
import path from 'node:path';
import { FigmaError } from './errors.ts';

/** Figma image hashes are SHA-1 hex; test doubles use short words. No dots, separators or spaces either way. */
export const SAFE_NAME_RE = /^[0-9A-Za-z_-]{1,128}$/;

export function isSafeName(name: unknown): name is string {
  return typeof name === 'string' && SAFE_NAME_RE.test(name);
}

/** dir/<stem><suffix>, refusing a stem that is not a safe single segment or a result outside dir. */
export function safeChild(dir: string, stem: string, suffix = ''): string {
  if (!isSafeName(stem)) throw new FigmaError('FIGMA_UNSAFE_NAME', `refusing ${JSON.stringify(stem)} as a file name: an image hash or imageRef must be letters, digits, '-' or '_' (it came from a dump or a REST response)`);
  const base = path.resolve(dir);
  const out = path.resolve(base, `${stem}${suffix}`);
  if (path.dirname(out) !== base || path.basename(out) !== `${stem}${suffix}`) throw new FigmaError('FIGMA_UNSAFE_NAME', `refusing ${JSON.stringify(stem)}: the file would land outside ${base}`);
  return out;
}
