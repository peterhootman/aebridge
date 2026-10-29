// Helpers for the cli tests: a captured Io, a temp working directory with the Phase 0 fixture copied in (so a
// report.json never lands in test/fixtures), and a minimal RIFX writer for folder-channel .aep files.
import { copyFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AeirProject } from '../ir/index.ts';
import type { Io } from './context.ts';
import { main } from './main.ts';
import { nodeTooOldForFigma } from './system-ca.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const FIXTURE = path.join(ROOT, 'test', 'fixtures', 'ir', 'phase0.aeir.json');

/**
 * The skip reason for a test that drives the real bundled undici (the REST path), or false. Decision D3: the REST path
 * needs Node 22.19 (undici 8 calls Promise.withResolvers and fails to load on 22.12), everything else keeps the 22.12
 * floor, so on the CI's 22.12 leg these tests skip and the NODE_TOO_OLD refusal is tested instead.
 */
export const UNDICI_SKIP: string | false = nodeTooOldForFigma(['figma', 'fetch']) === null
  ? false
  : `Node ${process.versions.node} cannot load the bundled undici 8 (the REST path needs Node 22.19, decision D3); aeb refuses with NODE_TOO_OLD there`;

export function loadFixture(): AeirProject {
  return JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject;
}

export function tempDir(prefix = 'aeb-cli-'): string {
  return mkdtempSync(path.join(tmpdir(), prefix));
}

/** A temp directory holding phase0.aeir.json; returns the directory. */
export function fixtureDir(): string {
  const dir = tempDir();
  copyFileSync(FIXTURE, path.join(dir, 'phase0.aeir.json'));
  return dir;
}

export interface Run {
  code: number;
  stdout: string;
  stderr: string;
}

export async function run(argv: string[], cwd: string, env: Record<string, string | undefined> = {}): Promise<Run> {
  let stdout = '';
  let stderr = '';
  const io: Io = {
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
    cwd,
    env: { ...env },
  };
  const code = await main(argv, io);
  return { code, stdout, stderr };
}

function chunk(id: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(8);
  header.write(id, 0, 4, 'latin1');
  header.writeUInt32BE(payload.length, 4);
  return Buffer.concat([header, payload, payload.length % 2 ? Buffer.alloc(1) : Buffer.alloc(0)]);
}

function rifx(folders: Buffer[]): Buffer {
  const body = Buffer.concat([Buffer.from('Egg!', 'latin1'), ...folders]);
  const header = Buffer.alloc(8);
  header.write('RIFX', 0, 4, 'latin1');
  header.writeUInt32BE(body.length, 4);
  return Buffer.concat([header, body]);
}

function channelFolders(payloads: Record<string, string>, chunkChars: number): Buffer[] {
  const folder = (name: string): Buffer => chunk('LIST', Buffer.concat([Buffer.from('fdta', 'latin1'), chunk('Utf8', Buffer.from(name, 'utf8'))]));
  const folders: Buffer[] = [];
  for (const [name, text] of Object.entries(payloads)) {
    let n = 0;
    for (let i = 0; i < text.length; i += chunkChars) {
      folders.push(folder(`AEB:${name}:${String(n).padStart(3, '0')}:${text.slice(i, i + chunkChars)}`));
      n++;
    }
    folders.push(folder(`AEB:${name}:END:${n}`));
  }
  return folders;
}

/** A RIFX 'Egg!' file whose project folders carry `AEB:<name>:<index>:<chunk>` names for each payload. */
export function channelAep(payloads: Record<string, string>, chunkChars = 200): Buffer {
  return rifx(channelFolders(payloads, chunkChars));
}

/**
 * Each payload split into `parts` texts, each part a complete channel of its own (indices from 000 and its own END),
 * which is how lib/aeb-evidence.jsx writes a payload above runtime.evidenceMaxBytes (section 6.8).
 */
export function channelAepParts(payloads: Record<string, string>, chunkChars: number, parts: number): Buffer[] {
  const out: Buffer[] = [];
  for (let p = 0; p < parts; p++) {
    const slice: Record<string, string> = {};
    for (const [name, text] of Object.entries(payloads)) {
      const per = Math.ceil(text.length / parts);
      slice[name] = text.slice(p * per, (p + 1) * per);
    }
    out.push(rifx(channelFolders(slice, chunkChars)));
  }
  return out;
}
