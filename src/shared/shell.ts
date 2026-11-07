// A path or an id in a printed command. A hint is pasted as it stands, into an interactive shell (src/cli/printed-hints.test.ts), so what
// a shell would take apart goes in double quotes, the one form every shell here reads, or in single quotes where it holds ! on a POSIX
// shell, which history expansion reads inside double ones. One that holds a control character, a line ending above all, goes out on a
// POSIX shell as ANSI-C quoting, $'...', which zsh and bash read back as the same bytes: in any other quotes the hint would hold the
// character itself, which splits the printed line and which printing folds to a space (src/shared/lines.ts). Anything else prints as it
// came. A placeholder such as <dump-dir> is no value: it stays out of this and is filled in by hand. Every `aeb ...` a message prints
// passes its values through shellArg.
import path from 'node:path';

/** White space, the metacharacters, what quotes, expands or globs, ~, # and = where they start a word (= runs a command lookup in zsh), and ~ after = or :, which bash expands. A backslash separates folders on Windows. */
const SPECIAL = path.sep === '\\' ? /^[~#=]|[=:]~|[\s"'`$&|;<>()*?[\]{}!^]/ : /^[~#=]|[=:]~|[\s"'`$&|;<>()*?[\]{}!^\\]/;

/** A control character or a line separator. */
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/;

/** The body of $'...': a backslash and a quote escaped, \n, \r and \t by name, ! as \x21 against history expansion, and every other control character as the \xNN of its UTF-8 bytes, which bash 3.2 reads too. */
function ansiC(value: string): string {
  let out = '';
  for (const c of value) {
    if (c === '\\' || c === "'") out += `\\${c}`;
    else if (c === '\n') out += '\\n';
    else if (c === '\r') out += '\\r';
    else if (c === '\t') out += '\\t';
    else if (c === '!') out += '\\x21';
    else if (CONTROL.test(c)) for (const b of new TextEncoder().encode(c)) out += `\\x${b.toString(16).padStart(2, '0')}`;
    else out += c;
  }
  return out;
}

/** The value as one word of a shell command: as it came when plain, quoted when not, and "" when there is nothing to it, since a word that is not there shifts the next one. */
export function shellArg(value: string): string {
  if (value === '') return '""';
  if (path.sep === '/' && CONTROL.test(value)) return `$'${ansiC(value)}'`;
  if (!SPECIAL.test(value)) return value;
  if (path.sep === '/' && value.includes('!')) return `'${value.replaceAll("'", "'\\''")}'`;
  return `"${value.replace(path.sep === '\\' ? /["$`]/g : /["$`\\]/g, '\\$&')}"`;
}

/** A flag with its value. One that starts with a dash goes after =, or the parser reads it as the next flag. */
export function flagArg(name: string, value: string): string {
  return `--${name}${value.startsWith('-') ? '=' : ' '}${shellArg(value)}`;
}

/** REST, with what a run has parsed. It spends Tier 1 budget. */
export function fetchCommand(fileKey: string, ids: readonly string[]): string {
  return `aeb figma fetch ${shellArg(fileKey)} --nodes ${shellArg(ids.join(','))}`;
}

/** The token-free way to the same nodes. The folder is the reader's to name, and a caller with no key or ids prints PLAN_COMMAND. */
export function planCommand(fileKey: string, ids: readonly string[]): string {
  return `aeb figma mcp <dump-dir> --op plan --file-key ${shellArg(fileKey)} --roots ${shellArg(ids.join(','))}`;
}

export const PLAN_COMMAND = 'aeb figma mcp <dump-dir> --op plan --file-key <key> --roots <ids>';
