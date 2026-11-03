// The kitchen fixture (P3-43): one document that holds every kind typed-map types, built by the repo's own path into a real bundle, run on real After Effects, exported
// untouched and committed as test/fixtures/export-corpus/live-kitchen.json.gz. A fresh clone runs what real AE made of it, so the harness moves all of it, second items of every list
// included, where the bundles of the earlier phases hold one mask, one effect and one selector a layer.
//
//   node --experimental-strip-types --no-warnings test/fixtures/ir/build-kitchen.ts <out.aeir.json>
//   node bin/aeb.js build ae <out.aeir.json> --allow-expressions -o handoff/live-kitchen-01
//
// Hand-written IR: the document is its own source, so nothing in it depends on an importer's guess, and a kind a build cannot make would show here as a run that fails.
import { writeFileSync } from 'node:fs';
import { lint, validate } from '../../../src/ir/index.ts';
import type { AeKeyData, AeirProject, Animated, BezierPath, Comp, Effect, GradientStops, Keyframe, Layer, Mask, RGB, RangeSelector, ShapeItem, TextAnimator, TextDocument, TextPlacement, Vec2 } from '../../../src/ir/types.ts';

const FPS = 30;
const LENGTH = 60; // 2 s
const NESTED_FPS = 24;
const NESTED_LENGTH = 48; // 2 s at another rate

const k = <T>(v: T): Animated<T> => ({ k: v });
const EASED = { x: 0.33, y: 0.1 }, LANDED = { x: 0.67, y: 0.9 };

/** Keys eased by handles, which a compile turns into `ae` blocks. */
function keys<T>(...at: [number, T][]): Animated<T> {
  return { keys: at.map(([t, v], i) => ({ t, v, ...(i < at.length - 1 ? { easeOut: EASED } : {}), ...(i > 0 ? { easeIn: LANDED } : {}) })), owner: 'motion' };
}

const REST = { role: 'content' as const, inPoint: 0, outPoint: LENGTH, startTime: 0, blend: 'NORMAL', masks: [], effects: [], styles: [], markers: [] };
const FLAGS = { label: 8, shy: false, guide: false, locked: false, enabled: true };
const place = (x: number, y: number): Layer['transform'] => ({ anchor: k([0, 0]), position: k([x, y]), scale: k([100, 100]), rotation: k(0) });

function base(id: string, name: string, x: number, y: number, more: Record<string, unknown> = {}): Record<string, unknown> {
  return { ...REST, id: `fig:90:${id}`, name, ae: { ...FLAGS }, transform: place(x, y), opacity: k(100), ...more };
}

const xform = (): Extract<ShapeItem, { kind: 'group' }>['transform'] => ({ anchor: k([0, 0]), position: k([0, 0]), scale: k([100, 100]), rotation: k(0), skew: k(0), skewAxis: k(0), opacity: k(100) });
const square = (s: number, by = 0): BezierPath => ({ closed: true, v: [[by, by], [s + by, by], [s + by, s], [by, s]], i: [[0, 0], [0, 0], [0, 0], [0, 0]], o: [[0, 0], [0, 0], [0, 0], [0, 0]] });
const item = (id: string, name: string): { id: string; name: string; enabled: boolean } => ({ id: `fig:90:${id}`, name, enabled: true });
const fill = (id: string, color: Animated<RGB>, more: Record<string, unknown> = {}): ShapeItem => ({ ...item(id, 'Fill 1'), kind: 'fill', color, opacity: k(100), fillRule: 1, ...more }) as ShapeItem;
const rect = (id: string, size: Vec2): ShapeItem => ({ ...item(id, 'Rect 1'), kind: 'rect', size: k(size), position: k([0, 0]), roundness: k(0), direction: 1 });
const group = (id: string, name: string, items: ShapeItem[]): ShapeItem => ({ ...item(id, name), kind: 'group', items, transform: xform() });

const STOPS: GradientStops = { color: [{ pos: 0, mid: 0.5, rgb: [1, 0, 0] }, { pos: 0.4, mid: 0.6, rgb: [0, 1, 0] }, { pos: 1, mid: 0.5, rgb: [0, 0, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.4, a: 0.5 }] };

/** Every item kind typed-map names, a second of the kinds a list can hold twice, keyed and static. */
function itemsLayer(): Layer {
  const main = group('11#g1', 'Main', [
    { ...item('11#path', 'Path 1'), kind: 'path', direction: 1, path: keys<BezierPath>([0, square(40)], [30, square(44)]) },
    { ...item('11#path2', 'Path 2'), kind: 'path', direction: 2, path: k(square(20, 4)) },
    fill('11#fill', keys<RGB>([0, [1, 0, 0]], [30, [0, 0, 1]]), { blend: 'MULTIPLY' }),
    { ...item('11#stroke', 'Stroke 1'), kind: 'stroke', blend: 'SCREEN', color: k([0, 0, 0]), opacity: k(90), width: keys<number>([0, 2], [30, 6]), cap: 2, join: 3, miterLimit: 4, dashes: [{ dash: k(6), gap: k(3) }, { dash: k(2), gap: k(4) }, { dash: k(1), gap: k(5) }], dashOffset: k(1) },
    { ...item('11#trim', 'Trim 1'), kind: 'trim', start: keys<number>([0, 0], [30, 25]), end: k(90), offset: k(10), multiple: 2 },
    { ...item('11#rc', 'Round 1'), kind: 'roundCorners', radius: k(4) },
    { ...item('11#offset', 'Offset 1'), kind: 'offset', amount: k(2), join: 2, miterLimit: 3 },
    { ...item('11#merge', 'Merge 1'), kind: 'merge', mode: 2 },
    { ...item('11#rep', 'Repeater 1'), kind: 'repeater', copies: k(3), offset: k(1), composite: 2, transform: { ...xform(), scale: k([90, 90]), position: k([12, 4]), rotation: k(5), startOpacity: k(100), endOpacity: k(40) } },
  ]);
  const inner = group('11#g2', 'Inner', [rect('11#rect', [30, 20]), { ...item('11#ell', 'Ellipse 1'), kind: 'ellipse', size: k([16, 16]), position: k([8, 8]), direction: 1 }, group('11#g3', 'Innermost', [rect('11#rect2', [10, 10]), fill('11#fill3', k([0.2, 0.8, 0.4]))]), fill('11#fill2', k([0, 1, 0]))]);
  return base('11', 'Items', 80, 60, { kind: 'shape', parent: 'fig:90:10', contents: [main, inner] }) as unknown as Layer;
}

/** Both kinds of star, a linear gradient fill and a radial gradient stroke. */
function paintsLayer(): Layer {
  const star: ShapeItem = { ...item('12#star', 'Star 1'), kind: 'polystar', star: true, points: k(5), position: k([0, 0]), rotation: k(10), outerRadius: k(30), innerRadius: k(12), outerRoundness: k(5), innerRoundness: k(10) };
  const gon: ShapeItem = { ...item('12#gon', 'Polygon 1'), kind: 'polystar', star: false, points: keys<number>([0, 5], [30, 6]), position: k([4, 4]), rotation: k(0), outerRadius: k(20), outerRoundness: k(0) };
  const gfill: ShapeItem = { ...item('12#gf', 'Gradient Fill 1'), kind: 'gradientFill', type: 'linear', start: k([-30, 0]), end: k([30, 0]), stops: STOPS, opacity: k(80), fillRule: 1 };
  const gstroke: ShapeItem = { ...item('12#gs', 'Gradient Stroke 1'), kind: 'gradientStroke', type: 'radial', start: k([0, 0]), end: k([24, 0]), highlightLength: k(20), highlightAngle: k(45), stops: { color: [{ pos: 0, mid: 0.5, rgb: [1, 1, 0] }, { pos: 1, mid: 0.5, rgb: [0, 1, 1] }], alpha: [{ pos: 0, mid: 0.5, a: 1 }, { pos: 1, mid: 0.5, a: 1 }] }, opacity: k(100), width: k(3), cap: 1, join: 1, miterLimit: 4 };
  return base('12', 'Paints', 240, 60, { kind: 'shape', contents: [group('12#g1', 'Stars', [star, gfill]), group('12#g2', 'Polygon', [gon, gstroke])] }) as unknown as Layer;
}

function masksLayer(): Layer {
  const one: Mask = { id: 'fig:90:13#m0', name: 'Mask A', mode: 'ADD', inverted: false, path: keys<BezierPath>([0, square(100)], [30, square(120)]), opacity: keys<number>([0, 100], [30, 60]), feather: k([2, 3]), expansion: k(1) };
  const two: Mask = { id: 'fig:90:13#m1', name: 'Mask B', mode: 'SUBTRACT', inverted: true, path: k(square(40, 10)), opacity: k(80), feather: k([0, 0]), expansion: k(4) };
  return base('13', 'Masks', 40, 40, { kind: 'solid', footage: 'solid:kitchen', masks: [one, two] }) as unknown as Layer;
}

/** Two effects of one kind, unnamed the second, and each kind besides. */
function effectsLayer(): Layer {
  const effects: Effect[] = [
    { kind: 'dropShadow', name: 'Shadow A', color: k([0, 0, 0]), opacity: keys<number>([0, 0.2], [30, 0.6]), direction: k(135), distance: k(8), softness: k(6), shadowOnly: false },
    { kind: 'dropShadow', color: k([0.1, 0.2, 0.3]), opacity: k(0.5), direction: k(45), distance: k(3), softness: k(2) },
    { kind: 'gaussianBlur', name: 'Blur', blurriness: k(4), dimensions: 2, repeatEdge: true },
    { kind: 'fill', name: 'Fill effect', color: k([0.9, 0.1, 0.2]), opacity: k(0.7) },
    { kind: 'tint', name: 'Tint effect', black: k([0.1, 0.1, 0.2]), white: k([0.9, 0.9, 0.7]), amount: keys<number>([0, 40], [30, 80]) },
    { kind: 'motionTile', name: 'Tile effect', outputWidth: k(120), outputHeight: k(130), tileCenter: k([100, 60]), tileWidth: k(90), tileHeight: k(80) },
    { kind: 'raw', matchName: 'ADBE Gaussian Blur', name: 'Legacy blur', params: [{ matchName: 'ADBE Gaussian Blur-0001', value: k(3) }, { matchName: 'ADBE Gaussian Blur-0002', value: k(1) }] },
  ];
  return base('14', 'Effects', 120, 100, { kind: 'solid', footage: 'solid:kitchen', effects }) as unknown as Layer;
}

/** Two effects of one kind, unnamed, that read the same: nothing tells them apart, so they must pair in order, and an untouched pair that ties reads as nothing. */
function twinsLayer(): Layer {
  const twin = (): Effect => ({ kind: 'dropShadow', color: k([0, 0, 0]), opacity: k(0.4), direction: k(90), distance: k(6), softness: k(3) });
  return base('43', 'Twins', 160, 100, { kind: 'solid', footage: 'solid:kitchen', effects: [twin(), twin()] }) as unknown as Layer;
}

function matteLayers(): Layer[] {
  const source = base('15', 'Set Matte source', 200, 150, { kind: 'shape', contents: [group('15#g', 'Blob', [rect('15#r', [60, 60]), fill('15#f', k([1, 1, 1]))])] }) as unknown as Layer;
  const setMatte = base('16', 'Set Matte user', 200, 150, { kind: 'solid', footage: 'solid:kitchen', effects: [{ kind: 'setMatte', name: 'Set Matte', source: 'fig:90:15', channel: 8, invert: true }] }) as unknown as Layer;
  const matte = base('17', 'Matte source', 300, 150, { role: 'matte', kind: 'shape', contents: [group('17#g', 'Blob', [rect('17#r', [50, 50]), fill('17#f', k([1, 1, 1]))])] }) as unknown as Layer;
  const user = base('18', 'Matte user', 300, 150, { kind: 'solid', footage: 'solid:kitchen', matte: { source: 'fig:90:17', type: 'LUMA_INVERTED' } }) as unknown as Layer;
  return [source, setMatte, matte, user];
}

const text = (body: string, more: Partial<TextDocument> = {}): TextDocument => ({ text: body, font: 'font:inter-regular', size: 18, fill: [0.1, 0.1, 0.2], tracking: 0, leading: 22, justification: 0, runs: [], ...more });

function selector(more: Partial<RangeSelector> = {}): RangeSelector {
  return { start: k(0), end: k(100), offset: k(0), units: 1, basedOn: 1, shape: 1, mode: 1, ...more };
}

/** Two animators, two selectors on the first, one of Percent and one of Index, and every property an animator holds. */
function animatedText(): Layer {
  const first: TextAnimator = {
    name: 'Both selectors',
    selectors: [selector({ start: keys<number>([0, 0], [30, 40]), end: k(80), offset: k(5) }), selector({ start: k(1), end: k(3), offset: k(0), units: 2, basedOn: 2, shape: 2, mode: 2 })],
    props: { opacity: keys<number | number[] | RGB>([0, 0], [30, 100]), position: k([0, 6, 0]), scale: k([110, 90, 100]), rotation: k(4), tracking: k(3), fillColor: k([1, 0.5, 0]), strokeWidth: k(1), lineSpacing: k([0, 2]) },
  };
  const second: TextAnimator = { name: 'Second animator', selectors: [selector({ end: k(50), basedOn: 3, shape: 3, mode: 3 })], props: { opacity: k(50) } };
  return base('19', 'Animated', 20, 200, { kind: 'text', doc: k(text('Animators')), animators: [first, second], pivot: 'firstBaseline' }) as unknown as Layer;
}

function placement(x: number, y: number, pin: number, height: number): TextPlacement {
  return { target: { baseline: [x, y] }, boxTopLeft: [x, y - pin], predicted: { firstBaselineFromTop: pin, lineCount: 1, aeFirstBaselineFromTop: pin, lineHeightPx: 22, contentHeight: height, boxSafetyPx: 0 }, hardWrapped: false };
}

function boxTexts(): Layer[] {
  const top = base('20', 'Box top', 200, 210, { kind: 'text', doc: k(text('Box top', { box: { size: [180, 60], vAlign: 'TOP', firstBaselineFromTop: 20, autoFit: 'NONE' } })), animators: [], place: placement(200, 210, 20, 22), pivot: 'firstBaseline' }) as unknown as Layer;
  const centre = base('21', 'Box centre', 200, 240, { kind: 'text', doc: k(text('Box centre', { justification: 2, box: { size: [160, 50], vAlign: 'CENTER' } })), animators: [], place: placement(200, 240, 18, 22), pivot: 'firstBaseline' }) as unknown as Layer;
  const fit = base('22', 'Box fit', 200, 270, { kind: 'text', doc: k(text('Box fit', { justification: 1, box: { size: [150, 40], vAlign: 'TOP', firstBaselineFromTop: 16, autoFit: 'HEIGHT' } })), animators: [], place: placement(200, 270, 16, 22), pivot: 'firstBaseline' }) as unknown as Layer;
  return [top, centre, fit];
}

function styledTexts(): Layer[] {
  const stroked = base('23', 'Stroked', 20, 230, { kind: 'text', doc: k(text('Stroked', { font: 'font:inter-bold', stroke: { color: [1, 0, 0], width: 2, overFill: true }, caps: 'ALL', baselineShift: 3, spaceBefore: 2, spaceAfter: 4, tracking: 20 })), animators: [], pivot: 'firstBaseline' }) as unknown as Layer;
  const runs = base('24', 'Two runs', 20, 260, { kind: 'text', doc: k(text('Two runs here', { runs: [{ start: 0, end: 3, size: 24, font: 'font:inter-bold' }, { start: 4, end: 8, fill: [0.8, 0.1, 0.1], tracking: 40 }] })), animators: [], pivot: 'firstBaseline' }) as unknown as Layer;
  const keyed = base('25', 'Keyed text', 20, 290, { kind: 'text', doc: { keys: [{ t: 0, v: text('First'), hold: true }, { t: 30, v: text('Second', { size: 20 }), hold: true }], owner: 'motion' }, animators: [], pivot: 'firstBaseline' }) as unknown as Layer;
  const quoted = base('41', 'Text with an expression', 120, 290, { kind: 'text', doc: { k: text('Held'), expression: 'text.sourceText + "!"' }, animators: [], pivot: 'firstBaseline' }) as unknown as Layer;
  return [stroked, runs, keyed, quoted];
}

/** Keyed Position, Rotation, a Color and opacity, on a layer that runs backwards through the comp. */
function reversed(id: string, name: string, stretch: number): Layer {
  const contents = [group(`${id}#g`, 'Body', [rect(`${id}#r`, [24, 24]), fill(`${id}#f`, keys<RGB>([10, [1, 0, 0]], [30, [0, 1, 0]], [50, [0, 0, 1]]))])];
  return base(id, name, 0, 0, {
    kind: 'shape', contents, startTime: LENGTH, inPoint: 0, outPoint: LENGTH, stretch,
    transform: { anchor: k([0, 0]), scale: k([100, 100]), rotation: keys<number>([10, 0], [30, 45], [50, 90]), position: keys<Vec2>([10, [40, 120]], [30, [80, 140]], [50, [160, 120]]) },
    opacity: keys<number>([10, 100], [30, 60], [50, 20]),
    markers: [{ t: 20, comment: 'a note on a reversed layer', duration: 6 }, { t: 40, comment: 'a second note on it', label: 5 }],
  }) as unknown as Layer;
}

function stretched(id: string, name: string, stretch: number, start: number): Layer {
  return base(id, name, 0, 0, {
    kind: 'null', startTime: start, inPoint: start, outPoint: LENGTH, stretch,
    transform: { anchor: k([0, 0]), scale: k([100, 100]), rotation: keys<number>([start + 6, 0], [start + 24, 30]), position: k([50, 50]) },
    markers: [{ t: start + 8, comment: 'a note on a stretched layer', duration: 4 }],
  }) as unknown as Layer;
}

function styledLayer(): Layer {
  const styles = [
    { kind: 'dropShadow', color: [0, 0, 0], opacity: 0.6, angle: 120, distance: 6, size: 8, spread: 4 },
    { kind: 'innerShadow', color: [0.2, 0, 0], opacity: 0.5, angle: 90, distance: 3, size: 4, choke: 10 },
    { kind: 'raw', group: 'outerGlow/enabled', params: [{ matchName: 'outerGlow/opacity', value: 60 }, { matchName: 'outerGlow/blur', value: 9 }] },
    { kind: 'raw', group: 'innerGlow/enabled', params: [{ matchName: 'innerGlow/opacity', value: 40 }] },
    { kind: 'raw', group: 'bevelEmboss/enabled', params: [{ matchName: 'bevelEmboss/strengthRatio', value: 150 }] },
    { kind: 'raw', group: 'chromeFX/enabled', params: [{ matchName: 'chromeFX/opacity', value: 30 }] },
    { kind: 'raw', group: 'solidFill/enabled', params: [{ matchName: 'solidFill/opacity', value: 25 }] },
    { kind: 'raw', group: 'gradientFill/enabled', params: [{ matchName: 'gradientFill/opacity', value: 35 }] },
    { kind: 'raw', group: 'frameFX/enabled', params: [{ matchName: 'frameFX/opacity', value: 45 }] },
  ];
  return base('30', 'Styled', 320, 40, { kind: 'solid', footage: 'solid:kitchen', styles }) as unknown as Layer;
}

/**
 * A key AE works out: temporal and spatial Auto Bezier, continuous, and two roving keys between two others. AE derives what these keys read, so an `ae` block holds AE's own numbers, as one
 * read from AE does: the speeds, 16.667 and the tangents below are what 26.5 read on the first run of this bundle, and a block holding anything else reads as a human's change.
 */
function autoBezierLayer(): Layer {
  const AUTO = 16.666666667;
  const ease = (speed: number): { speed: number; influence: number }[] => [{ speed, influence: AUTO }];
  const auto = (speedIn: number, speedOut: number): AeKeyData => ({ interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: ease(speedIn), easeOut: ease(speedOut), temporalContinuous: true, temporalAutoBezier: true });
  const flat = [{ speed: 0, influence: 33.333 }];
  const spatial = (tanIn: number[], tanOut: number[], roving: boolean): AeKeyData => ({ interpIn: 'BEZIER', interpOut: 'BEZIER', easeIn: flat, easeOut: flat, temporalContinuous: true, temporalAutoBezier: false, tanIn, tanOut, spatialContinuous: true, spatialAutoBezier: true, ...(roving ? { roving } : {}) });
  const opacity: Animated<number> = { keys: [{ t: 0, v: 100, ae: auto(0, -160) }, { t: 15, v: 20, ae: auto(-30, -30) }, { t: 30, v: 70, ae: auto(10, 10) }, { t: 45, v: 30, ae: auto(-80, 0) }], owner: 'motion' };
  const position: Animated<Vec2> = {
    keys: [
      { t: 0, v: [100, 40], ae: spatial([-10, -6.66666650772095, 0], [10, 6.66666650772095, 0], false) },
      { t: 15, v: [160, 80], ae: spatial([-16.6666660308838, -3.33333325386047, 0], [16.6666660308838, 3.33333325386047, 0], true) },
      { t: 30, v: [200, 60], ae: spatial([-13.3333330154419, 6.66666650772095, 0], [13.3333330154419, -6.66666650772095, 0], true) },
      { t: 45, v: [240, 40], ae: spatial([-6.66666650772095, 3.33333325386047, 0], [6.66666650772095, -3.33333325386047, 0], false) },
    ],
    owner: 'motion',
  };
  const hold: Animated<number> = { keys: [{ t: 0, v: 0, hold: true }, { t: 15, v: 30, hold: true }, { t: 30, v: 60, easeIn: LANDED }], owner: 'motion' };
  return base('31', 'Auto Bezier', 0, 0, { kind: 'shape', contents: [group('31#g', 'Dot', [rect('31#r', [20, 20]), fill('31#f', k([0, 0.5, 1]))])], opacity, transform: { anchor: k([0, 0]), scale: keys<Vec2>([0, [100, 100]], [30, [120, 80]]), rotation: hold, position } }) as unknown as Layer;
}

function separatedLayer(): Layer {
  const position = { separated: true, x: keys<number>([0, 20], [30, 200]), y: k(120) };
  return base('32', 'Separated', 0, 0, { kind: 'shape', ae: { ...FLAGS, dimensionsSeparated: true }, contents: [group('32#g', 'Dot', [rect('32#r', [14, 14]), fill('32#f', k([1, 0, 1]))])], transform: { anchor: k([0, 0]), scale: k([100, 100]), rotation: k(0), position } }) as unknown as Layer;
}

function precomps(): Layer[] {
  const keyed = base('33', 'Remap keyed', 60, 60, { kind: 'precomp', comp: 'fig:90:2', timeRemap: keys<number>([0, 0], [30, 36], [59, 12]) }) as unknown as Layer;
  const held = base('34', 'Remap static', 160, 60, { kind: 'precomp', comp: 'fig:90:2', timeRemap: k(24) }) as unknown as Layer;
  const plain = base('35', 'Nested', 260, 60, { kind: 'precomp', comp: 'fig:90:2', ae: { ...FLAGS, collapse: true } }) as unknown as Layer;
  return [keyed, held, plain];
}

/** What the switches of a layer hold, a label, a blend, a note, and a baked track, which a slide must leave nothing of. */
function flagLayers(): Layer[] {
  const adjustment = base('36', 'Adjustment', 200, 150, { kind: 'adjustment', footage: 'solid:adjust', blend: 'ADD', effects: [{ kind: 'gaussianBlur', blurriness: k(1), dimensions: 1, repeatEdge: false }] }) as unknown as Layer;
  const footage = base('37', 'Placeholder', 300, 250, { kind: 'footage', footage: 'footage:placeholder' }) as unknown as Layer;
  const switches = base('38', 'Switches', 10, 10, { kind: 'null', ae: { label: 3, shy: true, guide: true, locked: true, enabled: true, motionBlur: true, comment: 'a note the build wrote' }, blend: 'NORMAL' }) as unknown as Layer;
  const off = base('39', 'Switched off', 10, 20, { kind: 'solid', footage: 'solid:kitchen', ae: { ...FLAGS, enabled: false }, blend: 'MULTIPLY' }) as unknown as Layer;
  const line = { x: 0.5, y: 0.5 }; // a diagonal handle is a straight line, which a compile writes LINEAR
  const samples: Keyframe<number>[] = [0, 1, 2, 3, 4, 5].map((t) => ({ t, v: 100 - t * 10, easeOut: line, easeIn: line }));
  const baked = base('40', 'Baked', 30, 30, {
    kind: 'null',
    transform: { anchor: k([0, 0]), scale: k([100, 100]), rotation: { keys: samples, owner: 'motion', authored: { kind: 'penner', name: 'easeOutCubic' }, baked: { kind: 'bounce', from: 0, to: 5, everyFrame: 1, smooth: false } }, position: k([30, 30]) },
    opacity: { k: 100, expression: 'value - 1' },
    markers: [{ t: 8, comment: 'a layer marker', duration: 6, label: 4, params: { a: 'one' } }, { t: 22, comment: 'a second layer marker', protected: true }],
  }) as unknown as Layer;
  const expressed = base('42', 'Expressions', 60, 10, { kind: 'null', transform: { anchor: k([0, 0]), scale: { k: [100, 100], expression: 'value' }, rotation: { ...(keys<number>([0, 0], [30, 10]) as object), expression: 'value + 1' } as Animated<number>, position: k([60, 10]) } }) as unknown as Layer;
  return [adjustment, footage, switches, off, baked, expressed];
}

function nestedComp(): Comp {
  const spin = base('50', 'Spin', 100, 75, { kind: 'shape', inPoint: 0, outPoint: NESTED_LENGTH, contents: [group('50#g', 'Bar', [rect('50#r', [80, 8]), fill('50#f', k([0.9, 0.5, 0.1]))])], markers: [{ t: 12, comment: 'nested layer note' }], transform: { anchor: k([0, 0]), scale: k([100, 100]), rotation: keys<number>([0, 0], [24, 180], [47, 300]), position: k([100, 75]) } }) as unknown as Layer;
  return { id: 'fig:90:2', name: 'Nested 24', width: 200, height: 150, fps: NESTED_FPS, durationFrames: NESTED_LENGTH, bgColor: [0.9, 0.9, 0.8], workArea: [0, NESTED_LENGTH], hideShyLayers: false, layers: [spin], markers: [{ t: 24, comment: 'nested comp note' }] };
}

function mainComp(): Comp {
  const rig = base('10', 'Rig', 20, 20, { kind: 'null', transform: { anchor: k([0, 0]), scale: k([100, 100]), rotation: keys<number>([0, 0], [30, 8]), position: k([20, 20]) } }) as unknown as Layer;
  const layers: Layer[] = [
    rig, itemsLayer(), paintsLayer(), masksLayer(), effectsLayer(), twinsLayer(), ...matteLayers(), animatedText(), ...boxTexts(), ...styledTexts(),
    reversed('26', 'Reversed 100', -100), reversed('27', 'Reversed 200', -200), stretched('28', 'Stretched 200', 200, 6), stretched('29', 'Stretched 50', 50, 3),
    styledLayer(), autoBezierLayer(), separatedLayer(), ...precomps(), ...flagLayers(),
  ];
  return {
    id: 'fig:90:1', name: 'Kitchen', comment: 'the comp a build made', label: 11, width: 400, height: 300, fps: FPS, durationFrames: LENGTH, bgColor: [0.2, 0.25, 0.3], workArea: [3, 57], hideShyLayers: true, layers,
    markers: [{ t: 12, comment: 'a comp marker', duration: 6, label: 2, params: { b: 'two' } }, { t: 40, comment: 'a second comp marker', protected: true }],
  };
}

export function kitchenDoc(): AeirProject {
  const comps = [mainComp(), nestedComp()];
  return {
    aeir: 1,
    id: 'cl:0YA055BNVVPTD0YNN9KITCHEN0',
    meta: { name: 'kitchen', generator: 'aebridge/0.1.0 hand-written kitchen fixture (P3-43)', created: '2026-11-02T00:00:00.000Z', pixelScale: 1, source: { kind: 'motion', script: 'test/fixtures/ir/build-kitchen.ts', base: 'test/fixtures/ir/build-kitchen.ts' }, aeTarget: '26.5' },
    folders: [],
    footage: [
      { id: 'solid:kitchen', name: 'Kitchen solid', source: { kind: 'solid', color: [0.3, 0.6, 0.9], width: 200, height: 120 } },
      { id: 'solid:adjust', name: 'Kitchen adjustment', source: { kind: 'solid', color: [1, 1, 1], width: 400, height: 300 } },
      { id: 'footage:placeholder', name: 'Kitchen placeholder', source: { kind: 'placeholder', width: 64, height: 48 } },
    ],
    comps,
    fonts: [
      { id: 'font:inter-bold', family: 'Inter', style: 'Bold', weight: 700, italic: false, postScriptName: 'Inter-Bold' },
      { id: 'font:inter-regular', family: 'Inter', style: 'Regular', weight: 400, italic: false, postScriptName: 'Inter-Regular' },
    ],
    assets: [],
    calibration: { file: 'calibration.json', sha256: '', assumed: [] },
    plan: [],
    report: [],
  };
}

if (process.argv[1] !== undefined && process.argv[1] === import.meta.filename) {
  const doc = kitchenDoc();
  const bad = [...validate(doc), ...lint(doc, 'ae')].filter((i) => i.level === 'error' || i.level === 'warn');
  for (const i of bad) console.error(`${i.level} ${i.code} ${i.at ?? ''} ${i.message}`.slice(0, 220));
  writeFileSync(process.argv[2] as string, `${JSON.stringify(doc, null, 2)}\n`);
  console.log(`${doc.comps.map((c) => `${c.name} ${c.layers.length} layers`).join(', ')}, ${bad.length} rows`);
}
