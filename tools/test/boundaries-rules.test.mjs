// Rules added in review round 1: markup, file types, case, CSS/Sass/Less, loaders, turbo config, cycles,
// prototypes, conformance, config chains, git file listing and linear time.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkRepo, decodeCssEscapes, decodeHtmlEntities, EDGE_POLICY, findCycles, markupSpecifiers, parseJsonc, scriptSpecifiers, styleSpecifiers, turboConfigProblems, within } from '../boundaries.mjs';
import { baseRepo, cleanup, SCRIPTS, TURBO } from './helpers.mjs';

after(cleanup);

const rules = (root, opts) => checkRepo(root, opts).problems.map(p => `${p.file}:${p.rule}`);
const expectRule = (root, file, rule, opts) => {
  const found = rules(root, opts);
  assert.ok(found.includes(`${file}:${rule}`), `expected ${file}:${rule}, got ${JSON.stringify(found)}`);
};
const clean = (root, opts) => assert.deepEqual(rules(root, opts), []);
const withFile = (file, content, extra = {}) => baseRepo({ [file]: content, ...extra });
const pkgA = extra => ({ name: '@x/a', studio: { type: 'product', scope: 'a' }, scripts: SCRIPTS, dependencies: { '@x/ui': '*' }, ...extra });

describe('markup (B2)', () => {
  const html = 'products/a/index.html';
  it('unquoted attribute values are read', () => {
    expectRule(withFile(html, '<script type=module src=../b/src/index.mjs></script>\n'), html, 'outside-project');
    expectRule(withFile(html, '<link rel=modulepreload href=../b/src/index.mjs>\n'), html, 'outside-project');
    expectRule(withFile(html, '<img src=../b/x.png alt=x>\n'), html, 'outside-project');
    expectRule(withFile(html, '<IMG SRC=../b/x.png>\n'), html, 'outside-project');
  });
  it('character references, tabs and backslashes are undone before resolving', () => {
    for (const src of ['&#46;&#46;/b/src/index.mjs', '&#x2e;&#x2E;/b/x', '&period;&period;&sol;b/x', '.&#9;./b/x', '..\\b\\x', ' ../b/x ', '%2e%2e/b/x']) {
      expectRule(withFile(html, `<script type="module" src="${src}"></script>\n`), html, 'outside-project');
    }
    expectRule(withFile(html, '<a href="&bogus;/x">x</a>\n'), html, 'outside-project');
    assert.deepEqual(decodeHtmlEntities('&amp;&#65;&#x42;&#0;&lt'), { text: '&AB\uFFFD<', unknown: [] });
  });
  it('srcset, style attributes and <style> blocks are read', () => {
    expectRule(withFile(html, '<img srcset="./a.png 1x, ../b/x.png 2x">\n'), html, 'outside-project');
    expectRule(withFile(html, '<div style="background: url(../b/x.png)"></div>\n'), html, 'outside-project');
    expectRule(withFile(html, '<style>\n@import "../b/x.css";\n</style>\n'), html, 'outside-project');
    clean(withFile(html, '<img srcset="./a.png 1x, ./b.png 2x,"><div style="color: red"></div><style>.x{}</style>\n'));
  });
  it('import maps fail in any spelling', () => {
    for (const tag of ['<script type="importmap">', '<script type=importmap>', "<SCRIPT TYPE='ImportMap'>", '<script type="&#105;mportmap">']) {
      expectRule(withFile(html, `${tag}{"imports":{}}</script>\n`), html, 'importmap');
    }
  });
  it('JSON script blocks are data; module scripts are read', () => {
    clean(withFile(html, '<script type="application/ld+json">{"x":"import(\\"../b\\")"}</script>\n'));
    expectRule(withFile(html, '<script type=module>import "@x/b";</script>\n'), html, 'product-to-product');
    expectRule(withFile(html, '<script type="module" data-x=">">import "@x/b";</script>\n'), html, 'product-to-product');
  });
  it('an unterminated or oversized start tag does not hang', () => {
    assert.deepEqual(markupSpecifiers(`<script ${'a'.repeat(9000)}`).specs, []);
    assert.deepEqual(markupSpecifiers('<style').specs, []);
  });
});

describe('file listing and types (R2)', () => {
  it('fails on source types it does not read', () => {
    for (const ext of ['vue', 'svelte', 'astro', 'mdx', 'wasm', 'php', 'sh']) {
      expectRule(withFile(`products/a/src/x.${ext}`, 'x'), `products/a/src/x.${ext}`, 'file-type');
    }
  });
  it('accepts inert assets', () => {
    const root = baseRepo({ 'products/a/img/x.png': 'x', 'products/a/LICENSE': 'x', 'products/a/src/.gitkeep': '', 'products/a/data.json': '{}', 'products/a/fonts/x.woff2': 'x', 'products/a/LICENSE.txt': 'x' });
    clean(root);
  });
  it('in a git checkout, scans what git lists: tracked files in node_modules, not ignored build output', () => {
    const root = baseRepo({ '.gitignore': 'node_modules/\ndist/\n', 'products/a/node_modules/evil/index.mjs': "import '@x/b';\n", 'products/a/dist/out.mjs': "import '@x/b';\n" });
    const git = (...args) => execFileSync('git', ['-c', 'user.email=t@example.test', '-c', 'user.name=t', '-c', 'init.defaultBranch=main', ...args], { cwd: root, stdio: 'ignore' });
    git('init', '-q');
    // Untracked and ignored: neither file is read.
    clean(root);
    git('add', '-f', 'products/a/node_modules/evil/index.mjs');
    expectRule(root, 'products/a/node_modules/evil/index.mjs', 'product-to-product');
    assert.ok(!rules(root).some(r => r.startsWith('products/a/dist/')), 'ignored build output is not read');
    // A tracked file that was deleted is skipped.
    git('add', '-A');
    execFileSync('rm', [join(root, 'products/b/src/index.mjs')]);
    assert.ok(!rules(root).some(r => r.startsWith('products/b/src/index.mjs')));
    // Forcing the walk reads the ignored file too.
    expectRule(root, 'products/a/dist/out.mjs', 'product-to-product', { git: false });
  });
  it('package names are compared without case', () => {
    expectRule(withFile('products/a/src/x.mjs', "import '@X/B';\n"), 'products/a/src/x.mjs', 'case-variant');
    expectRule(withFile('products/a/src/x.mjs', "import '@x/UI';\n"), 'products/a/src/x.mjs', 'case-variant');
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ dependencies: { '@x/UI': '*' } }) }), 'products/a/package.json', 'case-variant');
    expectRule(baseRepo({ 'products/b/package.json': { name: '@X/A', studio: { type: 'product', scope: 'b' }, scripts: SCRIPTS } }), 'products/b/package.json', 'tag');
  });
  it('side-effect imports hidden by a mis-parse are caught by the backstop', () => {
    expectRule(withFile('products/a/src/x.mjs', "if (ok) /`/.test(s);\nimport '../../b/src/index.mjs';\n// `\n"), 'products/a/src/x.mjs', 'outside-project');
    // CSS text in a JS string is not an import.
    clean(withFile('products/a/src/x.mjs', "const css = \"@import 'https://x.test/a.css';\";\nobj.import('x');\n"));
  });
  it('loaders that bypass the import graph fail', () => {
    for (const src of ["module.constructor._load('x', module);\n", "process.getBuiltinModule('module');\n", "import { register } from 'node:module';\n", "const m = require('module');\n"]) {
      expectRule(withFile('products/a/src/x.mjs', src), 'products/a/src/x.mjs', 'unsafe-loader');
    }
  });
  it('import.meta.glob patterns are checked; computed ones fail', () => {
    const file = 'products/a/src/x.mjs';
    expectRule(withFile(file, "import.meta.glob('../../b/src/*.mjs');\n"), file, 'outside-project');
    expectRule(withFile(file, "import.meta.glob(['./*.mjs', '../../b/*.mjs']);\n"), file, 'outside-project');
    expectRule(withFile(file, 'import.meta.glob(pattern);\n'), file, 'non-literal-import');
    expectRule(withFile(file, "import.meta.glob(['./a', x]);\n"), file, 'non-literal-import');
    expectRule(withFile(file, "import.meta.glob('src/*.mjs');\n"), file, 'non-literal-import');
    clean(withFile(file, "import.meta.glob('./*.mjs');\nimport.meta.globEager(['./a/*.mjs', '!./a/x.mjs']);\n"));
  });
  it('workers and triple-slash references are checked', () => {
    const ts = 'products/a/src/x.ts';
    expectRule(withFile('products/a/src/x.mjs', "new Worker('../../b/w.mjs', { type: 'module' });\n"), 'products/a/src/x.mjs', 'outside-project');
    expectRule(withFile('products/a/src/x.mjs', "new SharedWorker('../../b/w.mjs');\n"), 'products/a/src/x.mjs', 'outside-project');
    expectRule(withFile(ts, '/// <reference path="../../b/src/t.d.ts" />\nexport {};\n'), ts, 'outside-project');
    expectRule(withFile(ts, '/// <reference types="@x/b" />\nexport {};\n'), ts, 'product-to-product');
    clean(withFile(ts, '/// <reference path="local.d.ts" />\n/// <reference lib="dom" />\nnew Worker(url);\nexport {};\n'));
  });
});

describe('CSS, Sass and Less (R2e, C3)', () => {
  const css = 'products/a/src/s.css';
  it('CSS escapes are undone', () => {
    expectRule(withFile(css, '@import "\\2e\\2e/\\2e\\2e/b/src/s.css";\n'), css, 'outside-project');
    expectRule(withFile(css, '.x { background: \\75rl(../../b/i.png) }\n'), css, 'outside-project');
    expectRule(withFile(css, '.x { background: url("\\2e\\2e /\\2e\\2e /b/i.png") }\n'), css, 'outside-project');
    assert.equal(decodeCssEscapes('\\2e\\2e /\\41 \\"x\\\ny\\'), '../A"xy');
    assert.equal(decodeCssEscapes('\\110000'), '\uFFFD');
  });
  it('image-set() strings are read', () => {
    expectRule(withFile(css, 'a{background:image-set("../../b/src/i.png" 1x)}\n'), css, 'outside-project');
    expectRule(withFile(css, "a{background:-webkit-image-set(url(./a.png) 1x, '../../b/i.png' 2x)}\n"), css, 'outside-project');
  });
  it('Sass @use/@forward/@import and Less @import (options) are read', () => {
    expectRule(withFile('products/a/src/s.scss', "@use '../../b/src/vars';\n"), 'products/a/src/s.scss', 'outside-project');
    expectRule(withFile('products/a/src/s.scss', "@forward \"../../b/src/vars\" show x;\n"), 'products/a/src/s.scss', 'outside-project');
    expectRule(withFile('products/a/src/s.scss', "@import 'ok', '../../b/x';\n"), 'products/a/src/s.scss', 'outside-project');
    expectRule(withFile('products/a/src/s.sass', '@import ../../b/x\n'), 'products/a/src/s.sass', 'outside-project');
    expectRule(withFile('products/a/src/s.less', '@import (reference) "../../b/x.less";\n'), 'products/a/src/s.less', 'outside-project');
    expectRule(withFile('products/a/src/s.scss', "@use 'pkg:@x/b';\n"), 'products/a/src/s.scss', 'product-to-product');
    expectRule(withFile('products/a/src/s.scss', "@use '~@x/ui/src/internal';\n"), 'products/a/src/s.scss', 'deep-import');
    clean(withFile('products/a/src/s.scss', "@use 'sass:math';\n@use 'vars';\n@use 'pkg:@x/ui';\n@import url(./x.css);\n@use \"#{$x}\";\n"));
    assert.deepEqual([...new Set(styleSpecifiers('@import (css) url("x.css");').map(s => s.spec))], ['x.css']);
  });
});

describe('prototypes and absolute paths (A3)', () => {
  const proto = 'products/a/prototype/index.html';
  it('a prototype may use /ds/<file> and nothing else absolute', () => {
    clean(withFile(proto, '<link rel="stylesheet" href="/ds/design-system.css"><script src="/ds/theme-init.js"></script><img src="/ds/fonts/x.woff2"><a href="#top">x</a><a href="https://x.test">y</a><img src="./local.png">\n'));
    for (const href of ['/node_modules/x/y.css', '/packages/design-system/dist/x.css', '/ds/../x', '/ds/%2e%2e/x', '/ds/', '/ds//x', '/about', '/DS/x.css']) {
      expectRule(withFile(proto, `<link rel="stylesheet" href="${href}">\n`), proto, 'absolute-path');
    }
    expectRule(withFile('products/a/prototype/app.css', '@import "/packages/x.css";\n'), 'products/a/prototype/app.css', 'absolute-path');
    clean(withFile('products/a/prototype/app.mjs', "import '/ds/copy.js';\n"));
    expectRule(withFile('products/a/prototype/app.mjs', "import '/x/copy.js';\n"), 'products/a/prototype/app.mjs', 'outside-project');
  });
  it('elsewhere, site-root paths stay in the project; /node_modules, /@fs and .. fail', () => {
    const html = 'products/a/index.html';
    clean(withFile(html, '<script type="module" src="/src/main.tsx"></script><a href="/about">x</a>\n'));
    for (const href of ['/node_modules/x.js', '/@fs/etc/passwd', '/@id/x', '/a/../../x']) {
      expectRule(withFile(html, `<script src="${href}"></script>\n`), html, 'absolute-path');
    }
    expectRule(withFile('products/a/src/x.mjs', "new URL('/node_modules/x', import.meta.url);\n"), 'products/a/src/x.mjs', 'absolute-path');
    expectRule(withFile('products/a/src/x.mjs', "import.meta.glob('/node_modules/*');\n"), 'products/a/src/x.mjs', 'absolute-path');
    expectRule(withFile('products/a/src/x.css', '.x{background:url("file:///etc/x")}\n'), 'products/a/src/x.css', 'outside-project');
  });
  it('/ds/ is not special outside a product prototype', () => {
    expectRule(withFile('packages/ui/prototype/x.mjs', "import '/ds/x.js';\n"), 'packages/ui/prototype/x.mjs', 'outside-project');
  });
});

describe('turbo config (R3)', () => {
  const problems = (cfg, isRoot = true) => turboConfigProblems(cfg, isRoot);
  it('the reference root config passes', () => {
    assert.deepEqual(problems(TURBO), []);
  });
  it('remote cache, telemetry-adjacent and unknown keys fail', () => {
    for (const change of [{ remoteCache: { enabled: true } }, { remoteCache: { enabled: false, teamId: 'team_x' } }, { futureFlags: {} }, { globalPassThroughEnv: ['X'] }, { envMode: 'loose' },
      { noUpdateNotifier: false }, { agentGuidance: true }, { cacheDir: '/tmp/c' }, { globalEnv: ['STUDIO_TOOL_VERSIONS', 'TOKEN'] }, { globalDependencies: ['../x'] }, { boundaries: {} }]) {
      assert.notDeepEqual(problems({ ...TURBO, ...change }), [], JSON.stringify(change));
    }
    assert.deepEqual(problems([]), ['is not an object']);
  });
  it('check must never be cached or write outputs', () => {
    assert.notDeepEqual(problems({ ...TURBO, tasks: { check: {} } }), []);
    assert.notDeepEqual(problems({ ...TURBO, tasks: { check: { cache: true } } }), []);
    assert.notDeepEqual(problems({ extends: ['//'], tasks: { check: { cache: true } } }, false), []);
    assert.notDeepEqual(problems({ extends: ['//'], tasks: { '@x/a#check': { cache: true } } }, false), []);
    assert.notDeepEqual(problems({ extends: ['//'], tasks: { check: { outputs: ['x'] } } }, false), []);
    assert.deepEqual(problems({ extends: ['//'], tasks: { check: { cache: false }, build: { outputs: ['dist/**'] } } }, false), []);
  });
  it('inputs and outputs stay in the project, and inputs cannot exclude everything', () => {
    for (const task of [{ inputs: [] }, { inputs: ['!**'] }, { inputs: 'x' }, { inputs: ['../x'] }, { inputs: ['/etc/x'] }, { inputs: ['!../x'] }, { outputs: ['../../products/b/**'] },
      { outputs: ['/tmp/x'] }, { outputs: ['$TURBO_ROOT$/x'] }, { outputs: ['C:\\x'] }, { env: ['X'] }, { passThroughEnv: ['X'] }, { persistent: true }]) {
      assert.notDeepEqual(problems({ extends: ['//'], tasks: { build: task } }, false), [], JSON.stringify(task));
    }
    assert.deepEqual(problems({ extends: ['//'], tasks: { build: { inputs: ['$TURBO_DEFAULT$', '!dist/**'], outputs: ['dist/**'] } } }, false), []);
  });
  it('package configs extend the root and set nothing global', () => {
    assert.notDeepEqual(problems({ tasks: {} }, false), []);
    assert.notDeepEqual(problems({ extends: ['//'], remoteCache: { enabled: true } }, false), []);
    assert.notDeepEqual(problems({ extends: ['//'], tasks: { build: 1 } }, false), []);
  });
  it('is enforced by the repository check for turbo.json, turbo.jsonc and package.json "turbo"', () => {
    expectRule(baseRepo({ 'turbo.json': undefined }), 'turbo.json', 'turbo-config');
    expectRule(baseRepo({ 'turbo.json': { ...TURBO, remoteCache: { enabled: true } } }), 'turbo.json', 'turbo-config');
    expectRule(baseRepo({ 'turbo.json': undefined, 'turbo.jsonc': '// c\n{ "remoteCache": { "enabled": true }, }' }), 'turbo.jsonc', 'turbo-config');
    expectRule(baseRepo({ 'turbo.jsonc': '{}' }), 'turbo.jsonc', 'turbo-config');
    expectRule(baseRepo({ 'products/a/turbo.jsonc': '{ "extends": ["//"], "tasks": { "check": { "cache": true } } }' }), 'products/a/turbo.jsonc', 'turbo-config');
    expectRule(baseRepo({ 'products/a/turbo.json': '{ nope' }), 'products/a/turbo.json', 'turbo-config');
    expectRule(baseRepo({ 'products/a/src/turbo.json': { extends: ['//'] } }), 'products/a/src/turbo.json', 'turbo-config');
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ turbo: { tasks: {} } }) }), 'products/a/package.json', 'turbo-config');
    expectRule(baseRepo({ 'package.json': { name: 'root', workspaces: ['packages/*', 'products/*'], turbo: {} } }), 'package.json', 'turbo-config');
    clean(baseRepo({ 'products/a/turbo.json': { extends: ['//'], tasks: { build: { outputs: ['dist/**'] } } } }));
  });
});

describe('conformance (A6)', () => {
  it('every project defines the four scripts', () => {
    for (const missing of ['build', 'check', 'lint', 'test']) {
      const scripts = { ...SCRIPTS };
      delete scripts[missing];
      expectRule(baseRepo({ 'products/a/package.json': pkgA({ scripts }) }), 'products/a/package.json', 'conformance');
    }
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ scripts: { ...SCRIPTS, test: ' ' } }) }), 'products/a/package.json', 'conformance');
  });
  it('a product needs a README', () => {
    expectRule(baseRepo({ 'products/b/README.md': undefined }), 'products/b/README.md', 'conformance');
  });
  it('no script calls turbo directly', () => {
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ scripts: { ...SCRIPTS, dev: 'npx turbo run dev' } }) }), 'products/a/package.json', 'conformance');
    expectRule(baseRepo({ 'package.json': { name: 'root', workspaces: ['packages/*', 'products/*'], scripts: { x: 'turbo run build' } } }), 'package.json', 'conformance');
  });
  it('the edge policy is one table', () => {
    assert.deepEqual(EDGE_POLICY, { product: ['shared'], shared: ['shared'] });
    assert.ok(Object.isFrozen(EDGE_POLICY) && Object.isFrozen(EDGE_POLICY.product));
  });
});

describe('cycles (A2)', () => {
  it('a dependency cycle between workspaces fails', () => {
    const shared = (scope, deps) => ({ name: `@x/${scope}`, studio: { type: 'shared', scope }, scripts: SCRIPTS, dependencies: deps });
    const root = baseRepo({ 'packages/ui/package.json': { ...shared('ui', { '@x/core': '*' }), exports: { '.': './index.mjs' } }, 'packages/core/package.json': shared('core', { '@x/util': '*' }), 'packages/util/package.json': shared('util', { '@x/ui': '*' }) });
    const found = checkRepo(root).problems.filter(p => p.rule === 'cycle');
    assert.equal(found.length, 1);
    assert.match(found[0].message, /@x\/\w+ -> @x\/\w+ -> @x\/\w+ -> @x\/\w+/);
  });
  it('finds every cycle in linear time and ignores self and unknown edges', () => {
    const p = (name, deps) => ({ name, pkg: { dependencies: deps, devDependencies: 'x' } });
    assert.deepEqual(findCycles([p('a', { a: '*', b: '*', ext: '1' }), p('b', { c: '*' }), p('c', {})]), []);
    assert.deepEqual(findCycles([p('a', { b: '*' }), p('b', { a: '*' })]), [['a', 'b', 'a']]);
    const chain = Array.from({ length: 5000 }, (_, i) => p(`n${i}`, { [`n${i + 1}`]: '*' }));
    chain[4999] = p('n4999', { n0: '*' });
    const start = performance.now();
    assert.equal(findCycles(chain).length, 1);
    assert.ok(performance.now() - start < 1000);
  });
});

describe('config chains (C2)', () => {
  const ts = 'products/a/tsconfig.json';
  it('a root config must not extend or reference into a project', () => {
    expectRule(baseRepo({ 'products/a/tsconfig.json': {}, 'tsconfig.json': { extends: './products/a/tsconfig.json' } }), 'tsconfig.json', 'tsconfig');
    expectRule(baseRepo({ 'tsconfig.json': { references: [{ path: './products/a' }] } }), 'tsconfig.json', 'tsconfig');
    expectRule(baseRepo({ 'tsconfig.json': { references: [{ path: '../elsewhere' }] } }), 'tsconfig.json', 'tsconfig');
    expectRule(baseRepo({ 'tsconfig.json': { extends: '@x/ui/tsconfig.json' } }), 'tsconfig.json', 'tsconfig');
    expectRule(baseRepo({ 'tsconfig.json': { extends: [3] } }), 'tsconfig.json', 'tsconfig');
    clean(baseRepo({ 'tsconfig.json': { extends: '@tsconfig/strictest', references: [{ path: './tools' }] } }));
  });
  it('the chain is followed: a root base that extends into a product fails', () => {
    const root = baseRepo({ 'products/b/tsconfig.json': {}, 'configs/base.json': { extends: '../products/b/tsconfig.json' }, [ts]: { extends: '../../configs/base.json' } });
    expectRule(root, 'configs/base.json', 'tsconfig');
  });
  it('a root base that maps paths fails, whatever its file name', () => {
    expectRule(baseRepo({ 'configs/base.json': { compilerOptions: { paths: { b: ['products/b'] } } }, [ts]: { extends: '../../configs/base' } }), 'configs/base.json', 'tsconfig');
  });
  it('a shared package config extended through exports is followed and checked as that package', () => {
    const ui = { name: '@x/ui', studio: { type: 'shared', scope: 'ui' }, scripts: SCRIPTS, exports: { '.': './index.mjs', './button': './src/button.mjs', './tsconfig': './tsconfig.json' } };
    const root = baseRepo({ 'packages/ui/package.json': ui, 'packages/ui/tsconfig.json': { compilerOptions: { paths: { b: ['../../products/b/src'] } } }, [ts]: { extends: '@x/ui/tsconfig' } });
    expectRule(root, 'packages/ui/tsconfig.json', 'tsconfig');
    const ok = baseRepo({ 'packages/ui/package.json': ui, 'packages/ui/tsconfig.json': { compilerOptions: { strict: true } }, [ts]: { extends: '@x/ui/tsconfig' } });
    clean(ok);
  });
  it('extending outside the repository or a missing file', () => {
    expectRule(baseRepo({ [ts]: { extends: '../../../outside.json' } }), ts, 'tsconfig');
    clean(baseRepo({ [ts]: { extends: './missing.json' } }));
  });
});

describe('within (C4)', () => {
  it('only a real .. segment leaves', () => {
    assert.equal(within('/r/p', '/r/p/..assets/x'), true);
    assert.equal(within('/r/p', '/r/p/a..b'), true);
    assert.equal(within('/r/p', '/r/p'), true);
    assert.equal(within('/r/p', '/r'), false);
    assert.equal(within('/r/p', '/r/p2/x'), false);
    assert.equal(within('/r/p', resolve('/r/p/../q')), false);
    clean(baseRepo({ 'products/a/..assets/x.mjs': 'export {};\n', 'products/a/src/index.mjs': "import '../..assets/x.mjs';\n" }));
  });
});

describe('linear time on 1 MB inputs (R4)', () => {
  const MB = 1 << 20;
  const rep = s => s.repeat(Math.ceil(MB / s.length)).slice(0, MB);
  const timed = (name, fn) => it(`${name} under 1 s`, () => {
    const start = performance.now();
    fn();
    const ms = performance.now() - start;
    assert.ok(ms < 1000, `${name} took ${ms.toFixed(0)} ms`);
  });
  timed('many distinct dynamic imports', () => {
    let s = '';
    for (let i = 0; s.length < MB; i++) s += `import("./a${i}")\n`;
    scriptSpecifiers(s);
  });
  timed('many distinct re-exports', () => {
    let s = '';
    for (let i = 0; s.length < MB; i++) s += `export*from'./${i}'\n`;
    scriptSpecifiers(s);
  });
  timed('identifier brace escapes', () => scriptSpecifiers(rep('\\u{')));
  timed('string brace escapes', () => scriptSpecifiers(`"${rep('\\u{')}`));
  timed('side-effect imports', () => scriptSpecifiers(rep("import '")));
  timed('CSS escapes and rules', () => styleSpecifiers(rep('@use \\2e image-set( url(')));
  timed('markup attributes and tags', () => markupSpecifiers(rep('<script src=a <style>&#46;')));
  timed('JSON with comments', () => {
    try { parseJsonc(rep('/*')); } catch { /* not JSON */ }
  });
});

describe('the repository itself', () => {
  it('uses git when it is a git checkout', () => {
    const repo = join(import.meta.dirname, '..', '..');
    assert.deepEqual(checkRepo(repo).problems, []);
    mkdirSync(join(repo, '.turbo'), { recursive: true });
    const probe = join(repo, '.turbo', 'boundaries-probe.mjs');
    writeFileSync(probe, "import '../products/x.mjs';\n");
    try {
      assert.deepEqual(checkRepo(repo).problems, [], '.turbo at the root is outside every project');
    } finally {
      rmSync(probe);
    }
  });
});
