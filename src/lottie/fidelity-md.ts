// Writes or checks docs/fidelity.md from docs/fidelity.json.
//   node --experimental-strip-types src/lottie/fidelity-md.ts           exit 1 when docs/fidelity.md is stale
//   node --experimental-strip-types src/lottie/fidelity-md.ts --write   regenerate it
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderFidelityMarkdown } from './fidelity.ts';

export const FIDELITY_MD = path.resolve(import.meta.dirname, '..', '..', 'docs', 'fidelity.md');

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const text = renderFidelityMarkdown();
  if (process.argv.includes('--write')) {
    writeFileSync(FIDELITY_MD, text);
    process.stdout.write(`wrote ${FIDELITY_MD}\n`);
  } else {
    let current = '';
    try {
      current = readFileSync(FIDELITY_MD, 'utf8');
    } catch {
      // missing counts as stale
    }
    if (current !== text) {
      process.stderr.write('docs/fidelity.md is stale; run node --experimental-strip-types src/lottie/fidelity-md.ts --write\n');
      process.exit(1);
    }
  }
}
