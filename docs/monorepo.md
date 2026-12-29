# Monorepo: projects, tasks, boundaries and affected runs

This repository is one npm workspace with [Turborepo](https://turborepo.dev) on top for task running, caching and affected runs. Project boundaries are checked by a small script in this repository, `tools/boundaries.mjs`.

## Decision (2026-12-29)

The Product Director chose Turborepo 2.11.14 over Nx.

- Every `nx` release since 14.0.0 declares a `postinstall` script. The harness dependency policy then requires an `allowInstallScripts` exception for `nx`, even though Nx works with scripts off: its postinstall only checks the platform and downloads the Nx Cloud client.
- `turbo@2.11.14` and its six optional platform packages (`@turbo/darwin-64`, `@turbo/darwin-arm64`, `@turbo/linux-64`, `@turbo/linux-arm64`, `@turbo/windows-64` and `@turbo/windows-arm64`) are 7 packages. None has an install script or a runtime dependency, each has a sha512 hash, and all were published on 2026-12-06. They pass the dependency policy and the 14-day age check with no exception.
- Turborepo's own `boundaries` command is experimental, so it is not used. `tools/boundaries.mjs` enforces the rules instead.

## Projects and tags

Every workspace is a project: `packages/<scope>` for shared packages and `products/<scope>` for products. Each project's `package.json` declares its tags in a `studio` field:

```json
"studio": { "type": "shared", "scope": "design-system" }
```

- `type` is `product` or `shared`. It must match the folder: products in `products/`, shared packages in `packages/`. A product cannot call itself shared.
- `scope` is the folder name.

## Tasks

Each project defines four npm scripts. Turborepo runs them by name.

| Task | What it does | Cached |
| --- | --- | --- |
| `check` | Fast correctness checks. In the design system this is `build.mjs --check`, which compares the committed `dist/` with a fresh build. | Never. A stale `dist/` can never be hidden by a cache hit. |
| `build` | Builds the project. The design system writes `dist/**`, `demo/index.html` and `demo/foundations.css`, declared as outputs in `packages/design-system/turbo.json`. | Yes, by inputs. |
| `lint` | The design system validator on the project's UI files. | Yes. Declares no outputs. |
| `test` | `node --test` in the project. | Yes. Declares no outputs. |

`test` depends on the project's own `check` and on `check` of its dependencies. `build` and `lint` depend on `check` of their dependencies. A product therefore never builds or tests against a stale design system `dist/`.

Cache keys cover every file in the project that git does not ignore (`$TURBO_DEFAULT$`), plus `package-lock.json`, `.nvmrc`, `.npmrc`, `turbo.json`, `tools/run-tasks.mjs` and the Node and turbo versions (`STUDIO_TOOL_VERSIONS`). `envMode` is `strict`, so no other environment variable reaches a task.

### Running tasks

Always run Turborepo through the npm scripts. They call `tools/run-tasks.mjs`, which applies the safety settings below. Never run `turbo` or `npx turbo` directly.

```
npm run tasks:test         # every project
npm run affected:test      # only projects changed since the merge-base with origin/main, and their dependents
npm run affected:lint
npm run affected:build
```

`npm test` and `npm run test:ci` do not use Turborepo. CI runs `npm run test:ci` exactly as the studio quality gate expects: the boundary check, then every test once with coverage, writing `coverage/lcov.info` at the root. The Turborepo cache never decides whether CI passes.

## Offline and local-only

Turborepo's remote cache and telemetry are both off. The settings are:

- `turbo.json`:
  - `"remoteCache": { "enabled": false }`
  - `"noUpdateNotifier": true`
  - `"agentGuidance": false`: Turborepo does not edit `AGENTS.md`.
  - `"cacheDir": ".turbo/cache"`, which is git-ignored.
  - `"envMode": "strict"`
- No team, token, API URL, `futureFlags` or experimental feature in any `turbo.json`.
- `tools/run-tasks.mjs`:
  - Passes `--cache=local:rw`.
  - Sets `TURBO_TELEMETRY_DISABLED=1`, `DO_NOT_TRACK=1` and `TURBO_NO_UPDATE_NOTIFIER=1`. Telemetry has no repository setting, only these variables.
  - Removes every `TURBO_*` and `VERCEL_*` variable from the caller's environment, so a token, team, API URL, remote-only switch or OpenTelemetry setting cannot reach turbo.
  - Never passes `--experimental-otel-enabled`. The OpenTelemetry exporter would default to localhost ports 4317 and 4318.
- `tools/test/repo-config.test.mjs` fails if any of this changes, if a committed file names a turbo token, team, API or remote cache, or if `.turbo/config.json` (written by `turbo link`) names a team or token.

**Proof (2026-12-29).** The check ran under macOS `sandbox-exec` with a profile that denies all outbound network except loopback, including DNS through the system resolver socket. A control HTTPS request failed with `EPERM`, and DNS failed with `ENOTFOUND`.

- `npm run tasks:test` passed twice. The second run hit the cache, and `check` ran again as designed.
- With the wrapper's environment, `turbo run check -vvv` logged no telemetry, HTTP or remote activity, only "Remote caching disabled".
- As a positive control, the same run with telemetry left on logged "Flushed telemetry event queue (num_events=8)", which the sandbox blocked.

## Boundaries

`npm run boundaries` (`node tools/boundaries.mjs`) runs first in `npm test` and `npm run test:ci`. It reads the workspaces, every project's `package.json`, its `ts`/`jsconfig*.json` files and its source files as data. It runs nothing. It fails on:

- A product that depends on or imports another product, through any `package.json` dependency field or any import.
- A shared package that depends on or imports a product.
- A deep import: another project's subpath that its `package.json` `exports` does not list. Patterns with one `*` are supported, and `null` entries are excluded.
- A relative, absolute or `file:` path that leaves the project. This covers JS imports, CSS `@import` and `url()`, HTML `src` and `href`, and `new URL(path, import.meta.url)`. Other projects are reached only by package name.
- An undeclared workspace import. The task graph comes from `package.json`, so an undeclared import would make `affected` miss dependents.
- A workspace dependency spec other than `"*"`, and any `file:`, `link:`, `workspace:`, `portal:`, path or `npm:` alias that names a workspace.
- `package.json` `exports`, `main`, `module`, `browser`, `types` or `bin` targets outside the project.
- `imports` (`#x`) targets outside the project, or a `#x` that is not in `imports`.
- TypeScript and JavaScript configs:
  - `paths`, `baseUrl`, `rootDirs`, `outDir`, `include`, `files` or `references` that leave the project.
  - `extends` of another project, except through that package's exports or a base config at the repository root.
  - Any path mapping in a root config.
  - A config that cannot be parsed.
- Symbolic links inside a project, or a project folder that is a link.
- Imports it cannot check, which fail closed:
  - `import()`, `require()`, `require.resolve()` or `import.meta.resolve()` with a computed specifier.
  - `require` used as a value.
  - `createRequire`, `eval()` and `Function()`.
  - `http:`, `https:`, `data:` and `blob:` imports.

It sees `import`, `export ... from`, `import type`, `import x = require()`, dynamic imports, `require` (including escaped identifiers such as `requir\u0065`), imports inside template expressions, and inline `<script>` blocks in HTML. The scan is linear, with a hand-written tokenizer. A bounded regular-expression backstop also catches literal specifiers that a mis-parse could hide. Text that looks like an import inside a comment or a string also counts (fail closed).

**Limits.** These are not seen:

- File reads at run time (`fs.readFile('../../products/x/...')`) and paths built in shell scripts.
- Bundler aliases in a Vite or other build config. When products adopt Vite, extend the check to their `resolve.alias`.
- Unquoted HTML attributes.
- Code generated at build time.

It is a guard against mistakes and shortcuts, not a sandbox. Code review and the architecture gate still apply.

## Affected runs and coverage

`tools/run-tasks.mjs <task> --affected` runs the task for projects changed since `git merge-base HEAD origin/main`, and for their dependents. Committed, staged, unstaged and untracked changes all count. It runs every project, and prints why, when:

- the clone is shallow;
- `origin/main` is missing, or there is no merge-base;
- any changed file lies outside every project (lockfile, root config, `tools/`, `docs/`, `.github/` and so on).

**CI today.** The studio quality gate's `test` job checks out with the default depth of 1, so an affected run there would always fall back to a full run. CI keeps calling `npm run test:ci`, which runs every test with coverage. The coverage gates (total, per file, changed lines) are therefore computed exactly as before.

**Why affected and total coverage do not mix.** `test:ci` uses `--test-coverage-include-all`. On an affected-only run, every file of an unaffected project would appear at 0 %. That would fail the per-file floor and pull the total down. If instead those files were dropped from the lcov file, "total" would mean "total of the affected projects", and the base comparison in the coverage comment would measure nothing: on `main` itself nothing is affected.

**Recommendation (for the Director and the planner).**

1. Keep full `test:ci` on pushes to `main`, and add a nightly scheduled run. These are the authoritative total-coverage numbers.
2. On pull requests, run affected projects only, with coverage included for the affected projects and `tools/`. Keep the per-file floor and the changed-line gate, which already cover every changed file, because changed files lie in affected projects or force a full run. Treat the PR's total as the total of the affected projects.
3. Keep the base measurement for the coverage comment a full run.

**What the studio follow-up needs** (approved in principle; a separate studio PR):

- In `.github/workflows/reusable-quality.yml`, job `test`: `actions/checkout` with `fetch-depth: 0`, so `origin/main` and the merge-base exist. A depth of 2 is not enough, because `tools/run-tasks.mjs` treats every shallow clone as unknown and runs everything.
- A platform script for the PR test command, for example `npm run test:ci:affected`. It does not exist yet. It would run the boundary check, decide affected or full with `planAffected` from `tools/run-tasks.mjs`, and write `coverage/lcov.info` for the chosen projects. The caller workflow would pass it as `test-command` on pull requests only.
- The `coverage-report` job's base measurement keeps the full `npm run test:ci`.
- A `schedule` trigger in this repository's `studio-quality.yml` for the nightly full run.

## Adding a product

```
npm run new:product -- <name>
```

`<name>` is 2 to 32 characters: lower-case letters, digits and single hyphens. It starts with a letter, does not end with a hyphen, and must not be a reserved subdomain (`www`, `api`, `admin`, ...) or an existing project's name or scope. The generator:

- creates `products/<name>/` with:
  - `package.json`: private, `@onebitforward/<name>`, tags, the four tasks, and `@onebitforward/design-system` as `"*"`;
  - `README.md`, with the subdomain `<name>.onebitforward.com` and placeholders for the accent and character;
  - a placeholder `src/index.mjs` and a test, so the coverage gates run.
- adds the workspace to `package-lock.json` byte for byte as `npm install` would, so `npm ci` and the dependency policy pass without a network install. It registers nothing else.
- refuses to overwrite. The folder must not exist and files are created exclusively. On any error it removes what it created.

Then follow [products/README.md](../products/README.md): write the specification, choose the accent and character, and open a pull request.

## Adding a shared package

1. Create `packages/<scope>/package.json` with:
   - a name under `@onebitforward/`;
   - `"private": true`;
   - `"studio": { "type": "shared", "scope": "<scope>" }`;
   - an `exports` map listing everything other projects may import;
   - `build`, `check`, `lint` and `test` scripts (a script that does nothing is fine to start).
2. Declare its dependencies with exact versions, and other workspaces with `"*"`. A shared package never depends on a product.
3. If it writes files in `build`, declare them as outputs in `packages/<scope>/turbo.json` with `"extends": ["//"]`. Keep committed generated files checked by an uncached `check`.
4. Run `npm install --ignore-scripts` to add it to the lockfile, then `npm test`.

## Cache safety

- The cache is local, in `.turbo/cache` inside the checkout (git-ignored). There is no remote cache, so no other machine can write an entry this one reads.
- CI does not use Turborepo for its gates, and starts with an empty cache in any case.
- The lockfile, `.nvmrc`, `.npmrc`, the running Node and turbo versions, `turbo.json` and the wrapper are part of every key. A dependency or tool change therefore never reuses an old result.
- Delete `.turbo/` to clear the cache.
