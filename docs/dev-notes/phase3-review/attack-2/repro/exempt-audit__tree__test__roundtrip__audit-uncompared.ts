// Audit: what an untouched ingest of each corpus entry leaves uncompared, by leaf and reason.
import { corpus } from './corpus.ts';
import { ingestExport } from '../../src/roundtrip/second-read.ts';
const out = new Map<string, number>();
for (const e of corpus()) {
  const opts = { ...(e.records !== undefined ? { records: e.records } : {}), ...(e.solved !== undefined ? { solved: e.solved } : {}) };
  const r = ingestExport(e.snapshot.doc, e.expected, e.export, e.gradients, opts);
  for (const u of r.uncompared) {
    const k = `${u.pointer.replace(/:\d+/g, ':n').replace(/\/\d+/g, '/n')} | ${u.reason}`;
    out.set(k, (out.get(k) ?? 0) + 1);
  }
}
for (const [k, n] of [...out].sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(5), k.slice(0, 260));
