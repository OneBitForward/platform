# OneBit Forward platform

This is the monorepo for all OneBit Forward products and the shared design system. The machine setup, agent rules, dashboard, Director channel, CI standards and review gates live in the harness, [OneBit Studio](https://github.com/OneBitForward/studio).

| Path | Contents |
| --- | --- |
| `products/` | One folder per product. See [how a product is added](products/README.md). |
| `packages/design-system/` | The shared design system: tokens, CSS, components, the agent guide and the gallery. See its [README](packages/design-system/README.md). |
| `docs/products/` | The [portfolio and investment decisions](docs/products/portfolio.md), and a folder per product for its specification. |
| `docs/architecture.md` | [Product-side architecture principles](docs/architecture.md). |
| `docs/monorepo.md` | [Projects, tags, tasks, boundaries, affected runs and the product generator](docs/monorepo.md) (npm workspaces with Turborepo). |
| `tools/` | Repository scripts: the boundary check, the task runner and the product generator. |
| `docs/company/` | [Domains and hosting](docs/company/domains.md). |
| `docs/brand/` | [Brand foundation](docs/brand/onebit_forward_brand_foundation.md). |
| Harness documentation | The Director's original notes and all harness documentation live in the [studio repository](https://github.com/OneBitForward/studio). Superseded planning documents live in the git history. |

## How work happens here

A top-tier Claude model plans and reviews. Opus and Sonnet subagents implement. Codex reviews every pull request as a second reviewer, and the architecture and security gates review each diff. The human Product Director reviews architecture and outcomes, not code. Work happens on a feature branch in a git worktree and reaches `main` through a pull request. See [AGENTS.md](AGENTS.md).

## Commands

Use the Node version in `.nvmrc`.

```
npm ci
npm test
npm run test:ci
npm run affected:test
npm run new:product -- <name>
npm run design-system:gallery
```

`test:ci` runs every test once with coverage and writes `coverage/lcov.info`, as the harness quality gate expects. It includes the design system checks: generated files up to date, contrast and the UI validator. `affected:test` (and `affected:lint`, `affected:build`) runs only the projects changed since `origin/main` and their dependents, through Turborepo; `npm test` and `test:ci` also run the boundary check. `new:product` creates a product workspace. See [docs/monorepo.md](docs/monorepo.md). `design-system:gallery` serves the design system gallery locally.
