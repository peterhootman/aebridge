# Runtime ES3 exceptions

Everything under `runtime/` is hand-written ECMAScript 3 for After Effects ExtendScript (ARCHITECTURE.md
sections 6.2 and 6.9). This file lists what those rules force the code to do in an unusual way, so a reviewer
can tell a deliberate oddity from a mistake. `node scripts/es3-gate.mjs runtime` and `npx eslint runtime` are
the enforced checks.

## Version-gated members are reached by bracket access, behind a caps check and a typeof guard

Section 6.9 asks that every member that exists only on newer versions be reached through the `caps` shim with
bracket access, never as a plain member expression a type checker would accept against the newest
`types-for-adobe`. The runtime does this for:

| Member | Floor | Where |
|---|---|---|
| `TextDocument['characterRange']` | 24.3 | 60-text (run pass), export 50-text (run scan) |
| `TextDocument['fontCapsOption']`, `['spaceAfter']`, `['spaceBefore']` | 24.0 | 60-text, export 50-text |
| `TextDocument['boxVerticalAlignment']`, `['boxFirstBaselineAlignmentMinimum']`, `['boxAutoFitPolicy']` | 24.6 | 60-text, export 50-text |
| `app.fonts['freezeSyncSubstitutedFonts']` | 24.6 | 60-text, 95-finalize |
| `app.fonts.getFontsByPostScriptName` (typeof guard) | 24.0 | 60-text |
| `AVLayer['setTrackMatte']` | 23.0 | 85-mattes |
| `AVLayer['trackMatteLayer']` | 23.0 | export 20-walk |
| `app.project['usedFonts']` | 24.5 | 95-finalize |
| `TextDocument['fontObject']` | 24.0 | export 50-text |

`caps` (10-caps) compares major and minor as integers, so a future 24.10 is never read as 24.1.

## Enums are looked up by name, not referenced as identifiers

`BoxVerticalAlignment`, `BoxAutoFitPolicy` and `FontCapsOption` do not exist on older versions, and a bare
reference to a missing global throws a ReferenceError at the point of use. The runtime therefore reads every
enum through `AEB.enumObject(name)` / `AEB.enumValue(name, member)` (builder) and `AEB.X.global(name)`
(exporter): `$.global[name]` first, then a guarded `eval(name)` for host enums that are identifiers but not
properties of `$.global`, and `null` when neither exists. The same path is used for enums every version has
(`ParagraphJustification`, `KeyframeInterpolationType`, `PropertyValueType`, `PropertyType`, `BlendingMode`,
`MaskMode`, `TrackMatteType`, `AlphaMode`, `ImportAsType`) so there is one rule, and so ESLint's `no-undef` (whose ExtendScript allowlist has
`BoxTextVerticalAlignment`, not `BoxVerticalAlignment`) never needs an exception. The exporter turns enum values
back into names by comparing against fixed member lists (`AEB.X.ENUMS`), because AE enum objects are not
reliably enumerable.

## Reserved words as property names

ES3 forbids reserved words, including the future-reserved `protected`, after a dot or as an unquoted key. The IR
`Marker.protected` field is read as `mk['protected']` (40-project) and written as `rec['protected']` (export
20-walk); the calibration table's `default` entry is read as `table['default']`. Chunks emitted by the build
quote every key, so `{ "protected": true }` is legal in the payload.

## Mandatory catch bindings

ES3 has no optional catch binding, so many `catch (e)` parameters are deliberately unused (a probe that may
fail on an older version, a palette that may not draw). Every runtime file starts with
`/* eslint no-unused-vars: ["warn", { "args": "none", "caughtErrors": "none" }] */` to keep the lint output
clean without touching the root `eslint.config.js`.

## No recursion anywhere

The engine overruns its stack at 479 frames (measured, p08), so every walk keeps an explicit stack:
`AEB.stringify` (lib/aeb-stringify.jsx), the shape-contents builder (50-shape), the exporter's property walk
(export 30-props), its array copy (`AEB.X.copy`) and its run scan (export 50-text). `AEB.copyArray` in the
builder copies exactly two levels instead of recursing, and the evidence chunker retries its escape fallback
through a second function instead of calling itself.

## Chunks and configs are evaluated inside a function

There is no JSON parser. Payload chunks (`var AEB_DATA_NN = {...};`) and the exporter config
(`var AEB_EXPORT = {...};`) are object literals, evaluated with a direct `eval(text)` inside a function and then
read back with `eval(varName)` (the name is matched by a regular expression first). The declared variable stays
in that function's scope, so nothing leaks into the engine's globals, which AE keeps alive between script runs.

## Libraries are loaded with $.evalFile after an existence check

The exporter (and the builder, when the entry script did not `#include` them) loads `lib/aeb-stringify.jsx` and
`lib/aeb-evidence.jsx` with `$.evalFile` after checking that the file exists, instead of `#include`: a missing
`#include` target is reported by AE as a modal before any statement runs, which no script can suppress
(launcher requirements, probes/ae-26.5-macos/REPORT.md). The lib files only assign to the global `AEB`, so they
behave the same at global and at function scope.

## Arrays are recognised with Object.prototype.toString

`Array.isArray` is ES5. `AEB.isArray` and `AEB.X.isArray` use `Object.prototype.toString.call(v) ===
'[object Array]'`, which also works across engine boundaries (the Node test harness runs the code in a
`node:vm` context with its own `Array`).

## The shim is shipped but not used

`lib/es3-shim.jsx` (MIT, from extendscript-es5-shim) defines `indexOf`, `forEach`, `map`, `filter`,
`Object.keys` and `String.prototype.trim` when missing, because section 6.1 lists it in the bundle. The
runtime and exporter never call those methods (the ES3 gate rejects them outside `lib/`), and the tests load
the runtime without the shim to prove it. The shim's own definitions need an
`eslint-disable es-x/...` line, since the ES3 rules forbid the very methods it defines. ES3 cannot make them
non-enumerable, so nothing in aebridge iterates an array with `for-in`.

## Tables copied into the runtime

The runtime cannot read `src/ir/enums.json` or `src/ae/matchnames.json` at run time (section 6.1). It carries
small copies: the `ADBE Vector Blend Mode` integers by blending-mode name (`AEB.VECTOR_BLEND`, from
`enums.json` `blendingMode`), the item, effect, layer-style and transform matchName lists of 50-shape and
90-effects (`AEB.SHAPE_ITEMS`, `AEB.GROUP_TRANSFORM_PROPS`, `AEB.REPEATER_TRANSFORM_PROPS`, `AEB.EFFECTS`,
`AEB.STYLE_PARAMS`) and the layer-style command order (`AEB.STYLE_ORDER`, 47-select). `test/runtime/tables.test.ts`
checks each entry against `src/ae/typed-map.ts`, `enums.json` and the build's `LAYER_STYLE_ORDER`, and the test
harness builds its property trees from `matchnames.json`, so a matchName the runtime uses that the table lacks fails
the tests.

## No modal alert by default

Section 6.2 lists a final `alert` in `20-log`. A modal alert blocks `aeb ae run`, whose osascript call can
neither dismiss it nor return until it is dismissed, so the runtime shows the summary in the non-modal report
palette and calls `alert` only when `AEB_MANIFEST.options.finalAlert === true`.

## What the CI type check does not cover

Section 6.9 also names `tsc --noEmit` (checkJs) against `types-for-adobe` for `runtime/**`. The root
`tsconfig.json` excludes `runtime/**`, and `.jsx` sources are not type-checked as JavaScript by it, so that
gate is not active; the bracket-access list above is the manual record it would have enforced.

## Menu commands are verified by readback, never trusted

`app.executeCommand` returns nothing and acts on the active item, while the runtime builds with the comp closed
(section 6.6). 47-select therefore wraps every command in `AEB.runCommand`: the command, a readback function (the
selection is empty for Deselect All, the style group reads `enabled === true` for 9000..9008), and on a failed readback
one `comp.openInViewer()` and a retry; the outcome goes to `run.json.commands`. Selections are made by assigning
`selected` on a layer or a property and checked through `comp.selectedLayers` and `comp.selectedProperties`, which
every supported version has. `layer.applyPreset` is judged only by the two measured failure signatures (p02), never by
its return value.

## Footage and solids are imported through enum lookups and URI-form paths

70-footage builds `new ImportOptions(file)` with the bundle File from `AEB.childFile` (URI form, contained in the
bundle), sets `importAs` only after `canImportAs`, and sets `mainSource.alphaMode` inside try/catch because a source
without an alpha channel may refuse it. A solid's item is reached as `layer.source` right after `addSolid`, the one
moment the runtime knows which item AE just made.

