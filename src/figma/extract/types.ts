// Shapes shared by the extractor modules. The reply shapes themselves are the AebDump family of
// src/ir/types.ts (and src/figma/dump.schema.json); the extractor builds them as plain records because the
// root tsconfig, not this one, sees src/ir.

export type Op = 'plan' | 'nodes' | 'image' | 'svg';

/** AEB_ARGS after defaults (section 9.2 banner). */
export interface Args {
  op: Op;
  fileKey: string;
  roots: string[];
  ids: string[];
  hash: string;
  planHash: string;
  maxChars: number;
  imageMaxBytes: number;
  rasterIds: string[];
  rasterScale: number;
  includeHidden: boolean;
  measureText: boolean;
  variables: boolean;
}

/** Per-call state: warnings, the mixed-value tally and the platform error count. */
export interface Ctx {
  args: Args;
  warnings: string[];
  mixed: Record<string, number>;
  platformErrors: number;
  raster: Set<string>;
}

// Figma nodes are read dynamically (a field table, guarded reads), so they travel as loose records.
export type FNode = any;
export type Rec = Record<string, unknown>;

export const EXTRACTOR = 'aeb-extract 2.0';
