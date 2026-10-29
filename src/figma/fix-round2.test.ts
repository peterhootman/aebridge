// Fix round 2, the importer: CR and CRLF in TEXT characters give AE the same breaks the prediction counts, an image over
// AE's 30,000 px footage limit is a placeholder with IMAGE_TOO_LARGE, an unknown image scale mode or blend mode is
// reported (never silently FILL or NORMAL), a shadow's blend mode is reported as dropped, several drop shadows are
// SHADOW_STACKED, and an MCP scene whose profile is LEGACY or unknown reports COLOR_PROFILE_ASSUMED.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import type { FigmaScene, TextLayer } from '../ir/types.ts';
import { importFigma } from './import.ts';
import { finishScene, node, realPlan, rot, solid, stubDeps } from './test-util.ts';
import { hardLineCount } from './text.ts';
import type { FNode, FPaint } from './types.ts';

const codes = (d: { report: { code: string }[] }): string[] => d.report.map((i) => i.code);
const frame = (children: FNode[], extra: Partial<FNode> = {}): FNode => node('FRAME', 'F', 200, 120, rot(0), { fills: [solid(1, 1, 1)], children, ...extra } as Partial<FNode>);
const style = { fontFamily: 'Inter', fontPostScriptName: 'Inter-Regular', fontWeight: 400, fontSize: 12, textAlignHorizontal: 'LEFT', textAlignVertical: 'TOP', letterSpacing: 0, lineHeightPx: 15, lineHeightUnit: 'PIXELS', textAutoResize: 'WIDTH_AND_HEIGHT' };

/** A PNG header claiming w x h (enough for imageSize; the pixels are never decoded by the importer). */
function pngHeader(w: number, h: number): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    return Buffer.concat([len, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.alloc(8))), chunk('IEND', Buffer.alloc(0))]);
}

test('CR and CRLF: AE gets one break each, and the predicted line count matches the breaks in the built text', async () => {
  const chars = 'a\r\nb c\rd\ne';
  assert.equal(hardLineCount(chars), 5);
  const t = node('TEXT', 'T', 60, 75, rot(0, 10, 10), { fills: [solid(0, 0, 0)], characters: chars, style } as Partial<FNode>);
  const doc = await importFigma(finishScene(frame([t])), {}, stubDeps());
  const layer = doc.comps.flatMap((c) => c.layers).find((l) => l.kind === 'text') as TextLayer;
  const text = (layer.doc as { k: { text: string } }).k.text;
  assert.equal(text, 'a\rb\u0003c\rd\re');
  const breaks = (text.match(/[\r\u0003]/g) ?? []).length;
  assert.equal((layer as unknown as { place: { predicted: { lineCount: number } } }).place.predicted.lineCount, breaks + 1);
});

test('an image over 30,000 px is a placeholder with IMAGE_TOO_LARGE; an unknown scale mode is reported', async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'aeb-big-'));
  writeFileSync(path.join(dir, 'big.png'), pngHeader(32000, 2));
  writeFileSync(path.join(dir, 'ok.png'), pngHeader(4, 4));
  const big = node('RECTANGLE', 'Big', 100, 20, rot(0, 0, 0), { fills: [{ type: 'IMAGE', scaleMode: 'FILL', imageRef: 'big0001', blendMode: 'NORMAL' } as unknown as FPaint] });
  const odd = node('RECTANGLE', 'Odd', 40, 40, rot(0, 0, 40), { fills: [{ type: 'IMAGE', scaleMode: 'SQUISH', imageRef: 'ok0001', blendMode: 'NORMAL' } as unknown as FPaint] });
  const scene: FigmaScene = finishScene(frame([big, odd]));
  scene.images = { big0001: path.join(dir, 'big.png'), ok0001: path.join(dir, 'ok.png') };
  const doc = await importFigma(scene, { assetDir: path.join(dir, 'assets') }, stubDeps());
  assert.ok(codes(doc).includes('IMAGE_TOO_LARGE'), JSON.stringify(codes(doc)));
  assert.ok(!doc.assets.some((a) => a.w === 32000), 'the oversize image is not a footage source');
  assert.ok(doc.footage.some((f) => f.source.kind === 'placeholder'));
  assert.ok(codes(doc).includes('IMAGE_SCALE_MODE_UNKNOWN'));
});

test('an unknown blend mode is BLEND_UNKNOWN, a shadow blend mode is EFFECT_BLEND_DROPPED, two drop shadows are SHADOW_STACKED', async () => {
  const shadow = (blendMode: string, y: number) => ({ type: 'DROP_SHADOW', visible: true, color: { r: 0, g: 0, b: 0, a: 0.3 }, offset: { x: 0, y }, radius: 4, spread: 0, blendMode });
  const a = node('RECTANGLE', 'A', 40, 40, rot(0, 10, 10), { fills: [solid(1, 0, 0)], blendMode: 'FUTURE_MODE', effects: [shadow('MULTIPLY', 2), shadow('NORMAL', 6)] } as unknown as Partial<FNode>);
  const doc = await importFigma(finishScene(frame([a])), {}, stubDeps((await realPlan()) ?? {}));
  const c = codes(doc);
  assert.ok(c.includes('BLEND_UNKNOWN'), JSON.stringify(c));
  assert.ok(c.includes('EFFECT_BLEND_DROPPED'));
  assert.ok(c.includes('SHADOW_STACKED'));
  assert.equal(doc.report.filter((i) => i.code === 'EFFECT_BLEND_DROPPED').length, 1, 'the NORMAL shadow is not reported');
});

test('an MCP scene whose profile is LEGACY reports COLOR_PROFILE_ASSUMED and keeps LEGACY in SourceInfo', async () => {
  const scene = finishScene(frame([]));
  scene.access = 'mcp';
  scene.colorProfile = 'LEGACY';
  const doc = await importFigma(scene, {}, stubDeps());
  const it = doc.report.find((i) => i.code === 'COLOR_PROFILE_ASSUMED');
  assert.ok(it, JSON.stringify(codes(doc)));
  assert.match(it.message, /LEGACY/);
  assert.equal(doc.meta.source.kind === 'figma' ? doc.meta.source.colorProfile : null, 'LEGACY');
});

test('a clipping frame under 4 px is reported: AE builds its comp at the 4 x 4 minimum', async () => {
  const kid = node('RECTANGLE', 'Kid', 20, 20, rot(0, 0, 0), { fills: [solid(1, 0, 0)] });
  const tiny = node('FRAME', 'Tiny', 2, 2, rot(0, 30, 30), { fills: [], clipsContent: true, children: [kid] } as Partial<FNode>);
  const doc = await importFigma(finishScene(frame([tiny])), {}, stubDeps((await realPlan()) ?? {}));
  const it = doc.report.find((i) => i.code === 'CLIP_PRECOMP_MIN_SIZE');
  assert.ok(it, JSON.stringify(codes(doc)));
  assert.equal(it.level, 'loss');
});
