// Pre-launch ExtendScript gate (ARCHITECTURE 6.9 and 6.10 rule 1). A syntax error in a .jsx is reported by After
// Effects as a modal ("Unable to execute script at line N") before any statement runs, and
// app.beginSuppressDialogs() cannot cover it (measured during the probe suite), so nothing reaches AE until every
// file it will parse has passed this gate: the entry, every file it pulls in through #include or //@include, and
// any extra file the caller names (the data chunks a bundle evals).
//
// What blocks a launch (each one would either pop the parse modal or is a rule the probe suite never broke):
//   - acorn at ecmaVersion 3 fails on the file with its preprocessor directive lines blanked out
//     (#include, #includepath, #target, #targetengine, #script, #strict); line numbers are kept;
//   - a byte above 0x7E or a control byte other than tab, LF and CR (rule 4: scripts are ASCII only);
//   - the escaped form of U+2028 or U+2029 (ExtendScript treats U+2028 as a line terminator even inside a
//     string literal, measured; whether the escape parses was never measured, so the probe lint rejected it);
//   - an include that resolves to no file (AE reports that as a modal too).
// What only warns: the ES3 API guard of scripts/es3-gate.mjs (JSON., Object.keys, array extras, console outside
// lib/). Those throw catchable errors at run time instead of popping a modal, and the probe scripts that ran on
// 26.5 mention JSON and Object.keys, so the launcher reports them and launches anyway.
//
// Reserved words: 6.9 parses with allowReserved 'never' (a keyword is not even allowed as a property name), which
// is the default here. The probe suite's lint.mjs used acorn's ES3 default instead, and AE 26.5 ran p04_ease.jsx,
// which writes `P.default = ...` (measured), so `reserved: 'es3'` reproduces the measured launcher for probes.
import { parse } from 'acorn';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { oneLine } from '../shared/lines.ts';

export type GateRule = 'parse' | 'non-ascii' | 'line-separator' | 'include-missing' | 'unreadable';

export interface GateProblem {
  file: string;
  /** 1-based line. */
  line: number;
  /** 0-based column, as acorn reports it (lint.mjs printed the same numbers, `91:76`). */
  column: number;
  rule: GateRule;
  message: string;
}

export interface GateWarning {
  file: string;
  line: number;
  rule: 'es3-api';
  message: string;
}

export interface GateInclude {
  from: string;
  line: number;
  directive: '#include' | '//@include';
  target: string;
  resolved: string | null;
}

export interface GateOptions {
  /** 'never' (default, section 6.9) or 'es3' (acorn's ES3 default, what the probe suite's lint ran). */
  reserved?: 'never' | 'es3';
  /** Follow #include and //@include (default true). */
  followIncludes?: boolean;
  /** More files to gate, such as the chunk files a bundle evals at run time. */
  extraFiles?: string[];
  /** File reader, injectable for tests. */
  read?: (file: string) => Buffer;
}

export interface GateResult {
  ok: boolean;
  /** Every file parsed, entry first, in visiting order. */
  files: string[];
  includes: GateInclude[];
  problems: GateProblem[];
  warnings: GateWarning[];
}

/** The preprocessor lines blanked before parsing (6.9, plus #targetengine as scripts/es3-gate.mjs strips it). */
export const DIRECTIVE_RE = /^[ \t]*#(include|includepath|target|targetengine|script|strict)\b.*$/gm;

const INCLUDE_RE = /^[ \t]*(#|\/\/[ \t]*@)include[ \t]+(?:"([^"]*)"|'([^']*)'|(\S+))/;
const INCLUDEPATH_RE = /^[ \t]*#includepath[ \t]+(?:"([^"]*)"|'([^']*)'|(\S+))/;
const LINE_SEPARATOR_ESCAPE_RE = /\\u202[89]/i;
const API_GUARDS: { re: RegExp; what: string }[] = [
  { re: /\bJSON\s*\./, what: 'JSON' },
  { re: /\bObject\s*\.\s*keys\b/, what: 'Object.keys' },
  { re: /\.\s*(map|forEach|filter|reduce|some|every)\s*\(/, what: 'an ES5 array method' },
  { re: /\bconsole\b/, what: 'console' },
];

/** Replaces each directive line with an empty line so acorn's line numbers match the file. */
export function stripDirectives(text: string): string {
  return text.replace(DIRECTIVE_RE, '');
}

function lineOf(text: string, offset: number): { line: number; column: number } {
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

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

/**
 * Resolves an include target the way ExtendScript does for the forms the bundles use: an absolute path as is,
 * otherwise relative to the including file's folder (measured p01: `#include "evidence.jsx"` resolved against the
 * script's folder with $.includePath empty), then against each #includepath entry seen so far in that file.
 */
export function resolveInclude(from: string, target: string, includePaths: string[], exists: (p: string) => boolean = isFile): string | null {
  if (path.isAbsolute(target)) return exists(target) ? path.normalize(target) : null;
  const bases = [path.dirname(from), ...includePaths.map((p) => (path.isAbsolute(p) ? p : path.resolve(path.dirname(from), p)))];
  for (const base of bases) {
    const candidate = path.resolve(base, target);
    if (exists(candidate)) return candidate;
  }
  return null;
}

/** Gate one text (no include following). Exposed for generated code that never touched the disk. */
export function gateText(file: string, buf: Buffer, opts: { reserved?: 'never' | 'es3' } = {}): { problems: GateProblem[]; warnings: GateWarning[] } {
  const problems: GateProblem[] = [];
  const warnings: GateWarning[] = [];
  const text = buf.toString('latin1');
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i] as number;
    if (b > 0x7e || (b < 0x20 && b !== 0x09 && b !== 0x0a && b !== 0x0d)) {
      const at = lineOf(text, i);
      problems.push({
        file,
        ...at,
        rule: 'non-ascii',
        message: `byte 0x${b.toString(16).padStart(2, '0')} at offset ${i}: scripts must be ASCII, with \\uXXXX escapes inside strings`,
      });
      break;
    }
  }
  const sep = LINE_SEPARATOR_ESCAPE_RE.exec(text);
  if (sep) {
    problems.push({
      file,
      ...lineOf(text, sep.index),
      rule: 'line-separator',
      message: `${sep[0]} escape: ExtendScript treats U+2028 as a line terminator inside a string literal; replace it with U+FFFD`,
    });
  }
  try {
    parse(stripDirectives(text), {
      ecmaVersion: 3,
      allowReserved: opts.reserved === 'es3' ? true : 'never',
      sourceType: 'script',
      locations: true,
    });
  } catch (e) {
    const err = e as { message?: string; loc?: { line: number; column: number } };
    problems.push({
      file,
      line: err.loc?.line ?? 0,
      column: err.loc?.column ?? 0,
      rule: 'parse',
      message: `not ES3: ${err.message ?? String(e)}`,
    });
  }
  if (!/[\\/]lib[\\/]/.test(file)) {
    const lines = text.split('\n');
    for (const g of API_GUARDS) {
      for (let n = 0; n < lines.length; n++) {
        if (g.re.test(lines[n] as string)) {
          warnings.push({ file, line: n + 1, rule: 'es3-api', message: `uses ${g.what}, which ExtendScript 4.5.6 lacks (measured p01); fine inside a string, a ReferenceError at run time otherwise` });
          break;
        }
      }
    }
  }
  return { problems, warnings };
}

/**
 * Gates a script and everything it includes. Iterative (explicit stack), each file visited once. Never throws for
 * a bad script; a file that cannot be read is an `unreadable` problem.
 */
export function gateScript(entry: string, opts: GateOptions = {}): GateResult {
  const read = opts.read ?? ((f: string) => readFileSync(f));
  const follow = opts.followIncludes !== false;
  const files: string[] = [];
  const includes: GateInclude[] = [];
  const problems: GateProblem[] = [];
  const warnings: GateWarning[] = [];
  const seen = new Set<string>();
  const stack: string[] = [...(opts.extraFiles ?? [])].reverse().map((f) => path.resolve(f));
  stack.push(path.resolve(entry));
  while (stack.length > 0) {
    const file = stack.pop() as string;
    if (seen.has(file)) continue;
    seen.add(file);
    files.push(file);
    let buf: Buffer;
    try {
      buf = read(file);
    } catch (e) {
      problems.push({ file, line: 0, column: 0, rule: 'unreadable', message: `cannot read: ${(e as Error).message}` });
      continue;
    }
    const r = gateText(file, buf, opts.reserved === undefined ? {} : { reserved: opts.reserved });
    problems.push(...r.problems);
    warnings.push(...r.warnings);
    if (!follow) continue;
    const lines = buf.toString('latin1').split('\n');
    const includePaths: string[] = [];
    const next: string[] = [];
    for (let n = 0; n < lines.length; n++) {
      const raw = lines[n] as string;
      const ip = INCLUDEPATH_RE.exec(raw);
      if (ip) {
        const value = ip[1] ?? ip[2] ?? ip[3] ?? '';
        for (const part of value.split(';')) if (part.trim()) includePaths.push(part.trim());
        continue;
      }
      const m = INCLUDE_RE.exec(raw);
      if (!m) continue;
      const target = (m[2] ?? m[3] ?? m[4] ?? '').trim();
      const directive = m[1] === '#' ? '#include' : '//@include';
      const resolved = resolveInclude(file, target, includePaths);
      includes.push({ from: file, line: n + 1, directive, target, resolved });
      if (resolved === null) {
        problems.push({ file, line: n + 1, column: 0, rule: 'include-missing', message: `${directive} ${JSON.stringify(target)} resolves to no file` });
      } else {
        next.push(resolved);
      }
    }
    // depth-first in source order
    for (let i = next.length - 1; i >= 0; i--) stack.push(next[i] as string);
  }
  return { ok: problems.length === 0, files, includes, problems, warnings };
}

/** One line per problem, `file:line:column rule: message`, for reports and terminal output. */
export function formatProblems(problems: GateProblem[], relativeTo?: string): string {
  return problems
    .map((p) => oneLine(`${relativeTo ? path.relative(relativeTo, p.file) : p.file}:${p.line}:${p.column} ${p.rule}: ${p.message}`))
    .join('\n');
}
