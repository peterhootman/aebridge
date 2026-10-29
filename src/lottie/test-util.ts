// Helpers for the lottie tests: a CanvasKit RenderFn, the fixture paths and the system Helvetica (macOS) when present.
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { createRasterSurface, loadCanvasKit, renderAnimationFrame } from '../canvaskit/index.ts';
import type { Frame, RenderFn } from './probes.ts';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
export const MINIMAL = path.join(ROOT, 'test', 'fixtures', 'lottie', 'minimal.json');
export const PHASE0 = path.join(ROOT, 'test', 'fixtures', 'ir', 'phase0.aeir.json');

const HELVETICA = ['/System/Library/Fonts/Helvetica.ttc'];

/** The bytes of the system Helvetica collection, or null on a machine without it (the font tests then skip). */
export function helveticaBytes(): Uint8Array | null {
  for (const p of HELVETICA) if (existsSync(p)) return new Uint8Array(readFileSync(p));
  return null;
}

export interface CkFrame extends Frame {
  logs: string[];
  ink(alpha?: number): { n: number; minX: number; minY: number; maxX: number; maxY: number };
}

/** Renders one frame on CanvasKit; `logs` holds Skottie's own errors and warnings. */
export async function ckFrame(lottie: object, assets: Record<string, Uint8Array>, frame: number): Promise<CkFrame> {
  const ck = await loadCanvasKit();
  const logs: string[] = [];
  const logger = { onError: (e: string) => logs.push(`error: ${e}`), onWarning: (e: string) => logs.push(`warning: ${e}`) };
  const make = ck.MakeManagedAnimation as unknown as (json: string, assets: Record<string, Uint8Array>, prefix?: string, sounds?: unknown, logger?: unknown) => ReturnType<typeof ck.MakeManagedAnimation>;
  const anim = make(JSON.stringify(lottie), assets, undefined, undefined, logger);
  if (!anim) throw new Error(`MakeManagedAnimation returned null: ${logs.join('; ')}`);
  const l = lottie as { w: number; h: number };
  const surface = createRasterSurface(ck, l.w, l.h);
  let px: Uint8Array;
  try {
    renderAnimationFrame(ck, surface, anim, frame);
    px = surface.pixels();
  } finally {
    surface.dispose();
    anim.delete();
  }
  const width = surface.width;
  const height = surface.height;
  const at = (x: number, y: number): [number, number, number, number] => {
    const o = (y * width + x) * 4;
    return [px[o] as number, px[o + 1] as number, px[o + 2] as number, px[o + 3] as number];
  };
  return {
    width,
    height,
    logs,
    px: at,
    ink(alpha = 128) {
      let n = 0, minX = Infinity, minY = Infinity, maxX = -1, maxY = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if ((px[(y * width + x) * 4 + 3] as number) > alpha) {
            n++;
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      return { n, minX, minY, maxX, maxY };
    },
  };
}

export const ckRender: RenderFn = (lottie, assets, frame) => ckFrame(lottie, assets, frame);
