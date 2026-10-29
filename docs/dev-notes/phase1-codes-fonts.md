# Phase 1 report codes: fonts (src/fonts)

Rows for docs/report-codes.md. Every code below is emitted by src/fonts/doctor.ts (stage `fonts`) or
src/fonts/render.ts (stage `render`, FONT_FILE_MISSING only).

## New rows

| Code | Level | Stage | Meaning | What to do |
|---|---|---|---|---|
| `FONT_RESOLVED` | info | fonts | One line per font of the document: the match stage (`ps`, `family-style`, `normalized`, `weight`, `variable`), the file and face, the PostScript name After Effects is asked for and the ordered TN5902 candidates; `data.layers` lists the text layers using it. Advisory: the runtime's font cascade runs anyway | Nothing; read the stage when a face looks wrong in the preview or in AE |
| `FONT_MATCH_APPROXIMATE` | warn | fonts | No installed face has the requested weight, italic or width; the nearest face of the family by the CSS weight order is used (`data.approximate` names what differs) | Install the exact face, or accept the nearest one |
| `FONT_VARIABLE_INSTANCE` | info | fonts | The font resolves to an instance of an installed variable font; After Effects has to mint the instance from the candidates (fvar PostScript name, TN5902 named and arbitrary names) | Nothing; if AE substitutes it, install a static face of that weight |
| `FONT_FILE_MISSING` | warn | fonts, render | The IR names a resolved font file this machine does not have (the IR was made on another machine): the doctor matched the font again here, the preview draws the vendored fallback | Re-run the import on this machine, or install the font |
| `FONT_METRICS_CHANGED` | warn | fonts | The resolved file's hhea metrics differ from those recorded in the IR (the font was updated since the import), so the predicted baselines used the old metrics | Re-run the import so the baselines come from the installed file |
| `FONT_FOUND_IN_AE` | info | fonts | run.json says After Effects found a font that this machine's index did not (an Adobe Fonts face synced only on the AE machine, a font AE ships itself); the preview drew the fallback face, so preview and AE differ | Install the font where the preview runs for a matching preview |
| `FONT_STATUS_UNKNOWN` | info | fonts | The run was on After Effects below 24.0, which reports no font status (no `app.fonts`), so substitution cannot be read back | Check the fonts by eye in AE |

## Change to an existing row

`FONT_SUBSTITUTED` (today: warn, stages `evidence, evidence (run.json)`) is now also emitted by the doctor. Suggested row:

| `FONT_SUBSTITUTED` | warn | fonts, evidence, evidence (run.json) | (fonts) the font is not installed on this machine: the preview draws the vendored Inter or Roboto face nearest in weight and italic, and After Effects substitutes it unless it has one of the candidates; or run.json / the project's missingOrSubstituted list says AE substituted or did not find it. (evidence) a text layer's font status is substitute or missing in the run | Install the font on the machine that runs After Effects (for Inter and Roboto the vendored file named in the message works) or accept the substitution; `aeb fonts doctor` lists the candidates |
