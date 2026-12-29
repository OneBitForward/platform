# Products

Each product has one folder here, `products/<name>/`, and is an npm workspace (the root `package.json` includes `products/*`). Only product folders and Markdown files may sit in this folder; the boundary check fails on anything else.

## Adding a product

1. Get the Product Director's decision to start it. The [portfolio](../docs/products/portfolio.md) lists the stages.
2. Write the specification in `docs/products/<name>/` and get it approved before building. See the [Reminders placeholder](../docs/products/reminders/README.md) for what it must cover.
3. Run `npm run new:product -- <name>`. It creates `products/<name>/` in the standard layout, with the tags, tasks, a README, a design system prototype page and a placeholder test, and adds the product to the lockfile. Fill in the README's accent and character and link the specification. See [docs/monorepo.md](../docs/monorepo.md#adding-a-product).
4. Open a pull request.

The product manifest described in the [architecture](../docs/architecture.md#product-manifest) (product id, named checks, environments, budget) is not defined yet. It will be specified with the first product that deploys. Until then a product has no manifest file.

## Layout

| Path | Holds |
| --- | --- |
| `src/domain/` | Domain rules and types. Pure: no I/O, no React, no Cloudflare APIs. |
| `src/app/` | The UI (React), built from the design system. |
| `src/worker/` | The Cloudflare Worker: HTTP API, D1 access, authorization. |
| `prototype/` | A static prototype of the specification, built from design system components. It is served by the studio preview command, with the design system `dist/` at `/ds/`. Absolute paths in it may only be `/ds/<file>`. It is not covered by the coverage gates. |
| `test/` | Tests. |

## What the harness requires of a product

- Tests that run under `npm run test:ci` at the repository root, with coverage at or above the harness thresholds. The numbers are in the studio's [product repository rules](https://github.com/OneBitForward/studio/blob/main/docs/product-repos.md#what-a-product-repo-gets).
- The shared CI workflows stay as they are: tests, coverage, secret scan, dependency review, CodeQL and workflow lint.
- A product imports only shared packages (`packages/`), by package name and only what they export, never another product. `npm run boundaries` checks it.
- Shared UI comes from [`packages/design-system`](../packages/design-system/README.md), and the product passes its validator: `node packages/design-system/validate.mjs products/<name>`.
- Production deploys, schema migrations, spending and public publishing need the Product Director.
