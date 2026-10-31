# Phase 2 requests and notes: motion-compile

Nothing here ran on After Effects. The fake is the only evidence. Everything ran on Node 25.9 only; 22.12 and 24 are unverified.

## For motion-api

1. **`src/motion/handles/property.ts` `springFrom` drops `unverified`.** It copies mass, stiffness, damping and velocity by hand, so `.to(v, { ease: spring.bounce(0.3) })` and `.from(a).to(b, { ease: spring.figma('BOUNCY') })` lose `SPRING_PRESET_UNVERIFIED`. Fix: add `unverified: e.unverified` to the `springTrack` call. `insertKey` and `insertSegment` carry it, so only this path loses it.
2. **`keysFromList` takes no track, so `.keys()` loses an `expression`.** The other verbs keep it. If `.keys()` should too, `commit` needs to copy it.

## For build-motion

3. **Strip `unbaked`.** `strip()` in `src/build/build-doc.ts` deletes `authored` and `baked`; `unbaked` (below) stays in the BuildDoc. Harmless but it is payload: delete it beside them.
4. **Two springs on one track.** `authored` is the first run's, and `baked.source.runs` holds every run with its own `authored`. `springMarkers` could write one marker per run from there; today a track gets one marker.

## For wire: additive IR, to fold into section 3.2

Allowed additive edits to `src/ir/types.ts`, schemas regenerated:

- `BakeKind`, with the new member `'manual'`: `handle.bake()` on keys no ease forced to bake.
- `BakeInfo.source?: { keys, runs }`, `BakeRun`: what the two end keys cannot say. Written only for several runs, keys inside the range, or handles a bake replaced (overshoot, manual) and for a baked SHAPE segment, because a morph sets `authored` after `insertSegment` returns. A single spring or Elastic between two keys keeps the exact BakeInfo of 7.3.
- `Animated.unbaked?: BakeInfo`: what `unbake` took off, so `bake` rebuilds the same keys, every-2 and smooth included. Any key write drops it.
- `Ease` spring `unverified?: string`, and the same on `ResolvedEase` and `ResolvedSpring`: a `spring.bounce` or `spring.figma` has no report sink of its own.

`src/motion/keys.ts` gained exports for the seams: `isKeyed`, `restorable`, `KeyedTrack`, `squircleTrack`, `squircleContext`, `SquircleTracks`, `unbakeTrack`, `rebakeTrack`, `bakeSegments`, `segmentOvershoots`. `src/motion/compile.ts` gained `trackContext` and `replaceTrack`, `src/motion/bake.ts` `clampBaked`, `src/shared/compile.ts` `sideSeparates`. `bakeOvershoot` takes an optional `report`.

`bake(doc)` and `unbake(doc)` report into the returned document's `report`: they have no other sink.

## Deviations from the contract and the spec

- **P2-24 is wider than written.** The ruling says unbake is the two end keys. That loses keys on `.keys` with one spring or Elastic over three keys, and on two springs on one track, which is a plausible script. So a track holds runs (`baked.source.runs`), `unbake` restores every authored key, and `bake` rebuilds each run with its own ease. A single run is exactly the ruling. `bake(unbake(doc))` is key-for-key the same on every rig in `test/motion/bake.test.ts`, compiled or not.
- **New: `BAKE_VALUE_CLAMPED`.** 7.3 does not say what a baked overshoot past the AE range does. A spring into opacity 100 keys 103, and `src/build/expected.ts` refuses that with `IR_VALUE_RANGE`. `clampBaked` stops samples at the range in IR units (Drop Shadow opacity is 0..1 here, 0..255 in AE). Handles need no clamp: a keyed value stays in range and the render clamps.
- **Overlap of a write and a bake (the spec is silent).** A write that crosses a run writes the run out as plain keys first, so the keys outside the write stay as P2-5 asks, and the record goes with an info. Starting on the frame a run ends, at the value it ends with, leaves the run alone: `.spring()` then `.to()` from the returned frame is the common case.
- **A cut segment keeps its handles on both pieces.** P2-5 says the neighbours lose their `ae` block. It does not say what shape the cut pieces take. Both take the handles of the segment that was cut. A block that was the only copy of a literal number is derived through `aeToHandles` on the changed side, and stays literal on the unchanged side.
- **`.spring` with a `dur` longer than the settle:** it settles first, reports `SPRING_SETTLED` and stops there. `clipped` means it was really cut.
- **A spring at or past the comp end** is one hold key on the target, `settled: 'compEnd'`, returned frame `at`.
- **`from == to` with a velocity:** 7.3 says one hold key, so the velocity goes, and the report says so. The closed form would move; the settle rule has no tolerance to judge it by.
- **A spring ease on a path** (the matrix's SHAPE row) springs through its progress, 0 to 1, per vertex. `velocity` is ignored there: it is in value units.
- **`dur <= 0` on a segment** is `MOTION_DUR_REQUIRED`: two keys cannot share a frame.
- **`.bake()` across a hold** leaves the hold as a key: a sample cannot hold a step. Two manual runs result.
- **Smooth bake at the end of a run.** `temporalContinuous` means one speed through a key, so a key with a neighbour's segment on its other side is written plain (flags false), and only keys the run owns on both sides are auto. The outermost keys of a whole-track bake get the one-sided slope on both sides.
- **P2-35 tie.** A parameter that keyed a frame but has no next key leaves no segment, so the next parameter that keyed the frame shapes it, else linear. A parameter passing through a frame does not shape it, as the ruling says.
- **`ease.ae` with a negative spatial speed** writes 0 and warns, since AE would store 0 (p04) and tier `bit` could never hold. An influence outside [0.1, 100] is an error at the call: a literal cannot be clamped and stay literal.
- **`ease` is a Proxy:** a misspelt name throws `MOTION_EASE_UNKNOWN`. Not in the contract. A script is never type-checked and undefined means linear.
- **Arc-length ties (P2-11)** compare within 1e-9. Exact comparison let the noise of summing 200-sample lengths decide the tie; a mutation test caught it.

## Unverified on After Effects

- **Smooth bake (p16 g).** Whether `setTemporalAutoBezierAtKey` after an ease keeps the speed, or AE re-derives it. The fake keeps it. p16 g should also try a SHAPE property: auto-bezier on a path is unmeasured and `every: 2, smooth: true` writes it.
- **One-sided HOLD (p16 c).** `ae beside a hold` writes HOLD in, BEZIER out.
- **Negative COLOR speed (p16 d).** Back on COLOR stays BEZIER (P2-8).
- **Keys at the comp end (p16 e).** A spring stopped by the comp end keys exactly `compEnd`.
- **Very large speeds.** p04 accepted 5000. `inCirc` compiles to 55 times the average speed, and the property tests go to a delta of 1e9. Nothing above 5000 was measured; p16 b could add one.
- **AE's stored precision of a compiled speed (p16 a, b).** The literal `ae` numbers are `eq15` by construction; a compiled 16-digit speed is only as good as the channel.

## Seen while testing, not mine

Nothing outside this module failed in the tests run here: `test/motion/{ease,keys,spring,morph,bake,compile,finish}.test.ts` and `src/shared/{compile,ease,spring,squircle}.test.ts`. The whole suite was not run (shared machine). `report-codes.test.ts` will list the new codes until wire merges the rows above.
