// Small units: the SVG path parser, gradient handle recovery from a Plugin gradientTransform, the instance id grammar and swap
// detection, deterministic ids, image sniffing, and the DumpNode to REST translation of paints and text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isClId } from '../ir/ids.ts';
import type { AebDump, DumpNode } from '../ir/types.ts';
import { parsePath, signedArea, flatten, transformPath } from './geometry.ts';
import { handlesFromTransform, invert3 } from './gradient-handles.ts';
import { detClId, instanceChildId, parseInstanceId, swappedChildren } from './ids.ts';
import { imageSize, sniffMime } from './image-info.ts';
import { normalize, translatePaint } from './normalize.ts';
import type { FNode } from './types.ts';

test('parsePath: M L C Q Z H V, relative commands, subpaths, the closing duplicate folded into the first vertex', () => {
  const [a, b] = parsePath('M0 10C0 4.477 4.477 0 10 0L20 0Q30 0 30 10L0 10Z m5 5 h10 v10 z');
  assert.equal(a?.closed, true);
  assert.deepEqual(a?.v, [[0, 10], [10, 0], [20, 0], [30, 10]]);
  assert.deepEqual(a?.o[0], [0, -5.523]);
  assert.deepEqual(a?.i[1], [-5.523, 0]);
  // the quadratic becomes a cubic with 2/3 handles
  assert.ok(Math.abs((a?.o[2] as number[])[0] as number - 20 / 3) < 1e-9);
  assert.equal(b?.closed, true);
  assert.deepEqual(b?.v, [[5, 15], [15, 15], [15, 25]]);
  const open = parsePath('M0 0L10 0');
  assert.equal(open[0]?.closed, false);
});

test('transformPath and signed area: a clockwise square (y down) has positive area; a flip negates it', () => {
  const sq = parsePath('M0 0L10 0L10 10L0 10Z')[0] as NonNullable<ReturnType<typeof parsePath>[0]>;
  assert.equal(signedArea(flatten(sq)), 100);
  assert.equal(signedArea(flatten(transformPath(sq, [[-1, 0, 0], [0, 1, 0]]))), -100);
});

test('gradient handles from a Plugin gradientTransform (penpot inversion): identity, scale, singular', () => {
  assert.deepEqual(handlesFromTransform([[1, 0, 0], [0, 1, 0]], 'GRADIENT_LINEAR'), [{ x: 0, y: 0.5 }, { x: 1, y: 0.5 }, { x: 0, y: 1 }]);
  // a gradient that runs top to bottom: gradient x = node y
  const vertical = handlesFromTransform([[0, 1, 0], [-1, 0, 1]], 'GRADIENT_LINEAR');
  assert.deepEqual(vertical.slice(0, 2).map((p) => [Math.round(p.x * 1e9) / 1e9, Math.round(p.y * 1e9) / 1e9]), [[0.5, 0], [0.5, 1]]);
  const radial = handlesFromTransform([[2, 0, -0.5], [0, 2, -0.5]], 'GRADIENT_RADIAL');
  assert.deepEqual(radial[0], { x: 0.5, y: 0.5 });
  assert.deepEqual(radial[1], { x: 0.75, y: 0.5 });
  assert.deepEqual(handlesFromTransform([[0, 0, 0], [0, 0, 0]], 'GRADIENT_LINEAR'), [{ x: 0, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }]);
  assert.equal(invert3([[1, 2, 3], [2, 4, 6], [0, 0, 1]]), null);
});

test('instance ids: parse, build, and swap detection', () => {
  assert.deepEqual(parseInstanceId('I12:3;4:5;6:7'), { instance: '12:3', path: ['4:5', '6:7'] });
  assert.deepEqual(parseInstanceId('12:3'), { instance: null, path: [] });
  assert.equal(instanceChildId('12:3', '4:5'), 'I12:3;4:5');
  assert.equal(instanceChildId('I12:3;4:5', 'I9:9;6:7'), 'I12:3;4:5;9:9;6:7');
  assert.deepEqual(swappedChildren('12:3', ['I12:3;4:5', 'I99:1;4:6', '7:7']), ['I99:1;4:6', '7:7']);
});

test('deterministic cl: ids match the ULID grammar and are stable', () => {
  const a = detClId('file|1:2|bg');
  assert.ok(isClId(a), a);
  assert.equal(a, detClId('file|1:2|bg'));
  assert.notEqual(a, detClId('file|1:2|stroke'));
});

test('image sniffing and header sizes (PNG, GIF, JPEG)', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452000000400000002008060000001234', 'hex');
  assert.equal(sniffMime(png), 'image/png');
  assert.deepEqual(imageSize(png), { w: 64, h: 32 });
  const gif = Buffer.from('474946383961' + '0a00' + '0500' + '0000', 'hex');
  assert.deepEqual(imageSize(gif), { w: 10, h: 5 });
  const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000' + 'ffc0001108' + '0030' + '0040' + '03012200021101031101', 'hex');
  assert.equal(sniffMime(jpeg), 'image/jpeg');
  assert.deepEqual(imageSize(jpeg), { w: 64, h: 48 });
  assert.equal(sniffMime(Buffer.from('hello')), 'application/octet-stream');
});

test('Plugin paints translate to REST: solid alpha, gradient handles, image hash and CROP', () => {
  assert.deepEqual(translatePaint({ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 0.5 })?.color, { r: 1, g: 0, b: 0, a: 1 });
  const g = translatePaint({ type: 'GRADIENT_LINEAR', gradientTransform: [[1, 0, 0], [0, 1, 0]], gradientStops: [] });
  assert.deepEqual(g?.gradientHandlePositions?.[1], { x: 1, y: 0.5 });
  const im = translatePaint({ type: 'IMAGE', imageHash: 'abc', scaleMode: 'CROP', imageTransform: [[1, 0, 0], [0, 1, 0]] });
  assert.equal(im?.imageRef, 'abc');
  assert.equal(im?.scaleMode, 'STRETCH');
});

test('a dumped TEXT node becomes REST text: style, per-character overrides, list markers, the clone measurement', () => {
  const base = { aebDump: 1 as const, extractor: 'aeb-extract 2.0', fileKey: 'TWINFILE0001', planHash: 'aa', warnings: [] as string[] };
  const seg = (start: number, end: number, family: string, style: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
    start,
    end,
    characters: 'x',
    fontName: { family, style },
    fontSize: 16,
    fontWeight: style === 'Bold' ? 700 : 400,
    fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true }],
    letterSpacing: { unit: 'PERCENT', value: 5 },
    lineHeight: { unit: 'PIXELS', value: 24 },
    textCase: 'ORIGINAL',
    textDecoration: 'NONE',
    listOptions: { type: 'UNORDERED' },
    indentation: 1,
    ...extra,
  });
  const text: DumpNode = {
    id: '1:3',
    name: 'T',
    type: 'TEXT',
    visible: true,
    locked: false,
    parentId: '1:2',
    childIds: [],
    absoluteTransform: [[1, 0, 10], [0, 1, 20]],
    size: [200, 48],
    absoluteBoundingBox: { x: 10, y: 20, width: 200, height: 48 },
    opacity: 1,
    blendMode: 'PASS_THROUGH',
    isMask: false,
    relativeTransform: [[1, 0, 10], [0, 1, 20]],
    fills: [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1 }],
    text: {
      characters: 'Hello world',
      fontName: { family: 'Inter', style: 'Regular' },
      fontSize: 16,
      lineHeight: { unit: 'PIXELS', value: 24 },
      letterSpacing: { unit: 'PERCENT', value: 5 },
      paragraphSpacing: 0,
      textAlignHorizontal: 'LEFT',
      textAlignVertical: 'TOP',
      textAutoResize: 'HEIGHT',
      textCase: 'ORIGINAL',
      textDecoration: 'NONE',
      measured: { firstBaselineFromTop: 17, aeAscent: 12, lineHeightPx: 24, contentHeight: 48 },
      segments: [seg(0, 6, 'Inter', 'Regular'), seg(6, 11, 'Inter', 'Bold')] as never,
    },
  };
  const frame: DumpNode = { ...text, id: '1:2', name: 'F', type: 'FRAME', parentId: null, childIds: ['1:3'], absoluteTransform: [[1, 0, 0], [0, 1, 0]], relativeTransform: [[1, 0, 0], [0, 1, 0]], size: [400, 300], absoluteBoundingBox: { x: 0, y: 0, width: 400, height: 300 } };
  delete frame.text;
  const replies: AebDump[] = [
    { ...base, op: 'plan', fileName: 'f', documentColorProfile: 'DISPLAY_P3', transformSpace: 'absolute', roots: [{ id: '1:2', name: 'F', type: 'FRAME', topLevel: [{ id: '1:3', name: 'T', type: 'TEXT', nodeCount: 1, textCount: 1, imageHashes: [], estChars: 10 }] }], imageHashes: [], args: { maxChars: 500000, imageMaxBytes: 2000000, rasterIds: [], rasterScale: 2, includeHidden: true, measureText: true } },
    { ...base, op: 'nodes', ids: ['1:3'], nodes: [frame, text], chars: 100 },
  ];
  const scene = normalize(replies);
  assert.equal(scene.colorProfile, 'DISPLAY_P3');
  const t = ((scene.nodes[0] as unknown as FNode).children as FNode[])[0] as FNode;
  assert.equal(t.characters, 'Hello world');
  assert.equal(t.style?.fontFamily, 'Inter');
  assert.equal(t.style?.lineHeightPx, 24);
  assert.equal(t.style?.letterSpacing, 0.8);
  assert.deepEqual(t.characterStyleOverrides, [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  assert.equal(t.styleOverrideTable?.['1']?.fontStyle, 'Bold');
  assert.deepEqual(t.lineTypes, ['UNORDERED']);
  assert.equal(t.aebMeasured?.firstBaselineFromTop, 17);
  assert.deepEqual(t.relativeTransform, [[1, 0, 10], [0, 1, 20]]);
});
