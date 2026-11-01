// Shared helpers for the fake AE's tests: snippets run in a fresh fake, golden snapshots, the call-log digest
// the goldens store, and validators for RunJson and ExportDoc (the committed src/ir contract schemas).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { Ajv } from 'ajv';
import { createGenerator } from 'ts-json-schema-generator';
import { buildAe } from '../../src/build/index.ts';
import { FakeAe } from './host.ts';
import { runBundle, type RunBundleResult } from './index.ts';
import { realToVirtual } from './vfs.ts';
import { validateContract } from '../../src/ir/validate.ts';
import type { AeirProject, ExportDoc, Snapshot } from '../../src/ir/types.ts';
import type { CallEntry, CallLog, FakeAeOptions, RunJsxOptions } from './types.ts';

export const HERE = import.meta.dirname;
export const REPO = path.resolve(HERE, '..', '..');
export const TINY = path.join(HERE, 'fixtures', 'tiny');
export const GOLDENS = path.join(HERE, 'goldens');
export const UPDATE = process.env['UPDATE_GOLDENS'] === '1';

/** Runs an ES3 snippet in a fresh fake AE; the snippet's completion value comes back as plain data. */
export function snippet(src: string, opts: FakeAeOptions = {}): { value: unknown; error: string | null; fake: FakeAe } {
  const fake = new FakeAe(opts);
  const r = fake.run({ file: '/fake-ae-snippet/snippet.jsx', text: src, label: 'snippet' });
  return { value: r.value, error: r.error, fake };
}

/** The length of the virtual path of every temp root a golden is built under (see goldenTmp). */
export const GOLDEN_TMP_LENGTH = 120;

/**
 * A temp folder for a build whose call log is a golden. The run channel's payload (run.json) carries the bundle's
 * absolute paths, so its length, and with it the number of channel folders and every later item#N, follows the
 * length of os.tmpdir(): /var/folders/../T on macOS, /tmp on Linux, C:\Users\..\Temp on Windows. The folder is
 * padded with one nested segment so its virtual path (what the fake's File.fsName returns) is always
 * GOLDEN_TMP_LENGTH characters, and the goldens read the same on every platform. Remove it with rmGoldenTmp.
 */
export function goldenTmp(prefix: string): string {
  const base = mkdtempSync(path.join(os.tmpdir(), prefix));
  const pad = GOLDEN_TMP_LENGTH - realToVirtual(base).length - 1;
  if (pad < 1) throw new Error(`goldenTmp: ${base} is ${realToVirtual(base).length} characters, longer than GOLDEN_TMP_LENGTH ${GOLDEN_TMP_LENGTH}; point TMPDIR at a shorter folder`);
  const dir = path.join(base, 'p'.repeat(pad));
  mkdirSync(dir);
  return dir;
}

/** Removes a goldenTmp folder together with its mkdtemp parent. */
export function goldenTmpRoot(dir: string): string {
  return path.dirname(dir);
}

/** Compares with goldens/<name>.json; UPDATE_GOLDENS=1 rewrites it. A missing golden fails. */
export function golden(name: string, value: unknown): void {
  const file = path.join(GOLDENS, `${name}.json`);
  const text = `${JSON.stringify(value, null, 1)}\n`;
  if (UPDATE) {
    mkdirSync(GOLDENS, { recursive: true });
    writeFileSync(file, text);
    return;
  }
  assert.ok(existsSync(file), `golden ${name}.json is missing; run UPDATE_GOLDENS=1 node --experimental-strip-types --test test/fake-ae/*.test.ts and review it`);
  assert.deepEqual(JSON.parse(text), JSON.parse(readFileSync(file, 'utf8')), `golden ${name}.json differs (UPDATE_GOLDENS=1 to accept)`);
}

/**
 * The call log as the goldens store it: every entry, except that the folder-channel writes (an addFolder of an
 * AEB:<name>:... item and the parentFolder set that follows) collapse into one note per channel and run.
 */
export function callDigest(calls: CallLog): Omit<CallLog, 'entries'> & { entries: Omit<CallEntry, 'seq'>[] } {
  const out: Omit<CallEntry, 'seq'>[] = [];
  let open: { run: string; name: string; folders: number; entry: Omit<CallEntry, 'seq'> } | null = null;
  for (let i = 0; i < calls.entries.length; i++) {
    const e = calls.entries[i] as CallEntry;
    const name = e.kind === 'call' && e.member === 'addFolder' ? /^AEB:([^:]+):/.exec(String(e.args?.[0] ?? ''))?.[1] : undefined;
    if (name !== undefined) {
      if (!open || open.name !== name || open.run !== e.run) {
        open = { run: e.run, name, folders: 0, entry: { run: e.run, kind: 'note', target: 'project/items', member: 'channel-folders', value: { channel: name, folders: 0 } } };
        out.push(open.entry);
      }
      open.folders++;
      (open.entry.value as { folders: number }).folders = open.folders;
      const next = calls.entries[i + 1];
      if (next && next.kind === 'set' && next.member === 'parentFolder') i++;
      continue;
    }
    open = null;
    const { seq: _seq, ...rest } = e;
    out.push(rest);
  }
  const { entries: _entries, ...rest } = calls;
  return { ...rest, entries: out };
}

const schemaCache = new Map<string, (v: unknown) => boolean>();

/**
 * A validator for one exported type of src/ir/types.ts. RunJson and ExportDoc use the committed contract schemas
 * (src/ir/run.schema.json and export.schema.json, closed objects, src/ir validateContract); any other type is
 * generated here (ts-json-schema-generator), strict by default (additionalProperties false); `strict: false` accepts
 * fields the type does not declare.
 */
export function validatorFor(type: string, strict = true): ((v: unknown) => boolean) & { errors?: unknown } {
  const cacheKey = `${type}|${strict}`;
  const cached = schemaCache.get(cacheKey);
  if (cached) return cached;
  if (strict && (type === 'RunJson' || type === 'ExportDoc')) {
    let errors: string[] = [];
    const fn = ((v: unknown) => {
      errors = validateContract(type, v);
      return errors.length === 0;
    }) as ((v: unknown) => boolean) & { errors?: unknown };
    Object.defineProperty(fn, 'errors', { get: () => errors });
    schemaCache.set(cacheKey, fn);
    return fn;
  }
  const gen = createGenerator({
    path: path.join(REPO, 'src', 'ir', 'types.ts'),
    tsconfig: path.join(REPO, 'tsconfig.json'),
    type,
    expose: 'all',
    topRef: true,
    jsDoc: 'none',
    skipTypeCheck: true,
    additionalProperties: !strict,
  });
  const schema = gen.createSchema(type);
  const ajv = new Ajv({ strict: false, allErrors: true });
  const validate = ajv.compile(schema as Record<string, unknown>);
  const fn = ((v: unknown) => validate(v)) as ((v: unknown) => boolean) & { errors?: unknown };
  Object.defineProperty(fn, 'errors', { get: () => validate.errors });
  schemaCache.set(cacheKey, fn);
  return fn;
}

export interface BuiltRun {
  run: RunBundleResult;
  snapshot: Snapshot;
  expected: ExportDoc;
  dir: string;
  cleanup: () => void;
}

/**
 * buildAe into a temp folder, then runBundle: the bundle, its export and the two documents the exit harness reads. `patch`
 * edits the bundle between the two, which is how a test breaks the runtime or the exporter on purpose.
 */
export function buildAndRun(doc: AeirProject, opts: { buildId?: string; run?: RunJsxOptions; patch?: (dir: string) => void; allowExpressions?: boolean } = {}): BuiltRun {
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'aeb-built-run-'));
  try {
    const res = buildAe(doc, { out: path.join(tmp, 'handoff', 'run-01'), stateDir: path.join(tmp, '.aeb'), buildId: opts.buildId ?? '01JBFAKEAERUN0000000000000', ...(opts.allowExpressions === true ? { allowExpressions: true } : {}), aeTarget: '26.5' });
    opts.patch?.(res.dir);
    return {
      run: runBundle(res.dir, { appVersion: '26.5', ...(opts.run ?? {}) }),
      snapshot: JSON.parse(readFileSync(res.snapshot, 'utf8')) as Snapshot,
      expected: JSON.parse(readFileSync(res.expected, 'utf8')) as ExportDoc,
      dir: res.dir,
      cleanup: () => rmSync(tmp, { recursive: true, force: true }),
    };
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw e;
  }
}

/** Plain JSON copy (drops undefined, the way the goldens are stored). */
export function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function pngChunk(type: string, data: Buffer): Buffer {
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  let c = 0xffffffff;
  for (const b of td) c = (CRC[(c ^ b) & 0xff] as number) ^ (c >>> 8);
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  td.copy(out, 4);
  out.writeUInt32BE((c ^ 0xffffffff) >>> 0, 8 + data.length);
  return out;
}

/**
 * A small valid 8-bit PNG of one flat colour: colour type 0 grey, 2 RGB, 4 grey + alpha, 6 RGBA; `trns` adds a tRNS
 * chunk (which gives a type 0 or 2 image an alpha channel). For the import tests.
 */
export function makePng(w: number, h: number, colorType: 0 | 2 | 4 | 6, opts: { trns?: boolean } = {}): Buffer {
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;
  const row = Buffer.alloc(1 + w * channels, 128);
  row[0] = 0;
  const parts = [Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), pngChunk('IHDR', ihdr)];
  if (opts.trns) parts.push(pngChunk('tRNS', colorType === 2 ? Buffer.from([0, 0, 0, 0, 0, 0]) : Buffer.from([0, 0])));
  parts.push(pngChunk('IDAT', deflateSync(Buffer.concat(new Array<Buffer>(h).fill(row)))), pngChunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

/** Runs an ES3 snippet in a fresh fake AE after `setup` (files written into the fake's disk, options already applied). */
export function snippetWith(src: string, setup: (fake: FakeAe) => void, opts: FakeAeOptions = {}): { value: unknown; error: string | null; fake: FakeAe } {
  const fake = new FakeAe(opts);
  setup(fake);
  const r = fake.run({ file: '/fake-ae-snippet/snippet.jsx', text: src, label: 'snippet' });
  return { value: r.value, error: r.error, fake };
}
