// Rules added in review round 1: markup, file types, case, CSS/Sass/Less, loaders, turbo config, cycles,
// prototypes, conformance, config chains, git file listing and linear time.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { after, describe, it } from 'node:test';
import { checkRepo, decodeCssEscapes, EDGE_POLICY, findCycles, isInertFile, MARKUP_LIMITS, MAX_CYCLES, parseJsonc, preprocessorMarkupProblems, scriptSpecifiers, specifierCharProblem, specifierShapeProblem, MAX_SPECIFIER, styleSpecifiers, turboConfigProblems, within } from '../boundaries.mjs';
import { baseRepo, cleanup, linearBudget, SCRIPTS, TURBO } from './helpers.mjs';

after(cleanup);

const rules = (root, opts) => checkRepo(root, opts).problems.map(p => `${p.file}:${p.rule}`);
const expectRule = (root, file, rule, opts) => {
  const found = rules(root, opts);
  assert.ok(found.includes(`${file}:${rule}`), `expected ${file}:${rule}, got ${JSON.stringify(found)}`);
};
const clean = (root, opts) => assert.deepEqual(rules(root, opts), []);
const withFile = (file, content, extra = {}) => baseRepo({ [file]: content, ...extra });
const pkgA = extra => ({ name: '@x/a', studio: { type: 'product', scope: 'a' }, scripts: SCRIPTS, dependencies: { '@x/ui': '*' }, ...extra });

describe('markup in a repository (B2; the subset itself is in markup.test.mjs)', () => {
  const html = 'products/a/index.html';
  it('a script src out of the project fails; character references fail before resolving', () => {
    expectRule(withFile(html, '<script type="module" src="../b/src/index.mjs"></script>\n'), html, 'outside-project');
    expectRule(withFile(html, '<script type="module" src="&#46;&#46;/b/src/index.mjs"></script>\n'), html, 'markup-url');
    expectRule(withFile('products/a/i.svg', '<svg xmlns="http://www.w3.org/2000/svg"><image href="../b/x.png"/></svg>\n'), 'products/a/i.svg', 'outside-project');
    expectRule(withFile('packages/ui/demo.html', '<img src=x.png>\n'), 'packages/ui/demo.html', 'markup');
  });
});

describe('file listing and types (R2)', () => {
  it('fails on source types it does not read', () => {
    for (const ext of ['vue', 'svelte', 'astro', 'mdx', 'wasm', 'php', 'sh', 'map', 'webmanifest', 'node', 'xhtml', 'jsonc']) {
      expectRule(withFile(`products/a/src/x.${ext}`, 'x'), `products/a/src/x.${ext}`, 'file-type');
    }
  });
  it('an inert name counts only without an extension (README.vue is a Vue file)', () => {
    for (const name of ['README.vue', '.gitkeep.mdx', 'NOTICE.wasm', 'LICENSE.sh']) {
      expectRule(withFile(`products/a/src/${name}`, 'x'), `products/a/src/${name}`, 'file-type');
    }
    assert.equal(isInertFile('README'), true);
    assert.equal(isInertFile('.gitkeep'), true);
    assert.equal(isInertFile('LICENSE.txt'), true);
    assert.equal(isInertFile('Makefile'), false);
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
    expectRule(withFile(ts, `///${' '.repeat(100)}<reference${' '.repeat(100)}path="../../b/src/t.d.ts" />\nexport {};\n`), ts, 'outside-project');
    expectRule(withFile(ts, '/// <reference path=../../b/t.d.ts />\nexport {};\n'), ts, 'non-literal-import');
    expectRule(withFile('products/a/src/x.mjs', 'new Worker(url);\n'), 'products/a/src/x.mjs', 'non-literal-import');
    clean(withFile(ts, '/// <reference path="local.d.ts" />\n/// <reference lib="dom" />\n/// <reference no-default-lib="true" />\nnew Worker(new URL("./w.mjs", import.meta.url));\nexport {};\n'));
  });
  it('worklets, service workers and importScripts are checked like workers (C)', () => {
    const file = 'products/a/src/x.mjs';
    for (const src of ["importScripts('ok.js', '../../b/x.js');\n", "CSS.paintWorklet.addModule('../../b/w.mjs');\n", "audioCtx.audioWorklet.addModule('../../b/w.mjs');\n", "navigator.serviceWorker.register('../../b/sw.js');\n"]) {
      expectRule(withFile(file, src), file, 'outside-project');
    }
    for (const src of ['importScripts(x);\n', "importScripts('a.js', x);\n", 'importScripts();\n', 'worklet.addModule(u);\n', 'navigator.serviceWorker.register(u);\n']) {
      expectRule(withFile(file, src), file, 'non-literal-import');
    }
    clean(withFile(file, "importScripts('a.js', 'b.js');\nnavigator.serviceWorker.register('./sw.js');\nemitter.register(x);\n"));
  });
  it('native code and module-wrapper tricks fail (C)', () => {
    const file = 'products/a/src/x.cjs';
    for (const src of ["process.dlopen(module, '../../b/x.node');\n", "process.binding('fs');\n", "process._linkedBinding('x');\n", "module['re' + 'quire']('../../b/x');\n", 'module.constructor.prototype.require;\n', "arguments[1]('../../b/x');\n"]) {
      expectRule(withFile(file, src), file, 'unsafe-loader');
    }
    clean(withFile(file, "module.exports = { a: arguments.length, b: arguments[0] };\n"));
  });
  it('HTML built from strings in scripts fails (C)', () => {
    const file = 'products/a/src/x.mjs';
    for (const src of ['el.innerHTML = `<img src=../../b/x.png>`;\n', 'el.outerHTML = s;\n', "el.insertAdjacentHTML('beforeend', s);\n", 'document.write(s);\n', 'document.writeln(s);\n', 'frame.srcdoc = s;\n', 'el.setHTMLUnsafe(s);\n', 'range.createContextualFragment(s);\n']) {
      expectRule(withFile(file, src), file, 'html-sink');
    }
    expectRule(withFile(file, "el['innerHTML'] = s;\n"), file, 'html-sink');
    expectRule(withFile(file, "new DOMParser().parseFromString(s, 'text/html');\n"), file, 'html-sink');
    expectRule(withFile(file, "document[w](s);\n"), file, 'html-sink');
    expectRule(withFile(file, "document['write'](s);\n"), file, 'html-sink');
    clean(withFile(file, "el.textContent = '<b>';\nstream.write(s);\nconst names = ['innerHTML'];\n"));
  });
  it('TypeScript declare module is an import (C)', () => {
    expectRule(withFile('products/a/src/x.d.ts', "declare module '../../b/src/index.mjs' {}\n"), 'products/a/src/x.d.ts', 'outside-project');
    expectRule(withFile('products/a/src/x.d.ts', "declare module '@x/b' {}\n"), 'products/a/src/x.d.ts', 'product-to-product');
  });
});

describe('plain CSS (R2e, C3; round 5: no preprocessors)', () => {
  const css = 'products/a/src/s.css';
  it('CSS escapes are undone', () => {
    expectRule(withFile(css, '@import "\\2e\\2e/\\2e\\2e/b/src/s.css";\n'), css, 'outside-project');
    expectRule(withFile(css, '.x { background: \\75rl(../../b/i.png) }\n'), css, 'outside-project');
    expectRule(withFile(css, '.x { background: url("\\2e\\2e /\\2e\\2e /b/i.png") }\n'), css, 'outside-project');
    expectRule(withFile(css, '@\\69mport "../../b/s.css";\n'), css, 'outside-project');
    assert.equal(decodeCssEscapes('\\2e\\2e /\\41 \\"x\\\ny\\'), '../A"xy');
    assert.equal(decodeCssEscapes('\\110000'), '\uFFFD');
  });
  it('@import takes one string or url(), then layer, supports() or media', () => {
    for (const src of ["@import '../../b/s.css';\n", '@import url(../../b/s.css) layer(x);\n', '@import url("../../b/s.css") supports(display: grid) screen;\n', "@import\n'../../b/s.css';\n", "@import/* ; */'../../b/s.css';\n", '@IMPORT "../../b/s.css"']) {
      expectRule(withFile(css, src), css, 'outside-project');
    }
    for (const src of ['@import a.css, ../../b/c.css;\n', '@import ../../b/c.css;\n', '@import $x;\n', '@import @theme;\n', '@import (css) url(../../b/x.css);\n', '@import "#{$x}.css";\n', '@import "@{d}/x.css";\n',
      '@import "a.css" #{$m};\n', '@import "a.css" $m;\n', '@import url(a.css + b);\n']) {
      expectRule(withFile(css, src), css, 'non-literal-import');
    }
    expectRule(withFile(css, "@import '@x/b/s.css';\n"), css, 'product-to-product');
    expectRule(withFile(css, "@import '~@x/ui/src/internal';\n"), css, 'non-literal-import');
    clean(withFile(css, '@import "./x.css" layer(base);\n@import url(y.css) screen and (min-width: 1px);\n@import "@x/ui/icons/a.css";\n'));
    assert.deepEqual(styleSpecifiers('@import url("x.css");').specs.map(s => s.spec), ['x.css', 'x.css']);
  });
  it('url() holds exactly one quoted string or one plain URL (round 4, H2)', () => {
    for (const src of ['a{b:url("x" + "/../../b/x.png")}\n', 'a{b:url(x+"/../../b/x.png")}\n', 'a{b:url(str-slice("../b/x.png", 1))}\n', 'a{b:url(unquote("../b/x.png"))}\n', 'a{b:URL("ok" + $x)}\n',
      'a{b:url(\\24 b)}\n', 'a{b:url(e("../b/x.png"))}\n', 'a{b:url(~"../b/x.png")}\n', 'a{b:url(@{b}/x.png)}\n', 'a{b:url(/**/@b)}\n', 'a{b:url(#{$b})}\n',
      'a{b:url("ok.png" "../b/x.png")}\n', 'a{b:url(ok.png ../b/x.png)}\n', 'a{b:url("ok.png" x)}\n', 'a{background:url(var(--img))}\n', 'a{background:url( var(--img) )}\n',
      'a{b:url("#{$b}/x.png")}\n', 'a{b:url("@{b}/x.png")}\n', 'a{b:url($b)}\n']) {
      expectRule(withFile(css, src), css, 'non-literal-import');
    }
    assert.match(styleSpecifiers('a{b:url("x" + "y")}').problems[0].message, /one quoted string or plain url\(\)/);
    assert.deepEqual(styleSpecifiers('a{b:url( "a.png" );c:url(b.png?x=1&y=2#f);d:url();e:my-url(x y)}').problems, []);
    assert.deepEqual(styleSpecifiers('a{b:url( "a.png" );c:url(b.png?x=1&y=2#f)}').specs.map(s => s.spec), ['a.png', 'b.png?x=1&y=2#f']);
    clean(withFile(css, ':root{--img:url(./a.png)}\na{background:var(--img);mask:url(#m)}\n'));
  });
  it('every file-function argument is in the grammar, and every string is a path (round 4, H2)', () => {
    for (const src of ['a{b:image-set($b 1x)}\n', 'a{b:image-set("a.png" + $x 1x)}\n', 'a{b:-webkit-image-set($b 1x)}\n', 'a{b:image("ok" +1)}\n', 'a{b:image-set("a.png" type($t))}\n',
      'a{b:image-set(var(--x) 1x)}\n', 'a{b:cross-fade(image("a.png"), url(b.png))}\n', 'a{b:image-set("a.png" type("image/png" x))}\n', 'a{b:image-set("a.png" 1xx)}\n',
      'a{b:image-set("#{$d}/a.png" 1x)}\n', 'a{b:image(~"../b/x.png")}\n', 'a{b:image-set(url(@b) 1x)}\n']) {
      expectRule(withFile(css, src), css, 'non-literal-import');
    }
    for (const src of ["a{background: image('../../b/i.png')}\n", "a{background: src('../../b/i.png')}\n", "a{b:cross-fade('../../b/i.png' 50%, 'x.png')}\n", 'a{b:image-set("a.png" 1x, "../../b/x.png" 2x)}\n',
      'a{b:cross-fade(url(a.png) 50%, url(../../b/x.png))}\n', 'a{b:image-set(url("a.png") 1x, url(../../b/x.png) 2dppx)}\n', "a{background:-webkit-image-set(url(./a.png) 1x, '../../b/i.png' 2x)}\n"]) {
      expectRule(withFile(css, src), css, 'outside-project');
    }
    const ok = 'a{c:image-set("z.png" 1X, "y.png" 1e1dpi);d:image-set("a.png" 1x, url(b.png) 2dppx, "c.avif" type("image/avif"), "d.png" 300dpi);e:cross-fade(url(a.png) 50%, url(b.png));f:src("a.woff2" format("woff2"))}';
    assert.deepEqual(styleSpecifiers(ok).problems, []);
    assert.deepEqual(styleSpecifiers(ok).specs.map(s => s.spec).sort(), ['a.png', 'a.woff2', 'b.png', 'c.avif', 'd.png', 'y.png', 'z.png']);
  });
  it('a statement or function longer than the bound is a problem, not a skip (B2 item 5)', () => {
    for (const src of [`@import ${' '.repeat(5000)}'../../b/s.css';\n`, `@import 'a.css' ${' '.repeat(5000)};\n`, `@import url(${' '.repeat(5000)}a.css);\n`, `a{background:url(${' '.repeat(5000)}../../b/x.png)}\n`,
      `a{background:image-set(${' '.repeat(5000)}'../../b/x.png' 1x)}\n`, `a{b:image-set("a" type(${' '.repeat(5000)}"x"))}\n`, `@import '${'a'.repeat(5000)}`, 'a{b:image-set("a.png" 1x']) {
      expectRule(withFile(css, src), css, 'input');
    }
    clean(withFile(css, '@import "a.css"'));
  });
});

describe('one specifier character policy (round 6, A)', () => {
  const css = 'products/a/src/s.css';
  const js = 'products/a/src/x.mjs';
  const html = 'products/a/index.html';
  it('backslashes, whitespace, %, ~ and other punctuation fail in every specifier kind', () => {
    const cases = [
      [css, '@import "..\\\\..\\\\b\\\\src\\\\x.css";'], [css, '@import "..\\5c ..\\5c b\\5c src\\5c x.css";'], [css, 'a{b:url("..\\\\..\\\\b\\\\src\\\\x.png")}'], [css, 'a{b:image-set("..\\\\..\\\\b\\\\x.png" 1x)}'],
      [css, '@import "..\t/../b/src/x.css";'], [css, '@import "..\\9/../b/src/x.css";'], [css, 'a{b:url("..\t/../b/src/x.png")}'], [css, '@import "~../../../../b/src/x.css";'], [css, '@import url(~../../b/src/x.css);'],
      [css, '@import "~@x/b/src/x.css";'], [css, 'a{b:url("a b.png")}'], [css, 'a{b:url("a;b.png")}'], [css, 'a{b:url(a&b.png)}'], [css, 'a{b:url("é.png")}'], [css, 'a{b:url("a!b.png")}'], [css, 'a{b:url("a*b.png")}'],
      [css, 'a{b:url("data:image/svg+xml,<svg/>")}'], [css, 'a{b:url(x:y.png)}'],
      [js, "import '..\\\\..\\\\b\\\\src\\\\index.mjs';\n"], [js, "new Worker('..\\\\..\\\\b\\\\src\\\\index.mjs', { type: 'module' });\n"], [js, "export const u = new URL('..\\\\..\\\\b\\\\src\\\\x.png', import.meta.url);\n"],
      [js, "export const u = new URL('..\\t/../b/src/x.png', import.meta.url);\n"], [js, "import '.\\t./../b/src/index.mjs';\n"], [js, "import './%2e%2e/%2e%2e/b/src/index.mjs';\n"], [js, "import x from './a b.mjs';\n"], [js, "import x from '~/x.mjs';\n"],
      [html, '<link rel="stylesheet" href="%2e%2e/b/x.css">\n'], [html, '<img src="a[1].png">\n'], [html, '<style>@import "~../../b/src/x.css";</style>\n'],
    ];
    for (const [file, src] of cases) {
      const got = checkRepo(withFile(file, src)).problems.filter(p => p.file === file);
      assert.ok(got.length, `${file} ${JSON.stringify(src)} should fail`);
    }
    const msg = checkRepo(withFile(js, "import './%2e%2e/x.mjs';\n")).problems.find(p => p.rule === 'non-literal-import');
    assert.match(msg.message, /specifier has characters the checker does not resolve the way browsers and build tools do \("%"\)/);
  });
  it('the allowed characters and known schemes pass', () => {
    clean(withFile(css, '@import "./a-b_c.css?v=1#x";\na{b:url("a+b,c=d@2x.png");c:url(https://x.test/a.png?x=1);d:url("#m")}\n'));
    clean(withFile(js, "import fs from 'node:fs';\nimport './local.mjs?raw';\nexport const u = new URL('./a.png', import.meta.url);\n", { 'products/a/src/local.mjs': 'export {};\n' }));
    clean(withFile(html, '<a href="mailto:a@b.test">m</a><a href="https://x.test/a?b=c">x</a><img src="./i@2x.png">\n'));
  });
  it('package.json targets and tsconfig paths follow the policy, with * for patterns', () => {
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ exports: { '.': './src/%2e%2e/x.mjs' } }) }), 'products/a/package.json', 'non-literal-import');
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ imports: { '#a': './src/a b.mjs' } }) }), 'products/a/package.json', 'non-literal-import');
    expectRule(baseRepo({ 'products/a/tsconfig.json': { compilerOptions: { paths: { '@/*': ['./src/%2e%2e/*'] } } } }), 'products/a/tsconfig.json', 'non-literal-import');
    expectRule(baseRepo({ 'products/a/tsconfig.json': { include: ['src\\**'] } }), 'products/a/tsconfig.json', 'non-literal-import');
    expectRule(baseRepo({ 'tsconfig.base.json': { extends: '.\\x.json' } }), 'tsconfig.base.json', 'non-literal-import');
    clean(baseRepo({ 'products/a/package.json': pkgA({ exports: { '.': './src/index.mjs', './icons/*': './icons/*' } }), 'products/a/tsconfig.json': { compilerOptions: { paths: { '@/*': ['./src/*'] } }, include: ['src/**/*'] } }));
  });
  it('relative paths resolve as URLs against the file', () => {
    expectRule(withFile(css, 'a{b:url(../../../b/x.png)}'), css, 'outside-project');
    expectRule(withFile(js, "import '../../../b/src/index.mjs';\n"), js, 'outside-project');
    clean(withFile(css, 'a{b:url(./x/y.png);c:url("@/z.png");d:url(../c.png)}'));
  });
});

describe('final round: suffixes on names, long specifiers, @ paths in CSS and markup, quoted scripts', () => {
  const has = (root, file, rule) => {
    const got = checkRepo(root).problems.filter(p => p.file === file).map(p => p.rule);
    assert.ok(got.includes(rule), `${file}: ${JSON.stringify(got)} should include ${rule}`);
  };
  it('a ? or # on a package name or #name fails in every kind', () => {
    const js = 'products/a/src/m.mjs';
    for (const src of ["import '@x/b?x';\n", "import '@x/b#x';\n", "import '@x/b?';\n", "await import('@x/b?x');\n", "import.meta.resolve('@x/b?x');\n", "import '@x/ui/button?x';\n", "import '#a?x';\n", "import 'react?x';\n"]) {
      has(withFile(js, src), js, 'non-literal-import');
    }
    has(withFile('products/a/src/m.cjs', "require('@x/b?x');\n"), 'products/a/src/m.cjs', 'non-literal-import');
    for (const src of ['@import "@x/b?x";', '@import "@x/ui/x.css?x";', 'a{b:url("@x/b?x")}', 'a{b:url(x.png?v=1)}']) has(withFile('products/a/src/s.css', src), 'products/a/src/s.css', 'non-literal-import');
    clean(withFile(js, "import s from './ok.css?raw';\nimport t from '../src/ok.css#x';\n", { 'products/a/src/ok.css': '.o{}\n' }));
    clean(withFile('products/a/src/s.css', 'a{b:url(./x.png?v=1);c:url(./i.svg#m);d:url(#m)}'));
    assert.equal(specifierShapeProblem('#top', 'asset'), null);
  });
  it('a specifier longer than 2048 characters fails, and a 2 MB ../ chain is linear', () => {
    assert.equal(specifierShapeProblem(`./${'a'.repeat(MAX_SPECIFIER)}`, 'import')?.rule, 'non-literal-import');
    const big = `${'../'.repeat(700000)}x`;
    linearBudget();
    const start = performance.now();
    for (const opts of [{}, { trailingSlash: true }]) specifierShapeProblem(big.slice(0, MAX_SPECIFIER), 'import', opts);
    const n = 2 * (1 << 20);
    const segments = `${'../'.repeat(n / 3)}x`;
    // The length cap answers first; without it the index loop is still linear.
    specifierShapeProblem(segments, 'import');
    assert.ok(performance.now() - start < linearBudget());
    has(withFile('products/a/src/m.mjs', `import '${'../'.repeat(800)}x';\n`), 'products/a/src/m.mjs', 'non-literal-import');
  });
  it('@scope paths in url(), file functions and markup are packages too', () => {
    const css = 'products/a/src/s.css';
    has(withFile(css, 'a{b:url("@x/b/x.css")}'), css, 'product-to-product');
    has(withFile(css, 'a{b:image-set("@x/b/x.png" 1x)}'), css, 'product-to-product');
    has(withFile(css, 'a{b:url("@x/ui/src/internal.mjs")}'), css, 'deep-import');
    has(withFile(css, 'a{b:url("@other/pkg/x.png")}'), css, 'undeclared-dependency');
    has(withFile('products/a/index.html', '<img src="@x/b/x.png">\n'), 'products/a/index.html', 'product-to-product');
    has(withFile(css, '@import "@other/pkg/x.css";'), css, 'undeclared-dependency');
    clean(withFile(css, 'a{b:url("@x/ui/icons/a.svg");c:url("./@local/x.png")}'));
  });
  it('quotes and backslashes cannot hide a script escape', () => {
    for (const cmd of ['node .\\./b/x.mjs', "node .''./b/x.mjs", 'node ."".b', 'node "/"etc', "node '$'HOME"]) {
      const got = checkRepo(baseRepo({ 'products/a/package.json': pkgA({ scripts: { ...SCRIPTS, build: cmd } }) })).problems;
      assert.ok(got.some(p => p.rule === 'conformance' && /reaches outside the project/.test(p.message)), cmd);
    }
  });
});

describe('every specifier is in normal form (round 8)', () => {
  const refused = (file, src, rule = 'non-literal-import', extra = {}) => {
    const got = checkRepo(withFile(file, src, extra)).problems.filter(p => p.file === file).map(p => p.rule);
    assert.ok(got.includes(rule), `${file} ${JSON.stringify(src)}: ${JSON.stringify(got)}`);
  };
  it('a package name with . or .. segments cannot walk into another project', () => {
    const cjs = 'products/a/src/m.cjs';
    for (const spec of ['x/../../products/b/src/s.cjs', '@x/../../products/b/src/s.cjs', '@x/y/../../../products/b/src/s.cjs', '@x/b/../../../products/b/src/s.cjs', 'node_modules/../../products/b/src/s.cjs', 'x/./../../products/b/src/s.cjs']) {
      refused(cjs, `module.exports = require(${JSON.stringify(spec)});\n`);
      refused(cjs, `require.resolve(${JSON.stringify(spec)});\n`);
    }
    refused('products/a/src/m.mjs', "import v from 'turbo/../../products/b/src/e.mjs';\n");
    refused('products/a/src/m.mjs', "await import('x/../../products/b/src/e.mjs');\n");
    refused('products/a/src/m.mjs', "import.meta.resolve('x/../../products/b/src/e.mjs');\n");
    refused('products/a/src/m.cts', "import x = require('x/../../products/b/src/s.cjs');\n");
    refused('products/a/src/m.ts', '/// <reference types="x/../../products/b/src/index.d.ts" />\n');
    refused('products/a/src/s.css', '@import "x/../../../b/src/x.css";');
    refused('products/a/src/s.css', 'a{b:url(x/../../../b/x.png)}');
    refused('products/a/index.html', '<script type="module" src="x/../../b/src/index.mjs"></script>\n');
    refused('products/a/index.html', '<img src="./a/../b.png">\n');
  });
  it('module specifiers take no scheme but node:, with clean segments', () => {
    const cjs = 'products/a/src/m.cjs';
    for (const spec of ['mailto:../../../products/b/src/s.cjs', 'tel:../../b', 'x-y:z', 'C:x']) refused(cjs, `require(${JSON.stringify(spec)});\n`, 'url-import');
    refused('products/a/src/m.mjs', "import 'mailto:../../b/src/e.mjs';\n", 'url-import');
    refused(cjs, "require('node:../fs');\n");
    refused(cjs, "require('node:fs/../x');\n");
    clean(withFile(cjs, "require('node:fs');\nrequire('node:fs/promises');\n"));
  });
  it('the shapes: leading . or .., then clean segments only', () => {
    for (const spec of ['./a/../b', 'x/../y', 'a//b', './.', '../a/..', './', 'a/', './/a', '#a/../b', '#a//b', '/a/./b']) {
      assert.equal(specifierShapeProblem(spec, 'import')?.rule, 'non-literal-import', spec);
    }
    for (const spec of ['.', '..', './a', '../../a/b', 'a', '@s/a/b', '#a/b', '#', '/ds/x.css', './a?x', './a#y', 'node:fs', 'https://x.test/a/../b', '//cdn.test/x']) {
      assert.equal(specifierShapeProblem(spec, spec.startsWith('https') || spec.startsWith('//') ? 'asset' : 'import'), null, spec);
    }
    assert.equal(specifierShapeProblem('../', 'asset', { trailingSlash: true }), null);
    assert.equal(specifierShapeProblem('!./a/**', 'glob', { pattern: true }), null);
    clean(withFile('products/a/src/i.html', '<a href="./">home</a><a href="sub/">s</a><a href="../">up</a>\n'));
    refused('products/a/src/s.css', 'a{b:url(./dir/)}');
  });
  it('package.json targets and tsconfig paths are in normal form too', () => {
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ exports: { '.': './src/../src/index.mjs' } }) }), 'products/a/package.json', 'non-literal-import');
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ imports: { '#x': 'x/../../b/src/index.mjs' } }) }), 'products/a/package.json', 'non-literal-import');
    expectRule(baseRepo({ 'products/a/tsconfig.json': { compilerOptions: { paths: { '@/*': ['./src/../../b/*'] } } } }), 'products/a/tsconfig.json', 'non-literal-import');
    expectRule(baseRepo({ 'products/a/tsconfig.json': { extends: 'x/../../tsconfig.base.json' } }), 'products/a/tsconfig.json', 'non-literal-import');
  });
  it('computed access on import.meta fails', () => {
    for (const src of ["import.meta['resolve']('x');\n", 'import.meta[x](y);\n']) refused('products/a/src/m.mjs', src);
  });
  it('project scripts may not reach outside the project; root scripts are reviewed in the repository', () => {
    for (const cmd of ['node ../../b/x.mjs', 'node /tmp/x.mjs', 'node ~/x.mjs', 'cd ../b && npm test', 'node $(cat x)', 'node `x`', 'node $HOME/x.mjs', 'FOO=/x node a.mjs', 'node a.mjs;/bin/sh']) {
      const got = checkRepo(baseRepo({ 'products/a/package.json': pkgA({ scripts: { ...SCRIPTS, build: cmd } }) })).problems;
      assert.ok(got.some(p => p.file === 'products/a/package.json' && p.rule === 'conformance' && /reaches outside the project/.test(p.message)), cmd);
    }
    clean(baseRepo({ 'products/a/package.json': pkgA({ scripts: { ...SCRIPTS, build: 'node scripts/build.mjs --check', lint: 'node validate.mjs demo' } }) }));
    clean(baseRepo({ 'package.json': { name: '@x/root', private: true, workspaces: ['packages/*', 'products/*'], scripts: { x: 'node tools/../tools/x.mjs' } } }));
  });
});

describe('every reading stays in the project; scripts take no absolute specifiers (round 7)', () => {
  const fails = (file, src, rule) => {
    const got = checkRepo(withFile(file, src)).problems.filter(p => p.file === file).map(p => p.rule);
    assert.ok(rule ? got.includes(rule) : got.length, `${file} ${JSON.stringify(src)}: ${JSON.stringify(got)}`);
  };
  it('a ? or # before ../ cannot hide a path out of the project (F1)', () => {
    for (const [file, src] of [
      ['products/a/src/m.cjs', "module.exports = require('./x?/../../../b/src/s.cjs');\n"], ['products/a/src/m.cjs', "module.exports = require('./x#/../../../b/src/s.cjs');\n"],
      ['products/a/src/m.cjs', "require.resolve('./x?/../../../b/src/s.cjs');\n"], ['products/a/src/m.cts', "const x = require('./x?/../../../b/src/s.cjs');\n"],
      ['products/a/src/m.mjs', "import './x?/../../../b/src/index.mjs';\n"], ['products/a/src/m.mjs', "import './x#/../../../b/src/index.mjs';\n"], ['products/a/src/m.mjs', "await import('./x?/../../../b/src/index.mjs');\n"],
      ['products/a/src/m.mjs', "import.meta.resolve('./x?/../../../b/src/index.mjs');\n"], ['products/a/src/m.mjs', "import.meta.glob('./x?/../../../b/src/*.mjs');\n"],
      ['products/a/src/m.ts', '/// <reference path="x?/../../../b/src/index.d.ts" />\n'], ['products/a/src/s.css', '@import "x?/../../../b/src/x.css";'], ['products/a/src/s.css', 'a{b:url(x?/../../../b/src/x.css)}'],
      ['products/a/src/i.html', '<script type="module" src="x?/../../../b/src/index.mjs"></script>\n'], ['products/a/src/m.mjs', "new URL('./x?/../../../b/x.png', import.meta.url);\n"],
    ]) fails(file, src);
    // The path reading alone (? and # as filename characters): ./x?/.. stays at ./, then ../../../b leaves.
    assert.deepEqual(specifierCharProblem('./x?/../a')?.rule, 'non-literal-import');
    assert.deepEqual(specifierCharProblem('./x#/a')?.rule, 'non-literal-import');
    assert.equal(specifierCharProblem('#internal/x'), null);
    assert.equal(specifierCharProblem('https://x.test/?a=/b'), null);
    clean(withFile('products/a/src/m.mjs', "import s from './ok.css?raw';\nimport t from './ok.css#x';\n", { 'products/a/src/ok.css': '.o{}\n' }));
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ imports: { '#x': './x?/../../b/src/index.mjs' } }) }), 'products/a/package.json', 'non-literal-import');
    expectRule(baseRepo({ 'products/a/package.json': pkgA({ exports: { '.': './x#/../../b/src/index.mjs' } }) }), 'products/a/package.json', 'non-literal-import');
  });
  it('absolute paths and file:, blob:, javascript:, vbscript: and data: URLs fail in scripts (F2)', () => {
    const js = 'products/a/src/m.mjs';
    for (const src of ["new Worker('//abs/products/b/src/s.cjs');\n", "new Worker('/abs/products/b/src/s.cjs');\n", "new Worker('file:///abs/b/s.cjs');\n", "new Worker(new URL('file:///abs/b/s.cjs', import.meta.url));\n",
      "new Worker(new URL('///abs/b/s.cjs', import.meta.url));\n", "import 'file:///abs/b/index.mjs';\n", "import '//abs/b/index.mjs';\n", "new SharedWorker('blob:x');\n", "importScripts('/w.js');\n",
      "CSS.paintWorklet.addModule('javascript:x');\n", "navigator.serviceWorker.register('/sw.js');\n", "new URL('vbscript:x', import.meta.url);\n", "new Worker('data:text/javascript,x');\n", "require('/abs/x.cjs');\n"]) {
      fails(js, src, 'outside-project');
    }
    fails(js, "await import('data:text/javascript,export default 1');\n", 'url-import');
  });
  it('new URL(literal, base) is checked only against import.meta.url (second reviewer)', () => {
    const js = 'products/a/src/m.mjs';
    for (const src of ["new Worker(new URL('../other/worker.js', location.href));\n", "new Worker(new URL('./w.js', document.baseURI));\n", "new Worker(new URL('./w.js', import.meta.dirname));\n",
      "navigator.serviceWorker.register(new URL('./sw.js', base));\n", "fetch(new URL('../../b/x.json', location.href));\n", "new URL('..', document.baseURI);\n"]) {
      fails(js, src, 'non-literal-import');
    }
    clean(withFile(js, "new Worker(new URL('./w.js', import.meta.url), { type: 'module' });\nnew URL('./a.png', location.href);\n", { 'products/a/src/w.js': '\n' }));
  });
});

describe('CSS Modules and build configuration are not modelled (round 6, B and C)', () => {
  const css = 'products/a/src/s.css';
  it('*.module.css is refused, and CSS Modules syntax in any CSS is stack', () => {
    expectRule(withFile('products/a/src/s.module.css', '.a{}\n'), 'products/a/src/s.module.css', 'file-type');
    for (const src of ['.a { composes: x from "../../b/src/x.css"; }', '.a{COMPOSES : x}', '@value primary from "../../b/src/x.css";', ':import("../../b/src/x.css") { a: b; }', ":import ('x.css'){}", ':export { a: b; }']) {
      expectRule(withFile(css, src), css, 'stack');
    }
    expectRule(withFile('products/a/index.html', '<style>:export { a: b; }</style>\n'), 'products/a/index.html', 'stack');
    clean(withFile(css, '.composes-x{a:b}\n.a::exported{}\n@values{}\n'));
  });
  it('build-tool configuration files in a project are refused', () => {
    for (const name of ['vite.config.mjs', 'vitest.config.ts', 'postcss.config.cjs', '.postcssrc', '.postcssrc.json', 'lightningcss.config.json', 'rollup.config.js', 'esbuild.config.mjs', 'webpack.config.js',
      'babel.config.json', '.babelrc', '.babelrc.js', 'svelte.config.js', 'tailwind.config.ts', '.browserslistrc', 'src/vite.config.mjs']) {
      const file = `products/a/${name}`;
      const got = checkRepo(withFile(file, 'export default {};\n')).problems.find(p => p.file === file);
      assert.equal(got?.rule, 'file-type', name);
      assert.match(got.message, /build configuration lives at the repository root/);
    }
  });
  it('a postcss, browserslist or babel key in a project package.json is conformance', () => {
    for (const key of ['postcss', 'browserslist', 'babel']) {
      const got = checkRepo(baseRepo({ 'products/a/package.json': pkgA({ [key]: {} }) })).problems.filter(p => p.file === 'products/a/package.json' && p.rule === 'conformance');
      assert.ok(got.some(p => p.message.includes(`"${key}" key configures a build tool`)), key);
    }
  });
  it('preprocessor loaders and parsers are stack dependencies', () => {
    for (const name of ['postcss-scss', 'sass-loader', 'less-loader', 'postcss-less']) {
      expectRule(baseRepo({ 'products/a/package.json': pkgA({ devDependencies: { [name]: '1.0.0' } }) }), 'products/a/package.json', 'stack');
    }
  });
  it('@import takes no second string', () => {
    for (const src of ['@import "ok.css", "../../b/src/x.css";', '@import "ok.css" "../../b/src/x.css";', '@import "ok.css" supports(content:"x");']) expectRule(withFile(css, src), css, 'non-literal-import');
  });
});

describe('no stylesheet preprocessors (round 5)', () => {
  it('.scss, .sass, .less, .styl and .pcss files are refused as file-type, whatever they hold', () => {
    for (const ext of ['scss', 'sass', 'less', 'styl', 'stylus', 'pcss', 'postcss', 'SCSS']) {
      expectRule(withFile(`products/a/src/s.${ext}`, '.a { color: red; }\n'), `products/a/src/s.${ext}`, 'file-type');
      expectRule(baseRepo({ [`packages/ui/src/s.${ext}`]: '' }), `packages/ui/src/s.${ext}`, 'file-type');
    }
    assert.match(checkRepo(withFile('products/a/src/s.scss', '')).problems.find(p => p.rule === 'file-type').message, /preprocessors are not part of the stack; write plain CSS/);
  });
  it('the gate reproductions are refused before any Sass is read', () => {
    const f1 = withFile('products/a/src/s.scss', '@use "sass:meta";\n.a { @include meta.load-css("theme", $with: (bg: image-set("../../b/src/x.png" 1x))); }\n');
    expectRule(f1, 'products/a/src/s.scss', 'file-type');
    expectRule(withFile('products/a/src/s.sass', '@import theme, ../../b/src/evil\n'), 'products/a/src/s.sass', 'file-type');
  });
  it('a preprocessor dependency fails (stack), in a project or the root', () => {
    for (const name of ['sass', 'sass-embedded', 'less', 'stylus', 'node-sass', 'Sass']) {
      expectRule(baseRepo({ 'products/a/package.json': pkgA({ devDependencies: { [name]: '1.0.0' } }) }), 'products/a/package.json', 'stack');
    }
    expectRule(baseRepo({ 'package.json': { name: '@x/root', private: true, workspaces: ['packages/*', 'products/*'], devDependencies: { sass: '1.0.0' } } }), 'package.json', 'stack');
  });
  it('markup that marks preprocessor source fails (stack)', () => {
    const html = 'products/a/index.html';
    for (const src of ['<style lang="scss">a{}</style>', "<style lang='less'>a{}</style>", '<style media="all" lang="postcss">a{}</style>', '<STYLE LANG="Stylus">a{}</STYLE>',
      '<style type="text/less">a{}</style>', '<link rel="stylesheet/less" href="a.less">']) {
      expectRule(withFile(html, `${src}\n`), html, 'stack');
    }
    for (const src of ['<style lang="en">a{}</style>', '<style lang="&#115;css">a{}</style>', '<style title=">" lang="scss">a{}</style>', '<style type="text/x-less">a{}</style>', '<style type="text/postcss">a{}</style>',
      '<link title=">" rel="stylesheet/less" href="a.less">', '<link rel="stylesheet" type="text/x-scss" href="a.css">', '<link rel="stylesheet/x-less" href="a.css">']) {
      expectRule(withFile(html, `${src}\n`), html, 'stack');
    }
    clean(withFile(html, '<style>a{}</style><style type="text/css">b{}</style><link rel="stylesheet" href="a.css"><link rel="icon" type="image/png" href="i.png"><p lang="scss">x</p>\n'));
    assert.deepEqual(preprocessorMarkupProblems(`<style${' '.repeat(MARKUP_LIMITS.tag + 10)}lang="scss">`), []);
  });
  it('the markup backstop is linear', () => {
    const N = 2 * (1 << 20);
    for (const input of ['<style '.repeat(N / 7), '<link'.repeat(N / 5) + ' ', `<style ${'a'.repeat(N)}`]) {
      linearBudget();
      const start = performance.now();
      preprocessorMarkupProblems(input);
      assert.ok(performance.now() - start < linearBudget());
    }
  });
});

describe('prototypes and absolute paths (A3)', () => {
  const proto = 'products/a/prototype/index.html';
  it('a prototype may use /ds/<file> and nothing else absolute', () => {
    clean(withFile(proto, '<link rel="stylesheet" href="/ds/design-system.css"><script src="/ds/theme-init.js"></script><img src="/ds/fonts/x.woff2"><a href="#top">x</a><a href="https://x.test">y</a><img src="./local.png">\n'));
    for (const href of ['/node_modules/x/y.css', '/packages/design-system/dist/x.css', '/ds/%2e%2e/x', '/ds/', '/about', '/DS/x.css']) {
      expectRule(withFile(proto, `<link rel="stylesheet" href="${href}">\n`), proto, 'absolute-path');
    }
    // Not in normal form (round 8): a .. or an empty segment after the start.
    for (const href of ['/ds/../x', '/ds//x']) expectRule(withFile(proto, `<link rel="stylesheet" href="${href}">\n`), proto, 'non-literal-import');
    expectRule(withFile('products/a/prototype/app.css', '@import "/packages/x.css";\n'), 'products/a/prototype/app.css', 'absolute-path');
    // Scripts take no absolute path at all (round 7): load /ds/ files with <script src> in the page.
    expectRule(withFile('products/a/prototype/app.mjs', "import '/ds/copy.js';\n"), 'products/a/prototype/app.mjs', 'outside-project');
    expectRule(withFile('products/a/prototype/app.mjs', "import '/x/copy.js';\n"), 'products/a/prototype/app.mjs', 'outside-project');
  });
  it('elsewhere, every site-root path fails: where / is depends on the server', () => {
    const html = 'products/a/index.html';
    expectRule(withFile(html, '<script src="/a/../../x"></script>\n'), html, 'non-literal-import');
    for (const href of ['/src/main.mjs', '/about', '/products/b/src/index.mjs', '/node_modules/x.js', '/@fs/etc/passwd', '/@id/x']) {
      expectRule(withFile(html, `<script src="${href}"></script>\n`), html, 'absolute-path');
    }
    clean(withFile(html, '<script type="module" src="./src/main.mjs"></script><a href="about.html">x</a><a href="//cdn.x.test/a.js">y</a>\n'));
    expectRule(withFile('products/a/src/x.mjs', "new URL('/node_modules/x', import.meta.url);\n"), 'products/a/src/x.mjs', 'outside-project');
    expectRule(withFile('products/a/src/x.mjs', "import.meta.glob('/node_modules/*');\n"), 'products/a/src/x.mjs', 'outside-project');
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
    assert.deepEqual(problems({ extends: ['//'], tasks: { build: { outputs: ['dist/**'] } } }, false), []);
  });
  it('inputs and outputs stay in the project, and inputs cannot exclude everything', () => {
    for (const task of [{ inputs: [] }, { inputs: ['!**'] }, { inputs: 'x' }, { inputs: ['../x'] }, { inputs: ['/etc/x'] }, { inputs: ['!../x'] }, { outputs: ['../../products/b/**'] },
      { outputs: ['/tmp/x'] }, { outputs: ['$TURBO_ROOT$/x'] }, { outputs: ['C:\\x'] }, { env: ['X'] }, { passThroughEnv: ['X'] }, { persistent: true }]) {
      assert.notDeepEqual(problems({ extends: ['//'], tasks: { build: task } }, false), [], JSON.stringify(task));
    }
    assert.deepEqual(problems({ extends: ['//'], tasks: { bundle: { inputs: ['$TURBO_DEFAULT$', '!dist/**'], outputs: ['dist/**'] } } }, false), []);
  });
  it('a project config may only add outputs to the standard tasks, and add tasks of its own (round 5)', () => {
    for (const task of ['build', 'check', 'lint', 'test']) {
      for (const change of [{ dependsOn: [] }, { inputs: ['src/**'] }, { cache: false }, { env: ['X'] }, { passThroughEnv: ['X'] }]) {
        const out = problems({ extends: ['//'], tasks: { [task]: change } }, false);
        assert.ok(out.some(m => /may only add outputs/.test(m)), `${task} ${JSON.stringify(change)}: ${out}`);
      }
    }
    assert.ok(problems({ extends: ['//'], tasks: { '@x/a#build': { outputs: ['dist/**'] } } }, false).some(m => /no package#task/.test(m)));
    for (const glob of ['dist/[ab]/**', 'dist/?.js', 'dist\\x', 'dist/{a,..}/**', '{dist,../b}/**', 'dist/@(a|b)/**', 'dist/!(x)', '~/x', 'dist/..x', '/dist/**', '!/dist']) {
      assert.ok(problems({ extends: ['//'], tasks: { build: { outputs: [glob] } } }, false).some(m => /must be a plain glob/.test(m)), glob);
    }
    assert.deepEqual(problems({ extends: ['//'], tasks: { build: { outputs: ['dist/**', '!dist/cache/**', 'demo/index.html'] } } }, false), []);
    assert.deepEqual(problems({ extends: ['//'], tasks: { build: { outputs: ['dist/**'], outputLogs: 'errors-only' }, bundle: { dependsOn: ['build'], inputs: ['src/**'], outputs: ['out/**'] } } }, false), []);
    expectRule(baseRepo({ 'products/a/turbo.json': { extends: ['//'], tasks: { test: { dependsOn: [] } } } }), 'products/a/turbo.json', 'turbo-config');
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
    expectRule(baseRepo({ 'package.json': { name: '@x/root', workspaces: ['packages/*', 'products/*'], turbo: {} } }), 'package.json', 'turbo-config');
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
    expectRule(baseRepo({ 'package.json': { name: '@x/root', workspaces: ['packages/*', 'products/*'], scripts: { x: 'turbo run build' } } }), 'package.json', 'conformance');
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
    assert.deepEqual(findCycles([p('a', { a: '*', b: '*', ext: '1' }), p('b', { c: '*' }), p('c', {})]), { cycles: [], total: 0 });
    assert.deepEqual(findCycles([p('a', { b: '*' }), p('b', { a: '*' })]), { cycles: [['a', 'b', 'a']], total: 1 });
    const chain = Array.from({ length: 5000 }, (_, i) => p(`n${i}`, { [`n${i + 1}`]: '*' }));
    chain[4999] = p('n4999', { n0: '*' });
    const start = performance.now();
    assert.equal(findCycles(chain).total, 1);
    assert.ok(performance.now() - start < 1000);
  });
  it('lists the first 20 cycles and counts the rest (C)', () => {
    const p = (name, deps) => ({ name, pkg: { dependencies: deps } });
    const N = 600;
    const dense = Array.from({ length: N }, (_, i) => p(`p${i}`, Object.fromEntries(Array.from({ length: N }, (_, j) => [`p${j}`, '*']))));
    const start = performance.now();
    const found = findCycles(dense);
    assert.ok(performance.now() - start < 1000);
    assert.equal(found.cycles.length, MAX_CYCLES);
    assert.ok(found.total > 100_000);
    const shared = (scope, deps) => ({ name: `@x/${scope}`, studio: { type: 'shared', scope }, scripts: SCRIPTS, dependencies: deps });
    const files = {};
    const names = Array.from({ length: 25 }, (_, i) => `s${i}`);
    for (const n of names) files[`packages/${n}/package.json`] = shared(n, Object.fromEntries(names.filter(m => m !== n).map(m => [`@x/${m}`, '*'])));
    const problems = checkRepo(baseRepo(files)).problems.filter(x => x.rule === 'cycle');
    assert.equal(problems.length, MAX_CYCLES + 1);
    assert.equal(problems.filter(x => /\d+ more cycle\(s\) not listed/.test(x.message)).length, 1);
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

describe('dependency specs, entry fields and tsconfig types (C)', () => {
  const pj = 'products/a/package.json';
  it('only registry versions and "*" for a workspace package', () => {
    for (const spec of ['file:../b', 'FILE:../b', ' ../b', '..', '../b', 'link:../b', 'workspace:*', 'portal:../b', 'git+https://example.invalid/x.git', 'github:x/y', 'https://example.invalid/x.tgz', 'npm:@x/b@*', 'npm:left-pad@1.0.0', 'latest', '^1.0.0', '1.0', '']) {
      expectRule(baseRepo({ [pj]: pkgA({ dependencies: { '@x/ui': '*', 'left-pad': spec } }) }), pj, 'dependency-spec');
    }
    for (const spec of ['^1.0.0', '1.0.0', '>=18', '1.x || 2.x']) clean(baseRepo({ [pj]: pkgA({ peerDependencies: { react: spec } }) }));
    for (const spec of ['../b', 'file:x', 'latest', '..']) expectRule(baseRepo({ [pj]: pkgA({ peerDependencies: { react: spec } }) }), pj, 'dependency-spec');
    expectRule(baseRepo({ [pj]: pkgA({ dependencies: { '@x/ui': '1.0.0' } }) }), pj, 'dependency-spec');
    expectRule(baseRepo({ [pj]: pkgA({ dependencies: { '@x/ui': '*', '../evil': '1.0.0' } }) }), pj, 'dependency-spec');
    expectRule(baseRepo({ [pj]: pkgA({ dependencies: ['@x/ui'] }) }), pj, 'dependency-spec');
    expectRule(baseRepo({ [pj]: pkgA({ dependencies: { '@x/ui': '*', x: 1 } }) }), pj, 'dependency-spec');
    clean(baseRepo({ [pj]: pkgA({ dependencies: { '@x/ui': '*', 'left-pad': '1.3.0', x: '2.0.0-rc.1' } }) }));
  });
  it('projects may not override, resolve or bundle; the root overrides only with exact versions', () => {
    for (const field of ['overrides', 'resolutions', 'bundleDependencies', 'bundledDependencies']) {
      expectRule(baseRepo({ [pj]: pkgA({ [field]: field.startsWith('bundle') ? ['@x/ui'] : { x: '1.0.0' } }) }), pj, 'dependency-spec');
    }
    const root = { name: '@x/root', private: true, workspaces: ['packages/*', 'products/*'] };
    expectRule(baseRepo({ 'package.json': { ...root, overrides: { x: 'file:../b' } } }), 'package.json', 'dependency-spec');
    expectRule(baseRepo({ 'package.json': { ...root, overrides: { x: { y: 'github:a/b' } } } }), 'package.json', 'dependency-spec');
    expectRule(baseRepo({ 'package.json': { ...root, resolutions: { x: '1.0.0' } } }), 'package.json', 'dependency-spec');
    expectRule(baseRepo({ 'package.json': { ...root, devDependencies: { turbo: '^2.0.0' } } }), 'package.json', 'dependency-spec');
    clean(baseRepo({ 'package.json': { ...root, devDependencies: { turbo: '2.11.14' }, overrides: { x: '1.0.0', y: { z: '$x' } } } }));
  });
  it('typesVersions targets stay in the project', () => {
    expectRule(baseRepo({ [pj]: pkgA({ typesVersions: { '*': { '*': ['../b/src/*'] } } }) }), pj, 'package-entry');
    clean(baseRepo({ [pj]: pkgA({ typesVersions: { '>=5': { '*': ['types/*'] } } }) }));
  });
  it('compilerOptions.types: paths stay in the project, packages follow the edge rules', () => {
    const ts = 'products/a/tsconfig.json';
    expectRule(baseRepo({ [ts]: { compilerOptions: { types: ['../b/src/t'] } } }), ts, 'tsconfig');
    expectRule(baseRepo({ [ts]: { compilerOptions: { types: ['@x/b'] } } }), ts, 'product-to-product');
    expectRule(baseRepo({ [ts]: { compilerOptions: { types: [3] } } }), ts, 'tsconfig');
    expectRule(baseRepo({ [ts]: { compilerOptions: { typeRoots: ['../b'] } } }), ts, 'tsconfig');
    expectRule(baseRepo({ 'tsconfig.json': { compilerOptions: { types: ['node'] } } }), 'tsconfig.json', 'tsconfig');
    clean(baseRepo({ [ts]: { compilerOptions: { types: ['node', './types/local'], typeRoots: ['./types'] } } }));
  });
});

describe('the root package.json and products (round 4)', () => {
  it('a root dependency on a product fails; on a package it is fine', () => {
    const root = pkgs => baseRepo({ 'package.json': { name: '@x/root', private: true, workspaces: ['packages/*', 'products/*'], devDependencies: pkgs } });
    expectRule(root({ '@x/b': '*' }), 'package.json', 'root-to-product');
    clean(root({ '@x/ui': '*' }));
  });
});

describe('turbo state outside turbo.json (C)', () => {
  it('a committed .turbo folder anywhere, a root turbo.lock and microfrontends.json fail', () => {
    const root = baseRepo({ '.gitignore': 'node_modules/\n', '.turbo/config.json': '{"teamid":"x"}', 'docs/.turbo/cache/x.tar.zst': 'x' });
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
    execFileSync('git', ['add', '-A'], { cwd: root, stdio: 'ignore' });
    expectRule(root, '.turbo', 'turbo-config');
    expectRule(root, 'docs/.turbo', 'turbo-config');
    expectRule(withFile('products/a/.turbo/cache/x.json', '{}'), 'products/a/.turbo', 'turbo-config');
    expectRule(withFile('turbo.lock', 'x'), 'turbo.lock', 'turbo-config');
    expectRule(withFile('microfrontends.json', '{}'), 'microfrontends.json', 'turbo-config');
    expectRule(withFile('products/a/microfrontends.jsonc', '{}'), 'products/a/microfrontends.jsonc', 'turbo-config');
  });
  it('an ignored, untracked .turbo folder at the root is fine (the local cache)', () => {
    const root = baseRepo({ '.gitignore': 'node_modules/\n.turbo/\n', '.turbo/cache/x.tar.zst': 'x' });
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'ignore' });
    clean(root);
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

describe('linear time on 2 MB inputs, the file size cap (R4)', () => {
  const N = 2 * (1 << 20);
  const rep = s => s.repeat(Math.ceil(N / s.length)).slice(0, N);
  const timed = (name, fn) => it(`${name} within the linear-time budget`, () => {
    linearBudget();
    const start = performance.now();
    fn();
    const ms = performance.now() - start;
    assert.ok(ms < linearBudget(), `${name} took ${ms.toFixed(0)} ms (budget ${linearBudget().toFixed(0)} ms)`);
  });
  timed('many distinct dynamic imports', () => {
    let s = '';
    for (let i = 0; s.length < N; i++) s += `import("./a${i}")\n`;
    scriptSpecifiers(s);
  });
  timed('many distinct re-exports', () => {
    let s = '';
    for (let i = 0; s.length < N; i++) s += `export*from'./${i}'\n`;
    scriptSpecifiers(s);
  });
  timed('identifier brace escapes', () => scriptSpecifiers(rep('\\u{')));
  timed('string brace escapes', () => scriptSpecifiers(`"${rep('\\u{')}`));
  timed('side-effect imports', () => scriptSpecifiers(rep("import '")));
  timed('triple-slash lines', () => scriptSpecifiers(rep('///   <reference   x\n')));
  timed('arguments and module tricks', () => scriptSpecifiers(rep('arguments[[[[ module[')));
  timed('CSS escapes and rules', () => styleSpecifiers(rep('@use \\2e image-set( url(')));
  timed('CSS imports without an end', () => styleSpecifiers(rep("@import '''")));
  timed('CSS nested parentheses', () => styleSpecifiers(rep('image-set((')));
  timed('CSS comments and strings', () => styleSpecifiers(rep('/* "*/ @import "a" ;')));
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
