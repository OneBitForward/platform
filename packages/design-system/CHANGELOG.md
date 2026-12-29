# Changelog

All notable changes to `@onebitforward/design-system`. Versions follow semantic versioning; before 1.0.0 a minor version may break.

Convention: every release lists its changes under **Breaking**, **Added**, **Changed**, **Deprecated** and **Fixed** (omit empty sections). Anything that removes or renames a public name (an `--ob-*` custom property or an `ob-*` class), changes a component's required HTML, or changes the manifest `schemaVersion` goes under **Breaking**, with the replacement. Removing a name first means deprecating it in `api-baseline.json` with a replacement for at least one minor release; the validator warns on deprecated names.

## 0.1.0

### Breaking

- Replaces the old `base.css`, palettes and `controls.mjs`. See the migration table in the README.
- The package root (`.`) is now a small index; the HTML renderers moved to `@onebitforward/design-system/html`.

### Added

- Neutral foundation, eight product accents and three characters (`crisp`, `soft`, `editorial`), as DTCG tokens with OKLCH colours.
- Cascade layers `reset, tokens, base, components, utilities, product`.
- Component manifest (`schemaVersion` 1), agent guide, gallery and validator, plus a standalone `dist/validate.mjs` with `dist/validate-rules.json`.
- `api-baseline.json`, the list of public names the tests protect.
