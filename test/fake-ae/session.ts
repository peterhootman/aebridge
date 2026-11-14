// One FakeAe across build, edit, export and a second bundle: the fake's side of a round trip (P3-21). runBundle news a fake for each call, so
// nothing could sit between a build and its export; here a script a test or the exit harness writes runs on the project the bundle left, as it
// does on real After Effects, and what comes back is read the way Node reads a real save: the newest export-<nn>.aep through src/ae/rifx.ts.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { readChannelParts, walkRifx, type RifxChunk } from '../../src/ae/rifx.ts';
import { FakeAe, type RunOutcome } from './host.ts';
import { findEntry, FULL_OVERRIDE, FULL_PRELUDE, resolveExporter } from './index.ts';
import { FakeAeError, type ExportDoc, type FakeAeOptions } from './types.ts';
import { realToVirtual, virtualBase } from './vfs.ts';

export interface SessionExport {
  export: ExportDoc;
  chunks: RifxChunk[]; // the first part's RIFX chunks: a project in full, what the gradient join reads
  file: string; // the virtual path of the save
}

export class FakeSession {
  readonly fake: FakeAe;
  constructor(opts: FakeAeOptions = {}) {
    this.fake = new FakeAe(opts);
  }

  private enter(bundleDir: string): { real: string; virtual: string } {
    const real = path.resolve(bundleDir);
    const virtual = realToVirtual(real);
    this.fake._currentFolder = virtual;
    this.fake._bundleRoot = virtual;
    return { real, virtual };
  }

  /**
   * The bundle's entry, on the project as it stands, and what the script returned. unattended: as `aeb ae run` launches it, EVIDENCE/.unattended
   * beside it for the length of the run, so no palette opens and a run that saves no evidence leaves its reason in a file's name.
   */
  build(bundleDir: string, opts: { entry?: string; unattended?: boolean; label?: string } = {}): RunOutcome {
    const { real, virtual } = this.enter(bundleDir);
    const entry = opts.entry ? path.resolve(real, opts.entry) : findEntry(real);
    const sidecar = `${virtual}/EVIDENCE/.unattended`;
    if (opts.unattended === true) this.fake._vfs.writeFile(sidecar, Buffer.alloc(0));
    try {
      return this.fake.run({ file: realToVirtual(entry), label: opts.label ?? 'build' });
    } finally {
      if (opts.unattended === true) this.fake._vfs.remove(sidecar);
    }
  }

  /** A script of the caller's, as `aeb ae run` runs a loose .jsx. Returns its value, and throws what the script threw. */
  edit(text: string, label = 'human'): unknown {
    this.fake._vfs.mkdir('/fake-ae-session'); // the folder a script stands in, where a saved result lands beside it
    const out = this.fake.run({ file: `/fake-ae-session/${label}.jsx`, text, label });
    if (out.error !== null) throw new FakeAeError('EDIT_FAILED', out.error, { calls: this.fake.log });
    return out.value;
  }

  /** The bundle's aeb-export.jsx on the project as it stands, and the export it saved. `file` reads what the file channel wrote, for a bundle whose config names it and a session with the write preference on: no folders and no save, so no gradient streams either, which is what a test that reads hundreds of exports can afford. */
  export(bundleDir: string, how: { file?: boolean } = {}): SessionExport {
    const { real, virtual } = this.enter(bundleDir);
    const exporter = resolveExporter(real);
    const opts: Parameters<FakeAe['run']>[0] = { file: `${virtual}/aeb-export.jsx`, label: 'export' };
    if (path.resolve(exporter) !== path.join(real, 'aeb-export.jsx')) opts.text = readFileSync(exporter, 'utf8');
    if (existsSync(path.join(real, 'aeb-export.config.jsx'))) opts.injectAfter = { file: 'aeb-export.config.jsx', text: FULL_OVERRIDE };
    else opts.prelude = FULL_PRELUDE;
    this.fake.run(opts);
    return how.file === true ? this.newestFile(virtual) : this.newestExport(virtual);
  }

  private newestFile(virtual: string): SessionExport {
    const files = this.fake._vfs.files().filter((f) => f.path.startsWith(`${virtual}/`) && /^export-\d{2,}\.json$/.test(virtualBase(f.path)));
    const last = files.sort((a, b) => (virtualBase(a.path) < virtualBase(b.path) ? -1 : 1)).at(-1);
    if (!last) throw new FakeAeError('EXPORT_MISSING', `the exporter wrote no export-<nn>.json under ${virtual}`, { calls: this.fake.log });
    return { export: JSON.parse(last.data.toString('utf8')) as ExportDoc, chunks: [], file: last.path };
  }

  private newestExport(virtual: string): SessionExport {
    let nn = -1;
    let parts: { k: number; file: string; data: Buffer }[] = [];
    for (const f of this.fake._vfs.files()) {
      if (!f.path.startsWith(`${virtual}/`)) continue;
      const m = /^export-(\d{2,})(?:\.(\d+))?\.aep$/.exec(virtualBase(f.path));
      if (!m) continue;
      const n = Number(m[1]);
      const k = m[2] === undefined ? 0 : Number(m[2]);
      if (n > nn) {
        nn = n;
        parts = [];
      }
      if (n === nn) parts.push({ k, file: f.path, data: f.data });
    }
    const first = parts.sort((a, b) => a.k - b.k)[0];
    if (!first) throw new FakeAeError('EXPORT_MISSING', `the exporter saved no export-<nn>.aep under ${virtual}`, { calls: this.fake.log });
    const perPart = parts.map((p) => walkRifx(p.data));
    const text = readChannelParts(perPart)['export']?.text;
    if (text === undefined) throw new FakeAeError('EXPORT_MISSING', `${first.file} holds no export channel`, { calls: this.fake.log });
    return { export: JSON.parse(text) as ExportDoc, chunks: perPart[0] as RifxChunk[], file: first.file };
  }
}
