// Script loading the way After Effects does it before the first statement runs: the preprocessor resolves
// `#include` (relative to the including file, then `#includepath`; measured p01: `#include "evidence.jsx"`
// resolves relative to the script's folder with $.includePath = ""), drops the other directives, and the parser
// rejects anything that is not ECMAScript 3 (a parse error is AE's "Unable to execute script at line N" modal,
// which no script can suppress, so it is a hard failure here too). The flattened text is then instrumented with
// a call-depth counter: ExtendScript overruns its stack at 479 frames (measured p08) and the fake fails any call
// deeper than runtime.maxDepth (section 6.2, 12.2).
import { parse, type Node } from 'acorn';
import { normalizeVirtual, virtualParent } from './vfs.ts';

export interface Segment {
  /** Virtual path of the file the lines came from. */
  file: string;
  /** First line of the segment in the flattened text (1-based). */
  start: number;
  /** The same line's number in its own file (1-based). */
  fileLine: number;
  count: number;
}

export interface Flattened {
  text: string;
  segments: Segment[];
  /** Every file read, entry first, in include order. */
  files: string[];
}

export interface GateFinding {
  code: 'NON_ASCII' | 'U2028_ESCAPED' | 'CONSOLE_REFERENCE' | 'RESERVED_WORD_PROPERTY';
  file: string;
  line: number;
  detail: string;
}

export class ScriptLoadError extends Error {
  readonly code: 'SCRIPT_PARSE_ERROR' | 'INCLUDE_MISSING';
  readonly file: string;
  readonly line: number;
  constructor(code: ScriptLoadError['code'], file: string, line: number, message: string) {
    super(`${file}:${line}: ${message}`);
    this.name = 'ScriptLoadError';
    this.code = code;
    this.file = file;
    this.line = line;
  }
}

const INCLUDE_RE = /^[ \t]*(?:#include|\/\/[ \t]*@include)[ \t]+(?:"([^"]*)"|'([^']*)'|(\S+))[ \t]*;?[ \t]*$/;
const INCLUDEPATH_RE = /^[ \t]*(?:#includepath|\/\/[ \t]*@includepath)[ \t]+(?:"([^"]*)"|'([^']*)'|(\S+))[ \t]*;?[ \t]*$/;
const DIRECTIVE_RE = /^[ \t]*#(target|targetengine|strict|script|engine)\b.*$/;

/** Lines with directives blanked, exactly what the parser sees (the ES3 gate strips the same lines). */
export function stripDirectives(text: string): string {
  return text
    .split('\n')
    .map((l) => (INCLUDE_RE.test(l) || INCLUDEPATH_RE.test(l) || DIRECTIVE_RE.test(l) ? '' : l))
    .join('\n');
}

/**
 * Resolves the include tree of `entry` into one text. `read` returns a file's text or null when absent.
 * `extraDirs` are searched after the including file's folder and the #includepath entries.
 */
export function flatten(entry: string, read: (v: string) => string | null, extraDirs: string[] = []): Flattened {
  const out: string[] = [];
  const segments: Segment[] = [];
  const files: string[] = [];
  const includePath: string[] = [];
  let line = 1;
  const emit = (file: string, lines: string[], fileLine: number): void => {
    if (lines.length === 0) return;
    segments.push({ file, start: line, fileLine, count: lines.length });
    out.push(...lines);
    line += lines.length;
  };
  const visit = (file: string, depth: number, fromFile: string, fromLine: number): void => {
    if (depth > 32) throw new ScriptLoadError('INCLUDE_MISSING', fromFile, fromLine, `#include nesting deeper than 32 (cycle through ${file}?)`);
    const text = read(file);
    if (text === null) throw new ScriptLoadError('INCLUDE_MISSING', fromFile, fromLine, `#include file not found: ${file}`);
    files.push(file);
    const lines = text.replace(/\r\n?/g, '\n').split('\n');
    let pendingStart = 0;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i] as string;
      const inc = INCLUDE_RE.exec(l);
      const incPath = inc ? null : INCLUDEPATH_RE.exec(l);
      if (inc) {
        emit(file, lines.slice(pendingStart, i), pendingStart + 1);
        const name = (inc[1] ?? inc[2] ?? inc[3]) as string;
        visit(resolveInclude(file, name, includePath, extraDirs, read), depth + 1, file, i + 1);
        pendingStart = i + 1;
      } else if (incPath) {
        const spec = (incPath[1] ?? incPath[2] ?? incPath[3]) as string;
        for (const p of spec.split(';')) if (p.trim()) includePath.push(p.trim());
        lines[i] = '';
      } else if (DIRECTIVE_RE.test(l)) {
        lines[i] = '';
      }
    }
    emit(file, lines.slice(pendingStart), pendingStart + 1);
  };
  visit(entry, 0, entry, 0);
  return { text: out.join('\n'), segments, files };
}

function resolveInclude(from: string, name: string, includePath: string[], extraDirs: string[], read: (v: string) => string | null): string {
  const base = virtualParent(from) ?? '/';
  const candidates: string[] = [];
  if (name.startsWith('/')) candidates.push(normalizeVirtual(name));
  else {
    candidates.push(normalizeVirtual(`${base}/${name}`));
    for (const p of includePath) candidates.push(normalizeVirtual(p.startsWith('/') ? `${p}/${name}` : `${base}/${p}/${name}`));
    for (const d of extraDirs) candidates.push(normalizeVirtual(`${d}/${name}`));
  }
  for (const c of candidates) if (read(c) !== null) return c;
  return candidates[0] as string;
}

/** Maps a flattened line back to its file and line. */
export function mapLine(f: Flattened, line: number): { file: string; line: number } | null {
  for (const s of f.segments) if (line >= s.start && line < s.start + s.count) return { file: s.file, line: s.fileLine + (line - s.start) };
  return null;
}

/**
 * The parse over each file: acorn at ecmaVersion 3, the parser AE's own behaves like (p03: acorn reported the
 * same position as AE's modal). AE itself accepts keywords as property names (the probe p04 ran `P.default = ...`
 * on 26.5), so that alone does not fail the load; the repo's gate refuses it (allowReserved 'never', 6.9) and the
 * fake records it as a finding, with the other soft findings (non-ASCII bytes, escaped U+2028/U+2029, a
 * `console` reference) for the caller to record as violations.
 */
const parsedClean = new Set<string>(); // a text that parsed both ways: one exporter runs hundreds of times in a test, and a parse is most of what that costs
const instrumented = new Map<string, { text: string; findings: GateFinding[] }>();

export function gate(f: Flattened, readRaw: (v: string) => Buffer | null): GateFinding[] {
  const findings: GateFinding[] = [];
  for (const file of new Set(f.files)) {
    const raw = readRaw(file);
    if (!raw) continue;
    for (let i = 0; i < raw.length; i++) {
      const b = raw[i] as number;
      if (b > 0x7e || (b < 0x20 && b !== 0x0a && b !== 0x0d && b !== 0x09)) {
        findings.push({ code: 'NON_ASCII', file, line: raw.subarray(0, i).toString('latin1').split('\n').length, detail: `byte 0x${b.toString(16)} at offset ${i}` });
        break;
      }
    }
    const text = raw.toString('utf8');
    const esc = /\\u202[89]/i.exec(text);
    if (esc) findings.push({ code: 'U2028_ESCAPED', file, line: text.slice(0, esc.index).split('\n').length, detail: 'escaped U+2028/U+2029 (whether ExtendScript parses it was never measured)' });
    const src = stripDirectives(text.replace(/\r\n?/g, '\n'));
    if (parsedClean.has(src)) continue;
    try {
      parse(src, { ecmaVersion: 3, allowReserved: true, sourceType: 'script' });
    } catch (e) {
      const err = e as SyntaxError & { loc?: { line: number; column: number } };
      throw new ScriptLoadError('SCRIPT_PARSE_ERROR', file, err.loc?.line ?? 0, `not ECMAScript 3: ${err.message}`);
    }
    try {
      parse(src, { ecmaVersion: 3, allowReserved: 'never', sourceType: 'script' });
      parsedClean.add(src);
    } catch (e) {
      const err = e as SyntaxError & { loc?: { line: number; column: number } };
      findings.push({ code: 'RESERVED_WORD_PROPERTY', file, line: err.loc?.line ?? 0, detail: `the ES3 gate (allowReserved 'never') refuses it: ${err.message}` });
    }
  }
  return findings;
}

interface AnyNode extends Node {
  [k: string]: unknown;
}

/**
 * Parses the flattened text and wraps every function body in a depth counter:
 *   function f() { if ((__aebD.d += 1) > __aebD.max) { __aebD.d -= 1; __aebOverrun(); } try { ...body... } finally { __aebD.d -= 1; } }
 * Insertions never add a newline, so line numbers stay aligned with the segments table. Also returns the
 * `console` identifier references the gate forbids.
 */
export function instrument(f: Flattened): { text: string; findings: GateFinding[] } {
  const key = `${f.files.join('\n')}\n${f.text}`;
  const known = instrumented.get(key);
  if (known !== undefined) return known;
  const made = instrumentNew(f);
  if (made.findings.length === 0) instrumented.set(key, made);
  return made;
}

function instrumentNew(f: Flattened): { text: string; findings: GateFinding[] } {
  let ast: AnyNode;
  try {
    ast = parse(f.text, { ecmaVersion: 3, allowReserved: true, sourceType: 'script', locations: true }) as unknown as AnyNode;
  } catch (e) {
    const err = e as SyntaxError & { loc?: { line: number; column: number } };
    const at = mapLine(f, err.loc?.line ?? 0);
    throw new ScriptLoadError('SCRIPT_PARSE_ERROR', at?.file ?? '?', at?.line ?? 0, `not ECMAScript 3 after include resolution: ${err.message}`);
  }
  const inserts: { at: number; text: string }[] = [];
  const findings: GateFinding[] = [];
  const stack: { node: AnyNode; parent: AnyNode | null; key: string }[] = [{ node: ast, parent: null, key: '' }];
  while (stack.length > 0) {
    const { node, parent, key } = stack.pop() as { node: AnyNode; parent: AnyNode | null; key: string };
    if (node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') {
      const body = node['body'] as AnyNode;
      inserts.push({ at: body.start + 1, text: 'if((__aebD.d+=1)>__aebD.max){__aebD.d-=1;__aebOverrun();}if(__aebD.d>__aebD.seen){__aebD.seen=__aebD.d;}try{' });
      inserts.push({ at: body.end - 1, text: '}finally{__aebD.d-=1;}' });
    }
    if (node.type === 'Identifier' && node['name'] === 'console') {
      const isPropertyKey = parent !== null && ((parent.type === 'MemberExpression' && key === 'property' && parent['computed'] === false) || (parent.type === 'Property' && key === 'key'));
      if (!isPropertyKey) {
        const loc = (node as unknown as { loc: { start: { line: number } } }).loc;
        const at = mapLine(f, loc.start.line);
        findings.push({ code: 'CONSOLE_REFERENCE', file: at?.file ?? '?', line: at?.line ?? 0, detail: 'the identifier console (ExtendScript has none; AEUX host.jsx stopped loading over one)' });
      }
    }
    for (const k of Object.keys(node)) {
      if (k === 'loc' || k === 'start' || k === 'end' || k === 'type') continue;
      const v = node[k];
      if (Array.isArray(v)) {
        for (const c of v) if (c && typeof c === 'object' && typeof (c as AnyNode).type === 'string') stack.push({ node: c as AnyNode, parent: node, key: k });
      } else if (v && typeof v === 'object' && typeof (v as AnyNode).type === 'string') stack.push({ node: v as AnyNode, parent: node, key: k });
    }
  }
  inserts.sort((a, b) => a.at - b.at);
  let text = '';
  let pos = 0;
  for (const ins of inserts) {
    text += f.text.slice(pos, ins.at) + ins.text;
    pos = ins.at;
  }
  text += f.text.slice(pos);
  return { text, findings };
}
