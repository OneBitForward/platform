# Working in the OneBit Forward platform repository

This repository owns product code and the shared design system. The rules in the [studio repository](https://github.com/OneBitForward/studio) (OneBit Studio, the harness) apply here. Read them first.

- Develop on a feature branch in a git worktree and open a pull request against `main`.
- CI gates and review rules come from the harness. Do not copy, weaken or bypass them. This repository may only make them stricter.
- Product decisions and specifications live in [docs/products/](docs/products/portfolio.md), one folder per product. Architecture principles are in [docs/architecture.md](docs/architecture.md). A product's code lives in `products/<name>/`, described in [products/README.md](products/README.md).
- Monorepo: projects, tags, tasks and boundaries are described in [docs/monorepo.md](docs/monorepo.md). Run tasks through the npm scripts (`npm run affected:test`, `affected:lint`, `affected:build`, or `npm run tasks:test -- --filter @onebitforward/<name>` for one project), never `turbo` directly. Before you push, run `npm test`. Add a dependency to one project with `npm install --workspace @onebitforward/<name> --save-exact --ignore-scripts <package>@<version>` (a version at least 14 days old).
- Never import across products. A product uses only shared packages from `packages/`, by package name, and only what their `exports` list. No relative paths into another project, no path aliases out of a project, no computed imports, no site-root paths (except `/ds/<file>` in a prototype). HTML and SVG stay in a strict subset: well-formed markup with every end tag written, quoted attribute values, plain URLs without `&` or backslashes, no inline scripts or `on*` handlers. Scripts build DOM with `createElement` and `textContent`, not `innerHTML`. Stylesheets are plain CSS (no Sass, Less, Stylus or PostCSS sources or dependencies); adding a preprocessor needs an architecture decision and a boundary-check extension reviewed by the security gate. No CSS Modules, and no build-tool configuration inside a project (it lives at the repository root). Specifiers use only letters, digits and `. _ - / @ # ? = + ,`. Inside `new URL(…, import.meta.url)` write a path starting with `./` or `../`. Every package and product is named `@onebitforward/<folder>`, the root `package.json`'s scope. `npm run boundaries` enforces this; see [docs/monorepo.md](docs/monorepo.md#boundaries).
- Create a product only with `npm run new:product -- <name>`, after the Director's decision to start it.
- Dependencies: install from the lockfile only (`npm ci --ignore-scripts`, never `npm install` in CI or scripts), exact versions in every `package.json`, and no release younger than 14 days. Install scripts stay off (`.npmrc`). A package that needs an install script, or a security fix that cannot wait 14 days, is listed in `.studio/dependencies.json` only with the Product Director's approval. See the harness's `docs/product-repos.md` (Dependency policy).
- Production deploys, schema migrations, spending, public publishing and security exceptions need the Product Director.
- Keep secrets, customer data and local databases out of Git.
- The Director's original notes and all harness documentation live in the [studio repository](https://github.com/OneBitForward/studio), not here. Superseded planning documents live in the git history.
- When moving a document, update the links to it in [README.md](README.md) and check the relative links in the moved file.

## UI rules

- Read the design system's [agent guide](packages/design-system/dist/AGENT-GUIDE.md) before writing UI, and run `node packages/design-system/validate.mjs` on your product. Put product CSS inside `@layer product` and never redefine `--ob-*` tokens; a new token or accent is a change to the design system itself.
- Show a command in a UI as code with a copy-to-clipboard button.
- Wrap every dropdown in the design system's select wrapper (`ob-select`), so the arrow never touches the right border.
- Use a dropdown or picker, not free text, for a setting that has a known set of values.

## Browser development

Use [Chrome for Developers Modern Web Guidance](https://developer.chrome.com/docs/modern-web-guidance) when changing HTML, CSS or browser behavior. Search for the relevant use case and retrieve the guide before choosing the implementation.

This project's browser target is Baseline 2024. Use progressive enhancement for newer capabilities and verify that the underlying controls still work. Check keyboard navigation, narrow layouts and both color modes in Chrome for affected screens.
