# Products

Each product has one folder here, `products/<name>/`, and is an npm workspace (the root `package.json` includes `products/*`).

## Adding a product

1. Get the Product Director's decision to start it. The [portfolio](../docs/products/portfolio.md) lists the stages.
2. Write the specification in `docs/products/<name>/` and get it approved before building. See the [Reminders placeholder](../docs/products/reminders/README.md) for what it must cover.
3. Run `npm run new:product -- <name>`. It creates `products/<name>/` with the tags, tasks, a README and a placeholder test, and adds it to the lockfile. Fill in the README's accent and character and link the specification. See [docs/monorepo.md](../docs/monorepo.md#adding-a-product).
4. Add a product manifest declaring the product id, its named checks, environments and budget. A manifest describes the product. It cannot grant itself permissions. See [architecture](../docs/architecture.md#product-manifest).
5. Open a pull request.

## What the harness requires of a product

- Tests that run under `npm run test:ci` at the repository root, with coverage at or above the harness thresholds: lines 90%, branches 80%, functions 85%, per file 75%, changed lines 90%.
- The shared CI workflows stay as they are: tests, coverage, secret scan, dependency review, CodeQL and workflow lint.
- A product imports only shared packages (`packages/`), by package name and only what they export, never another product. `npm run boundaries` checks it.
- Shared UI comes from [`packages/design-system`](../packages/design-system/README.md), and the product passes its validator: `node packages/design-system/validate.mjs products/<name>`.
- Production deploys, schema migrations, spending and public publishing need the Product Director.
