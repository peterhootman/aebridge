// One DumpNode (src/ir/types.ts, section 9.2 per-node checklist). Every field is read on its own guard so a
// failing read costs that field only. Geometry: fillGeometry and strokeGeometry on every type except GROUP
// (no GeometryMixin) and SLICE; vectorPaths and vectorNetwork on VECTOR and TEXT_PATH, vectorNetwork read
// once per node, never per subpath (penpot-exporter-figma-plugin, partials/transformVectorPaths.ts 52-76,
// MPL-2.0: per-subpath reads crashed Figma's WASM on big vectors).

import { MCP_GEOMETRY_DROPPED, isNoSuchProperty, message, platformError, warn } from './errors.ts';
import { readText } from './text.ts';
import { KNOWN, typeOf } from './walk.ts';
import { get, matrix, plain, put, rect, type Kind } from './value.ts';
import type { Ctx, FNode, Rec } from './types.ts';

const IDENTITY = [[1, 0, 0], [0, 1, 0]];

const FIELDS: [string, Kind][] = [
  ['maskType', 's'], ['clipsContent', 'b'],
  ['fills', 'a'], ['strokes', 'a'], ['strokeWeight', 'n'], ['strokeAlign', 's'], ['strokeCap', 's'], ['strokeJoin', 's'],
  ['strokeMiterLimit', 'n'], ['dashPattern', 'a'], ['strokeTopWeight', 'n'], ['strokeRightWeight', 'n'], ['strokeBottomWeight', 'n'],
  ['strokeLeftWeight', 'n'], ['cornerRadius', 'n'], ['topLeftRadius', 'n'], ['topRightRadius', 'n'], ['bottomRightRadius', 'n'],
  ['bottomLeftRadius', 'n'], ['cornerSmoothing', 'n'], ['arcData', 'o'], ['pointCount', 'n'], ['innerRadius', 'n'],
  ['booleanOperation', 's'], ['effects', 'a'], ['effectStyleId', 's'], ['fillStyleId', 's'], ['strokeStyleId', 's'],
  ['textStyleId', 's'], ['layoutMode', 's'], ['itemReverseZIndex', 'b'], ['layoutPositioning', 's'],
  ['primaryAxisSizingMode', 's'], ['counterAxisSizingMode', 's'], ['itemSpacing', 'n'], ['paddingLeft', 'n'],
  ['paddingRight', 'n'], ['paddingTop', 'n'], ['paddingBottom', 'n'], ['layoutGrids', 'a'], ['exportSettings', 'a'],
  ['overrides', '*'], ['componentProperties', '*'],
];

// String fields whose schema is an enum: a value outside it is parked in unknown instead of failing the reply.
const ENUMS: Record<string, string[]> = {
  maskType: ['ALPHA', 'VECTOR', 'LUMINANCE'],
  strokeAlign: ['INSIDE', 'OUTSIDE', 'CENTER'],
  booleanOperation: ['UNION', 'INTERSECT', 'SUBTRACT', 'EXCLUDE'],
};

const PATH_DATA = /^\s*[Mm][\sMmLlHhVvCcSsQqTtAaZz0-9eE.,+-]*$/;

/** Reads one geometry list; NONE entries (open, stroke-only subpaths) go to unknown[key + 'None'] because the schema's enum lacks NONE. */
function paths(ctx: Ctx, node: FNode, id: string, key: string, out: Rec, unk: Rec, errors: string[]): void {
  let v: unknown;
  try {
    if (!(key in node)) return;
    v = node[key];
  } catch (e) {
    if (!isNoSuchProperty(e)) {
      errors.push(key + ': ' + message(e));
      platformError(ctx, id, key, e);
    }
    return;
  }
  if (!Array.isArray(v)) return;
  const ok: Rec[] = [];
  const none: Rec[] = [];
  let bad = 0;
  v.forEach((p: Rec, index: number) => {
    const data = p && typeof p.data === 'string' ? p.data : '';
    const rule = p ? p.windingRule : undefined;
    if (!data.trim() || !PATH_DATA.test(data)) bad++;
    else if (rule === 'NONZERO' || rule === 'EVENODD') ok.push({ windingRule: rule, data });
    else if (rule === 'NONE') none.push({ index, data });
    else bad++;
  });
  out[key] = ok;
  if (none.length) unk[key + 'None'] = none;
  if (bad) warn(ctx, MCP_GEOMETRY_DROPPED, id, key + ': ' + bad + ' unparsable entr' + (bad === 1 ? 'y' : 'ies'));
}

async function components(ctx: Ctx, node: FNode, type: string, out: Rec): Promise<void> {
  try {
    if (type === 'COMPONENT') {
      out.componentId = String(node.id);
      const p = node.parent;
      if (p && p.type === 'COMPONENT_SET') out.componentSetId = String(p.id);
    } else if (type === 'INSTANCE') {
      const main = typeof node.getMainComponentAsync === 'function' ? await node.getMainComponentAsync() : node.mainComponent;
      if (main) {
        out.componentId = String(main.id);
        out.mainComponentId = String(main.id);
        try {
          const p = main.parent;
          if (p && p.type === 'COMPONENT_SET') out.componentSetId = String(p.id);
        } catch {
          // a remote or soft-deleted main component has no readable parent
        }
      }
    }
  } catch (e) {
    platformError(ctx, String(out.id), 'mainComponent', e);
  }
}

export interface NodeOpts {
  parentId: string | null;
  childIds: string[];
  maskedBy?: string;
}

/** The DumpNode for one node, without exportPng, text.measured and motion (the caller adds those). */
export async function serializeNode(ctx: Ctx, node: FNode, opts: NodeOpts): Promise<Rec> {
  const id = String(get(ctx, node, 'id') ?? '?');
  const type = typeOf(node);
  const unk: Rec = {};
  const out: Rec = { id, name: String(get(ctx, node, 'name') ?? ''), type };
  const vis = get(ctx, node, 'visible');
  const locked = get(ctx, node, 'locked');
  out.visible = vis !== false;
  out.locked = locked === true;
  out.parentId = opts.parentId;
  out.childIds = opts.childIds;
  out.absoluteTransform = matrix(get(ctx, node, 'absoluteTransform')) || IDENTITY;
  out.relativeTransform = matrix(get(ctx, node, 'relativeTransform')) || IDENTITY;
  const w = get(ctx, node, 'width');
  const h = get(ctx, node, 'height');
  out.size = [typeof w === 'number' && isFinite(w) ? w : 0, typeof h === 'number' && isFinite(h) ? h : 0];
  const bbox = rect(get(ctx, node, 'absoluteBoundingBox'));
  out.absoluteBoundingBox = bbox;
  const op = get(ctx, node, 'opacity');
  out.opacity = typeof op === 'number' && isFinite(op) ? op : 1;
  const bm = get(ctx, node, 'blendMode');
  out.blendMode = typeof bm === 'string' ? bm : 'PASS_THROUGH';
  out.isMask = get(ctx, node, 'isMask') === true;
  if (opts.maskedBy) out.maskedBy = opts.maskedBy;
  const rot = get(ctx, node, 'rotation');
  if (typeof rot === 'number' && isFinite(rot)) unk.rotation = rot;

  if (!KNOWN.has(type)) {
    unk.id = id;
    unk.name = out.name;
    unk.type = type;
    unk.bounds = bbox;
    out.unknown = unk;
    return out;
  }
  if ('absoluteRenderBounds' in node) {
    const rb = get(ctx, node, 'absoluteRenderBounds');
    out.absoluteRenderBounds = rb === null ? null : rect(rb);
  }
  if (type === 'SLICE') {
    if (bbox) out.sliceBounds = bbox;
    put(ctx, out, unk, 'exportSettings', get(ctx, node, 'exportSettings'), 'a');
    if (Object.keys(unk).length) out.unknown = unk;
    return out;
  }

  for (const [k, kind] of FIELDS) put(ctx, out, unk, k, get(ctx, node, k), kind);
  for (const k of Object.keys(ENUMS)) {
    const v = out[k];
    if (v !== undefined && (ENUMS[k] as string[]).indexOf(v as string) < 0) {
      unk[k] = v;
      delete out[k];
    }
  }
  if (ctx.args.variables) put(ctx, out, unk, 'boundVariables', get(ctx, node, 'boundVariables'), '*');

  const geoErrors: string[] = [];
  if (type !== 'GROUP' && type !== 'TRANSFORM_GROUP') {
    paths(ctx, node, id, 'fillGeometry', out, unk, geoErrors);
    paths(ctx, node, id, 'strokeGeometry', out, unk, geoErrors);
  }
  if (type === 'VECTOR' || type === 'TEXT_PATH') {
    paths(ctx, node, id, 'vectorPaths', out, unk, geoErrors);
    try {
      if ('vectorNetwork' in node) {
        const vn = plain(ctx, node.vectorNetwork);
        if (vn !== undefined) out.vectorNetwork = vn;
      }
    } catch (e) {
      geoErrors.push('vectorNetwork: ' + message(e));
      platformError(ctx, id, 'vectorNetwork', e);
    }
  }
  if (geoErrors.length) out.geometryError = geoErrors.join('; ');

  await components(ctx, node, type, out);
  if (type === 'TEXT' || type === 'TEXT_PATH') out.text = readText(ctx, node, id, unk);
  if (Object.keys(unk).length) out.unknown = unk;
  return out;
}
