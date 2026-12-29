# Changelog

All notable changes to `@onebitforward/design-system`. Versions follow semantic versioning; before 1.0.0 a minor version may break.

Convention: every release lists its changes under **Breaking**, **Added**, **Changed**, **Deprecated** and **Fixed** (omit empty sections). Anything that removes or renames a public name (an `--ob-*` custom property or an `ob-*` class), changes a component's required HTML, or changes the manifest `schemaVersion` goes under **Breaking**, with the replacement. Removing a name first means deprecating it in `api-baseline.json` with a replacement for at least one minor release; the validator warns on deprecated names.

## 0.2.0

### Breaking

- No public name is removed or renamed. Two validator changes can turn a passing product into a failing one. A `data:` URL in CSS `url()`, `image-set()`, `src()` or `@import`, in a style attribute or JSX style object, or in a script string such as `"url(data:...)"`, is now an error (`data-url`). `to` is exempt from the colour check only as a JSX attribute (`<Link to="#feed" />`, `to={"#feed"}`), so `{ to: "#fff" }`, `const to = "#fff"` and `stop.to = "#fff"` are findings again.

### Added

- `ob-copy`: a copy-to-clipboard button that works anywhere: next to an ID, a URL or a token name, in a table cell, in a field's trailing slot, and in the command block. It comes icon-only (with a required accessible name) or with an icon and a fixed "Copy" label, in the three button sizes. It copies the text of the element named by `data-ob-copy-target` or the value of `data-ob-copy-text`. A target must carry `data-ob-copy-source`, be rendered, hold text only and not be a `script`, `style`, `template`, `textarea` or `input`; text with control, format or default-ignorable characters (tab and an interior line feed are allowed) or a blank last line is refused. This protects against untrusted text in trusted markup; injected markup is out of scope. A refused copy says "Copy is not available here" and selects nothing. The behaviour is in `dist/copy.js`, an external, CSP-safe script with one delegated listener that an element named `obCopy` cannot switch off. On success the copy icon turns into a green check for about 2 seconds and a "Copied to clipboard" tooltip appears. If the clipboard is unavailable, a target's text is selected ("Select and copy manually"); literal text says "Copying is not available in this browser". Nothing changes the button's size, and a status region announces the result. `ob-copy--tip-start` and `ob-copy--tip-end` align the tooltip to the button's edge; the last copy button in a command header or a table cell aligns to the end by default.
- `ob-command`: a command block with a header label and an `ob-copy` button that copies exactly the command text, plus the `ob-command--wrap` modifier.
- `ob-stat` and `ob-stat-grid`: count tiles with success, warning, danger, info and needs-you (`ob-stat--needs-you`, the user icon) statuses. Interactive tiles are `<button aria-pressed>` filters or links with `aria-current`.
- `ob-check`, `ob-check-list` and `ob-check-group`: expandable result rows on native `<details>`, with pass, warn, fail, needs-you and info badges, grouped under a heading with a count.
- `ob-nav__status` (ok, warn, fail, unknown, with a required text alternative), `ob-nav__item` and `ob-nav__sub` for sub-navigation. In a narrow shell, sub-items show only for the current section.
- `ob-theme-switch`: the light, dark and system control, wired by the new `dist/theme-switch.js` (CSP-safe). Each switch needs a unique `id`, which also names its radio group, so several switches on one page stay in step.
- `ob-segmented--compact`, `ob-code--wrap` and `ob-field__row` (a control with a trailing action, such as a copy button, on one line).
- Icons `chevron-left`, `chevron-right`, `user` and `help`.
- Tokens `--ob-link-underline-offset` and `--ob-link-underline-thickness`, set per character.
- Mask files in `dist/masks/` (`chevron.svg`, `check.svg`, `separator.svg`). A host can repoint them with `--ob-mask-chevron`, `--ob-mask-check` and `--ob-mask-separator`; these are the only `--ob-*` properties a product may set.
- Renderers `copyButton`, `command`, `stat`, `statGrid`, `check`, `checkBadge`, `checkList`, `checkGroup`, `navStatus`, `navItem`, `nav`, `themeSwitch` and `safeHref` in `html.mjs`, and the constant `COPY_TIPS`. `safeHref` output is safe in an attribute by itself (no `&`, quotes, `<`, `>` or backticks); `{ external: false }` allows only same-origin paths, queries and fragments, and is the default for stat and navigation links (opt in with `external: true`). `http:` and `https:` need `//`. With `external: false` a path with `//` or a `.`/`..` segment is refused too. `command()` and `copyButton()` refuse control, format and default-ignorable characters (emoji with a variation selector included), U+2800 and a blank last line; `command()` renders one line unless `multiline: true`, which adds `data-ob-copy-multiline` (copy.js requires it to copy a line feed from a command block). Lists with empty slots are refused.
- Validator rule `data-url`. The build fails if shipped CSS contains a `data:` URL or a mask file is not a plain shape.
- The gallery server has a `--csp` option that serves with `Content-Security-Policy: default-src 'self'`, like a strict host.
- The agent guide has a section on how a CSP-strict host serves the files.

### Changed

- A link in running text has no underline at rest. It shows an underline on hover and on keyboard focus, in place of the tinted background. In forced-colours mode it is always underlined. Standalone and navigation links are unchanged.
- The select arrow, checkbox tick and breadcrumb separator load from `masks/*.svg` next to the stylesheet. They used to be `data:` URLs, which a `default-src 'self'` policy blocked.
- The manifest records the package `version`.
- The gallery server's default policy no longer allows `data:` images.

### Fixed

- The validator's link-fragment exemption no longer hides hex colours assigned to `to:` keys, variables, parameters or properties. Known limit: `let to="#fff"` (no space around `=`) reads like a JSX attribute and stays exempt.
- Every pattern the validator and the build gained in this release runs in linear time; tests time each on about 1 MB of hostile input.

## 0.1.0

### Breaking

- Replaces the old `base.css`, palettes and `controls.mjs`. See the migration table in the README.
- The package root (`.`) is now a small index; the HTML renderers moved to `@onebitforward/design-system/html`.

### Added

- Neutral foundation, eight product accents and three characters (`crisp`, `soft`, `editorial`), as DTCG tokens with OKLCH colours.
- Cascade layers `reset, tokens, base, components, utilities, product`.
- Component manifest (`schemaVersion` 1), agent guide, gallery and validator, plus a standalone `dist/validate.mjs` with `dist/validate-rules.json`.
- `api-baseline.json`, the list of public names the tests protect.
