// The seams inside src/motion (docs/dev-notes/phase2-contracts.md section 3). The handle interfaces a script sees are in
// src/ir/types.ts (MotionApi and friends) and re-exported from api.ts; this file holds what the modules pass each other.
import type { AeEase, AeirProject, Animated, Authored, Comp, Ease, Handle, Layer, ReportItem } from '../ir/types.ts';
import type { TrackInfo } from '../shared/index.ts';

/** aeb motion run's flags. */
export interface RunOptions {
  noSeparate?: boolean; // --no-separate: an overshooting joint Position bakes instead of separating
  noRescale?: boolean; // --no-rescale: comp.fps(n) on a keyed document throws instead of rescaling
  script?: string; // the path recorded in meta.source and createdBy; default the path runScript was given
}

/** The one mutable object of a run: api, handles and layer verbs all write through it. */
export interface MotionState {
  doc: AeirProject;
  comp: Comp; // the comp motion(name) named
  report: ReportItem[];
  options: RunOptions;
  script: string;
  /** Set by runScript: the file the script runs from, and the line of the last verb on each track, by `<layer id><pointer>`. */
  keyLines?: { file: string; lines: Map<string, number> };
  /** Set by runScript, run when the script ends: a verb that read a layer's place as it stood at its line checks it still holds. */
  afterScript?: (() => void)[];
  /** The document before the script wrote anything, and the layers it added as they were made: where a layer's design place is read. */
  scene?: AeirProject;
  added?: Map<string, Layer>;
  /** Layers a verb brought back from shy, by id, for GUIDE_SHOWN when the plan has run. */
  shownGuides?: Set<string>;
  /** Layers parentTo left away from the design, by id: what hangs from one went with it (L-68). One read back on its design leaves the set (L-71). */
  rebased?: Set<string>;
  /** The frames parentTo lines rebased on, by layer id: one of them can be what holds the layer, so a default reads them too (L-83, L-99). */
  atFrames?: Map<string, number[]>;
  /** The last line that read each layer onto its design, by id, and whether the chains it read still stand: that ends the checks above it (L-87). */
  landed?: Map<string, () => boolean>;
}

/** What the key math needs to know about one track. */
export interface KeyContext {
  fps: number;
  compEnd: number; // comp.durationFrames, for the spring's compEnd stop
  layerId: string;
  pointer: string; // layer-relative plain pointer, for report items
  info: TrackInfo; // src/ae/track-info.ts
  separable: boolean; // true only on a layer's joint Position (P2-8)
  report: ReportItem[];
  flip?: number[]; // per dimension, on a scale handle that takes magnitudes (7.2): -1 on a flipped axis
  range?: [number, number]; // what After Effects accepts on this property, in IR units: a baked sample stops there
  spacing?: BakeOptions & { used?: boolean }; // `every` and `smooth` on a verb: the runs it adds take them, and `used` says it added one
}

/** One requested key. `ease` shapes the segment that leaves this key (P2-10). */
export interface KeyRequest<T> {
  t: number; // integer frames; time strings are already converted
  v: T; // IR units: colors are RGB, flips applied, relative values resolved
  ease?: Ease | undefined;
}

/** An Ease after the Penner table: what writing one segment has to do. */
export type ResolvedEase =
  | { mode: 'linear' }
  | { mode: 'hold' }
  | { mode: 'cubic'; out: Handle; in: Handle; authored: Authored }
  | { mode: 'ae'; out: AeEase; in: AeEase; authored: Authored }
  | { mode: 'bake'; fn: (u: number) => number; kind: 'elastic' | 'bounce'; authored: Authored }
  | { mode: 'spring'; mass: number; stiffness: number; damping: number; velocity: number; unverified?: string };

/** A spring with every default filled in (P2-23). */
export interface ResolvedSpring<T> {
  from: T;
  to: T;
  at: number;
  dur?: number | undefined; // only with clip: true
  clip: boolean;
  mass: number;
  stiffness: number;
  damping: number;
  velocity: number;
  unverified?: string | undefined; // from spring.bounce and spring.figma: reported as SPRING_PRESET_UNVERIFIED
}

export interface SpringResult<T> {
  track: Animated<T>;
  settle: number; // the frame handle.spring() returns: at + s, or the clip or comp-end stop
}

export interface BakeOptions {
  every?: 1 | 2;
  smooth?: boolean;
}

/** handle.path(n).morphTo: both paths in the source layer's space, equal lengths, ready for two keys. */
export interface MorphResult<T> {
  from: T;
  to: T;
}

export interface FinishOptions {
  noSeparate: boolean;
  /** MotionState.rebased. */
  rebased?: ReadonlySet<string>;
  /** MotionState.scene: a comp it does not hold is one this run's plan made (L-72). */
  scene?: AeirProject;
}
