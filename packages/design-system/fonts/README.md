# Fonts

Products self-host their fonts. No page may request fonts from a third-party server at run time, and the validator reports it if one does (`remote-font`).

This folder holds the font files the design system ships. Each one is made from an official upstream variable font by fonttools (`pyftsubset`), with pinned options recorded in `SOURCES.json`. `scripts/fonts-prepare.mjs` re-runs those options and gives the same bytes. The build copies the files to `dist/fonts/` and generates the stylesheets that declare them.

## What ships

Each face comes in two files: `latin` and `latin-ext`.

| Family | Used for | Styles | Axes | Upstream file |
| --- | --- | --- | --- | --- |
| Inter 4.1 | Interface and body text in every character | normal, italic | `wght` 100–900, `opsz` 14–32 | `InterVariable.ttf`, `InterVariable-Italic.ttf` |
| Plus Jakarta Sans 2.7.1 | Headings in the soft character | normal | `wght` 200–800 | `PlusJakartaSans[wght].ttf` |
| Fraunces 1.000 | Headings in the editorial character | normal, italic | `wght` 100–900, `opsz` 9–144, `SOFT` 0–100, `WONK` 0–1 | `Fraunces[SOFT,WONK,opsz,wght].ttf`, `Fraunces-Italic[SOFT,WONK,opsz,wght].ttf` |

Plus Jakarta Sans ships roman only. The design system never sets italic headings, and soft body text is Inter. If an `<em>` ever lands inside a soft heading, the browser slants the roman.

Sizes before (0.3.0 draft: the upstream web WOFF2 files, unchanged) and after (subset):

| Face | Before | `latin` | `latin-ext` |
| --- | ---: | ---: | ---: |
| Inter | 352,240 | 70,776 | 123,876 |
| Inter italic | 387,976 | 77,280 | 135,564 |
| Plus Jakarta Sans | not shipped | 27,856 | 21,972 |
| Fraunces | 195,068 | 125,696 | 102,532 |
| Fraunces italic | 235,736 | 156,088 | 127,048 |

All files together: 968,688 bytes. The four files before added up to 1,171,020 bytes, without Plus Jakarta Sans. The two Fraunces files together are larger than the single upstream file, because each file repeats the shared tables. A page downloads only the files its text needs, though, so this costs only on a page with latin-ext text.

Download for a Latin-only page, without italics: crisp 70,776 bytes (was 352,240), soft 98,632 (was 352,240, with fallback headings), editorial 196,472 (was 547,308). Italic text adds 77,280 bytes (Inter) or 156,088 bytes (Fraunces).

## Subsets

The subsets are defined once, in `components.manifest.json` (`fonts.subsets`). They are modelled on the widely used `latin` and `latin-ext` ranges and do not overlap, so an English page never downloads a `latin-ext` file:

- `latin`: Basic Latin and Latin-1 Supplement (`U+0000-00FF`), general punctuation (`U+2000-206F`: dashes, curly quotes, ellipsis, bullet), €, ™, the arrows ← ↑ → ↓, the minus sign and ≈ ≠ ≤ ≥, plus the few extra letters and marks common in Western text (ı, Œ, œ, ˆ, ˜). Enough for English, French, German, Spanish, Italian and Portuguese.
- `latin-ext`: Latin Extended-A and B, Latin Extended Additional and Extended-C/D, and the other currency signs. Romanian (ă, ș, ț, including the comma-below forms U+0218–021B, and the older cedilla forms ş, ţ; â and î are in `latin`), Polish, Czech, Hungarian, Turkish and other European languages.

Each `@font-face` carries its subset's `unicode-range`, so the browser picks the file per character. Kerning between two characters from different files is lost (for example a `latin-ext` letter next to a `latin` one), as with every split web font. Fraunces has no arrows upstream, so → in a Fraunces heading uses the fallback font.

### Adding a script later (Greek, Cyrillic)

1. Add a subset to `fonts.subsets` in the manifest, with a `unicode-range` that overlaps no other subset, for example `greek` with `U+0370-03FF`. The build refuses overlaps and badly formed ranges.
2. Add one face per style for that subset to each family (`fonts/<family>[-italic]-greek.woff2`), and a matching `files` entry in `SOURCES.json` (`file`, `upstream`).
3. Run the preparation (below). It writes the files and fills in the arguments, sizes and hashes.
4. Run the build and the tests. A family that lacks the script upstream (Fraunces has no Greek or Cyrillic) should not get a file for it. Leave that subset out of the family; the fallback stack covers those characters.

## Preparing the files

fonttools is a machine tool from the studio Brewfile (Homebrew), not an npm dependency. The preparation runs only on a maintainer's machine; `npm test` and CI do not need it.

1. Download the official releases into a scratch folder outside the repository, never from a font CDN: `gh release download v4.1 -R rsms/inter`, `gh release download 1.000 -R undercasetype/Fraunces`, `gh release download 2.7.1 -R tokotype/PlusJakartaSans`. Check each zip against `asset.sha256` in `SOURCES.json`.
2. Put the upstream files named in `SOURCES.json` (`upstream[].name`, found at `upstream[].path` in the zip) in one folder.
3. Run `node packages/design-system/scripts/fonts-prepare.mjs --upstream <that folder>`, then `npm run design-system:build`.

The script:

- refuses any fonttools other than 4.69.1 with brotli 1.2.1, because other versions give other bytes;
- checks every upstream file against its recorded size and sha256 before anything runs;
- starts `pyftsubset` without a shell, with a fixed environment (`SOURCE_DATE_EPOCH=0`, `PYTHONHASHSEED=0`, `LC_ALL=C`), in fresh temporary folders;
- runs every subset twice and fails unless the two runs are byte-identical;
- checks that each file maps exactly the code points the upstream font has in the subset's range;
- only then writes `fonts/<file>` and records the arguments, size, sha256 and code point fingerprint in `SOURCES.json`.

The pinned options are `--flavor=woff2`, an explicit `--unicodes`, `--layout-features=calt,case,ccmp,clig,cv11,kern,liga,locl,mark,mkmk,rlig,rvrn,ss01,tnum`, `--no-hinting`, `--name-IDs=*`, `--no-recalc-timestamp` and `--no-harfbuzz-repacker`. The features list holds the browser defaults plus what the design system uses: `tnum` for `tabular-nums`, and `cv11` and `ss01`, which `base.css` sets on `body`. Hinting is dropped, and almost nothing is lost. None of the upstream variable fonts has glyph instructions, `fpgm` or `cvt`. Only Fraunces and Plus Jakarta Sans carry a 7-byte `prep` (a dropout-control setting), and `--no-hinting` removes it. `gasp` is kept. Every name record is kept, including the copyright (name ID 0) and the licence and licence URL (13 and 14) the OFL requires. The axes and their defaults are unchanged, and so is the GSUB feature variation that drives Fraunces' `WONK` and `SOFT` substitutions.

## Where the files come from

[`SOURCES.json`](SOURCES.json) records, per family, the upstream repository, release tag, commit, release asset and its sha256, the licence file and its sha256. Per upstream file it records the path inside the asset, the size and the sha256. Per shipped file it records the upstream file, the subset, the exact `pyftsubset` arguments, the size, the sha256 and a fingerprint of the mapped code points. The pinned tool, options and environment are recorded once, under `tool`.

The build refuses a font file whose sha256 is not recorded there. CI-safe tests (`test/fonts-prepare.test.mjs`) check four things. The recorded arguments must equal what the script would run. Every file's axes must match upstream. Every file must map only its subset, exactly the recorded set, with the Romanian and Polish letters, €, – — “ ” ‘ ’, → and × where expected. The licence name records must be present.

## Licences

Each family is under the SIL Open Font License 1.1. The licence text is copied verbatim from upstream: `OFL-Inter.txt` (upstream `LICENSE.txt`), `OFL-PlusJakartaSans.txt` and `OFL-Fraunces.txt` (upstream `OFL.txt`). The build copies them to `dist/fonts/`; ship them with the font files. No licence declares a Reserved Font Name, so the subset files keep the family names. The OFL allows modified versions, including subsets, under the same licence.

## Stylesheets

The build writes four stylesheets next to `design-system.css`. None is included in `design-system.css`, so a product downloads only what its character uses:

| Stylesheet | Families | For |
| --- | --- | --- |
| `fonts-inter.css` | Inter | `crisp` |
| `fonts-soft.css` | Inter, Plus Jakarta Sans | `soft` |
| `fonts-editorial.css` | Inter, Fraunces | `editorial` |
| `fonts.css` | every bundled family | pages that show every character, such as the gallery |

Each `@font-face` uses `url("fonts/<file>.woff2") format("woff2")` relative to the stylesheet, `font-display: swap`, the file's weight range and its subset's `unicode-range`.

## Less layout shift

Each stylesheet also declares a local fallback face with `size-adjust`, `ascent-override`, `descent-override` and `line-gap-override`, so the text keeps nearly the same size and line breaks while the web font loads:

- `Inter Fallback`: Arial (or the metric-compatible Arimo or Liberation Sans), scaled to Inter.
- `Plus Jakarta Sans Fallback`: Arial (or Arimo or Liberation Sans), scaled to Plus Jakarta Sans.
- `Fraunces Fallback`: Georgia (or the metric-compatible Gelasio), scaled to Fraunces.

The font tokens list these straight after the web font. Without a fonts stylesheet the names are unknown and the system fonts are used.

The numbers come from the font files. `scripts/font-metrics.mjs` reads the `head`, `hhea`, `OS/2`, `hmtx` and `cmap` tables with Node built-ins only (Brotli from `node:zlib` for WOFF2) and changes nothing. Subsetting keeps the metrics and the advance widths. `fallbacks.json` holds the inputs that are not in this folder:

- the metrics of Arial and Georgia, read from the system font files with `node scripts/font-metrics.mjs --record Arial=<path> Georgia=<path>` (only numbers are stored);
- the average character width of each family at the size and weight it is mostly used at:
  - Inter at its default instance (weight 400, body text);
  - Plus Jakarta Sans from upstream's static Bold instance (weight 700, a soft heading);
  - Fraunces interpolated from upstream's static instances at weight 500 and optical size 24 (an editorial `h2`), because the variable file's default instance is weight 900.

The build takes the vertical metrics from the shipped `latin` files and derives the overrides; a test recomputes them.

## Preload

Preload one file only, the face nearly every line uses:

```html
<link rel="preload" href="/design-system/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
```

Keep `crossorigin` even on the same origin. Do not preload italics, heading faces or `latin-ext` files. The agent guide (`dist/AGENT-GUIDE.md`, section Fonts) has the full serving instructions: file layout, MIME type `font/woff2`, `X-Content-Type-Options: nosniff` and the Content-Security-Policy (`default-src 'self'` is enough; a narrower policy needs `font-src 'self'`).
