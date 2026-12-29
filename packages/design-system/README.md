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

1. Serve `dist/design-system.css`, `dist/theme-init.js` and the fonts from your own origin.
2. Paste `dist/icons.svg` once into the page body and use icons with `<svg class="ob-icon" aria-hidden="true"><use href="#ob-icon-check"/></svg>`.
3. Write HTML with the `ob-` classes from the agent guide.
4. Run the validator on your product folder.

The CSS uses cascade layers. Your own CSS is unlayered, so it always wins without `!important`.

Server-rendered apps can use the escaping renderers in `html.mjs`:

```js
import { button, textField, selectField, statusBadge } from '@onebitforward/design-system';

const title = textField({ id: 'title', name: 'title', label: 'Title', hint: 'Keep it short', required: true });
const save = button('Save', { submit: true });
const state = statusBadge('Passing', 'success');
```

Also available: `textArea`, `checkbox`, `radio`, `switchControl` and `icon`. Every label and value is escaped. Variants and states are checked against fixed lists.

## Rules for agents

Read [`dist/AGENT-GUIDE.md`](dist/AGENT-GUIDE.md) before writing UI. It is generated from the tokens and [`components.manifest.json`](components.manifest.json). It lists every token with its meaning, every component with its exact HTML and variants, and a list of mistakes to avoid.

Then check your work:

```sh
node packages/design-system/validate.mjs products/<name>
```

The validator fails on raw colours, unknown `ob-` classes or tokens, underlined links or buttons, hand-made select arrows and components missing required attributes. It prints `file:line` for each problem.

## The gallery

`demo/index.html` is the review surface and the page the tests run against. It shows the foundations with measured contrast, every component in every variant and state, and four sample screens. Open the file directly, or serve it:

```sh
npm run design-system:gallery
```

This serves the package on `127.0.0.1` with a strict Content-Security-Policy and prints the URL. The switches at the top are a review tool only. Address any combination with `?character=soft&accent=ember&mode=dark`. Add `&products=assigned` to show each sample screen in its own product's character and accent.

## Changing the system

The tokens in `tokens/*.tokens.json` are the single source of truth. They use the W3C Design Tokens format, with colours in OKLCH. Component styles are in `src/`. The manifest lists every class.

```sh
npm run design-system:build   # regenerate dist/ and the gallery
npm run design-system:check   # fail if dist/ is stale
```

Commit `dist/` with your change. The build is deterministic, and a test fails when the committed output is stale. Tests also check contrast for every accent and mode, that the CSS and the manifest list the same classes, and that every component is in the gallery.

## Fonts

Inter for interface text, Plus Jakarta Sans for soft headings, Fraunces for editorial headings. Products self-host them. The font files are not committed yet; see [fonts/README.md](fonts/README.md). Until then, system fonts are used.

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
