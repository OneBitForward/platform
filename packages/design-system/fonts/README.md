# Fonts

Products self-host their fonts. No page may request fonts from a third-party server at run time.

The font files are not in the repository yet. Adding them is a follow-up. Until then the font tokens fall back to system fonts, so everything works and looks close.

## Expected files

Put these files in this folder. Use variable fonts in WOFF2 format. Each family is under the SIL Open Font License 1.1; keep its `OFL.txt` next to the files.

| Family | Used for | File | Weights |
| --- | --- | --- | --- |
| Inter | Interface text in every character | `inter-variable.woff2`, `inter-variable-italic.woff2` | 100–900 |
| Plus Jakarta Sans | Headings in the soft character | `plus-jakarta-sans-variable.woff2` | 200–800 |
| Fraunces | Headings in the editorial character | `fraunces-variable.woff2`, `fraunces-variable-italic.woff2` | 100–900 |

Subset to Latin and Latin Extended unless a product needs more.

## `@font-face` template

A product serves the files from its own origin and declares them once. Load only the families its character uses.

```css
@font-face {
  font-family: "Inter";
  src: url("/fonts/inter-variable.woff2") format("woff2");
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: "Plus Jakarta Sans";
  src: url("/fonts/plus-jakarta-sans-variable.woff2") format("woff2");
  font-weight: 200 800;
  font-style: normal;
  font-display: swap;
}

@font-face {
  font-family: "Fraunces";
  src: url("/fonts/fraunces-variable.woff2") format("woff2");
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}
```

Preload the interface font so text does not shift:

```html
<link rel="preload" href="/fonts/inter-variable.woff2" as="font" type="font/woff2" crossorigin>
```

The family names match `--ob-font-family-sans`, `--ob-font-family-rounded` and `--ob-font-family-serif`.
