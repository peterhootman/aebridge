// Shared helpers for the fake AE's tests: snippets run in a fresh fake, golden snapshots, the call-log digest
// the goldens store, and validators for RunJson and ExportDoc (the committed src/ir contract schemas).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { Ajv } from 'ajv';
import { createGenerator } from 'ts-json-schema-generator';
import { FakeAe } from './host.ts';
import { validateContract } from '../../src/ir/validate.ts';
import type { CallEntry, CallLog, FakeAeOptions } from './types.ts';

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

/** Plain JSON copy (drops undefined, the way the goldens are stored). */
export function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}
