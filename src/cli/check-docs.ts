// Regenerates docs/commands.md from the parseArgs definitions (src/cli/commands.ts) and compares it with the
// committed file (ARCHITECTURE.md section 4, docs row: "CI asserts it matches parseArgs definitions").
//
//   node --experimental-strip-types src/cli/check-docs.ts            exit 1 when docs/commands.md drifts
//   node --experimental-strip-types src/cli/check-docs.ts --write    rewrite docs/commands.md
//   node --experimental-strip-types src/cli/check-docs.ts --out f    write the rendering to f, compare nothing
//
// package.json's docs:commands script names scripts/check-docs.ts; scripts/ belongs to the scaffold, so the
// checker lives here and the script entry has to be repointed to this path.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { COMMANDS_DOC_PATH, renderCommandsDoc } from './docs.ts';
import { repoRoot } from './paths.ts';

export interface DocsCheck {
  file: string;
  ok: boolean;
  /** 1-based line of the first difference, or null when equal. */
  line: number | null;
  expected: string | null;
  actual: string | null;
}

export function compareDocs(committed: string, generated: string, file: string): DocsCheck {
  if (committed === generated) return { file, ok: true, line: null, expected: null, actual: null };
  const a = committed.split('\n');
  const b = generated.split('\n');
  let i = 0;
  while (i < Math.max(a.length, b.length) && a[i] === b[i]) i++;
  return { file, ok: false, line: i + 1, expected: b[i] ?? '(end of file)', actual: a[i] ?? '(end of file)' };
}

export function checkDocs(root: string): DocsCheck {
  const file = path.join(root, COMMANDS_DOC_PATH);
  // a Windows clone with core.autocrlf=true checks the file out with CRLF (the root .gitattributes pins LF, this
  // keeps an older clone or a hand-edited copy from failing on line endings alone)
  const committed = existsSync(file) ? readFileSync(file, 'utf8').replace(/\r\n/g, '\n') : '';
  return compareDocs(committed, renderCommandsDoc(), file);
}

export function runCheckDocs(argv: readonly string[], out: (s: string) => void = (s) => process.stderr.write(s)): number {
  const { values } = parseArgs({ args: [...argv], options: { write: { type: 'boolean' }, out: { type: 'string' }, root: { type: 'string' } }, strict: true });
  const root = values.root ?? repoRoot();
  if (!root) {
    out('check-docs: cannot find the aebridge repository root\n');
    return 2;
  }
  const generated = renderCommandsDoc();
  if (values.out !== undefined) {
    writeFileSync(values.out, generated);
    out(`check-docs: wrote ${values.out}\n`);
    return 0;
  }
  if (values.write) {
    writeFileSync(path.join(root, COMMANDS_DOC_PATH), generated);
    out(`check-docs: wrote ${COMMANDS_DOC_PATH}\n`);
    return 0;
  }
  const r = checkDocs(root);
  if (r.ok) {
    out(`check-docs: ${COMMANDS_DOC_PATH} matches the parseArgs definitions\n`);
    return 0;
  }
  out(
    `check-docs: ${COMMANDS_DOC_PATH} differs from the parseArgs definitions at line ${r.line}\n` +
      `  committed: ${r.actual}\n` +
      `  generated: ${r.expected}\n` +
      'run `node --experimental-strip-types src/cli/check-docs.ts --write` and commit the result\n',
  );
  return 1;
}

const invoked = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : '';
if (invoked === import.meta.url) process.exitCode = runCheckDocs(process.argv.slice(2));
