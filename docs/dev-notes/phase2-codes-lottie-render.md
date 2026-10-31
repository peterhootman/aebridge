# Phase 2 report codes: lottie-render

New rows for `docs/report-codes.md`, for the wiring step to merge.

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `BACKEND_CHOSEN` | info | render | The backend a render ran on, its engine and why: the `auto` choice from the fidelity scan, a requested backend, or a fall-through (section 8). `manifest.json` carries the same reason | Nothing; read `fidelity.md` for what that backend cannot show |
| `EASE_DIMENSIONS_SAMPLED` | info | project | The dimensions of a keyed segment ease differently (a per-dimension ease on Scale or Size, or an `ae` block whose speeds differ per dimension). Skottie reads one ease per segment (measured), so the preview plays one linear key per frame there. After Effects gets the eases as written | Nothing; only the preview's Lottie is sampled |
| `RENDER_PAGE_ERROR` | warn | render | lottie-web threw on a frame in the browser backend's page, so that frame may be blank (lottie-web catches its own render errors and draws nothing) | Read the message; render that frame on `--backend canvaskit` to tell a lottie-web limit from a scene bug |

Amended rows:

| Code | Change |
|---|---|
| `IR_LOTTIE_UNSUPPORTED` | gains the feature `roving` at level warn: a roving key plays at its stored frame in the preview, After Effects assigns its time |
| `BACKEND_FALLBACK` | also fires on `auto` when the fidelity scan says the browser would show more of the scene and no browser is available |
| `TEXT_REFLOW_RISK` | now also covers lottie-web's own line breaks: the message names the engine that broke the extra line |
