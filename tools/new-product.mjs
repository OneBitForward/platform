// Creates a new product workspace with the studio's rules built in. Node built-ins only; no network, no install.
//
//   npm run new:product -- <name>
//
// <name>: 2 to 32 characters, lower-case letters, digits and single hyphens, starting with a letter and not
// ending with a hyphen, and not in RESERVED. It becomes the folder products/<name>, the package
// <scope>/<name> (the scope of the root package.json name, see repoScope in boundaries.mjs), the tag scope
// and the subdomain <name>.onebitforward.com.
//
// It writes the product layout (see docs/monorepo.md):
//   package.json, README.md, src/domain/index.mjs (pure domain code), src/app/ (UI), src/worker/ (Cloudflare),
//   prototype/index.html (static prototype on the design system), test/domain.test.mjs
// and adds the workspace to package-lock.json exactly as `npm install` would, so `npm ci` and the dependency
// policy pass without a network install. It never overwrites: the folder must not exist, and files are
// created exclusively. The lockfile update holds a lock file, so concurrent runs cannot lose an entry. On any
// error after the folder was created, the folder is removed again.

import { closeSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProjects, repoScope } from './boundaries.mjs';

export const DOMAIN = 'onebitforward.com';
/** The design system package of a scope ('@scope/design-system'). */
export const designSystemOf = scope => `${scope}/design-system`;
/** Subdomains kept for the company and infrastructure; a product cannot take them. The one list (docs link here). */
export const RESERVED = Object.freeze(['www', 'api', 'app', 'admin', 'mail', 'email', 'smtp', 'status', 'docs', 'cdn', 'static', 'assets', 'auth', 'login', 'account', 'billing', 'support', 'help', 'blog', 'dev', 'staging', 'test', 'preview', 'ds']);
export const LOCK_NAME = 'package-lock.json.new-product.lock';
const NAME_RE = /^[a-z][a-z0-9-]{0,30}[a-z0-9]$/;
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Returns an error message for an invalid name, or null. */
export function nameError(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    return 'the name must be 2 to 32 characters: lower-case letters, digits and hyphens, starting with a letter and not ending with a hyphen';
  }
  if (name.includes('--')) return 'the name must not contain two hyphens in a row';
  if (RESERVED.includes(name)) return `${name} is a reserved subdomain`;
  return null;
}

/** The files of a new product `name` in the organisation `scope` ('@scope', from repoScope). */
export function productFiles(name, scope) {
  if (typeof scope !== 'string' || !scope.startsWith('@')) throw new Error('productFiles needs the repository scope');
  const SCOPE = scope;
  const DESIGN_SYSTEM = designSystemOf(scope);
  const subdomain = `${name}.${DOMAIN}`;
  const pkg = {
    name: `${SCOPE}/${name}`,
    version: '0.0.0',
    private: true,
    studio: { type: 'product', scope: name },
    type: 'module',
    engines: { node: '>=24' },
    exports: { '.': './src/domain/index.mjs' },
    scripts: {
      build: 'node -e "console.log(\'nothing to build yet\')"',
      check: 'node --check src/domain/index.mjs',
      lint: `node -e "import('${DESIGN_SYSTEM}/validate').then(m => { process.exitCode = m.main(['.']) })"`,
      test: 'node --test',
    },
    dependencies: { [DESIGN_SYSTEM]: '*' },
  };
  const readme = `# ${name}

Product workspace created by \`npm run new:product\`. Replace the placeholders before the first real feature.

- **Subdomain:** \`${subdomain}\`
- **Specification:** \`docs/products/${name}/README.md\` (write it and get it approved before building)
- **Accent:** TODO: pick one of the design system accents (see \`packages/design-system/README.md\`), and set it in \`prototype/index.html\`
- **Character:** TODO: \`crisp\`, \`soft\` or \`editorial\`, also in \`prototype/index.html\`

## Layout

| Path | Holds |
| --- | --- |
| \`src/domain/\` | Domain rules and types. Pure: no I/O, no React, no Cloudflare APIs, so it is tested on its own. |
| \`src/app/\` | The UI (React), built from the design system. It calls the domain and the worker's API. |
| \`src/worker/\` | The Cloudflare Worker: HTTP API, D1 access, authorization. It enforces the domain rules on the server. |
| \`prototype/\` | A static prototype of the specification, built from design system components. It is served by the studio preview command, which serves the design system \`dist/\` at \`/ds/\`: absolute paths in the prototype may only be \`/ds/<file>\`. Not covered by the coverage gates. |
| \`test/\` | Tests (\`*.test.mjs\`), run by \`npm test\` here and by \`npm run test:ci\` at the root. |

## Rules

- Import shared code only from packages in \`packages/\`, by package name and only what their \`exports\` list. Never import another product; \`npm run boundaries\` fails if you do.
- Add a dependency with \`npm install --workspace ${SCOPE}/${name} --save-exact --ignore-scripts <package>@<version>\`, using a version published at least 14 days ago. See \`AGENTS.md\`.
- Tests run under \`npm run test:ci\` at the repository root, with the harness coverage gates.

## Commands

\`\`\`
npm run tasks:test -- --filter ${SCOPE}/${name}
npm run affected:test
\`\`\`
`;
  const domain = `// Domain rules for ${name}. Pure functions only: no I/O, no framework. Replace this placeholder.

export const product = Object.freeze({ name: '${name}', subdomain: '${subdomain}' });

export function describeProduct() {
  return \`\${product.name} (\${product.subdomain})\`;
}
`;
  const app = `# UI

The ${name} UI (React) goes here, built from \`${DESIGN_SYSTEM}\` components. Keep domain rules in \`../domain/\`.
`;
  const worker = `# Worker

The ${name} Cloudflare Worker goes here: the HTTP API, D1 access and authorization. It enforces the domain rules from \`../domain/\` on the server.
`;
  const prototype = `<!doctype html>
<html lang="en" data-character="crisp" data-accent="ember">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${name} prototype</title>
  <script src="/ds/theme-init.js"></script>
  <link rel="stylesheet" href="/ds/fonts-inter.css">
  <link rel="stylesheet" href="/ds/design-system.css">
</head>
<body>
  <main>
    <h1>${name}</h1>
    <p>Prototype of the specification in docs/products/${name}/. Replace this page with screens built from design system components.</p>
    <button type="button" class="ob-button ob-button--primary">Primary action</button>
  </main>
</body>
</html>
`;
  const test = `import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeProduct, product } from '../src/domain/index.mjs';

describe('${name} domain placeholder', () => {
  it('names the product and its subdomain', () => {
    assert.equal(product.name, '${name}');
    assert.equal(describeProduct(), '${name} (${subdomain})');
  });
});
`;
  return {
    pkg,
    files: [
      ['package.json', `${JSON.stringify(pkg, null, 2)}\n`],
      ['README.md', readme],
      ['src/domain/index.mjs', domain],
      ['src/app/README.md', app],
      ['src/worker/README.md', worker],
      ['prototype/index.html', prototype],
      ['test/domain.test.mjs', test],
    ],
  };
}

/** The lockfile with the new workspace added, as npm records a workspace (keys in npm's order). */
export function addToLockfile(lock, name, pkg) {
  if (!lock || lock.lockfileVersion !== 3 || !lock.packages || typeof lock.packages !== 'object') throw new Error('package-lock.json is not lockfileVersion 3');
  const dirKey = `products/${name}`;
  const linkKey = `node_modules/${pkg.name}`;
  const DESIGN_SYSTEM = designSystemOf(pkg.name.split('/')[0]);
  if (Object.hasOwn(lock.packages, dirKey) || Object.hasOwn(lock.packages, linkKey)) throw new Error(`package-lock.json already has ${dirKey} or ${linkKey}`);
  if (!Object.hasOwn(lock.packages, `node_modules/${DESIGN_SYSTEM}`)) throw new Error(`package-lock.json has no ${DESIGN_SYSTEM} workspace`);
  const entries = Object.entries(lock.packages).filter(([k]) => k !== '');
  entries.push([linkKey, { resolved: dirKey, link: true }]);
  entries.push([dirKey, { name: pkg.name, version: pkg.version, dependencies: { ...pkg.dependencies }, engines: { ...pkg.engines } }]);
  entries.sort(([a], [b]) => a.localeCompare(b, 'en'));
  return { ...lock, packages: Object.fromEntries([['', lock.packages['']], ...entries]) };
}

function lstatOrNull(path) {
  try { return lstatSync(path); } catch (e) {
    if (e.code === 'ENOENT') return null;
    throw e;
  }
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Writes the lockfile through an exclusively created temporary file and a rename. If the rename fails, the
 * temporary file is removed; a temporary file that already existed (not ours) is left alone.
 */
export function writeLockfile(lockPath, lock, { rename = renameSync, write = writeFileSync } = {}) {
  const tmp = `${lockPath}.${process.pid}.tmp`;
  const fd = openSync(tmp, 'wx'); // fails, leaving it alone, if the file is not ours
  try {
    write(fd, `${JSON.stringify(lock, null, 2)}\n`);
    closeSync(fd);
  } catch (e) {
    try { closeSync(fd); } catch { /* already closed */ }
    rmSync(tmp, { force: true });
    throw e;
  }
  try {
    rename(tmp, lockPath);
  } catch (e) {
    rmSync(tmp, { force: true });
    throw e;
  }
}

/** Takes the generator lock (an exclusively created file). Throws after `timeoutMs`. Returns a release function. */
export function acquireLock(root, timeoutMs = 10_000, { writePid = fd => writeFileSync(fd, `${process.pid}\n`) } = {}) {
  const path = join(root, LOCK_NAME);
  const start = Date.now();
  while (true) {
    try {
      const fd = openSync(path, 'wx');
      try {
        writePid(fd);
      } catch (e) {
        // A lock we created but could not record is closed and removed, so it never blocks later runs.
        closeSync(fd);
        unlinkSync(path);
        throw e;
      }
      return () => {
        closeSync(fd);
        unlinkSync(path);
      };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
    }
    if (Date.now() - start >= timeoutMs) throw new Error(`${LOCK_NAME} is held by another run; if no generator is running, delete it`);
    sleep(20);
  }
}

function create(root, name, log) {
  const productsDir = join(root, 'products');
  let rootPkg;
  try { rootPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch (e) {
    return { code: 2, message: `package.json cannot be read: ${e.message}` };
  }
  const scope = repoScope(rootPkg);
  if (!scope) return { code: 2, message: 'the root package.json name must be @<scope>/<name>; products are named with its scope' };
  if (rootPkg.name === `${scope}/${name}`) return { code: 2, message: `${name} is the root package's name` };
  const { projects } = loadProjects(root);
  const clash = projects.find(p => p.scope === name || p.name.toLowerCase() === `${scope}/${name}` || p.dir.endsWith(`/${name}`));
  if (clash) return { code: 2, message: `${name} is already used by ${clash.dir}` };
  const dir = join(productsDir, name);
  if (lstatOrNull(dir)) return { code: 2, message: `products/${name} already exists` };
  const lockPath = join(root, 'package-lock.json');
  const { pkg, files } = productFiles(name, scope);
  let lock;
  try {
    lock = addToLockfile(JSON.parse(readFileSync(lockPath, 'utf8')), name, pkg);
  } catch (e) {
    return { code: 2, message: e.message };
  }
  mkdirSync(dir); // not recursive: fails if something appeared in the meantime
  try {
    for (const [file, content] of files) {
      const path = join(dir, file);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, content, { flag: 'wx' });
    }
    writeLockfile(lockPath, lock);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    return { code: 1, message: `${e.message}; nothing was created` };
  }
  log(`Created products/${name} (${pkg.name}) and added it to package-lock.json.
Next:
  1. Write docs/products/${name}/README.md and get the specification approved.
  2. Pick the accent and character in products/${name}/README.md and prototype/index.html.
  3. Run npm ci and npm test, then open a pull request.`);
  return { code: 0 };
}

export function main(argv, { root = ROOT, log = console.log, error = console.error, lockTimeoutMs = 10_000 } = {}) {
  const args = argv.filter(a => a !== '--');
  if (args.length !== 1) {
    error('usage: npm run new:product -- <name>');
    return 2;
  }
  const name = args[0];
  const bad = nameError(name);
  if (bad) {
    error(`new:product: ${bad}`);
    return 2;
  }
  const productsStat = lstatOrNull(join(root, 'products'));
  if (!productsStat || productsStat.isSymbolicLink() || !productsStat.isDirectory()) {
    error('new:product: products/ must be a real folder');
    return 2;
  }
  let release;
  try { release = acquireLock(root, lockTimeoutMs); } catch (e) {
    error(`new:product: ${e.message}`);
    return 2;
  }
  try {
    // Everything that reads or writes shared state happens under the lock.
    const result = create(root, name, log);
    if (result.code) error(`new:product: ${result.message}`);
    return result.code;
  } finally {
    release();
  }
}

/* node:coverage ignore next */
if (import.meta.main) process.exitCode = main(process.argv.slice(2));
