// The control over every bundle on this machine (P3-6): handoff/ and .aeb/ are gitignored, so this is a script and not a test. From the repo root:
//   node --experimental-strip-types test/roundtrip/control-handoff.ts [bundle ...]
// Each bundle's first export against its own snapshot, the rows left by cause. Older bundles carry known defects, so a row needs a reason from one; the
// bundles of the last exit have none.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import type { ExportDoc, Snapshot } from '../../src/ir/types.ts';
import { partFiles, readAepChannel, readExport } from '../../src/roundtrip/index.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');
const HANDOFF = path.join(ROOT, 'handoff');

interface Row {
  bundle: string;
  changes: number;
  causes: Record<string, number>;
  refused?: string;
}

function readBundle(bundle: string): Row | null {
  const evidence = path.join(HANDOFF, bundle, 'EVIDENCE');
  if (!existsSync(evidence)) return null;
  const first = readdirSync(evidence).filter((f) => /^export-\d+(\.\d+)?\.aep$/.test(f)).sort()[0];
  if (first === undefined) return null;
  const manifest = JSON.parse(readFileSync(path.join(HANDOFF, bundle, 'manifest.json'), 'utf8')) as { buildId: string };
  const dir = path.join(ROOT, '.aeb', 'builds', manifest.buildId);
  if (!existsSync(path.join(dir, 'snapshot.json'))) return null;
  const read = readAepChannel(partFiles(path.join(evidence, first))[0] as string);
  const doc = JSON.parse(read.payloads['export'] as string) as ExportDoc;
  if (doc.buildId !== manifest.buildId) return { bundle, changes: 0, causes: {}, refused: `BUILD_ID_MISMATCH: the export is of build ${doc.buildId}, the bundle of ${manifest.buildId}, and aeb ae ingest refuses it` };
  const snapshot = JSON.parse(readFileSync(path.join(dir, 'snapshot.json'), 'utf8')) as Snapshot;
  const expected = JSON.parse(readFileSync(path.join(dir, 'expected.export.json'), 'utf8')) as ExportDoc;
  const r = readExport(snapshot.ancestor ?? snapshot.doc, expected, doc, read.gradients);
  const causes: Record<string, number> = {};
  for (const c of r.changes) {
    const key = `${c.kind} ${c.pointer.replace(/\/\d+/g, '/n')}`;
    causes[key] = (causes[key] ?? 0) + 1;
  }
  return { bundle, changes: r.changes.length, causes };
}

const names = process.argv.length > 2 ? process.argv.slice(2) : readdirSync(HANDOFF).sort();
const rows = names.map(readBundle).filter((r): r is Row => r !== null);
for (const r of rows) if (r.changes > 0 || r.refused !== undefined) console.log(`${r.bundle}: ${r.refused ?? `${r.changes} row(s) ${JSON.stringify(r.causes)}`}`);
console.log(`${rows.length} bundles: ${rows.filter((r) => r.changes === 0 && r.refused === undefined).length} read no human change, ${rows.reduce((n, r) => n + r.changes, 0)} row(s) left, ${rows.filter((r) => r.refused !== undefined).length} refused`);
