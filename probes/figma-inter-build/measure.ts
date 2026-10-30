// Which build of Inter does Figma's server-side renderer use? Lays out every unrotated single-line text node of the UI Card,
// Feature Grid and Motion captures with fontkit (src/fonts/ink.ts lineInk: each run at its size and tracking, kerning on) and
// compares the ink width with Figma's own (src/figma/text.ts figmaInkX, absoluteRenderBounds). The result and how to read it
// are in docs/research/figma-inter-build.md; KNOWN_BUILDS in src/fonts/known-builds.ts holds the conclusion.
//
// Run by hand from the repo root; npm test does not run it, and After Effects is not involved:
//   node --experimental-strip-types --no-warnings probes/figma-inter-build/measure.ts [--build name=dir]... [--markdown]
// Without --build it measures fonts/vendor/inter (the static Inter 3.19 faces). Each --build adds a column; dir holds static
// faces named <PostScript name>.otf or .ttf (Inter 3.19: "Inter Desktop/" in the release zip; Inter 4.x: "extras/ttf/").
// For the comparison of the research note: --build 3.19=fonts/vendor/inter --build 4.0=<dir> --build 4.1=<dir>.
// A row needs a face from every build, so a build missing a style drops that row for all (the count is printed).
import { existsSync } from 'node:fs';
import path from 'node:path';
import { normalize } from '../../src/figma/normalize.ts';
import { figmaInkX } from '../../src/figma/text.ts';
import { lineInk } from '../../src/fonts/ink.ts';

const ROOT = path.join(import.meta.dirname, '..', '..');
const FRAMES = ['ui-card', 'feature-grid', 'motion'];
const PS: Record<string, string> = {
  Regular: 'Inter-Regular',
  Medium: 'Inter-Medium',
  'Semi Bold': 'Inter-SemiBold',
  Bold: 'Inter-Bold',
  'Extra Bold': 'Inter-ExtraBold',
  Italic: 'Inter-Italic',
  Light: 'Inter-Light',
  Black: 'Inter-Black',
};

interface Row {
  frame: string;
  id: string;
  text: string;
  figma: number;
  width: Record<string, number>;
}

function parseArgs(argv: string[]): { builds: Record<string, string>; markdown: boolean } {
  const builds: Record<string, string> = {};
  let markdown = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--markdown') markdown = true;
    else if (a === '--build') {
      const spec = argv[++i] ?? '';
      const eq = spec.indexOf('=');
      if (eq <= 0) throw new Error(`--build wants name=dir, got "${spec}"`);
      builds[spec.slice(0, eq)] = path.resolve(spec.slice(eq + 1));
    } else throw new Error(`unknown argument ${a}`);
  }
  if (Object.keys(builds).length === 0) builds['3.19'] = path.join(ROOT, 'fonts', 'vendor', 'inter');
  return { builds, markdown };
}

function faceFile(dir: string, ps: string): string | null {
  for (const ext of ['otf', 'ttf']) {
    const f = path.join(dir, `${ps}.${ext}`);
    if (existsSync(f)) return f;
  }
  return null;
}

/** The ink width of a node with one build's faces, null when a face is missing or the line draws nothing. */
function inkWidth(n: any, dir: string): number | null {
  const st = n.style ?? {};
  const size = st.fontSize as number;
  const overrides: number[] = n.characterStyleOverrides ?? [];
  const table = n.styleOverrideTable ?? {};
  const text: string = n.characters;
  const runs: any[] = [];
  for (let i = 0; i < text.length; ) {
    const id = overrides[i] ?? 0;
    let j = i;
    while (j < text.length && (overrides[j] ?? 0) === id) j++;
    const s = id ? { ...st, ...table[id] } : st;
    const ps = PS[s.fontStyle ?? s.style ?? 'Regular'];
    const file = ps ? faceFile(dir, ps) : null;
    if (!ps || !file) return null;
    runs.push({ text: text.slice(i, j), font: { file, faceIndex: 0, psName: ps }, size: s.fontSize ?? size, letterSpacing: typeof s.letterSpacing === 'number' ? s.letterSpacing : 0 });
    i = j;
  }
  const ink = lineInk(runs);
  return ink.left === null || ink.right === null ? null : ink.right - ink.left;
}

function measure(builds: Record<string, string>): Row[] {
  const rows: Row[] = [];
  for (const frame of FRAMES) {
    const scene: any = normalize(path.join(ROOT, 'test', 'fixtures', 'figma', 'mcp', frame), {});
    const walk = (n: any): void => {
      for (const c of n.children ?? []) walk(c);
      if (n.type !== 'TEXT' || n.visible === false) return;
      const fig = figmaInkX(n);
      if (!fig) return;
      // one line, read from the render bounds: taller than 1.6 em is a wrapped or multi-line node
      if (!(n.absoluteRenderBounds?.height < (n.style?.fontSize as number) * 1.6) || /\n/.test(n.characters)) return;
      const width: Record<string, number> = {};
      for (const [name, dir] of Object.entries(builds)) {
        const w = inkWidth(n, dir);
        if (w === null) return;
        width[name] = w;
      }
      rows.push({ frame, id: n.id, text: n.characters, figma: fig.right - fig.left, width });
    };
    for (const n of scene.nodes) walk(n);
  }
  return rows;
}

function summary(rows: Row[], name: string): { mean: number; max: number; within: number } {
  const d = rows.map((r) => Math.abs((r.width[name] as number) - r.figma));
  return { mean: d.reduce((a, b) => a + b, 0) / d.length, max: Math.max(...d), within: d.filter((x) => x <= 0.5).length };
}

const { builds, markdown } = parseArgs(process.argv.slice(2));
const names = Object.keys(builds);
const rows = measure(builds);
const delta = (r: Row, b: string): string => {
  const d = ((r.width[b] as number) - r.figma).toFixed(2);
  return d === '-0.00' || d === '0.00' ? '0.00' : d.startsWith('-') ? d : `+${d}`;
};
if (markdown) {
  console.log(`| Frame | Node | Text | Figma ink px | ${names.map((b) => `${b} delta px`).join(' | ')} |`);
  console.log(`|---|---|---|---:|${names.map(() => '---:').join('|')}|`);
  for (const r of rows) console.log(`| ${r.frame} | ${r.id} | ${r.text} | ${r.figma.toFixed(2)} | ${names.map((b) => delta(r, b)).join(' | ')} |`);
  console.log('');
  console.log('| Build | Mean abs delta px | Max abs delta px | Within 0.5 px |');
  console.log('|---|---:|---:|---:|');
  for (const b of names) {
    const s = summary(rows, b);
    console.log(`| ${b} | ${s.mean.toFixed(3)} | ${s.max.toFixed(2)} | ${s.within}/${rows.length} |`);
  }
} else {
  console.log(['id'.padEnd(14), 'text'.padEnd(30), 'figma'.padStart(8), ...names.map((b) => b.padStart(8))].join(' '));
  for (const r of rows) console.log([r.id.padEnd(14), r.text.slice(0, 30).padEnd(30), r.figma.toFixed(2).padStart(8), ...names.map((b) => delta(r, b).padStart(8))].join(' '));
  console.log(`nodes ${rows.length}`);
  for (const b of names) {
    const s = summary(rows, b);
    console.log(`${b.padEnd(10)} mean |delta| ${s.mean.toFixed(3)}, max ${s.max.toFixed(2)}, within 0.5 px ${s.within}/${rows.length}`);
  }
}
