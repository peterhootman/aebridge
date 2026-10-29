// The ES3 gate every emitted .jsx passes before it is written and before any launch (ARCHITECTURE.md sections 6.9,
// 6.10 and 15). The launcher runs this same code; scripts/es3-gate.mjs is the CI twin and checks the same rules.
//
// Every file: pure ASCII (bytes 0x20..0x7E plus tab, LF and CR), no escaped U+2028 or U+2029, no line longer than
// runtime.lineChars, no file over maxBytes, the preprocessor directives (#include, #includepath, #target,
// #targetengine, #strict, #script) stripped and recorded, then acorn at ecmaVersion 3 with reserved words refused (which
// also refuses arrow functions, const, let, getters and setters), and no trailing comma before a closing bracket or
// brace (acorn accepts `[1, 2,]` at ES3 because the grammar allows an elision there).
// Outside lib/: the regex guards of escape.ts (`JSON.`, `Object.keys`, `.map(` and the other ES5 array calls, and the
// identifier `console`).
// Data chunks, the manifest and the exporter config: exactly one `var` declaration of the expected name whose
// initializer holds only object literals with quoted keys, array literals without holes, string, number, boolean and
// null literals, unary minus on a number, and '+' between string literals (the writer's long-string continuation), so no
// data can land in a code position.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { parse, tokenizer, type Node } from 'acorn';
import { ESCAPED_SEPARATOR, GATE_GUARDS } from './escape.ts';

export type GateKind = 'chunk' | 'literal' | 'script' | 'lib';

export interface GateIssue {
  rule:
    | 'non-ascii'
    | 'line-separator'
    | 'line-length'
    | 'file-size'
    | 'es5-guard'
    | 'parse'
    | 'trailing-comma'
    | 'not-literal'
    | 'declaration'
    | 'include';
  message: string;
  line?: number;
  column?: number;
}

export interface GateResult {
  file: string;
  kind: GateKind;
  ok: boolean;
  bytes: number;
  includes: string[]; // the stripped directive lines, in order (#include targets and the rest)
  issues: GateIssue[];
}

export interface AstGateOptions {
  text?: string; // gate this text instead of reading `file`
  kind?: GateKind; // default from the file name (gateKind)
  lineChars?: number; // default 2000
  maxBytes?: number; // default 1 MB (the ES3 gate's hard file limit; chunks target runtime.chunkBytes)
  name?: string; // the declared identifier a literal file must use; default from the file name
}

const DIRECTIVE = /^[ \t]*#(include|includepath|target|targetengine|strict|script)\b.*$/gm;
const AT_INCLUDE = /^[ \t]*\/\/[ \t]*@include\b.*$/gm;

/**
 * The gate kind a bundle file name implies. Lib-ness (the exemption from the console, JSON and ES5-array guards) is decided
 * on the path relative to the gated root, `root` (the bundle folder), or on a relative path as given: a folder named lib
 * ABOVE the root (a clone under ~/lib, /usr/local/lib) never exempts anything.
 */
export function gateKind(file: string, root?: string): GateKind {
  const base = path.basename(file);
  if (/\.data\.\d{2,}\.jsx$/.test(base)) return 'chunk';
  if (/\.manifest\.jsx$/.test(base) || base === 'aeb-export.config.jsx') return 'literal';
  const rel = root !== undefined ? path.relative(root, file) : path.isAbsolute(file) ? base : file;
  const dirs = rel.split(/[\\/]/).slice(0, -1);
  if (!dirs.includes('..') && dirs.includes('lib')) return 'lib';
  return 'script';
}

function expectedName(file: string, kind: GateKind): RegExp | null {
  const base = path.basename(file);
  if (kind === 'chunk') {
    const m = /\.data\.(\d{2,})\.jsx$/.exec(base);
    return m ? new RegExp(`^AEB_DATA_${m[1]}$`) : /^AEB_DATA_\d{2,}$/;
  }
  if (kind === 'literal') {
    if (base === 'aeb-export.config.jsx') return /^AEB_EXPORT$/;
    if (/\.manifest\.jsx$/.test(base)) return /^AEB_MANIFEST$/;
    return /^AEB_[A-Z0-9_]+$/;
  }
  return null;
}

function lineCol(text: string, offset: number): { line: number; column: number } {
  let line = 1;
  let last = -1;
  for (let i = 0; i < offset && i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      line++;
      last = i;
    }
  }
  return { line, column: offset - last - 1 };
}

type AnyNode = Node & Record<string, unknown>;

function isStringLiteral(n: AnyNode): boolean {
  return n.type === 'Literal' && typeof n['value'] === 'string';
}

function isStringConcat(n: AnyNode): boolean {
  // '+' chains of string literals, left-associative: (("a" + "b") + "c")
  let cur: AnyNode = n;
  while (cur.type === 'BinaryExpression') {
    if (cur['operator'] !== '+') return false;
    if (!isStringLiteral(cur['right'] as AnyNode)) return false;
    cur = cur['left'] as AnyNode;
  }
  return isStringLiteral(cur);
}

function literalOnly(program: AnyNode, nameRe: RegExp | null, text: string, issues: GateIssue[]): void {
  const at = (n: AnyNode, rule: GateIssue['rule'], message: string): void => {
    issues.push({ rule, message, ...lineCol(text, n.start) });
  };
  const body = program['body'] as AnyNode[];
  if (body.length !== 1) {
    at(program, 'declaration', `expected exactly one var declaration, found ${body.length} statements`);
    return;
  }
  const decl = body[0] as AnyNode;
  if (decl.type !== 'VariableDeclaration' || decl['kind'] !== 'var') {
    at(decl, 'declaration', `expected a var declaration, found ${decl.type}`);
    return;
  }
  const decls = decl['declarations'] as AnyNode[];
  if (decls.length !== 1) {
    at(decl, 'declaration', `expected one declarator, found ${decls.length}`);
    return;
  }
  const d = decls[0] as AnyNode;
  const id = d['id'] as AnyNode;
  const name = String(id['name']);
  if (nameRe && !nameRe.test(name)) at(id, 'declaration', `declared name ${name} does not match ${nameRe.source}`);
  const init = d['init'] as AnyNode | null;
  if (!init || init.type !== 'ObjectExpression') {
    at(init ?? d, 'not-literal', 'the initializer must be an object literal');
    return;
  }
  const stack: AnyNode[] = [init];
  while (stack.length) {
    const n = stack.pop() as AnyNode;
    switch (n.type) {
      case 'ObjectExpression':
        for (const p of n['properties'] as AnyNode[]) {
          if (p.type !== 'Property' || p['kind'] !== 'init' || p['computed'] || p['method'] || p['shorthand']) {
            at(p, 'not-literal', `object member of type ${p.type} is not a plain data member`);
            continue;
          }
          const key = p['key'] as AnyNode;
          if (!isStringLiteral(key)) at(key, 'not-literal', 'object keys must be quoted strings');
          stack.push(p['value'] as AnyNode);
        }
        break;
      case 'ArrayExpression':
        for (const e of n['elements'] as (AnyNode | null)[]) {
          if (e === null) at(n, 'not-literal', 'array literal with a hole');
          else stack.push(e);
        }
        break;
      case 'Literal':
        if (n['regex'] !== undefined || !(n['value'] === null || ['string', 'number', 'boolean'].includes(typeof n['value']))) {
          at(n, 'not-literal', 'only string, number, boolean and null literals are data');
        }
        break;
      case 'UnaryExpression': {
        const arg = n['argument'] as AnyNode;
        if (n['operator'] !== '-' || !n['prefix'] || arg.type !== 'Literal' || typeof arg['value'] !== 'number') {
          at(n, 'not-literal', `unary ${String(n['operator'])} is only allowed as minus on a number`);
        }
        break;
      }
      case 'BinaryExpression':
        if (!isStringConcat(n)) at(n, 'not-literal', "binary expressions are only allowed as '+' between string literals");
        break;
      default:
        at(n, 'not-literal', `${n.type} is code, not data`);
    }
  }
}

/** Run the gate over one file (or opts.text standing for it). Never throws on bad input; read the issues. */
export function astGate(file: string, opts: AstGateOptions = {}): GateResult {
  const kind = opts.kind ?? gateKind(file);
  const lineChars = opts.lineChars ?? 2000;
  const maxBytes = opts.maxBytes ?? 1024 * 1024;
  const issues: GateIssue[] = [];
  let text: string;
  let bytes: number;
  if (opts.text !== undefined) {
    text = opts.text;
    bytes = Buffer.byteLength(text, 'utf8');
    for (let i = 0; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c > 0x7e || (c < 0x20 && c !== 9 && c !== 10 && c !== 13)) {
        issues.push({ rule: 'non-ascii', message: `non-ASCII or control character U+${c.toString(16).toUpperCase().padStart(4, '0')}`, ...lineCol(text, i) });
        break;
      }
    }
  } else {
    const buf = readFileSync(file);
    bytes = buf.length;
    for (let i = 0; i < buf.length; i++) {
      const c = buf[i] as number;
      if (c > 0x7e || (c < 0x20 && c !== 9 && c !== 10 && c !== 13)) {
        issues.push({ rule: 'non-ascii', message: `non-ASCII or control byte 0x${c.toString(16)} at offset ${i}` });
        break;
      }
    }
    text = buf.toString('latin1');
  }
  if (bytes > maxBytes) issues.push({ rule: 'file-size', message: `${bytes} bytes exceeds ${maxBytes}` });
  const sep = ESCAPED_SEPARATOR.exec(text);
  if (sep) issues.push({ rule: 'line-separator', message: 'escaped U+2028 or U+2029 (a line terminator in ExtendScript)', ...lineCol(text, sep.index) });
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const len = (lines[i] as string).replace(/\r$/, '').length;
    if (len > lineChars) issues.push({ rule: 'line-length', message: `line is ${len} characters (limit ${lineChars})`, line: i + 1, column: 0 });
  }
  if (kind !== 'lib') {
    for (const re of GATE_GUARDS) {
      const m = re.exec(text);
      if (m) issues.push({ rule: 'es5-guard', message: `uses ${JSON.stringify(m[0])}, which ExtendScript lacks outside lib/`, ...lineCol(text, m.index) });
    }
  }
  const includes: string[] = [];
  const stripped = text
    .replace(DIRECTIVE, (m) => {
      includes.push(m.trim());
      return ' '.repeat(m.length);
    })
    .replace(AT_INCLUDE, (m) => {
      includes.push(m.trim());
      return m;
    });
  if ((kind === 'chunk' || kind === 'literal') && includes.length) {
    issues.push({ rule: 'include', message: 'a data file carries a preprocessor directive' });
  }
  let program: AnyNode | null = null;
  try {
    program = parse(stripped, { ecmaVersion: 3, allowReserved: 'never', sourceType: 'script', locations: false }) as unknown as AnyNode;
  } catch (err) {
    const e = err as { message: string; pos?: number; loc?: { line: number; column: number } };
    issues.push({ rule: 'parse', message: `not ES3: ${e.message}`, ...(e.loc ? { line: e.loc.line, column: e.loc.column } : {}) });
  }
  if (program) {
    // trailing commas: a ',' token directly before ']' or '}' (acorn's ES3 mode accepts the array form)
    let prev = '';
    let prevStart = 0;
    for (const tok of tokenizer(stripped, { ecmaVersion: 3, allowReserved: 'never' })) {
      const label = tok.type.label;
      if ((label === ']' || label === '}') && prev === ',') {
        issues.push({ rule: 'trailing-comma', message: `trailing comma before ${label}`, ...lineCol(stripped, prevStart) });
      }
      prev = label;
      prevStart = tok.start;
    }
    if (kind === 'chunk' || kind === 'literal') literalOnly(program, opts.name ? new RegExp(`^${opts.name}$`) : expectedName(file, kind), stripped, issues);
  }
  return { file, kind, ok: issues.length === 0, bytes, includes, issues };
}

/** The #include targets of a script, in order (relative paths as written). */
export function includeTargets(text: string): string[] {
  const out: string[] = [];
  const re = /^[ \t]*#include[ \t]+(?:"([^"]*)"|'([^']*)'|(\S+))/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) out.push((m[1] ?? m[2] ?? m[3]) as string);
  return out;
}

/**
 * The fully resolved concatenation of an entry script: every #include replaced by the included file's text, resolved
 * against the including file's folder, iteratively; a file included twice is inserted once (ExtendScript's own
 * behavior for repeated includes is not relied on). What AE compiles is what the gate checks.
 */
export function resolveIncludes(entry: string, read: (file: string) => string = (f) => readFileSync(f, 'latin1')): string {
  const done = new Set<string>();
  const out: string[] = [];
  const stack: { file: string; lines: string[]; i: number }[] = [];
  const push = (file: string): void => {
    const abs = path.resolve(file);
    if (done.has(abs)) return;
    done.add(abs);
    stack.push({ file: abs, lines: read(abs).split('\n'), i: 0 });
  };
  push(entry);
  while (stack.length) {
    const f = stack[stack.length - 1] as { file: string; lines: string[]; i: number };
    if (f.i >= f.lines.length) {
      stack.pop();
      continue;
    }
    const line = f.lines[f.i++] as string;
    const target = includeTargets(line)[0];
    if (target !== undefined) {
      out.push('');
      push(path.join(path.dirname(f.file), target));
      continue;
    }
    out.push(line.replace(DIRECTIVE, ''));
  }
  return out.join('\n');
}
