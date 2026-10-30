# Vendored fonts: sources and checksums

Two OFL 1.1 families, committed so the preview never falls back to a renderer's own font lookup and the fonts
tests run offline (ARCHITECTURE sections 2 "Text preview", 4 fonts row, 8, 14). `src/fonts/vendor.ts` finds this
folder; `fallback(style)` picks a static face here by weight and italic for every unresolved font (Roboto for
Roboto-like families, Inter for everything else) and the doctor reports it as `FONT_SUBSTITUTED`. The license of
each family travels with it as `OFL.txt`. Roboto and the Inter variable fonts were fetched 2026-10-28, Inter 3.19 on
2026-10-30; every font file was checked for an sfnt magic number (`00 01 00 00`, or `OTTO` for the CFF faces of
Inter 3.19) before it was copied.

## Inter 3.19 (`inter/`), the build Figma uses

- Release: https://github.com/rsms/inter/releases/tag/v3.19
- Archive: https://github.com/rsms/inter/releases/download/v3.19/Inter-3.19.zip,
  22,187,206 bytes, sha256 `150ab6230d1762a57bebf35dfc04d606ff91598a31d785f7f100356ecdcc0032`
- Taken from the archive: the 18 static faces `Inter Desktop/Inter-*.otf` (CFF outlines; `Inter-V.ttf` and the
  `Inter Variable`, `Inter Hinted for Windows` and `Inter Web` folders were left out) and `LICENSE.txt`, saved as
  `OFL.txt`.
- Why this build: Figma's server-side Inter is 3.19, measured. Fontkit sets all 21 unrotated single-line text nodes
  of the UI Card, Feature Grid and Motion captures within 0.04 px of Figma's `absoluteRenderBounds` with these files,
  and up to 1.65 px off with 4.0 or 4.1 (`docs/research/figma-inter-build.md`, `probes/figma-inter-build/measure.ts`).
  A machine without Inter therefore previews with Figma's own outlines.
- Metrics (all faces, read from the files): upm 2816, hhea ascender 2728, descender -680, lineGap 0 (96.875 / 24.148
  px at 100 px), OS/2 capHeight 2048, xHeight 1536, name ID 5 `Version 3.019;git-0a5106e0b`; glyph "d" yMax 2048,
  yMin -32. Figma's own earlier measurement of `H` (72.727 px at 100 px) and of the descent of `d` (1.136 px) are
  these outlines exactly.
- Names: typographic family "Inter" with Figma's own style strings ("Semi Bold", "Extra Light"), so a Figma style
  matches at the `family-style` stage.

## Inter 4.1 variable fonts (`inter-variable-4.1/`), test fixtures only

- Release: https://github.com/rsms/inter/releases/tag/v4.1 (published 2024-11-16)
- Archive: https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip,
  33,707,794 bytes, sha256 `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`
- Taken from the archive: the two variable fonts `InterVariable.ttf` and `InterVariable-Italic.ttf` (axes `opsz`
  14..32 and `wght` 100..900, nine named instances each, with fvar PostScript names such as `InterVariable-SemiBold`),
  and `LICENSE.txt` saved as `OFL.txt` (its copyright line differs from 3.19's, so it stays beside these two files).
- Why they stay although the fallback moved to 3.19: the matcher's variable stage needs real `fvar` tables (scan,
  match, names and render tests, upright and italic, the named and the arbitrary instance), and the doctor's Inter 4.x
  flag needs a real 4.x file to read. Inter 3.19 is no substitute: its variable font has no `opsz` axis and no
  `InterVariable` naming, which is what these tests pin. They are in their own folder so that nobody installing
  `inter/` gets a 4.x face, and `fallback()` never picks them: it takes static faces only, and `scripts/build-dist.mjs`
  does not copy them into `dist/`. Do not install these on a machine that opens the After Effects project.
- Metrics (both fonts): upm 2048, hhea ascender 1984, descender -494, lineGap 0 (96.875 / 24.121 px at 100 px);
  glyph "d" yMax 1490.
- Names: family "Inter Variable", which the matcher folds into "Inter".

## Roboto 3.016 (`roboto/`)

- Release: https://github.com/googlefonts/roboto-3-classic/releases/tag/v3.016 (published 2026-06-17)
- Archive: https://github.com/googlefonts/roboto-3-classic/releases/download/v3.016/Roboto_v3.016.zip,
  29,162,959 bytes, sha256 `1653dbe12f248da8fb0b9920db7b9496cd677ed3981154f6f15285c8bd4e334f`
- Taken from the archive: the 12 static faces `hinted/static/Roboto-*.ttf` (Thin, Light, Regular, Medium, Bold,
  Black and their italics; the condensed faces and the variable font were left out). The hinted build is the one
  whose OS/2 typo and win values match Figma's Roboto (typo 1536 / -512 / 102, win 1946 / 512).
- License: the archive carries none; `OFL.txt` is the repository's
  https://raw.githubusercontent.com/googlefonts/roboto-3-classic/main/OFL.txt at commit
  `5166f3d07889bf7d3732fb72e09623d7e52f862b` (2026-06-17).
- Metrics (all faces): upm 2048, hhea ascender 1900, descender -500, lineGap 0 (92.773 / 24.414 px at 100 px);
  glyph "d" yMax 1536.

## sha256 of every committed file

| File | sha256 |
|---|---|
| `inter/Inter-Black.otf` | `d108d003dd5e5a692a586e25aec09f5643f8078613e53d6d5e7ae45e1adf2fb4` |
| `inter/Inter-BlackItalic.otf` | `fdd250fe1eadd2d48151f9e18d989840d308450486ec4a2e4e4fde4b0d435f6c` |
| `inter/Inter-Bold.otf` | `1e9dfd6a6e33ac63a8fe3b4ed7ae0df9eac2d0b25e444e8e7daef4ac77943fc1` |
| `inter/Inter-BoldItalic.otf` | `db4356b780ed61e0d0597a07566bef5bd7497d6f0edc2d88dbf8deaedaf1ace4` |
| `inter/Inter-ExtraBold.otf` | `158144ef2ad48baf0e45907951a00a1d3264f85c742ccfbc087e90d3d9288cfa` |
| `inter/Inter-ExtraBoldItalic.otf` | `6afee6b920d669c589b47fc2abbcad7d459f3d22f6c934c39c33105b39c238da` |
| `inter/Inter-ExtraLight.otf` | `a0f33dfec7784ebf09b19d4ea50ffa49e2595f880082351124aacf9ebfa48442` |
| `inter/Inter-ExtraLightItalic.otf` | `df1d6a77ed02425ec3456dfb488f05bba51e20d62dad2a92edf4ab7425247697` |
| `inter/Inter-Italic.otf` | `45ecfe6cbadfd4803de6214e02c336a95163a7703973bc8a5ce7ac2d174ecaf7` |
| `inter/Inter-Light.otf` | `e66f130fbadda71e297a9a78025e2f05e8d225ae9dfcea9f51f6570b68fdd905` |
| `inter/Inter-LightItalic.otf` | `9e9b0aa66832affca1f1bed090eb7b49236de1ac7b7e81f8c7c80864de49a974` |
| `inter/Inter-Medium.otf` | `99dab2bdcb613c4c8264000a94351d1227f74dc95a86d1249493aeee0c0179c4` |
| `inter/Inter-MediumItalic.otf` | `a0d825963fd0040dd3445c42bf769472dd0777b4e76323486caf72d955bb4723` |
| `inter/Inter-Regular.otf` | `a7e791e8f5a0fb02b65663f7fca73e1d1ca9543f772ad480cbd76f4e3fe3f8cc` |
| `inter/Inter-SemiBold.otf` | `8c1990b6012254ea2b487161697d107357dd0ee55811cfd91c8c11227bbef457` |
| `inter/Inter-SemiBoldItalic.otf` | `404251faffd4c55dfcb53007e7afb9d5c2891584c842165e35050345ab97744b` |
| `inter/Inter-Thin.otf` | `4d9bb6a256c5a9a4f3c7a7f5f27eb0f7e849a1ceee20638d44c9073b41a0b015` |
| `inter/Inter-ThinItalic.otf` | `e8ecee2030f42da7214c7d5dae3c9c29dfb5e728c7f14020b4ce813da6aff12d` |
| `inter/OFL.txt` | `4d7d9c95e7d7f2f0ebf76d5e0b344826b74e903a34028ee18ab54bb639e45906` |
| `inter-variable-4.1/InterVariable-Italic.ttf` | `d6f1f6a172d9e588438db9f986fd5cfad7b30f644374080a8a9d4d91e344586f` |
| `inter-variable-4.1/InterVariable.ttf` | `4989b125924991b90d05b2d16e0e388c48f7d5bb8b30539bbf9c755278d0ccaf` |
| `inter-variable-4.1/OFL.txt` | `262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a` |
| `roboto/OFL.txt` | `061402327a96aadb0bfb694a960ed289ecd38d383e396243831ab81feb109c41` |
| `roboto/Roboto-Black.ttf` | `2b36f1b69c9322876d431c66553f58392921cd87f99ffdaa39dd236de6ebafbf` |
| `roboto/Roboto-BlackItalic.ttf` | `936c5b6980de760691310f2eedd35c928e83d57df1a7bba26ced3eea054de9e2` |
| `roboto/Roboto-Bold.ttf` | `44f13e570a8b3fc42240abfcb3d72fe298f3dd6a25db0c78d0c2495dbd0e9121` |
| `roboto/Roboto-BoldItalic.ttf` | `64576192b69a55031a916cbf8b30b74d38093a1a1bcf6e38760b6b8c2126889b` |
| `roboto/Roboto-Italic.ttf` | `65e58214106ef45173620f4488006d80de2d666c773c4734148e1d41942cc72b` |
| `roboto/Roboto-Light.ttf` | `59123d9f5a81091626fb1b37c583510a85db1296ab794b48309aaad0410232ed` |
| `roboto/Roboto-LightItalic.ttf` | `49bb8fd70a37a7b9a58b3e666116ee2f26f2c8976ade7a640a9141a95e15a5bc` |
| `roboto/Roboto-Medium.ttf` | `80ce163ec5ecd91a883aa20e80d31dc74971b55cf658dd7c5e8d21f4e9fcb417` |
| `roboto/Roboto-MediumItalic.ttf` | `cad7a4aee696a7bd8072b0bca325f1c1572d8d924774b02ecd4a95e0f827e96f` |
| `roboto/Roboto-Regular.ttf` | `9f300202f482ad59f8b13bc3131a295744d14fd530fa3765a0a11ec87264d203` |
| `roboto/Roboto-Thin.ttf` | `80774c4135c66394697062591d563fe56103f71beed83611d3c2234e25f341fd` |
| `roboto/Roboto-ThinItalic.ttf` | `b11905af844907b80f3a27c7fb2bb99fd06e510aa53afc3cdbdd343bf90d82f7` |

`src/fonts/vendor.test.ts` recomputes these hashes and fails when a file changes or goes missing.
