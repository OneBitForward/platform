# Fonts

Products self-host their fonts. No page may request fonts from a third-party server at run time, and the validator reports it if one does (`remote-font`).

This folder holds the font files the design system ships, exactly as the official upstream releases publish them: not converted, not subset. The build copies them to `dist/fonts/` and generates the stylesheets that declare them.

## What ships

| Family | Used for | Files | Axes | Bytes |
| --- | --- | --- | --- | --- |
| Inter 4.1 | Interface and body text in every character | `inter-variable.woff2`, `inter-variable-italic.woff2` | `wght` 100–900, `opsz` 14–32 | 352,240 and 387,976 |
| Fraunces 1.000 | Headings in the editorial character | `fraunces-variable.woff2`, `fraunces-variable-italic.woff2` | `wght` 100–900, `opsz` 9–144, `SOFT` 0–100, `WONK` 0–1 | 195,068 and 235,736 |
| Plus Jakarta Sans | Headings in the soft character | not bundled yet | | |

All are variable fonts in WOFF2 format. Upstream names them differently (`InterVariable.woff2`, `Fraunces[SOFT,WONK,opsz,wght].woff2`); the files here are renamed only, byte for byte the same.

The stylesheets declare only the standard axes: `font-weight` gets the full `wght` range and `font-style` is `normal` or `italic`. The browser sets `opsz` from the font size by itself (`font-optical-sizing: auto`). `SOFT` and `WONK` stay at the upstream defaults (`SOFT` 0, `WONK` 1).

Plus Jakarta Sans is not here because its upstream (release 2.7.1 and the tagged repository) publishes only TrueType variable fonts, and no trusted converter is installed. Until the Product Director decides, soft headings use the fallback stack (`Avenir Next`, `Nunito Sans`, `Segoe UI`, the system font). `fonts-soft.css` already exists and loads Inter, so soft products need no change when the family arrives.

## Licences

Each family is under the SIL Open Font License 1.1. The licence text is copied verbatim from upstream: `OFL-Inter.txt` (upstream `LICENSE.txt`) and `OFL-Fraunces.txt` (upstream `OFL.txt`). The build copies them to `dist/fonts/`; ship them with the font files. Neither licence declares a Reserved Font Name, and the files are unmodified, so the family names may be used as they are.

## Where the files come from

[`SOURCES.json`](SOURCES.json) records, for every file, the upstream repository, release tag, commit, release asset and its sha256, the path inside the asset, the sha256 of the upstream file and of the shipped file (the same, because nothing is changed), the licence file and the retrieval date. The build refuses a font file whose hash is not recorded there, and a test checks every hash.

The files were fetched with `gh release download` from the official repositories named in each family's licence (`github.com/rsms/inter`, `github.com/undercasetype/Fraunces`), never from a font CDN. To update a family, download its new official release the same way, replace the file, update `SOURCES.json` and run the build.

## Stylesheets

The build writes four stylesheets next to `design-system.css`. None is included in `design-system.css`, so a product downloads only what its character uses:

| Stylesheet | Families | For |
| --- | --- | --- |
| `fonts-inter.css` | Inter | `crisp` |
| `fonts-soft.css` | Inter (Plus Jakarta Sans when it ships) | `soft` |
| `fonts-editorial.css` | Inter, Fraunces | `editorial` |
| `fonts.css` | every bundled family | pages that show every character, such as the gallery |

Each `@font-face` uses `url("fonts/<file>.woff2") format("woff2")` relative to the stylesheet, `font-display: swap` and the file's weight range. There is no `unicode-range` because nothing is subset.

A browser downloads a face only when text uses it. Typical download per character, without italics: crisp and soft 352,240 bytes (Inter); editorial 547,308 bytes (Inter and Fraunces). Italic text adds 387,976 bytes (Inter italic) or 235,736 bytes (Fraunces italic).

## Less layout shift

Each stylesheet also declares a local fallback face with `size-adjust`, `ascent-override`, `descent-override` and `line-gap-override`, so the text keeps nearly the same size and line breaks while the web font loads:

- `Inter Fallback`: Arial (or the metric-compatible Arimo or Liberation Sans), scaled to Inter.
- `Fraunces Fallback`: Georgia (or the metric-compatible Gelasio), scaled to Fraunces.

The font tokens list these straight after the web font. Without a fonts stylesheet the names are unknown and the system fonts are used.

The numbers come from the font files. `scripts/font-metrics.mjs` reads the `head`, `hhea`, `OS/2`, `hmtx` and `cmap` tables with Node built-ins only (Brotli from `node:zlib` for WOFF2) and changes nothing. `fallbacks.json` holds the inputs that are not in this folder:

- the metrics of Arial and Georgia, read from the system font files with `node scripts/font-metrics.mjs --record Arial=<path> Georgia=<path>` (only numbers are stored);
- the average character width of each family at the size and weight it is mostly used at: Inter at its default instance (weight 400, body text), and Fraunces interpolated from upstream's static instances at weight 500 and optical size 24 (an editorial `h2`), because the variable file's default instance is weight 900.

The build takes the vertical metrics from the shipped files and derives the overrides; a test recomputes them.

## Preload

Preload one file only, the face nearly every line uses:

```html
<link rel="preload" href="/design-system/fonts/inter-variable.woff2" as="font" type="font/woff2" crossorigin>
```

Keep `crossorigin` even on the same origin. Do not preload italics or heading faces. The agent guide (`dist/AGENT-GUIDE.md`, section Fonts) has the full serving instructions: file layout, MIME type `font/woff2`, `X-Content-Type-Options: nosniff` and the Content-Security-Policy (`default-src 'self'` is enough; a narrower policy needs `font-src 'self'`).
