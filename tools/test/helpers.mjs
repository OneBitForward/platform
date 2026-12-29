// Test helpers: fixture repositories in temporary folders.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { scriptSpecifiers } from '../boundaries.mjs';

const made = [];

/** Writes `files` (path -> string or object, objects as JSON) into a new temporary folder. */
export function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'platform-tools-'));
  made.push(root);
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), typeof content === 'string' ? content : `${JSON.stringify(content, null, 2)}\n`);
  }
  return root;
}

export function cleanup() {
  while (made.length) rmSync(made.pop(), { recursive: true, force: true });
}

export function track(dir) {
  made.push(dir);
  return dir;
}

export const SCRIPTS = Object.freeze({ build: 'node -e 0', check: 'node -e 0', lint: 'node -e 0', test: 'node --test' });
export const TURBO = Object.freeze({
  $schema: './node_modules/turbo/schema.json', noUpdateNotifier: true, agentGuidance: false, remoteCache: { enabled: false },
  cacheDir: '.turbo/cache', envMode: 'strict', globalDependencies: ['package-lock.json'], globalEnv: ['STUDIO_TOOL_VERSIONS'],
  tasks: { check: { cache: false }, build: { outputs: [] }, lint: {}, test: { dependsOn: ['check'] } },
});

/** A repository with one shared package (packages/ui) and two products (products/a, products/b). */
export function baseRepo(overrides = {}) {
  const files = {
    'package.json': { name: '@x/root', private: true, workspaces: ['packages/*', 'products/*'] },
    'turbo.json': TURBO,
    'products/a/README.md': '# a\n',
    'products/b/README.md': '# b\n',
    'packages/ui/package.json': {
      name: '@x/ui', version: '1.0.0', studio: { type: 'shared', scope: 'ui' }, scripts: SCRIPTS,
      exports: { '.': './index.mjs', './button': './src/button.mjs', './icons/*': './icons/*', './private/*': null },
    },
    'packages/ui/index.mjs': "export * from './src/button.mjs';\n",
    'packages/ui/src/button.mjs': 'export const button = 1;\n',
    'packages/ui/src/internal.mjs': 'export const secret = 1;\n',
    'products/a/package.json': { name: '@x/a', version: '0.0.0', studio: { type: 'product', scope: 'a' }, scripts: SCRIPTS, exports: { '.': './src/index.mjs' }, dependencies: { '@x/ui': '*' } },
    'products/a/src/index.mjs': "import { button } from '@x/ui';\nimport { button as b2 } from '@x/ui/button';\nimport fs from 'node:fs';\nimport './local.mjs';\nexport const a = button + b2;\n",
    'products/a/src/local.mjs': 'export {};\n',
    'products/b/package.json': { name: '@x/b', version: '0.0.0', studio: { type: 'product', scope: 'b' }, scripts: SCRIPTS, exports: { '.': './src/index.mjs' } },
    'products/b/src/index.mjs': 'export const b = 2;\n',
  };
  for (const [k, v] of Object.entries(overrides)) {
    if (v === undefined) delete files[k];
    else files[k] = v;
  }
  return fixture(files);
}

let budget = null;
/**
 * The time a 2 MB hostile input may take: 1 s, or 5 times a benign 2 MB script measured in this process,
 * whichever is larger. Coverage instrumentation and small CI runners slow everything several times; a
 * quadratic scan is still slower than the budget by far (the cases the gates found took 5 to 8 s on a laptop).
 */
export function linearBudget() {
  if (budget === null) {
    const N = 2 * (1 << 20);
    const benign = "import { x } from './a.mjs';\nconst y = x + 1;\n".repeat(Math.ceil(N / 46)).slice(0, N);
    scriptSpecifiers(benign); // warm up
    const start = performance.now();
    scriptSpecifiers(benign);
    budget = Math.max(1000, 5 * (performance.now() - start));
  }
  return budget;
}
