// The script loader of section 7.1 (rulings P2-19), owner motion-api. Reads the file, strips types, checks the import surface,
// transforms by source slicing, evaluates in a node:vm context. Does not run the callback: run.ts does, inside the same context
// and the same timeout.
//
// What the context is: its own intrinsics, a console whose output lands in report.md, code generation from strings off, and its
// microtasks drained inside the timeout. The seven API objects reach it as arguments through handles/boundary.ts, which says
// what is blocked and where the limit is: node:vm is not a security boundary, and section 15 does not claim one.
import { readFileSync } from 'node:fs';
import moduleNs from 'node:module';
import path from 'node:path';
import { inspect } from 'node:util';
import vm from 'node:vm';
import { parse, type Node } from 'acorn';
import type { MotionScript } from '../ir/types.ts';
import { isMotionScript, motion } from './api.ts';
import { ease } from './ease.ts';
import { MotionError } from './errors.ts';
import { createBoundary, labelApi, type Boundary, type ContextIntrinsics } from './handles/boundary.ts';
import type { MotionHelpers } from './helpers.ts';
import { spring } from './spring.ts';

export interface LoadedScript {
  script: MotionScript;
  /** Runs fn in the script's context under the 30 s timeout (P2-19). */
  runInContext<T>(fn: () => T): T;
  /** What the script's console wrote, for report.md. */
  console: string[];
}

export type StripTypes = (source: string, options: { mode: 'strip' }) => string;

export interface LoadOptions {
  /** Default 30 s, for the whole of the script: its top level and its callback share the budget. */
  timeoutMs?: number;
  /** Replaces module.stripTypeScriptTypes; null stands for a Node without it (tests of MOTION_TS_UNSUPPORTED). */
  strip?: StripTypes | null;
}

const TIMEOUT_MS = 30_000;
const CONSOLE_LINES = 1000;
const SURFACE = ['motion', 'ease', 'spring', 'stagger', 't', 'color', 'path'] as const;
const BLOCKED = new Set(['require', 'process', 'globalThis', 'eval']);
const EXPORT_SLOT = '__aeb_export';
const ENTER_SLOT = '__aeb_enter';
// takes the host function off the global before anything of the script can run, so the script never sees it
const ENTER_SOURCE = `(function (g) { var f = g.${ENTER_SLOT}; delete g.${ENTER_SLOT}; f(); })(this)`;

type AnyNode = Node & Record<string, unknown> & { loc: { start: { line: number } } };

const isNode = (v: unknown): v is AnyNode => typeof v === 'object' && v !== null && typeof (v as { type?: unknown }).type === 'string';
const FUNCTIONS = new Set(['FunctionDeclaration', 'FunctionExpression', 'ArrowFunctionExpression']);

function rejected(file: string, line: number, what: string): MotionError {
  return new MotionError('MOTION_IMPORT_REJECTED', `${path.basename(file)} line ${line}: ${what}. A script imports from 'aeb/motion' only (7.1): this check catches mistakes, it contains nothing`);
}

function invalidScript(file: string, what: string): MotionError {
  return new MotionError('MOTION_SCRIPT_INVALID', `${path.basename(file)}: ${what}`);
}

function readSource(file: string, o: LoadOptions): string {
  const ext = path.extname(file);
  if (ext !== '.ts' && ext !== '.js') throw invalidScript(file, `a motion script is a .ts or a .js file, not ${ext === '' ? 'a file with no extension' : ext}`);
  let src: string;
  try {
    src = readFileSync(file, 'utf8');
  } catch (e) {
    throw invalidScript(file, `cannot be read: ${(e as Error).message}`);
  }
  if (src.charCodeAt(0) === 0xfeff) src = src.slice(1);
  if (ext === '.js') return src;
  // the member is tested here, not imported by name: a named import would be a load-time SyntaxError on 22.12 (P2-19)
  const strip = o.strip === undefined ? (moduleNs as unknown as { stripTypeScriptTypes?: StripTypes }).stripTypeScriptTypes : o.strip;
  if (typeof strip !== 'function') {
    throw new MotionError('MOTION_TS_UNSUPPORTED', `${path.basename(file)}: type stripping needs Node 22.13 or later and this is ${process.version}; write the script as plain .js with the same import line`);
  }
  // Node says ExperimentalWarning on stderr the first time; on every run a reader takes it for a fault of the script
  const emit = process.emitWarning;
  process.emitWarning = ((w: string | Error, ...rest: unknown[]): void => {
    if (!String(w).includes('stripTypeScriptTypes')) (emit as (...a: unknown[]) => void).call(process, w, ...rest);
  }) as typeof process.emitWarning;
  try {
    return strip(src, { mode: 'strip' });
  } catch (e) {
    throw invalidScript(file, `its TypeScript cannot be stripped (only erasable syntax works): ${(e as Error).message}`);
  } finally {
    process.emitWarning = emit;
  }
}

/** 7.1 step 2, and the two things a module parse accepts that the wrapper cannot run (P2-19). */
function checkSurface(file: string, program: AnyNode): void {
  const body = program['body'] as AnyNode[];
  let imports = 0;
  for (const stmt of body) {
    if (stmt.type === 'ImportDeclaration') {
      const line = stmt.loc.start.line;
      const from = (stmt['source'] as { value: unknown }).value;
      if (from !== 'aeb/motion') throw rejected(file, line, `import from ${JSON.stringify(from)}`);
      imports++;
      if (imports > 1) throw rejected(file, line, `a second import from 'aeb/motion'`);
      for (const spec of stmt['specifiers'] as AnyNode[]) {
        if (spec.type !== 'ImportSpecifier') throw rejected(file, line, `a default or namespace import of 'aeb/motion': name what you need, as in import { motion } from 'aeb/motion'`);
        const name = String((spec['imported'] as { name?: unknown; value?: unknown }).name ?? (spec['imported'] as { value?: unknown }).value);
        const local = (spec['local'] as { name: string }).name;
        if (!(SURFACE as readonly string[]).includes(name)) throw rejected(file, line, `'aeb/motion' has no ${name} (it has ${SURFACE.join(', ')})`);
        if (local !== name) throw rejected(file, line, `import { ${name} as ${local} }: renaming is not supported, the loader binds the names themselves`);
      }
    } else if (stmt.type === 'ExportNamedDeclaration' || stmt.type === 'ExportAllDeclaration') {
      throw rejected(file, stmt.loc.start.line, 'a named export: a script has one export default');
    }
  }
  if (imports === 0) throw rejected(file, 1, `no import from 'aeb/motion'`);
  const stack: { node: AnyNode; inFunction: boolean }[] = [{ node: program, inFunction: false }];
  const found: { at: number; fail: () => MotionError }[] = [];
  while (stack.length > 0) {
    const { node, inFunction } = stack.pop() as { node: AnyNode; inFunction: boolean };
    const line = node.loc.start.line;
    if (node.type === 'ImportExpression') {
      found.push({ at: node.start, fail: () => rejected(file, line, 'a dynamic import()') });
    } else if (node.type === 'Identifier' && BLOCKED.has(node['name'] as string)) {
      found.push({ at: node.start, fail: () => rejected(file, line, `the identifier ${String(node['name'])}`) });
    } else if (node.type === 'Identifier' && node['name'] === EXPORT_SLOT) {
      found.push({ at: node.start, fail: () => invalidScript(file, `line ${line}: ${EXPORT_SLOT} is reserved for the loader`) });
    } else if (node.type === 'MetaProperty' && (node['meta'] as { name?: unknown }).name === 'import') {
      found.push({ at: node.start, fail: () => invalidScript(file, `line ${line}: import.meta has no meaning here, a script has no module URL`) });
    } else if (!inFunction && (node.type === 'AwaitExpression' || (node.type === 'ForOfStatement' && node['await'] === true))) {
      found.push({ at: node.start, fail: () => invalidScript(file, `line ${line}: top-level await cannot work, the script runs synchronously`) });
    }
    const child = inFunction || FUNCTIONS.has(node.type);
    for (const key of Object.keys(node)) {
      const v = node[key];
      if (Array.isArray(v)) {
        for (const item of v) if (isNode(item)) stack.push({ node: item, inFunction: child });
      } else if (isNode(v)) {
        stack.push({ node: v, inFunction: child });
      }
    }
  }
  const first = found.sort((a, b) => a.at - b.at)[0];
  if (first !== undefined) throw first.fail();
}

/** Blanks a range and keeps its line breaks, so a line number in an error is a line of the file. */
function blank(src: string): string {
  return src.replace(/[^\n]/g, ' ');
}

/** 7.1 step 3. The body sits in a block of its own, so `const t = ...` at the top of a script shadows the parameter instead of colliding. */
function wrapSource(src: string, program: AnyNode): string {
  const cuts: { start: number; end: number; text: string }[] = [];
  for (const stmt of program['body'] as AnyNode[]) {
    if (stmt.type === 'ImportDeclaration') cuts.push({ start: stmt.start, end: stmt.end, text: blank(src.slice(stmt.start, stmt.end)) });
    if (stmt.type === 'ExportDefaultDeclaration') {
      const start = stmt.start;
      const end = (stmt['declaration'] as AnyNode).start;
      cuts.push({ start, end, text: `${EXPORT_SLOT} = ${blank(src.slice(start, end)).replace(/ /g, '')}` });
    }
  }
  let body = '';
  let at = 0;
  for (const cut of cuts.sort((a, b) => a.start - b.start)) {
    body += src.slice(at, cut.start) + cut.text;
    at = cut.end;
  }
  body += src.slice(at);
  return `(function (${SURFACE.join(', ')}) { "use strict"; var ${EXPORT_SLOT}; { ${body}\n; } return ${EXPORT_SLOT}; })`;
}

function compile(file: string, src: string): string {
  let program: AnyNode;
  try {
    program = parse(src, { ecmaVersion: 2022, sourceType: 'module', locations: true }) as unknown as AnyNode;
  } catch (e) {
    throw invalidScript(file, `does not parse: ${(e as Error).message}`);
  }
  checkSurface(file, program);
  return wrapSource(src, program);
}

/** The line of the script an error passed through, from its stack: the frames of the vm script carry the file's own name. */
function scriptLine(stack: unknown, file: string): number | null {
  if (typeof stack !== 'string') return null;
  const at = stack.indexOf(`${file}:`);
  if (at < 0) return null;
  const m = /^:(\d+)/.exec(stack.slice(at + file.length));
  return m === null ? null : Number(m[1]);
}

/** The script line calling right now, for a check that can only run at the end of the script and has to name the verb. */
export function callerLine(file: string): number | null {
  const limit = Error.stackTraceLimit;
  Error.stackTraceLimit = 50; // a host verb sits a few frames under the boundary, and the default keeps 10
  const stack = new Error().stack;
  Error.stackTraceLimit = limit;
  return scriptLine(stack, file);
}

function describe(e: unknown): string {
  try {
    if (e !== null && typeof e === 'object' && 'message' in e) return String((e as { message: unknown }).message);
    return String(e);
  } catch {
    return 'an unprintable value';
  }
}

function makeConsole(lines: string[]): Record<string, (...args: unknown[]) => void> {
  let dropped = 0;
  const write = (level: string) => (...args: unknown[]): void => {
    if (lines.length >= CONSOLE_LINES) {
      dropped++;
      lines[CONSOLE_LINES - 1] = `(${dropped + 1} more console lines dropped)`;
      return;
    }
    // customInspect off: an [inspect.custom] method in the script would be called with host objects
    const text = args.map((a) => (typeof a === 'string' ? a : inspect(a, { customInspect: false, depth: 4, breakLength: Infinity }))).join(' ');
    lines.push(level === 'log' ? text : `${level}: ${text}`);
  };
  return { log: write('log'), info: write('info'), warn: write('warn'), error: write('error'), debug: write('debug') };
}

export function loadScript(file: string, helpers: MotionHelpers, o: LoadOptions = {}): LoadedScript {
  const wrapped = compile(file, readSource(file, o));
  const budget = o.timeoutMs ?? TIMEOUT_MS;
  const deadline = Date.now() + budget;
  const remaining = (): number => Math.max(1, deadline - Date.now());

  const sandbox = Object.create(null) as Record<string, unknown>;
  const ctx = vm.createContext(sandbox, {
    name: 'aeb-motion',
    codeGeneration: { strings: false, wasm: false },
    microtaskMode: 'afterEvaluate',
  });
  // read before any script code runs, so a script that replaces Error or Array changes nothing here
  const intrinsics: ContextIntrinsics = {
    error: vm.runInContext('Error', ctx) as ContextIntrinsics['error'],
    array: vm.runInContext('(function () { return []; })', ctx) as ContextIntrinsics['array'],
  };
  const boundary: Boundary = createBoundary(intrinsics);
  const lines: string[] = [];
  sandbox['console'] = boundary.toScript(makeConsole(lines));

  const translate = (e: unknown): unknown => {
    if ((e as { code?: unknown } | null)?.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return invalidScript(file, `ran past ${budget / 1000} s of wall clock and was stopped; a busy machine counts too, so run it again when the machine is free before changing the script`);
    const host = boundary.original(e) ?? (e instanceof Error ? e : undefined);
    if (host instanceof MotionError) {
      const line = scriptLine(host.stack, file);
      if (line !== null && !host.message.includes(' (line ')) host.message += ` (line ${line})`;
      return host;
    }
    // a TypeError in the host from a value of the wrong shape is the script's too; the original stays on `cause`
    const source = host ?? e;
    const line = scriptLine((source as { stack?: unknown } | null)?.stack, file);
    const out = invalidScript(file, `threw${line === null ? '' : ` at line ${line}`}: ${describe(source)}`);
    if (host !== undefined) out.cause = host;
    return out;
  };

  const runInContext = <T>(fn: () => T): T => {
    let out: T | undefined;
    sandbox[ENTER_SLOT] = boundary.toScript(() => {
      out = fn();
    });
    try {
      vm.runInContext(ENTER_SOURCE, ctx, { filename: 'aeb-motion-entry.js', timeout: remaining() });
    } catch (e) {
      throw translate(e);
    }
    return out as T;
  };

  let factory: (...args: unknown[]) => unknown;
  try {
    factory = vm.runInContext(wrapped, ctx, { filename: file, timeout: remaining() }) as typeof factory;
  } catch (e) {
    if ((e as { name?: unknown } | null)?.name === 'SyntaxError') throw invalidScript(file, `does not compile: ${describe(e)}`);
    throw translate(e);
  }

  labelApi(spring, { name: 'spring', code: 'MOTION_SCRIPT_INVALID' });
  const surface: Record<(typeof SURFACE)[number], unknown> = { motion, ease, spring, stagger: helpers.stagger, t: helpers.t, color: helpers.color, path: helpers.path };
  const script = runInContext(() => boundary.fromScript(factory(...SURFACE.map((name) => boundary.toScript(surface[name])))));
  if (!isMotionScript(script)) throw invalidScript(file, `export default must be what motion(name, fn) returns, got ${describe(script)}`);
  return { script, runInContext, console: lines };
}
