# Phase 2 contracts

Read this instead of re-deriving. `docs/ARCHITECTURE.md` stays the spec; where a ruling below differs from it, the ruling wins for Phase 2 and the wiring step folds it back. `src/ir/types.ts` and `src/motion/*.ts` are the TypeScript truth. Module keys: motion-api, motion-compile, runtime-keys, build-motion, export-fake, lottie-render, plan-isolate, wire.

What was run to write this (2026-10-30, base 420485e), not assumed:

- `test/fixtures/ir/motion-example.aeir.json` comes out of the real `importFigma` and planner, and `test/motion/fixture.test.ts` passes (8 of 8).
- The section 7 end state, applied by hand (keys on the Card and Header guides, a spring on Fab, four item springs, the morph keys, an `ae` ease, a time remap, a new null, reparented items), went through the real `planIsolation(stage: 'motion')`, `buildAe`, the fake AE and the real exporter: 0 failed layers, 0 violations, 0 export diffs, and a second plan pass returned nothing. **The fake does not prove AE: nothing here was run on AE.**
- The Penner table went through `handlesToAe` then `aeToHandles` on five property kinds: 144 checks, 5 fail, all overshoot (P2-8).
- `tsc` over the whole repo: 0 errors, the verbatim example included; a planted bad argument in a copy of it fails, so the example really is checked.

## 1. Gap audit

State: **exists** (usable as is), **partial**, **missing**. Skeletons do not count: everything in `src/motion/` that throws `not built yet` is missing.

### Section 7 and 7.1

| Clause | State | Evidence | Owner |
|---|---|---|---|
| `aeb/motion` API over the IR | missing | no `src/motion` at 420485e; `src/cli/handlers.ts:51-52` registers both motion commands as `missing(...)` | motion-api |
| `.ts` stripped, `MOTION_TS_UNSUPPORTED` below 22.13, plain `.js` | missing | no row in `docs/report-codes.md` | motion-api |
| vm context, API only, no `require` | missing | | motion-api |
| Example line: `comp.fps(30).duration('2s')` | missing | P2-31 | motion-api |
| Example line: `from(...).to({...})` with no target value | missing, and absent from the types until now | `FromChain` in `src/ir/types.ts`, P2-5 | motion-api |
| Example line: `to(v, { at, ease: spring(...) })` with no `dur` | missing, types required `dur` | P2-5, P2-23 | motion-compile |
| Example line: hex strings on `color.keys` | missing, types said `RGB` | `ColorValue`, P2-6 | motion-api |
| Example line: `stagger(i, 3)` | missing, and nowhere defined | `src/motion/helpers.ts`, P2-6 | motion-api |
| 7.1 step 1 read and strip | missing | | motion-api |
| 7.1 step 2 acorn surface check | missing; acorn is a dependency, acorn-walk is not | `package.json`; `src/build/ast-gate.ts` has an iterative walk to copy | motion-api |
| 7.1 step 3 slice transform | missing | | motion-api |
| 7.1 step 4 `runInContext` | missing, and as written its timeout does not cover the script | P2-19 | motion-api |
| 7.1 step 5 `runScript`, example in CI | missing; the spec names a fixture that cannot work | P2-1 | motion-api, wire |

### 7.2 Semantics

| Clause | State | Evidence | Owner |
|---|---|---|---|
| Selectors: name, paths, `*`, `**`, `#id`, role filters, `within` | missing | `src/cli/ls.ts:189` `layerPath` joins `layer.name`, so it prints `▽ Card/▽ List/Item 1`, which the example's `Card/List/Item 1` does not match | motion-api |
| `:precomp`, `sel('Button/*')` through a nested comp | missing | | motion-api |
| `sel()` returns the helper bundle; helpers nested in `ls` | partial | `ls` nests them (`src/cli/ls.ts:220`), the handle side is missing | motion-api |
| `each` in Figma child order, `.sort`, `.reverse` | missing | | motion-api |
| `fill(n)` etc. index in AE contents order | partial | `src/cli/ls.ts:145` prints 1-based, the example uses 0, P2-13 | motion-api |
| `position anchor scale rotation opacity` handles | missing | pointers exist in `src/ae/typed-map.ts` | motion-api |
| `path(n)`, `fill(n)`, `stroke(n)`, `gradient(n).start end opacity` | missing | | motion-api |
| `gradient(n).colors.keys` throws | missing, the handle was not in the types | added to `LayerHandle` | motion-api |
| `rect(n).size roundness` on a RectItem | missing | | motion-api |
| `rect(n).size radii smoothing` regenerating 16-vertex paths | missing; `squirclePath` exists | `src/shared/squircle.ts:120` | motion-compile |
| `trim.start end offset` adds a Trim item | missing | P2-34 | motion-api |
| `text.doc` hold only | missing in the API; the runtime writes keyed documents | `runtime/src/builder/60-text.jsx:417` | motion-api |
| `text.opacity position scale rotation tracking` | missing in the API and the runtime | section below | motion-api, runtime-keys |
| `effect(name).x` | missing | | motion-api |
| `style(kind).x` | cannot exist as written: the IR cannot hold it | P2-12 | motion-api |
| `timeRemap`, `marker(frame, name)` | missing in the API, emitter exists | section 7.6 row | motion-api |
| `.keys .from .to .hold .bake` | missing | P2-5 | motion-compile |
| `'500ms'`, `'0.5s'`, `TIME_ROUNDED` above 1/4 frame | missing here; the code exists at import stage only | `docs/report-codes.md:370` | motion-api |
| `.to(v, { space: 'comp' })` | partial: `toComp`, `fromComp` exist | `src/shared/bounds.ts:426,434` | motion-api |
| Scale magnitudes, `scale.abs()`, flips | partial: the lint warning exists | `src/ir/lint.ts:384` | motion-api |
| `comp.fps` rescale, `comp.duration` clamp | missing | P2-31 | motion-api |
| `ease.<penner>`, `cubic`, `ae`, `aeEasyEase`, `linear`, `hold` | namespace done, resolution missing | `src/motion/ease.ts`, `src/motion/penner.ts` | motion-compile |
| Bake per frame with `baked` and `authored`; `every: 2, smooth: true` | missing; `src/figma/motion.ts:245-266` is the pattern to follow | P2-24 | motion-compile |
| `aeb motion unbake` | missing | `src/cli/handlers.ts:52`, P2-24 | motion-compile, wire |
| Compile: per-dimension `AeEase`, influence and x clamps, LINEAR, HOLD | exists | `src/shared/compile.ts:180`, `src/shared/ease.ts:124` | none |
| Compile: joint or separated Position | exists | `src/shared/compile.ts:64` | none |
| Compile: `--no-separate` bakes | missing | P2-8 | motion-compile |
| Compile: COLOR and SHAPE speeds, no negative spatial speed, text HOLD | exists | `src/shared/ease.ts:69,130,134` | none |
| Guard: unkeyable property throws with the alternative | missing | | motion-api |
| Guards: `STROKE_COVER_TRICK`, `STROKE_MASK_STATIC`, `CROP_MOVES_WITH_LAYER` | partial: codes list `motion` as a stage, nothing emits them from motion | `docs/report-codes.md:71,321,325` | motion-api |
| Guard: opacity on a group handle or CT-on `:precomp` sets `isolate: 'auto'` | missing on the API side; the planner reads it | section Phase 2 row | motion-api |
| Guard: opacity fans out to non-matte helpers; scale or rotation on a matte-cropped primary | missing | | motion-api |
| Guard: `HUMAN_TRACK` | missing, no row | | motion-api |
| Guard: `TEXT_ANCHOR_LOCKED` | partial: lint and runtime warn, the API must throw | `src/ir/lint.ts:22`, `60-text.jsx:439` | motion-api |

### 7.3 to 7.6

| Clause | State | Evidence | Owner |
|---|---|---|---|
| Spring sampler, closed forms | exists | `src/shared/spring.ts:10,44` | none |
| Settle rule | exists | `src/shared/spring.ts:64` | none |
| `spring()` ease, `handle.spring()`, `from` default, `clip`, compEnd, return value | missing | P2-23 | motion-compile |
| `spring.bounce`, `spring.figma` | missing | `src/figma/motion.ts:245-254` has the import-side version | motion-compile |
| 7.4 steps 1 to 5 | missing | P2-11 | motion-compile, motion-api (step 1) |
| Lint on equal vertex counts | exists | `src/ir/lint.ts:14` | none |
| Morph in the projection and the fake | partial: keyed SHAPE works in both; no morph fixture | `src/lottie/project.ts:167`, `test/fake-ae/keys.test.ts:28` | lottie-render, export-fake |
| 7.5 `comp.add.*`, `duplicate`, `parentTo`, `moveAbove`, `moveBelow` | missing | P2-17, P2-18 | motion-api |
| 7.5 new solid in `Solids` | missing on the API side; the import builds that folder | `src/figma/import.ts:231`, `runtime/src/builder/70-footage.jsx:161` | motion-api |
| 7.6 time remap emission, seconds conversion | exists | `runtime/src/builder/45-layer.jsx:251`, `src/build/leaves.ts:238,279` | none |
| 7.6 projection `tm` | exists | `src/lottie/project.ts:341` | none |

### Section 13, Phase 2 paragraph

| Item | State | Evidence | Owner |
|---|---|---|---|
| Keyframe emission in the measured order | exists | `runtime/src/builder/80-keys.jsx:229`; fake traps in `test/fake-ae/traps.json` | none |
| One-sided HOLD after an ease | partial: written, unmeasured | `80-keys.jsx:266` re-asserts both sides, spec 6.5 calls it likely, p16 c | runtime-keys |
| Text animators: emission | **missing** | `grep 'ADBE Text Animators' runtime/src/builder` finds nothing | runtime-keys |
| Text animators: leaves, expected export | exists, never exercised | `src/build/leaves.ts:404-416` | build-motion |
| Text animators: typed-map rows | exists, measured | `src/ae/typed-map.ts`, `src/ae/matchnames.json` | none |
| Text animators: projection | partial: one Add selector only | `src/lottie/project.ts:893` | lottie-render |
| Text animators: fake model | partial: addProperty rules exist, keys unexercised | `test/fake-ae/model/props.ts:43-46,649` | export-fake |
| Text animators: exporter | exists | `runtime/src/export/30-props.jsx:41` | none |
| `isolate: 'auto'` | partial: promotes correctly, but places the precomp wrongly when members are interleaved | `src/plan/planner.ts:737`, `src/plan/apply.ts:1093`, P2-16 | plan-isolate |
| `isolate: 'stroke'` | missing | P2-27 | motion-api |
| Skottie-native promotion | **missing**: the backend exists, `auto` can only return canvaskit or browser | `src/render/backend.ts:64-115` | lottie-render |
| Browser backend | partial: box text partial, line breaks not fitted | spec section 8 | lottie-render |
| Auto selection | partial: as above | `src/render/backend.ts:78-110` | lottie-render |
| Two-backend preview contract, `test/backends/group-opacity/` | missing | `test/backends/` holds `missing-font.test.ts` only | lottie-render |
| `docs/fidelity.json` skottie-native and browser columns measured | missing | R1 remainder, spec section 16 | lottie-render |
| `verify --against ae` | partial: exists for the frames present; a motion build saves only two | `src/cli/render.ts:767`; `BuildOptions.frames` at `src/build/build.ts:72` has no CLI flag | wire |
| `aeb ls` selector column, `--keys` | partial | `src/cli/ls.ts` | motion-api |
| Exporter | exists, **never run on live AE** | no `export-*.aep` in any `handoff/*/EVIDENCE/`; delta falls back to full, `10-config.jsx:8` | export-fake (live stage) |
| Number channel | **partial: 15 significant digits on live AE, invisible to the fake** | `runtime/lib/aeb-stringify.jsx:92` `String(v)`, P2-3 | export-fake |
| Exit: ease round trip | missing | `src/motion/check.ts` | export-fake |
| Spring marker (5.2 step 5) | missing | nothing in `src/build` | build-motion |

## 2. Spec conflicts and rulings

**P2-1. The example's fixture.** 7.1 step 5 runs the example against the Phase 0 fixture, which has three layers and none of its selectors. Ruling: it runs against `test/fixtures/ir/motion-example.aeir.json` (section 5). Reason: a fixture that cannot resolve `sel('Card/List/Item *')` proves nothing.

**P2-2. What "exports back" means.** `readExport` and the merge are Phase 3 (`src/roundtrip` does not exist) and the write preference is OFF. Ruling: in Phase 2 it means the `ExportDoc` from the real exporter reaches Node through the folder channel, and `checkEases` compares it with the build snapshot. Nothing is typed back into an IR. Reason: the exit is about eases, and the snapshot holds everything needed to judge them. `aeb ae ingest` keeps saying `readExport` is Phase 3.

**P2-3. "Bit-exact".** ExtendScript's `String(number)` carries 15 significant digits (`comp.frameRate` reads `29.9700012207031`, REPORT.md section 4), the exporter uses it (`aeb-stringify.jsx:92`), the fake runs Node's `String` and hides this, and p04 rounded every ease to 3 decimals (`r3`, `p04_ease.jsx:5`), so AE's stored precision was never measured. Ruling: tier `bit` is equality after `toPrecision(15)` (`eq15`). A number with at most 15 significant digits, such as `ease.ae(0, 33.33, 0, 75)`, is therefore compared exactly, and a compiled 16-digit speed is equal at the precision the channel carries. CI passes the fake's export through `channelPrecision` so it sees what live sees. Unverified: p16 a and b. If AE stores float32 the tier fails live and the tolerance changes by a recorded decision, not silently.

**P2-4. What `motion(name, fn)` binds.** Types and 7.1 never say. Ruling: `name` is the comp's name, first match in document order, else `MOTION_COMP_NOT_FOUND` listing the names. Reason: the example passes `'Home'` and comp names come from Figma.

**P2-5. `keys`, `from`, `to`, `relative`, `hold`.** Undefined in the spec, and the example uses a form the types lacked.

- `rest` is `valueAt(track, at)`: the static value, else the value of the track at that frame.
- `.keys(ks)` replaces the whole track. Frames must be ascending (`IR_KEY_ORDER`, never sorted silently) and integers after time-string conversion (`MOTION_FRAME_NOT_INTEGER`).
- `.from(v)`: start value is `v`. `.from(v, { relative: true })`: start value is `rest + v` per component, on numbers and vectors only (`MOTION_RELATIVE_UNSUPPORTED` on colors, paths and documents).
- `.to(target, { at, dur, ease })`: keys at `at` and `at + dur`. Without `.from` the start value is `rest`. `.to({ at, dur, ease })` after `.from`: the target is `rest`, which is why the example's card ends where it rests. On a track that moves across the segment, L-41 reads that `rest` at the segment's end.
- No `dur`: with a spring ease the settle frame ends it (P2-23). After `.from`, any other ease is `MOTION_DUR_REQUIRED`. On a plain `.to(v, { at })` it writes one key at `at` and `ease` shapes the segment arriving at it. If the track was static and `at > 0`, a key at frame 0 with the static value goes in first, so there is a segment to shape.
- `.to` and `.from` merge into an existing track: keys inside `[at, at + dur]` are removed, the rest stay, and a neighbour whose segment changed loses its `ae` block (3.2).
- `.hold(f, v)`: on a keyed track, a key at `f` with `hold: true`, the previous segment untouched. On a static track: hold keys at 0 (the static value) and `f` (`v`), or one hold key when `f` is 0 or `v` equals the static value. Reason: one key in AE is that value everywhere, so `width.hold(10, 4)` would mean nothing at frame 10.

**P2-6. Helper semantics.** `t`, `color` and `path` appear in the import surface with no definition, and hex strings are used where the types said `RGB`. Ruling: `src/motion/helpers.ts`. Colors accept `'#rgb'`, `'#rrggbb'` or a float triple, anything else is `MOTION_COLOR_INVALID`. `stagger(i, step, { start })` is `start + i * step` in frames, so `stagger(i, 3)` is `3 * i`. `t(x)` throws before the comp is bound. Values from the vm realm are normalized to plain host objects before they enter the IR (`structuredClone`).

**P2-7. Which Penner eases are one cubic.** 7.2 says anything not a single cubic bakes, and the InOut rows are piecewise polynomials. Ruling: the easings.net table is the authority, as 7.2 names it: 24 rows are one cubic (`PENNER_CUBIC`, verified in `docs/research/research-digest.md:375`) and stay keyframes; Elastic and Bounce (6 rows, `css: 'no'`) bake with `BakeInfo.kind` `elastic` or `bounce`. Reason: keeping the table is what lets an animator edit the result, and it is what the round-trip test can hold to.

**P2-8. Overshoot, which 7.2 only solves for layer Position.** Measured here: of 144 checks, the 5 failures are Back on spatial (3) and on SHAPE (2). `aeToHandles` pre-clamps so y cannot pass 1 (`ease.ts:161-168`), and a negative spatial speed is clamped by AE (p04). Ruling, for y outside [0, 1]:

| Property | Route |
|---|---|
| Layer Position, joint | separate (exists), or `--no-separate`: bake `overshoot` |
| Any other spatial: Anchor, shape group Position and Anchor, gradient start and end, text animator Position, `tileCenter` | bake `overshoot` |
| SHAPE | bake `overshoot` |
| OneD, TwoD, ThreeD, COLOR | stay BEZIER; negative COLOR speed unverified, p16 d |

`bakeOvershoot` runs before `compileKeys`. Reason: this is why `BakeInfo.kind` has `overshoot`; compiling these would lose the overshoot silently.

**P2-9. Guide handles.** The example treats `card` as a paint holder, but a non-clipping FRAME imports as a `▽ Card` guide whose own contents are an invisible `Guide` group, with the paint on `» Card bg` and `» Card stroke`. Ruling: on a guide, `fill(n)` and `path(n)` and `rect(n)` address the `bg` helper, and `stroke(n)` the `framestroke` helper, never the guide's own group. No such helper: `PROPERTY_NOT_ANIMATABLE` naming what is missing. Transform handles stay on the guide, opacity sets `isolate: 'auto'`. Stroke values are IR values: an INSIDE stroke holds twice the Figma weight (`aeb ls` shows it), so no conversion. Reason: the real import is what Claude will meet.

**P2-10. Which key an ease belongs to.** 7.2 does not say, and Figma's importer uses the opposite side. Ruling: the third tuple element and `KeyOpts.ease` shape the segment **leaving** the key (Lottie `o`), so `[frame, value, ease]` on the last key is ignored with `MOTION_EASE_IGNORED`. No ease anywhere is LINEAR. `ease.ae(speedIn, influenceIn, speedOut, influenceOut)` on segment k: `Out` goes on key k, `In` on key k+1, repeated to the track's arity (L-13 says where it is not), the literal numbers in the `ae` block with no handles, in AE units for that track (P2-30). A key whose other side is not an `ae` ease gets that side from `handlesToAe`, so the block is whole. `Authored { kind: 'ae' }` is set only when one `ae` ease covers the track.

**P2-11. Morph on one contour.** 7.4 step 2 matches subpaths and raises on a count mismatch, and its fixture is "12-vertex hamburger to 8-vertex X". Three 4-vertex bars and two 4-vertex bars would raise on the spec's own fixture, and `PathItem.path` is one `BezierPath`, one contour. Ruling: a morph is one contour to one contour. The fixture is one contour each: the hamburger as a 12-vertex comb whose spine edges are zero-width, and the X as an 8-vertex polygon of four tips and four notches. `MORPH_SUBPATH_MISMATCH` stays for `path(d)` given a second contour and for closed against open. A multi-contour icon is one `morphTo` per PathItem. Step 3 "until counts match": take the other path's vertex arc-length fraction farthest from any vertex already on the shorter path (circular when closed, ties to the lowest index), insert, repeat `n - m` times, so the count lands exactly. `Authored.to` is the layer id, or `'path'` for a raw `BezierPath`.

**P2-12. `style('dropShadow').opacity`.** `LayerStyle` fields are plain numbers (`src/ir/types.ts:512-514`), so no keys can be stored, and a style is only reachable by `executeCommand`. Ruling: every key verb on a style handle throws `STYLE_ANIM_REJECTED` naming `effect('Drop Shadow')`. The handle type stays. Reason: 7.2's guard clause sanctions exactly this, and widening those fields would break importers, the projection and the runtime for a feature the exit does not use.

**P2-13. Index base.** `aeb ls --contents` prints `fill(1)`, the example says `fill(0)`. Ruling: 0-based, because the example is verbatim. motion-api changes `src/cli/ls.ts:145` and `src/cli/ls.test.ts:55-56` in the same change.

**P2-14. Selector grammar.** Ruling:

```
query := '#' id | path [':' role] | ':' role
path  := seg ('/' seg)*      seg: literal text, '*' any run within one name, '**' zero or more whole segments
role  := text | image | group | shape | precomp
```

- The name of a layer is `figmaName ?? name`, so `Card` matches `▽ Card`. Helpers (`helperOf` set) never match, except by their literal name.
- `#12:50` matches `fig:12:50` or `origin.figma.nodeId`; `#fig:12:50` and `#cl:...` match the id.
- A query with no `/` searches the bound comp. With `/` it matches a suffix of the full path, which follows parent links and continues through a precomp layer into its comp.
- `:text` is `kind text`; `:image` `kind footage`; `:group` `isContainer`; `:shape` `kind shape` with role content; `:precomp` `kind precomp`.
- `within` restricts to descendants through parent links, and through the nested comp of a precomp handle.
- `sel` wants exactly one match: `SELECTOR_NO_MATCH` or `SELECTOR_AMBIGUOUS` with the candidates' paths. Results are in Figma child order.

**P2-15. When isolation happens.** The example's comment says "at build time"; 5.2 step 2 says during `motion run`; `STAGE_KINDS` allows `precomp` at stage `motion` and only `ctOff` at build (`planner.ts:92`). Ruling: at `motion run`, stage `motion`. Run on the fixture: Card and Header promote once, and a second pass is empty.

**P2-16. Interleaved members.** `precompose` puts the precomp at the top member's index (`apply.ts:1093`). In the example the items leave Card for `List ctrl` but keep their stack place, so the promoted Card lands above them and its opaque bg hides them: seen in the seam run. Ruling: for reason `ISOLATE_AUTO`, the precomp goes at the **bottom** member's index, plus `ISOLATE_INTERLEAVED` (warn) naming the non-members. Reason: the interleaved layers were painted above the frame's bg, which is always the bottom member. Other reasons keep the current index, so import goldens do not move.

**P2-17. `parentTo` through an animated chain.** 7.5 says the layer does not move; `toComp` refuses an animated ancestor in `space: 'comp'`; the example animates Card and then reparents its items. Ruling: rebase at frame 0, sampling the chains. Old-to-new translation: add it to the static position or every position key. Anything else on a static transform: recompose through `decompose`. Anything else on keyed position, rotation or scale: `PARENT_REBASE_KEYED`. An animated ancestor in either chain: `PARENT_REBASE_ANIMATED` (warn). In the example the items then stop following Card, which is what the script asked for and the warning says. The frame is replaced by L-10.

**P2-18. New layer ids.** 7.5 says `cl:<ulid>`; `newId` is random, so re-running a script would mint new identities and Phase 3 would read every rerun as delete plus add. Ruling: `derivedId('motion', <script base name>, <comp id>, <layer name>, <occurrence>)` from `src/plan/util.ts:42`, the same 26-character grammar. Reason: same script, same scene, same ids.

**P2-19. The loader.** Three problems with 7.1 as written:

1. `vm.runInContext`'s timeout ends when the wrapper returns a function, so the script body and callback ran unbounded. Ruling: run them through `LoadedScript.runInContext`, a second `runInContext` of a host function under the same 30 s.
2. `import { stripTypeScriptTypes } from 'node:module'` is a load-time SyntaxError on 22.12, which CI runs. Ruling: default-import `node:module` and test the member at call time.
3. A top-level `await` parses as a module and fails in the wrapper. Ruling: `MOTION_SCRIPT_INVALID`, along with `import.meta`.

`node:vm` is not a security boundary, and section 15 says so: a script is code run with the user's rights, Claude's or the user's own. `handles/boundary.ts` has since closed the obvious chains, `ease.constructor.constructor` and a thenable's reject handler among them, which stops accidents and nothing deliberate. The identifier check catches mistakes.

**P2-20. Type-checking the example.** `tsconfig.json` includes `test/**/*.ts`, cannot be edited, and has no path for `aeb/motion`. Ruling: `test/motion/aeb-motion.d.ts` declares the module through `typeof import(...)`. It must stay a non-module file, and its basename must differ from any `.ts`.

**P2-21. A key at the comp's end.** The example keys frame 60 of a 60-frame comp, which is `t = 2 s`, past the last frame. Ruling: allowed; a key after `durationFrames` is `MOTION_KEY_PAST_END` (warn). The fake passes it with 0 diffs. Measured since: a key at the end lands (p16 e).

**P2-22. `meta.source`.** 3.2 gives `{ kind: 'motion', script, base }`, but `build-doc.ts:247` reads the file key and version only from a `figma` source and `src/cli/render.ts:172` reads `renderBounds` from it, so a motion pass would blank the comp marker. Ruling: additive `from?: SourceInfo`, `base` is the scene's `doc.id`; build-motion reads through `from`.

**P2-23. Springs.** Ruling, filling 7.3:

- A spring ease on a `.keys` segment springs between the two keys and clips at the second (`SPRING_CLIPPED` when unsettled).
- `.to(v, { ease: spring })` with no `dur` runs to settle. With `dur` it clips. `handle.spring({ dur })` without `clip: true` is `MOTION_SPRING_DUR`.
- `handle.spring` returns the absolute frame, `at + s`. The example's next line relies on it.
- `maxFrames` is `durationFrames - at` (`settled: 'compEnd'`). `velocity` is value units per second.
- `SPRING_*` codes gain stage `motion`.
- Marker (5.2 step 5): the emitter, not the API, adds a layer marker at `baked.from` with comment `spring k=<stiffness> c=<damping> m=<mass> v=<velocity> settle=<frame>`, derived from `authored`, moved like any marker (`MARKER_MOVED`). Phase 3's `readExport` must drop it.

**P2-24. Bake and unbake.** 5.2 says unbake restores authored keys, but `Authored` holds no key list and an IR key cannot hold a spring. Ruling: `unbake` replaces the baked range with its two end keys (`baked.from` with `authored.from` or the first value, `baked.to` with `authored.to` or the last), removes `baked`, keeps `authored`. `bake` re-bakes tracks with `authored` and no `baked`. `foreign-dense` has no provenance: `UNBAKE_NO_PROVENANCE`. `every: 2, smooth: true`: BEZIER keys with `temporalAutoBezier: true`, speed the Catmull-Rom slope, influence 16.667, the numbers p04 measured (`flags_set_true`).

**P2-25. Text animators.** Ruling:

- One animator per text layer, named `aeb`, created at the first `text.*` key, shared by every `text.*` property.
- One selector: start 0, end 100, offset 0, units 1, basedOn 1, shape 1, mode 1. A script moves it through `text.range`, and only by asking (L-22).
- Values are AE's: `tracking` px added, `opacity` the target at full selection, `position` an offset.
- The runtime writes animators after the `text placement` step (`45-layer.jsx:217`), so keyed tracking cannot disturb the baseline readback.
- It writes Units before Start and End, and only the triple `units` names.

Keys on animator properties: p06 proved they can be added, and p16 f and p17 keyed them. Measured.

**P2-26. A large key payload.** Measured on the seam run: 114,667 chars, 574 folders at 200 chars each, for 159 keys; the keyed leaves alone are 65,680 chars, about 410 per key. Ruling: the exit uses the existing full export, split at 512 KB by the existing part files, with no keys-only filter. A filter would save only 43 percent and would be a second code path. Unverified: the live channel has only carried 36 KB in 182 folders. p16 i.

**P2-27. `isolate: 'stroke'`.** The decisions row offers it, nothing implements it, and no verb sets it. Ruling: `LayerHandle.isolate('auto' | 'precomp' | false)` is added; `'stroke'` is `ISOLATE_STROKE_DEFERRED` and stays in the type for later. Reason: precomposing one coverInner shape does not fix a fill fade.

**P2-28. Opacity on a shape layer.** 10.9 says it writes group opacity; 7.2 says `opacity` is a layer handle. Ruling: the handle writes `/opacity`, and the motion-stage `planGroupOpacityLeaves` moves it to the root group, keys included (`planner.ts:762`, `apply.ts:903`, seen working on Fab). Reason: the rule lives in one place. The exit check reads the document after the plan, so it sees the final pointer.

**P2-29. What the handle compare can and cannot see.** Ruling, in section 4: the reference is `clampHandle`, since `inCirc` and `outCirc` have x of 1 and 0 and compile clamps them. A diagonal handle compiles to LINEAR and is compared as LINEAR. A zero-delta dimension is skipped, since its y is unrecoverable (11.1) and the `ae` tier covers it.

**P2-30. Scaled tracks.** Ruling: `ease.ae` speeds and every compiled speed are in IR units per second (time remap frames per second, effect opacity 0..1 per second). The emitter multiplies values and speeds together (`leaves.ts:279`, `80-keys.jsx:217`). The check reads `expected.export.json`, which is already scaled.

**P2-31. Comp timing.** Ruling: `comp.fps(n)` with the same rate is a no-op. Otherwise every comp's keys, in and out points and markers rescale. Before an `ae` block is dropped (3.2), its handles are derived with `aeToHandles`, or the key would be `KEY_NO_EASE`. `--no-rescale` is `MOTION_RESCALE_REFUSED`. `comp.duration(x)` touches the bound comp only (when it lengthens, L-15 replaces this), and reports `COMP_CUT` with the layers it cut.

**P2-32. One code, two meanings.** `MOTION_IMPORT_REJECTED` is Figma Motion at stage `import`, and 7.1 reuses it for scripts. Ruling: keep the spec's code, add stage `motion` to its row, and say both meanings.

**P2-33. Roving.** The motion API has no verb for it (`KeyOpts` has none), and 3.2 keeps it as AE's. Ruling: no verb. The matrix reaches it with a hand-written `ae` block, so the path stays tested for Phase 3.

**P2-34. Trim.** Ruling: the first `trim.*` key adds one `TrimItem` in the root group, after the last path and before the first paint. Signed-area normalization (decisions row Shape direction) is not done: whether AE honours Direction is P13, which is open. Direction stays 1, with `TRIM_DIRECTION_UNNORMALIZED` (info).

**P2-35. Squircle regeneration.** Ruling: `rect(n).size`, `.radii` and `.smoothing` keys on a squircle PathItem go to the path track. Frames are the union of the three parameters' frames, each path is `squirclePath(..., { keepDegenerate: true })` at that frame's values, and the ease of the parameter that keyed the frame shapes the segment. `SQUIRCLE_REGEN` (info). The path stays centred on where it rests (L-42).

**P2-36. `space: 'comp'`.** Ruling: `fromComp` at frame 0; any animated ancestor is `MOTION_ANIMATED_ANCESTOR`. Unlike `parentTo` this is the spec's hard error, since the target would mean a different place at every frame.

**Rulings of the live stage (2026-10-31).** L-1 to L-9 measured on AE 26.5 by p16 to p25; L-10 and L-11 are decisions the live frames forced, `probes/ae-26.5-macos/REPORT.md` sections 15 and 16. These win over the P2 rulings they name.

**L-1. The bit tier on a speed or an influence is equality of doubles, and the channel carries them whole.** P2-3 and `eq15` are replaced for these two fields. Measured: AE stores doubles (120 values on 6 properties at 3 rates), the exporter's `String(number)` stops at 15 digits and so does every native formatter (`toPrecision(17)` prints `0.33333333333333000`), so nothing short of arithmetic prints them. `AEB.exact` marks them, `AEB.exactText` writes 17 significant digits from the bits (64 of 64 against Node on 26.5). No tolerance: `eqAeNumber` is `a === b || a === b * 0.01 * 100`, the second term being the one thing AE does to them, keeping an influence or a percent property's speed as a fraction, which moves 19 of 120 influences and 20 of 120 Scale speeds by one ulp and is reproduced count for count by that expression. A mutation of one ulp the trip does not explain fails (`test/motion/check.test.ts`). The handle tier 1e-3 is untouched.

**L-2. The bit tier on a spatial tangent compares float32.** Measured: tangents are float32 (1/3 reads 0.3333333432674408, 178,956,971 double ulps away, 8.333333333333334 reads 8.3333330154418945), so `eq15` could not hold on any tangent float32 cannot represent. `eqTangent` is `eq15(fround(a), fround(b))`: what AE can hold, and one float32 step still fails. The 15-digit channel carries a float32 whole, so tangents stay plain numbers.

**L-3. COLOR overshoot bakes, the P2-8 row moves.** Measured: a negative COLOR speed reads 0 (-120 on Fill and Stroke, -30 on Text Fill Color), so a Back ease on a color would lose its overshoot silently. Back on COLOR and on text animator `fillColor` routes to `overshoot`, so the matrix cells COLOR Fill and Animator Fill go from H to B. P2-8's last row is now: OneD, TwoD, ThreeD stay BEZIER (Scale -30 and Rect Size -30 are stored, Tracking -100 and Text Scale -50 too).

**L-4. A speed AE derives gets one float32 ulp over the segment on top of the 11.3 tolerance.** Applies to LINEAR sides and auto-Bezier keys, never to a speed the bridge wrote. Measured: AE keeps values as float32 and derives these from them. At 300 px one ulp is 3.1e-5, over one frame at 30 fps 9.2e-4 px/s, and the tolerance on a slow segment is 1e-3: with float32 values in the fake, 7 segments of the 1,200-key stress track came out up to 1.11e-3 off (`src/build/motion.test.ts`). That number is the fake's, from AE's measured float32, not a live reading; the old double-valued fake could not show it at all, and live AE should. `derivedNoise` is that bound: one ulp of the larger end, over the shortest segment beside the key, in the track's speed units. It is 0 on SHAPE and under 2e-6 on a plain segment.

**L-5. The side past an end key is compared with speed 0.** Measured: AE reads 0 there on every family whatever was written, and keeps the influence (p19, p16 j). Compile already writes 0. A hand-written block that asks otherwise gets `EASE_SPEED_READBACK` and no gate failure.

**L-6. The sides facing a roving key are compared.** P2-33's reason is gone: roving on leaves a neighbour's eases alone, and the rewrite p04 saw comes from turning it off again, which the bridge never does (p16 h). `checkEases` and the runtime's readback now compare a BEZIER side beside a roving key at its usual tier; a LINEAR side there still reads a re-timed segment and stays skipped. Eases of the roving key itself stay skipped.

**L-7. Time remap keys are replaced through a parked key.** Measured: removing the last key switches remapping off and every write then throws, so "clear then write" (6.5 step 1) could not work; default keys sit at the layer's start and start plus source duration, not its in and out points. `AEB.parkKey` leaves one key past the new ones, so nothing can collide and an update carries no old ease; `writeKeys` removes it after `setValuesAtTimes`. A static remap is one key, through `setValueAtKey`. Run on 26.5 by p20.

**L-8. A smooth bake writes the speeds AE will read.** P2-24's "Catmull-Rom slope" holds on plain values. Measured: on spatial and COLOR the two segments' lengths add (66.667 px/s against a chord's 47.1), and an end key reads 0 on its outer side. `slope` in `keys.ts` is the two segments' average speeds weighted by duration, 0 past either end. Those keys compare at the readback tier, so a wrong number would have failed live.

**L-9. A speed or an influence reaches AE as the double the build wrote, or the bit tier means nothing.** No tolerance moved; this is what makes L-1's equal doubles reachable. Found by the first live export of the section 7 example: one row of 2,922 failed, an influence of 31.999999999999996 reading 32. L-1 assumed ExtendScript carries a number unchanged from the data chunk to `KeyframeEase`, and it does not, for two unrelated reasons (`REPORT.md` section 16):

- `Number(x)` and `parseFloat(x)` on a number snap it to a whole number when it rounds to one at 15 significant digits (p25, 396 of 396 rows), so `AEB.clampInfluence` and `AEB.easeList` moved it. The key itself is innocent: 133 of 133 values on both sides of a first, middle and last key follow the trip (p22). Ruling: nothing on the path of a speed or an influence calls either one on a number. `AEB.dataNumber` is the guard.
- The source-literal parser is not correctly rounded: 251 of 2,277 real speeds and influences arrived another double, up to 43 ulps off, all of them over 15 significant digits (p21; in a real chunk 50 of 826 speeds, p24). Ruling: an ease's `speed` and `influence` stay a literal only where the parser is safe by construction, 15 significant digits or fewer, 17 fraction digits or fewer, no exponent. Anything else goes out as the pair `[m, k]`, an integer under 2^53 and a count of halvings, and `AEB.dataNumber` turns it back: each halving is exact, whatever the parser does to a long literal. This does not rely on the fitted model of the parser (`test/fake-ae/es-number.ts`), which exists so the fake can fail. A pair keeps a chunk pure data, so section 15's rule stands and both gates are unchanged: a first version wrote `m/2^k` as an expression, which ran on 26.5 and which `scripts/es3-gate.mjs` rightly refused. Only those two fields change shape, and only inside `easeIn` and `easeOut`; every other number is float32 in AE and stays a literal.

The fake models both, measured row for row (`test/fake-ae/es-number.test.ts`). Neither failure could reach the fake before, because V8 is correctly rounded and its `Number` is the identity.

**L-10. `parentTo` rebases at the frame the chains land on, replacing P2-17's frame 0.** An entrance is judged by where it lands. Rebased at frame 0, the section 7 example's items took Card's 40 px offset for the whole comp: `aeb ls` put Item 1 at comp 200,424 against the design's 200,384, and from frame 20 Item 4 hung 20 px under the card (548..588 against a card ending at 568), though every number was as P2-17 said. Ruling: `parentTo(h, { at? })`. The default is the last key frame of any animated transform in the old or the new parent chain, read as the chains stand at that line of the script, clamped to `[0, durationFrames]`; an explicit `at` takes a frame or a time string and is clamped the same way. `{ at: 0 }` is the old rule, for an exit, whose judge is where it starts. The rest of P2-17 stands: a translation goes on the static position or every position key, a static transform recomposes through `decompose`, keyed position, rotation or scale under a turn or a scale is `PARENT_REBASE_KEYED`. `PARENT_REBASE_ANIMATED` stays a warn and states the frame and how far in px the layer sits at frame 0 from where the old chain held it, and, when `at` is not the landing frame, how far it sits from the old chain there. The chain moved 40 px, so the example's rows read 40 px. This is a decision, not a measurement: AE has no part in it, and the items keep following only their new parent.

**L-11. When only a plate's centroid fails, the plate is read again without what is drawn above it.** No gate number moved: `GEOMETRY_GATES` stands at centroid 0.5 and edge 1 comp px, and the pixel scores, the edge gate and the span gate read as they did. What changed is what the centroid gate means: it stops holding a shape leaf to ink that belongs to the layers on top of it. Measured on the real AE frames of `handoff/motion-example-03` against the preview: `Header bar` (`fig:12:11`, 400 x 64) failed `ink centroid moved` on 8 of 14 frames, 0.609 to 2.796 px, with its edges at 0 (one edge at 1 on frame 24) and its picture right. On frame 12 it read 2.796, 0.524 px with the glyphs masked, which `shapeIgnore` already did, 2.796, 0.524 with the text's rect masked, -3.159, -0.947 with Menu's rect masked, and 0, 0 with the glyphs and Menu's rect masked together; frames 0 and 20 read the same way. The cause is the plate's shape: the bar is cut by the frame on three sides, so `ringColor` reads the bar's own colour as the colour around it, the plate has no ink of its own, and the centroid weighs Menu, the text and the two rows of backdrop under the bar. AE's and the preview's anti-aliasing on those layers is all it measures. Ruling: `leafGeometry` takes `above`, and when the edges and the span pass and only the centroid fails, it reads the leaf again with `above` masked: `ignore`, the text leaves' glyph pixels, all the ink the text leaves own in either image (coverage over `TEXT_FLOOR`, since a fading text stays under `TEXT_CORE` and frame 24 failed on the core mask, where Home is at about 20 percent), and the rects of the shape leaves above it that have a verdict. It passes only if that reading passes with all four edges at exactly 0. The first reading stays in the row and the note gives both. A leaf with no verdict, ungated or unmeasured, masks nothing, because only a leaf that was judged can answer for its rect. So `opts.leaves` running top of the stack first is now load-bearing; `compareRects` has always built it that way.

This masks shape leaves' rects, which goes further than "the text's own pixels": the mask applies to this second reading only, never to a pixel score, and what sits under an icon is the icon's own gate (a defect there fails the icon and the compare, `src/render/compare-gates.test.ts`). The hole check, on real frames: `fig:12:11` moved in the IR by y+1, y+3, x+1, x+3 and x-3 still exits 1 on all five, the bar failing on each of frames 0, 12 and 20 (`work/parity/notes.md`, `mut.mjs`). A moved plate does not always show in its edges: on frame 20 the bar has nearly faded and they read 0 anyway, and the second reading's centroid is what holds it (x+1 reads -1.072 px). Six tests in `src/render/compare-gates.test.ts` hold the passing case, a moved plate, a defect outside the icon, a defect under it, a leaf out of order or ungated, and a fading text. With this and the kerning of section 21 item 49, `aeb verify --against ae` on that bundle exits 0 on 14 of 14 frames on the default backend. `ringColor` is unchanged: reading the ring only outside the leaf's rect would make such a plate measurable at all, and it would move other verdicts, so it wants its own look.

The exporter writes only added animator properties: `ADBE Text Animator Properties` lists all 103 from the start and `canSetExpression` is the one attribute that tells (p17). Tracking Amount is px added between characters at any size, as P2-25 says (p17: 100 px a gap at sizes 100 and 50), so `animatorReach` stands. Keys on a shifted or stretched layer read composition time (p17), so the open P12 item of `45-layer` is closed and the runtime's order stands.

**Rulings of the review of the combined tree (2026-10-31).** Five reviews of the working tree, none of which launched After Effects, so L-12 to L-19 and L-21 are decisions on what the scripts and the IR do. L-20 rests on the live exports already on disk. These win over the P2 rulings they name.

**L-12. A morph is judged by where it lands, so `pathSpace` reads the two layers' own transforms at `at + dur`.** 7.4 step 1 says a morph ends where the target sits, and `MOTION_ANIMATED_ANCESTOR` covers the ancestors only, so the layer's own keys were sampled at frame 0: Menu with position and scale keys landing on its design values at frame 10 ended 144, 338 px from where the same morph lands on a static Menu, ok with no code. An entrance plus a morph on one icon is the ordinary case, so refusing it was the wrong way out. Both layers are read as they stand at that line of the script, as L-10 reads a chain. One keyed further down warns `MORPH_LANDING_MOVED` with the distance; `{ inPlace: true }` asked to stay where it stands, so it says nothing. An animated ancestor stays the spec's error.

**L-13. `ease.ae` repeats to every dimension that moves.** P2-10's "repeated to the track's arity" stands, with three exceptions, all of which keep the block and the preview telling the same story. A dimension that does not move takes speed 0 and `EASE_AE_FLAT_DIMENSION` (warn): Scale `[100, 100]` to `[100, 150]` with `ease.ae(0, 33, 300, 50)` wrote 300 on x, which asks AE to leave 100 and come back, while `commonHandles` holds x, and the gate compared the block with itself. The zero speed is measured (the matrix's Zero-delta dimension row); what AE does with a typed speed on a flat dimension never was, and now nothing asks. No warn on Scale's third element, which the IR does not hold. A flipped axis of a scale handle multiplies the speed by its sign, since 7.2 makes those values magnitudes: at scale -100, `[50, 50]` to `[100, 100]` ran x backwards through -16.32 before -100. A negative speed is 0 on COLOR and SHAPE with `EASE_HANDLE_CLAMPED`, as on spatial, because L-3 measured it and the literal path skipped the bake that protected them: the block held -120, and the gate failed at the AE run.

**L-14. A fade reaches the background-blur plate, and `duplicate` carries it.** 7.2's fan-out was narrowed in `opacityTarget` and `duplicateLayer` with no ruling, and a container fanned out to nothing. The plate stays outside an isolation precomp (`src/plan/apply.ts`), so on the committed UI Card script Glass Chip faded in while its plate stayed at 100, blurring a chip-shaped patch of the banner before the chip existed. Opacity keys now go to the plate on a primary and on a container. Unmeasured: the plate's keys are plain layer opacity and pass the gate like any other, and that AE fades an adjustment layer's result by it is how AE documents it, not a reading of 26.5. No preview shows it (`adjustment-layer` row).

**L-15. A longer comp takes what it nests along, replacing "the bound comp only" of P2-31.** Both fixtures import at 60 frames, so `comp.duration('3s')` left every nested comp ending at 60 and everything inside a precomp blank from frame 60 to 89, with every command reporting ok: Feature Grid lost all four tiles. The way out was one more script per nested comp, 12 for Feature Grid and 13 for UI Card. Ruling: a precomp layer with no time remap and no stretch that ran to the old end, over a comp that ended there too, takes that comp along with its layers and work area, all the way down (`COMP_NESTED_LENGTHENED`, info). A time remap chooses its own frames, and a comp that ended elsewhere was cut that way on purpose; `PRECOMP_RUNS_OUT` (warn, lint) names a layer that outruns its comp. A shorter comp still touches the bound comp alone, because nothing shows past its end.

**L-16. An option object is as strict as an API object.** 7.2's reason, that a misspelt name must not pass in silence, did not reach them: `keys(..., { easing: ... })` wrote a straight line and `spring({ frmo: ... })` sprang from the wrong value, exit 0. Every verb checks its options against what it reads, with the closest name. `from().to()` refuses `space`, which it silently ignored: Item 1 landed 40,364 away from the comp point asked for, and converting only the target would leave the start in the other space. `every` and `smooth` work on `keys`, `to`, `from().to` and `spring`, as 7.2 and 7.3 say, and reach what that verb baked, nothing else; on a verb that baked nothing they warn `MOTION_EASE_IGNORED`. `.spring()` then `.bake()` gives the same keys, though `.bake()` also bakes the track's other segments.

**L-17. `spring`'s `from` defaults to the value at `at`, sampled through the keys.** 7.3 said the last key at or before `at`, and P2-5's `rest` already meant this: on a track keyed 0 to 100 over frames 0 to 20, a spring at frame 10 starts at 50, where the layer is, and 7.3's reading would jump it to 0.

**L-18. A rebase and a rescale are not key writes.** 7.2's `HUMAN_TRACK` guards a verb that replaces what an animator made. `parentTo` moves every key by one offset and `comp.fps` retimes them, and the picture and the ease stay, so neither takes `force` and `owner` stays. Only a document with human owners reaches this, which is Phase 3.

**L-19. What the gate never looked at fails it.** A gate that did not run never reads as passed, and four holes let it: (1) `interpIn`, `interpOut` and every speed are judged against `expected.export.json`, which the same compile wrote, so a compile that lost an ease agreed with itself: with `segment()` losing its handles the matrix cells passed, handle tier 0. A segment whose IR handles are not diagonal and whose build is not BEZIER on both sides fails, unless the key asks to hold (`a.hold`, or a literal HOLD on a key with no handles; `expected` and the snapshot's `ae` come from the same compile, so neither may say so). (2) A keyed comp the export never reaches, and an `extra` tree, went to `skipped` and read 'every ease round-tripped': they are `uncompared` now, `EASE_TRACK_UNCOMPARED`, and fail. (3) A raw effect's param is compared by its own matchNames, which the API can key. (4) A leaf AE holds keys on and the build keyed nowhere fails, field `unbuilt keys`. And an export with no `buildId`, which an unmarked comp gives, is `BUILD_ID_MISMATCH`, because the check only ran when the id was there. On this tree `aeb motion verify` on `handoff/ease-matrix-04` and `handoff/motion-example-02` still reads 389 tracks, 3,500 keys, 47,358 comparisons, 0 failures, 83 skipped and 18, 169, 2,922, 0, 1: no tier moved, and nothing live was compared differently.

**L-20. The percent trip stays on every speed, which widens L-1.** L-1 limited the second term of `eqAeNumber` to an influence or a percent property's speed, and the code never did. Asked to narrow it, the live export said no: on `handoff/ease-matrix-04`, 2 of 22 BEZIER speeds on `ADBE Anchor Point` equal the IR only through `x * 0.01 * 100`, along with 2 of 54 on `ADBE Opacity` and 5 of 90 on `ADBE Scale`. Anchor Point is no percent property, so that term would fail a correct build. `ADBE Text Scale 3D`, a percent property, reads it 0 times in 84, so the unit is not what decides. 16 of the 19 properties with BEZIER speeds there read 0, and nothing here says which others could. The cost of keeping it is one value per number that a one-ulp error would have to land on.

**L-21. `aeb motion unbake` has a way back.** P2-24's `bake` had no caller, so a user who unbaked and built shipped a spring as its two end keys and a straight line, with nothing said. `aeb motion bake` is new, `aeb motion run` bakes what an unbake left on its way out and the script did not touch, and a track that reaches a build unbaked warns `TRACK_UNBAKED`.

**L-22. A script reaches the selector, and an animator value can be static.** P2-25 fixed one selector at 0, 100, 0 and no handle reached it, so a per-character reveal, the most common text animation there is, could not be written: the journey review was asked for one and stopped there, and section 13 plans text animators with range selectors for Phase 2. Nothing on the AE side stood in the way (p16 f and p17 key Percent Start, and the matrix's `Selector Percent Start` row passes on the live export of `handoff/ease-matrix-04`). Ruling, which amends P2-25 and leaves it true for a script that does not ask (one animator named `aeb`, one selector, the full range; `test/motion/text-range.test.ts`):

- `text.range.start`, `.end` and `.offset` are handles on the one selector of the `aeb` animator, in percent, with `keys`, `to`, `from`, `hold`, `spring`, `bake` and every ease, and they share that animator with every other `text.*` handle.
- `text.range.basedOn('characters' | 'charactersExcludingSpaces' | 'words' | 'lines')` is a call, as `isolate()` is, because a non-keyed choice in this API is a call: API objects are frozen, so `basedOn = 'words'` throws in a strict script.
- `.set(v)` on those three and on `text.opacity`, `.position`, `.scale`, `.rotation` and `.tracking` writes a static value, `{ k: v }`. Before this a script could only key one: `hold(0, 0)` and `keys([[0, 0]])` both leave a keyed track, where the classic reveal is an opacity of 0 with the stopwatch off and only Start moving, which is what an animator expects to find. `set` refuses a track with keys, since it would throw them away with no sign of it, and a value outside the matchnames range, since lint reads keys only and AE would refuse it at the run. It stays on text: the other handles have static values from the scene, and nothing has asked for one.
- A range over nothing is `TEXT_RANGE_INERT` (warn), read when the script ends so line order does not matter: `text.range.start.keys(...)` alone exits 0 and moves no glyph.
- `text.range` refuses a selector in Index units, which only a Lottie import can bring. Shape, Smoothness, Amount and Units have no verb: nothing asked for them, and Shape is where the engines disagree.
- The gate compares what an animator holds with no key, field `static`, tier readback, against `expected`, because a reveal's picture is an opacity of 0 and a Based On that no key carries: with neither arriving, every key is equal and the text is wrong (L-19's rule, a gate must not read as passed on what it never looked at). No tier moved. On the live exports on disk, `aeb motion verify` reads `handoff/motion-example-02` at 2,936 comparisons (2,922 and 14 of these) and `handoff/ease-matrix-04` at 47,928 (47,358 and 570), 0 failures on both, so AE already reads these leaves back as the build wrote them.

Measured on the preview engines (HIHIHIHI at 30 px, 38 cases at an opacity target of 0): canvaskit, skottie-native and the browser print the same strength per glyph on every case, Start, End, Offset, a moving window, Start past End, words, characters excluding spaces, lines: the glyph the edge is inside takes the fraction of it selected, and an Offset past 100 selects nothing and does not wrap. Position, scale and rotation under a partial range agree within 1 px. Tracking does not: on the last four of eight glyphs at 20 the first selected glyph moves +10 on Skottie and +20 on lottie-web, and a non-zero target does not either: 75 against 62 percent at 50 percent opacity. A line break takes no share of the range on any engine. `docs/fidelity.json` has `text-range-reveal`, `text-range-transform` and `text-range-lines`; `auto` stays on Skottie on all of them, since it is never the worse engine here (`src/render/render.test.ts`). None of this is compared with After Effects: `phase2-live-cases.md` says what a live run must read.

**Rulings of the fix stage after the first live canary (2026-10-31).** Three reviews and a canary on real AE 26.5, `docs/dev-notes/phase2-exit-evidence.md`. After Effects was not launched for any of this: L-23, L-24 and L-25 are decisions on what scripts and the IR do, and L-26 and L-27 are readings of frames already on disk. Nothing below moves a gate number: `GEOMETRY_GATES` stands at centroid 0.5 and edge 1, `TEXT_GATES` stands, and the line count stays `equal`.

**L-23. `parentTo` rebases where the chains come to rest, replacing L-10's "last key".** L-10's reason, that an entrance is judged by where it lands, holds only while the last key is the entrance. Adding one exit line to the verbatim section 7 example put the last key off the comp, so every item sat at comp 200,1160 from frame 0 in an 800 px comp, Card at 200,424, gate pass, and the only signal was the warn the example already prints; a parent scaling to 0 wrote `scale { k: [0, 0] }` on every static item, invisible for the whole comp, gate pass, warn reading 40 px. The ruling reads the keyed frames of the chains as stretches, the inside of a baked run left out, since a settling spring would read as a hold:

- The chains end at the design's place (the scene's own chain, or a layer as `comp.add` made it): that stop. This is every entrance, and the example, so the items land where they did: 200,384 at frame 18.
- They reach the design from somewhere else and leave again: that stop, an entrance with an exit after it, frame 18 in the case above.
- They start at the design and leave once: a move, so the last stop, as L-10 and its test have it, unless the layer would end outside the comp, or the rebase would carry a scale or a turn the chains do not hold at the design. Then it is an exit, and the frame is the design's. `{ at: 0 }` is no longer needed for that case and still works.
- They never hold the design: one stop is the landing; a chain that moved, held and moved again has no one landing and refuses with `MOTION_SCRIPT_INVALID` asking for `{ at }`. So does a landing that would leave the layer outside the comp on every frame when it is inside at frame 0.

An `{ at }` on a frame where the old chain has zero scale refuses too, since no rebase can be drawn. A rebase that keeps a scale or a turn the chains do not hold at frame 0 says so in `PARENT_REBASE_ANIMATED` with the numbers, because an offset in px does not describe it. `boxRebased` is set only away from the design: at the design the layer is in its Figma box, so `AABB_MISMATCH` stays armed, which is the check L-10 had switched off on the very case that needed it. This is a decision, not a measurement.

**L-24. What `aeb motion unbake` left stays until a write crosses it, replacing section 21 item 7's "any key write drops `unbaked`".** L-21 said the only way to ship a spring as a straight line is to build an unbaked document. It was false: `decode` ignored `unbaked` and `encode` wrote a new object without it, so one key after the settle, outside the spring's range, dropped both records, and the segment went LINEAR with `aeb motion run`, `bake` and `build ae` all ok and `TRACK_UNBAKED` at 0. The ordinary case is 5.2's own: two springs on Fab, re-tune the first, and the second became a line. Ruling: a track's Plan holds the runs an unbake left as `pending`, a write that crosses one takes it with `UNBAKE_NO_PROVENANCE` at warn, and the rest stay on `unbaked`, listed by run once one is gone or `authored` says something else. `rebakeUnbaked`, `aeb motion bake` and `TRACK_UNBAKED` read a track that holds both `baked` and `unbaked`. `.bake()` takes what is pending, and `keys()`, which replaces the whole track, warns. The test `a written key after unbake drops the recipe` pinned the old behaviour and is replaced by `test/motion/unbake-survives.test.ts`.

**L-25. A stretched precomp lengthens too, amending L-15.** L-15 excluded a stretch and `PRECOMP_RUNS_OUT` skipped one, so `aeb import lottie`'s `sr` left frames past the comp blank with no row, which is the failure L-15 opened with: Spinner at stretch 200, 45 frames, host 90 to 120, out point 120, comp ending at frame 90 of it. A stretch only needs a multiplication: a host frame plays `nested.fps / comp.fps / (stretch / 100)` nested frames, in `lengthenNested` and in lint. A negative stretch stays out, since it plays its comp from the end. `needs` rounds up, less 1e-9 of float noise: rounding to nearest ended a 12 fps comp under a 60 fps host two frames short, blank.

**L-26. A span that fails is read again without the cells the two images agree on within INK.** Measured on the canary's real frames, section 7 frames 12 and 48: `Spinner dot` turned 34 degrees reads span +1.025 on canvaskit and +2.2 on skottie-native against a gate of 1, with centroid and edges inside theirs, and the dot's pixels agree within 0.1 px of coverage. The grown rect reaches the ring's rim against the page, and the profile reads `.00 .02 .07 .15` in AE and `.03 .10 .16 .23` in the preview: largest gap 0.098, under INK, and the span jumps a whole cell or two on which of them crosses 0.1. UI Card reads the same way on `» Badge New Rotated 15 bg`, height -1.076 to -1.39 on 7 of 10 frames, row profile `.13` against `.07` at its top, the failure `phase1-closeout-ae.md` line 107 already recorded on the static scene as "AE and Skottie anti-alias the rotated corners differently", which settles the canary's question: it is not motion. Ruling: INK is what counts as ink against the colour around a leaf, so a gap under it is no ink one image has and the other lacks. When only the span fails, `leafGeometry` reads it again with every cell within INK of the reference taken as the reference's, and passes only if that reading is inside the same gate of 1. The first reading stays in the note. It runs only with the centroid and the edges passing. The rect is unchanged: a hull would still reach the rim at its corners, since the dot sits inside the ring.

The hole check, on the real frames, `aeb verify --backend canvaskit` with the IR mutated: `Spinner dot` grown by 1.2, 1.5 and 3 px and shrunk by 1.5 still exits 1 (1, 1, 13 and 3 failing frames; the old reading gave 1, 1, 13 and 4, frame 6 of the shrink having been the rim), and `» Badge New Rotated 15 bg` by the same four on all of them (9 frames each). What a second reading gives up is a difference under 0.1 of full contrast: a 1.5 px grow on a leaf of contrast 0.13 or less. A leaf that faint is barely ink at all. That number reasons from a hard edge. On a soft edge every cell of a grow stays within INK at any contrast, so the span sees nothing up to the edge gate: `Button Glow Layer Blur` (Gaussian 21.42) grown 4 px by scale reads span -0.011, 1.992 px, edges 0, 0, 0, 2, on frame 59 of `handoff/ui-card-10`, and passes, where 5f2a2ee failed it on the span alone; 6 px fails on its edges at 3. So on a soft edge what is given up is a grow of 2 px a side, with 5 pixels differing there. The review of e9720bb read that case and judged the pass acceptable, the glow 17 percent taller; this sentence is here so nobody trusts the 1.5 px on a blur.

**L-27. A fading text's reading scales with it.** UI Card frame 26 read `Stat Label` as 2 lines against 1 at about 25 percent opacity, frame 30 `Stat Value` as 2 lines with its bottom edge 8 px off. Two causes, both in the reading: `on = max(TEXT_INK, LINE_ROW * top)` made a fixed 0.15 most of a text whose strongest ink is 0.25, so a thin row inside a line split it; LINE_ROW already says a share of the strongest ink, and the floor is now TEXT_FLOOR. And `ownedInk` gave a tie to the leaf reading it, where a fade takes a glyph apart and the top of a label's letter is a component of its own inside the overlap of two rects: a tie now goes to the rect whose middle it is nearer. `Stat Value` took `Following` under it that way, in the preview only, whose ink crossed the threshold. The gates stand, and the two tests that hold them are in `src/render/compare-span.test.ts`, with two real lines of a fading text still reading two. With L-26 and these, `aeb verify --against ae` on the canary's bundles reads 13 of 13 frames on section 7 on canvaskit and skottie-native, and 10 of 10 on UI Card on canvaskit. On skottie-native UI Card frame 12 still fails, window 31 against 28 and `Badge Label` colour 17 levels against 16: the badge is at about 40 percent scale there, inkRatio 0.58 against CanvasKit's 0.73, and no reading here explains that away, so it stands as a failure.

**L-28. What a key time is, replacing "key times doubles" in L-2.** Measured by `p33_keytime` on 26.5: the stored time is `round(fround(t) * S) / S`, the double through float32 and then to a tick, with S 30720 at 30 and 60 fps, 24576 at 24, 25600 at 25, 23976 at 29.97, 59.94 and 23.976. That formula reproduces every bin of all 30 histograms, 1,000 keys on each doubling from 256 s to 8192 s on five rates. Below 512 s a time on a frame reads back as frame / fps within 6e-14, which is what p17 read as doubles and why the 29.97 subset's 341 of 342 key times equal f / 29.97 at 15 digits (`handoff/m2997-01`, the other one the roving key). The fake's float32 model is gone: `storedKeyTime` in `test/fake-ae/host.ts` is the default. **The `t` gate stays at 1e-4 s.** It holds to 2048 s, 34 minutes of comp, where the worst error reaches 1.3e-4 s (6.5e-5 below that); a key past 2048 s would fail it with nothing wrong. No document here goes there, so no tolerance moves until one does.

**L-29. A spatial flag is read before it is written.** `p34_spatial_calls` on 2,000 keys of Position: `setSpatialAutoBezierAtKey` 0.65 ms a key, `setSpatialTangentsAtKey` 0.12, `setSpatialContinuousAtKey` 0.07, a read 0.012. A new key here reads tangents zero, auto-Bezier false, so most of those calls change nothing, but what a new key reads may follow AE's preference for default spatial interpolation, so they cannot be dropped blind. `AEB.writeKeys` reads each and writes what differs. The 2,000-frame spring went from 2554 ms to 1260 ms, 1.28 to 0.63 ms a key, and `aeb motion verify` printed the same 36,022 comparisons.

**Rulings of the last repair stage (2026-10-31).** Two reviews of e9720bb, neither of which launched After Effects, and neither does this stage: L-30, L-31, L-35 and L-36 are decisions on what scripts and the IR do, L-32 rests on the fake's float32 values, the model L-4 took from p17, and L-33 on the real frames of three bundles already on disk. Every other number stands: `GEOMETRY_GATES`, `TEXT_GATES`, the bit tier, the `t` gate. `aeb motion verify` on the 35 live exports on disk reads the same comparisons as before all of this, 0 new failures (`ease-matrix-20` 53,401, `motion-example-20` 2,957, `ui-card-10` 3,339, `reveal-01` 93), and one more skipped row on each matrix bundle (L-34).

**L-30. A departure is read in the layer as each rebase would leave it, replacing the old-chain reading in L-23's third and last bullets.** L-23 asked whether the layer sits outside the comp where the chains end, and `insideComp` reads the chain the layer hangs from at that line, the old one. An exit keyed on a new rig above `parentTo`, with a static old chain, read inside on every frame, so the rebase went to the rig's far end: every tile of Feature Grid sat 470 px above the comp from frame 0, the comp stood empty for 2.4 s, the tiles flew in during the exit and stayed, and every command read ok. The same lines with `parentTo` first gave the right picture, so two lines swapped reversed the animation. Ruling: `insideRebased` carries the layer's box through the rebase in question. The chains leave the design and it is a move only if the layer is on the comp at the end stop rebased there, on the design's frame rebased at the end stop, and at the end stop rebased on the design's frame; else it is an exit, and the frame is the design's. With a static new parent this is the old test. A null has no box, and `insideComp` answers yes for one, so a null hung on a layer that leaves took the far end too and took every child of it along: it reads now as the point it sits on, the comp's edges inside. The refusal of L-23's last bullet reads "outside on every frame" the same way, over the frames the chains key. Two more words of ruling, because the shape alone cannot answer: a chain that never holds the design, stands still from frame 0 and moves once, with the rebase at its end leaving the layer off the comp for that wait, is a late entrance or an exit, and both are the same keys. It refuses with `MOTION_SCRIPT_INVALID` naming `{ at: <end> }` and `{ at: 0 }`, where it used to read as an entrance. A chain that moves from frame 0 stays an entrance, as L-23 has it, and one that keeps the layer on the comp is no question. Tests: `test/motion/parent-landing.test.ts`, a rig one and three levels up, through `keys`, `to` and `spring`, before and after `parentTo`.

**L-31. A spring baked again runs to its own settle frame, and a re-tune over its own run says so at info.** 5.2 step 4 says unbake restores the keys when a spring needs re-tuning and `aeb motion bake` bakes them again, and nothing said how the parameters change. Editing `authored` in the unbaked document is the one route where `bake` does the work, since `.spring()` bakes on its way out, and it kept the old settle frame: stiffness 200 and damping 10 edited to 20 and 1.5 read 40:93.43 41:91.50 42:89.85 43:100.00, a jump of 10 points on one frame with `settled: 'threshold'` in the record. Ruling: both routes are real. `rebakeTrack` runs a spring an unbake left, one that said it settled, on to where its parameters settle, moving the run's end and its end key, up to the frame before the next key. A track with `authored` and no record of either kind keeps the frames that record names: nothing took a bake off it. A stiffer spring keeps its window and gains a flat tail, because the window is where its end key already stands and a key there may be the script's; a run a `dur` or the comp's end cut stays cut; an end key that is the next run's first key stays. Stopped short, by a key or the comp's end, it warns `SPRING_CLIPPED` and the record says so. After `comp.fps` to a lower rate an untouched spring can find its settle a frame past the rounded one and move there, which is the same spring. `from` and `to` are not re-read: those are the keys, and an edit there is a script. `.spring()` on an unbaked scene starting on the frame a run starts replaces that run, the script route of 5.2, and says `UNBAKE_NO_PROVENANCE` at info, with L-24's warn kept for a write that only crosses a run.

**L-32. A handle's y gets one float32 ulp of its segment's delta on top of 1e-3.** The tolerance moves here, and only for a near-flat segment. The handle tier recovers y by dividing by the segment's delta, and AE's values are float32 (L-4), so a delta of a few hundred ulps carries its own error into y. The number that forced it: a smooth spring then `comp.fps(60)` on a correct build, Opacity keys 99.325302 and 99.32308, a delta of 0.0022, 288 ulps, read handleOut.y 17.2940 against 17.2797, off by 0.0144 against the 1e-3 and failing `aeb motion verify` on all five rates tried; the same script without `comp.fps` passes because a smooth key is auto-Bezier and skips the tier. The fake's values produced that reading, not a live export; the model is p17's. `handleNoise` is `abs(rise) x ulp(larger end) x norm / abs(delta)`, where rise is the part of y that came through the division, so 0.06 there and 7.6e-6 on a plain 0 to 100. Its arithmetic is L-4's, and `speed` and `influence` on the same keys stay at the bit tier, so a wrong speed on such a segment still fails there. Keeping the sealed speeds through a rescale was the other way out, and it would leave the same failure on any cubic across a tiny delta at any rate, and a sealed speed is wrong once key times round.

**L-33. A preview is held to a wide ink band against an After Effects frame.** Identity stays off for a preview, as 12.7 says: Skia draws its own ink, so the 10 percent of `inkRatio` is no gate on it. That left nothing that reads how strong a text is. A faint text has the same outline, so bbox, shift and lines pass, and under `TEXT_CORE` it has no ink core, so the colour gate has no reference, and a text counted as passed takes its pixels out of the window. So a text AE draws at 20 percent passed against a preview at 100: Stat Following's fade moved 8 frames early, frame 26 of the real UI Card frames, `inkRatio` 4.994 and 4.283, window 4 of 28, exit 0 on both backends. Phase 2 made fades the common case. Ruling: against an AE frame, `aeb verify --against ae` and `aeb evidence ingest --preview`, a text fails when `inkRatio` leaves `TEXT_STRENGTH`, 0.4 to 2.5. Measured on all 206 text rows of `handoff/motion-example-21`, `handoff/ui-card-10` and `handoff/reveal-01` on skottie-native and canvaskit: 0.58 to 1.226 on correct text, the 0.58 being Badge Label on the frame that already fails for its own reason. A 2.5x difference still passes, on purpose: the band is a net for a fade on the wrong frames, and the frames around it catch the rest. The other two ways out were worse: a symmetric `c.cand && !c.ref` flips on a text sitting at 25 percent in one image and 26 in the other, and a narrower band would fail on the 0.58.

**L-34. L-19 clause 1 reaches a straight segment.** The clause spoke only for a segment with non-diagonal handles, so a LINEAR segment built HOLD read as nothing wrong, and a straight segment beside one eased key, LINEAR at its far end and BEZIER at the near one (6.5 step 6, the commonest shape of that rule), never reached the diagonal, its speed judged only against `expected`, from the same compile. Ruling: a segment no key asks to hold fails when either side reads HOLD, field `handle`, and a segment with one BEZIER side on a diagonal compares that side's recovered handle with the diagonal at the handle tier, the LINEAR side staying L-4's. `held` also reads a literal `interpIn` HOLD on the far key. The matrix's `LINEAR in, BEZIER out` row carries no handles, so it adds a row to `skipped` ('no handles') and no comparison: 90 skipped on `ease-matrix-20` against 89. `test/motion/check-held.test.ts`, faulting `expected` and `actual` alike, as a real compile fault would.

**L-35. A time remap is read against its comp's end, amending L-15.** L-15 leaves a time remap out of lengthening and `PRECOMP_RUNS_OUT` skipped one, so nothing read a remap's values against the nested comp: a fast-forward whose last value is the nested comp's length has no frame there, the tile vanished on that frame and stayed gone, with every command ok, and a remap keyed before `comp.duration` went blank at the old end. Ruling: a remap value at or past the nested comp's `durationFrames`, on a frame the layer draws, warns `PRECOMP_RUNS_OUT` naming the frame, where a straight line crosses on a ramp, and the value and the end. The last usable value is the end less one frame, as AE's own default last remap key sits there. Lint is the place, so the warn reaches `motion run`, `validate` and `build`. A key at the end on the frame the layer ends draws no blank and says nothing. Skottie's blank at a value exactly on the end is measured; AE's is not, `phase2-live-cases.md`.

**L-36. A step of one frame stays a step through `comp.fps`.** `rescaleKeys` dropped the later of two keys that land on one frame, unless it was the track's last, and for a step written as two adjacent keys the later one is the new value: 100 on 41 and 90 on 42 at half the rate read a ramp from frame 21 to 30, with an info. Dropping the earlier one, the review's first idea, ramps from frame 0 instead. Ruling: outside a bake, keys with different values that collide keep a frame between them while one is free, the earlier one giving it up, and with none free the drop is a warn, `TIME_ROUNDED`. Inside a bake a lower rate is meant to thin the samples out, so that stays as it was, an info.

**Rulings of the last live stage (2026-10-31).** Read on After Effects 26.5, `phase2-exit-evidence.md` under "Closing run". L-37 is a measured refusal, and it moves no tolerance.

**L-37. A time remap value stays inside its nested comp, and a value outside refuses at lint, amending L-35.** L-35 warned on a value at or past the nested comp's end, and said what AE draws there was unmeasured. Measured on `handoff/lc-remap-01` and `-02`: AE holds Time Remap to 0 through the source's length, both ends included. `[[0, 0], [30, 120]]` on a 60-frame comp failed the layer in the run, `Unable to call "setValuesAtTimes" because of parameter 2. Value 4 out of range 0 to 2`, and `[[0, -10], [30, 30]]` the same with `Value -0.33`, 39 of 40 layers built, with `aeb motion run`, `aeb validate` and `aeb build ae` all ok and one warn between them. The failed tile drew nothing at all. Ruling: a key or a static value outside 0 to `durationFrames` is `IR_VALUE_RANGE` from lint, naming the frame and the range, so it stops at `motion run`, `validate` or `build` and never reaches a launch. `rangeOf` gives a remap that range, so a spring or Elastic on one stops at the end with `BAKE_VALUE_CLAMPED`, as a spring on opacity stops at 100. The value exactly on the end stays a warn: AE takes it and draws nothing from that frame on, as Skottie does (`handoff/lc-remap-03`, frames 29, 30, 31, `aeb verify --against ae` 9 of 9), so L-35's `>=` stands and `PRECOMP_RUNS_OUT` stops being about a value past the end. Not refused, because no key holds it: a BEZIER segment whose overshoot crosses the end between keys, which AE draws blank on those frames with no sign anywhere. The fake refuses as AE did (`test/fake-ae/timing.test.ts`). A stretched precomp under a remap plays the keys in composition time on AE too: stretch 200 with 0 to 30 over 60 frames moved the clock 7, 15 and 29 px at frames 14, 30 and 59, so `sr` stays as the projection has it.

**L-38. A speed on an effect's Point param is not px per second, so the build converts it, amending P2-30.** Found by the closing run's matrix, `handoff/ease-matrix-30`, 102,596 comparisons, 480 failures, every one a LINEAR `speedIn` or `speedOut` at the readback tier on `Tile Center` and `Raw Point`, AE reading 400 times below the chord on a 400x400 comp. A LINEAR side is a number nobody uses, so the first reading was a side effect. It was not: the same rows' BEZIER speeds passed at the bit tier only because AE stores what it is given, and the handle tier read them back through the same wrong unit, so the gate agreed with itself (L-19's family). `p37_point_speed` on 26.5, a Position with the same keys and eases as the control:

- A speed on that param is kept as a fraction of the source's height. On a solid or a precomp the source's height divides and multiplies back, so the number reads and draws as px per second: 156.2 px/s draws the control's curve within 0.0065 px, and the same divided by 300, 400 or 500 misses by 26.6 px.
- **A shape or a text layer has no source: it reads the number untouched and draws it as comp heights per second.** LINEAR reads the chord over 300 in a 500x300 comp, 500 in 300x500, 360 in 640x360, 400 in 400x400, whatever the layer's scale. 156.2 written as it stands draws a curve **24.7 px off a 78 px move**, and 156.2 / 300 draws the control within 0.0065 px. Every eased Tile Center on a shape or text layer shipped wrong until now.
- A written speed trips through the source's height: `x / h * h` reproduces 400 of 400 on solids of 37x113, 113x37, 300x7 and a 41x59 precomp, where the width gives 326 to 331 and unchanged gives 354 to 374. Shape, text and Position read 400 of 400 unchanged.

Ruling: the IR stays in px per second as P2-30 says. `toBuildDoc` divides a track's speeds by `pointSpeedUnit`, the comp's height on a 2D Point param of an effect on a shape or text layer, 1 elsewhere, and `expected` comes from that document, so the runtime and the gate's reference move together and only speeds move, never values. `compareHandles` multiplies the exported speeds back before recovering a handle, which is what gives the gate its teeth here: a build that wrote px now fails the handle tier, where every speed compare would pass it. A literal `ae` key has no handle, and the mutation that proved this missed those two cells, so a new row, `speedUnitOut[n]` and `speedUnitIn[n]`, tier bit, holds `expected` to the IR's speed over the unit, L-19's reason again: only the IR can tell (`test/motion/point-speed.test.ts`). `derivedNoise` is divided the same way. The bit tier accepts one more value on these tracks, `x / h * h`, as L-1's percent trip and at the same cost: one extra double a one-ulp error could land on, and only for a speed, on a layer with a source. The number that forced it: Spinner, expected 488.14060474416596, AE 488.1406047441659, which is that expression at h = 40. No other tolerance moved. `p38_built_tile_curve` reads what a real bundle draws at every frame against the IR's cubic: `handoff/lc-tile-curve-01`, within 0.002 px on shape, text, solid and precomp. The fake reads p37: `pointUnit` and `pointTrip` in `test/fake-ae/model/props.ts`, and its counts come out 369 and 374 of 400, as AE's did. Unread: a 3D point on an effect, and footage, which has a source and is taken as a solid.

**Rulings of the played gate (2026-11-01).** Read on After Effects 26.5, `phase2-exit-evidence.md` under "Played gate". L-39 moves no old tolerance: it adds a tier, and its tolerance is new. L-40 is a defect that tier found.

**L-39. What After Effects plays is held to the IR's curve, the tier `played`, because every other tier compares what AE stored with numbers from the same build.** L-38 drew a curve 24.7 px off a 78 px move with every exit passing, since AE stores the speed it is given and the handle tier read it back through the same wrong unit. `valueAtTime` cannot agree with itself that way: AE works it out, and the IR's handles are the author's intent, with no speed in them.

- **What is read.** `aeb-export.jsx` reads `valueAtTime(t, true)`, before any expression (L-49), at a quarter, a half and three quarters of every segment not leaving a HOLD and carries the values in the leaf's `played`, `{ at, every, rows: [[k, r0, r1, r2], ...] }`, with `readKeys`'s text, so no write preference. Three points because a middle point reads 0.5 on every symmetric ease. **Cost, measured first by `p39_played_cost` on `handoff/ease-matrix-40`: 22,071 calls on 7,357 segments took 149 ms in all**, so nothing is sampled less for the time's sake. The channel pays for characters, and that is small: 5,298,591 to 6,152,957 characters, 11 to 12 parts, and an export of about 7 minutes by the files' times, first part 08:32:47, twelfth 08:39:17, against 387 to 598 s. A track past 3,000 segments reads every n-th, n the smallest that keeps `rows` at or under 3,000, 100 s of a frame-by-frame bake at 30 fps: that is the 10,000-member rule, and the segments it leaves go to `skipped`, field `played`, and are counted.
- **What the expected value is made of.** The shape of a segment is the IR's normalized handles, through `clampHandle` as every tier is (P2-29). Its ends are AE's own key values, so progress is a share of what AE holds and no unit of the build's enters: no speed, no compiled `ae` speed, nothing of `expected`. The time is the comp time the reading was taken at, against the IR's frames over the comp's fps, so a late key shows. A spatial track is walked along its cubic by arc length, tangents from the IR: `sampleTrack`'s chord would have been the same assumption twice. SHAPE moves every coordinate by one fraction, COLOR the four channels by one fraction, multi-dimensional tracks each dimension by its own handle.
- **What has no handles.** A literal `ease.ae` has speeds by definition: those numbers are the author's intent, so they define the cubic, as the IR holds them, in the IR's units over the IR's delta, before any division of the build's. That is why a build that wrote px on a literal key fails here. An auto-Bezier key has a speed nobody wrote, so its side comes from the key values by the rule L-8 measured, influence 100 / 6, and reads within 1.4e-6 of a value of 42. A roving run has no times of its own, so it is one ease over the summed length from the fixed keys' numbers (p04), which reads the matrix's row within 0.0085 px, and its keys are placed by `rovingTime` when run.json is there. A LINEAR side is the diagonal.
- **Nothing the matrix holds is skipped.** Every kind read: linear, a baked spring, a smooth bake, roving, separated dimensions, spatial Position with tangents, shape paths and a morph, text animators and selectors in percent and index, time remap, effects with a scale table, keys on a stretched or offset layer, rates 24, 25, 29.97 and 60. `skipped` holds only the long-run rule above. `TEXT_DOCUMENT` has no segment, and a held segment is not asked to play, so neither counts. The printed line gives `played J of S segment(s), R reading(s), N segment(s) not judged`, and no segment judged is a failure, as nothing compared is.
- **Each key's time, field `keyTime`.** The IR's frame over the fps, never `expected`, 1e-4 s, roving keys left out: no reading falls inside a hold, and the `t` row reads the same build. With it a one-frame shift of a held track fails too.
- **A segment with no row fails**, so an export from before this tier fails, `played`, `readings` expected, `none` read: a bundle carries its own exporter, so the answer is a new build, not that exporter again (L-48). It is the rule of L-19.

**The tolerance, from the noise on correct builds.** 51,381 readings on 11 live bundles, one tree of exporter: 7,356 segments of the matrix, the section 7 example, UI Card, the reveal, the tile document, 293-layer subsets of the matrix at 24, 25, 29.97 and 60 fps, the stretched and offset layers, and a sheet of values the matrix does not reach. 0 failures at this tolerance on all of them.

| Kind | Readings | Worst off the curve | The number that forced the rule | Slack |
|---|---:|---|---|---|
| OneD, on the grid | 25,911 | 1.42e-6, a smooth bake at 29.97; plain scalars 1.5e-10 on values to 3,600, 7e-14 of the delta | AE plays the IR's cubic to the double on the frame grid, since a quarter of a frame is a whole number of ticks at all five rates | 2 float32 ulps of the larger end |
| TwoD, ThreeD | 3,204 | 8.1e-11 | as above | as above |
| COLOR | 9,147 | 2.7e-9, so no colour space touches a reading | as above | as above |
| Near-flat segment | | L-32's: `reach` shares of a delta of 288 ulps, 17 ulps | the fake's float32 model, as L-32 | `reach` more ulps, the larger of the two handles' distance from their ends |
| SHAPE | 1,350 | 1.6e-5, one step; 2.0e-4 on a path at 1,035 | A path plays in steps of 2^-16 whatever the coordinate: 0.70796203613281 is 46,397 of them. On a path at 1,035 a tangent of 17.7 plays in steps of 2^-12 | 2 steps, 2^-15, and 2 ulps of the path's largest coordinate |
| Spatial, up to 208 px | 11,769 | 0.0130 px | AE walks the path by its own table: on a 0.1 px segment of a settling spring 4e-2 of the delta, so no share of the delta can hold it | 0.02 px flat |
| Spatial, long | | 0.14 px on a curved path of about 3,700 px, 0.0035 on a straight 10,000 | `handoff/played-extra-01` | 1e-4 of the path's length on top |
| Keys off the frame grid | 648 | 7.4e-5 s, 2.3 ticks at 30720, on stretch 133 with an offset | A stretched layer's keys land between ticks, so the whole segment sits off the IR's times. On the grid `t` rounds to a tick: 1/600 s steps jump every 5th, about 1/30720 s, p39 | the curve's travel over 1e-4 s, the `t` tier's number, only on a segment whose keys sit more than 1e-9 s off |

Why that is tight enough, on real readings. The slack on a 78 px Tile Center is 0.0278 px. L-38's bug, built from a scratch tree with the unit off and run on AE, reads 4.575 px off, 165 times that, with the other four tiers at 0 failures of 226; p37's 24.7 px would be 888 times. A one-frame shift of the IR against the readings of `handoff/ease-matrix-50` fails 819 of 819 moving tracks, 30,211 of 30,302 rows, and the 91 rows left are readings on a flat stretch of a spring, where a shift moves nothing; the section 7 example 19 of 19, UI Card 37 of 37, the rate 29.97 subset 299 of 299.

**What AE does that the bridge had not measured, each now read on the matrix or `handoff/played-extra-01`, and each now the fake's too:**

- A curve past the property's range plays at the edge: `ease.ae` asked Drop Shadow Opacity for 1034.8 and it read 255, Fill Opacity for 4.06 and it read 1, Back past Opacity 100, Trim, Rect Size under 0, Tile Width, Blur the same. The expected value is clamped to the row's `range`, and to 0 and the nested comp's length on a time remap, whose overshoot below 0 reads 0 (L-37 left that unread).
- A dimension that does not move plays flat whatever speed it holds: Scale's z stays 100 under the 12.5 of the matrix's `ae` cells (L-13 said that was never measured).
- A SHAPE side that reaches past the end is shortened in time, as a spatial one is: speed 12.5 at influence 75 plays with influence 8. The fake drew the plain cubic, 3.4 deltas off.
- A roving run plays as one ease, which the fake's per-segment curve did not.

What the tier cannot see, on purpose: a wrong value scale, since the ends are AE's and `expected` carries the same table. `v` compares those two and the frames compare the picture. The spec's `sampleTrack` limit stands for the preview. Footage under an effect's Point param is taken as a solid, and a negative stretch has not been read (L-40).

**L-40. A speed on a stretched layer is per second of the layer's own time, so the build converts it, the second defect of L-38's family.** Found by the first run of the played tier, `handoff/played-stretch-01`, on the old build: stretch 200 read a LINEAR 40 per second as 80, and a literal ease on Opacity played 33.12 where the curve asks 34.44, 41.25 for 43.08, 59.35 for 59.93, on every kind but SHAPE, at 200 and at 50, with `startTime` alone doing nothing. AE keeps a key's speed in layer time, and the build writes keys before `setTiming` stretches the layer (`45-layer.jsx`), so the time spreads and the number stays. Every cell with a speed drew another curve and the bit tier passed it, because AE stores what it is given. A `cubic inOutCubic` cell passed only because its speeds are 0. Ruling: the IR stays in units per composition second. `trackSpeedUnit` in `src/ae/track-info.ts` is L-38's unit times `100 / stretch`, 1 on SHAPE, whose speed is 1 per segment in no time at all, and 1 on a negative stretch, which plays the keys backwards and has not been read. `toBuildDoc` divides by it, `expected` comes from that document, and `compareHandles` multiplies back. `speedUnit[n]` holds `expected` to the IR on a literal key here too, through the track's value scale, since a stretched remap or effect has one. `handoff/played-stretch-02`, 216 layers across 11 properties at stretch 200, 50, an offset of 12 and stretch 133 with an offset of 7: 8,496 comparisons, 0 failures. `test/motion/stretch-speed.test.ts`. Phase 3's `readExport` must take the same unit back, as it must for L-38.

The same reading closes L-38's open item on a 3D point: `p40_control_params` reads an effect's 3D Point on a shape or a text layer in comp heights, chord over speed 300.00, and written as px it draws 41.8 px off an 87.75 px move, against 0.001 on a solid and a precomp. So `pointSpeedUnit` no longer asks for two dimensions. No row of `matchnames.json` holds such a param yet. Slider and Angle read in value units on all four layer kinds, Color in 255 x the RGBA norm.

**Rulings of the fourth review round (2026-11-01).** A journey review and a review of the fixes, neither of which launched After Effects, and neither does this stage. L-41 to L-46 are decisions on what scripts and the IR do, each read through the fake, and no tolerance moves. Run through the fake on the section 7 example, UI Card and the reveal, none of them changes a key.

**L-41. A `from().to()` with no target ends on what the track holds where the segment ends, amending P2-5.** P2-5's `rest` is the value at `at`, and its reason, that the example's card ends where it rests, is true only on a static track. The Motion fixture of the Figma set keys Motion Card itself, position 0:[195,181] 18:[195,133] and opacity 0:0 18:100, so `card.opacity.from(0).to({ at: 0, dur: 24 })` wrote 0:0 24:0 and the card never appeared, and the section 7 line on its position wrote 0:[195,221] 18:[195,181], 48 px off the design and on the caption, with both commands ok and one info: the gate compares keys with keys. Ruling: the target is `valueAt(track, at + dur)`, and with no `dur` a spring's own settle frame in place of `at + dur`, taken from a unit step, since the settle frame does not depend on the size. `relative` starts from that value too, so 40 px up means 40 px from where it lands. This keeps the one thing that matters on every input: the segment joins the track with no jump. A segment that stops inside the imported move lands on the move and the imported landing stays; a later exit is not read as the landing, which is what "the track's last key" would have done, and that first idea of the review's was dropped for that reason. `valueAt` on a static track is one value, so no script with a static track moves. With a named target nothing changes: `relative` stays from where the layer stands. `MOTION_TARGET_KEYED` (info) says which value was read, only when it differs from the old reading. A spring with an initial velocity reads a settle frame a little off, which moves where on the track it joins, not whether it does. `test/motion/from-keyed.test.ts`.

**L-42. A squircle grows around where it rests, amending P2-35.** `squirclePath` runs from 0 to w and P2-35 wrote it as it came, so `rect(n).size` on a squircle kept the top left still while a plain RectItem beside it grew around its position, under the same handle name: a pill at 110,60 keyed from 120x40 to 200x80 landed centred on 150,80, and a progress bar written the usual way, size and position keyed together, ran off its track on frames 45 to 89 of the journey's sheet, with no row. Ruling: each regenerated path shifts by half of (rest size less size at that frame), the rest size being `item.squircle.size`, so the middle of the rest box stays where it is whatever the anchor says. At the rest size the shift is 0 and the path is byte-identical to what it was, so radii and smoothing keys and every frame at rest move nothing. Top left would have been the other choice, and then the two `rect(n).size` forms would disagree. This reaches an imported squircle through the same code, which `test/motion/squircle-centre.test.ts` holds with an anchor at the origin. No fixture and no matrix row keys a squircle's size, so no live number moves; what AE draws for one is the path keys the fake reads, the live case is in `phase2-live-cases.md`.

**L-43. A chain that arrives from off the comp is an entrance, whatever the layer's design says, amending L-30.** L-23 takes a layer as `comp.add` made it for the design, so a plate added at its off-comp start and keyed in "starts at the design and leaves once". L-30 then found a title added where it lands off the comp at frame 0 under the far-end rebase and called that an exit, rebasing at frame 0: the title sat 455 px off the comp for the whole comp, a plate with no text from frames 105 to 119, and the one warn read 0 px. The same script with no `at` on the add gave the right picture. A parent that starts off the comp is not leaving anything. Ruling: in the departed branch, when a layer in the chains is off the comp at the start and on it at the end, and the layer is on the comp at the end rebased there and off it rebased at the start, the far end is the frame. A null reads as the point it sits on. The test asks both readings of the layer, because a child placed beside the plate at its start rides in with it and has to keep frame 0, which is what L-30 got right and still gets. `PARENT_REBASE_ANIMATED` now prints where the chains end whenever the rebase frame is not that frame, so an exit says how far it goes, and `data.landing` holds that frame: the overwritten value is what made the warn read as all clear. `test/motion/parent-arrives.test.ts`.

**L-44. An effect's opacity stays 0 to 1, and a value above 1 refuses at the verb.** `EFFECT_FIELDS` passes the IR's alpha through, so `effect('Drop Shadow').opacity` takes 0..1 where every other opacity in the API takes percent, and 7.2 named no unit. `s.opacity.keys([[0, 0], [30, 100]])` passed `aeb motion run` and `aeb render`, then `aeb build ae` failed on `ADBE Drop Shadow-0002 = 25500`, a number the script never wrote. Two ways out. Percent on these two handles would match the rest of the API, and it would make a literal `ease.ae` on them read in another unit than P2-30's, and move the matrix's cells. A refusal changes no value: `MOTION_SCRIPT_INVALID` at the line, naming the unit and the number to write. So 0 to 1 stands and 7.2 says it. A percent-minded 1 still draws at full strength with no row: nothing can tell it from a fraction. `Tint Amount` is a percent in the IR and is left alone. `test/motion/effect-opacity.test.ts`.

**L-45. A font is named, and one the document lacks joins it, amending 7.5.** `comp.add.text` on a scene with no text refused with "name one with { font }", and every name then failed `IR_DANGLING_REF`, because `doc.fonts` was empty and no verb could add one, so a wordmark on a logo build could not be written. On a scene with fonts the id was a guess, since `aeb ls` printed none. Ruling: `font` takes an id the document holds, a PostScript name it holds, or a family with an optional style in any spelling a person tries (`Inter`, `Inter Semi Bold`, `Inter-SemiBold`, `font:inter-semi-bold`), matched against held faces by family, weight and italic, so Figma's `Semi Bold` answers to the matcher's `SemiBold`. A face the document does not hold goes through `pickFont`, the SVG importer's resolver, and joins `doc.fonts` with `MOTION_FONT_ADDED` (info), plus `FONT_SUBSTITUTED` (warn) when this machine lacks it. With no font named and none held, the face is Inter Regular, Figma's default. `text.doc` takes the same names. `aeb ls` ends with the document's font ids. A text document's `fill`, `stroke.color` and a run's `fill` take hex as 7.2 says, through `parseColor`, so a bad one refuses at the line with `MOTION_COLOR_INVALID`. `test/motion/text-fonts.test.ts`. Unread on AE: a font added this way, in `phase2-live-cases.md`.

**L-46. A duplicate of a precomp shares its comp, and a write that shows on more than one layer says so, amending 7.5.** `duplicate` on a precomp layer keeps the nested comp, as After Effects' Duplicate does, while `sel('Card B/Card Title')` reads like that card's own title: three cards written with three titles all read 'Third card', every command ok and no row. The review offered a verb to make a comp unique. Copying a comp means new ids for everything inside it, a walk through what it nests and a new answer for Phase 3's identity, for a case AE itself leaves shared, so it is not built. Ruling: a verb that writes in a comp shown by two or more precomp layers warns `PRECOMP_SHARED`, once per comp, naming them. The comp a script is bound to says what it edits, so that one is quiet, and a write on the precomp layers themselves is each layer's own. 7.5 says `duplicate` shares. A Figma component nested twice is the same case, and it warns the same way. `test/motion/shared-comp.test.ts`.

**Rulings of the fifth review round (2026-11-01).** A review of the fixes on a frozen tree, which did not launch After Effects, and neither does this stage. L-47 moves tolerances, and says which and by what number. It reads `handoff/played-stretch-02` again, read only. L-48 is a report.

**L-47. Off the frame grid a segment has After Effects' own length, and each tier reads that, amending L-39's last row and 11.3's `t` past stretch 240.** L-39 modelled a key off the grid as a shift of the whole segment, `inTime`. A stretch also changes the segment's length, and no tier allowed for that, because `handoff/played-stretch-02` could not show it: its tracks run 1 s, so the length was 5.04e-5 off, a share of 5e-5. Nothing about a short segment had been read. A correct build then failed `aeb motion verify`, in the fake, and every number below is the fake's unless it says live: `/transform/rotation 6 speedOut[0] 56.40478053043373 56.47248862158649`, 1.2e-3 relative on a 1-frame LINEAR segment at stretch 133; `played[0.75] 409.58892075604876 409.563239223813` on a steep `ease.ae`; `handleIn.y 0.041 0.04215`; and at stretch 730 `t 0.3 0.29988932291667`, 1.107e-4 off. The fake's key times do not overstate AE: worst length error 4.0e-5 there, 5.04e-5 live. On 155 random scripts the old tree read 66 pass and 75 gate failures, and the failures reach further than the review's list: stretch 133 at 24, 29.97 and 30 fps, 150, 340, 730, 37, and 13 at 60 fps. Only stretch 75 failed nothing.

What each tier now does. Every change applies only to a segment with a key more than 1e-9 s off the IR's time (`OFF_GRID`) and no further than the time rule below, and a roving key has no time of its own, so a segment on the grid goes through the same arithmetic as before.

- **A LINEAR side** reads the delta over AE's own length, which live reads to 4e-7 (`/ dt x stretch` on `played-stretch-02`: 53.20268 against 53.20268). So a speed AE derives gets `|speed| x |length - IR's length| / length` on top of 11.3 and L-4, `lengthShare`, an auto-Bezier side the worse of its two segments. `t` holds how far that can go.
- **The handle tier** recovers y with the IR's length, `expected`'s, in place of AE's. What it reads is the speed the build wrote, and the build worked that out for the IR's length, so y comes back exact and needs no slack. The review proposed a slack of the same size; none is needed, and this is tighter. AE's own length is the played tier's concern.
- **The played tier**, off the grid, reads each value at fraction f of AE's segment, since that is where the exporter asks, and plays a written speed over AE's length: a literal side at that length, a handle's y by the two lengths' share of each other, through `easePoint`, so a spatial side past the end is shortened as any is. SHAPE's speed takes no time, so it moves nothing. An auto-Bezier side takes its slope from AE's lengths. This is AE's own number, no unit of the build's enters it (L-39), and `keyTime` holds where the segment sits. The slack on a reading stays the curve's travel over 1e-4 s, in both directions, but it now only has to hold what a reading does on its own. On the grid nothing moves. **A key past the time rule is late, not off the grid**, so its readings stay at their comp time: a first cut of this ruling judged them at AE's fraction, where a late key looks right, and a one-frame shift of the IR against the live section 7 export then failed 0 reading rows where it had failed 452, with `keyTime` alone left to see it (UI Card 468 to 0). The gate would still have failed, so no test said so; those two are the tier's independent ways of seeing a late key, and both stay. With the bound the same shift reads as it did on the old tree, row for row: 452, 468, and 21,977 reading rows on 819 of 820 tracks of the matrix.
- **`t` and `keyTime`** take `timeSlack(stretch)`: `max(1e-4, |stretch| / 100 x 1 / 23976)`. **The tolerance moved, and 1.107e-4 on stretch 730 is the number that forced it.** AE keeps a key in ticks of the layer's own time (L-28), and 23976 a second is the coarsest p33 read, so a stretch spreads that grain in comp seconds and no build can do better. At stretch 239.76 and below the rule is the old 1e-4 s, so every stretch a live run read keeps its number, and the fake's 1.107e-4 at 730 sits inside its 3.04e-4. One tick is more than half a tick because live reads 2.86e-5 s at stretch 133, above half a tick there (2.17e-5).

What live says about this, from `handoff/played-stretch-02` read again, read only: 0 failures, and on the off-grid layers the worst time a reading sits from the curve falls from 7.4e-5 s under the old model to 1.63e-5 s on scalars, 639 readings. With AE's length the offset agrees to 2e-8 s across curves of different shape, so that length is what y plays over. The 1e-4 s is not tightened to that, because all those tracks share one segment: only 3 distinct reading times, offsets +1.627e-5, 0 and -1.63e-5 at a quarter, a half and three quarters, which neither a comp tick nor a layer tick predicts. So what a reading does off the grid is not understood, only bounded, and the row in `phase2-live-cases.md` is there for it.

Same 155 seeds on this tree: 141 pass, 0 gate failures, the same 12 refused at the script and 2 refused at lint on both trees. The 11 live exports print the same counts as before, line for line, 132,914 comparisons on the matrix among them. Tightness: a build with a wrong speed off the grid still fails `played` on every track, a handle 1 percent off fails `handle`, and a reading 2 x the rule off fails where 0.9 x passes. `test/motion/off-grid.test.ts`, whose right-build cases fail on the old code, and `test/motion/build-off-grid-case.ts`, the live case: 20 solids, 1-frame and 3-frame segments on stretches 133, 150, 75 and 730, 843 readings, 173 of 5,586 rows failing on the old tree and none here. Unread on AE: any segment shorter than 1 s off the grid, so all of these rulings stand on the fake's key times for a short segment, and on the one live length error above.

**L-48. An export with no readings says what to do, and that is a new build.** L-39 said an export from before the played tier fails and the answer is to run `aeb-export.jsx` again. A bundle carries its own copy of the exporter, so on an older bundle that run writes no readings and fails the same way, one row per segment and nothing that says so: `grep -c readPlayed` on `live/motion-example-40/aeb-export.jsx` prints 0. `EASE_READINGS_MISSING` (error), on the terminal and in the report, once, when no segment was judged and a track holds no readings at all: run `aeb build ae`, run the new bundle, then its `aeb-export.jsx`, then `aeb motion verify` on that bundle. The rows stay, because they name the tracks. A partial export, with readings on some tracks, keeps its rows and no item, since that is not the old exporter. `played.unread` in `ease-check.json` counts those segments. `test/motion/readings-missing.test.ts`.

**Rulings of the final run (2026-11-01).** Read on After Effects 26.5, `phase2-exit-evidence.md` under "Final run".

**L-49. The played tier reads the keys, before any expression, amending L-39.** L-39's exporter read `valueAtTime(t, false)`, and the second argument is `preExpression`, so `false` is the value after the expression. The review read that, and the fake ignores the flag, so only AE could say. `handoff/final-expr-01`, a keyed Scale under `wiggle(2, 10)` built with `--allow-expressions`: `aeb motion verify` exit 1 on a right build, `played[0.25]` 103.54 expected, 99.42 read; 125.00, 121.71; 146.46, 145.61, every other tier passing, since a key's own value is not the expression's. Ruling: `aeb-export.jsx` reads `valueAtTime(t, true)`. The tier holds the keys to the IR's curve, and what an expression makes of them is the author's and is compared with nothing. `handoff/final-expr-02`, the same document on the new exporter: exit 0, the three readings on the curve, and the export still carries `expression: wiggle(2, 10)`. On a track with no expression the argument has no effect, which this run's matrix reads on 132,914 comparisons. The fake now answers a track with an expression 7 off its keys unless the argument is true, `test/motion/played-expression.test.ts`.

**L-50. A reading off the grid gets 1e-4 s at any stretch, as L-47 says, and the code now does too.** L-47 and section 4 give a reading the curve's travel over 1e-4 s, and `comparePlayed` gave it the travel over the key's time rule, `timeSlack`, which is the same number up to stretch 239.76 and 3.04e-4 s at 730. So at 730 a reading had three times the room the ruling wrote, which nothing had a reason to notice, since no live run had read that far. The one-reading mutation on `handoff/final-offgrid-01` showed it: 0.05 on a 1-frame segment passed 19 of 843 tries, all at stretch 730. The first live reading of a short segment says the room is not needed: the worst implied time is 2.5e-5 s at stretch 133, 1.6e-5 at 150, 1.2e-5 at 75 and **3.3e-5 at 730, the number that settles it**, on 505 distinct reading times. Ruling: `READING_SLACK`, 1e-4 s, at any stretch. A key keeps `timeSlack`, because 1.233e-4 s at 730 on AE needs it. `handoff/final-offgrid-02` under the rule: exit 0, and all 843 moved readings fail. A tolerance got tighter here, none got looser. `test/motion/off-grid.test.ts`, whose new case fails on the old line.

## 3. Interfaces

The code is the contract. `src/ir/types.ts` holds what a script sees; `src/motion/types.ts` holds what the modules pass each other. Additive edits made there: `SourceInfo` motion `from`, `FromChain`, `ColorValue`, `PennerName`, `Ease` kind `penner`, `gradient(n).colors`, `LayerHandle.isolate`, `parentTo`'s `{ at }` (L-10), `morphTo`'s `inPlace`, `TextPropertyHandle`, `TextRangeHandle`, `TextRangeUnit` (L-22), `BakeRun.every` and `.smooth` (L-16). Schemas are regenerated.

| File | Exports | Status |
|---|---|---|
| `src/motion/errors.ts` | `MotionError`, `motionItem`, `notBuilt` | complete |
| `src/motion/types.ts` | `RunOptions`, `MotionState`, `KeyContext`, `KeyRequest`, `ResolvedEase`, `ResolvedSpring`, `SpringResult`, `BakeOptions`, `MorphResult`, `FinishOptions` | complete |
| `src/motion/penner.ts` | `PENNER_CUBIC`, `PENNER_BAKED`, `PENNER_OVERSHOOT`, `PENNER_NAMES` | complete |
| `src/ae/track-info.ts` | `trackInfoOf(pointer, layer)` | complete |
| `src/motion/public.ts`, `index.ts` | what `aeb/motion` and the module export | complete |
| `src/motion/ease.ts` | `ease` (complete), `resolveEase`, `pennerValue` | skeleton at base |
| `src/motion/spring.ts` | `spring` (complete), `spring.bounce`, `spring.figma` | skeleton at base |
| `src/motion/keys.ts` | `keysFromList`, `insertSegment`, `insertKey`, `insertHold`, `valueAt`, `springTrack`, `bakeTrack` | skeleton at base |
| `src/motion/morph.ts` | `morphPaths` | skeleton at base |
| `src/motion/bake.ts` | `bake`, `unbake` | skeleton at base |
| `src/motion/compile.ts` | `compileKeys` (complete), `bakeOvershoot` | skeleton at base |
| `src/motion/finish.ts` | `finishMotion` | skeleton at base |
| `src/motion/api.ts` | `motion` (complete), `createApi` | skeleton at base |
| `src/motion/run.ts` | `runScript` | skeleton at base |
| `src/motion/loader.ts` | `loadScript`, `LoadedScript` | skeleton at base |
| `src/motion/helpers.ts` | `bindHelpers`, `MotionHelpers` | skeleton at base |
| `src/motion/selectors.ts` | `select`, `selectorPath` | skeleton at base |
| `src/motion/ls.ts` | `ls` | skeleton at base |
| `src/motion/layers.ts` | `compHandle`, `motionLayerId`, `reparent` | skeleton at base |
| `src/motion/check.ts` | `eq15`, `channelPrecision`, `clampHandle` (complete), `checkEases` | skeleton at base |

The Status column is the state at the base commit, kept as the record of what each module started from; every row is built.

### New exports outside `src/motion`

| Module | Signature | Where |
|---|---|---|
| runtime-keys | `AEB.writeAnimators = function (ctx, layer, L, info)`, ES3, called once from `AEB.buildLayer` after step `text placement`, iterative, re-fetching through `AEB.locator` after every `addProperty` (6.2), keys through `AEB.writeAnimated` | `runtime/src/builder/62-animators.jsx` (picked up by the `NN-*.jsx` glob of `scripts/build-runtime.mjs`) |
| build-motion | `export function figmaSource(source: SourceInfo): Extract<SourceInfo, { kind: 'figma' }> \| null` (follows `from`) and `export function springMarkers(layer: Layer): Marker[]`, both called from `toBuildDoc`; `kindOf` in `build.ts` becomes `trackInfoOf` | `src/build/build-doc.ts` |
| plan-isolate | no new export: P2-16 inside `precompose`, `ISOLATE_INTERLEAVED` in `doc.report` | `src/plan/apply.ts` |
| lottie-render | no new signature: `pickBackend(lottie, pref, env)` keeps its shape and may return `'skottie-native'` on `auto` | `src/render/backend.ts` |
| export-fake | `export function buildEaseMatrix(): AeirProject`, `export const MATRIX_CELLS: { row: string; column: string; route: 'H' \| 'L' \| 'O' \| 'A' \| 'S' \| 'B' }[]` | `test/motion/build-ease-matrix.ts` |
| wire | `runMotionRun`, `runMotionUnbake`, `runMotionVerify`, each a `Handler`; `aeb build ae --frames list` passing `BuildOptions.frames` | `src/cli/motion.ts`, `src/cli/build.ts` |

### Inside `aeb motion run`

```
runMotionRun (wire, src/cli/motion.ts): read and validate the scene
  runScript(file, doc, { noSeparate, noRescale })                          motion-api, run.ts
    work = structuredClone(doc); state: MotionState
    helpers = bindHelpers(() => state.comp, report)
    loaded = loadScript(file, helpers)
    state.comp = comp named loaded.script.name                             P2-4
    api = createApi(state)
    loaded.runInContext(() => loaded.script.apply(work, api))              P2-19
      handle verb:
        guards (HUMAN_TRACK, PROPERTY_NOT_ANIMATABLE, TEXT_ANCHOR_LOCKED, STYLE_ANIM_REJECTED)
        coerce: frames, colors, flips, relative, vm-realm values
        ctx: KeyContext from layer and pointer, info from trackInfoOf
        keys.ts: keysFromList | insertSegment | insertKey | insertHold | springTrack | bakeTrack
                 (uses ease.resolveEase, shared.springSample, shared.springSettle, shared.handlesToAe)
        path(n).morphTo: step 1 in api.ts, morph.morphPaths, then insertSegment
        store the track; fan out; set isolate
      layer verb: layers.ts
    finishMotion(work, state.report, { noSeparate })                       motion-compile, finish.ts
      bakeOvershoot, compileKeys, planIsolation(stage 'motion') + applyPlan, compileKeys, validate, lint
    meta.source = { kind: 'motion', script, base: doc.id, from: doc.meta.source }
  write <ir>, report.json, report.md
```

Rules at the seams:

- A handle never edits `keys` directly: every write goes through `keys.ts`.
- `keys.ts` never reads a layer.
- Every track write sets `owner: 'motion'`.
- `runScript` is synchronous, and the input document is never mutated.
- `MotionScript.apply` returns `{ doc, report: [] }`: the run's report is `state.report`.

### Additions per contract type

| Type | Addition |
|---|---|
| IR | the edits above; `isolate` and `createdBy` already exist |
| `BuildDoc` | no field: the spring marker (P2-23) lands in `Layer.markers` through `toBuildDoc` before `authored` is stripped; animators already travel inside text layers |
| `RunJson` | no field; animator failures use `layers[token].failed` and `warnings` with `TEXT_ANIMATOR_FAILED` |
| `ExportDoc` | no field; the exporter already walks animators |
| `AEB_MANIFEST.options.frames` | exists; wire adds `aeb build ae --frames list` so `verify --against ae` has frames to compare |

### New command (wire)

`aeb motion verify <bundle-dir> [--export <file>] [-o dir]`, stage `motion`. It finds the newest `EVIDENCE/export-<nn>.aep` group (or `--export`, a JSON file from `aeb ae ingest`), reads it with `readChannelParts(parts, 'export')`, and loads `snapshot.json` and `expected.export.json` from `.aeb/builds/<buildId>/`. It runs `checkEases`, writes `ease-check.json` and `report.*` with `EASE_ROUNDTRIP_FAILED` (error, one per failing row, capped at 50 with a count) or `EASE_ROUNDTRIP_OK` (info), and exits 1 on any failure or when no export is found (`EXPORT_MISSING`), so a gate that did not run never reads as passed.

## 4. The exit harness

File: `src/motion/check.ts`, `checkEases({ snapshot, expected, actual })`. It takes three parsed documents and has no idea how they arrived, so **the same code runs on the fake and on live AE**.

- **CI:** `buildAe`, `runBundle`, `checkEases({ ..., actual: channelPrecision(run.export) })`.
- **Live, write preference OFF:** the folder channel. `aeb-export.jsx` writes `AEB:export:<nnn>:<chunk>` folder names, saves `EVIDENCE/export-<nn>.aep` (split `export-<nn>.<k>.aep` above 512 KB), and Node reads them through `src/ae/rifx.ts`.

```
aeb motion run test/motion/example.ts --scene test/fixtures/ir/motion-example.aeir.json -o work/motion-example.aeir.json
aeb build ae work/motion-example.aeir.json -o handoff/motion-example-01
aeb ae run handoff/motion-example-01
aeb evidence ingest handoff/motion-example-01 --preview none
aeb ae run handoff/motion-example-01/aeb-export.jsx
aeb motion verify handoff/motion-example-01
```

The same six steps run for `test/fixtures/ir/ease-matrix.aeir.json`, skipping the first. On Node 22.12 use `example.js`; a `.ts` there asserts `MOTION_TS_UNSUPPORTED`.

### What is compared

For every keyed track in `snapshot.doc`, by layer token and `toMatchPath(qualifyPointer(layer, pointer))`, against the leaf of that path in `actual`, with `expected` giving AE-native values:

| Field | Reference | Rule | Tier |
|---|---|---|---|
| key count | IR track | equal | exact |
| `t` | `expected` seconds | within 1e-4 s, or one 1/23976 s tick of the layer's own time on a stretch past 240 (L-47); skipped on roving keys | readback |
| `v` | `expected` | 11.3: scalars 1e-3 x max(1, abs), colors 1/255, paths 1e-3 per vertex, text exact | readback |
| `interpIn`, `interpOut` | `expected` | equal strings | exact |
| ease list length | property arity (1, 2 or 3) | equal | exact |
| speed and influence on a BEZIER side, every entry | `expected` `ae`, in the units AE reads (L-38); speed 0 past an end key (L-5) | `eqAeNumber`: equal doubles, or the percent trip (L-1, L-20); on an effect's Point param also `x / h * h` (L-38) | **bit** |
| speed and influence on a LINEAR or HOLD side | `expected` `ae` | 1e-3 x max(1, abs): AE derives these, nobody wrote them; a speed also gets `derivedNoise` (L-4) and, off the frame grid, the two lengths' share of it (L-47) | readback |
| `tanIn`, `tanOut` | `expected` `ae` | `eqTangent`: equal as float32 (L-2) | bit |
| `temporalContinuous`, `temporalAutoBezier`, `spatialContinuous`, `spatialAutoBezier`, `roving` | `expected`, only flags the block names | equal | exact |
| `speedUnitIn`, `speedUnitOut`, a BEZIER side on a track with a speed unit: an effect's Point param on a shape or text layer, or any stretched layer | the IR's speed over the unit, times the track's value scale | equal doubles against `expected`, 1e-12 where a value scale multiplies (L-38, L-40) | **bit** |
| Handles, each BEZIER segment, each dimension | `clampHandle(IR handle)` against `aeToHandles` of the exported pair over the IR's length (L-47), a speed in comp heights or per layer second taken back first (L-38, L-40) | absolute 1e-3 on x, and on y plus `handleNoise` (L-32) | **handle** |
| `hold: true` | IR | `interpOut` is `HOLD` | exact |
| A text animator's static value, a selector's static Start, End or Offset, its Units, Based On, Mode and Shape | `expected` | 11.3, field `static` (L-22) | readback |
| What AE plays: `valueAtTime(t, true)`, before any expression (L-49), at a quarter, a half and three quarters of every segment the IR does not hold, field `played[0.25]` and so on | the IR's curve at that comp time: its normalized handles, or a literal `ae` key's own numbers in the IR's units, an auto-Bezier key's slope from the key values, a roving run as one ease, ends from AE's key values, clamped to the property's range (L-39). Off the frame grid, at that fraction of AE's segment, a speed played over AE's length (L-47) | 2 float32 ulps of the larger end, plus L-32's reach; a path 2^-15, which is 2 of its steps; spatial 0.02 px. Off the grid, the curve's travel over 1e-4 s on top, either way | **played** |
| Each key's time, field `keyTime`, so a hold has a row too | the IR's frame over the comp's fps, never `expected` | as `t` (L-47); roving keys left out, since the IR's time is advisory there | **played** |

A keyed track none of whose keys could be looked at is not a skip: it is listed in `uncompared` and fails the gate (L-19), which is a comp the export never reaches or an `extra` tree. A raw effect's param is compared by its own matchNames. A segment whose IR handles are not diagonal and whose build is not BEZIER on both sides, unless the key itself asks to hold, fails with field `handle`, since `expected` comes from the same compile and only the IR can tell; so does any segment with a HOLD side no key asks for (L-34). A diagonal segment named BEZIER (6.5 step 6), on both sides or on one, has no handle to match, so the recovered handle of each BEZIER side must sit on the diagonal within 1e-3 and `handleNoise`, field `handleOut.diagonal[n]`. A leaf AE holds keys on and the build keyed nowhere fails with field `unbuilt keys`.

Skipped, each row listed in `skipped` with its reason: a segment a track past 3,000 segments does not read (L-39, field `played`, the count printed as segments not judged); the handle compare on a zero-delta dimension and on a key with no handles (an authored `ae` key, whose tier is `bit`); `t` and eases on a roving key (AE assigns both, checked against `run.json.layers[token].rovingTimes` when a run is given); a LINEAR side facing a roving key (L-6); all eases on TEXT_DOCUMENT.

A test must mutate each compared field past its tolerance and see `checkEases` fail. A harness that cannot fail is not a gate.

### The ease matrix

Generator: `test/motion/build-ease-matrix.ts`, writing `test/fixtures/ir/ease-matrix.aeir.json`. It writes IR keys and handles directly from `PENNER_CUBIC` and `shared`, so it needs neither the motion API nor a Figma scene. One layer per cell, named `<row> <column>`. The two-key segment runs over 30 frames with a non-zero delta in every dimension, except where a row says otherwise.

Cells: **H** BEZIER with handles, tiers bit and handle. **L** LINEAR. **O** HOLD. **A** literal `ae` block, tier bit, no handles. **S** the track separates. **B** baked to dense LINEAR, compare `v`, count and LINEAR. **n** not applicable.

| Row (AE type, arity) | linear | hold | Penner cubic | Back | Elastic, Bounce | custom cubic | `ae` | `aeEasyEase` | spring ease | `.spring` |
|---|---|---|---|---|---|---|---|---|---|---|
| 1D: Rotation (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| 1D: Opacity (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| 2D: Rect Size (TwoD, 2) | L | O | H | H | B | H | A | A | B | B |
| Spatial Position with tangents (ThreeD_SPATIAL, 1) | L | O | H | S | B | H | A | A | B | B |
| Spatial, no separation: Anchor (ThreeD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Spatial: shape group Position (TwoD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Separated Position (OneD x 2) | L | O | H | H | B | H | A | A | B | B |
| Scale (ThreeD, 3) | L | O | H | H | B | H | A | A | B | B |
| COLOR: fill (COLOR, 1) | L | O | H | B (L-3) | B | H | A | A | B | B |
| SHAPE: path (SHAPE, 1) | L | O | H | B | B | H | A | A | B | n |
| Time remap (OneD scaled 1/fps, 1) | L | O | H | H | B | H | A | A | B | B |
| Effect: Drop Shadow opacity (OneD scaled 255, 1) | L | O | H | H | B | H | A | A | B | B |
| Text animator: tracking (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Text animator: Position (ThreeD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Text animator: Scale (ThreeD, 3) | L | O | H | H | B | H | A | A | B | B |
| Text animator: fillColor (COLOR, 1) | L | O | H | B (L-3) | B | H | A | A | B | B |
| Text selector: Start (OneD, 1, opacity static at 0) | L | O | H | H | B | H | A | A | B | B |
| Text selector: End (OneD, 1, opacity static at 0) | L | O | H | H | B | H | A | A | B | B |
| Text selector: Offset (OneD, 1, opacity static at 0) | L | O | H | H | B | H | A | A | B | B |
| Stroke Width: stroke(n).width (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| COLOR Stroke: stroke(n).color (COLOR, 1) | L | O | H | B | B | H | A | A | B | B |
| Dash Offset: stroke(n).dashOffset (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Dash 1: IR key, p16 k (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Gap 1: IR key, p16 k (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Fill Opacity: fill(n).opacity (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Gradient Start: gradient(n).start on a fill, p16 m (TwoD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Gradient End: gradient(n).end on a fill (TwoD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Gradient Opacity: gradient(n).opacity on a fill (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Gradient Stroke Start: gradient(n).start on a stroke (TwoD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Gradient Stroke End: gradient(n).end on a stroke (TwoD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Gradient Stroke Opacity: gradient(n).opacity on a stroke (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Rect Roundness: rect(n).roundness (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Trim Start: trim.start (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Trim End: trim.end (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Trim Offset: trim.offset (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Group Opacity: a shape layer's opacity, P2-28 (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Animator Opacity: text.opacity (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Animator Rotation: text.rotation (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Shadow Color: effect('Drop Shadow').color (COLOR, 1) | L | O | H | B | B | H | A | A | B | B |
| Shadow Direction: effect('Drop Shadow').direction (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Shadow Distance: effect('Drop Shadow').distance (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Shadow Softness: effect('Drop Shadow').softness (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Blur Blurriness: effect('Gaussian Blur').blurriness (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Effect Fill Color: effect('Fill').color (COLOR, 1) | L | O | H | B | B | H | A | A | B | B |
| Effect Fill Opacity: effect('Fill').opacity (OneD 0..1, 1) | L | O | H | H | B | H | A | A | B | B |
| Tint Black: effect('Tint').black (COLOR, 1) | L | O | H | B | B | H | A | A | B | B |
| Tint White: effect('Tint').white (COLOR, 1) | L | O | H | B | B | H | A | A | B | B |
| Tint Amount: effect('Tint').amount (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Tile Center: effect('Motion Tile').tileCenter (TwoD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Tile Width: effect('Motion Tile').tileWidth (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Tile Height: effect('Motion Tile').tileHeight (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Tile Output Width: effect('Motion Tile').outputWidth (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Tile Output Height: effect('Motion Tile').outputHeight (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Raw Scalar: a raw effect's param, Gaussian Blur 2 Blurriness (OneD, 1) | L | O | H | H | B | H | A | A | B | B |
| Raw Point: a raw effect's param, Motion Tile Tile Center (TwoD_SPATIAL, 1) | L | O | H | B | B | H | A | A | B | B |
| Raw Color: a raw effect's param, Fill Color, RGBA (COLOR, 1) | L | O | H | B | B | H | A | A | B | B |
| TEXT_DOCUMENT (hold only) | n | O | n | n | n | n | n | n | n | n |

A column stands for its whole family: every Penner row runs on 1D, and the 8-row spread below on the rest. Penner cubic spread: `inSine`, `outQuint`, `inOutCubic`, `inExpo`, `outExpo`, `inCirc`, `outCirc` (both clamp), `inOutQuart`. Back: all three. The rows from Stroke Width down are short rows, added 2026-10-31 so that every kind of key the API can write has been through a build: each runs one cell of each column, `inOutCubic`, `outBack` and `outBounce` for the families, because a short row proves one more property takes every route and the curves stay the long rows' to prove. `test/motion/ease-matrix.test.ts` holds this table against its own and checks that each short row keys the leaf it names.

What the API can write with no row of its own, and why:

| Handle or kind | Why no row |
|---|---|
| `position.x`, `position.y` | Separated Position |
| `scale.abs()` | Scale, the same leaf |
| `path(n).morphTo` | the Morph row below, a SHAPE track |
| `rect(n).size`, `.radii`, `.smoothing` on a squircle | SHAPE keys on the path (P2-35), the SHAPE Path row's kind; the generator writes IR directly and does not run `squirclePath`; `test/motion/api.test.ts` carries the regeneration |
| `text.doc` | TEXT_DOCUMENT |
| `.marker()`, `cue()` | not key tracks |

What the API cannot write, so no row: `stroke(n).opacity`, a gradient's Highlight Length and Angle, a gradient stroke's width and dashes, an ellipse, a polystar, Round Corners, Offset Paths, a Repeater, a group's position, scale, rotation, anchor and skew past the one Spatial Group Position row, and every mask field have no verb (`comp.add.shape` takes IR items, so a script can hand it a keyed item, which is the IR and not a handle; a keyed Lottie import reaches them too, and that is Phase 3's). `gradient(n).colors` is `GRADIENT_ANIM_REJECTED`, `style(...)` is `STYLE_ANIM_REJECTED` (P2-12), and `effect('Set Matte')` has nothing a key can drive. Text animator Fill Color has a row and no handle, as it did: the emitter writes it, and the Lottie import reaches it.

Extra rows that are not eases:

| Row | Setup | Compared |
|---|---|---|
| Roving | 3-key Position, `ae.roving: true` on the middle key | `roving`, first and last `t`, `rovingTimes` |
| Hold, both sides | key with `hold: true`, next key HOLD in | interp, `v` at both |
| One-sided hold: BEZIER in, HOLD out | 3 keys, cubic into key 2, `hold` on key 2 | key 2 interp, in ease bit tier. Measured p16 c |
| One-sided hold: HOLD in, BEZIER out | the key after a hold, cubic out | same |
| LINEAR in, BEZIER out | 3 keys | key 2 reads BEZIER both sides (compile names it, 6.5 step 6) |
| Asymmetric flags | `temporalContinuous: true`, `spatialContinuous: true` | flags |
| Zero-delta dimension | Scale `[100, 50]` to `[100, 100]` with a cubic | bit tier on both, handle on y only, x listed as skipped |
| Selector Words | Start keyed, End static 80, Based On words, opacity static 0 | the keys, and the statics through the `static` rows (L-22) |
| Baked spring | the example's Fab spring, 2D | count, `v`, LINEAR, `baked` kept in the snapshot, marker |
| Smooth bake | `every: 2, smooth: true` | `temporalAutoBezier`, speed readback |

## 5. The section 7 fixture

`test/fixtures/ir/build-motion-example.ts` writes `test/fixtures/ir/motion-example.aeir.json` from a REST-shaped Figma tree through the real `importFigma` and planner. `--check` compares, ignoring the `calibration.json` hash. Regenerate with:

```
node --experimental-strip-types --no-warnings test/fixtures/ir/build-motion-example.ts
```

| Selector | Layer | Notes |
|---|---|---|
| `comp` | `Home` 400 x 800, 30 fps, 90 frames | `comp.duration('2s')` cuts it to 60 |
| `Card` | `fig:12:30`, `▽ Card` guide, `figmaName` Card | `» Card bg` (`fill(0)`), `» Card stroke` (`stroke(0)`, IR width 2, so `hold(10, 4)` is a real step) |
| `Card/List/Item *` | `fig:12:34` to `12:37`, under `▽ List` `fig:12:33` | Figma order Item 1 first |
| `:text` within card | `Card title`, `Card price` | Inter, unresolved on purpose, so the document is the same on every machine |
| `#12:50` | `fig:12:50` `Hero` | shape |
| `Fab` | `fig:12:40` | ellipse, center [348, 748] |
| `Menu` | `fig:12:20` | one contour, 12 vertices, position [28, 32], anchor [12, 9] |
| `Close` | `fig:12:21` | one contour, 8 vertices, same winding, same center, hidden |
| `Spinner:precomp` | `fig:12:60` | component precomp, nested comp `Spinner` with 2 layers. `Spinner dot` pivots on the ring's center and turns 0 to 360 over nested frames 0 to 30 (`keySpinnerDot`), the range the example's remap plays, so inOutSine shows on a frame: half a turn at comp frame 30. The only keyed track of the scene |
| `Header` | `fig:12:10`, `▽ Header` guide | `Header bar`, `Header title` |

`test/motion/example.ts` is section 7 verbatim and `example.js` is the same bytes. `test/motion/fixture.test.ts` pins all of this.

## 6. Partition

Nobody edits a file outside their row. Each module writes `docs/dev-notes/phase2-codes-<module>.md` and `phase2-requests-<module>.md`. "May rely on" is what exists now, or what the skeleton's signature promises.

| Module | Owns | May rely on |
|---|---|---|
| **motion-api** | `src/motion/{api,run,loader,helpers,selectors,ls,layers}.ts` plus any new `src/motion/handles/*.ts`, `src/cli/ls.ts`, `src/cli/ls.test.ts`, `test/motion/{loader,selectors,api,layers,ls,timing}.test.ts` | the signatures of `keys.ts`, `morph.ts`, `ease.ts`, `finish.ts`; `shared`, `typed-map`, `track-info`; the fixture |
| **motion-compile** | `src/motion/{ease,spring,keys,morph,bake,compile,finish,penner}.ts`, `src/shared/{compile,ease,kinds,spring}.ts`, `test/motion/{ease,keys,spring,morph,bake,compile,finish}.test.ts` | `planIsolation` at stage motion as it is today, P2-16 arriving separately; `trackInfoOf` |
| **runtime-keys** | `runtime/src/builder/**` (new `62-animators.jsx` plus one call in `45-layer.jsx` after `text placement`), `runtime/dist/`, `probes/ae-26.5-macos/scripts/p16_motion.jsx` (written, **not run**), `test/runtime/**` | leaves and matchNames as they are; `BuildDoc` text layers carry `animators` with `ae` blocks |
| **build-motion** | `src/build/**` | P2-22 `from`, `trackInfoOf`; `authored` and `baked` on tracks. Switch `build.ts` `kindOf` to `trackInfoOf`, add the spring marker, read `source.from`, exercise animator leaves in `expected` |
| **export-fake** | `src/motion/check.ts`, `test/fake-ae/**`, `runtime/src/export/**`, `runtime/lib/**`, `test/motion/build-ease-matrix.ts`, `test/fixtures/ir/ease-matrix.aeir.json`, `test/motion/{check,ease-matrix}.test.ts` | `shared.compileAe`, `PENNER_CUBIC`, `buildAe`, `runBundle`. Do not wait for the motion API. Text animator rows wait on runtime-keys: skip them by name and say so |
| **lottie-render** | `src/lottie/**`, `src/render/**`, `docs/fidelity.json`, `docs/fidelity.md`, `test/backends/**` | the IR as `test/fixtures/ir/motion-example.aeir.json` plus hand-written keys |
| **plan-isolate** | `src/plan/**` | the fixture; P2-16 and its test on an interleaved stack; existing import goldens must not move |
| **wire** | `src/cli/{commands,handlers,motion,build,evidence}.ts`, `docs/commands.md`, `docs/report-codes.md`, `test/motion/exit.test.ts`, the merge of every `phase2-codes-*.md` and `phase2-requests-*.md`, folding the rulings into `docs/ARCHITECTURE.md` | everything above, last |

`runtime/dist/` is rebuilt by whoever changes the runtime, with `node scripts/build-runtime.mjs`; it is generated from sources, so the last run wins and wire rebuilds at the end. `src/ir/types.ts`: additive only, re-read before editing, regenerate the schemas. `run.schema.json` changes on any edit because its definition names hold byte offsets; that diff is expected.

## 7. For the live stage

`probes/ae-26.5-macos/scripts/p16_motion.jsx`, written by runtime-keys, run on 2026-10-31 with p17 to p20 behind it: `probes/ae-26.5-macos/REPORT.md` section 15 holds the answers, rulings L-1 to L-8 in section 2 what they changed. Each item names the ruling it settled.

| Item | Question | Settles |
|---|---|---|
| a | `String(1/3)`; `(1/3).toPrecision(17)` exists and what it prints; a 17-digit literal parsed back equal | P2-3 |
| b | Set speed 8.333333333333334 and influence 33.33, read both with no `r3`: double or float32 | P2-3 |
| c | BEZIER in, HOLD out, and the reverse: does `setInterpolationTypeAtKey` keep the ease | 6.5 step 5, the matrix |
| d | Negative COLOR speed, negative speed on Scale: stored or clamped | P2-8 |
| e | `setValuesAtTimes` at exactly the comp duration, on a transform and on a time remap | P2-21 |
| f | Add an animator, key Tracking Amount, Position 3D, Scale 3D, Fill Color, Percent Start; Units 2 then an Index write; is the hidden triple writable | P2-25 |
| g | `setTemporalAutoBezierAtKey` after an ease: what speed reads back | P2-24 |
| h | Eases on a roving key after the re-time | P2-33 |
| i | The first live run of `aeb-export.jsx`, and folder creation time at 600 folders and at the 512 KB cap | P2-2, P2-26 |

## 8. New report codes, by owner

Rows go in each owner's `phase2-codes-<module>.md`.

- **motion-api:** `MOTION_TS_UNSUPPORTED`, `MOTION_SCRIPT_INVALID`, `MOTION_COMP_NOT_FOUND`, `MOTION_CONSOLE`, `MOTION_FRAME_NOT_INTEGER`, `MOTION_RELATIVE_UNSUPPORTED`, `MOTION_DUR_REQUIRED`, `MOTION_EASE_IGNORED`, `MOTION_COLOR_INVALID`, `MOTION_KEY_PAST_END`, `MOTION_ANIMATED_ANCESTOR`, `MOTION_RESCALE_REFUSED`, `SELECTOR_SYNTAX`, `SELECTOR_NO_MATCH`, `SELECTOR_AMBIGUOUS`, `PROPERTY_NOT_ANIMATABLE`, `STYLE_ANIM_REJECTED`, `HUMAN_TRACK`, `PARENT_REBASE_ANIMATED`, `PARENT_REBASE_KEYED`, `COMP_CUT`, `TRIM_DIRECTION_UNNORMALIZED`, `ISOLATE_STROKE_DEFERRED`; stage `motion` added to `MOTION_IMPORT_REJECTED`, `TIME_ROUNDED`, `GRADIENT_ANIM_REJECTED`.
- **motion-compile:** `MOTION_LINT_FAILED`, `MOTION_SPRING_DUR`, `EASE_BAKED`, `EASE_HANDLE_CLAMPED`, `MORPH_SUBPATH_MISMATCH`, `SQUIRCLE_REGEN`, `UNBAKE_NO_PROVENANCE`; stage `motion` added to `SPRING_SETTLED`, `SPRING_CLIPPED`, `SPRING_PRESET_UNVERIFIED`.
- **runtime-keys:** `TEXT_ANIMATOR_FAILED`.
- **plan-isolate:** `ISOLATE_INTERLEAVED`.
- **wire:** `EASE_ROUNDTRIP_OK`, `EASE_ROUNDTRIP_FAILED`.
