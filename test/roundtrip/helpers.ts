// The section 7 example with its keys, as the corpus holds what the script made of it, for what the session and the live run build.
import path from 'node:path';
import type { AeirProject } from '../../src/ir/types.ts';
import { CORPUS_DIR, readEntry } from './corpus.ts';

export function exampleIr(): AeirProject {
  return readEntry(path.join(CORPUS_DIR, 'motion-example-80.json.gz')).snapshot.doc;
}
