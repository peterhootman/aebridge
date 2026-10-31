// The per-kind indexes of a shape layer's contents: fill(n), stroke(n), path(n), gradient(n) and rect(n) count in AE contents
// order, depth first, the order `aeb ls --contents` prints (section 7.2). Both the listing and the handles read this one walk,
// so an index printed by ls is always the index a script can use. n is 0-based (P2-13).
import type { Layer, ShapeItem } from '../../ir/types.ts';

export type ItemFamily = 'fill' | 'stroke' | 'path' | 'rect' | 'gradient';

export interface ContentEntry {
  item: ShapeItem;
  /** Layer-relative plain JSON pointer of the item. */
  pointer: string;
  depth: number;
  /** Its handles: one, or two on a squircle path (path(n) and rect(m), section 7.2). */
  handles: string[];
}

const FAMILY: Partial<Record<ShapeItem['kind'], string>> = { gradientFill: 'gradient', gradientStroke: 'gradient' };

export function contentEntries(layer: Layer): ContentEntry[] {
  if (layer.kind !== 'shape') return [];
  const out: ContentEntry[] = [];
  const counters = new Map<string, number>();
  const next = (family: string): string => {
    const n = counters.get(family) ?? 0;
    counters.set(family, n + 1);
    return `${family}(${n})`;
  };
  const stack: { item: ShapeItem; pointer: string; depth: number }[] = [];
  for (let i = layer.contents.length - 1; i >= 0; i--) stack.push({ item: layer.contents[i] as ShapeItem, pointer: `/contents/${i}`, depth: 0 });
  while (stack.length > 0) {
    const { item, pointer, depth } = stack.pop() as { item: ShapeItem; pointer: string; depth: number };
    const handles = [next(FAMILY[item.kind] ?? item.kind)];
    if (item.kind === 'path' && item.squircle !== undefined) handles.push(next('rect'));
    out.push({ item, pointer, depth, handles });
    if (item.kind === 'group') {
      for (let i = item.items.length - 1; i >= 0; i--) stack.push({ item: item.items[i] as ShapeItem, pointer: `${pointer}/items/${i}`, depth: depth + 1 });
    }
  }
  return out;
}

export function itemAt(layer: Layer, family: ItemFamily, n: number): ContentEntry | undefined {
  const handle = `${family}(${n})`;
  return contentEntries(layer).find((e) => e.handles.includes(handle));
}

/** What a shape layer can be asked for, for the error that names a missing index. */
export function listHandles(layer: Layer): string {
  const names = contentEntries(layer).flatMap((e) => e.handles).filter((h) => /^(fill|stroke|path|rect|gradient)\(/.test(h));
  return names.length > 0 ? names.join(', ') : 'nothing addressable';
}
