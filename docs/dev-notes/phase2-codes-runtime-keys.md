# Phase 2 report codes from the runtime keys

New codes (emitted by `runtime/src/builder/62-animators.jsx` and `80-keys.jsx` into `run.json.warnings`):

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `EASE_SPEED_READBACK` | warn | evidence (run.json) | A BEZIER key's speed reads back different from the literal number written, by more than 1e-3 relative (reported once per property; times, types and influences matched). AE clamps a negative spatial speed (measured p04); whether it clamps a negative COLOR or Scale speed is unmeasured (p16 d). The layer stands | Read the row in `aeb motion verify`; a Back ease on that property may need the bake route of ruling P2-8 |
| `TEXT_ANIMATOR_FAILED` | error | evidence (run.json) | Building or keying a text animator failed (the step and AE's message are in the warning): the layer is marked failed in `run.json.layers[token].failed`, disabled, and gets an `AEB FAILED AT` marker; the other layers are built. Keying animator properties is unmeasured (p16 f) | Read the step; report it with the AE version |

Existing row whose meaning changes (replace the Meaning cell):

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `KEY_READBACK` | error | runtime (palette, run.json failure marker) | An AEB.error the runtime throws; its code prefixes the message the palette shows and EVIDENCE_LAYER_FAILED or BUILD_FAILED_AT carries: the keys read back differ from the keys written (count, time, roving, interpolation type, auto-Bezier flag, or an influence on either BEZIER side) | Report it with the AE version; the layer is marked failed |
