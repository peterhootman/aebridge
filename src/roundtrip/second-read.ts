// The second read (P3-30): a check on typing. The document the overlay wrote is compiled and built, and its expected export is read against the same export. A leaf
// that still differs was not held, whatever the overlay said of it, and is reported HUMAN_NOT_TYPED at ingest, every time, with its pointer. It does not read the overlay's
// typing and it does read its compare: it runs `overlaid` and tolerance.ts again, so what the compare skips this skips too (P3-43). It runs in the ingest, on every run, and
// gives rows, never a failure: AE keeps the human's value whatever the document holds, so a row is all that is owed, and the merge reads these rows, since an op written over a
// value the IR could not hold would lose it. A row names the document's indices and a style's list index, the one form the merge looks up (P3-41).
//
// What the overlay said it could not type is in `extra`, which a build writes back as raw groups, and the second read leaves that out: it asks what the
// typed document holds. A human's layer or comp is not asked at all. It is never rebuilt (P3-16), so its typed part says nothing, and its export is in `extra`.
import { trackInfoOf } from '../ae/track-info.ts';
import { STYLE_GROUP } from '../ae/typed-map.ts';
import { expressionPolicy } from '../build/build.ts';
import { toBuildDoc } from '../build/build-doc.ts';
import { expectedExport } from '../build/expected.ts';
import { lint, validate } from '../ir/index.ts';
import type { AeirProject, ExportDoc, ReportItem } from '../ir/types.ts';
import { escapePointer } from '../ir/walk.ts';
import { compileAe } from '../shared/compile.ts';
import type { PaintStops } from '../ae/rifx.ts';
import { overlaid, readExport, type OverlayChange, type ReadExportOptions, type ReadExportResult } from './overlay.ts';
import { noteItems } from './notes.ts';
import { FROM_BUILD } from './tolerance.ts';

const STAGE = 'ae';

/** The document with what it holds as raw trees out of the way. */
function typedOnly(doc: AeirProject, human: ReadonlySet<string>): AeirProject {
  const out = structuredClone(doc);
  for (const comp of out.comps) for (const layer of comp.layers) if (!human.has(layer.id)) delete layer.extra;
  return out;
}

export interface SecondRead {
  rows: OverlayChange[];
  dropped: Map<string, string>; // `${id} ${pointer}` of an expression the document holds and a build would not write, and why (P3-41)
}

/** A style on the document's pointer: /styles/innerShadow/opacity as typed-map gives it, /styles/0/opacity as the document holds it (P3-41). */
function onDocument(doc: AeirProject, id: string, pointer: string): string {
  const m = /^\/styles\/([A-Za-z]+)(\/.*)?$/.exec(pointer);
  if (m === null || !(m[1] as string in STYLE_GROUP)) return pointer;
  const layer = doc.comps.flatMap((c) => c.layers).find((l) => l.id === id);
  const at = layer?.styles.findIndex((s) => s.kind === m[1]) ?? -1;
  return at < 0 ? pointer : `/styles/${at}${m[2] ?? ''}`;
}

type Site = { holder: Record<string, unknown>; text: string };

/** Every expression a document's layers hold in their typed part, by `${layer id}${pointer within it}`, as expressionPolicy walks them. */
function expressionSites(doc: AeirProject): Map<string, Site> {
  const out = new Map<string, Site>();
  for (const comp of doc.comps) {
    for (const layer of comp.layers) {
      const stack: { node: unknown; at: string }[] = [{ node: layer, at: '' }];
      while (stack.length > 0) {
        const { node, at } = stack.pop() as { node: unknown; at: string };
        if (node === null || typeof node !== 'object') continue;
        if (Array.isArray(node)) {
          node.forEach((x, i) => stack.push({ node: x, at: `${at}/${i}` }));
          continue;
        }
        const o = node as Record<string, unknown>;
        if (typeof o['expression'] === 'string' && !/\/markers\/\d+\/params$/.test(at)) out.set(`${layer.id}${at}`, { holder: o, text: o['expression'] });
        for (const k of Object.keys(o)) if (k !== 'origin' && k !== 'ae' && k !== 'extra') stack.push({ node: o[k], at: `${at}/${escapePointer(k)}` });
      }
    }
  }
  return out;
}

/** Whether a build wrote any expression: one only does with --allow-expressions, so an expected export that holds none is a build that, for this document, wrote none. */
function wroteExpressions(node: unknown): boolean {
  if (node === null || typeof node !== 'object') return false;
  if (Array.isArray(node)) return node.some(wroteExpressions);
  const o = node as Record<string, unknown>;
  if (typeof o['mn'] === 'string' && typeof o['expression'] === 'string') return true;
  return Object.values(o).some(wroteExpressions);
}

/**
 * The expressions of the ancestor the build that made `expected` left out (EXPRESSION_DROPPED), by `${layer id}${pointer}`: the same policy on the same document, with the flag
 * as the expected export says the build had it. AE never held one of these, so the second read writes none of them where the document still holds the ancestor's text: the
 * snapshot keeps them on purpose (src/build/build.ts), and so does a Lottie import (EXPRESSION_KEPT).
 */
function droppedByBuild(ancestor: AeirProject, expected: ExportDoc): Set<string> {
  const out = new Set<string>();
  const copy = structuredClone(ancestor);
  for (const r of expressionPolicy(copy, wroteExpressions(expected.comps))) {
    const m = /^\/comps\/(\d+)\/layers\/(\d+)(.*)\/expression$/.exec(r.at ?? '');
    const layer = m === null ? undefined : ancestor.comps[Number(m[1])]?.layers[Number(m[2])];
    if (m !== null && layer !== undefined) out.add(`${layer.id}${m[3] as string}`);
  }
  return out;
}

/**
 * The rows of the second read: what still differs on what the build and the overlay both claim to hold. Throws what a compile or a build throws. With the ancestor, it
 * rebuilds as that build did: an expression the document holds as the ancestor did, which that build dropped, is not written, since AE never had it.
 */
export function secondRead(read: ReadExportResult, expected: ExportDoc, gradients: Record<string, PaintStops[]>, opts: ReadExportOptions, ancestor?: AeirProject): SecondRead {
  const made = new Set(expected.comps.map((c) => c.id));
  const human = new Set(read.added.map((a) => a.id));
  for (const comp of read.doc.comps) {
    if (made.has(comp.id)) continue;
    human.add(comp.id);
    for (const layer of comp.layers) if (read.added.some((a) => a.id === layer.id)) human.add(layer.id);
  }
  const work = compileAe(typedOnly(read.doc, human), { kindOf: trackInfoOf });
  const target = read.doc.meta.aeTarget ?? '26.5';
  const os = /^win/i.test(read.identity.export.app.os) ? 'win' : 'mac';
  const emit = structuredClone(work);
  if (ancestor !== undefined) {
    const left = droppedByBuild(ancestor, expected);
    const was = expressionSites(ancestor);
    for (const [at, site] of expressionSites(emit)) if (left.has(at) && was.get(at)?.text === site.text) delete site.holder['expression'];
  }
  const refused = expressionPolicy(emit, true); // what a build would write of what the document holds: no expression on Source Text, and only what parses as ES3, whatever the IR says
  const again = expectedExport(toBuildDoc(emit, { buildId: read.doc.meta.buildId ?? expected.buildId ?? '', allowExpressions: true }), { aeTarget: target, os });
  const second = overlaid(work, again, read.identity, gradients, { ...opts, reading: FROM_BUILD, builtAt: new Map(expected.comps.map((c) => [c.id, c.settings.fps])) });
  const first = new Set(read.changes.filter((c) => c.kind === 'item-added').map((c) => c.path.join('/')));
  const dropped = new Map<string, string>();
  for (const r of refused) {
    const m = /^\/comps\/(\d+)\/layers\/(\d+)(.*)\/expression$/.exec(r.at ?? '');
    const layer = m === null ? undefined : emit.comps[Number(m[1])]?.layers[Number(m[2])];
    if (m !== null && layer !== undefined) dropped.set(`${layer.id} ${m[3] as string}`, r.message);
  }
  const rows = second.changes.filter((c) => !human.has(c.id) && !(c.kind === 'item-added' && first.has(c.path.join('/')))).map((c) => ({ ...c, pointer: onDocument(read.doc, c.id, c.pointer) }));
  return { rows, dropped };
}

/** notHeld, one row a pointer: what each row there locks, by the members of a document where every row there names them, and the whole value where one does not (P3-41). */
function notHeldOf(rows: readonly OverlayChange[]): { id: string; pointer: string; members?: string[] }[] {
  const by = new Map<string, { id: string; pointer: string; members: Set<string> | null }>();
  for (const r of rows) {
    const at = `${r.id} ${r.pointer}`;
    const these = r.members === undefined ? null : new Set(r.members);
    const was = by.get(at);
    if (was === undefined) by.set(at, { id: r.id, pointer: r.pointer, members: these });
    else was.members = was.members === null || these === null ? null : new Set([...was.members, ...these]);
  }
  return [...by.values()].map((x) => ({ id: x.id, pointer: x.pointer, ...(x.members !== null ? { members: [...x.members].sort() } : {}) }));
}

/** One row, whichever read gave it and on whichever indices: where it stands in After Effects, or its pointer where it stands in no property. */
const sameRow = (id: string, pointer: string, path: readonly string[] | undefined): string => `${id} ${path !== undefined && path.length > 0 ? path.join('/') : pointer}`;

/**
 * What `aeb ae ingest` does with an export: the overlay, then the second read, then validate and lint. It fails only on what it cannot read (P3-36): a schema failure stays an error, and
 * any other row of lint is a warn, INGEST_LINT, since a false refusal of the animator's project outranks a missed check (L-91). A row of the second read that the overlay already gave is
 * the same row, and goes to the document all the same (P3-41).
 */
export function ingestExport(ancestor: AeirProject, expected: ExportDoc, actual: ExportDoc, gradients: Record<string, PaintStops[]> = {}, opts: ReadExportOptions = {}): ReadExportResult {
  const read = readExport(ancestor, expected, actual, gradients, opts);
  let rows: OverlayChange[] = [];
  let dropped = new Map<string, string>();
  try {
    ({ rows, dropped } = secondRead(read, expected, gradients, opts, ancestor));
  } catch (err) {
    read.items.push({ level: 'warn', code: 'HUMAN_NOT_TYPED', stage: STAGE, message: `the second read could not build this document, so nothing says it holds what After Effects does: ${(err as Error).message}` });
  }
  const said = new Set(read.items.filter((i) => i.code === 'HUMAN_NOT_TYPED').flatMap((i) => (i.at === undefined ? [] : [i.at, sameRow(i.at.split(' ')[0] as string, '', (i.data as { path?: string[] } | undefined)?.path)])));
  for (const row of rows) {
    const at = `${row.id} ${row.pointer}`;
    if (said.has(at) || said.has(sameRow(row.id, row.pointer, row.path))) continue;
    const refused = dropped.get(at);
    const message = refused !== undefined ? `${row.pointer}: the document holds this expression, and a build would not write it: ${refused}` : `${row.pointer || row.id}: the second read found the document does not hold what After Effects holds here (${row.kind}), so it stays in After Effects and an update leaves it alone`;
    read.items.push({ level: 'warn', code: 'HUMAN_NOT_TYPED', stage: STAGE, at, message, data: { path: row.path, kind: row.kind } });
  }
  const source = read.doc.meta.source;
  if (rows.length > 0 && source.kind === 'ae') source.notHeld = notHeldOf(rows);
  read.items.push(...noteItems(read.doc, STAGE, ancestor));
  const invalid: ReportItem[] = validate(read.doc, STAGE);
  read.items.push(...invalid);
  if (invalid.length === 0) read.items.push(...lint(read.doc, 'ae', { stage: STAGE }).filter((i) => i.level !== 'info').map((i) => (i.level === 'error' ? { ...i, level: 'warn' as const, code: 'INGEST_LINT', message: `${i.code}: ${i.message}`, data: { code: i.code } } : i)));
  return read;
}
