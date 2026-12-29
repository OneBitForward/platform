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
- The package name is `<org>/<scope>`, where `<org>` is the scope of the root `package.json` name (`@onebitforward/platform`, so `@onebitforward/design-system`), in that exact case. No workspace takes the root's own name. The generator reads the scope from the same place (`repoScope` in `tools/boundaries.mjs`). An unscoped name looks like a folder in CSS `url()` and markup URLs, so `npm run boundaries` refuses it (`conformance`).

`products/` and `packages/` hold only project folders (with a `package.json`) and Markdown files.

### Product layout

`npm run new:product` creates this layout. See [products/README.md](../products/README.md#layout).

| Path | Holds |
| --- | --- |
| `src/domain/` | Pure domain rules and types. |
| `src/app/` | UI (React) on the design system. |
| `src/worker/` | The Cloudflare Worker. |
| `prototype/` | A static design system prototype of the specification. It is excluded from coverage, and its absolute paths may only be `/ds/<file>` (the design system `dist/`, served by the studio preview command). |
| `test/` | Tests. |

## Tasks

Each project defines four npm scripts. The boundary check fails if one is missing, because Turborepo silently skips a project without the script.

| Task | What it does | Cached |
| --- | --- | --- |
| `check` | Fast correctness checks. In the design system this is `build.mjs --check`, which compares the committed `dist/` with a fresh build. | Never. A stale `dist/` can never be hidden by a cache hit. |
| `build` | Builds the project. The design system writes `dist/**`, `demo/index.html` and `demo/foundations.css`, declared as outputs in `packages/design-system/turbo.json`. | Yes, by inputs. |
| `lint` | The design system validator on the project's UI files. | Yes. Declares no outputs. |
| `test` | `node --test` in the project. | Yes. Declares no outputs. |

`test` depends on the project's own `check` and on `check` of its dependencies. `build` and `lint` depend on `check` of their dependencies. A product therefore never builds or tests against a stale design system `dist/`.

Cache keys cover every file in the project that git does not ignore (`$TURBO_DEFAULT$`), plus `package-lock.json`, `.nvmrc`, `.npmrc`, `turbo.json`, `tools/run-tasks.mjs` and the Node and turbo versions (`STUDIO_TOOL_VERSIONS`). `envMode` is `strict`, so no other environment variable reaches a task.

### Running tasks

Always run Turborepo through the npm scripts. They call `tools/run-tasks.mjs`, which applies the safety settings below. Never run `turbo` or `npx turbo` directly; the boundary check fails on any `package.json` script that mentions `turbo`.

```
npm run tasks:test                                           # every project
npm run tasks:test -- --filter @onebitforward/design-system  # one project (and what it depends on)
npm run affected:test                                        # projects changed since the merge-base with origin/main, and their dependents
npm run affected:lint
npm run affected:build
npm run tasks:build:release                                  # build ignoring cache hits (--force)
```

`--filter` takes a workspace package name, and nothing else. `--force` runs every task again and rewrites the local cache. The wrapper turns it into `--cache=local:w`, because Turborepo's own `--force` also means "write to the remote cache".

`npm test` and `npm run test:ci` do not use Turborepo. CI runs `npm run test:ci` exactly as the studio quality gate expects: the boundary check, then every test once with coverage, writing `coverage/lcov.info` at the root. The Turborepo cache never decides whether CI passes.

### Tests

- Put tests in each project's `test/` folder.
- The root `node --test` (Node 26) runs:
  - every file named `*.test.*`, `*-test.*` or `*_test.*`;
  - every file inside a `test/` folder;
  - with the extensions `.js`, `.mjs`, `.cjs`, `.ts`, `.mts` and `.cts`.
- It does not run `*.spec.*` or `.tsx` test files.
- Coverage covers `packages/**/*.mjs`, `tools/**/*.mjs` and `products/**/*.{js,mjs,cjs,jsx,ts,tsx,mts,cts}`, except test files, `dist/` and `products/*/prototype/`. A test fails if the boundary check reads a source type that the coverage list does not include.

### Adding a dependency to one project

```
npm install --workspace @onebitforward/<name> --save-exact --ignore-scripts <package>@<version>
```

- Use a version published at least 14 days ago. Check with `npm view <package>@<version> time --json`. `.npmrc` refuses younger ones.
- Never add a package that declares an install script without the Product Director's approval. See [AGENTS.md](../AGENTS.md).
- Commit `package-lock.json` together with the `package.json` change.

## Offline and local-only

Turborepo's remote cache and telemetry are both off, and it never talks to a server. Neither a user's `turbo login` nor a repository link can change that.

- `turbo.json`:
  - `"remoteCache": { "enabled": false }`
  - `"noUpdateNotifier": true`
  - `"agentGuidance": false`: Turborepo does not edit `AGENTS.md`.
  - `"cacheDir": ".turbo/cache"`, which is git-ignored.
  - `"envMode": "strict"`
- No team, token, API URL, `futureFlags` or experimental feature in any `turbo.json` or `turbo.jsonc`. The boundary check's `turbo-config` rule enforces this on every pull request.
- `tools/run-tasks.mjs`:
  - Runs the platform binary `@turbo/<os>-<arch>/bin/turbo` directly, after checking that it is a regular file inside `node_modules` with the pinned version. The `turbo` JS shim is never used, because when the binary is missing it falls back to `npm install` (network, no lockfile, scripts on) or to x64 emulation. A missing binary fails with "run npm ci".
  - Passes `--cache=local:rw`.
  - Removes every `TURBO_*`, `VERCEL_*` and `*_proxy` variable from the environment.
  - Keeps a login token away from Turborepo, in two independent layers. In tests on 2.11.14, each layer alone stopped every request:
    - It sets `TURBO_TOKEN`, `TURBO_TEAM` and `TURBO_TEAMID` empty, which neutralises a `turbo login` token: without a token, Turborepo sends nothing.
    - It points `TURBO_CONFIG_DIR_PATH` (Turborepo's own config) and `VERCEL_CONFIG_DIR_PATH` (the Vercel CLI's `auth.json`, which Turborepo can also read) at an empty, private folder: `.turbo/no-user-config`, mode 0700. The user's config folders are therefore not read from their default places.
    - Without either layer, a user who ran `turbo login` has Turborepo post cache events to `/v8/artifacts/events` on every cacheable run, even with the remote cache disabled.
  - Refuses to run when `.turbo/config.json` (written by `turbo link`) exists.
  - Sets `TURBO_TELEMETRY_DISABLED=1`, `DO_NOT_TRACK=1` and `TURBO_NO_UPDATE_NOTIFIER=1`. Telemetry has no repository setting, only these variables.
  - Never passes `--experimental-otel-enabled`. The OpenTelemetry exporter would default to localhost ports 4317 and 4318.
- `tools/test/run-tasks.test.mjs` proves it. A fake home has a planted `turbo login` (token, team and API URL) and a Vercel CLI login (`auth.json`). The token, team, API, Vercel and proxy variables all point at a loopback listener.
  - As a positive control, the real binary on its own posts to the listener.
  - Through the wrapper, twice, the listener receives nothing.
- `tools/test/repo-config.test.mjs` also fails if a committed file names a turbo token, team, API or remote cache.

**Proof (2026-12-29).** The run used macOS `sandbox-exec` with a profile that denies all outbound network except loopback, including DNS through the system resolver socket.

- `npm run tasks:test` passed twice. The second run hit the cache.
- With the wrapper's environment, `turbo run check -vvv` logged no telemetry, HTTP or remote activity.
- As a positive control, the same run with telemetry left on logged a flushed telemetry queue, which the sandbox blocked.

`.npmrc` does not set `update-notifier=false`, because the harness dependency policy does not allow that key yet.

## Boundaries

`npm run boundaries` (`node tools/boundaries.mjs`) runs first in `npm test` and `npm run test:ci`. It reads, as data:

- the workspaces and every project's `package.json`;
- every `ts`/`jsconfig*.json` and the configs they extend;
- every `turbo.json`/`turbo.jsonc`;
- every source file.

In a git checkout it reads the files git lists (tracked, plus untracked files that are not ignored). Tracked files in `node_modules/`, `coverage/` or `.turbo/` are read, and ignored build output is not. The edge policy is one table at the top of the script (`EDGE_POLICY`): a product may use shared packages, and a shared package may use shared packages. It fails on:

**Projects and dependencies**

- A product that depends on or imports another product, through any `package.json` dependency field or any import. A shared package that depends on or imports a product.
- A dependency cycle between workspaces (`cycle`).
- An undeclared workspace import. The task graph comes from `package.json`, so an undeclared import would make `affected` miss dependents.
- A workspace dependency spec other than `"*"`, any `file:`, `link:`, `workspace:`, `portal:`, path or `npm:` alias that names a workspace, and a package name spelled with different case (`case-variant`).
- A deep import: another project's subpath that its `package.json` `exports` does not make public. Resolution follows Node's algorithm:
  - An exact key wins, even when its target is `null`.
  - Otherwise the best one-star pattern wins: the longest prefix, then the longest key.
  - Conditions: `node`, `import`, `module-sync`, `node-addons` and `default` for imports, `require` instead of `import` for `require()` calls, and `style`, `import` and `default` for CSS package imports (a bare name or `~name` in `@import`).
  - A selected `null` means unavailable.
  - `tools/test/boundaries-resolve.test.mjs` asks Node's own resolver every case.
  - One difference from Node is deliberate: without `exports`, only the package root is public.
- `package.json` `exports`, `main`, `module`, `browser`, `types`, `bin` or `typesVersions` targets outside the project.
- `imports` (`#x`) targets outside the project, or a `#x` that does not resolve through `imports` (same algorithm: an exact `null` beats any pattern).
- Dependency specs (`dependency-spec`), in every project and the root `package.json`:
  - Only registry versions are allowed: exact versions, plus ranges of digits and operators in `peerDependencies`. A workspace package must be `"*"`.
  - Paths, `file:`, `link:`, `workspace:`, `portal:`, git, URLs, `npm:` aliases and tags fail, in any case and with any spacing.
  - Projects may not set `overrides`, `resolutions` or bundled dependencies. The root may override, with exact versions only.
  - The root `package.json` may not depend on a product (`root-to-product`).

**Paths and loaders**

- Every specifier of every kind (JS, CSS, markup, `package.json` targets, tsconfig paths) must be in normal form before any other rule (`non-literal-import`). After one optional `?query` or `#fragment`, its `/`-separated segments are: a relative path (one leading `.`, or any number of leading `..`, then clean segments only), a bare or package name (clean segments only), a `#name` (clean segments), or a site-root path (`/` then clean segments). A clean segment is not empty, `.` or `..`. So `x/../../products/b`, `./a/../b`, `a//b` and `./.` fail. A `?query` or `#fragment` is allowed only on a relative or site-root path: on a package name or `#name` (`@x/b?x`, `react#y`, `a.png?v=1`) it fails, because bundlers drop it and resolve the name. Write `./a.png?v=1`. A specifier longer than 2048 characters fails. In CSS and markup, an `@scope/name/…` path is read as a package as well (bundlers fall back to `node_modules`): a workspace package is checked as one, and any other must be a declared dependency (`undeclared-dependency`). A path whose first segment is any workspace package name (an unscoped one too, which also fails `conformance`) is checked as that package. In markup, one trailing `/` is allowed (a link to a directory index, `href="../"`); elsewhere it fails. Module specifiers (`import`, `require`, `import()`, `import.meta.resolve`, `require.resolve`) take no scheme but `node:` with clean segments (`url-import`; `file:` is `outside-project`).

- One character policy for every specifier the check reads: JS imports, `require()`, `new URL(…, import.meta.url)`, workers and worklets, CSS `@import`, `url()` and file functions, markup URL attributes, `package.json` `exports`/`imports`/`main`/… targets and tsconfig paths. After the language's own decoding (CSS escapes, JS string escapes), a specifier may hold only `A-Z a-z 0-9 . _ - / @ # ? = + ,`, with `:` only after a known scheme (`node:`, `http:`, `https:`, `data:`, `blob:`, `file:`, `mailto:`, `tel:`) and `*` only in patterns (`exports`, `imports`, tsconfig, `import.meta.glob`). Anything else fails (`non-literal-import`): a backslash (a `/` to browsers), whitespace and control characters (stripped by browsers), `%` (percent-encoded `..`), `~` (a bundler package prefix), `& ; [ ] { } * ! $ |`, quotes and non-ASCII. So a `data:` URL with markup or `%`, or a URL with `&`, fails too. Relative specifiers must stay in the project under every reading: as a browser resolves a URL against the file (`new URL(spec, file)`, `?query` and `#fragment` dropped), and as Node's CommonJS resolver, esbuild and tsc join it as a path (where `?` and `#` are filename characters). A `/` after the first `?` or `#` fails (`non-literal-import`); `./a.css?raw` and `#internal/x` pass.
- In scripts (`.js`, `.mjs`, `.cjs`, `.ts` and the rest), no specifier of any kind may start with `/` (a site-root, protocol-relative or filesystem path) or use `file:`, `blob:`, `javascript:` or `vbscript:` (`outside-project`); `data:` fails for workers and URLs (`outside-project`) and imports (`url-import`). A prototype page loads `/ds/` files with `<script src>`, not from a script. `new URL(literal, base)` is read only with `import.meta.url` as the base: as a worker, worklet or service-worker argument any other base fails, and anywhere a `..` literal with another base fails (`non-literal-import`). With `import.meta.url`, the literal must start with `./` or `../` (`non-literal-import`): Vite resolves anything else through its resolver with a `node_modules` fallback, so `new URL('@onebitforward/b', import.meta.url)` or `new URL('b/w.js', import.meta.url)` could load another product, and a URL or `.` alone is refused too. `./w.js?worker` and `./i.svg#m` pass.

- A relative or `file:` path that leaves the project. It counts only a real `..` segment, so a folder named `..assets` is fine. This covers:
  - JS imports, `declare module '…'`, `new URL(path, import.meta.url)`, `new Worker('…')`, `importScripts()`, worklet `addModule()`, `serviceWorker.register()`, `import.meta.glob()` patterns and `/// <reference path|types>`;
  - CSS `@import`, `url()`, `image-set()`, `-webkit-image-set()`, `image()`, `cross-fade()` and `src()`. CSS escapes are undone, comments are removed, and both the raw and the cleaned text are read. A statement longer than 4096 characters fails (`input`). `@import` takes one quoted string or one `url()`, then optional `layer`, `supports()` or media, up to `;`; anything else fails (`non-literal-import`). `url()` holds exactly one quoted string or one plain URL token (letters, digits and `. _ ~ : / ? # % = & , ; - [ ]`), with optional spaces. A file function's arguments may be only quoted strings (each one checked as a path), numbers and `1x`/`2dppx`/`300dpi`/`50%` descriptors, `type("…")`/`format("…")` and nested `url(…)`. Anything else (`+` concatenation, a function call, `~"…"`, a `$variable`, `#{…}` or `@{…}` interpolation, `var()` or a comment) fails (`non-literal-import`).
- Absolute (site-root) paths (`absolute-path`). Where `/` points depends on the server, so they fail everywhere except a product prototype, where only `/ds/<file>` is allowed.
- Imports it cannot check, which fail closed:
  - `import()`, `require()`, `require.resolve()`, `import.meta.resolve()`, `import.meta.glob()`, `new Worker()`, `importScripts()`, `addModule()`, or `serviceWorker.register()` with a computed argument, and an unreadable `/// <reference>`;
  - `require` used as a value, `module[...]`, `module.constructor`, calls of `arguments[n]` (the CommonJS wrapper's `require`), and computed access on `import.meta` (`import.meta[...]`);
  - `createRequire`, `_load`, `getBuiltinModule`, `process.dlopen`, `process.binding`, `eval()`, `Function()`, and any import of `node:module` (`unsafe-loader`);
  - HTML built from strings: `innerHTML`, `outerHTML`, `insertAdjacentHTML`, `document.write`, computed `document[...]`, `srcdoc`, `setHTMLUnsafe`, `createContextualFragment`, `DOMParser`'s `parseFromString` (`html-sink`);
  - `http:`, `https:`, `data:` and `blob:` imports.

**Markup: a strict subset of HTML and SVG**

HTML and SVG files (in every project) must stay inside a strict subset. The check does not try to read markup the way a browser does; whatever falls outside the subset fails, with a message saying what to write instead.

- Markup is well formed and balanced. Every element except the void HTML elements (`area`, `base`, `br`, `col`, `embed`, `hr`, `img`, `input`, `link`, `meta`, `source`, `track`, `wbr`) has an explicit end tag: no omitted `</p>`, `</li>`, `</td>` or `</option>`. Every end tag closes the innermost open element: exactly as written inside SVG, in any case in HTML. A stray, mismatched or misnested end tag (`</p>` or `</br>` inside `<svg>`, `</x:svg>`) fails, and so does an element still open at the end of the file. Element names have no prefix (`x:svg`, `svg:g`), in `.html` and `.svg` files. `/>` is allowed only on void HTML elements and on SVG elements inside SVG, never on `<style>` or `<script>`.
- Inside `<svg>` (inline or an `.svg` file), only the SVG elements in `SVG_ELEMENTS` may appear, spelled as SVG spells them (`linearGradient`, not `lineargradient`). An HTML tag such as `<p>` or `<font>` inside SVG fails, so the check never has to follow the browser out of SVG. Only the SVG and XLink namespaces may be declared.
- Text-only content, the same in every context: `<textarea>`, `<title>`, `<desc>`, `<option>`, `<style>` and `<script>` may not contain `<` before their end tag. A JSON data block may not contain `<!--` or `</script`. A `<select>` holds only `<option>`, `<optgroup>` and `<hr>`.
- Every attribute value is double- or single-quoted (`markup`). Attributes are separated by spaces, with no spaces around `=` and no duplicates.
- URL attributes (`src`, `href`, `srcset`, `action`, `formaction`, `data`, `poster`, `ping`, `xlink:href` and the rest of `URL_ATTRS`) and `style` attributes may not contain `&` (so no character references), a backslash, a tab, a newline or a control character (`markup-url`). Their values are checked as paths, and `style` goes through the CSS scanner.
- No inline executable code (`inline-script`):
  - `<script>` needs a quoted `src` and an empty body, except JSON data blocks (`application/json`, `application/ld+json`);
  - import maps (`importmap`), speculation rules and other script types fail;
  - any `on*` attribute fails;
  - `javascript:`, `data:`, `vbscript:` and `blob:` URLs fail;
  - in SVG (inline or `.svg` files), `<script>`, `<foreignObject>`, and `<set>`/`<animate*>` that target `href` fail.
- Not allowed (`markup`): `<base>`, `<meta http-equiv>`, `srcdoc`, `xml:base`, `<iframe>`, `<object>`, `<embed>`, `<portal>`, `<noscript>`, `<noembed>`, `<noframes>`, `<xmp>`, `<plaintext>`, `<listing>`, `<math>` and similar.
- Only `<!doctype html>`, comments that hold only text (no `<`, `>` or `--` inside), and an `<?xml version="…" encoding="…" standalone="…"?>` declaration at the start of an `.svg` file. No CDATA, no `<?xml-stylesheet?>`, and no other `<!…>` or `<?…?>`.
- In SVG, attribute values may not contain `&` or backslashes, and presentation attributes with `url()` are checked. A `<style>` may not contain `<` or `&`.
- Caps are problems, never skips (`input`):
  - a start tag of 16 KB;
  - an attribute value of 8 KB;
  - 256 attributes;
  - SVG nested 256 deep, and elements nested 1024 deep;
  - a file of 2 MB.

  The scan stops at the first structural problem, so it is linear.

The design system's own gallery and sample markup are inside the subset, so the rule applies to shared packages as well as products.

**Configs**

- TypeScript and JavaScript configs:
  - `paths`, `baseUrl`, `rootDirs`, `typeRoots`, `outDir`, `include`, `files` or `references` that leave the project;
  - `types` entries that are paths outside the project, or packages that break the edge rules;
  - `extends` into another project, except through that package's exports.
- Root configs, and any base they extend, may not set `paths`, `baseUrl`, `rootDirs`, `typeRoots` or `types`, and may not extend or reference into any project. A config that cannot be parsed fails.
- Turbo configs (`turbo-config`):
  - a remote cache, or a team, token or API;
  - `env` or `passThroughEnv`, or `globalEnv` other than `STUDIO_TOOL_VERSIONS`;
  - `inputs` or `outputs` with `..` or an absolute path; `outputs` must be plain globs (no `{}`, `()`, `[]`, `|`, `?`, `~`, a backslash, `..` anywhere, or a leading `/`);
  - `inputs` that exclude everything;
  - a cached `check`, or `check` outputs;
  - package configs that do not extend `["//"]`;
  - a package config that sets anything but `outputs` (and `outputLogs`) on `build`, `check`, `lint` or `test`, or names a `package#task`: `dependsOn`, `inputs`, `cache`, `env` and `passThroughEnv` of the standard tasks come only from the root `turbo.json`. A package may add tasks of its own. (The design system needs a package config to declare its build outputs, so package configs stay, narrowed.)
  - unknown keys, or a `turbo` key in `package.json`;
  - a committed `.turbo/` folder anywhere, a root `turbo.lock`, or a `microfrontends.json`.

**Stylesheets: plain CSS only**

The platform's stylesheets are plain CSS, with `@layer` and custom properties. Sass, Less, Stylus and PostCSS source is not part of the stack:

- `.scss`, `.sass`, `.less`, `.styl`, `.stylus`, `.pcss` and `.postcss` files anywhere in a project fail (`file-type`), whatever they hold.
- A `sass`, `sass-embedded`, `node-sass`, `dart-sass`, `less`, `stylus`, `postcss-scss`, `postcss-sass`, `postcss-less`, `postcss-styl`, `sass-loader`, `less-loader` or `stylus-loader` dependency in any `package.json`, the root included, fails (`stack`).
- In markup, a `<style>` with any `lang` attribute (Vue/Svelte style: `lang="scss"`) or a `type` other than `text/css`, and a `<link>` with `rel="stylesheet/less"` (or any `stylesheet/…`) or a preprocessor `type` (`text/less`, `text/x-scss`, …), fail (`stack`).
- CSS Modules are not part of the stack either: `*.module.css` files fail (`file-type`), and `composes:`, `@value`, `:import(` and `:export` in any CSS fail (`stack`).
- Build-tool configuration lives at the repository root, where it is reviewed. In a project, `vite.config.*`, `vitest.config.*`, `postcss.config.*`, `.postcssrc*`, `lightningcss.config.*`, `rollup.config.*`, `esbuild.config.*`, `webpack.config.*`, `babel.config.*`, `.babelrc*`, `svelte.config.*`, `tailwind.config.*` and `.browserslistrc` fail (`file-type`), and a `postcss`, `browserslist` or `babel` key in a project `package.json` fails (`conformance`).

Adding a preprocessor needs an architecture decision by the Director, plus an extension of the boundary check that reads its syntax, reviewed by the security gate. Preprocessors resolve imports, load paths and functions the plain-CSS scanner does not model.

**Files and conformance**

- Conformance:
  - a project script with `..`, an absolute path or `~`, `cd`, `$(…)`, backticks or a `$VARIABLE`, also after quotes and backslashes are removed (`.\./b`, `.''.`): a project script runs plain commands on its own files;
  - a project without `build`, `check`, `lint` and `test` scripts;
  - a product without `README.md`;
  - any script that mentions `turbo`;
  - a `postcss`, `browserslist` or `babel` key in a project `package.json`.
- Files it does not read and does not know to be inert (`file-type`), such as:
  - `.vue`, `.svelte`, `.astro`, `.mdx`, `.wasm`, `.node` or `.sh`;
  - `.map` and `.webmanifest`, which hold paths;
  - `README.vue` or `.gitkeep.mdx`: a name such as `README` is inert only without an extension.

  Extend the check before using such a file. Inert types are listed in `INERT_EXT` and `INERT_NAMES`.
- Symbolic links inside a project, or a project folder that is a link.
- Cycles: the first 20 are listed, and the rest are counted.

It sees:

- `import`, `export ... from` and side-effect imports;
- `import type` and `import x = require()`;
- dynamic imports;
- `require`, including escaped identifiers such as `requir\u0065`;
- imports inside template expressions.

The scan is linear: a hand-written tokenizer, bounded scans for CSS and markup, and bounded regular-expression backstops for literal specifiers that a mis-parse could hide. Tests feed 2 MB inputs (the file size cap) of each hostile shape the gates found. Each must finish in 1 s, or in 5 times a benign 2 MB script measured in the same run, whichever is longer (coverage instrumentation on a small CI runner is several times slower). On a laptop the slowest took under 200 ms during a full parallel test run. The quadratic cases fixed in review took 5 to 8 s. Text that looks like an import inside a comment or a string also counts (fail closed).

**Limits.** These are not seen:

- File reads at run time (`fs.readFile('../../products/x/...')`), URLs assigned at run time (`el.src = '…'`, `fetch('…')`, `setAttribute`), and paths built in shell scripts.
- Indirection the tokenizer cannot follow:
  - `require` or `module` reached through an alias (`const m = module; m['re' + 'quire'](…)`);
  - `arguments` stored and called later;
  - `globalThis[name]`.

  Direct `module[...]` and `arguments[n](…)` fail.
- Bundler configuration such as Vite `resolve.alias`, and Wrangler's `main`. When products adopt Vite and Wrangler, extend the check to their configs.
- Paths inside JSON data files (for example a web manifest named `manifest.json`).
- Remote and protocol-relative URLs in CSS and HTML (`https://…`, `//cdn…`). A remote-content policy is a later decision.
- Run-time filesystem and process access through `node:` built-ins (`node:fs`, `node:child_process`, `node:worker_threads` with a computed path).
- How esbuild, Vite and tsc resolve paths was read from their resolvers' documented behaviour, not executed against these fixtures.
- Tools that read their own configuration from `package.json`: `postcss`, `browserslist` and `babel` keys fail today; when another such tool is adopted, add its key and config file names to the build-config list.
- Scripts are arbitrary programs. The check refuses only the obvious escapes in project scripts (above); what a script's program does is controlled by review, not by this check. Root scripts are not checked.
- `import.meta` aliased (`const m = import.meta; m.resolve(…)`) is not tracked. `resolve` only returns a string; loading it still needs an import the check reads.
- How bundlers read bare names was taken from Vite's and esbuild's resolver code and one esbuild-derived runtime, not executed with Vite.
- Bun as a runtime is not part of the stack; its resolver is not modelled.
- Vite's handling of `new URL` and HTML module scripts was taken from its plugin code. Bare-name readings were tested with a model of a bundler's resolver, not with a real bundler.
- Case: on macOS (case-insensitive) `./Foo.mjs` and `./foo.mjs` name the same file inside a project. Names that differ only in case are not compared.
- Imports in files outside every project (root `tools/`, `.github/`). npm links every workspace into the root `node_modules`, so a root script could import a product without declaring it; root files are tooling and are reviewed, not boundary-checked.
- Markdown and text files: `.md` and `.txt` are inert, so HTML written inside them is not scanned. Nothing serves them as pages here; MDX, which would run them, is refused.
- Code generated at build time.
- Files that git ignores.

It is a guard against mistakes and shortcuts, not a sandbox. Code review and the architecture gate still apply.

## Affected runs

`npm run affected:<task>` (`tools/run-tasks.mjs <task> --affected`) is for local use. It runs the task for projects changed since `git merge-base HEAD origin/main`, and for their dependents, comparing commits.

- Changes to `docs/` and to Markdown files outside every project affect nothing. With only those, nothing runs.
- It runs every project, and prints why, when:
  - the clone is shallow;
  - `origin/main` is missing, or there is no merge-base;
  - any other file outside every project changed (lockfile, root config, `tools/`, `.github/` and so on);
  - a project has staged, unstaged or untracked changes (turbo's affected comparison reads commits only). Commit them for an affected run.

**CI runs everything.** Every pull request runs the full `npm run test:ci`. The Director decided against affected-only CI for now. The coverage gates (total, per file, changed lines) are computed over the whole repository, as before.

**When to revisit:** when the CI `test` job takes more than about 10 minutes. It would need:

- In the studio's `.github/workflows/reusable-quality.yml`, job `test`: `actions/checkout` with `fetch-depth: 0`, so `origin/main` and the merge-base exist. `tools/run-tasks.mjs` treats any shallow clone as unknown and runs everything.
- A PR test command, for example `npm run test:ci:affected`, that writes `coverage/lcov.info` for the affected projects only. Under `--test-coverage-include-all`, every unaffected file would show 0 % and fail the per-file floor, so the include list must be narrowed to the affected projects and `tools/`.
- Full coverage on pushes to `main` and a nightly scheduled run, as the authoritative totals. The coverage comment's base measurement would stay a full run.

## Adding a product

```
npm run new:product -- <name>
```

`<name>` is 2 to 32 characters: lower-case letters, digits and single hyphens. It starts with a letter, does not end with a hyphen, and must not be an existing project's name or scope, or the root package's name (`platform`). It must also not be a reserved subdomain. The one list of reserved subdomains is `RESERVED` in `tools/new-product.mjs`; it includes `ds`, the prototype asset path.

The generator:

- creates `products/<name>/` in the layout above:
  - `package.json`: private, `<org>/<name>` (`@onebitforward/<name>`, the root `package.json`'s scope), tags, the four tasks, and `<org>/design-system` as `"*"`;
  - `README.md`, with the subdomain `<name>.onebitforward.com`, accent and character placeholders, the layout and the dependency command;
  - `src/domain/index.mjs` and its test;
  - `src/app/` and `src/worker/` stubs;
  - `prototype/index.html`, a page on `/ds/design-system.css`.
- adds the workspace to `package-lock.json` byte for byte as `npm install` would, so `npm ci` and the dependency policy pass without a network install. It registers nothing else.
- holds `package-lock.json.new-product.lock` while it reads and writes, so concurrent runs cannot lose an entry.
- refuses to overwrite. The folder must not exist and files are created exclusively. On any error it removes what it created.

Then follow [products/README.md](../products/README.md): write the specification, choose the accent and character, and open a pull request.

## Adding a shared package

1. Create `packages/<scope>/package.json` with:
   - the name `@onebitforward/<scope>` (the root `package.json`'s scope and the folder name);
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
