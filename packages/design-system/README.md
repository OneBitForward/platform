# OneBit Forward design system

One calm foundation for every product. Each product picks one accent colour and one character. Everything else is shared.

- **Foundation.** Neutral greys, a 4px spacing grid, a type scale, three elevation levels, short motion and four status colours. The same in every product.
- **Accent.** One colour per product. It is used only for the primary action, links, selection, the focus ring and the logo mark. There are eight: `ember` (company default), `blue`, `violet`, `teal`, `green`, `pink`, `amber` and `graphite`.
- **Character.** Changes shape and feel, never colour. `crisp` is compact with hairline borders. `soft` is roomier and rounder, with shadows instead of borders. `editorial` has serif headings, larger reading text and little chrome.

## The one line a product changes

A product sets its character and accent on its root element. Change this line to restyle the whole product.

```html
<html lang="en" data-character="crisp" data-accent="graphite">
```

Starting assignments:

| Product | Character | Accent |
| --- | --- | --- |
| Console | `crisp` | `graphite` |
| Reminders | `crisp` | `blue` |
| Meals | `soft` | `ember` |
| Content site | `editorial` | `teal` |

End users can never change the character or the accent.

## Light, dark and system

End users can choose light, dark or system. The default follows the system.

- Light values live on `:root`. Dark values apply under `prefers-color-scheme: dark`, unless the user chose light, and whenever `data-theme="dark"` is set.
- `theme.mjs` reads and saves the choice in localStorage and sets `data-theme` on `<html>`. "System" removes the attribute.
- Load `dist/theme-init.js` in `<head>`, before the stylesheet, so a saved choice never flashes the wrong mode. It is an external file, so it works under a strict Content-Security-Policy. An inline version and its CSP hash are in the agent guide.

```js
import { getThemePreference, setThemePreference } from '@onebitforward/design-system/theme';

setThemePreference('dark'); // 'light', 'dark' or 'system'
```

## Using it

1. Serve `dist/design-system.css`, its `dist/masks/` folder (next to it), `dist/theme-init.js`, the fonts stylesheet for your character (`dist/fonts-inter.css` for crisp, `dist/fonts-soft.css` or `dist/fonts-editorial.css`) and its `dist/fonts/` folder (next to it) from your own origin. Add `dist/copy.js` if you show copy buttons or command blocks and `dist/theme-switch.js` if you show the theme switch.
2. Paste `dist/icons.svg` once into the page body and use icons with `<svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-check"/></svg>`.
3. Write HTML with the `ob-` classes from the agent guide.
4. Run the validator on your product folder.

### Under a strict Content-Security-Policy

Everything works under `Content-Security-Policy: default-src 'self'`. The CSS has no `data:` URLs. The fonts stylesheets load the font files from `fonts/` next to them, and nothing from another origin. The select arrow, checkbox tick and breadcrumb separator are files in `dist/masks/`, loaded relative to the stylesheet, so keep `masks/` next to `design-system.css` (or next to `components.css`). The scripts are external files. If you serve the masks elsewhere, set `--ob-mask-chevron`, `--ob-mask-check` or `--ob-mask-separator` to an absolute URL in `@layer product`. These are the only `--ob-*` properties a product may set. The agent guide lists the full file layout.

### Where product CSS goes

The CSS declares `@layer reset, tokens, base, components, utilities, product;`. Write product CSS inside the last layer. It wins over every system layer without `!important`:

```css
@layer product {
  .recipe-card__meta { color: var(--ob-color-text-secondary); }
}
```

Unlayered CSS beats every layer. Use it only for a deliberate, commented override.

Products never redefine `--ob-*` tokens, and the validator fails if they do. This is deliberate. A new accent, character or token is a platform change made in this package, so every product stays on the same contract.

A new kind of setting, such as density, would be a new scope kind in the tokens with its own data attribute (for example `data-density`). It would not be folded into the characters.

Server-rendered apps can use the escaping renderers in `html.mjs`:

```js
import { button, textField, selectField, statusBadge } from '@onebitforward/design-system/html';

const title = textField({ id: 'title', name: 'title', label: 'Title', hint: 'Keep it short', required: true });
const save = button('Save', { submit: true });
const state = statusBadge('Passing', 'success');
```

Also available: `textArea`, `checkbox`, `radio`, `switchControl` and `icon`. Since 0.2.0 there are also `copyButton` (a copy-to-clipboard button), `command` (a command block that reuses it), `stat` and `statGrid` (count tiles and filters), `check`, `checkBadge`, `checkList` and `checkGroup` (expandable result rows), `navStatus`, `navItem` and `nav` (sidebar navigation with status and sub-items) and `themeSwitch`. Link targets go through `safeHref(href, { external })`. Its result is safe in an attribute by itself: it refuses `&`, `"`, `'`, `<`, `>`, backticks, spaces, control, bidi and zero-width characters and backslashes. With `external: false` it accepts only same-origin paths, `?query` and `#fragment`: no `//host`, no scheme, and no path with `//` or a `.` or `..` segment (also as `%2e`). Values such as `/.//host` stay same-origin in a browser, but a server must never echo an href into a `Location` header; otherwise it also accepts `http://`, `https://` (the `//` is required, so `https:evil.test` is refused), `mailto:` and `//host`. `stat`, `navItem` and `nav` links are same-origin by default; set `external: true` on a tile or an item to link to another site. `themeSwitch({ id })` needs a unique id, which also names its radio group, so two switches on a page never share one. `command()` and `copyButton()` throw on text with control, format or default-ignorable characters (emoji with a variation selector included) or a blank last line (see AGENT-GUIDE.md); `command()` also refuses a second line unless `multiline: true`. A copy target needs the `data-ob-copy-source` attribute (`command()` adds it). The copy controls protect against untrusted text in trusted markup; injected markup is out of scope (the page's escaping and Content-Security-Policy are the control), and the visibility checks are defence in depth. Ids that the scripts read as globals, such as `obCopy`, are refused. Lists must not have empty slots. Every label and value is escaped. Variants and states are checked against fixed lists. Only the options object's own properties are read: unknown keys are ignored, and a polluted `Object.prototype` cannot add attributes.

### Entry points

| Import | What it is |
| --- | --- |
| `@onebitforward/design-system/html` | The server-side HTML renderers |
| `@onebitforward/design-system/theme` | Light, dark and system preference |
| `@onebitforward/design-system/validate` | The validator |
| `@onebitforward/design-system/tokens.json` | Every token with its resolved value |
| `@onebitforward/design-system/manifest` | The component manifest |
| `@onebitforward/design-system/design-system.css` | The stylesheet (also `tokens.css` and `components.css`) |
| `@onebitforward/design-system/masks/*` | The mask images the stylesheet loads from `masks/` |
| `@onebitforward/design-system/fonts.css` | `@font-face` rules for every bundled family; also `fonts-inter.css` (crisp), `fonts-soft.css` and `fonts-editorial.css` |
| `@onebitforward/design-system/fonts/*` | The font files and their licences, loaded by the fonts stylesheets from `fonts/` |
| `@onebitforward/design-system/copy.js` | Copy behaviour for copy buttons and command blocks (external, CSP-safe) |
| `@onebitforward/design-system/theme-switch.js` | Wires the theme switch (external, CSP-safe) |
| `@onebitforward/design-system` | A small index: `VERSION` plus the `html` and `theme` exports |

The root index is deliberately small and framework-free. Nothing React-specific is exported yet. Framework components will get their own entry point, such as `./react`.

## Rules for agents

Read [`dist/AGENT-GUIDE.md`](dist/AGENT-GUIDE.md) before writing UI. It is generated from the tokens and [`components.manifest.json`](components.manifest.json). It lists every token with its meaning, every component with its exact HTML and variants, and a list of mistakes to avoid.

Then check your work:

```sh
node packages/design-system/validate.mjs products/<name>
```

The validator prints `file:line` for each problem. It exits with:

- 1 when it finds problems.
- 2 on bad input: no paths, a missing path, a named file of an unsupported type, a file over 2 MB, or no supported file to check (it never reports a pass after checking nothing).

It prints how many files it checked.

The validator is a conformance lint that catches mistakes. It is not a security control, and passing it does not make untrusted code safe.

**What it detects:**

- **Raw colours.** In `.html`, `.htm` and `.svg` markup, only colour attributes are read: `style`, `fill`, `stroke`, `color`, `bgcolor`, `stop-color`, `flood-color` and `lighting-color`. In script and component files every string literal is checked. There is one exemption: a string that is exactly a URL fragment (`#feed`) written straight after `href`, `xlink:href` or `xlinkHref` with `=` or `:`, on the same line, such as `href="#feed"`, `{ href: "#top" }` or `el.href = "#top"`, or after a JSX `to=` attribute (whitespace before `to`, `=` straight after it), such as `<Link to="#feed" />` or `to={"#top"}`. `to:` and `to =` are not exempt, so `{ to: "#fff" }` in a gradient config, `const to = "#fff"` and `stop.to = "#fff"` are findings. Known limit: `let to="#fff"` (no space around `=`) reads exactly like a JSX attribute, so it is exempt. Any other string that looks like a hex colour is a finding, including `data-c="#fff"`, `<Box bg="#fff"/>` and `title="#fff"`. Use a token instead. If a string like this must exist, build it outside the lint's view only with a reviewed exception. Covered forms:
  - hex colours, including inside JS strings, template literals and CSS escapes;
  - colour functions (`rgb()`, `hsl()`, `hwb()`, `lab()`, `lch()`, `oklab()`, `oklch()`, `color()`);
  - CSS named colours used as whole-word values of colour properties and of SVG `fill` and `stroke`. `transparent`, `currentColor`, `inherit` and the other keywords are allowed;
  - colours inside at-rule blocks such as `@font-face`, `@property` and `@page`.
- **Unknown `ob-` classes** and unknown `--ob-*` tokens.
- **Redefined tokens:** any `--ob-*` token a product redefines, in CSS, `style` attributes, `setProperty` or style objects.
- **Underlined links or buttons** in product CSS. The system underlines running-text links itself (`ob-link` and bare `<a>`), so a product never needs its own underline.
- **`data:` URLs** in CSS `url()`, `image-set()` (also as a quoted string), `src()` and `@import` (`@import url(data:...)` and `@import "data:..."`), in `style` attributes and JSX style objects, and in script strings such as `el.style.background = "url(data:...)"`, which a strict Content-Security-Policy blocks. CSS escapes and line continuations (`da\` at a line end, then `ta:`) are undone first.
- **Remote fonts** (`remote-font`): an `https://` or `//` URL in an `@font-face` `src`, an `@import` or `<link>` of a font service (Google Fonts, Adobe Fonts, Bunny Fonts, Fontshare and a few others) and a `<link rel="preload" as="font">` of another origin. CSS escapes (`s\72 c`), HTML character references (`&#x2F;`), `\` used as `/` and characters a URL parser drops from host names (soft hyphen, word joiner, zero-width characters) are undone first. Font services are matched by exact host name (`fonts.googleapis.com.evil.example` is not one), and `https:` with any number of slashes counts as remote. Self-host the fonts instead.
- **Hand-made select arrows.**
- **Missing attributes:** components without the attributes they require.
- **Bad root attributes:** `data-character`, `data-accent` and `data-theme` values that do not exist.
- **Deprecated names:** these print a warning and do not fail.

**What it does not detect:**

- colours built at run time (concatenated strings, numbers passed to canvas);
- classes added through variables;
- CSS-in-JS objects other than inline JSX `style`;
- regular expression literals that contain quotes;
- for `remote-font`: fonts loaded by script (`new FontFace()`, a `<link>` added at run time); an `@import` or `<link>` of another origin that is not a known font service (that stylesheet may load fonts itself); a remote font URL in a custom property or built with `var()` (`src: var(--font-url)`); font URLs in script strings or framework configuration; a `<link>` href given as a JSX expression that is not a string literal; a font service that is not on the list, or a listed one reached through another host name (a CNAME, a redirect or an IDN look-alike beyond the case, full-width and ignored-character folding the validator does); and remote fonts in files the validator does not read, such as server templates.

**Files it reads:** `.css`, `.scss`, `.html`, `.htm`, `.svg`, `.js`, `.mjs`, `.cjs`, `.jsx`, `.ts`, `.tsx`, `.vue` and `.svelte`. It never follows symbolic links; it skips them with a note. It skips `node_modules`, dotfolders and test files. Inside the real design system package (its `package.json` name and `components.manifest.json` side by side) it skips the package's own files, except the gallery. A vendored copy skips only its own files, by name and content hash from `validate-rules.json`; an edited copy is checked. A product's own `dist` or `build` folder is checked.

**Vendoring:** `dist/validate.mjs` and `dist/validate-rules.json` work on their own. Copy `dist/` into another repository and run `node <copy>/validate.mjs <paths>`.

## The gallery

`demo/index.html` is the review surface and the page the tests run against. It shows the foundations with measured contrast, every component in every variant and state, and four sample screens. Open the file directly, or serve it:

```sh
npm run design-system:gallery
```

This serves the package on `127.0.0.1` with a strict Content-Security-Policy and prints the URL. Add `-- --csp` to serve with exactly `default-src 'self'`, the policy of a strict host. The switches at the top are a review tool only. Address any combination with `?character=soft&accent=ember&mode=dark`. Add `&products=assigned` to show each sample screen in its own product's character and accent.

## Changing the system

The tokens in `tokens/*.tokens.json` are the single source of truth. They use the W3C Design Tokens format, with colours in OKLCH. Component styles are in `src/`. The manifest lists every class.

```sh
npm run design-system:build   # regenerate dist/ and the gallery
npm run design-system:check   # fail if dist/ is stale
```

Commit `dist/` with your change. `dist/`, `demo/index.html` and `demo/foundations.css` are generated (marked in `.gitattributes`). On a merge conflict in them, rebuild instead of resolving by hand. The build is deterministic, and a test fails when the committed output is stale. Tests also check contrast for every accent and mode, that the CSS and the manifest list the same classes, and that every component is in the gallery.

### Versions and the public names

`package.json` carries the version, and every generated file prints it in its header. The manifest has a `schemaVersion`.

[`api-baseline.json`](api-baseline.json) lists every public `--ob-*` token and `ob-` class, and a test fails when one disappears. To remove a name:

1. Move it to `deprecated` with its replacement.
2. Keep it working as an alias for at least one minor release. The validator warns wherever it is still used.
3. Record the removal under **Breaking** in [`CHANGELOG.md`](CHANGELOG.md).

New names are added to the baseline in the same change.

## Fonts

Inter for interface text, Plus Jakarta Sans for soft headings, Fraunces for editorial headings. Inter 4.1, Plus Jakarta Sans 2.7.1 and Fraunces 1.000 ship in `dist/fonts/` as variable WOFF2 files with their SIL Open Font License texts. They are subset reproducibly from the official releases into a `latin` and a `latin-ext` file per face, chosen by `unicode-range`, so an English page downloads only the `latin` files and Romanian or Polish text still renders in the real typeface.

Load the fonts stylesheet for your character before `design-system.css`, and preload Inter:

```html
<link rel="preload" href="/design-system/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="/design-system/fonts-inter.css">
<link rel="stylesheet" href="/design-system/design-system.css">
```

A crisp product never downloads Fraunces. Each stylesheet also declares a metric-matched local fallback, so text barely moves when the web font arrives. Where the files come from, how they are prepared (`scripts/fonts-prepare.mjs`, fonttools from the studio Brewfile), their hashes, sizes, how to add a script such as Greek or Cyrillic, and the update procedure are in [fonts/README.md](fonts/README.md) and [fonts/SOURCES.json](fonts/SOURCES.json); the serving rules are in the agent guide.

## Migrating from `base.css`

`base.css`, `controls.mjs` and the nine `data-palette` themes are removed.

| Before | Now |
| --- | --- |
| `<html data-palette="…">` | `<html data-character="…" data-accent="…">` |
| Ember, Saffron, Raspberry, Iris, Lagoon, Glacier, Cobalt + Citrus, Forest + Lime, Plum + Coral palettes | One neutral foundation plus an accent: `ember`, `amber`, `pink`, `violet`, `teal`, `blue`, `green` or `graphite` |
| `base.css` | `dist/design-system.css` |
| `controls.mjs` | `html.mjs` (same escaping, new class names) |
| Styled bare `button`, `input` and `select` elements | `ob-button`, `ob-input`, `ob-select` and the other `ob-` classes |
| `<span class="select-field">` | `<span class="ob-select">` |
| `<span class="status" data-state="pending">` | `<span class="ob-badge ob-badge--warning">` with an icon |
| `--background`, `--surface`, `--text`, `--muted`, `--accent` | `--ob-color-background`, `--ob-color-surface`, `--ob-color-text`, `--ob-color-text-secondary`, `--ob-color-accent` |
| `color-scheme` on the root to preview a mode | `data-theme="light"` or `data-theme="dark"`, set by `theme.mjs` |
