// MP4 (section 8): system ffmpeg when present (raw RGBA piped to libx264, yuv420p, even dimensions), else
// h264-mp4-encoder when the optional package is installed, else skipped with RENDER_MP4_SKIPPED. Nothing is
// downloaded; @ffmpeg/ffmpeg is not used (browser-only, GPL core). Frames that carry a comp `frame` number are held until
// the next one, so a sampled render (--every 5) plays at the comp's speed at opts.fps, the comp rate.
import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { item } from './errors.ts';
import { findOnPath, importOptional } from './optional.ts';
import { blank, blit, compositeOver, decodePng, toRgb, type Bitmap } from './pixels.ts';
import type { Mp4Options, Mp4Result } from './types.ts';

interface H264Encoder {
  width: number;
  height: number;
  frameRate: number;
  quantizationParameter: number;
  outputFilename: string;
  initialize(): void;
  addFrameRgba(data: Uint8Array): void;
  finalize(): void;
  FS: { readFile(name: string): Uint8Array };
  delete(): void;
}

export function findFfmpeg(explicit?: string): string | null {
  if (explicit) return explicit;
  if (process.env.AEB_FFMPEG) return process.env.AEB_FFMPEG;
  return findOnPath('ffmpeg');
}

/** Frames composited over the background and padded to even dimensions (H.264 4:2:0 needs them). */
function prepare(frames: (Uint8Array | { png: Uint8Array })[], bgOpt: Mp4Options['background']): { w: number; h: number; frames: Bitmap[] } {
  const bg = toRgb(bgOpt, [255, 255, 255]);
  const decoded = frames.map((f) => compositeOver(decodePng(f instanceof Uint8Array ? f : f.png), bg));
  const first = decoded[0] as Bitmap;
  const w = first.width + (first.width % 2);
  const h = first.height + (first.height % 2);
  const out = decoded.map((d) => {
    if (d.width === w && d.height === h) return d;
    const pad = blank(w, h, [bg[0], bg[1], bg[2], 255]);
    blit(pad, d, 0, 0);
    return pad;
  });
  return { w, h, frames: out };
}

function runFfmpeg(exe: string, out: string, w: number, h: number, fps: number, frames: Bitmap[]): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${w}x${h}`, '-r', String(fps), '-i', '-', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', out];
    let stderr = '';
    let child;
    try {
      child = spawn(exe, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    } catch (err) {
      resolve({ ok: false, stderr: err instanceof Error ? err.message : String(err) });
      return;
    }
    child.stderr.on('data', (d: Buffer) => (stderr += d.toString()));
    child.on('error', (err) => resolve({ ok: false, stderr: `${stderr}${err.message}` }));
    child.on('close', (code) => resolve({ ok: code === 0, stderr }));
    child.stdin.on('error', () => undefined);
    for (const f of frames) child.stdin.write(Buffer.from(f.data.buffer, f.data.byteOffset, f.data.byteLength));
    child.stdin.end();
  });
}

async function runH264(out: string, w: number, h: number, fps: number, frames: Bitmap[]): Promise<boolean> {
  const mod = await importOptional<{ default?: { createH264MP4Encoder?: () => Promise<H264Encoder> }; createH264MP4Encoder?: () => Promise<H264Encoder> }>('h264-mp4-encoder');
  const create = mod?.createH264MP4Encoder ?? mod?.default?.createH264MP4Encoder;
  if (!create) return false;
  const enc = await create();
  try {
    enc.width = w;
    enc.height = h;
    enc.frameRate = fps;
    enc.quantizationParameter = 20;
    enc.initialize();
    for (const f of frames) enc.addFrameRgba(f.data);
    enc.finalize();
    writeFileSync(out, enc.FS.readFile(enc.outputFilename));
    return true;
  } finally {
    enc.delete();
  }
}

/** How many comp frames each input is shown for: the gap to the next input's frame, the last gap again at the end. */
export function holds(frames: (Uint8Array | { png: Uint8Array; frame?: number })[]): number[] {
  const at = frames.map((f) => (f instanceof Uint8Array ? undefined : f.frame));
  if (at.some((n) => typeof n !== 'number')) return frames.map(() => 1);
  const n = at as number[];
  return n.map((f, i) => {
    const gap = i + 1 < n.length ? (n[i + 1] as number) - f : i > 0 ? f - (n[i - 1] as number) : 1;
    return gap >= 1 ? Math.round(gap) : 1;
  });
}

/** Writes opts.out from PNG frames, or reports why it could not. */
export async function mp4(frames: (Uint8Array | { png: Uint8Array; frame?: number })[], opts: Mp4Options): Promise<Mp4Result> {
  const report: Mp4Result['report'] = [];
  if (frames.length === 0) throw new Error('mp4() needs at least one frame');
  const fps = opts.fps > 0 ? opts.fps : 30;
  const pref = opts.encoder ?? 'auto';
  const { w, h, frames: decoded } = prepare(frames, opts.background);
  const hold = holds(frames);
  const prepared = decoded.flatMap((d, i) => Array.from({ length: hold[i] as number }, () => d));
  mkdirSync(path.dirname(path.resolve(opts.out)), { recursive: true });
  if (pref === 'auto' || pref === 'ffmpeg') {
    const exe = findFfmpeg(opts.ffmpegPath);
    if (exe) {
      const res = await runFfmpeg(exe, opts.out, w, h, fps, prepared);
      if (res.ok) return { written: true, path: opts.out, encoder: 'ffmpeg', report };
      report.push(item('warn', 'RENDER_MP4_FAILED', 'render', `ffmpeg (${exe}) failed: ${res.stderr.trim().slice(0, 400)}`));
    }
  }
  if (pref === 'auto' || pref === 'h264-mp4-encoder') {
    try {
      if (await runH264(opts.out, w, h, fps, prepared)) return { written: true, path: opts.out, encoder: 'h264-mp4-encoder', report };
    } catch (err) {
      report.push(item('warn', 'RENDER_MP4_FAILED', 'render', `h264-mp4-encoder failed: ${err instanceof Error ? err.message : String(err)}`));
    }
  }
  report.push(item('info', 'RENDER_MP4_SKIPPED', 'render', 'no MP4 written: no system ffmpeg on PATH (or AEB_FFMPEG) and the optional h264-mp4-encoder is not installed; contact.png and motion.gif are unaffected'));
  return { written: false, encoder: 'none', report };
}
