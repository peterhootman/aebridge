#!/usr/bin/env node
// ES3 gate for every ExtendScript file in the repo (runtime/**, probes/**/scripts/**, dist/runtime/**,
// and any .jsx passed as an argument). Mirrors what After Effects 26.5 accepts (measured, probes p01 to p12):
//   - ECMAScript 3 syntax only (acorn ecmaVersion 3, reserved words not allowed as identifiers)
//   - no raw non-ASCII bytes (all strings use \uXXXX escapes), no U+2028/U+2029 even escaped
//     (ExtendScript treats U+2028 as a line terminator inside a string literal, measured)
//   - no `JSON.`, `Object.keys`, `.map(`, `.forEach(`, `.filter(`, `.reduce(`, `.some(`, `.every(` outside lib/
//     (String.prototype.indexOf is ES3, so `.indexOf(` is allowed; Array.prototype.indexOf comes from the shim)
//   - no `console` reference at load time (google/AEUX's host.jsx failed to load on current AE for this)
//   - no trailing comma before `]` or `}` (house rule, section 6.9; ExtendScript tolerates both, measured p08,
//     but the emitter never writes them and a hand-written one is a sign of copied ES5 code)
//   - data chunks, manifests and the exporter config (`*.data.NN.jsx`, `*.manifest.jsx`,
//     `aeb-export.config.jsx`) are literal-only: `var` declarations whose initializers hold only objects,
//     arrays, literals and unary minus on numbers, the same rule as src/build/ast-gate.ts (section 15)
//   - no line longer than 2,000 characters, no file over 1 MB (chunk budgets, probe p08)
// `#include` and `// @include` lines are stripped before parsing (acorn does not know the directives).
import { parse, tokenizer } from 'acorn';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = process.argv.slice(2);
// probes/ is not gated by default: the probe scripts are research artifacts that already ran on AE 26.5
// (they mention JSON and Object.keys inside strings); pass `probes` explicitly to check them.
const targets = args.length ? args : ['runtime', 'dist/runtime'];

function* walk(dir) {
  let entries;
  try { entries = readdirSync(dir); } catch { return; }
  for (const name of entries) {
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (name === 'results' || name === 'data' || name === 'node_modules') continue;
      yield* walk(p);
    } else if (name.endsWith('.jsx')) {
      yield p;
    }
  }
}

const files = [];
for (const t of targets) {
  const p = path.resolve(root, t);
  try {
    if (statSync(p).isDirectory()) files.push(...walk(p)); else files.push(p);
  } catch { /* missing target is fine before the module exists */ }
}

let failures = 0;
const report = (file, msg) => { failures++; console.error(`${path.relative(root, file)}: ${msg}`); };

for (const file of files) {
  const buf = readFileSync(file);
  if (buf.length > 1024 * 1024) report(file, `file is ${buf.length} bytes; chunk budget is 1 MB (256 KB recommended)`);
  for (let i = 0; i < buf.length; i++) if (buf[i] > 0x7e || (buf[i] < 0x20 && buf[i] !== 0x0a && buf[i] !== 0x0d && buf[i] !== 0x09)) {
    report(file, `non-ASCII or control byte 0x${buf[i].toString(16)} at offset ${i}`); break;
  }
  const text = buf.toString('latin1');
  if (/\\u202[89]/i.test(text)) report(file, 'escaped U+2028/U+2029 is a line terminator in ExtendScript');
  const lines = text.split('\n');
  lines.forEach((l, i) => { if (l.length > 2000) report(file, `line ${i + 1} is ${l.length} characters (limit 2000)`); });
  const isLib = /[\\/]lib[\\/]/.test(file);
  if (!isLib) {
    // String.prototype.indexOf is ES3, so indexOf is not in this list; Array.prototype.indexOf must come from the shim.
    for (const re of [/\bJSON\s*\./, /\bObject\s*\.\s*keys\b/, /\.\s*(map|forEach|filter|reduce|some|every)\s*\(/, /\bconsole\b/]) {
      const m = text.match(re);
      if (m) report(file, `uses ${JSON.stringify(m[0])}, which ExtendScript lacks (shim it in runtime/lib or avoid it)`);
    }
  }
  const stripped = text
    .replace(/^[ \t]*#(include|includepath|target|targetengine|script|strict)\b.*$/gm, '')
    .replace(/^[ \t]*\/\/[ \t]*@(include|includepath|target|targetengine)\b.*$/gm, '');
  let ast = null;
  try {
    ast = parse(stripped, { ecmaVersion: 3, allowReserved: 'never', sourceType: 'script' });
  } catch (e) {
    report(file, `not ES3: ${e.message}`);
  }
  // Trailing commas: tokenize leniently (ecmaVersion 5 accepts object trailing commas) and look for `,` then `]`/`}`.
  try {
    let prev = null;
    for (const tok of tokenizer(stripped, { ecmaVersion: 5, allowReserved: true })) {
      const label = tok.type.label;
      if (prev === ',' && (label === ']' || label === '}')) { report(file, `trailing comma before ${label} at offset ${tok.start}`); break; }
      prev = label;
    }
  } catch { /* the parse error above already reported it */ }
  if (ast && /(\.data\.\d+\.jsx|\.manifest\.jsx|aeb-export\.config\.jsx)$/.test(file)) {
    const bad = literalOnlyViolation(ast);
    if (bad) report(file, `data file holds a non-literal node (${bad}); only var declarations of object, array and literal values are allowed`);
  }
}

// Returns a description of the first non-literal node in a data file's program, or null when it is clean.
function literalOnlyViolation(program) {
  for (const stmt of program.body) {
    if (stmt.type !== 'VariableDeclaration') return `${stmt.type} at ${stmt.start}`;
    for (const d of stmt.declarations) {
      if (!d.init) continue;
      const stack = [d.init];
      while (stack.length) {
        const n = stack.pop();
        if (n === null) continue; // array elision
        switch (n.type) {
          case 'Literal': break;
          case 'ArrayExpression': for (const e of n.elements) stack.push(e); break;
          case 'ObjectExpression':
            for (const p of n.properties) {
              if (p.computed || p.kind !== 'init' || p.method || p.shorthand) return `property form at ${p.start}`;
              stack.push(p.value);
            }
            break;
          case 'UnaryExpression':
            if (n.operator !== '-' || n.argument.type !== 'Literal' || typeof n.argument.value !== 'number') return `unary ${n.operator} at ${n.start}`;
            break;
          default: return `${n.type} at ${n.start}`;
        }
      }
    }
  }
  return null;
}

console.log(`es3-gate: ${files.length} file(s) checked, ${failures} problem(s)`);
process.exit(failures ? 1 : 0);
