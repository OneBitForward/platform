# Changelog

All notable changes to `@onebitforward/design-system`. Versions follow semantic versioning; before 1.0.0 a minor version may break.

Convention: every release lists its changes under **Breaking**, **Added**, **Changed**, **Deprecated** and **Fixed** (omit empty sections). Anything that removes or renames a public name (an `--ob-*` custom property or an `ob-*` class), changes a component's required HTML, or changes the manifest `schemaVersion` goes under **Breaking**, with the replacement. Removing a name first means deprecating it in `api-baseline.json` with a replacement for at least one minor release; the validator warns on deprecated names.

## 0.4.0

### Added

- `ob-link--inline` underlines an `ob-link` where the selector cannot see the text around it (for example in a table cell), and `ob-link--plain` keeps an `ob-link` plain where the system would underline it (for example a standalone link that is the only content of a paragraph).

### Changed

- Links in running text are underlined at rest, so they do not rely on colour alone (WCAG 1.4.1). Before, an `ob-link` had no underline, and a bare `<a>` was underlined only on hover and keyboard focus. Now an `ob-link` inside a paragraph, list item, description, quote, caption, `ob-prose`, callout text, field hint or check body is underlined with `--ob-link-underline-thickness` and `--ob-link-underline-offset`, and so is a bare `<a>` in those places or in a table cell. On hover and keyboard focus the underline is twice as thick. Links in `nav`, breadcrumbs, pagination, card footers, headings and menus stay plain, and so does an `ob-link` in a table cell. Forced-colours behaviour is unchanged. The specificity is that of one class (`:where()` for the contexts), and the rules stay in the `components` and `base` layers.
- The validator's `underline` rule is unchanged: products still may not write their own underline on links. The underline now comes from the system.

## 0.3.0

### Breaking

- No public name is removed or renamed. One validator change can turn a passing product into a failing one: loading fonts from another origin is now an error (`remote-font`). That covers an `https://` or `//` URL in an `@font-face` `src`, an `@import` or `<link>` of a font service such as Google Fonts, and a `<link rel="preload" as="font">` of another origin. Serve `dist/fonts/` from your own origin instead.

### Added

- Bundled typefaces, self-hosted and CSP-safe: Inter 4.1 (interface and body text, roman and italic), Plus Jakarta Sans 2.7.1 (soft headings, roman only, since no heading is italic) and Fraunces 1.000 (editorial headings, roman and italic). All are variable WOFF2 files in `dist/fonts/`, subset with fonttools 4.69.1 from the official upstream variable fonts (`rsms/inter` v4.1, `tokotype/PlusJakartaSans` 2.7.1, `undercasetype/Fraunces` 1.000). Each face comes as a `latin` and a `latin-ext` file, selected by `unicode-range`. `latin-ext` covers Romanian (including ș and ț with comma below), Polish, Czech, Hungarian, Turkish and other European languages. The axes, the upstream defaults, the copyright and licence name records, and the layout features the system uses (`tnum`, `kern`, `liga`, `case`, `cv11`, `ss01` and the browser defaults) are kept; hinting is dropped. Each family ships with its SIL Open Font License text (`OFL-Inter.txt`, `OFL-PlusJakartaSans.txt`, `OFL-Fraunces.txt`); none declares a Reserved Font Name.
- Reproducible font preparation: `scripts/fonts-prepare.mjs` checks the upstream files against their sha256 and refuses any fonttools other than 4.69.1 (with brotli 1.2.1). It starts `pyftsubset` without a shell with pinned options and a fixed environment, runs every subset twice and requires byte-identical output, and checks each file's code points against upstream. Only then does it write the files and record the exact arguments, sizes, hashes and a code point fingerprint in `fonts/SOURCES.json`. fonttools is a machine tool (studio Brewfile), not an npm dependency, and CI does not need it. CI-safe tests check that the recorded arguments equal what the script would run, and read every shipped file to confirm its axes, its subset coverage (with the Romanian and Polish letters, €, dashes, curly quotes, → and ×) and its OFL name records. The build refuses a font whose sha256 is not recorded.
- Font stylesheets, separate from `design-system.css`: `fonts-inter.css` for crisp, `fonts-soft.css` for soft and `fonts-editorial.css` for editorial, plus `fonts.css` with every family. Each uses relative `url("fonts/…")`, `font-display: swap`, the file's full weight range and its subset's `unicode-range`, and declares only the standard axes. A crisp product never downloads Fraunces, and a Latin-only page never downloads a `latin-ext` file.
- Metric-matched fallback faces: `Inter Fallback` and `Plus Jakarta Sans Fallback` (Arial, Arimo or Liberation Sans), and `Fraunces Fallback` (Georgia or Gelasio). They use `size-adjust`, `ascent-override`, `descent-override` and `line-gap-override`, derived from the font files by the new `scripts/font-metrics.mjs` (Node built-ins only), to limit layout shift while the web fonts load.
- Agent guide section "Fonts": which stylesheet each character loads, the file layout, the MIME type `font/woff2` with `nosniff`, the CSP (`default-src 'self'` is enough; otherwise `font-src 'self'`), which single file to preload (`fonts/inter-latin.woff2`, with `crossorigin`), and the subsets with their ranges.
- Token `--ob-font-features-display` (new token type `fontFeatureSettings`: a list of four-character OpenType tags, or `normal` when empty) sets `font-feature-settings` wherever the display font is used: headings, `ob-brand` and `ob-stat__value`. It is `"cv11", "ss01"` in crisp and editorial (what they inherited from the body before) and `normal` in soft.
- Package exports `./fonts.css`, `./fonts-inter.css`, `./fonts-soft.css`, `./fonts-editorial.css` and `./fonts/*`, and a `files` list. `api-baseline.json` lists the font stylesheets and family names.
- Gallery: loads every family and shows a "Typefaces" section with one card per character: its heading face, the four weights, a sample paragraph with italic and bold, tabular figures, and a Romanian and a Polish line that exercise the `latin-ext` files. The gallery server serves `.ttf` (`font/ttf`) and `.txt`, along with `.woff2`.
- Build guards for the fonts:
  - every manifest font text is checked against an allowlist before it reaches CSS, HTML or Markdown;
  - a fonts stylesheet may hold only `@font-face` blocks in an exact grammar: `src` is a list of `url("fonts/<shipped file>") format("woff2")` and `local("<name>")` items, and every other descriptor has its own value pattern;
  - the other shipped stylesheets contain no backslash, no `@import` or `image-set()`, and every `url(` in any letter case is exactly `url("masks/<shipped file>.svg")`;
  - font, licence and record files must be regular files (no symbolic links), and each licence must match its sha256 in `fonts/SOURCES.json`;
  - `--check` fails on files in `dist/fonts/` or `dist/masks/` that the build does not produce, and on a symbolic link anywhere in the output;
  - the package version is checked once before any output is built, and the fallback metrics must be finite numbers within four em;
  - subsets have strict `unicode-range` text (upper-case hex, ascending, no wildcards) and may not overlap, and the fonts stylesheets accept only that form. Every style of a family has exactly one file per subset, and each file's recorded `--unicodes` argument must equal its subset's range. Every character's heading and text tokens must resolve to a bundled family;
  - the other shipped stylesheets also refuse `src()`, `image()` and `@font-face`.
- `remote-font` undoes CSS escapes (also in the at-rule name, as in `@font-\66 ace`), HTML character references, percent-encoded UTF-8 in host names (`fonts%E3%80%82googleapis.com`), `\` used as `/` and IDNA-ignored characters before matching, compares font services by exact host name and treats `https:` with any number of slashes as remote. A preconnect or dns-prefetch to a font service is reported as a connection. The forms it does not detect are listed in the README and the guide.
- A vendored copy of `dist/` treats `fonts/<name>` one level down as its own, exactly like `masks/<name>`: exact names from the rules, never `..`, absolute or deeper.

Size: the ten font files add 968,688 bytes (the draft's four unsubset files were 1,171,020 bytes without Plus Jakarta Sans). Per face, before → `latin` + `latin-ext`: Inter 352,240 → 70,776 + 123,876; Inter italic 387,976 → 77,280 + 135,564; Fraunces 195,068 → 125,696 + 102,532; Fraunces italic 235,736 → 156,088 + 127,048; Plus Jakarta Sans (new) 27,856 + 21,972. `fonts/` and `dist/fonts/` hold identical copies, which Git stores once. Download for a Latin-only page, without italics: crisp 70,776 bytes, soft 98,632 bytes, editorial 196,472 bytes. Italic text adds 77,280 bytes (Inter) or 156,088 bytes (Fraunces). Each fonts stylesheet is under 6.5 KB.

### Changed

- Soft headings with the real Plus Jakarta Sans: the body's Inter features (`cv11`, `ss01`) no longer apply to headings in soft. In Plus Jakarta Sans `ss01` switches to geometric alternates that made letters run together ("m" read as "rn"). Soft tracking is now 0 for headings (was -0.02em) and -0.01em for display (was -0.03em), and the soft display weight is 700 (was 750), which keeps counters open from 28 to 88 px. Crisp and editorial are unchanged.
- The font family tokens list the metric-matched fallback straight after the web font: `--ob-font-family-sans` starts `"Inter", "Inter Fallback"`, and `--ob-font-family-rounded` starts `"Plus Jakarta Sans", "Plus Jakarta Sans Fallback"` and `--ob-font-family-serif` starts `"Fraunces", "Fraunces Fallback"`. Without a fonts stylesheet these names are unknown and the system fonts are used, as before.
- The manifest has a `fonts` section. Its never-do rule `third-party-fonts` is now `remote-font`, matching the validator rule.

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
