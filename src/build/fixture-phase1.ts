// The Phase 1 build fixture: one hand-built IR with every feature workflow 1 hands to src/build (section 13, Phase 1
// paragraph), as the importer and the planner would leave it: a main comp with a frame stroke helper, box and point text
// with styled runs and a missing face (Inter), a shared non-adjacent track matte, a guide group handle with children,
// every shape item kind (groups with a blend mode, rect, ellipse, polystar, static and keyed paths with a squircle block,
// fill, dashed stroke, radial and linear gradients, merge, trim, round corners, offset, repeater), compound and keyed
// masks, every typed effect kind plus a raw one, typed and raw layer styles, a clip precomp with a clip mask, CT off and a
// time remap, a nested isolation precomp, a component comp used by two instances, an image under a crop matte (exportScale
// 2), a JPEG cropped by a mask, a solid, an adjustment helper, a null, a hidden node, a separated position, a placeholder,
// a reference plate and the locked BG; comp and layer markers with durations, labels and parameters; folders, labels and
// human comments; an orphan comp; and the plan decisions the importer recorded. Used by phase1.test.ts.
import { crc32, deflateSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import type { AeirProject, BezierPath, Layer, PlanDecision, ShapeItem } from '../ir/types.ts';

type Rec = Record<string, unknown>;

const k = <T>(v: T): { k: T } => ({ k: v });
const ease = { easeOut: { x: 0.33, y: 0 } };
const easeIn = { easeIn: { x: 0.67, y: 1 } };
/** Two eased keys from a to b at frames t0 and t1. */
const keys = <T>(t0: number, a: T, t1: number, b: T): { keys: Rec[] } => ({ keys: [{ t: t0, v: a, ...ease }, { t: t1, v: b, ...easeIn }] });

export const cl = (n: number): string => `cl:01JBPH1A00000000000000${String(n).padStart(4, '0')}`;

/** An 8-bit RGBA PNG of a flat color. */
export function pngBytes(w: number, h: number, shade = 200): Buffer {
  const chunk = (type: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(data.length, 0);
    head.write(type, 4, 'latin1');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
    return Buffer.concat([head, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = Buffer.alloc(h * (1 + w * 4), shade);
  for (let y = 0; y < h; y++) raw[y * (1 + w * 4)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** The header of a baseline JPEG (SOI, APP0, SOF0 with the size, EOI): enough for the build's size sniffing. */
export function jpegBytes(w: number, h: number): Buffer {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 0xff, w >> 8, w & 0xff, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');

function layer(id: string, kind: string, name: string, extra: Rec = {}): Rec {
  return {
    id,
    kind,
    name,
    role: 'content',
    inPoint: 0,
    outPoint: 60,
    startTime: 0,
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: k([0, 0]), position: k([100, 100]), scale: k([100, 100]), rotation: k(0) },
    opacity: k(100),
    masks: [],
    effects: [],
    styles: [],
    markers: [],
    ...extra,
  };
}

const groupXf = (opacity: unknown = k(100)): Rec => ({ anchor: k([0, 0]), position: k([0, 0]), scale: k([100, 100]), rotation: k(0), skew: k(0), skewAxis: k(0), opacity });
const group = (id: string, name: string, items: Rec[], extra: Rec = {}): Rec => ({ kind: 'group', id, name, enabled: true, items, transform: groupXf(), ...extra });
const rect = (id: string, w: number, h: number, r = 0): Rec => ({ kind: 'rect', id, name: 'Rectangle Path 1', enabled: true, size: k([w, h]), position: k([w / 2, h / 2]), roundness: k(r), direction: 1, cornerRadii: [r, r, r, r] });
const fill = (id: string, rgb: number[], opacity = 100): Rec => ({ kind: 'fill', id, name: 'Fill 1', enabled: true, color: k(rgb), opacity: k(opacity), fillRule: 1 });
const stroke = (id: string, rgb: number[], width: number): Rec => ({ kind: 'stroke', id, name: 'Stroke 1', enabled: true, color: k(rgb), opacity: k(100), width: k(width), cap: 1, join: 1, miterLimit: 4 });
const shape = (id: string, name: string, items: Rec[], extra: Rec = {}): Rec => layer(id, 'shape', name, { contents: [group(`${id}#group`, name, items)], ...extra });

export const TRI: BezierPath = { closed: true, v: [[0, 0], [20, 0], [10, 15]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] };
const TRI2: BezierPath = { closed: true, v: [[0, 0], [30, 0], [15, 25]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] };
const square = (x: number, y: number, s: number): BezierPath => ({ closed: true, v: [[x, y], [x + s, y], [x + s, y + s], [x, y + s]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] });
const STOPS2 = { color: [{ pos: 0, mid: 0.5, rgb: [1, 0.5, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 0.5 }] };
const STOPS7 = {
  color: Array.from({ length: 7 }, (_, i) => ({ pos: i / 6, mid: 0.5, rgb: [i / 6, 1 - i / 6, 0.25] })),
  alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }],
};

export interface Phase1Fixture {
  doc: AeirProject;
  files: Record<string, Buffer>; // asset paths (relative to the asset root) -> bytes
}

export function phase1Fixture(): Phase1Fixture {
  const photo = pngBytes(400, 300, 180);
  const thumb = jpegBytes(64, 48);
  const plate = pngBytes(800, 600, 90);
  const files: Record<string, Buffer> = { 'img/photo@2x.png': photo, 'img/thumb.jpg': thumb, 'img/reference.png': plate, 'img/photo-copy.png': photo };

  const folders = [
    { id: cl(1), name: 'Card frame', label: 5, comment: 'Figma frame 1:1' },
    { id: cl(2), name: 'Precomps', parent: cl(1) },
    { id: cl(3), name: 'Footage', parent: cl(1) },
    { id: cl(4), name: 'Solids', parent: cl(1) },
    { id: cl(5), name: 'Reference', parent: cl(1) },
  ];
  const assets = [
    { id: cl(10), kind: 'image', path: 'img/photo@2x.png', sha256: sha(photo), mime: 'image/png', w: 400, h: 300, exportScale: 2 },
    { id: cl(11), kind: 'image', path: 'img/thumb.jpg', sha256: sha(thumb), mime: 'image/jpeg', w: 64, h: 48, exportScale: 1 },
    { id: cl(12), kind: 'image', path: 'img/reference.png', sha256: sha(plate), mime: 'image/png', w: 800, h: 600, exportScale: 2 },
    { id: cl(13), kind: 'image', path: 'img/photo-copy.png', sha256: sha(photo), mime: 'image/png', w: 400, h: 300, exportScale: 2 },
    { id: cl(14), kind: 'font', path: '/Users/someone/Library/Fonts/Inter.ttf', sha256: 'f'.repeat(64), mime: 'font/ttf' },
  ];
  const footage = [
    { id: cl(20), name: 'photo.png', folder: cl(3), label: 4, source: { kind: 'file', asset: cl(10), width: 400, height: 300, alpha: 'STRAIGHT' } },
    { id: cl(21), name: 'thumb.jpg', folder: cl(3), source: { kind: 'file', asset: cl(11), width: 64, height: 48, alpha: 'IGNORE' } },
    { id: cl(22), name: 'Card solid', folder: cl(4), source: { kind: 'solid', color: [0.2, 0.4, 0.6], width: 400, height: 300 } },
    { id: cl(23), name: 'Missing logo', folder: cl(3), source: { kind: 'placeholder', width: 50, height: 50 } },
    { id: cl(24), name: 'reference.png', folder: cl(5), source: { kind: 'file', asset: cl(12), width: 800, height: 600, alpha: 'STRAIGHT' } },
    { id: cl(25), name: 'photo copy.png', folder: cl(3), source: { kind: 'file', asset: cl(13), width: 400, height: 300, alpha: 'PREMULTIPLIED' } },
  ];
  const fonts = [
    { id: 'font:inter', family: 'Inter', style: 'Regular', weight: 400, italic: false, postScriptName: 'Inter-Regular',
      resolved: { file: '', faceIndex: 0, psName: 'Inter-Regular', stage: 'unresolved', candidates: ['Inter-Regular', 'Inter-Regular'], metrics: { upm: 2048, asc: 1984, desc: -494, lineGap: 0, capHeight: 1490, xHeight: 1118 } } },
    { id: 'font:inter-bold', family: 'Inter', style: 'Bold', weight: 700, italic: false, postScriptName: 'Inter-Bold' },
    { id: 'font:helvetica', family: 'Helvetica', style: 'Regular', weight: 400, italic: false, postScriptName: 'Helvetica',
      resolved: { file: '/System/Library/Fonts/Helvetica.ttc', faceIndex: 0, psName: 'Helvetica', stage: 'ps', candidates: ['Helvetica'], metrics: { upm: 2048, asc: 1577, desc: -471, lineGap: 0, capHeight: 1469, xHeight: 1071 } } },
  ];

  // ---- the shape kitchen sink, inside the guide group
  const kitchen = layer('fig:1:41', 'shape', 'Kitchen sink', {
    parent: 'fig:1:40',
    transform: { anchor: k([60, 40]), position: k([60, 40]), scale: k([100, 100]), rotation: k(0) },
    contents: [
      group('fig:1:41#group', 'Kitchen sink', [
        group('fig:1:41#inner', 'Inner', [rect('fig:1:41#rect', 40, 30, 6), fill('fig:1:41#ifill', [0, 1, 0])], { blend: 'MULTIPLY' }),
        { kind: 'ellipse', id: 'fig:1:41#ellipse', name: 'Ellipse Path 1', enabled: true, size: k([40, 40]), position: k([20, 20]), direction: 1 },
        { kind: 'polystar', id: 'fig:1:41#star', name: 'Polystar Path 1', enabled: true, star: true, points: k(5), position: k([0, 0]), rotation: k(0), outerRadius: k(30), innerRadius: k(15), outerRoundness: k(0), innerRoundness: k(0) },
        { kind: 'polystar', id: 'fig:1:41#poly', name: 'Polystar Path 2', enabled: false, star: false, points: k(6), position: k([10, 10]), rotation: k(30), outerRadius: k(12), outerRoundness: k(5) },
        { kind: 'path', id: 'fig:1:41#path', name: 'Path 1', enabled: true, direction: 1, path: k(TRI) },
        { kind: 'path', id: 'fig:1:41#tri-dup', name: 'Path 2', enabled: true, direction: 1, path: k(structuredClone(TRI)) },
        { kind: 'path', id: 'fig:1:41#morph', name: 'Path 3', enabled: true, direction: 1, path: keys(0, TRI, 30, TRI2) },
        {
          kind: 'path', id: 'fig:1:41#squircle', name: 'Path 4', enabled: true, direction: 1,
          path: k({ closed: true, v: [[0, 10], [10, 0], [50, 0], [60, 10], [60, 30], [50, 40], [10, 40], [0, 30]], i: [[0, 5.5], [-5.5, 0], [0, 0], [0, -5.5], [0, 0], [5.5, 0], [0, 0], [0, 0]], o: [[0, -5.5], [0, 0], [5.5, 0], [0, 0], [0, 5.5], [0, 0], [-5.5, 0], [0, 0]] }),
          squircle: { size: [60, 40], cornerRadii: [10, 10, 10, 10], smoothing: 0.6 },
        },
        { kind: 'merge', id: 'fig:1:41#merge', name: 'Merge Paths 1', enabled: true, mode: 2 },
        { kind: 'trim', id: 'fig:1:41#trim', name: 'Trim Paths 1', enabled: true, start: k(0), end: keys(0, 0, 45, 100), offset: k(0), multiple: 1 },
        { kind: 'roundCorners', id: 'fig:1:41#rc', name: 'Round Corners 1', enabled: true, radius: k(4) },
        { kind: 'offset', id: 'fig:1:41#offset', name: 'Offset Paths 1', enabled: true, amount: k(2), join: 2, miterLimit: 4 },
        {
          kind: 'repeater', id: 'fig:1:41#rep', name: 'Repeater 1', enabled: true, copies: k(3), offset: k(0), composite: 1,
          transform: { ...groupXf(), position: k([10, 0]), startOpacity: k(100), endOpacity: k(50) },
        },
        {
          kind: 'stroke', id: 'fig:1:41#stroke', name: 'Stroke 1', enabled: true, color: k([0, 0, 0]), opacity: k(100), width: k(2), cap: 2, join: 2, miterLimit: 4,
          dashes: [{ dash: k(8), gap: k(4) }, { dash: k(2), gap: k(4) }], dashOffset: k(3), blend: 'SCREEN',
        },
        { kind: 'gradientFill', id: 'fig:1:41#gfill', name: 'Gradient Fill 1', enabled: true, type: 'radial', start: k([30, 20]), end: k([60, 20]), highlightLength: k(10), highlightAngle: k(30), stops: STOPS2, opacity: keys(0, 0, 20, 80), fillRule: 1 },
        {
          kind: 'gradientStroke', id: 'fig:1:41#gstroke', name: 'Gradient Stroke 1', enabled: true, type: 'linear', start: k([0, 0]), end: k([60, 0]), stops: STOPS7, opacity: k(100),
          width: k(3), cap: 1, join: 1, miterLimit: 4,
        },
        fill('fig:1:41#fill', [1, 0, 0], 90),
      ]),
    ],
  });

  const masked = layer('fig:1:42', 'shape', 'Masked card', {
    parent: 'fig:1:40',
    transform: { anchor: k([50, 30]), position: k([170, 40]), scale: k([100, 100]), rotation: k(0) },
    contents: [group('fig:1:42#group', 'Masked card', [rect('fig:1:42#rect', 100, 60), stroke('fig:1:42#stroke', [0, 0, 0], 4), fill('fig:1:42#fill', [1, 1, 0])])],
    masks: [
      { id: 'fig:1:42#m0', name: 'Mask 1', mode: 'ADD', inverted: false, path: k(square(0, 0, 60)), opacity: k(100), feather: k([0, 0]), expansion: k(0), derivedFrom: 'fillGeometry' },
      { id: 'fig:1:42#m1', name: 'Mask 2', mode: 'SUBTRACT', inverted: false, path: k(square(20, 20, 20)), opacity: k(100), feather: k([0, 0]), expansion: k(0), derivedFrom: 'fillGeometry' },
      { id: 'fig:1:42#m2', name: 'Wipe', mode: 'INTERSECT', inverted: true, locked: true, path: keys(0, TRI, 30, TRI2), opacity: k(80), feather: k([2, 3]), expansion: k(1.5) },
    ],
  });

  const fx = layer('fig:1:43', 'shape', 'Effects card', {
    parent: 'fig:1:40',
    transform: { anchor: k([30, 30]), position: k([60, 120]), scale: k([100, 100]), rotation: k(0) },
    contents: [group('fig:1:43#group', 'Effects card', [rect('fig:1:43#rect', 60, 60, 8), fill('fig:1:43#fill', [0.9, 0.9, 0.9])])],
    effects: [
      { kind: 'dropShadow', name: 'Shadow', color: k([0, 0, 0]), opacity: keys(0, 0, 15, 0.25), direction: k(135), distance: k(4), softness: k(8), shadowOnly: false },
      { kind: 'gaussianBlur', blurriness: k(12), dimensions: 1, repeatEdge: true },
      { kind: 'fill', color: k([1, 0, 0]), opacity: k(0.5) },
      { kind: 'tint', black: k([0, 0, 0.2]), white: k([1, 1, 0.9]), amount: k(40) },
      { kind: 'setMatte', source: 'fig:1:30', channel: 4, invert: false },
      { kind: 'motionTile', outputWidth: k(200), outputHeight: k(200), tileCenter: k([30, 30]), tileWidth: k(100), tileHeight: k(100) },
      { kind: 'raw', matchName: 'ADBE 4ColorGradient', name: 'Four corners', params: [{ matchName: 'ADBE 4ColorGradient-0002', value: k([1, 0, 0, 1]) }] },
    ],
    styles: [
      { kind: 'dropShadow', color: [0, 0, 0], opacity: 0.3, angle: 120, distance: 6, size: 10, spread: 0 },
      { kind: 'innerShadow', color: [1, 1, 1], opacity: 0.5, angle: 90, distance: 2, size: 4, choke: 0 },
      { kind: 'raw', group: 'outerGlow/enabled', params: [{ matchName: 'outerGlow/opacity', value: 60 }, { matchName: 'outerGlow/blur', value: 12 }] },
    ],
  });

  const guide = shape('fig:1:40', '\u25bd Cards', [rect('fig:1:40#rect', 240, 180), fill('fig:1:40#fill', [1, 1, 1], 0)], {
    role: 'group',
    ae: { label: 5, shy: true, guide: true, locked: false, enabled: false },
    transform: { anchor: k([120, 90]), position: k([140, 120]), scale: keys(0, [90, 90], 20, [100, 100]), rotation: k(0) },
  });

  // ---- text
  const title = layer('fig:1:20', 'text', 'Title', {
    ae: { label: 2, shy: false, guide: false, locked: false, enabled: true, comment: 'copy: final\nreviewed by Pat' },
    transform: { anchor: k([0, -21.6]), position: k([200, 40]), scale: k([100, 100]), rotation: k(0) },
    pivot: 'firstBaseline',
    animators: [],
    doc: k({
      text: 'Inter title\rsecond line',
      font: 'font:inter',
      size: 24,
      fill: [0.1, 0.1, 0.1],
      tracking: 10,
      leading: 30,
      justification: 2,
      caps: 'NORMAL',
      spaceAfter: 4,
      box: { size: [300, 70], vAlign: 'TOP', firstBaselineFromTop: 13.4, autoFit: 'HEIGHT' },
      runs: [{ start: 0, end: 5, font: 'font:inter-bold' }, { start: 6, end: 11, fill: [1, 0, 0], size: 26 }],
    }),
    place: {
      target: { baseline: [200, 40] },
      boxTopLeft: [50, 26.6],
      predicted: { firstBaselineFromTop: 13.4, lineCount: 2, aeFirstBaselineFromTop: 17.3, lineHeightPx: 30, contentHeight: 60, boxSafetyPx: 0 },
      hardWrapped: false,
    },
    markers: [{ t: 12, comment: 'title in', duration: 18, label: 2, params: { cue: 'intro', expression: 'not code' } }],
  });
  const caption = layer('fig:1:21', 'text', 'Caption', {
    ae: { label: 2, shy: false, guide: false, locked: false, enabled: true },
    transform: { anchor: k([0, 0]), position: k([380, 290]), scale: k([100, 100]), rotation: k(0) },
    pivot: 'firstBaseline',
    animators: [],
    doc: {
      keys: [
        { t: 0, v: { text: 'Caption one', font: 'font:helvetica', size: 12, fill: [0.3, 0.3, 0.3], tracking: 0, leading: 14.4, justification: 1, runs: [] }, hold: true },
        { t: 30, v: { text: 'Caption two', font: 'font:helvetica', size: 12, fill: [0.3, 0.3, 0.3], stroke: { color: [1, 1, 1], width: 1, overFill: false }, tracking: 0, leading: 14.4, justification: 1, runs: [] }, hold: true },
      ],
    },
    place: { target: { baseline: [380, 290] }, predicted: { firstBaselineFromTop: 10.3, lineCount: 1, aeFirstBaselineFromTop: 8.6, lineHeightPx: 14.4, contentHeight: 14.4, boxSafetyPx: 0 }, hardWrapped: false },
  });

  // ---- footage
  const photoCrop = shape('fig:1:51', '\u00bb photo crop', [rect('fig:1:51#rect', 200, 150, 12), fill('fig:1:51#fill', [1, 1, 1])], {
    role: 'matte',
    helperOf: 'fig:1:50',
    ae: { label: 3, shy: true, guide: false, locked: false, enabled: true },
    transform: { anchor: k([100, 75]), position: k([300, 180]), scale: k([100, 100]), rotation: k(0) },
  });
  const photoLayer = layer('fig:1:50', 'footage', 'photo', {
    footage: cl(20),
    ae: { label: 4, shy: false, guide: false, locked: false, enabled: true },
    transform: { anchor: k([200, 150]), position: keys(0, [280, 180], 59, [320, 180]), scale: k([50, 50]), rotation: k(0) },
    opacity: k(50),
    matte: { source: 'fig:1:51', type: 'ALPHA' },
    crop: { mode: 'FILL', placement: [0.5, 0, 0, 0.5, 0, 0], by: 'matte', matteLayer: 'fig:1:51' },
  });
  const thumbLayer = layer('fig:1:52', 'footage', 'thumb', {
    footage: cl(21),
    ae: { label: 4, shy: false, guide: false, locked: false, enabled: true },
    transform: { anchor: k([32, 24]), position: k([40, 260]), scale: k([100, 100]), rotation: k(0) },
    crop: { mode: 'FIT', placement: [1, 0, 0, 1, 0, 0], by: 'mask', maskPath: square(4, 4, 40) },
  });
  const photoCopy = layer('fig:1:53', 'footage', 'photo copy', {
    footage: cl(25),
    ae: { label: 4, shy: false, guide: false, locked: false, enabled: true },
    transform: { anchor: k([200, 150]), position: k([200, 150]), scale: k([25, 25]), rotation: k(15) },
    blend: 'SCREEN',
  });

  // ---- the matte set, the null, hidden and separated layers
  const matte = shape('fig:1:30', '\u25a8 Mask', [{ kind: 'ellipse', id: 'fig:1:30#ellipse', name: 'Ellipse Path 1', enabled: true, size: k([120, 120]), position: k([60, 60]), direction: 1 }, fill('fig:1:30#fill', [1, 1, 1])], {
    role: 'matte',
    ae: { label: 3, shy: true, guide: false, locked: false, enabled: true },
    transform: { anchor: k([60, 60]), position: k([90, 200]), scale: k([100, 100]), rotation: k(0) },
  });
  const maskedA = shape('fig:1:31', 'Masked A', [rect('fig:1:31#rect', 80, 80), fill('fig:1:31#fill', [1, 0, 0])], { matte: { source: 'fig:1:30', type: 'ALPHA' }, transform: { anchor: k([40, 40]), position: k([80, 190]), scale: k([100, 100]), rotation: k(0) } });
  const controller = layer(cl(40), 'null', 'Controller', { ae: { label: 6, shy: false, guide: false, locked: false, enabled: true }, createdBy: { stage: 'motion', script: 'motion/card.ts' } });
  const maskedB = shape('fig:1:32', 'Masked B', [rect('fig:1:32#rect', 80, 80), fill('fig:1:32#fill', [0, 0, 1])], { matte: { source: 'fig:1:30', type: 'LUMA' }, transform: { anchor: k([40, 40]), position: k([110, 210]), scale: k([100, 100]), rotation: k(0) } });
  const hidden = shape('fig:1:33', 'Hidden note', [rect('fig:1:33#rect', 10, 10), fill('fig:1:33#fill', [0, 0, 0])], { ae: { label: 16, shy: true, guide: false, locked: false, enabled: false } });
  const slider = shape('fig:1:34', 'Slider', [rect('fig:1:34#rect', 20, 20), fill('fig:1:34#fill', [0.5, 0.5, 0.5])], {
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true, dimensionsSeparated: true },
    transform: { anchor: k([10, 10]), position: { separated: true, x: keys(0, 20, 40, 380), y: k(280) }, scale: k([100, 100]), rotation: k(0) },
    inPoint: 5,
    outPoint: 55,
  });

  // ---- precomps
  const clipLayer = layer('fig:1:10', 'precomp', 'Clip frame', {
    comp: 'fig:1:10',
    ae: { label: 15, shy: false, guide: false, locked: false, enabled: true, collapse: false },
    transform: { anchor: k([100, 60]), position: k([300, 80]), scale: k([100, 100]), rotation: k(0) },
    masks: [{ id: 'fig:1:10#clip', name: 'Clip', mode: 'ADD', inverted: false, path: k(square(0, 0, 120)), opacity: k(100), feather: k([0, 0]), expansion: k(0), derivedFrom: 'clip' }],
    timeRemap: { keys: [{ t: 0, v: 0 }, { t: 59, v: 30 }] },
  });
  const instance1 = layer('fig:1:60', 'precomp', 'Button', { comp: 'fig:1:61', ae: { label: 15, shy: false, guide: false, locked: false, enabled: true }, transform: { anchor: k([60, 20]), position: k([80, 30]), scale: k([100, 100]), rotation: k(0) } });
  const instance2 = layer('fig:1:62', 'precomp', 'Button (2)', { comp: 'fig:1:61', opacity: k(50), ae: { label: 15, shy: false, guide: false, locked: false, enabled: true }, transform: { anchor: k([60, 20]), position: k([80, 80]), scale: k([100, 100]), rotation: k(0) } });

  const solidLayer = layer('fig:1:70', 'solid', 'Card solid', { footage: cl(22), ae: { label: 8, shy: false, guide: false, locked: false, enabled: true }, opacity: k(30), transform: { anchor: k([200, 150]), position: k([200, 150]), scale: k([100, 100]), rotation: k(0) } });
  const blur = layer('fig:1:71', 'adjustment', '\u00bb Effects card blur', {
    footage: cl(22),
    role: 'bgblur',
    helperOf: 'fig:1:43',
    parent: 'fig:1:40',
    ae: { label: 6, shy: true, guide: false, locked: false, enabled: true },
    effects: [{ kind: 'gaussianBlur', blurriness: k(8), dimensions: 1, repeatEdge: true }],
    markers: [{ t: 0, comment: 'needs-human: background blur approximates Figma' }],
  });
  const placeholder = layer('fig:1:72', 'footage', 'Logo', { footage: cl(23), ae: { label: 4, shy: false, guide: false, locked: false, enabled: true } });
  const reference = layer(cl(41), 'footage', '\u2327 Card frame', {
    footage: cl(24),
    role: 'reference',
    ae: { label: 16, shy: true, guide: true, locked: true, enabled: true },
    opacity: k(50),
    transform: { anchor: k([400, 300]), position: k([200, 150]), scale: k([50, 50]), rotation: k(0) },
  });
  const frameStroke = shape(cl(42), '\u00bb Card frame stroke', [rect(`${cl(42)}#rect`, 400, 300), stroke(`${cl(42)}#stroke`, [0.2, 0.2, 0.2], 2)], {
    role: 'framestroke',
    ae: { label: 6, shy: false, guide: false, locked: false, enabled: true },
    transform: { anchor: k([200, 150]), position: k([200, 150]), scale: k([100, 100]), rotation: k(0) },
  });
  const bg = shape(cl(43), '\u25a0 BG', [rect(`${cl(43)}#rect`, 400, 300), fill(`${cl(43)}#fill`, [0.96, 0.96, 0.96])], {
    role: 'bg',
    ae: { label: 16, shy: false, guide: false, locked: true, enabled: true },
    transform: { anchor: k([200, 150]), position: k([200, 150]), scale: k([100, 100]), rotation: k(0) },
  });

  const main = {
    id: 'fig:1:1', name: 'Card frame', folder: cl(1), comment: 'fileKey PHASE1BUILD', label: 15, width: 400, height: 300, fps: 30, durationFrames: 60, bgColor: [0.96, 0.96, 0.96], workArea: [0, 60], hideShyLayers: true,
    markers: [{ t: 10, comment: 'intro', duration: 20, label: 2 }, { t: 45, comment: 'outro', params: { beat: '4' } }],
    layers: [frameStroke, title, caption, matte, maskedA, controller, maskedB, guide, kitchen, masked, fx, blur, clipLayer, instance1, instance2, photoCrop, photoLayer, thumbLayer, photoCopy, solidLayer, hidden, slider, placeholder, bg, reference],
  };

  // the clip frame: a nested isolation precomp, a gradient shape and its bg
  const innerLayer = layer('fig:1:12', 'precomp', 'Inner group', {
    comp: 'fig:1:15',
    ae: { label: 15, shy: false, guide: false, locked: false, enabled: true, collapse: false },
    opacity: keys(0, 100, 30, 60),
    transform: { anchor: k([40, 40]), position: k([60, 60]), scale: k([100, 100]), rotation: k(0) },
  });
  const clipComp = {
    id: 'fig:1:10', name: 'Clip frame', folder: cl(2), width: 200, height: 120, fps: 30, durationFrames: 60, bgColor: [1, 1, 1], hideShyLayers: true, markers: [],
    layers: [
      innerLayer,
      shape('fig:1:11', 'Gradient pill', [rect('fig:1:11#rect', 120, 40, 20), { kind: 'gradientFill', id: 'fig:1:11#gfill', name: 'Gradient Fill 1', enabled: true, type: 'linear', start: k([0, 20]), end: k([120, 20]), stops: structuredClone(STOPS2), opacity: k(100), fillRule: 1 }], {
        transform: { anchor: k([60, 20]), position: k([100, 90]), scale: k([100, 100]), rotation: k(0) },
      }),
      shape(cl(44), 'Clip frame bg', [rect(`${cl(44)}#rect`, 200, 120), fill(`${cl(44)}#fill`, [1, 1, 1])], { role: 'bg', ae: { label: 16, shy: false, guide: false, locked: false, enabled: true }, transform: { anchor: k([100, 60]), position: k([100, 60]), scale: k([100, 100]), rotation: k(0) } }),
    ],
  };
  const innerComp = {
    id: 'fig:1:15', name: 'Inner group', folder: cl(2), width: 80, height: 80, fps: 30, durationFrames: 60, bgColor: [1, 1, 1], hideShyLayers: true, markers: [],
    layers: [
      shape('fig:1:16', 'Ellipse', [
        group('fig:1:16#ellipse-group', 'Elliptical gradient', [
          { kind: 'ellipse', id: 'fig:1:16#ellipse', name: 'Ellipse Path 1', enabled: true, size: k([80, 40]), position: k([40, 40]), direction: 1 },
          { kind: 'gradientFill', id: 'fig:1:16#gfill', name: 'Gradient Fill 1', enabled: true, type: 'radial', start: k([40, 40]), end: k([80, 40]), stops: STOPS7, opacity: k(100), fillRule: 2 },
        ], { transform: { ...groupXf(), anchor: k([40, 40]), position: k([40, 40]), rotation: k(30), scale: k([100, 50]) } }),
      ], { transform: { anchor: k([40, 40]), position: k([40, 40]), scale: k([100, 100]), rotation: k(0) } }),
    ],
  };
  const buttonComp = {
    id: 'fig:1:61', name: 'Button', folder: cl(2), comment: 'componentId 9:1', width: 120, height: 40, fps: 30, durationFrames: 60, bgColor: [1, 1, 1], hideShyLayers: true, markers: [],
    layers: [
      layer('fig:1:63', 'text', 'Label', {
        ae: { label: 2, shy: false, guide: false, locked: false, enabled: true },
        transform: { anchor: k([0, 0]), position: k([60, 26]), scale: k([100, 100]), rotation: k(0) },
        pivot: 'firstBaseline',
        animators: [],
        doc: k({ text: 'Go', font: 'font:inter-bold', size: 16, fill: [1, 1, 1], tracking: 0, leading: 19.2, justification: 2, runs: [] }),
        place: { target: { baseline: [60, 26] }, predicted: { firstBaselineFromTop: 15, lineCount: 1, aeFirstBaselineFromTop: 11.6, lineHeightPx: 19.2, contentHeight: 19.2, boxSafetyPx: 0 }, hardWrapped: false },
      }),
      shape('fig:1:64', 'Button bg', [rect('fig:1:64#rect', 120, 40, 8), fill('fig:1:64#fill', [0.2, 0.3, 0.9])], { transform: { anchor: k([60, 20]), position: k([60, 20]), scale: k([100, 100]), rotation: k(0) } }),
    ],
  };
  const orphan = { id: cl(50), name: 'Unused comp', width: 100, height: 100, fps: 30, durationFrames: 30, bgColor: [0, 0, 0], hideShyLayers: true, markers: [], layers: [layer(cl(51), 'null', 'Orphan null')] };

  const decision = (kind: string, target: string, reason: string, params: Rec): PlanDecision => ({ id: createHash('sha256').update(kind + target + JSON.stringify(params)).digest('hex'), kind, target, reason, params }) as unknown as PlanDecision;
  const plan: PlanDecision[] = [
    decision('clipPrecomp', 'fig:1:10', 'CLIP_PRECOMP', { size: [200, 120], anchor: [100, 60], position: [300, 80], derivedFrom: 'clip' }),
    decision('precomp', 'fig:1:12', 'GROUP_OPACITY_PRECOMP', { size: [80, 80], anchor: [40, 40], offset: [20, 20], ct: false, members: ['fig:1:16'] }),
    decision('ctOff', 'fig:1:10', 'CT_FORCED_OFF', { reason: 'clip' }),
    decision('ctOff', 'fig:1:12', 'CT_FORCED_OFF', { reason: 'opacity' }),
    decision('guide', 'fig:1:40', 'GROUP_GUIDE', { name: '\u25bd Cards', rect: [0, 0, 240, 180] }),
    decision('matte', 'fig:1:30', 'MATTE_PRECOMP', { source: 'fig:1:30', consumers: ['fig:1:31', 'fig:1:32'], type: 'ALPHA' }),
    decision('crop', 'fig:1:50', 'CROP_MOVES_WITH_LAYER', { by: 'matte', placement: [0.5, 0, 0, 0.5, 0, 0], matteLayer: 'fig:1:51' }),
    decision('crop', 'fig:1:52', 'CROP_MOVES_WITH_LAYER', { by: 'mask', placement: [1, 0, 0, 1, 0, 0] }),
    decision('helperBundle', 'fig:1:43', 'HELPER_BUNDLE', { primary: 'fig:1:43', helpers: ['fig:1:71'] }),
  ];

  const doc = {
    aeir: 1,
    id: cl(99),
    meta: {
      name: 'Phase1 card',
      generator: 'aebridge src/build Phase 1 fixture',
      created: '2026-10-28T00:00:00.000Z',
      pixelScale: 1,
      source: { kind: 'figma', fileKey: 'PHASE1BUILD', version: '7', nodeIds: ['1:1'], access: 'mcp', transformSpace: 'parent', colorProfile: 'SRGB' },
      aeTarget: '26.5',
    },
    folders,
    footage,
    comps: [main, clipComp, buttonComp, orphan, innerComp],
    fonts,
    assets,
    calibration: { file: 'calibration.json', sha256: '0'.repeat(64), assumed: ['effects.blurMultiplier@26.5-mac'] },
    plan,
    report: [],
  };
  return { doc: doc as unknown as AeirProject, files };
}

/** Every layer of a document, with its comp id. */
export function allLayers(doc: AeirProject): { comp: string; layer: Layer }[] {
  return doc.comps.flatMap((c) => c.layers.map((layer) => ({ comp: c.id, layer })));
}

/** Every shape item of a layer, depth first. */
export function allItems(items: ShapeItem[]): ShapeItem[] {
  const out: ShapeItem[] = [];
  const stack = [...items].reverse();
  while (stack.length) {
    const it = stack.pop() as ShapeItem;
    out.push(it);
    if (it.kind === 'group') stack.push(...[...it.items].reverse());
  }
  return out;
}
