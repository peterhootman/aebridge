// The matchName table (src/ae/matchnames.json) and its lookups. One row per matchName the bridge emits or reads;
// the measured rows come from probes/results/26.5-mac/matchname-tables.md (p06; the suite's original copy is
// probes/ae-26.5-macos/results/), the layer-style tree from
// p07, the rest from the AE scripting guide. The runtime copies the table at build time; everything Node-side
// (build, roundtrip, fake AE, lint) reads it through this module and src/ae/typed-map.ts.
import table from './matchnames.json' with { type: 'json' };

export type ValueType =
  | 'OneD'
  | 'TwoD'
  | 'TwoDSpatial'
  | 'ThreeD'
  | 'ThreeDSpatial'
  | 'Color'
  | 'Shape'
  | 'TextDocument'
  | 'LayerIndex'
  | 'MaskIndex'
  | 'Custom'
  | 'NoValue';

export type Arity = 0 | 1 | 2 | 3;

// The one Evidence union of section 3.2 (src/ir/types.ts is the single source of the IR types).
import type { Evidence } from '../ir/types.ts';
export type { Evidence };

export type Container =
  | 'layer'
  | 'transform'
  | 'contents'
  | 'group'
  | 'groupTransform'
  | 'item'
  | 'dashes'
  | 'taper'
  | 'wave'
  | 'repeaterTransform'
  | 'masks'
  | 'mask'
  | 'effect'
  | 'effectParam'
  | 'effectBuiltIn'
  | 'styles'
  | 'styleParam'
  | 'text'
  | 'animators'
  | 'animator'
  | 'selectors'
  | 'selector'
  | 'selectorAdvanced'
  | 'animatorProp';

export interface CalibrationUse {
  key: string; // calibration.json key (without the @target suffix)
  appliedBy: 'importer' | 'emitter';
  note?: string;
}

export interface MatchRow {
  mn: string;
  name: string; // AE display name (EN)
  kind: 'group' | 'property';
  container: Container;
  parent: string[]; // every group matchName the row sits in; empty for a layer's top-level children
  type: ValueType | null; // null for groups
  arity: Arity; // KeyframeEase count per side, 0 when no temporal ease applies
  dims: number; // elements AE expects in a value (what the emitter pads to)
  range: [number | null, number | null] | null;
  default: unknown;
  minVersion: string; // major.minor
  versionEvidence: string;
  keyable: boolean;
  holdOnly: boolean; // TEXT_DOCUMENT: keys exist but accept no ease
  indexed: boolean; // groups whose children are addressed by propertyIndex
  calibration: CalibrationUse | null;
  evidence: Evidence;
  source: string;
  ir: string | null; // JSON-pointer template relative to the owning layer (conventions in the JSON header)
  note?: string;
}

export interface MatchTable {
  version: number;
  generated: string;
  aeMeasured: string;
  conventions: Record<string, string>;
  rows: MatchRow[];
}

// Ease arity per value type (6.5 step 5, measured p04 for OneD, ThreeD_SPATIAL, ThreeD, COLOR, SHAPE and
// TEXT_DOCUMENT; TwoD and TwoD_SPATIAL from types-for-adobe, likely). The runtime still compares with the live
// propertyValueType and logs EASE_ARITY_ADJUSTED when the two disagree.
export const ARITY_BY_TYPE: Readonly<Record<ValueType, Arity>> = {
  OneD: 1,
  TwoD: 2,
  TwoDSpatial: 1,
  ThreeD: 3,
  ThreeDSpatial: 1,
  Color: 1,
  Shape: 1,
  TextDocument: 0,
  LayerIndex: 0,
  MaskIndex: 0,
  Custom: 0,
  NoValue: 0,
};

export const MATCHNAMES: MatchTable = table as unknown as MatchTable;

const byName = new Map<string, MatchRow>();
const children = new Map<string, MatchRow[]>();
for (const row of MATCHNAMES.rows) {
  if (byName.has(row.mn)) throw new Error(`matchnames.json: duplicate row ${row.mn}`);
  byName.set(row.mn, row);
}
for (const row of MATCHNAMES.rows) {
  for (const p of row.parent) {
    if (!byName.has(p)) throw new Error(`matchnames.json: ${row.mn} names an unknown parent ${p}`);
    let list = children.get(p);
    if (!list) {
      list = [];
      children.set(p, list);
    }
    list.push(row);
  }
}

export class MatchNameError extends Error {
  readonly mn: string;
  constructor(mn: string, message: string) {
    super(message);
    this.name = 'MatchNameError';
    this.mn = mn;
  }
}

/** The row for a matchName, or undefined when the table has none. */
export function lookup(mn: string): MatchRow | undefined {
  return byName.get(mn);
}

function must(mn: string): MatchRow {
  const row = byName.get(mn);
  if (!row) throw new MatchNameError(mn, `matchnames.json has no row for ${JSON.stringify(mn)}`);
  return row;
}

/** Rows whose parent list names mn, in table (AE) order. Throws when mn is unknown; a leaf has no children. */
export function childrenOf(mn: string): MatchRow[] {
  must(mn);
  return children.get(mn) ?? [];
}

/** The AE major.minor the bridge asserts the matchName exists in. */
export function minVersion(mn: string): string {
  return must(mn).minVersion;
}

/** KeyframeEase count per side for setTemporalEaseAtKey; 0 for groups and hold-only or value-less properties. */
export function arity(mn: string): Arity {
  return must(mn).arity;
}

/** Ease arity for a value type name, the same rule the table was built with. */
export function arityOfType(type: ValueType): Arity {
  return ARITY_BY_TYPE[type];
}

/** Every row, in table order (the order childrenOf returns, which is AE's property order). */
export function rows(): readonly MatchRow[] {
  return MATCHNAMES.rows;
}

/** Compare two major.minor strings numerically: negative when a < b. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map((s) => Number.parseInt(s, 10) || 0);
  const pb = b.split('.').map((s) => Number.parseInt(s, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** Rows whose floor is above the given target version (what aeb validate --target-ae reports). */
export function aboveVersion(target: string): MatchRow[] {
  return MATCHNAMES.rows.filter((r) => compareVersions(r.minVersion, target) > 0);
}
