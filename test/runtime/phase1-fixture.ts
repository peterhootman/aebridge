// The Phase 1 runtime fixture: one Figma-like frame with every layer kind workflow 1 produces (a shared track matte,
// an image under a crop matte, a missing image, a mask-cropped image, a solid and an adjustment layer sharing one solid
// item, a shape layer with every generator and operator, a gradient fill, effects and layer styles, a precomp with a
// gradient stroke, a guide group handle with a child, a null, a text layer whose face is missing and a locked BG).
// An IR as the importer and planner would hand it to src/build (ids per src/ir/ids.ts), used by phase1.test.ts.

type AnyRec = Record<string, any>;

const k = <T>(v: T): { k: T } => ({ k: v });
export const SHA_HERO = 'a1'.repeat(32);
export const SHA_GONE = 'b2'.repeat(32);
export const SHA_CROP = 'c3'.repeat(32);

function layer(id: string, kind: string, name: string, extra: AnyRec = {}): AnyRec {
  return {
    id, kind, name, role: 'content', inPoint: 0, outPoint: 60, startTime: 0,
    ae: { label: 8, shy: false, guide: false, locked: false, enabled: true },
    blend: 'NORMAL',
    transform: { anchor: k([0, 0]), position: k([100, 100]), scale: k([100, 100]), rotation: k(0) },
    opacity: k(100), masks: [], effects: [], styles: [], markers: [],
    ...extra,
  };
}

const rect = (id: string, w: number, h: number): AnyRec => ({ kind: 'rect', id, name: 'Rectangle Path 1', enabled: true, size: k([w, h]), position: k([w / 2, h / 2]), roundness: k(0), direction: 1 });
const fill = (id: string, rgb: number[]): AnyRec => ({ kind: 'fill', id, name: 'Fill 1', enabled: true, color: k(rgb), opacity: k(100), fillRule: 1 });
const xf = (opacity = 100): AnyRec => ({ anchor: k([0, 0]), position: k([0, 0]), scale: k([100, 100]), rotation: k(0), skew: k(0), skewAxis: k(0), opacity: k(opacity) });
const group = (id: string, name: string, items: AnyRec[], opacity = 100): AnyRec => ({ kind: 'group', id, name, enabled: true, items, transform: xf(opacity) });
const shapeLayer = (id: string, name: string, items: AnyRec[], extra: AnyRec = {}): AnyRec => layer(id, 'shape', name, { contents: [group(id + ':g', name, items)], ...extra });
const STOPS = { color: [{ pos: 1, mid: 0.5, rgb: [0, 0, 1] }, { pos: 0, mid: 0.5, rgb: [1, 0.5, 0] }], alpha: [{ pos: 0, mid: 0.5, a: 0.5 }, { pos: 1, mid: 0.5, a: 1 }] };
const tri = { closed: true, v: [[0, 0], [20, 0], [10, 15]], i: [[0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0]] };

export function phase1Fixture(): AnyRec {
  const gfill = { kind: 'gradientFill', id: 'gf1', name: 'Gradient Fill 1', enabled: true, type: 'radial', start: k([0, 0]), end: k([50, 0]), highlightLength: k(10), highlightAngle: k(30), stops: STOPS, opacity: k(80), fillRule: 1 };
  const gstroke = { kind: 'gradientStroke', id: 'gs1', name: 'Gradient Stroke 1', enabled: true, type: 'linear', start: k([0, 0]), end: k([80, 0]), stops: STOPS, opacity: k(100), width: k(4), cap: 2, join: 2, miterLimit: 4 };
  const shapes = shapeLayer('fig:1:60', 'Shapes', [
    rect('r60', 120, 80),
    { kind: 'ellipse', id: 'e60', name: 'Ellipse Path 1', enabled: true, size: k([40, 40]), position: k([20, 20]), direction: 1 },
    { kind: 'polystar', id: 'p60', name: 'Polystar Path 1', enabled: true, star: true, points: k(5), position: k([0, 0]), rotation: k(0), outerRadius: k(30), innerRadius: k(15), outerRoundness: k(0), innerRoundness: k(0) },
    { kind: 'path', id: 'path60', name: 'Path 1', enabled: true, direction: 1, path: k(tri) },
    { kind: 'merge', id: 'm60', name: 'Merge Paths 1', enabled: true, mode: 2 },
    { kind: 'trim', id: 't60', name: 'Trim Paths 1', enabled: true, start: k(0), end: k(50), offset: k(0), multiple: 1 },
    { kind: 'roundCorners', id: 'rc60', name: 'Round Corners 1', enabled: true, radius: k(8) },
    { kind: 'offset', id: 'o60', name: 'Offset Paths 1', enabled: true, amount: k(2), join: 1, miterLimit: 4 },
    { kind: 'repeater', id: 'rep60', name: 'Repeater 1', enabled: true, copies: k(3), offset: k(0), composite: 1, transform: { ...xf(), position: k([10, 0]), startOpacity: k(100), endOpacity: k(50) } },
    { kind: 'stroke', id: 's60', name: 'Stroke 1', enabled: true, color: k([0, 0, 0]), opacity: k(100), width: k(2), cap: 1, join: 1, miterLimit: 4 },
    gfill,
  ], {
    parent: 'fig:1:81',
    effects: [
      { kind: 'dropShadow', color: k([0, 0, 0]), opacity: k(0.25), direction: k(135), distance: k(4), softness: k(8) },
      { kind: 'motionTile', outputWidth: k(200), outputHeight: k(200), tileCenter: k([100, 100]), tileWidth: k(50), tileHeight: k(50) },
      { kind: 'setMatte', source: 'fig:1:31', channel: 4, invert: true },
      { kind: 'raw', matchName: 'ADBE 4ColorGradient', params: [{ matchName: 'ADBE 4ColorGradient-0002', value: k([1, 0, 0, 1]) }] },
    ],
    styles: [
      { kind: 'dropShadow', color: [0, 0, 0], opacity: 0.3, angle: 120, distance: 6, size: 10, spread: 0 },
      { kind: 'innerShadow', color: [1, 1, 1], opacity: 0.5, angle: 90, distance: 2, size: 4, choke: 0 },
    ],
  });
  shapes['contents'][0]['transform']['opacity'] = k(60);
  const text = layer('fig:1:20', 'text', 'Title', {
    ae: { label: 2, shy: false, guide: false, locked: false, enabled: true },
    transform: { anchor: k([0, 0]), position: k([40, 60]), scale: k([100, 100]), rotation: k(0) },
    doc: k({ text: 'Inter title', font: 'font:inter', size: 24, fill: [0, 0, 0], tracking: 0, leading: 30, justification: 0, runs: [{ start: 0, end: 5, font: 'font:inter-bold' }] }),
    animators: [], pivot: 'firstBaseline',
  });
  const mask = { id: 'mk43', name: 'Mask 1', mode: 'SUBTRACT', inverted: true, path: k(tri), opacity: k(80), feather: k([2, 2]), expansion: k(1) };
  return {
    aeir: 1, id: 'phase1', report: [], plan: [],
    meta: { name: 'Phase1', generator: 'test', created: '2026-10-28T00:00:00Z', pixelScale: 1, source: { kind: 'figma', fileKey: 'PHASE1', version: '1', nodeIds: ['1:1'], access: 'mcp', transformSpace: 'parent' } },
    calibration: { file: 'calibration.json', sha256: '0', assumed: [] },
    folders: [
      { id: 'fold:frame', name: 'Card frame' },
      { id: 'fold:pre', name: 'Precomps', parent: 'fold:frame' },
      { id: 'fold:ftg', name: 'Footage', parent: 'fold:frame' },
      { id: 'fold:sol', name: 'Solids', parent: 'fold:frame' },
    ],
    assets: [
      { id: 'asset:hero', kind: 'image', path: 'hero.png', sha256: SHA_HERO, mime: 'image/png', w: 400, h: 300, exportScale: 2 },
      { id: 'asset:gone', kind: 'image', path: 'gone.png', sha256: SHA_GONE, mime: 'image/png', w: 64, h: 64, exportScale: 1 },
      { id: 'asset:crop', kind: 'image', path: 'crop.png', sha256: SHA_CROP, mime: 'image/png', w: 50, h: 50, exportScale: 1 },
    ],
    footage: [
      { id: 'ftg:hero', name: 'hero.png', folder: 'fold:ftg', source: { kind: 'file', asset: 'asset:hero', width: 400, height: 300, alpha: 'STRAIGHT' } },
      { id: 'ftg:gone', name: 'gone.png', folder: 'fold:ftg', source: { kind: 'file', asset: 'asset:gone', width: 64, height: 64, alpha: 'STRAIGHT' } },
      { id: 'ftg:crop', name: 'crop.png', folder: 'fold:ftg', source: { kind: 'file', asset: 'asset:crop', width: 50, height: 50, alpha: 'PREMULTIPLIED' } },
      { id: 'ftg:solid', name: 'Card solid', folder: 'fold:sol', source: { kind: 'solid', color: [0.2, 0.4, 0.6], width: 100, height: 50 } },
    ],
    fonts: [
      { id: 'font:inter', family: 'Inter', style: 'Regular', weight: 400, italic: false, postScriptName: 'Inter-Regular' },
      { id: 'font:inter-bold', family: 'Inter', style: 'Bold', weight: 700, italic: false, postScriptName: 'Inter-Bold' },
    ],
    comps: [
      {
        id: 'fig:1:1', name: 'Card frame', folder: 'fold:frame', width: 400, height: 300, fps: 30, durationFrames: 60, bgColor: [1, 1, 1], hideShyLayers: true, markers: [],
        layers: [
          text,
          shapeLayer('fig:1:30', '▨ Mask', [rect('r30', 100, 100), fill('f30', [1, 1, 1])], { role: 'matte', ae: { label: 3, shy: true, guide: false, locked: false, enabled: true } }),
          shapeLayer('fig:1:31', 'Masked A', [rect('r31', 50, 50), fill('f31', [1, 0, 0])], { matte: { source: 'fig:1:30', type: 'ALPHA' } }),
          shapeLayer('fig:1:32', 'Masked B', [rect('r32', 50, 50), fill('f32', [0, 1, 0])], { matte: { source: 'fig:1:30', type: 'ALPHA' } }),
          shapeLayer('fig:1:41', '» hero crop', [rect('r41', 200, 150), fill('f41', [1, 1, 1])], { role: 'crop', helperOf: 'fig:1:40', ae: { label: 3, shy: true, guide: false, locked: false, enabled: true } }),
          layer('fig:1:40', 'footage', 'hero', {
            footage: 'ftg:hero', ae: { label: 4, shy: false, guide: false, locked: false, enabled: true },
            transform: { anchor: k([200, 150]), position: k([200, 150]), scale: k([50, 50]), rotation: k(0) },
            crop: { mode: 'FILL', placement: [0.5, 0, 0, 0.5, 0, 0], by: 'matte', matteLayer: 'fig:1:41' },
          }),
          layer('fig:1:42', 'footage', 'gone', { footage: 'ftg:gone' }),
          layer('fig:1:43', 'footage', 'cropped by mask', { footage: 'ftg:crop', masks: [mask], crop: { mode: 'FILL', placement: [1, 0, 0, 1, 0, 0], by: 'mask', maskPath: { closed: true, v: [[0, 0], [40, 0], [40, 40], [0, 40]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] } } }),
          layer('fig:1:50', 'solid', 'Card solid', { footage: 'ftg:solid' }),
          layer('fig:1:51', 'adjustment', 'Background blur', { footage: 'ftg:solid', role: 'bgblur', effects: [{ kind: 'gaussianBlur', blurriness: k(16), dimensions: 1, repeatEdge: true }] }),
          shapes,
          layer('fig:1:70', 'precomp', 'Badge', { comp: 'fig:1:70c', ae: { label: 15, shy: false, guide: false, locked: false, enabled: true, collapse: false } }),
          layer('fig:1:80', 'null', 'Null 1'),
          shapeLayer('fig:1:81', '▽ Group', [rect('r81', 120, 80), fill('f81', [0, 0, 0])], { role: 'group', ae: { label: 5, shy: true, guide: true, locked: false, enabled: false } }),
          shapeLayer('cl:01JBP1QZ7V3M2X9K4N5P6R8SBG', '■ BG', [rect('rbg', 400, 300), fill('fbg', [0.9, 0.9, 0.9])], { role: 'bg', ae: { label: 16, shy: false, guide: false, locked: true, enabled: true } }),
        ],
      },
      {
        id: 'fig:1:70c', name: 'Badge', folder: 'fold:pre', width: 200, height: 100, fps: 30, durationFrames: 60, bgColor: [0, 0, 0], hideShyLayers: true, markers: [],
        layers: [shapeLayer('fig:1:71', 'Ring', [rect('r71', 80, 80), gstroke])],
      },
    ],
  };
}
