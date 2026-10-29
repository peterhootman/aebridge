# Phase 1 closeout: CI on Linux and Windows

GitHub Actions run 40803552970 (commit bced574) failed on all four legs. The Windows legs stopped at
`npm run docs:commands`, so their tests never ran; the Ubuntu legs failed `npm test` (9 tests on Node 24, 16 on Node
22.12). Below is every failure, its cause and its fix. Nothing was pushed: the fixes were verified on macOS (Node 25)
in an isolated copy of bced574 plus these changes, with `TMPDIR=/tmp` (the Linux temp root) and an empty `HOME` (no
user fonts, like a runner): typecheck, lint and the full suite pass (879 tests, 876 pass, 3 skip). The Windows test
suite has never run; the items under "Windows, not yet observed" are fixed from reading the code.

## Windows, both Node versions: docs:commands

- **Cause.** The runner checks out with `core.autocrlf=true`, so `docs/commands.md` arrived with CRLF and differed
  from the generated text at line 1. The same conversion would have broken every byte-for-byte comparison after it:
  the fake AE goldens, fixtures read line by line, and the `dist`/`runtime/dist`/`extract.plugin.js` rebuild check.
- **Fix.** A root `.gitattributes` (`* text=auto eol=lf`, binary formats marked binary). No committed text file holds
  a CR, so nothing is renormalized. `src/cli/check-docs.ts` also folds CRLF before comparing, for a Windows clone made
  before the attributes file existed.

## Ubuntu, both Node versions

1. **`src/ae/probe.test.ts`, "a synthetic PROBE: project ... is filed with its own app_version".** The probe's target
   folder takes its OS suffix from the platform it ran on (`25.1-linux` on the runner); the test expected `25.1-mac`.
   Fix: the test pins `deps: { platform: 'darwin' }`.
2. **Five fake AE goldens** (`phase0-26.5`, `p1-overflow-rounded-clip`, `p1-group-opacity`, `p1-shared-matte`,
   `p1-centre-text`, `timing-26.5`): `channel-folders` 8 against 9 and every later `item#N` one lower. The run
   channel's payload (run.json) carries the bundle's absolute path, so the number of 200-character channel folders
   followed the length of `os.tmpdir()` (`/var/folders/../T`, 49 characters, on macOS; `/tmp` on Linux). Fix:
   `goldenTmp(prefix)` in `test/fake-ae/test-helpers.ts` pads the temp root with one nested folder so its virtual
   path is always 120 characters (`GOLDEN_TMP_LENGTH`); the phase0, phase1-goldens and timing tests build under it.
   The committed goldens are unchanged (macOS produced them at the same folder count); verified with `TMPDIR=/tmp`.
3. **`test/figma/preview-integration.test.ts`, Feature Grid and Motion.** Both assume Inter is installed (it is in
   `~/Library/Fonts` on the dev Mac). A runner has none, so the import resolves the vendored Inter as `unresolved`,
   the preview masks that text as FONT_SUBSTITUTED, the window gate passes (render exits 0 instead of 1) and the body
   text has no geometry to check. Fix: after import and validate, the tests skip with the reason when a font of the
   frame is unresolved (`fontsMissing`). UI Card already passed without Inter and still runs.

## Ubuntu, Node 22.12 only (decision D3)

undici 8 needs Node 22.19 (`Promise.withResolvers`); 22.12 stays the floor for everything else.

4. **`src/cli/main.test.ts`, every command prints its help with exit 0.** `aeb figma fetch --help` exited 2 with
   NODE_TOO_OLD because the version gate ran before help. Fix in `src/cli/main.ts`: `-h`/`--help` skips the gate (help
   never reaches the network); `src/figma/rest-hardening.test.ts` now also checks help on Node 20.18.
5. **`src/cli/main.test.ts`, aeb doctor.** `doctor --figma` is a REST command. On a Node below 22.19 the test now
   asserts the NODE_TOO_OLD refusal, then runs `doctor --ae` and checks the rest of the report.
6. **`src/cli/phase1.test.ts`, aeb figma fetch needs a token.** Below 22.19 the fetch refuses (exit 2, NODE_TOO_OLD)
   before reading the token; the test asserts that and stops there.
7. **Real undici tests** (`rest-hardening.test.ts` redirect, `rest.test.ts` 407 NTLM proxy, both
   `test/doctor/mitm-proxy.test.ts` tests) skip below 22.19 with the reason. `UNDICI_SKIP` in `src/cli/test-util.ts`
   is the one switch (`nodeTooOldForFigma` of the running Node).

## Windows, not yet observed (fixed from reading the code)

8. **Displayed paths.** `display()` in `src/cli/paths.ts` (every `report: <path>` banner, the MCP instructions) now
   prints the working-directory-relative path with `/` on every platform, as `portable()` in the build already did.
   Tests match `report: work/report.md`, `loop/nodes-1.json` and similar; with `\` they would all fail.
9. **The ledger home in `src/cli/phase1.test.ts`.** `aebHome` reads USERPROFILE on Windows, not HOME, so the tests'
   `{ HOME }` env pointed the ledger at the runner's real profile. The env sets USERPROFILE too.
10. **`src/ae/launch.test.ts`, a parse error inside an included file.** The location is a native path; the regex
    accepts `lib\bad.jsx` as well as `lib/bad.jsx`.
11. **`src/canvaskit/load.bundle.test.ts`.** The vendor link is a junction on Windows (a directory symlink needs the
    create-symlink privilege).
12. **Chrome on a cold runner.** The browser backend tests (`src/render/render.test.ts`) pass `launchTimeoutMs: 30000`
    and the preview page test (`outputs.test.ts`) launches with 30 s instead of 10 s; the product default stays 5 s.
13. **Chrome profile removal.** On Windows Chrome's helpers hold the throwaway profile for a moment after `close()`
    resolves, and `rmSync` threw EBUSY/EPERM, which would fail a render that had succeeded. `src/render/backends/browser.ts`
    now retries the removal (`maxRetries: 10`) and leaves a profile it still cannot remove; the preview page test retries
    the same way.

Checked and left alone: launcher tests inject `platform` (darwin or win32) and the osascript test skips off macOS; the
font tests that need macOS faces skip off macOS; fake AE paths are virtual (`/c/...`) and the golden padding counts
virtual characters; `serve` resolves `..\` safely on Windows; the ledger and font cache already retry or tolerate
Windows rename failures; the es3-gate and the build scripts split on both separators and esbuild writes `/` in its
module comments.

## For the spec owner

- `dist/aeb.cjs` bundles `src/cli/main.ts`, `src/cli/paths.ts` and `src/render/backends/browser.ts`: run `npm run build`
  on the final tree before pushing, or the "dist and generated files are committed byte for byte" step fails.
- The CI matrix stays `22.12` and `24` (D3: 22.12 is the floor outside REST, and the REST tests run on 24). The
  `actions/checkout@v4` and `actions/setup-node@v4` Node 20 deprecation annotation is a warning, not a failure.
- If Windows still fails after this push, the likeliest remaining class is a test that compares a native path with a
  `/` literal outside the CLI banners (the audit grep is in this change's history: assertions holding `x/y` literals
  and regexes holding `\/`).
