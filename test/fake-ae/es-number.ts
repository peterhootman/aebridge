// How ExtendScript reads a number, as measured on AE 26.5 (probes p21, p24, p25; REPORT.md section 15). The fake runs V8, which is
// correctly rounded and whose Number() is the identity on a number, so without this a bundle that writes a long literal, or a
// runtime that calls Number() on a speed, passes here and fails live. Both happened: the first live export of the section 7 example
// failed on an influence that Number() had moved, and 251 of the 2,277 speeds and influences of two real bundles were misread.
//
// esLiteral: the digits are read as one integer, rounded once to a double, and divided once by a power of ten, the fraction cut at
// 17 digits with the next digit rounding. Reproduces 2,277 of 2,277 literals (p21), and 600 of 600 for Number(string).
// esSnap: Number(x) and parseFloat(x) on a number round it to 15 significant digits, the exponent taken from a double log10, and if
// that is whole, return it; anything else comes back unchanged. Reproduces 396 of 396 rows (p25).

const FRACTION_DIGITS = 17;

/** The double ExtendScript's parser makes of a plain decimal literal (no exponent). Outside the measured form it defers to Number(). */
export function esLiteral(text: string): number {
  const m = /^(-?)(\d*)\.?(\d*)$/.exec(text);
  if (!m) return Number(text);
  const neg = m[1] === '-';
  const whole = m[2] as string;
  const fraction = m[3] as string;
  let digits = BigInt(whole + fraction.slice(0, FRACTION_DIGITS) || '0');
  if (fraction.length > FRACTION_DIGITS && Number(fraction[FRACTION_DIGITS]) >= 5) digits += 1n;
  const value = Number(digits) / 10 ** Math.min(fraction.length, FRACTION_DIGITS);
  return neg ? -value : value;
}

/** Round half to even, which is what the row 100000000000000.5 reads back as (p25). */
function rint(x: number): number {
  const floor = Math.floor(x);
  const rest = x - floor;
  if (rest < 0.5) return floor;
  if (rest > 0.5) return floor + 1;
  return floor % 2 === 0 ? floor : floor + 1;
}

/** What Number(x) and parseFloat(x) return for a number x. */
export function esSnap(x: number): number {
  if (!Number.isFinite(x) || x === 0) return x;
  const size = Math.abs(x);
  const decimals = size < 1 ? 14 : 15 - (Math.floor(Math.log10(size)) + 1);
  const scale = 10 ** decimals;
  const rounded = rint(size * scale) / scale;
  return Number.isInteger(rounded) ? Math.sign(x) * rounded : x;
}

const TOKEN = /"(?:[^"\\]|\\.)*"|-?\d*\.\d+(?![\d.]*[eE])/g;

/** A chunk's text with every decimal literal replaced by what the parser makes of it. Strings stay. Returns how many moved. */
export function parseLikeExtendScript(text: string): { text: string; moved: number } {
  let moved = 0;
  const out = text.replace(TOKEN, (token) => {
    if (token.startsWith('"')) return token;
    const read = esLiteral(token);
    if (read === Number(token)) return token;
    moved++;
    return String(read);
  });
  return { text: out, moved };
}
