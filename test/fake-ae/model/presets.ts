// layer.applyPreset(file) for gradient presets, with both failure signatures (section 6.6, probe p02).
//
// Measured (p02): the .ffx path (tdix values, even the paint matchName) is irrelevant when a G-Fill or G-Stroke
// group, or its Colors property, is selected: the Colors stream lands in the selection (cases A..L). With nothing
// selected, a new "Shape Layer N" appears at the top of the comp and receives the gradient (H2: numLayers 2 -> 3).
// With only a layer selected, a new "Group N" holding only a new paint of the preset's kind is appended to that
// layer's Contents (M2..Q2: Root Vectors numProperties grows by one); when that paint matchName is the plain
// ADBE Vector Graphic - Fill, AE throws "internal verification failure, sorry! {unexpected match name searched
// for in group}" and the Group 2 with a plain Fill is still appended (N2). The raw AEUX template with its
// `rampPoint` placeholders is accepted without an error and ignored, leaving the default stream that a saved
// project does not serialize (F0). Stops written unsorted come back sorted (L2). The comp does not need to be in
// the viewer and AE need not be frontmost (I2).
// The stops the fake records on the receiving Grad Colors property (GradState.stops) are the ones the file carries,
// parsed with src/ae/rifx.ts parsePropMap from the GCst stream exactly as Node reads them from a saved project, then
// sorted by position; the saved project writes them back in AE's prop.map layout.
import { parsePropMap, rifxForm, walkRifx, chunkMatchName, type GradientStops } from '../../../src/ae/rifx.ts';
import type { FakeAe } from '../host.ts';
import { aeError, paramError } from '../types.ts';
import { FileApi } from './files.ts';
import type { CompItemApi } from './items.ts';
import { type LayerApi, ShapeLayerApi } from './layers.ts';
import { addPropertyTo, GroupNode, PropNode, type TreeNode } from './props.ts';

const GRAD = 'ADBE Vector Grad Colors';
const PAINTS = new Set(['ADBE Vector Graphic - G-Fill', 'ADBE Vector Graphic - G-Stroke']);

interface Preset {
  /** The tdmn path inside the preset, sentinel removed. */
  path: string[];
  /** The paint matchName the path names (the element before Grad Colors). */
  paint: string;
  /** The sorted stops, or null when the stream is the raw placeholder template (AE ignores it). */
  stops: GradientStops | null;
  /** The same stops as the prop.map XML a saved project carries. */
  xml: string | null;
}

function readPreset(host: FakeAe, file: FileApi): Preset {
  const buf = host._vfs.readFile(file._vpath);
  if (buf === null) throw aeError(`Unable to apply preset: the file ${file.displayName} does not exist.`);
  let form = '';
  try {
    form = rifxForm(buf);
  } catch {
    throw aeError(`Unable to apply preset: ${file.displayName} is not an animation preset.`);
  }
  if (form !== 'FaFX') throw aeError(`Unable to apply preset: ${file.displayName} is not an animation preset.`);
  const chunks = walkRifx(buf);
  const path: string[] = [];
  for (const c of chunks) {
    if (c.id !== 'tdmn') continue;
    const mn = chunkMatchName(c);
    if (mn === 'ADBE End of path sentinel') break;
    path.push(mn);
  }
  let blob: string | null = null;
  let inStream = -1;
  for (const c of chunks) {
    if (c.id === 'LIST' && c.listType === 'GCst') inStream = c.depth;
    else if (inStream >= 0 && c.depth <= inStream) inStream = -1;
    if (inStream >= 0 && c.id === 'Utf8') {
      const s = c.data.toString('utf8');
      if (s.startsWith('<?xml') || s.startsWith('<prop.map')) {
        blob = s;
        break;
      }
    }
  }
  let stops: GradientStops | null = null;
  if (blob !== null && !/rampPoint|midPoint|\.opacity/.test(blob)) {
    try {
      stops = sortStops(parsePropMap(blob));
    } catch {
      stops = null;
    }
  }
  const gi = path.indexOf(GRAD);
  const paint = gi > 0 ? (path[gi - 1] as string) : 'ADBE Vector Graphic - G-Fill';
  return { path, paint, stops, xml: stops === null ? null : propMapXml(stops) };
}

function sortStops(s: GradientStops): GradientStops {
  return { color: [...s.color].sort((a, b) => a.pos - b.pos), alpha: [...s.alpha].sort((a, b) => a.pos - b.pos) };
}

const f8 = (x: number): string => x.toFixed(8);

/** The Gradient Color Data blob in the layout AE writes (the one parsePropMap reads). */
export function propMapXml(s: GradientStops): string {
  const stop = (n: number, key: string, floats: number[]): string =>
    `<prop.pair>\n<key>Stop-${n}</key>\n<prop.list>\n<prop.pair>\n<key>${key}</key>\n<array>\n<array.type><float/></array.type>\n${floats.map((f) => `<float>${f8(f)}</float>`).join('\n')}\n</array>\n</prop.pair>\n</prop.list>\n</prop.pair>\n`;
  const section = (name: string, key: string, rows: number[][]): string =>
    `<prop.pair>\n<key>${name}</key>\n<prop.list>\n<prop.pair>\n<key>Stops List</key>\n<prop.list>\n${rows.map((r, i) => stop(i, key, r)).join('')}</prop.list>\n</prop.pair>\n<prop.pair>\n<key>Stops Size</key>\n<int type='unsigned' size='32'>${rows.length}</int>\n</prop.pair>\n</prop.list>\n</prop.pair>\n`;
  return (
    `<?xml version='1.0'?>\n<prop.map version='4'>\n<prop.list>\n<prop.pair>\n<key>Gradient Color Data</key>\n<prop.list>\n` +
    section('Alpha Stops', 'Stops Alpha', s.alpha.map((a) => [a.pos, a.mid, a.a])) +
    section('Color Stops', 'Stops Color', s.color.map((c) => [c.pos, c.mid, c.rgb[0], c.rgb[1], c.rgb[2], 1])) +
    `</prop.list>\n</prop.pair>\n<prop.pair>\n<key>Gradient Colors</key>\n<string>1.0</string>\n</prop.pair>\n</prop.list>\n</prop.map>\n`
  );
}

function paintOf(n: TreeNode): GroupNode | null {
  if (n.isGroup() && PAINTS.has(n.mn)) return n;
  if (!n.isGroup() && n.mn === GRAD && n.parent && PAINTS.has(n.parent.mn)) return n.parent;
  return null;
}

function writeStops(paint: GroupNode, preset: Preset, file: FileApi): void {
  const colors = paint.prop(GRAD) as PropNode;
  if (preset.stops === null || !colors.grad) return;
  colors.grad.stops = { color: preset.stops.color.map((c) => ({ ...c, rgb: [...c.rgb] as typeof c.rgb })), alpha: preset.stops.alpha.map((a) => ({ ...a })) };
  colors.grad.xml = preset.xml;
  colors.grad.preset = file.displayName;
}

export function applyPreset(host: FakeAe, layer: LayerApi, file: unknown): void {
  if (!(file instanceof FileApi)) throw paramError('applyPreset', 1, 'Value is not a File.');
  const preset = readPreset(host, file);
  const comp: CompItemApi = layer._comp;
  host._advance(15); // 5 to 23 ms per apply (measured p02)
  if (preset.stops === null) host._trap('preset-raw-template', layer._path(), 'the stream holds placeholders or no blob; AE ignores it without an error');
  // 1. a selected G-Fill / G-Stroke (or its Colors property) anywhere in the comp receives the stream
  const targets: GroupNode[] = [];
  for (const l of comp._layers) for (const n of l._root.descendants()) if (n.selected) {
    const p = paintOf(n);
    if (p && !targets.includes(p)) targets.push(p);
  }
  if (targets.length > 0) {
    for (const p of targets) writeStops(p, preset, file);
    return;
  }
  // 2. layers selected, no property: a new Group with a new paint of the preset's kind is appended
  const selected = comp._layers.filter((l) => l._selected);
  if (selected.length > 0) {
    for (const l of selected) {
      const root = l._root.group('ADBE Root Vectors Group');
      if (!root) continue;
      const g = addPropertyTo(host, root, 'ADBE Vector Group') as GroupNode;
      const contents = g.group('ADBE Vectors Group') as GroupNode;
      const kind = PAINTS.has(preset.paint) || preset.paint === 'ADBE Vector Graphic - Fill' ? preset.paint : 'ADBE Vector Graphic - G-Fill';
      const paint = addPropertyTo(host, contents, kind) as GroupNode;
      host._trap('preset-layer-only', l._path(), `a new ${g.name} with a new ${paint.name} was appended to Contents`);
      if (kind === 'ADBE Vector Graphic - Fill') {
        host._trap('preset-fill-leaf', l._path(), 'path leaf is a plain Fill');
        throw aeError('internal verification failure, sorry! {unexpected match name searched for in group}', 'preset-fill-leaf');
      }
      writeStops(paint, preset, file);
    }
    return;
  }
  // 3. nothing selected: a new shape layer receives the gradient
  const sl = comp.layers.addShape() as ShapeLayerApi;
  const root = sl._root.group('ADBE Root Vectors Group') as GroupNode;
  const g = addPropertyTo(host, root, 'ADBE Vector Group') as GroupNode;
  const contents = g.group('ADBE Vectors Group') as GroupNode;
  const kind = PAINTS.has(preset.paint) ? preset.paint : 'ADBE Vector Graphic - G-Fill';
  const paint = addPropertyTo(host, contents, kind) as GroupNode;
  writeStops(paint, preset, file);
  // the new paint is left selected (measured p02 H2: selectedProperties 1 after the apply)
  paint.selected = true;
  host._trap('preset-nothing-selected', comp._path(), `a new ${sl._name} received the gradient`);
}
