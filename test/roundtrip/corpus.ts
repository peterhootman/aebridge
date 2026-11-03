// The committed corpus of real exports (P3-6): what After Effects wrote for a build nobody touched, its snapshot and its expected export, read once
// from handoff/ and .aeb/, which are gitignored, so a fresh clone runs the control too. test/roundtrip/make-corpus.ts writes the files.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import type { PaintStops } from '../../src/ae/rifx.ts';
import type { ExportDoc, IdMap, Snapshot } from '../../src/ir/types.ts';

export interface CorpusEntry {
  name: string;
  export: ExportDoc;
  gradients: Record<string, PaintStops[]>;
  snapshot: Pick<Snapshot, 'buildId' | 'doc'>;
  expected: ExportDoc;
  records?: IdMap; // what the run recorded of AE's ids, on an entry made since it did
  solved?: Record<string, number>; // by id, the first baseline the run read on a box it placed by that reading, on an entry that holds one
}

export const CORPUS_DIR = path.resolve(import.meta.dirname, '..', 'fixtures', 'export-corpus');

export function readEntry(file: string): CorpusEntry {
  return JSON.parse(gunzipSync(readFileSync(file)).toString('utf8')) as CorpusEntry;
}

export function corpus(): CorpusEntry[] {
  return readdirSync(CORPUS_DIR).filter((f) => f.endsWith('.json.gz')).sort().map((f) => readEntry(path.join(CORPUS_DIR, f)));
}
