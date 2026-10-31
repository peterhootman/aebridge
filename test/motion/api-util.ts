// What the motion-api tests share: a fresh copy of the section 7 fixture, a MotionApi bound to it with no vm in between, and
// script files in a throwaway folder for the tests that go through the loader.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createApi } from '../../src/motion/api.ts';
import { bindHelpers, type MotionHelpers } from '../../src/motion/helpers.ts';
import type { MotionState, RunOptions } from '../../src/motion/types.ts';
import type { AeirProject, Comp, Layer, MotionApi, ReportItem } from '../../src/ir/types.ts';

export const FIXTURE = path.resolve(import.meta.dirname, '..', 'fixtures', 'ir', 'motion-example.aeir.json');
export const EXAMPLE_TS = path.resolve(import.meta.dirname, 'example.ts');
export const EXAMPLE_JS = path.resolve(import.meta.dirname, 'example.js');

export function fixture(): AeirProject {
  return JSON.parse(readFileSync(FIXTURE, 'utf8')) as AeirProject;
}

export interface Session {
  doc: AeirProject;
  comp: Comp;
  report: ReportItem[];
  api: MotionApi;
  helpers: MotionHelpers;
  state: MotionState;
  /** A layer of the bound comp by selector name. */
  layer(name: string): Layer;
  codes(): string[];
}

export function session(doc: AeirProject = fixture(), options: RunOptions = {}): Session {
  const comp = doc.comps[0] as Comp;
  const report: ReportItem[] = [];
  const state: MotionState = { doc, comp, report, options, script: 'motion/test.ts' };
  const helpers = bindHelpers(() => comp, (code, message) => void report.push({ level: 'info', code, stage: 'motion', message }));
  return {
    doc, comp, report, helpers, state,
    api: createApi(state),
    layer(name) {
      const hit = comp.layers.find((l) => (l.figmaName ?? l.name) === name);
      if (hit === undefined) throw new Error(`no layer ${name}`);
      return hit;
    },
    codes: () => report.map((i) => i.code),
  };
}

const dir = mkdtempSync(path.join(os.tmpdir(), 'aeb-motion-'));
let n = 0;

/** Writes a script body to a new file and returns its path. */
export function script(body: string, ext = '.js'): string {
  const file = path.join(dir, `script-${++n}${ext}`);
  writeFileSync(file, body);
  return file;
}
