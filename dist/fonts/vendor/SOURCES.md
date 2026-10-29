# Vendored fonts: sources and checksums

Two OFL 1.1 families, committed so the preview never falls back to a renderer's own font lookup and the fonts
tests run offline (ARCHITECTURE sections 2 "Text preview", 4 fonts row, 8, 14). `src/fonts/vendor.ts` finds this
folder; `fallback(style)` picks a face here by weight and italic for every unresolved font (Roboto for
Roboto-like families, Inter for everything else) and the doctor reports it as `FONT_SUBSTITUTED`. The license of
each family travels with it as `OFL.txt`. Fetched 2026-10-28; every font file was checked for an sfnt magic number
(`00 01 00 00`) before it was copied.

## Inter 4.1 (`inter/`)

- Release: https://github.com/rsms/inter/releases/tag/v4.1 (published 2024-11-16)
- Archive: https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip,
  33,707,794 bytes, sha256 `9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e`
- Taken from the archive: the 18 static faces `extras/ttf/Inter-*.ttf` (not the InterDisplay optical size), the two
  variable fonts `InterVariable.ttf` and `InterVariable-Italic.ttf` (axes `opsz` 14..32 and `wght` 100..900, nine
  named instances each, with fvar PostScript names such as `InterVariable-SemiBold`), and `LICENSE.txt` saved as
  `OFL.txt`.
- Metrics (all faces): upm 2048, hhea ascender 1984, descender -494, lineGap 0 (96.875 / 24.121 px at 100 px, the
  numbers Figma's own Inter gives in the followup-3 measurement); glyph "d" yMax 1490.
- Names: static faces carry Figma-style typographic names ("Inter" / "SemiBold"), so Figma's "Semi Bold" matches at
  the `normalized` stage; the variable fonts are family "Inter Variable", which the matcher folds into "Inter".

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
| `inter/Inter-Black.ttf` | `6342d3ea6dc088b43867f615e807d898adf100c93edb978b8e52c5eb71a264da` |
| `inter/Inter-BlackItalic.ttf` | `1737f7d5b391520e9adcc3ea8c730a0854fe6fdd9b9c93c4100c89beb215a931` |
| `inter/Inter-Bold.ttf` | `288316099b1e0a47a4716d159098005eef7c0066921f34e3200393dbdb01947f` |
| `inter/Inter-BoldItalic.ttf` | `948405a16cdc62701da5f4005ed068ca5f4d27061d98f7974ccfc37831d9581d` |
| `inter/Inter-ExtraBold.ttf` | `e6756ad5690b77606aa62249a7b420d9902d45cae4b0048a24911fd4324b0a22` |
| `inter/Inter-ExtraBoldItalic.ttf` | `31b58a00cb9e8d00cb936057285282310e81d2f834461264c543c96983af64a6` |
| `inter/Inter-ExtraLight.ttf` | `f3c7079d9eb4a799251a844acea9eb55f99094479306e2ac1bee875dd9f7ae80` |
| `inter/Inter-ExtraLightItalic.ttf` | `22fca887d9a9336e8a29601b19683947a57b53911c74e251c3657ee798635275` |
| `inter/Inter-Italic.ttf` | `bbc051dd204b5019a1aa0bc0ae2aa8a05ab13e7a3f979fa357631dc7feb6833a` |
| `inter/Inter-Light.ttf` | `164414f0aacbe98a7e64addc43f7b3bfd2e32f7b90e101feeab227f14c371bda` |
| `inter/Inter-LightItalic.ttf` | `c3f9efa776957eefaeac8a2991a990fd1bba6cb928dbaeab7abd0655f3a7693c` |
| `inter/Inter-Medium.ttf` | `97ad806f526e41546d46365bb3a393145f75b7b1568913db74549ad8b8dba872` |
| `inter/Inter-MediumItalic.ttf` | `51c2c8d7c36f7c26e6e2678b5c3069b329bde9a081154553b0f5bc2d4fc14075` |
| `inter/Inter-Regular.ttf` | `40d692fce188e4471e2b3cba937be967878f631ad3ebbbdcd587687c7ebe0c82` |
| `inter/Inter-SemiBold.ttf` | `78a843fade9d4612a5567302fb595b56976eb5fcebf4fea5a5912d638bafcde3` |
| `inter/Inter-SemiBoldItalic.ttf` | `eff2930c3d3b35d3fcf5f76252b6baef4c3e907d9d2fde1d16cf5d417f8deef4` |
| `inter/Inter-Thin.ttf` | `22453f995345e5618d539315a8501f4c74ca41d1898ce44e7d1b8206f0d097d4` |
| `inter/Inter-ThinItalic.ttf` | `d89ffb2849ef91246283de40a929f671b6e0c8ad1c235701f9362fb0406b4cce` |
| `inter/InterVariable-Italic.ttf` | `d6f1f6a172d9e588438db9f986fd5cfad7b30f644374080a8a9d4d91e344586f` |
| `inter/InterVariable.ttf` | `4989b125924991b90d05b2d16e0e388c48f7d5bb8b30539bbf9c755278d0ccaf` |
| `inter/OFL.txt` | `262481e844521b326f5ecd053e59b98c8b2da78c8ee1bdbb6e8174305e54935a` |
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
