// Writes test/fixtures/export-corpus from this machine's handoff/ and .aeb/ (P3-6). Run from the repo root:
//   node --experimental-strip-types test/roundtrip/make-corpus.ts motion-example-80 reveal-80 ui-card-80 rt-read-01:export-02:edited/section7
// where an argument is a bundle, or bundle:export:name for one of its later exports under a name of its own.
// Each file holds a real export as the channel carried it, the gradient streams of its project by token, the snapshot and expected of its build, and the ids its run recorded.
// The snapshot's fingerprints and BuildDoc leave, since nothing reads them here, and a font's path on the builder's machine goes down to its base name.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { newestRun } from '../../src/cli/motion.ts';
import type { IdMap } from '../../src/ir/types.ts';
import { partFiles, readAepChannel } from '../../src/roundtrip/index.ts';
import { CORPUS_DIR } from './corpus.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

function scrubbed(text: string): string {
  return text.replace(/\/Users\/[^"]*\/([^/"]+)"/g, '$1"');
}

for (const arg of process.argv.slice(2)) {
  const [bundle, which, named] = arg.split(':') as [string, string | undefined, string | undefined];
  const name = named ?? bundle;
  const evidence = path.join(ROOT, 'handoff', bundle, 'EVIDENCE');
  const first = readdirSync(evidence).filter((f) => /^export-\d+(\.\d+)?\.aep$/.test(f) && (which === undefined || f.startsWith(which))).sort()[0] as string;
  const read = readAepChannel(partFiles(path.join(evidence, first))[0] as string);
  const { buildId } = JSON.parse(readFileSync(path.join(ROOT, 'handoff', bundle, 'manifest.json'), 'utf8')) as { buildId: string };
  const dir = path.join(ROOT, '.aeb', 'builds', buildId);
  const snapshot = JSON.parse(readFileSync(path.join(dir, 'snapshot.json'), 'utf8')) as { buildId: string; doc: unknown };
  const run = newestRun(path.join(ROOT, 'handoff', bundle));
  const records: IdMap = { layers: {}, comps: {} };
  const solved: Record<string, number> = {};
  for (const [token, rec] of Object.entries(run?.layers ?? {})) {
    records.layers[token.slice(4)] = rec.layerId;
    if (typeof rec.baselineLocs?.[1] === 'number') solved[token.slice(4)] = rec.baselineLocs[1];
  }
  for (const [token, id] of Object.entries(run?.comps ?? {})) records.comps[token.slice(4)] = id;
  const entry = { name, export: JSON.parse(read.payloads['export'] as string) as unknown, gradients: read.gradients, snapshot: { buildId: snapshot.buildId, doc: snapshot.doc }, expected: JSON.parse(readFileSync(path.join(dir, 'expected.export.json'), 'utf8')) as unknown, records, solved };
  mkdirSync(path.dirname(path.join(CORPUS_DIR, name)), { recursive: true });
  const bytes = gzipSync(Buffer.from(scrubbed(JSON.stringify(entry))), { level: 9 });
  writeFileSync(path.join(CORPUS_DIR, `${name}.json.gz`), bytes);
  console.log(`${name}: ${bytes.length} bytes`);
}
