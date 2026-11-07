// The Phase 0 and 1 check of ARCHITECTURE 4 (fake-ae row) and 12.2: the ExportDoc the fake's own
// aeb-export.jsx --full run produced against the build's expected.export.json. Leaves are matched by matchName
// path (indexed children by propertyIndex, the form src/ae/typed-map.ts reads) and named by their typed-map
// pointer in the report; values are compared under the 11.3 readback tolerances. The expected document lists
// only what the build wrote, so every expected leaf must be present and equal while the export may carry more
// (the full tree, extra ae-block flags, layer ids AE assigned). Two Phase 1 rules: comp markers the runtime adds on
// its own (a comment starting with `needs-human:` or `AEB FAILED AT`, sections 6.4 and 10.17) are notes, not build
// output, and are left out unless expected lists the same comment; and text documents compare their styled runs per
// character (font, size, fill, tracking with the document's own style filled in), because the exporter writes a run
// at every style boundary while expected keeps the IR's sparse overrides (11.1).
import { lookup } from '../../src/ae/matchnames.ts';
import { fromMatchPath } from '../../src/ae/typed-map.ts';
import { derivedNoise } from '../../src/motion/check.ts';
import { timeSlack } from '../../src/motion/played.ts';
import { perChar, sameBackground } from '../../src/roundtrip/tolerance.ts';
import type { AeKeyData, ExportDoc, PropertyGroup, RawProperty } from '../../src/ir/types.ts';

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

/**
 * A keyed leaf: `contains`, with the speeds AE derives from its float32 values allowed that noise (ruling L-4, derivedNoise). Only a
 * key's speed moves by it, and only where the plain tolerance failed, so a literal ease is as tight as ever in practice.
 */
function containsKeys(actual: unknown, expected: { t: number; v: unknown; ae?: AeKeyData }[], kind: 'time' | 'color' | 'ease' | 'path' | 'scalar', diffs: string[], stretch = 100, fps?: number): void {
  const found: string[] = [];
  contains(actual, expected, kind, 'keys', found);
  const noiseKind = kind === 'color' ? 'color' : Array.isArray(expected[0]?.v) && (expected[0]?.v as unknown[]).length === 3 ? 'spatial' : 'oneD';
  for (const line of found) {
    const m = /^keys\[(\d+)\]\.ae\.ease(In|Out)\[\d+\]\.speed: (-?[\d.e+-]+) vs (-?[\d.e+-]+)$/.exec(line);
    if (m) {
      const a = Number(m[3]);
      const b = Number(m[4]);
      const key = expected[Number(m[1])];
      // a side that is not BEZIER has no speed of its own: it reads a chord AE works out from a segment of its own length (P3-5, L-47)
      if ((m[2] === 'In' ? key?.ae?.interpIn : key?.ae?.interpOut) !== 'BEZIER' || Math.abs(a - b) <= 1e-3 * Math.max(1, Math.abs(b)) + derivedNoise(noiseKind, expected, Number(m[1]))) continue;
    }
    // a key's time on the layer's own ticks (L-47)
    const t = /^keys\[(\d+)\]\.t: (-?[\d.e+-]+) vs (-?[\d.e+-]+)$/.exec(line);
    // a key's time on the layer's own ticks (L-47), and 0.01 frame early on a reversed one (p43). A roving key's time AE assigns (6.5 step 8) stays a row: the callers say it by name
    if (t && Math.abs(Number(t[2]) - Number(t[3])) <= timeSlack(stretch, fps)) continue;
    diffs.push(line);
  }
}

const RUNTIME_NOTE = /^(needs-human:|AEB FAILED AT)/;

/** A layer's markers in time order on both sides: a reversed layer lists them against the comp, last first, and its times stand 0.01 frame early (p43, the kitchen fixture on real AE). */
function markersAgree(actual: unknown, expected: { t: number }[], stretch: number, fps: number, diffs: string[]): void {
  const byTime = (l: { t: number }[]): { t: number }[] => [...l].sort((x, y) => x.t - y.t);
  const found: string[] = [];
  contains(Array.isArray(actual) ? byTime(actual as { t: number }[]) : actual, byTime(expected), 'scalar', 'value', found);
  for (const line of found) {
    const t = /^value\[\d+\]\.t: (-?[\d.e+-]+) vs (-?[\d.e+-]+)$/.exec(line);
    if (t && Math.abs(Number(t[1]) - Number(t[2])) <= timeSlack(stretch, fps)) continue;
    diffs.push(line);
  }
}

function containsText(actual: unknown, expected: Record<string, unknown>, at: string, diffs: string[]): void {
  if (actual === null || typeof actual !== 'object') {
    diffs.push(`${at}: ${JSON.stringify(actual)} vs a text document`);
    return;
  }
  const { runs: _er, ...rest } = expected;
  // a box AE fits to its text keeps the width alone (lc-remap-03, and the kitchen fixture on real AE), under any policy but NONE
  const box = rest['box'] as { autoFit?: string; size?: number[] } | undefined;
  if (box?.autoFit !== undefined && ['HEIGHT', 'HEIGHT_PRECISE_BOUNDS', 'HEIGHT_BASELINE'].includes(box.autoFit) && Array.isArray(box.size)) {
    const got = (actual as { box?: { size?: number[] } }).box?.size;
    rest['box'] = { ...box, size: [box.size[0], got?.[1] ?? box.size[1]] };
  }
  contains(actual, rest, 'scalar', at, diffs);
  if (!Array.isArray(expected['runs'])) return;
  const text = String(expected['text'] ?? '');
  const length = text.endsWith('\r') ? text.length - 1 : text.length;
  const want = perChar(expected, length);
  const got = perChar(actual as Record<string, unknown>, length);
  for (const f of ['font', 'size', 'fill', 'tracking'] as const) {
    for (let i = 0; i < length; i++) {
      const e = (want[i] as ReturnType<typeof perChar>[number])[f];
      if (e === undefined) continue;
      const d: string[] = [];
      contains((got[i] as ReturnType<typeof perChar>[number])[f], e, f === 'fill' ? 'color' : 'scalar', `${at}.runs[char ${i}].${f}`, d);
      if (d.length) {
        diffs.push(d[0] as string);
        break;
      }
    }
  }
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
  if (actual.roots !== undefined && expected.roots !== undefined && [...actual.roots].sort().join() !== [...expected.roots].sort().join()) top('roots', expected.roots, actual.roots);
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
    if (ec.comment !== undefined && ac.comment !== ec.comment) d.push(`comment: ${JSON.stringify(ac.comment)} vs ${JSON.stringify(ec.comment)}`);
    if (ec.label !== undefined && ac.label !== ec.label) d.push(`label: ${ac.label} vs ${ec.label}`);
    // 8 bits a channel, whatever a build wrote (P3-5)
    const { bgColor, ...settings } = ec.settings;
    contains(ac.settings, settings, 'scalar', 'settings', d);
    if (!sameBackground(ac.settings.bgColor, bgColor)) d.push(`settings.bgColor: ${JSON.stringify(ac.settings.bgColor)} vs ${JSON.stringify(bgColor)}`);
    const notes = new Set(ec.markers.map((m) => m.comment));
    const markers = ac.markers.filter((m) => !RUNTIME_NOTE.test(m.comment) || notes.has(m.comment));
    contains(markers, ec.markers, 'scalar', 'markers', d);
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
      // collapse reads true on every shape and text layer whatever a build wrote (P3-5)
      const flat = el.source?.kind === 'shape' || el.source?.kind === 'text';
      contains(flat ? { ...al.flags, collapse: el.flags.collapse } : al.flags, el.flags, 'time', 'flags', ld);
      // what the layer is made from (the exporter's 20-walk form, which the build now predicts): kind, precomp comp,
      // solid colour and size, footage name and pixel size
      if (el.source !== undefined) contains(al.source ?? null, el.source, 'scalar', 'source', ld);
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
        if (g.attrs !== undefined && JSON.stringify(a.attrs) !== JSON.stringify(g.attrs)) out.push({ at: `${at}/${p}`, why: `attrs ${JSON.stringify(a.attrs)} vs ${JSON.stringify(g.attrs)}` });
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
        if (leaf.type === 'TextDocument' && leaf.keys === undefined && leaf.value !== null && typeof leaf.value === 'object') {
          containsText(a.leaf.value, leaf.value as Record<string, unknown>, 'value', ld2);
        } else if (leaf.type === 'TextDocument' && Array.isArray(leaf.keys)) {
          const ak = Array.isArray(a.leaf.keys) ? a.leaf.keys : [];
          if (ak.length !== leaf.keys.length) ld2.push(`keys: ${ak.length} vs ${leaf.keys.length}`);
          leaf.keys.forEach((k, i) => {
            const got = ak[i] as { t?: unknown; v?: unknown } | undefined;
            const { v, ...rest } = k as { v?: unknown };
            contains(got, rest, kind, `keys[${i}]`, ld2);
            if (v !== null && typeof v === 'object') containsText(got?.v, v as Record<string, unknown>, `keys[${i}].v`, ld2);
          });
        } else if (leaf.keys !== undefined) containsKeys(a.leaf.keys, leaf.keys, kind, ld2, al.flags.stretch, ac.settings.fps);
        else if (leaf.mn === 'ADBE Marker' && Array.isArray(leaf.value)) markersAgree(a.leaf.value, leaf.value as { t: number }[], al.flags.stretch, ac.settings.fps, ld2);
        // AE holds no static Time Remapping: a build parks one key on the value it wrote (AEB.writeTimeRemap, the kitchen fixture on real AE)
        else if (leaf.value !== undefined && leaf.mn === 'ADBE Time Remapping' && a.leaf.keys?.length === 1) contains(a.leaf.keys[0]?.v, leaf.value, kind, 'value', ld2);
        else if (leaf.value !== undefined) contains(a.leaf.value, leaf.value, kind, 'value', ld2);
        if (leaf.expression !== undefined && a.leaf.expression !== leaf.expression) ld2.push(`expression ${JSON.stringify(a.leaf.expression)} vs ${JSON.stringify(leaf.expression)}`);
        for (const m of ld2) out.push({ ...base, why: m });
      }
    }
  }
  return out;
}
