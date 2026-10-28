// The Phase 0 and 1 check of ARCHITECTURE 4 (fake-ae row) and 12.2: the ExportDoc the fake's own
// aeb-export.jsx --full run produced against the build's expected.export.json. Leaves are matched by matchName
// path (indexed children by propertyIndex, the form src/ae/typed-map.ts reads) and named by their typed-map
// pointer in the report; values are compared under the 11.3 readback tolerances. The expected document lists
// only what the build wrote, so every expected leaf must be present and equal while the export may carry more
// (the full tree, extra ae-block flags, layer ids AE assigned).
import { lookup } from '../../src/ae/matchnames.ts';
import { fromMatchPath } from '../../src/ae/typed-map.ts';
import type { ExportDoc, PropertyGroup, RawProperty } from '../../src/ir/types.ts';

export interface ExportDiff {
  /** comp id / layer token / matchName path. */
  at: string;
  /** The typed-map pointer of the leaf, when it has one. */
  pointer?: string;
  why: string;
  expected?: unknown;
  actual?: unknown;
}

type Leaf = RawProperty;
type Group = PropertyGroup;

const isGroup = (n: Group | Leaf): n is Group => Array.isArray((n as Group).children);

/** Leaves keyed by matchName path; children of indexed groups carry ':<propertyIndex>'. */
export function flattenProps(g: Group): Map<string, { leaf: Leaf; path: string[] }> {
  const out = new Map<string, { leaf: Leaf; path: string[] }>();
  const stack: { g: Group; path: string[] }[] = [{ g, path: [] }];
  while (stack.length > 0) {
    const { g: cur, path } = stack.pop() as { g: Group; path: string[] };
    const indexed = lookup(cur.mn)?.indexed ?? false;
    cur.children.forEach((c, i) => {
      const seg = indexed ? `${c.mn}:${i + 1}` : c.mn;
      const p = [...path, seg];
      if (isGroup(c)) stack.push({ g: c, path: p });
      else out.set(p.join('/'), { leaf: c, path: p });
    });
  }
  return out;
}

function groupsOf(g: Group): Map<string, Group> {
  const out = new Map<string, Group>();
  const stack: { g: Group; path: string[] }[] = [{ g, path: [] }];
  while (stack.length > 0) {
    const { g: cur, path } = stack.pop() as { g: Group; path: string[] };
    const indexed = lookup(cur.mn)?.indexed ?? false;
    cur.children.forEach((c, i) => {
      if (!isGroup(c)) return;
      const p = [...path, indexed ? `${c.mn}:${i + 1}` : c.mn];
      out.set(p.join('/'), c);
      stack.push({ g: c, path: p });
    });
  }
  return out;
}

function close(a: number, b: number, kind: 'time' | 'color' | 'ease' | 'path' | 'scalar'): boolean {
  if (kind === 'time') return Math.abs(a - b) <= 1e-4;
  if (kind === 'color') return Math.abs(a - b) <= 1 / 255 + 1e-12;
  if (kind === 'path') return Math.abs(a - b) <= 1e-3;
  return Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b));
}

/** Expected must be contained in actual: arrays equal in length, object keys of expected present, numbers within tolerance. */
function contains(actual: unknown, expected: unknown, kind: 'time' | 'color' | 'ease' | 'path' | 'scalar', at: string, diffs: string[]): void {
  if (typeof expected === 'number') {
    if (typeof actual !== 'number' || !close(actual, expected, kind)) diffs.push(`${at}: ${JSON.stringify(actual)} vs ${expected}`);
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual) || actual.length !== expected.length) {
      diffs.push(`${at}: ${JSON.stringify(actual)?.slice(0, 120)} vs ${JSON.stringify(expected).slice(0, 120)}`);
      return;
    }
    expected.forEach((e, i) => contains(actual[i], e, kind, `${at}[${i}]`, diffs));
    return;
  }
  if (expected !== null && typeof expected === 'object') {
    if (actual === null || typeof actual !== 'object') {
      diffs.push(`${at}: ${JSON.stringify(actual)} vs an object`);
      return;
    }
    for (const k of Object.keys(expected)) {
      const sub = k === 't' ? 'time' : k === 'easeIn' || k === 'easeOut' ? 'ease' : kind;
      contains((actual as Record<string, unknown>)[k], (expected as Record<string, unknown>)[k], sub, `${at}.${k}`, diffs);
    }
    return;
  }
  if (actual !== expected) diffs.push(`${at}: ${JSON.stringify(actual)} vs ${JSON.stringify(expected)}`);
}

function leafKind(leaf: Leaf): 'color' | 'path' | 'scalar' {
  if (leaf.type === 'Color') return 'color';
  if (leaf.type === 'Shape') return 'path';
  return 'scalar';
}

const majorMinor = (v: string): string => /^(\d+\.\d+)/.exec(v)?.[1] ?? v;
const osToken = (v: string): string => (/^(mac|darwin|macintosh)/i.test(v) ? 'mac' : /^win/i.test(v) ? 'win' : v);

export function compareExports(actual: ExportDoc, expected: ExportDoc): ExportDiff[] {
  const out: ExportDiff[] = [];
  const top = (why: string, e: unknown, a: unknown): void => {
    out.push({ at: '', why, expected: e, actual: a });
  };
  if (actual.aebExport !== expected.aebExport) top('aebExport', expected.aebExport, actual.aebExport);
  if (actual.buildId !== expected.buildId) top('buildId', expected.buildId, actual.buildId);
  if (actual.scope !== expected.scope) top('scope', expected.scope, actual.scope);
  if (majorMinor(actual.app.version) !== majorMinor(expected.app.version)) top('app.version', expected.app.version, actual.app.version);
  if (osToken(actual.app.os) !== osToken(expected.app.os)) top('app.os', expected.app.os, actual.app.os);
  for (const ec of expected.comps) {
    const ac = actual.comps.find((c) => c.id === ec.id);
    if (!ac) {
      out.push({ at: ec.id, why: 'comp missing from the export' });
      continue;
    }
    const d: string[] = [];
    if (ac.name !== ec.name) d.push(`name: ${ac.name} vs ${ec.name}`);
    contains(ac.settings, ec.settings, 'scalar', 'settings', d);
    contains(ac.markers, ec.markers, 'scalar', 'markers', d);
    for (const m of d) out.push({ at: ec.id, why: m });
    for (const el of ec.layers) {
      const al = ac.layers.find((l) => l.identity.token === el.identity.token);
      const at = `${ec.id}/${el.identity.token}`;
      if (!al) {
        out.push({ at, why: 'layer missing from the export' });
        continue;
      }
      const ld: string[] = [];
      if (al.identity.name !== el.identity.name) ld.push(`identity.name: ${JSON.stringify(al.identity.name)} vs ${JSON.stringify(el.identity.name)}`);
      if (al.identity.comment !== el.identity.comment) ld.push(`identity.comment: ${JSON.stringify(al.identity.comment)} vs ${JSON.stringify(el.identity.comment)}`);
      contains(al.flags, el.flags, 'time', 'flags', ld);
      if (al.props.mn !== el.props.mn) ld.push(`props.mn: ${al.props.mn} vs ${el.props.mn}`);
      for (const m of ld) out.push({ at, why: m });
      const ag = groupsOf(al.props);
      for (const [p, g] of groupsOf(el.props)) {
        const a = ag.get(p);
        if (!a) {
          out.push({ at: `${at}/${p}`, why: 'group missing' });
          continue;
        }
        if (g.name !== undefined && a.name !== g.name) out.push({ at: `${at}/${p}`, why: `name ${JSON.stringify(a.name)} vs ${JSON.stringify(g.name)}` });
        if (g.enabled !== undefined && a.enabled !== g.enabled) out.push({ at: `${at}/${p}`, why: `enabled ${a.enabled} vs ${g.enabled}` });
      }
      const af = flattenProps(al.props);
      for (const [p, { leaf, path }] of flattenProps(el.props)) {
        let pointer: string | undefined;
        try {
          pointer = fromMatchPath(path);
        } catch {
          pointer = undefined;
        }
        const a = af.get(p);
        const base: ExportDiff = { at: `${at}/${p}`, why: '' };
        if (pointer !== undefined) base.pointer = pointer;
        if (!a) {
          out.push({ ...base, why: 'leaf missing from the export', expected: leaf });
          continue;
        }
        const ld2: string[] = [];
        if (a.leaf.type !== leaf.type) ld2.push(`type ${a.leaf.type} vs ${leaf.type}`);
        const kind = leafKind(leaf);
        if (leaf.keys !== undefined) contains(a.leaf.keys, leaf.keys, kind, 'keys', ld2);
        else if (leaf.value !== undefined) contains(a.leaf.value, leaf.value, kind, 'value', ld2);
        if (leaf.expression !== undefined && a.leaf.expression !== leaf.expression) ld2.push(`expression ${JSON.stringify(a.leaf.expression)} vs ${JSON.stringify(leaf.expression)}`);
        for (const m of ld2) out.push({ ...base, why: m });
      }
    }
  }
  return out;
}
