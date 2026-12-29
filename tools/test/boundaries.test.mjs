import assert from 'node:assert/strict';
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkRepo, isExported, main, markupSpecifiers, parseJsonc, scriptSpecifiers, splitBare, styleSpecifiers, tokenize } from '../boundaries.mjs';
import { baseRepo, cleanup, fixture, SCRIPTS } from './helpers.mjs';

after(cleanup);

const rules = root => checkRepo(root).problems.map(p => `${p.file}:${p.rule}`);
const productA = (src, extra = {}) => baseRepo({ 'products/a/src/index.mjs': src, ...extra });
const expectRule = (root, file, rule) => {
  const found = rules(root);
  assert.ok(found.includes(`${file}:${rule}`), `expected ${file}:${rule}, got ${JSON.stringify(found)}`);
};

describe('boundaries: a clean repository', () => {
  it('passes with shared imports by package name and exported subpaths', () => {
    const root = baseRepo();
    const { projects, problems } = checkRepo(root);
    assert.deepEqual(problems, []);
    assert.deepEqual(projects.map(p => [p.dir, p.type, p.scope]), [['packages/ui', 'shared', 'ui'], ['products/a', 'product', 'a'], ['products/b', 'product', 'b']]);
  });

  it('checks the real repository', () => {
    assert.deepEqual(checkRepo(join(import.meta.dirname, '..', '..')).problems, []);
  });
});

describe('boundaries: tags', () => {
  it('requires a studio field', () => {
    const root = baseRepo({ 'products/b/package.json': { name: '@x/b' } });
    expectRule(root, 'products/b/package.json', 'tag');
  });
  it('rejects an unknown type, a bad scope and unknown keys', () => {
    expectRule(baseRepo({ 'products/b/package.json': { name: '@x/b', studio: { type: 'app', scope: 'b' } } }), 'products/b/package.json', 'tag');
    expectRule(baseRepo({ 'products/b/package.json': { name: '@x/b', studio: { type: 'product', scope: 'B!' } } }), 'products/b/package.json', 'tag');
    expectRule(baseRepo({ 'products/b/package.json': { name: '@x/b', studio: { type: 'product', scope: 'b', owner: 'x' } } }), 'products/b/package.json', 'tag');
    expectRule(baseRepo({ 'products/b/package.json': { name: '@x/b', studio: [] } }), 'products/b/package.json', 'tag');
  });
  it('ties the type to the folder: a product cannot call itself shared', () => {
    const root = baseRepo({ 'products/b/package.json': { name: '@x/b', studio: { type: 'shared', scope: 'b' } } });
    expectRule(root, 'products/b/package.json', 'tag');
  });
  it('ties the scope to the folder name', () => {
    expectRule(baseRepo({ 'products/b/package.json': { name: '@x/b', studio: { type: 'product', scope: 'c' } } }), 'products/b/package.json', 'tag');
  });
  it('rejects duplicate names, nameless and unreadable packages', () => {
    expectRule(baseRepo({ 'products/b/package.json': { name: '@x/a', studio: { type: 'product', scope: 'b' } } }), 'products/b/package.json', 'tag');
    expectRule(baseRepo({ 'products/b/package.json': { studio: { type: 'product', scope: 'b' } } }), 'products/b/package.json', 'tag');
    expectRule(baseRepo({ 'products/b/package.json': '{ not json' }), 'products/b/package.json', 'tag');
  });
  it('rejects workspaces outside products/ and packages/', () => {
    const root = baseRepo({
      'package.json': { name: '@x/root', workspaces: ['packages/*', 'products/*', 'apps/*'] },
      'apps/web/package.json': { name: '@x/web', studio: { type: 'product', scope: 'web' } },
    });
    expectRule(root, 'apps/web/package.json', 'tag');
  });
  it('expands prefix and suffix patterns and object workspaces', () => {
    const root = baseRepo({ 'package.json': { name: '@x/root', workspaces: { packages: ['packages/u*', 'products/*'] } } });
    assert.deepEqual(rules(root), []);
    const none = baseRepo({ 'package.json': { name: '@x/root' } });
    assert.equal(checkRepo(none).projects.length, 0);
  });
  it('refuses unsupported workspace patterns', () => {
    for (const pattern of ['packages/**', '../x/*', '/abs/*', 'a/*b*', 'p/{a,b}', 'packages/./x']) {
      const root = baseRepo({ 'package.json': { name: '@x/root', workspaces: [pattern] } });
      assert.throws(() => checkRepo(root), /unsupported workspace pattern/, pattern);
    }
    assert.throws(() => checkRepo(baseRepo({ 'package.json': { name: '@x/root', workspaces: { packages: 'x' } } })), /must be a list/);
  });
});

describe('boundaries: dependencies in package.json', () => {
  it('a product must not depend on another product', () => {
    const root = baseRepo({ 'products/a/package.json': { name: '@x/a', studio: { type: 'product', scope: 'a' }, dependencies: { '@x/ui': '*', '@x/b': '*' } } });
    expectRule(root, 'products/a/package.json', 'product-to-product');
  });
  it('also through devDependencies, optionalDependencies and peerDependencies', () => {
    for (const field of ['devDependencies', 'optionalDependencies', 'peerDependencies']) {
      const root = baseRepo({ 'products/a/package.json': { name: '@x/a', studio: { type: 'product', scope: 'a' }, dependencies: { '@x/ui': '*' }, [field]: { '@x/b': '*' } } });
      expectRule(root, 'products/a/package.json', 'product-to-product');
    }
  });
  it('a shared package must not depend on a product', () => {
    const root = baseRepo({ 'packages/ui/package.json': { name: '@x/ui', studio: { type: 'shared', scope: 'ui' }, dependencies: { '@x/a': '*' } } });
    expectRule(root, 'packages/ui/package.json', 'shared-to-product');
  });
  it('workspace dependencies must be "*", never a folder or an alias', () => {
    const pkg = deps => ({ name: '@x/a', studio: { type: 'product', scope: 'a' }, dependencies: { '@x/ui': '*', ...deps } });
    expectRule(baseRepo({ 'products/a/package.json': pkg({ '@x/ui': '1.0.0' }) }), 'products/a/package.json', 'dependency-spec');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ other: 'file:../b' }) }), 'products/a/package.json', 'dependency-spec');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ other: 'link:../b' }) }), 'products/a/package.json', 'dependency-spec');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ other: '../b' }) }), 'products/a/package.json', 'dependency-spec');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ other: 'workspace:*' }) }), 'products/a/package.json', 'dependency-spec');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ other: 'npm:@x/b@*' }) }), 'products/a/package.json', 'dependency-spec');
  });
});

describe('boundaries: imports', () => {
  const file = 'products/a/src/index.mjs';
  it('static import, re-export and type import of another product fail', () => {
    expectRule(productA("import { b } from '@x/b';\n"), file, 'product-to-product');
    expectRule(productA("export * from '@x/b';\n"), file, 'product-to-product');
    expectRule(productA("export { b as c } from '@x/b';\n"), file, 'product-to-product');
    expectRule(productA("import type { B } from '@x/b';\n"), file, 'product-to-product');
    expectRule(productA("import '@x/b';\n"), file, 'product-to-product');
  });
  it('dynamic import, require, require.resolve and import.meta.resolve of another product fail', () => {
    expectRule(productA("const m = await import('@x/b');\n"), file, 'product-to-product');
    expectRule(productA("const m = require('@x/b');\n"), file, 'product-to-product');
    expectRule(productA("import x = require('@x/b');\n"), file, 'product-to-product');
    expectRule(productA("const p = require.resolve('@x/b');\n"), file, 'product-to-product');
    expectRule(productA("const p = import.meta.resolve('@x/b');\n"), file, 'product-to-product');
    expectRule(productA('const m = await import(`@x/b`);\n'), file, 'product-to-product');
  });
  it('a re-export chain through a shared package is caught where the shared package imports the product', () => {
    const root = baseRepo({ 'packages/ui/index.mjs': "export * from '@x/a';\n" });
    expectRule(root, 'packages/ui/index.mjs', 'shared-to-product');
  });
  it('an undeclared workspace import fails, so the task graph stays honest', () => {
    const root = baseRepo({ 'products/a/package.json': { name: '@x/a', studio: { type: 'product', scope: 'a' } } });
    expectRule(root, file, 'undeclared-dependency');
  });
  it('deep imports past exports fail; exported subpaths and patterns pass', () => {
    expectRule(productA("import { secret } from '@x/ui/src/internal.mjs';\n"), file, 'deep-import');
    expectRule(productA("import x from '@x/ui/package.json';\n"), file, 'deep-import');
    expectRule(productA("import x from '@x/ui/private/x.mjs';\n"), file, 'deep-import');
    expectRule(productA("import x from '@x/ui/icons/../src/internal.mjs';\n"), file, 'non-literal-import');
    assert.deepEqual(rules(productA("import x from '@x/ui/icons/check.svg';\nimport y from '@x/ui/button';\n")), []);
  });
  it('relative and absolute paths out of the project fail', () => {
    expectRule(productA("import { b } from '../../b/src/index.mjs';\n"), file, 'outside-project');
    expectRule(productA("import { b } from '../../../products/b/src/index.mjs';\n"), file, 'outside-project');
    expectRule(productA("import { s } from '../../../packages/ui/src/internal.mjs';\n"), file, 'outside-project');
    expectRule(productA("import x from '/etc/passwd';\n"), file, 'outside-project');
    expectRule(productA("import x from 'file:///etc/passwd';\n"), file, 'outside-project');
    expectRule(productA("import x from 'C:\\\\x\\\\y.mjs';\n"), file, 'url-import');
    // A backslash is a / to browsers and Windows: refused by the one specifier character policy.
    expectRule(productA("import x from '..\\\\..\\\\b\\\\src\\\\index.mjs';\n"), file, 'non-literal-import');
    assert.deepEqual(rules(productA("import x from '../src/local.mjs';\nimport y from './local.mjs';\n")), []);
  });
  it('computed specifiers fail closed', () => {
    expectRule(productA("const n = 'b';\nawait import('@x/' + n);\n"), file, 'non-literal-import');
    expectRule(productA('await import(`../../${name}/src/index.mjs`);\n'), file, 'non-literal-import');
    expectRule(productA('require(name);\n'), file, 'non-literal-import');
    expectRule(productA('require.resolve(name);\n'), file, 'non-literal-import');
    expectRule(productA('import.meta.resolve(name);\n'), file, 'non-literal-import');
  });
  it('loaders that hide imports fail closed', () => {
    expectRule(productA('const r = require;\nr("@x/b");\n'), file, 'unsafe-loader');
    expectRule(productA("import { createRequire } from 'node:module';\nconst r = createRequire(import.meta.url);\n"), file, 'unsafe-loader');
    expectRule(productA("eval(\"import('@x/b')\");\n"), file, 'unsafe-loader');
    expectRule(productA("new Function('return 1');\n"), file, 'unsafe-loader');
    expectRule(productA("Function('return 1')();\n"), file, 'unsafe-loader');
    // Method and property names are not the globals.
    assert.deepEqual(rules(productA('const o = { require: 1, eval: 2 };\no.eval(1);\nfunction f(cb: Function) {}\n')), []);
  });
  it('escaped identifiers are decoded', () => {
    expectRule(productA("requir\\u0065('@x/b');\n"), file, 'product-to-product');
    expectRule(productA("requir\\u{65}('@x/b');\n"), file, 'product-to-product');
  });
  it('escaped strings are decoded', () => {
    expectRule(productA("import('\\x40x/b');\n"), file, 'product-to-product');
    expectRule(productA("import('\\u0040x/b');\n"), file, 'product-to-product');
  });
  it('an import inside a template expression is found', () => {
    expectRule(productA('const s = `${await import(\'@x/b\')}`;\n'), file, 'product-to-product');
    expectRule(productA('const s = `a${ { k: `x${1}` }.k }b${require(\'@x/b\')}`;\n'), file, 'product-to-product');
  });
  it('a regular expression with a quote does not hide an import', () => {
    expectRule(productA("const r = /'/; const m = import('@x/b'); const s = 'x';\n"), file, 'product-to-product');
    expectRule(productA("const r = x / 2; import('@x/b'); const q = 4 / 2;\n"), file, 'product-to-product');
  });
  it('a mis-parse is caught by the literal backstop', () => {
    // A division read as a regular expression would swallow the import; the backstop still finds it.
    expectRule(productA("const v = a\n/'/; import('@x/b'); '/;\n"), file, 'product-to-product');
  });
  it('URL imports fail; node: built-ins and registry packages pass', () => {
    expectRule(productA("import x from 'https://cdn.example/x.mjs';\n"), file, 'url-import');
    expectRule(productA("import x from 'data:text/javascript,export default 1';\n"), file, 'url-import');
    assert.deepEqual(rules(productA("import fs from 'node:fs';\nimport react from 'react';\nimport x from '@scope/pkg/sub';\n")), []);
  });
  it('new URL(path, import.meta.url) out of the project fails', () => {
    expectRule(productA("const u = new URL('../../b/src/index.mjs', import.meta.url);\n"), file, 'outside-project');
    assert.deepEqual(rules(productA("const u = new URL('./local.mjs', import.meta.url);\nconst v = new URL(href);\nconst w = new URL('./a', location.href);\n")), []);
    // Only ./ and ../ inside new URL(…, import.meta.url): a URL or a bare name there is refused.
    expectRule(productA("const w = new URL('https://x.test/', import.meta.url);\n"), file, 'non-literal-import');
  });
  it('package.json imports (#specifiers) are checked', () => {
    const pkg = imports => ({ name: '@x/a', studio: { type: 'product', scope: 'a' }, scripts: SCRIPTS, dependencies: { '@x/ui': '*' }, imports });
    expectRule(productA("import x from '#nope';\n"), file, 'unknown-import-map');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ '#b': '../b/src/index.mjs' }) }), 'products/a/package.json', 'package-entry');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ '#b': './../b/src/index.mjs' }) }), 'products/a/package.json', 'package-entry');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ '#b': '@x/b' }) }), 'products/a/package.json', 'product-to-product');
    expectRule(baseRepo({ 'products/a/package.json': pkg({ '#b': 'file:///x' }) }), 'products/a/package.json', 'package-entry');
    const ok = baseRepo({ 'products/a/package.json': pkg({ '#lib/*': './src/*', '#ui': { node: '@x/ui', default: './src/local.mjs' }, '#gone': null }), 'products/a/src/index.mjs': "import a from '#lib/local.mjs';\nimport b from '#ui';\n" });
    assert.deepEqual(rules(ok), []);
    expectRule(baseRepo({ 'products/a/package.json': pkg({ '#gone': null }), 'products/a/src/index.mjs': "import a from '#gone';\n" }), file, 'unknown-import-map');
  });
  it('package entry points must stay inside the project', () => {
    const pkg = extra => ({ name: '@x/ui', studio: { type: 'shared', scope: 'ui' }, scripts: SCRIPTS, ...extra });
    expectRule(baseRepo({ 'packages/ui/package.json': pkg({ exports: { '.': './../../products/b/src/index.mjs' } }) }), 'packages/ui/package.json', 'package-entry');
    expectRule(baseRepo({ 'packages/ui/package.json': pkg({ exports: 'index.mjs' }) }), 'packages/ui/package.json', 'package-entry');
    expectRule(baseRepo({ 'packages/ui/package.json': pkg({ main: '../../products/b/src/index.mjs' }) }), 'packages/ui/package.json', 'package-entry');
    expectRule(baseRepo({ 'packages/ui/package.json': pkg({ bin: { x: '/usr/bin/x' } }) }), 'packages/ui/package.json', 'package-entry');
    expectRule(baseRepo({ 'packages/ui/package.json': pkg({ browser: { './x.mjs': '../../products/b/src/index.mjs' } }) }), 'packages/ui/package.json', 'package-entry');
    expectRule(baseRepo({ 'packages/ui/package.json': pkg({ browser: { fs: '@x/b' } }) }), 'packages/ui/package.json', 'shared-to-product');
    assert.deepEqual(rules(baseRepo({ 'packages/ui/package.json': pkg({ main: 'index.mjs', exports: { '.': { import: './index.mjs', default: './index.mjs' }, './button': './src/button.mjs' }, browser: { fs: false, path: 'path-browserify' } }) })), []);
  });
  it('a conditions-only exports object exports only the root', () => {
    assert.equal(isExported({ exports: { import: './a.mjs', require: './a.cjs' } }, '.'), true);
    assert.equal(isExported({ exports: { import: './a.mjs' } }, './a.mjs'), false);
    assert.equal(isExported({ exports: './a.mjs' }, '.'), true);
    assert.equal(isExported({ exports: ['./a.mjs'] }, './x'), false);
    assert.equal(isExported({}, '.'), true);
    assert.equal(isExported({}, './x'), false);
    assert.equal(isExported({ exports: null }, '.'), true, 'null is no exports field: only the root');
    assert.equal(isExported({ exports: null }, './x'), false);
    assert.equal(isExported({ exports: { './a/*': './a/*', './a/b/*': null } }, './a/b/c'), false, 'the longest pattern wins');
    assert.equal(isExported({ exports: { './a/*/x': './a/*', './**': './*' } }, './a/q/x'), true);
  });
  it('splits bare specifiers', () => {
    assert.deepEqual(splitBare('@x/ui/button'), { name: '@x/ui', subpath: './button' });
    assert.deepEqual(splitBare('react'), { name: 'react', subpath: '.' });
    assert.equal(splitBare('@x'), null);
    assert.equal(splitBare('@/x'), null);
  });
});

describe('boundaries: TypeScript and JavaScript configs', () => {
  const tsfile = 'products/a/tsconfig.json';
  it('path mappings out of the project fail', () => {
    expectRule(productA('export {};\n', { [tsfile]: { compilerOptions: { paths: { '@b/*': ['../b/src/*'] } } } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { compilerOptions: { baseUrl: '../..' } } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { compilerOptions: { baseUrl: '.', paths: { b: ['../../products/b/src/index.ts'] } } } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { compilerOptions: { paths: { b: '/abs/x' } } } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { compilerOptions: { rootDirs: ['.', '../b'] } } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { 'products/a/jsconfig.app.json': { compilerOptions: { paths: { b: ['../b/*'] } } } }), 'products/a/jsconfig.app.json', 'tsconfig');
  });
  it('outputs, includes and references out of the project fail', () => {
    expectRule(productA('export {};\n', { [tsfile]: { compilerOptions: { outDir: '../b/dist' } } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { include: ['src', '../b/src'] } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { files: ['/etc/x.ts'] } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { references: [{ path: '../b' }] } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { references: [{}] } }), tsfile, 'tsconfig');
  });
  it('extends: a root base or a package export passes, another project fails', () => {
    assert.deepEqual(rules(productA('export {};\n', { 'tsconfig.base.json': { compilerOptions: { strict: true } }, [tsfile]: { extends: '../../tsconfig.base.json' } })), []);
    expectRule(productA('export {};\n', { [tsfile]: { extends: '../b/tsconfig.json' } }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: { extends: ['@x/b'] } }), tsfile, 'product-to-product');
    expectRule(productA('export {};\n', { [tsfile]: { extends: [1] } }), tsfile, 'tsconfig');
    assert.deepEqual(rules(productA('export {};\n', { [tsfile]: { extends: '@tsconfig/strictest' } })), []);
  });
  it('a root config must not map paths', () => {
    const root = productA('export {};\n', { 'tsconfig.json': { compilerOptions: { baseUrl: '.', paths: { b: ['products/b/src'] } } } });
    expectRule(root, 'tsconfig.json', 'tsconfig');
  });
  it('comments and trailing commas parse; garbage fails closed', () => {
    const text = '{\n  // comment\n  "compilerOptions": { /* c */ "strict": true, "x": "a // not a comment", },\n}\n';
    assert.equal(parseJsonc(text).compilerOptions.x, 'a // not a comment');
    assert.deepEqual(rules(productA('export {};\n', { [tsfile]: text })), []);
    expectRule(productA('export {};\n', { [tsfile]: '{ nope' }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: '[]' }), tsfile, 'tsconfig');
    expectRule(productA('export {};\n', { [tsfile]: '{ "a": 1 /* unterminated' }), tsfile, 'tsconfig');
  });
});

describe('boundaries: CSS and markup', () => {
  it('CSS @import and url() out of the project fail', () => {
    expectRule(productA('export {};\n', { 'products/a/src/app.css': "@import '../../b/theme.css';\n" }), 'products/a/src/app.css', 'outside-project');
    expectRule(productA('export {};\n', { 'products/a/src/app.css': '@import url("../../../packages/ui/dist/x.css");\n' }), 'products/a/src/app.css', 'outside-project');
    expectRule(productA('export {};\n', { 'products/a/src/app.css': '.x { background: url(../../b/img.png); }\n' }), 'products/a/src/app.css', 'outside-project');
    assert.deepEqual(rules(productA('export {};\n', { 'products/a/src/app.css': "@import './local.css';\n.x { background: url(img.png) } .y { background: url('https://x.test/a.png') } .z { mask: url(#m) }\n" })), []);
  });
  it('HTML src and href and inline module scripts out of the project fail', () => {
    expectRule(productA('export {};\n', { 'products/a/index.html': '<script type="module" src="../b/src/index.mjs"></script>\n' }), 'products/a/index.html', 'outside-project');
    expectRule(productA('export {};\n', { 'products/a/index.html': '<link rel="stylesheet" href="../../packages/ui/x.css">\n' }), 'products/a/index.html', 'outside-project');
    expectRule(productA('export {};\n', { 'products/a/index.html': "<p>it's</p>\n<script type=\"module\">\nimport { b } from '@x/b';\n</script>\n" }), 'products/a/index.html', 'inline-script');
    assert.deepEqual(rules(productA('export {};\n', { 'products/a/index.html': '<a href="about.html">x</a><a href="https://x.test">y</a><a href="#top">z</a><img src="./img.png"><script src="./src/index.mjs"></script>\n' })), []);
  });
  it('reports line numbers', () => {
    const { specs } = markupSpecifiers('<p>\n</p>\n<link\n\nhref="y.css">');
    assert.equal(specs.find(s => s.spec === 'y.css').line, 5, 'the line of the attribute');
    assert.deepEqual(styleSpecifiers('a{}\n@import "x.css";').specs.map(s => s.line), [2]);
    assert.deepEqual(markupSpecifiers('<script').specs, []);
  });
});

describe('boundaries: links and input limits', () => {
  it('a symbolic link inside a project fails', () => {
    const root = baseRepo();
    symlinkSync(join(root, 'products/b/src'), join(root, 'products/a/src/b'));
    expectRule(root, 'products/a/src/b', 'symlink');
  });
  it('a workspace folder or package.json that is a link fails', () => {
    const root = baseRepo();
    mkdirSync(join(root, 'elsewhere'));
    writeFileSync(join(root, 'elsewhere/package.json'), JSON.stringify({ name: '@x/c', studio: { type: 'product', scope: 'c' } }));
    symlinkSync(join(root, 'elsewhere'), join(root, 'products/c'));
    expectRule(root, 'products/c', 'symlink');
    mkdirSync(join(root, 'products/d'));
    symlinkSync(join(root, 'elsewhere/package.json'), join(root, 'products/d/package.json'));
    expectRule(root, 'products/d/package.json', 'symlink');
  });
  it('flags files in products/ and packages/ that belong to no project; *.md is fine', () => {
    const root = baseRepo({ 'products/notes.txt': 'x', 'products/empty/readme.txt': 'x', 'products/NOTES.md': 'x', 'packages/.hidden/x.mjs': "import '../../products/b/src/index.mjs';\n" });
    const found = rules(root);
    for (const f of ['products/notes.txt', 'products/empty/readme.txt', 'packages/.hidden/x.mjs']) assert.ok(found.includes(`${f}:layout`), f);
    assert.ok(!found.some(r => r.startsWith('products/NOTES.md')));
  });
  it('fails closed on a file that is too large', () => {
    const root = productA('export {};\n', { 'products/a/src/big.mjs': `// ${'x'.repeat(2 * 1024 * 1024 + 1)}\n` });
    expectRule(root, 'products/a/src/big.mjs', 'input');
  });
  it('fails closed on a tree that is too deep', () => {
    const deep = `products/a/${Array.from({ length: 42 }, (_, i) => `d${i}`).join('/')}/x.mjs`;
    assert.ok(rules(productA('export {};\n', { [deep]: 'export {};\n' })).some(r => r.endsWith(':input')));
  });
  it('reads node_modules, .turbo and coverage inside a project when there is no git checkout', () => {
    for (const dir of ['node_modules/x', '.turbo', 'coverage']) {
      expectRule(productA('export {};\n', { [`products/a/${dir}/x.mjs`]: "import '@x/b';\n" }), `products/a/${dir}/x.mjs`, 'product-to-product');
    }
  });
  it('is linear on hostile input', () => {
    const hostile = 'import('.repeat(200_000) + 'from '.repeat(100_000) + "'".repeat(100_000) + '`${'.repeat(50_000) + '/'.repeat(100_000);
    const start = performance.now();
    scriptSpecifiers(hostile);
    styleSpecifiers('@import url('.repeat(100_000));
    markupSpecifiers('<script>'.repeat(50_000) + 'src="'.repeat(100_000));
    parseJsonc(`[${'"a",'.repeat(100_000)}"a"]`);
    assert.ok(performance.now() - start < 5000, 'took too long');
  });
});

describe('boundaries: tokenizer', () => {
  it('skips comments and keeps line numbers', () => {
    const tokens = tokenize('/* a\nb */ // c\nx');
    assert.deepEqual(tokens.map(t => [t.t, t.v, t.line]), [['id', 'x', 3]]);
  });
  it('reads regular expressions, numbers and strings', () => {
    const tokens = tokenize("a = /[/]'/g; b = 1.5e3; c = 'x\\'y\\n' + \"q\\\nr\"; d = 'unterminated\ne");
    assert.ok(tokens.some(t => t.t === 'regex'));
    assert.ok(tokens.some(t => t.t === 'str' && t.v === "x'y\n"));
    assert.ok(tokens.some(t => t.t === 'str' && t.v === 'qr'));
    assert.ok(tokens.some(t => t.t === 'id' && t.v === 'e' && t.line === 3));
  });
  it('a slash after a value is division', () => {
    assert.ok(!tokenize('a) / b / c').some(t => t.t === 'regex'));
    assert.ok(tokenize('return /x/').some(t => t.t === 'regex'));
  });
  it('handles odd escapes without throwing', () => {
    assert.doesNotThrow(() => tokenize('\\u{zz} \\uzz \\u{110000} "\\u{zz}" "\\xzz" `\\`` `a\\\nb` `unterminated'));
    assert.deepEqual(scriptSpecifiers('const x = `a${1}b${2}c`;').specs, []);
  });
  it('the backstop skips template specifiers with expressions', () => {
    const { specs, problems } = scriptSpecifiers('import(`./${x}`)');
    assert.deepEqual(specs, []);
    assert.equal(problems[0].rule, 'non-literal-import');
  });
});

describe('boundaries: command line', () => {
  it('prints problems and exits 1', () => {
    const errors = [];
    const code = main([productA("import '@x/b';\n")], { error: m => errors.push(m), log: () => {} });
    assert.equal(code, 1);
    assert.match(errors[0], /^products\/a\/src\/index\.mjs:1: product-to-product: /);
    assert.match(errors.at(-1), /1 problem\(s\) in 3 project\(s\)/);
  });
  it('exits 0 when clean and 2 on bad input', () => {
    const logs = [];
    assert.equal(main([], { cwd: baseRepo(), log: m => logs.push(m), error: () => {} }), 0);
    assert.match(logs[0], /3 project\(s\) checked, no problems/);
    const errors = [];
    assert.equal(main([fixture({ 'package.json': '{' })], { error: m => errors.push(m), log: () => {} }), 2);
    assert.match(errors[0], /^boundaries: /);
  });
});
