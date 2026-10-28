// Iterative pre-order walk over an AeirProject with an explicit stack (ARCHITECTURE.md section 4, ir row).
//
// Kinds and the order children are visited in:
//   comp   -> its layers, top first (layers[0] is AE layer 1)
//   layer  -> the keys of its own animated properties (transform, opacity, timeRemap, doc, animators), then masks, effects and,
//             on a shape layer, its contents in AE order
//   item   -> the keys of its own animated properties, then (groups) its items
//   mask   -> the keys of path, opacity, feather and expansion
//   effect -> the keys of its animated parameters
//   key    -> nothing
// The visitor receives the node, its JSON pointer into the document, the parent node (the document for a comp, the comp for a
// layer, the layer or group for an item, the owning Animated object for a key) and the kind. Returning false skips the node's
// children. Origins, `extra` trees, styles and markers are not visited: they hold no typed keyframes.

import type { AeirProject } from './types.ts';

export type WalkKind = 'comp' | 'layer' | 'item' | 'mask' | 'effect' | 'key';
export type WalkVisitor = (node: unknown, pointer: string, parent: unknown, kind: WalkKind) => void | false;

interface Frame {
  node: unknown;
  pointer: string;
  parent: unknown;
  kind: WalkKind;
}

// Properties under which no typed keyframe lives, or that are visited as nodes of their own.
const KEY_SCAN_STOP = new Set(['items', 'contents', 'masks', 'effects', 'layers', 'styles', 'markers', 'origin', 'extra', 'ae', 'authored', 'baked', 'place', 'crop', 'createdBy', 'matte', 'squircle', 'stops', 'keys']);

export function escapePointer(segment: string | number): string {
  return String(segment).replace(/~/g, '~0').replace(/\//g, '~1');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isAnimatedWithKeys(value: unknown): value is { keys: unknown[] } {
  return isRecord(value) && Array.isArray(value.keys);
}

/** Pushes one frame per keyframe found under `node` (not descending into child nodes), in document order, onto `out`. */
function collectKeyFrames(node: unknown, pointer: string, out: Frame[], depth = 0): void {
  if (depth > 12) return;
  if (Array.isArray(node)) {
    node.forEach((child, i) => collectKeyFrames(child, `${pointer}/${i}`, out, depth + 1));
    return;
  }
  if (!isRecord(node)) return;
  for (const [key, value] of Object.entries(node)) {
    if (KEY_SCAN_STOP.has(key)) continue;
    const childPointer = `${pointer}/${escapePointer(key)}`;
    if (isAnimatedWithKeys(value)) {
      value.keys.forEach((k, i) => out.push({ node: k, pointer: `${childPointer}/keys/${i}`, parent: value, kind: 'key' }));
    } else if (typeof value === 'object' && value !== null) {
      collectKeyFrames(value, childPointer, out, depth + 1);
    }
  }
}

function childrenOf(frame: Frame): Frame[] {
  const { node, pointer, kind } = frame;
  const out: Frame[] = [];
  if (!isRecord(node)) return out;
  switch (kind) {
    case 'comp': {
      const layers = Array.isArray(node.layers) ? node.layers : [];
      layers.forEach((layer, i) => out.push({ node: layer, pointer: `${pointer}/layers/${i}`, parent: node, kind: 'layer' }));
      break;
    }
    case 'layer': {
      collectKeyFrames(node, pointer, out);
      const masks = Array.isArray(node.masks) ? node.masks : [];
      masks.forEach((mask, i) => out.push({ node: mask, pointer: `${pointer}/masks/${i}`, parent: node, kind: 'mask' }));
      const effects = Array.isArray(node.effects) ? node.effects : [];
      effects.forEach((effect, i) => out.push({ node: effect, pointer: `${pointer}/effects/${i}`, parent: node, kind: 'effect' }));
      const contents = Array.isArray(node.contents) ? node.contents : [];
      contents.forEach((item, i) => out.push({ node: item, pointer: `${pointer}/contents/${i}`, parent: node, kind: 'item' }));
      break;
    }
    case 'item': {
      collectKeyFrames(node, pointer, out);
      const items = Array.isArray(node.items) ? node.items : [];
      items.forEach((item, i) => out.push({ node: item, pointer: `${pointer}/items/${i}`, parent: node, kind: 'item' }));
      break;
    }
    case 'mask':
    case 'effect':
      collectKeyFrames(node, pointer, out);
      break;
    case 'key':
      break;
  }
  return out;
}

export function walk(doc: AeirProject, visit: WalkVisitor): void {
  const stack: Frame[] = [];
  const comps = Array.isArray(doc.comps) ? doc.comps : [];
  for (let i = comps.length - 1; i >= 0; i--) {
    stack.push({ node: comps[i], pointer: `/comps/${i}`, parent: doc, kind: 'comp' });
  }
  while (stack.length > 0) {
    const frame = stack.pop() as Frame;
    const result = visit(frame.node, frame.pointer, frame.parent, frame.kind);
    if (result === false) continue;
    const children = childrenOf(frame);
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i] as Frame);
  }
}
