// lint.mjs : pre-run guard for ExtendScript (ES3) probe files. Exits 1 on anything that would pop a parse-error dialog in AE.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
const file = process.argv[2];
const src = fs.readFileSync(file, 'utf8');
const problems = [];
const lines = src.split('\n');
lines.forEach((raw, i) => {
  const n = i + 1;
  const ln = raw.replace(/\/\/.*$/, '');  // ignore line comments
  if (/\\u202[89]/.test(ln)) problems.push(`${n}: \u2028/\u2029 escape (ExtendScript treats it as a line terminator inside a string)`);
  if (new RegExp('[' + String.fromCharCode(0x2028) + String.fromCharCode(0x2029) + ']').test(ln)) problems.push(`${n}: raw U+2028/2029`);
  if (/[^\x00-\x7f]/.test(ln)) problems.push(`${n}: non-ASCII character (use \\uXXXX or String.fromCharCode)`);
  if (/=>/.test(ln) && !/\/\/.*=>/.test(ln)) problems.push(`${n}: arrow function`);
  if (/\b(const|let)\s+[A-Za-z_$]/.test(ln)) problems.push(`${n}: const/let`);
  if (/,\s*[}\]]/.test(ln)) problems.push(`${n}: trailing comma`);
  if (/\bJSON\./.test(ln)) problems.push(`${n}: JSON object (undefined in ExtendScript)`);
  if (/\.(map|forEach|filter|reduce)\(/.test(ln) && !/\/\//.test(ln)) problems.push(`${n}: Array ES5 method (${RegExp.$1})`);
});
// acorn ES3 parse (strict ES3 grammar) when available, else node --check, on a copy without the #include line
try {
  const acorn = await import('acorn');
  try { acorn.parse(src.replace(/^#include[^\n]*$/mg, ''), { ecmaVersion: 3 }); }
  catch (e) { problems.push('acorn ES3: ' + e.message); }
} catch (e) { problems.push('acorn not installed (node --check only)'); }
// node --check on an ES5 copy without the #include line
const tmp = '/tmp/lint_' + process.pid + '.js';
fs.writeFileSync(tmp, src.replace(/^#include[^\n]*$/mg, ''));
try { execFileSync('node', ['--check', tmp], { stdio: 'pipe' }); } catch (e) { problems.push('node --check: ' + String(e.stderr).split('\n').slice(0, 6).join(' | ')); }
fs.unlinkSync(tmp);
if (problems.length) { console.error('LINT FAIL ' + file + '\n  ' + problems.join('\n  ')); process.exit(1); }
console.log('lint ok ' + file);
