// importMotion against the committed Figma Motion readback (test/fixtures/figma/motion/): the slide-and-fade card (EASE_OUT on
// the arriving key, translation as an offset), the CUSTOM_SPRING badge (VECTOR scale, the duration-normalized spring that
// get_motion_context renders as a CSS linear() list), plus an unverified map rejecting everything and the rejections that name
// their field.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { lint, validate } from '../ir/index.ts';
import type { AebMotion, AeirProject, FigmaMotionKeyframe, Keyframe, Layer, ShapeLayer, Vec2 } from '../ir/types.ts';
import { importFigma } from './import.ts';
import { DEFAULT_MOTION_MAP, figmaSpring, importMotion, type FigmaMotionMap } from './motion.ts';
import { finishScene, node, rot, solid, stubDeps } from './test-util.ts';
import type { FNode } from './types.ts';

const FIX = fileURLToPath(new URL('../../test/fixtures/figma/motion/', import.meta.url));
const readback = JSON.parse(readFileSync(FIX + 'plugin-keyframes.json', 'utf8')) as {
  timelines: { id: string; duration: number }[];
  animated: { id: string; manualKeyframeTracks: AebMotion['tracks'][number]['manualKeyframeTracks']; animations: AebMotion['tracks'][number]['animations'] }[];
};
const context = JSON.parse(readFileSync(FIX + 'motion-context.json', 'utf8')) as { nodes: { nodeId: string; codeSnippets: { css: string } }[] };

const MOTION: AebMotion = { timelines: readback.timelines, tracks: readback.animated.map((a) => ({ nodeId: a.id, manualKeyframeTracks: a.manualKeyframeTracks, animations: a.animations, reactions: null })) };

/** A scene with the fixture's ids: frame 9:4 holding the card 9:5 (resting y 92) and the badge 9:8. */
async function motionDoc(): Promise<AeirProject> {
  const card: FNode = { ...node('FRAME', 'Motion Card', 300, 120, rot(0, 45, 92), { fills: [solid(1, 1, 1)] }), id: '9:5' };
  const badge: FNode = { ...node('FRAME', 'Spring Badge', 44, 44, rot(0, 173, 20), { fills: [solid(0.4, 0.3, 1)], cornerRadius: 22 }), id: '9:8' };
  const root: FNode = { ...node('FRAME', 'Motion', 390, 300, rot(0), { children: [card, badge], fills: [solid(0.97, 0.97, 0.98)] }), id: '9:4' };
  return importFigma(finishScene(root), { created: '2026-10-28T00:00:00.000Z' }, stubDeps());
}

function layer(doc: AeirProject, id: string): Layer {
  return doc.comps[0]?.layers.find((l) => l.id === `fig:${id}`) as Layer;
}

test('the timeline (2 s) sets the comp to 60 frames at 30 fps', async () => {
  const out = importMotion(MOTION, await motionDoc());
  assert.equal(out.comps[0]?.durationFrames, 60);
  assert.deepEqual(out.comps[0]?.workArea, [0, 60]);
});

test('Motion Card: TRANSLATION_Y 48 to 0 as an offset from the resting y, OPACITY 0 to 1, EASE_OUT on the arriving key', async () => {
  const out = importMotion(MOTION, await motionDoc());
  const card = layer(out, '9:5') as ShapeLayer;
  const pos = card.transform.position as { keys: Keyframe<Vec2>[] };
  assert.deepEqual(pos.keys.map((k) => k.t), [0, 18]);
  assert.deepEqual(pos.keys.map((k) => k.v), [[195, 152 + 48], [195, 152]]);
  // segment 0 -> 0.6 s eases with the second key's EASE_OUT (0, 0, 0.58, 1): Lottie o = (0, 0), i = (0.58, 1)
  assert.deepEqual(pos.keys[0]?.easeOut, { x: 0, y: 0 });
  assert.deepEqual(pos.keys[1]?.easeIn, { x: 0.58, y: 1 });
  // the card is a frame (a container): its OPACITY track goes on the layer, so the fade reaches its children once the planner
  // splits the frame paint into a bg layer and a precomp (integration fix, the Motion fixture's texts stayed opaque)
  const op = card.opacity as { keys: Keyframe<number>[] };
  assert.deepEqual(op.keys.map((k) => [k.t, k.v]), [[0, 0], [18, 100]]);
  const g = card.contents[0] as Extract<ShapeLayer['contents'][number], { kind: 'group' }>;
  assert.deepEqual(g.transform.opacity, { k: 100 });
  assert.ok(!out.report.some((i) => i.code === 'MOTION_IMPORT_REJECTED'), JSON.stringify(out.report.filter((i) => i.code === 'MOTION_IMPORT_REJECTED')));
});

test('Spring Badge: SCALE_XY 0.2 to 1 with CUSTOM_SPRING bounce 0.45 baked per frame from 0.5 s to 1.3 s', async () => {
  const out = importMotion(MOTION, await motionDoc());
  const badge = layer(out, '9:8');
  const sc = badge.transform.scale as { keys: Keyframe<Vec2>[]; baked?: { kind: string; from: number; to: number }; authored?: { kind: string; bounce?: number; calibrated?: boolean } };
  assert.equal(sc.keys[0]?.t, 15);
  assert.ok(Math.abs((sc.keys[0]?.v[0] as number) - 20) < 1e-4);
  assert.equal(sc.keys[sc.keys.length - 1]?.t, 39);
  assert.deepEqual(sc.keys[sc.keys.length - 1]?.v, [100, 100]);
  assert.equal(sc.keys.length, 25, 'one key per frame from 15 to 39');
  assert.equal(sc.baked?.kind, 'spring');
  assert.equal(sc.authored?.kind, 'figmaSpring');
  assert.equal(sc.authored?.calibrated, true);
  assert.ok(sc.keys.some((k) => (k.v[0] as number) > 109), 'the spring overshoots (the peak is 1.1263 of the move, sampled at frame 22)');
  const op = badge.opacity as { keys: Keyframe<number>[] };
  assert.deepEqual(op.keys.map((k) => [k.t, k.v]), [[15, 0], [21, 100]]);
  assert.deepEqual(validate(out), []);
  assert.ok(!lint(out).some((i) => i.level === 'error' && i.code !== 'AABB_MISMATCH'), JSON.stringify(lint(out).filter((i) => i.level === 'error').slice(0, 3)));
});

test('the normalized spring reproduces get_motion_context\'s linear() samples for bounce 0.45 (within 1e-3)', () => {
  const css = context.nodes.find((n) => n.nodeId === '9:8')?.codeSnippets.css ?? '';
  const list = /linear\(([^)]*)\)/.exec(css)?.[1]?.split(',').map((x) => Number(x.trim())) ?? [];
  assert.ok(list.length > 40, `samples: ${list.length}`);
  const n = list.length - 1;
  let worst = 0;
  list.forEach((v, k) => {
    worst = Math.max(worst, Math.abs(figmaSpring(k / n, 0.45, DEFAULT_MOTION_MAP.springEnvelope) - v));
  });
  assert.ok(worst < 1e-3, `worst ${worst}`);
});

test('an unverified map rejects every track (never guessing) but keeps the timeline', async () => {
  const unverified: FigmaMotionMap = { ...DEFAULT_MOTION_MAP, verified: false, source: 'no fixture' };
  const out = importMotion(MOTION, await motionDoc(), unverified);
  const rej = out.report.filter((i) => i.code === 'MOTION_IMPORT_REJECTED');
  assert.equal(rej.length, 4);
  assert.ok(rej.some((i) => /manualKeyframeTracks\.SCALE_XY/.test(i.message)));
  assert.equal(out.comps[0]?.durationFrames, 60);
  assert.ok('k' in (layer(out, '9:8').transform.scale as object));
});

test('rejections name their field: variable-bound easings, unmapped properties, missing layers; ROTATION is flagged unverified', async () => {
  const kf = (t: number, value: number, easing: unknown): FigmaMotionKeyframe => ({ id: `k${t}`, timelinePosition: t, easing: easing as NonNullable<FigmaMotionKeyframe['easing']> | null, value: { type: 'FLOAT', value } });
  const motion: AebMotion = {
    timelines: [],
    tracks: [
      {
        nodeId: '9:5',
        animations: null,
        reactions: null,
        manualKeyframeTracks: {
          OPACITY: { id: 'o', baseValue: { type: 'FLOAT', value: 1 }, keyframes: [kf(0, 0, null), kf(1, 1, { id: 'VariableID:1:2', type: 'VARIABLE_ALIAS' })] },
          CORNER_RADIUS: { id: 'c', baseValue: { type: 'FLOAT', value: 0 }, keyframes: [kf(0, 0, null), kf(1, 8, null)] },
          ROTATION: { id: 'r', baseValue: { type: 'FLOAT', value: 0 }, keyframes: [kf(0, 0, null), kf(1, 90, { type: 'HOLD' })] },
        },
      },
      { nodeId: '77:77', animations: null, reactions: null, manualKeyframeTracks: { OPACITY: { id: 'o', keyframes: [] } } },
    ],
  };
  const out = importMotion(motion, await motionDoc());
  const rej = out.report.filter((i) => i.code === 'MOTION_IMPORT_REJECTED').map((i) => i.message);
  assert.ok(rej.some((m) => /VariableAlias/.test(m)), JSON.stringify(rej));
  assert.ok(rej.some((m) => /CORNER_RADIUS/.test(m)));
  assert.ok(rej.some((m) => /77:77/.test(m)));
  assert.ok(out.report.some((i) => i.code === 'MOTION_MAPPING_UNVERIFIED'));
  const r = layer(out, '9:5').transform.rotation as { keys: Keyframe<number>[] };
  assert.deepEqual(r.keys.map((k) => k.v), [0, -90]);
  assert.equal(r.keys[0]?.hold, true);
});

test('docs/figma-motion-map.json is the map importMotion reads, and equals the fixture-derived oracle', async () => {
  const { DEFAULT_MOTION_MAP: map, MOTION_MAP_ORACLE } = await import('./motion.ts');
  const { $comment, ...rest } = map as unknown as Record<string, unknown>;
  assert.ok(typeof $comment === 'string');
  assert.deepEqual(rest, MOTION_MAP_ORACLE);
});
