// Figma Motion reads (typed as Beta in @figma/plugin-typings 1.142.0 and untouched by every studied plugin):
// every read sits in a try/catch and a throw is reported once per reply as MOTION_API_UNAVAILABLE. Values are
// serialized as they come; importMotion maps them (section 5.3).

import { MOTION_API_UNAVAILABLE, message, warn } from './errors.ts';
import { plain } from './value.ts';
import type { Ctx, FNode, Rec } from './types.ts';

export interface MotionAcc {
  timelines: { id: string; duration: number }[];
  tracks: Rec[];
  failed: boolean;
}

export function motionAcc(): MotionAcc {
  return { timelines: [], tracks: [], failed: false };
}

function fail(ctx: Ctx, acc: MotionAcc, id: string, e: unknown): void {
  if (!acc.failed) warn(ctx, MOTION_API_UNAVAILABLE, id, message(e));
  acc.failed = true;
}

export function readTimelines(ctx: Ctx, acc: MotionAcc, node: FNode, id: string): void {
  try {
    if (!('timelines' in node)) return;
    const list = node.timelines;
    if (!list) return;
    for (const t of list) {
      const tid = String(t.id);
      const duration = Number(t.duration);
      if (isFinite(duration) && !acc.timelines.some((x) => x.id === tid)) acc.timelines.push({ id: tid, duration });
    }
  } catch (e) {
    fail(ctx, acc, id, e);
  }
}

function empty(v: unknown): boolean {
  if (v === null || v === undefined) return true;
  if (Array.isArray(v)) return v.length === 0;
  return typeof v === 'object' && Object.keys(v as object).length === 0;
}

/** Adds a track for the node when any of animations, manualKeyframeTracks or reactions is non-empty. */
export function readTrack(ctx: Ctx, acc: MotionAcc, node: FNode, id: string): void {
  const out: Rec = { nodeId: id };
  let any = false;
  for (const k of ['animations', 'manualKeyframeTracks', 'reactions']) {
    let v: unknown = null;
    try {
      if (k in node) v = plain(ctx, node[k]);
    } catch (e) {
      fail(ctx, acc, id, e);
    }
    if (!empty(v)) any = true;
    out[k] = v === undefined ? null : v;
  }
  if (any) acc.tracks.push(out);
}
