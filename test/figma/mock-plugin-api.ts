// A small fake of the Figma Plugin API, enough for src/figma/extract.plugin.js: a document with two pages, a
// root frame holding a group with masks (one hidden), a styled two-run text, a vector with an open subpath, a
// boolean, an instance of a component in a set, a hidden node, a node whose reads fail like Figma's platform
// errors, an image paint and Motion data. It behaves like the live sandbox where the research measured it:
// GROUP throws "no such property" for fillGeometry, figma.mixed is a symbol, use_figma starts on the first
// page, and a TEXT clone reports glyph bounds for the measurement probe.

/* eslint-disable */
type Any = any;

export interface MockOptions {
  /** getStyledTextSegments throws when asked for the fields newer than penpot's twelve. */
  rejectNewSegmentFields?: boolean;
  /** clone() throws, as in a view-only file. */
  viewOnly?: boolean;
  /** exportAsync on 1:17 fails above this scale (the ladder then steps down). */
  nestedExportMaxScale?: number;
  /** Characters of the 1:18 text (to make one leaf large). */
  bodyText?: string;
}

const MIXED = Symbol('figma.mixed');

export const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function fakePng(n: number, seed = 1): Uint8Array {
  const b = new Uint8Array(Math.max(n, 16));
  b.set(PNG_MAGIC, 0);
  for (let i = 8; i < b.length; i++) b[i] = (i * 31 + seed * 7) & 255;
  return b;
}

class Node {
  [k: string]: Any;
  parent: Any = null;
  _children: Node[] | null = null;
  constructor(init: Record<string, Any>) {
    Object.assign(this, {
      visible: true,
      locked: false,
      opacity: 1,
      blendMode: 'PASS_THROUGH',
      isMask: false,
      rotation: 0,
      timelines: [],
      animations: {},
      manualKeyframeTracks: {},
      reactions: [],
      exportSettings: [],
      effects: [],
    });
    for (const k of Object.keys(init)) {
      const d = Object.getOwnPropertyDescriptor(init, k) as PropertyDescriptor;
      Object.defineProperty(this, k, { ...d, configurable: true, enumerable: true });
    }
    if (this.width !== undefined && this.absoluteTransform && !('absoluteBoundingBox' in init)) {
      const m = this.absoluteTransform;
      this.absoluteBoundingBox = { x: m[0][2], y: m[1][2], width: this.width, height: this.height };
    }
    if (this.absoluteTransform && !this.relativeTransform) this.relativeTransform = this.absoluteTransform;
  }
  get children(): Node[] | undefined {
    return this._children ?? undefined;
  }
  appendChild(c: Node): void {
    if (c.parent && c.parent._children) c.parent._children = c.parent._children.filter((x: Node) => x !== c);
    if (!this._children) this._children = [];
    this._children.push(c);
    c.parent = this;
  }
  remove(): void {
    if (this.parent && this.parent._children) this.parent._children = this.parent._children.filter((x: Node) => x !== this);
    this.parent = null;
    this.removed = true;
  }
}

function at(x: number, y: number): number[][] {
  return [[1, 0, x], [0, 1, y]];
}

const rectPath = (w: number, h: number): string => `M0 0L${w} 0L${w} ${h}L0 ${h}L0 0Z`;

function shape(id: string, name: string, type: string, x: number, y: number, w: number, h: number, extra: Record<string, Any> = {}): Node {
  return new Node({
    id,
    name,
    type,
    width: w,
    height: h,
    absoluteTransform: at(x, y),
    absoluteRenderBounds: { x, y, width: w, height: h },
    fills: [{ type: 'SOLID', color: { r: 0.2, g: 0.4, b: 0.8 }, opacity: 1, visible: true, blendMode: 'NORMAL', boundVariables: {} }],
    strokes: [],
    strokeWeight: 1,
    strokeAlign: 'INSIDE',
    strokeCap: 'NONE',
    strokeJoin: 'MITER',
    strokeMiterLimit: 4,
    dashPattern: [],
    strokeTopWeight: 1,
    strokeRightWeight: 1,
    strokeBottomWeight: 1,
    strokeLeftWeight: 1,
    fillStyleId: '',
    strokeStyleId: '',
    effectStyleId: '',
    fillGeometry: [{ windingRule: 'NONZERO', data: rectPath(w, h) }],
    strokeGeometry: [],
    ...extra,
  });
}

function group(id: string, name: string, x: number, y: number, w: number, h: number, extra: Record<string, Any> = {}): Node {
  const g = new Node({ id, name, type: 'GROUP', width: w, height: h, absoluteTransform: at(x, y), absoluteRenderBounds: { x, y, width: w, height: h }, ...extra });
  const missing = (k: string) => ({
    get() {
      throw new Error(`in get_${k}: no such property '${k}' on GROUP node`);
    },
    configurable: true,
  });
  Object.defineProperty(g, 'fillGeometry', missing('fillGeometry'));
  Object.defineProperty(g, 'strokeGeometry', missing('strokeGeometry'));
  return g;
}

interface Run {
  start: number;
  end: number;
  fontName: { family: string; style: string };
  fontSize: number;
  fontWeight: number;
  letterSpacing: Any;
  lineHeight: Any;
  fills: Any[];
}

function textNode(id: string, name: string, x: number, y: number, w: number, h: number, characters: string, runs: Run[], opts: MockOptions, extra: Record<string, Any> = {}): Node {
  const fs = runs[0]?.fontSize ?? 16;
  const lh = 1.2 * fs;
  const sameFont = runs.every((r) => r.fontName.family === runs[0]?.fontName.family && r.fontName.style === runs[0]?.fontName.style);
  const t = shape(id, name, 'TEXT', x, y, w, h, {
    characters,
    fontName: sameFont ? runs[0]?.fontName : MIXED,
    fontSize: runs.every((r) => r.fontSize === fs) ? fs : MIXED,
    fontWeight: MIXED,
    lineHeight: { unit: 'PIXELS', value: lh },
    letterSpacing: { unit: 'PERCENT', value: 0 },
    paragraphSpacing: 0,
    paragraphIndent: 0,
    listSpacing: 0,
    textAlignHorizontal: 'LEFT',
    textAlignVertical: 'TOP',
    textAutoResize: 'NONE',
    textCase: 'ORIGINAL',
    textDecoration: 'NONE',
    textTruncation: 'DISABLED',
    maxLines: null,
    leadingTrim: 'NONE',
    hangingPunctuation: false,
    hangingList: false,
    textStyleId: '',
    fills: runs.length > 1 ? MIXED : runs[0]?.fills,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M1 1L9 1L9 9Z' }],
    ...extra,
  });
  t.getStyledTextSegments = (fields: string[]) => {
    if (opts.rejectNewSegmentFields && fields.includes('hyperlink')) throw new Error('Invalid field: hyperlink');
    return runs.map((r) => {
      const seg: Record<string, Any> = { start: r.start, end: r.end, characters: characters.slice(r.start, r.end) };
      const all: Record<string, Any> = {
        fontName: r.fontName, fontSize: r.fontSize, fontWeight: r.fontWeight, lineHeight: r.lineHeight, letterSpacing: r.letterSpacing,
        textCase: 'ORIGINAL', textDecoration: 'NONE', indentation: 0, listOptions: { type: 'NONE' }, fills: r.fills, fillStyleId: '',
        textStyleId: '', textDecorationStyle: null, textDecorationColor: null, textDecorationThickness: null,
        textDecorationOffset: null, hyperlink: null, openTypeFeatures: {},
      };
      for (const f of fields) seg[f] = all[f];
      return seg;
    });
  };
  t.getRangeAllFontNames = (s: number, e: number) => {
    const out: Any[] = [];
    for (const r of runs) if (r.end > s && r.start < e && !out.some((f) => f.family === r.fontName.family && f.style === r.fontName.style)) out.push(r.fontName);
    return out;
  };
  t.clone = () => {
    if (opts.viewOnly) throw new Error('Cannot call clone in read-only mode');
    // A probe with glyph geometry: 'H' sits from 0.2 em to the baseline at 0.92 em, 'd' rises to 0.17 em.
    const p = new Node({ id: 'clone-of-' + id, name, type: 'TEXT', characters, width: w, height: h, rotation: t.rotation, leadingTrim: 'NONE' });
    let auto = t.textAutoResize;
    let chars = characters;
    const ax = t.absoluteTransform[0][2];
    const ay = t.absoluteTransform[1][2];
    const lines = () => chars.split('\n').length;
    Object.defineProperty(p, 'textAutoResize', { get: () => auto, set: (v) => { auto = v; }, configurable: true, enumerable: true });
    Object.defineProperty(p, 'characters', { get: () => chars, set: (v) => { chars = v; }, configurable: true, enumerable: true });
    Object.defineProperty(p, 'height', { get: () => (auto === 'NONE' || auto === 'TRUNCATE' ? h : lines() * lh), configurable: true, enumerable: true });
    Object.defineProperty(p, 'absoluteBoundingBox', { get: () => ({ x: ax, y: ay, width: w, height: p.height }), configurable: true, enumerable: true });
    Object.defineProperty(p, 'absoluteRenderBounds', {
      get: () => (chars === 'H' ? { x: ax, y: ay + 0.2 * fs, width: 0.7 * fs, height: 0.72 * fs } : chars === 'd' ? { x: ax, y: ay + 0.17 * fs, width: 0.6 * fs, height: 0.75 * fs } : { x: ax, y: ay, width: w, height: p.height }),
      configurable: true,
      enumerable: true,
    });
    t.parent.appendChild(p);
    return p;
  };
  return t;
}

export interface Mock {
  figma: Any;
  byId: Map<string, Node>;
  pages: Node[];
  /** Calls the sandbox would make visible: page switches and loaded fonts. */
  log: { pageSwitches: string[]; fonts: string[]; exports: { id: string; scale: number; ok: boolean }[] };
  /** Count of nodes per page, to check the file is left as found. */
  snapshot(): string;
}

export function createMock(opts: MockOptions = {}): Mock {
  const log: Mock['log'] = { pageSwitches: [], fonts: [], exports: [] };
  const byId = new Map<string, Node>();
  const doc = new Node({ id: '0:0', name: 'aebridge mock file', type: 'DOCUMENT', documentColorProfile: 'SRGB' });
  const cover = new Node({ id: '0:2', name: 'Cover', type: 'PAGE' });
  const page = new Node({ id: '0:1', name: 'Page 1', type: 'PAGE' });
  doc.appendChild(cover);
  doc.appendChild(page);
  doc.getPluginData = () => '';

  const root = shape('1:2', 'Root', 'FRAME', 100, 50, 400, 300, {
    clipsContent: true,
    layoutMode: 'NONE',
    cornerRadius: 0,
    topLeftRadius: 0,
    topRightRadius: 0,
    bottomRightRadius: 0,
    bottomLeftRadius: 0,
    cornerSmoothing: 0,
    layoutGrids: [],
    timelines: [{ id: '1:2', duration: 2 }],
    manualKeyframeTracks: { ROTATION: { keyframes: [{ time: 0, value: 0 }, { time: 2, value: 90 }] } },
    fills: [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 }, opacity: 1, visible: true, blendMode: 'NORMAL' }],
  });
  page.appendChild(root);

  const bg = shape('1:3', 'Background', 'RECTANGLE', 100, 50, 400, 300, {
    fills: [{ type: 'IMAGE', imageHash: 'abc123', scaleMode: 'FILL', imageTransform: [[1, 0, 0], [0, 1, 0]], scalingFactor: 0.5, rotation: 0, filters: { exposure: 0.1 }, visible: true, opacity: 1, blendMode: 'NORMAL' }],
    cornerRadius: 8, topLeftRadius: 8, topRightRadius: 8, bottomRightRadius: 8, bottomLeftRadius: 8, cornerSmoothing: 0.6,
    animations: { OPACITY: { timelineDuration: 2, tracks: [{ keyframes: [{ time: 0, value: 0 }, { time: 1, value: 1 }] }] } },
  });
  root.appendChild(bg);

  const masked = group('1:4', 'Masked', 120, 70, 200, 120);
  root.appendChild(masked);
  masked.appendChild(shape('1:5', 'Mask', 'RECTANGLE', 120, 70, 100, 100, { isMask: true, maskType: 'ALPHA' }));
  masked.appendChild(shape('1:6', 'Dot', 'ELLIPSE', 130, 80, 40, 40, { arcData: { startingAngle: 0, endingAngle: 6.283185307179586, innerRadius: 0 } }));
  masked.appendChild(shape('1:7', 'Hidden mask', 'RECTANGLE', 120, 70, 50, 50, { isMask: true, maskType: 'LUMINANCE', visible: false }));
  masked.appendChild(shape('1:8', 'Star \u2726 caf\u00e9 \ud83d\ude00', 'STAR', 200, 100, 60, 60, { pointCount: 5, innerRadius: 0.38 }));

  const black = [{ type: 'SOLID', color: { r: 0, g: 0, b: 0 }, opacity: 1, visible: true, blendMode: 'NORMAL' }];
  const red = [{ type: 'SOLID', color: { r: 1, g: 0, b: 0 }, opacity: 1, visible: true, blendMode: 'NORMAL' }];
  const title = 'Hello\nWorld';
  root.appendChild(textNode('1:9', 'Title', 120, 200, 200, 100, title, [
    { start: 0, end: 6, fontName: { family: 'Inter', style: 'Regular' }, fontSize: 20, fontWeight: 400, letterSpacing: { unit: 'PERCENT', value: 0 }, lineHeight: { unit: 'PIXELS', value: 24 }, fills: black },
    { start: 6, end: 11, fontName: { family: 'Inter', style: 'Bold' }, fontSize: 20, fontWeight: 700, letterSpacing: undefined, lineHeight: { unit: 'PIXELS', value: 24 }, fills: red },
  ], opts));

  root.appendChild(shape('1:10', 'Icon', 'VECTOR', 350, 70, 24, 24, {
    strokeCap: MIXED,
    strokes: black,
    fillGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L24 0L24 24Z' }, { windingRule: 'NONZERO', data: 'not a path' }],
    strokeGeometry: [{ windingRule: 'NONZERO', data: 'M0 0L1 0L1 1Z' }],
    vectorPaths: [{ windingRule: 'NONZERO', data: 'M0 0L24 0L24 24Z' }, { windingRule: 'NONE', data: 'M0 0L12 12' }],
    vectorNetwork: { vertices: [{ x: 0, y: 0 }, { x: 24, y: 0 }, { x: 24, y: 24 }], segments: [{ start: 0, end: 1 }, { start: 1, end: 2 }], regions: [] },
    unsupported: () => 1,
  }));

  const bool = shape('1:11', 'Bool', 'BOOLEAN_OPERATION', 300, 150, 80, 80, { booleanOperation: 'SUBTRACT' });
  root.appendChild(bool);
  bool.appendChild(shape('1:12', 'A', 'RECTANGLE', 300, 150, 80, 80));
  bool.appendChild(shape('1:13', 'B', 'ELLIPSE', 320, 170, 40, 40));

  const set = new Node({ id: '2:1', name: 'Buttons', type: 'COMPONENT_SET', width: 120, height: 40, absoluteTransform: at(600, 0) });
  page.appendChild(set);
  const comp = shape('2:2', 'State=Primary', 'COMPONENT', 600, 0, 120, 40);
  set.appendChild(comp);
  comp.appendChild(shape('2:3', 'Fill', 'RECTANGLE', 600, 0, 120, 40));
  const inst = shape('1:14', 'Button', 'INSTANCE', 120, 250, 120, 40, {
    overrides: [{ id: 'I1:14;2:3', overriddenFields: ['fills'] }],
    componentProperties: { Label: { type: 'TEXT', value: 'Go' } },
    reactions: [{ trigger: { type: 'ON_CLICK' }, actions: [{ type: 'BACK' }] }],
  });
  inst.getMainComponentAsync = async () => comp;
  root.appendChild(inst);
  inst.appendChild(shape('I1:14;2:3', 'Fill', 'RECTANGLE', 120, 250, 120, 40));

  root.appendChild(shape('1:15', 'Hidden', 'RECTANGLE', 0, 0, 10, 10, { visible: false }));

  const broken = shape('1:16', 'Broken', 'RECTANGLE', 450, 300, 20, 20, {
    cornerRadius: MIXED, topLeftRadius: 0, topRightRadius: 4, bottomRightRadius: 0, bottomLeftRadius: 4,
  });
  Object.defineProperty(broken, 'effects', {
    get() {
      throw new Error('Attempted to invoke callback with invalid id');
    },
    configurable: true,
    enumerable: true,
  });
  root.appendChild(broken);

  const nested = shape('1:17', 'Nested', 'FRAME', 100, 400, 300, 100, { clipsContent: false, layoutMode: 'HORIZONTAL', itemSpacing: 8, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2, primaryAxisSizingMode: 'AUTO', counterAxisSizingMode: 'FIXED', layoutPositioning: 'AUTO', itemReverseZIndex: false });
  root.appendChild(nested);
  const body = opts.bodyText ?? 'Body copy';
  nested.appendChild(textNode('1:18', 'Body', 104, 402, 200, 20, body, [
    { start: 0, end: body.length, fontName: { family: 'Inter', style: 'Regular' }, fontSize: 14, fontWeight: 400, letterSpacing: { unit: 'PERCENT', value: 0 }, lineHeight: { unit: 'AUTO' }, fills: black },
  ], opts, { textAutoResize: 'WIDTH_AND_HEIGHT' }));
  nested.appendChild(shape('1:19', 'Chip', 'RECTANGLE', 310, 402, 40, 20));

  // exportAsync on every node: PNG bytes whose length follows the pixel count
  const exporter = (n: Node) => async (o: Any) => {
    if (o?.format === 'SVG_STRING') {
      log.exports.push({ id: n.id, scale: 1, ok: true });
      return `<svg width="${n.width}" height="${n.height}" viewBox="0 0 ${n.width} ${n.height}" fill="none" xmlns="http://www.w3.org/2000/svg"><rect id="${n.name}" width="${n.width}" height="${n.height}" fill="#FF0000"/></svg>`;
    }
    const scale = o?.constraint?.value ?? 1;
    const ok = !(n.id === '1:17' && opts.nestedExportMaxScale !== undefined && scale > opts.nestedExportMaxScale);
    log.exports.push({ id: n.id, scale, ok });
    if (!ok) throw new Error('Export failed: out of memory');
    return fakePng(64 + Math.round((n.width * scale) / 4), n.id.length);
  };
  const index = (n: Node): void => {
    byId.set(n.id, n);
    if (n.type !== 'DOCUMENT' && n.type !== 'PAGE') n.exportAsync = exporter(n);
    for (const c of n._children ?? []) index(c);
  };
  index(doc);

  const images: Record<string, Uint8Array> = { abc123: fakePng(300, 3), big999: fakePng(5000, 4) };
  const figma: Any = {
    mixed: MIXED,
    root: doc,
    currentPage: cover,
    async setCurrentPageAsync(p: Node) {
      log.pageSwitches.push(p.id);
      figma.currentPage = p;
    },
    async getNodeByIdAsync(id: string) {
      const n = byId.get(id);
      return n && !n.removed ? n : null;
    },
    getImageByHash(hash: string) {
      const bytes = images[hash];
      return bytes ? { hash, getBytesAsync: async () => bytes } : null;
    },
    base64Encode(b: Uint8Array) {
      return Buffer.from(b).toString('base64');
    },
    async loadFontAsync(f: { family: string; style: string }) {
      log.fonts.push(`${f.family} ${f.style}`);
    },
  };

  const snapshot = (): string => {
    const lines: string[] = [];
    const walk = (n: Node, d: number): void => {
      lines.push(`${'  '.repeat(d)}${n.id} ${n.name} ${n.characters ?? ''}`);
      for (const c of n._children ?? []) walk(c, d + 1);
    };
    walk(doc, 0);
    return lines.join('\n');
  };
  return { figma, byId, pages: [cover, page], log, snapshot };
}

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (...args: string[]) => (...a: Any[]) => Promise<Any>;

/** Runs a paste text (banner plus script) the way use_figma does: wrapped in an async function, figma in scope. */
export async function runPaste(text: string, figma: Any): Promise<Any> {
  const fn = new AsyncFunction('figma', text);
  const value = await fn(figma);
  // use_figma JSON-serializes the return value: do the same so the test sees exactly what Claude saves
  return JSON.parse(JSON.stringify(value));
}
