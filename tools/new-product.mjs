// Creates a new product workspace with the studio's rules built in. Node built-ins only; no network, no install.
//
//   npm run new:product -- <name>
//
// <name>: 2 to 32 characters, lower-case letters, digits and single hyphens, starting with a letter and not
// ending with a hyphen. It becomes the folder products/<name>, the package @onebitforward/<name>, the tag
// scope and the subdomain <name>.onebitforward.com.
//
// It writes products/<name>/ (package.json, README.md, src/index.mjs, test/index.test.mjs) and adds the
// workspace to package-lock.json exactly as `npm install` would, so `npm ci` and the dependency policy pass
// without a network install. It never overwrites: the folder must not exist, and files are created
// exclusively. On any error after the folder was created, the folder is removed again.

import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadProjects } from './boundaries.mjs';

export const SCOPE = '@onebitforward';
export const DOMAIN = 'onebitforward.com';
export const DESIGN_SYSTEM = '@onebitforward/design-system';
// Subdomains kept for the company and infrastructure; a product cannot take them.
export const RESERVED = new Set(['www', 'api', 'app', 'admin', 'mail', 'email', 'smtp', 'status', 'docs', 'cdn', 'static', 'assets', 'auth', 'login', 'account', 'billing', 'support', 'help', 'blog', 'dev', 'staging', 'test', 'preview']);
const NAME_RE = /^[a-z][a-z0-9-]{0,30}[a-z0-9]$/;
const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

/** Returns an error message for an invalid name, or null. */
export function nameError(name) {
  if (typeof name !== 'string' || !NAME_RE.test(name)) {
    return 'the name must be 2 to 32 characters: lower-case letters, digits and hyphens, starting with a letter and not ending with a hyphen';
  }
  if (name.includes('--')) return 'the name must not contain two hyphens in a row';
  if (RESERVED.has(name)) return `${name} is a reserved subdomain`;
  return null;
}

export function productFiles(name) {
  const subdomain = `${name}.${DOMAIN}`;
  const pkg = {
    name: `${SCOPE}/${name}`,
    version: '0.0.0',
    private: true,
    studio: { type: 'product', scope: name },
    type: 'module',
    engines: { node: '>=24' },
    exports: { '.': './src/index.mjs' },
    scripts: {
      build: 'node -e "console.log(\'nothing to build yet\')"',
      check: 'node --check src/index.mjs',
      lint: 'node -e "import(\'@onebitforward/design-system/validate\').then(m => { process.exitCode = m.main([\'.\']) })"',
      test: 'node --test',
    },
    dependencies: { [DESIGN_SYSTEM]: '*' },
  };
  const readme = `# ${name}

Product workspace created by \`npm run new:product\`. Replace the placeholders before the first real feature.

- **Subdomain:** \`${subdomain}\`
- **Specification:** \`docs/products/${name}/README.md\` (write it and get it approved before building)
- **Accent:** TODO: pick one of the design system accents (see \`packages/design-system/README.md\`)
- **Character:** TODO: \`crisp\`, \`soft\` or \`editorial\`

## Rules

- Import shared code only from packages in \`packages/\`, by package name and only what their \`exports\` list. Never import another product; \`npm run boundaries\` fails if you do.
- Dependencies are exact versions, at least 14 days old, installed with install scripts off. See \`AGENTS.md\`.
- Tests run under \`npm run test:ci\` at the repository root with the harness coverage thresholds.

## Commands

\`\`\`
npm test --workspace ${SCOPE}/${name}
npm run affected:test
\`\`\`
`;
  const index = `// Placeholder entry point for ${name}. Replace it with the product's code.

export const product = Object.freeze({ name: '${name}', subdomain: '${subdomain}' });

export function describeProduct() {
  return \`\${product.name} (\${product.subdomain})\`;
}
`;
  const test = `import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { describeProduct, product } from '../src/index.mjs';

describe('${name} placeholder', () => {
  it('names the product and its subdomain', () => {
    assert.equal(product.name, '${name}');
    assert.equal(describeProduct(), '${name} (${subdomain})');
  });
});
`;
  return { pkg, files: [['package.json', `${JSON.stringify(pkg, null, 2)}\n`], ['README.md', readme], ['src/index.mjs', index], ['test/index.test.mjs', test]] };
}

/** The lockfile with the new workspace added, as npm records a workspace (keys in npm's order). */
export function addToLockfile(lock, name, pkg) {
  if (!lock || lock.lockfileVersion !== 3 || !lock.packages || typeof lock.packages !== 'object') throw new Error('package-lock.json is not lockfileVersion 3');
  const dirKey = `products/${name}`;
  const linkKey = `node_modules/${pkg.name}`;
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

export function main(argv, { root = ROOT, log = console.log, error = console.error } = {}) {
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
  const productsDir = join(root, 'products');
  const productsStat = lstatOrNull(productsDir);
  if (!productsStat || productsStat.isSymbolicLink() || !productsStat.isDirectory()) {
    error('new:product: products/ must be a real folder');
    return 2;
  }
  const { projects } = loadProjects(root);
  const clash = projects.find(p => p.scope === name || p.name === `${SCOPE}/${name}` || p.dir.endsWith(`/${name}`));
  if (clash) {
    error(`new:product: ${name} is already used by ${clash.dir}`);
    return 2;
  }
  const dir = join(productsDir, name);
  if (lstatOrNull(dir)) {
    error(`new:product: products/${name} already exists`);
    return 2;
  }
  const lockPath = join(root, 'package-lock.json');
  const { pkg, files } = productFiles(name);
  let lock;
  try {
    lock = addToLockfile(JSON.parse(readFileSync(lockPath, 'utf8')), name, pkg);
  } catch (e) {
    error(`new:product: ${e.message}`);
    return 2;
  }
  mkdirSync(dir); // not recursive: fails if something appeared in the meantime
  try {
    for (const [file, content] of files) {
      const path = join(dir, file);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, content, { flag: 'wx' });
    }
    const tmp = `${lockPath}.${process.pid}.tmp`;
    writeFileSync(tmp, `${JSON.stringify(lock, null, 2)}\n`, { flag: 'wx' });
    renameSync(tmp, lockPath);
  } catch (e) {
    rmSync(dir, { recursive: true, force: true });
    error(`new:product: ${e.message}; nothing was created`);
    return 1;
  }
  log(`Created products/${name} (${pkg.name}) and added it to package-lock.json.
Next:
  1. Write docs/products/${name}/README.md and get the specification approved.
  2. Pick the accent and character in products/${name}/README.md.
  3. Run npm ci and npm test, then open a pull request.`);
  return 0;
}

/* node:coverage ignore next */
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
