// Structural diff between two documents (ARCHITECTURE.md section 3.2, `Change`; `aeb diff` prints the result).
//
// Rules:
// - Objects are compared key by key; a key present on one side only is `added` (b only) or `removed` (a only).
// - Arrays whose elements are objects carrying a string `id` are matched by id (layers, comps, items, masks, folders, footage,
//   fonts, assets), so an inserted layer does not shift every later one into a change; other arrays are compared by index.
//   A matched or removed element is addressed by its index in `a`, an added element by its index in `b`.
// - Numbers that differ within the readback tolerance of section 11.3 (1e-3 relative, 1e-3 absolute below 1) are reported
//   as `changed` with `tolerance: 'readback'`; every other difference carries `tolerance: 'exact'`. Callers that compare an
//   export against its build filter on the tolerance; callers comparing two authored documents keep everything.
// - Pointers are RFC 6901 JSON pointers.

import type { Change } from './types.ts';
import { escapePointer } from './walk.ts';

export const READBACK_REL = 1e-3;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasStringId(value: unknown): value is { id: string } {
  return isRecord(value) && typeof value.id === 'string';
}

function withinReadback(a: number, b: number): boolean {
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return Math.abs(a - b) <= READBACK_REL * Math.max(1, Math.abs(b));
}

function diffInto(a: unknown, b: unknown, pointer: string, out: Change[]): void {
  if (a === b) return;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return;
    out.push({ pointer, kind: 'changed', before: a, after: b, tolerance: withinReadback(a, b) ? 'readback' : 'exact' });
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length > 0 && b.length > 0 && a.every(hasStringId) && b.every(hasStringId)) {
      diffById(a, b, pointer, out);
      return;
    }
    const n = Math.min(a.length, b.length);
    for (let i = 0; i < n; i++) diffInto(a[i], b[i], `${pointer}/${i}`, out);
    for (let i = n; i < a.length; i++) out.push({ pointer: `${pointer}/${i}`, kind: 'removed', before: a[i], tolerance: 'exact' });
    for (let i = n; i < b.length; i++) out.push({ pointer: `${pointer}/${i}`, kind: 'added', after: b[i], tolerance: 'exact' });
    return;
  }
  if (isRecord(a) && isRecord(b)) {
    for (const key of Object.keys(a)) {
      const childPointer = `${pointer}/${escapePointer(key)}`;
      if (!(key in b)) out.push({ pointer: childPointer, kind: 'removed', before: a[key], tolerance: 'exact' });
      else diffInto(a[key], b[key], childPointer, out);
    }
    for (const key of Object.keys(b)) {
      if (!(key in a)) out.push({ pointer: `${pointer}/${escapePointer(key)}`, kind: 'added', after: b[key], tolerance: 'exact' });
    }
    return;
  }
  out.push({ pointer, kind: 'changed', before: a, after: b, tolerance: 'exact' });
}

function diffById(a: { id: string }[], b: { id: string }[], pointer: string, out: Change[]): void {
  const bIndex = new Map<string, number>();
  b.forEach((item, i) => {
    if (!bIndex.has(item.id)) bIndex.set(item.id, i);
  });
  const seen = new Set<string>();
  a.forEach((item, i) => {
    const j = bIndex.get(item.id);
    if (j === undefined || seen.has(item.id)) {
      out.push({ pointer: `${pointer}/${i}`, kind: 'removed', before: item, tolerance: 'exact' });
      return;
    }
    seen.add(item.id);
    diffInto(item, b[j], `${pointer}/${i}`, out);
  });
  b.forEach((item, j) => {
    if (!seen.has(item.id)) out.push({ pointer: `${pointer}/${j}`, kind: 'added', after: item, tolerance: 'exact' });
  });
}

/** Every difference between `a` and `b`, in document order of `a` then the additions of `b`. */
export function diff(a: unknown, b: unknown): Change[] {
  const out: Change[] = [];
  diffInto(a, b, '', out);
  return out;
}

/** The changes of `diff(a, b)` beyond readback noise. */
export function exactChanges(changes: Change[]): Change[] {
  return changes.filter((change) => change.tolerance !== 'readback');
}
