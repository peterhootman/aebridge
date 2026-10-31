// The contact sheet (section 8): frames tiled at most 320 px wide with a 2 px gutter, each stamped bottom-left
// with its frame number and time in the built-in 5x7 bitmap font (no sharp), under a header strip with the scene
// name, a backend badge, fps, size, the fidelity count and `N text layers in fallback font`. Transparent pixels
// sit on a light checkerboard so missing ink is visible.
import { CELL_H, drawText, textWidth } from './font5x7.ts';
import { blank, blit, boxResample, decodePng, encodePng, fillRect, toRgb, type Bitmap } from './pixels.ts';
import type { SheetFrame, SheetOptions, SheetResult } from './types.ts';

const HEADER_BG: [number, number, number, number] = [32, 32, 36, 255];
const LABEL_BG: [number, number, number, number] = [0, 0, 0, 170];
const WHITE: [number, number, number, number] = [255, 255, 255, 255];

function checker(w: number, h: number, size = 8): Bitmap {
  const out = blank(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const v = ((Math.floor(x / size) + Math.floor(y / size)) & 1) === 0 ? 255 : 230;
      const i = (y * w + x) * 4;
      out.data[i] = v;
      out.data[i + 1] = v;
      out.data[i + 2] = v;
      out.data[i + 3] = 255;
    }
  }
  return out;
}

/** A frame rate for the header: at most 3 decimals, so 23.976023976 prints 23.976. */
export function fpsLabel(fps: number): string {
  return String(Math.round(fps * 1000) / 1000);
}

/** The label stamped on a tile: comp frame number and time in seconds at the comp's rate, e.g. `15  0.50S`. */
export function frameLabel(frame: number, fps: number): string {
  const t = fps > 0 ? frame / fps : 0;
  return `${frame}  ${t.toFixed(2)}s`;
}

export function sheetHeaderLines(frames: SheetFrame[], opts: SheetOptions, size: [number, number]): string[] {
  const first = [opts.title ?? 'aeb render', opts.backend ? `[${opts.backend}]` : ''].filter(Boolean).join('  ');
  const parts = [`${fpsLabel(opts.fps)} FPS`, `${size[0]}x${size[1]}`, `${frames.length} FRAMES`];
  if (opts.fidelityCount !== undefined) parts.push(`FIDELITY ${opts.fidelityCount}`);
  const lines = [first, parts.join('  ')];
  if (opts.fallbackTextLayers && opts.fallbackTextLayers > 0) lines.push(`${opts.fallbackTextLayers} text layer${opts.fallbackTextLayers === 1 ? '' : 's'} in fallback font`);
  return lines;
}

/** Builds contact.png from rendered frames (PNG bytes). */
export function sheet(frames: SheetFrame[], opts: SheetOptions): SheetResult {
  if (frames.length === 0) throw new Error('sheet() needs at least one frame');
  const decoded = frames.map((f) => decodePng(f.png));
  const first = decoded[0] as Bitmap;
  const size: [number, number] = opts.size ?? [first.width, first.height];
  const maxTile = Math.max(16, Math.round(opts.tileWidth ?? 320));
  const tileW = Math.min(maxTile, first.width);
  const tileH = Math.max(1, Math.round((first.height * tileW) / first.width));
  const gutter = Math.max(0, Math.round(opts.gutter ?? 2));
  const columns = Math.max(1, Math.min(frames.length, Math.round(opts.columns ?? Math.ceil(Math.sqrt(frames.length)))));
  const rows = Math.ceil(frames.length / columns);
  const lines = sheetHeaderLines(frames, opts, size);
  const textScale = 2;
  const lineH = CELL_H * textScale + 4;
  const headerHeight = lines.length * lineH + 8;
  const gridW = columns * tileW + (columns - 1) * gutter;
  const widest = Math.max(...lines.map((l) => textWidth(l, textScale))) + 16;
  const width = Math.max(gridW, widest);
  const height = headerHeight + rows * tileH + (rows - 1) * gutter + gutter;
  const out = blank(width, height, [255, 255, 255, 255]);
  fillRect(out, 0, 0, width, headerHeight, HEADER_BG);
  lines.forEach((line, i) => drawText(out, 8, 6 + i * lineH, line, i === 0 ? WHITE : [200, 200, 205, 255], textScale));

  const bg = opts.background !== undefined ? toRgb(opts.background, [255, 255, 255]) : null;
  const tiles: SheetResult['tiles'] = [];
  decoded.forEach((bmp, i) => {
    const col = i % columns;
    const row = Math.floor(i / columns);
    const x = col * (tileW + gutter);
    const y = headerHeight + gutter + row * (tileH + gutter);
    const tile = bg ? blank(tileW, tileH, [bg[0], bg[1], bg[2], 255]) : checker(tileW, tileH);
    const scaled = bmp.width === tileW && bmp.height === tileH ? bmp : boxResample(bmp, tileW, tileH);
    blit(tile, scaled, 0, 0, true);
    const frame = (frames[i] as SheetFrame).frame;
    const label = frameLabel(frame, opts.fps);
    const lw = textWidth(label, 1) + 6;
    fillRect(tile, 0, tileH - (CELL_H + 4), lw, CELL_H + 4, LABEL_BG);
    drawText(tile, 3, tileH - (CELL_H + 2), label, WHITE, 1);
    blit(out, tile, x, y);
    tiles.push({ frame, x, y });
  });
  return { png: encodePng(out), width, height, columns, rows, tileWidth: tileW, tileHeight: tileH, headerHeight, tiles };
}
